import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ROBOT_HOURS, ROBOT_MAX_NUDGES, ROBOT_MAX_STARTS_PER_DAY } from "../shared/apartmentsRobot";
import { deskView } from "../shared/apartmentsRobotDesk";
import type { TrpcContext } from "./_core/context";
import { publicProcedure, router } from "./_core/trpc";
import { deskAct, robotHeart, robotReceive, startSandbox, type DeskResult } from "./apartmentsRobotDesk";
import { currentRobotMode, robotDbStore, robotDeskRows } from "./apartmentsRobotLive";
import { isRealRenter } from "../shared/apartmentsRobotSend";
import { approveLine, dropLine, takeBackLine } from "./apartmentsRobotMac";
import { approveLive, dropLive, takeBackLive } from "./apartmentsRobotSend";
import { currentPhoneState, currentSendMode } from "./apartmentsRobotSendLive";
import { macDbStore, macKeyStatus } from "./apartmentsRobotMacLive";
import { macWatch } from "../shared/apartmentsRobotWatch";
import { phoneNotice, watchWithPhone } from "../shared/apartmentsRobotPhone";
import { CARD_LABELS } from "../shared/apartmentsRobotCards";
import { approveCard, cardView, dropCard, takeBackCard } from "./apartmentsRobotCards";
import { cardDbStore, cardsForThreads, currentCardMode } from "./apartmentsRobotCardsLive";
import { gmailCardsNoticeNow } from "./apartmentsRobotGmailLive";
import { getDb } from "./db";
import { dealsPublicHeaders } from "./dealsService";

/**
 * The Robot tab's routes (Dec 24, 2026; queue item 7, part 3). For Peter and team leads only: `requireDesk` is
 * handed in by the team's router and refuses everyone else, so no outside agent and no plain agent gets here.
 *
 * NOTHING HERE SENDS A TEXT. These routes show what the robot wrote while practising and let Peter steer a
 * conversation. A renter's reply can be typed in only for a made-up practice renter, never for a real lead.
 */

type Req = TrpcContext["req"];
const idInput = z.number().int().positive();

export function makeRobotRouter(requireDesk: (req: Req) => Promise<unknown>) {
  const open = async (ctx: Pick<TrpcContext, "req" | "res">) => {
    dealsPublicHeaders(ctx.res);
    await requireDesk(ctx.req);
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The robot's desk is unavailable right now." });
    return { db, store: robotDbStore(db) };
  };
  const done = (result: DeskResult | { ok: true; id: number } | { ok: false; problem: string }) => {
    if (!result.ok) throw new TRPCError({ code: "BAD_REQUEST", message: result.problem });
    return { ok: true as const };
  };
  /** Typing a reply and tapping a heart are for made-up practice renters only. */
  const sandboxOnly = async (store: ReturnType<typeof robotDbStore>, id: number) => {
    const row = await store.thread(id);
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "That conversation is gone." });
    if (!row.sandbox) throw new TRPCError({ code: "FORBIDDEN", message: "A reply can only be typed in for a practice renter. A real renter's texts come from the phone." });
  };

  return router({
    /** Every conversation, newest first, with what the robot wrote and why. Community names only; no pay figure. */
    desk: publicProcedure.query(async ({ ctx }) => {
      const { db } = await open(ctx);
      const mode = await currentRobotMode();
      const { rows, lines, names } = await robotDeskRows(db);
      const cardMode = await currentCardMode();
      // Guest cards the robot wrote (none exist while the cards switch is off, so the table is not read then).
      const cards = cardMode === "off" ? new Map<number, never[]>() : await cardsForThreads(db, rows.map((row) => row.id));
      const threads = rows.map((row) => ({ ...deskView(row, lines.get(row.id) ?? [], names), cards: (cards.get(row.id) ?? []).map((card) => ({ ...cardView(card), label: CARD_LABELS[card.status] })) }));
      const mac = await macKeyStatus();
      const send = mode === "live" ? await currentSendMode() : ("off" as const);
      return {
        mode,
        /** Whether a key for Peter's Mac is on file and when the Mac last asked. Never the key. */
        mac,
        /** Live only: how texts go (each waits for a tap, or on their own). Off in every other mode. */
        send,
        /** Live only: texts are ready and the Mac is not taking them, or replies are not being read. One plain line; no name, no number. */
        watch: watchWithPhone(
          macWatch({ mode, send, mac, threads: rows, lines: rows.flatMap((row) => (lines.get(row.id) ?? []).map((line) => ({ ...line, threadId: row.id }))), now: new Date() }),
          // His phone not passing texts to the Mac (queue item 31). Read only in live with a way of sending picked.
          mode === "live" && send !== "off" ? phoneNotice({ mode, send, state: await currentPhoneState(), now: new Date() }) : null,
        ),
        /** Guest cards that go out by themselves: off (and locked) until Peter's go. */
        cardMode,
        /** Approved guest cards that are not going anywhere (his Gmail not connected or quiet, or the Mac not reading texts). One plain line or null. */
        cardsNotice: cardMode === "off" ? null : await gmailCardsNoticeNow(db),
        rules: { from: ROBOT_HOURS.from, until: ROBOT_HOURS.until, startsPerDay: ROBOT_MAX_STARTS_PER_DAY, nudges: ROBOT_MAX_NUDGES },
        needsYou: threads.reduce((sum, thread) => sum + thread.needsYou, 0),
        threads,
      };
    }),

    /** A made-up renter to try the robot on. */
    practiceRenter: publicProcedure.input(z.object({ name: z.string().trim().min(2).max(80) })).mutation(async ({ input, ctx }) => {
      const { store } = await open(ctx);
      return done(await startSandbox(store, input.name, new Date()));
    }),

    /** What a practice renter "texts back". */
    practiceReply: publicProcedure.input(z.object({ id: idInput, text: z.string().trim().min(1).max(1000) })).mutation(async ({ input, ctx }) => {
      const { store } = await open(ctx);
      await sandboxOnly(store, input.id);
      return done(await robotReceive(store, input.id, input.text, new Date()));
    }),

    /** A practice renter "taps the heart" on one community from their list. */
    practiceHeart: publicProcedure.input(z.object({ id: idInput, handle: z.string().regex(/^[a-f0-9]{16}$/) })).mutation(async ({ input, ctx }) => {
      const { store } = await open(ctx);
      await sandboxOnly(store, input.id);
      return done(await robotHeart(store, input.id, input.handle, new Date()));
    }),

    /**
     * A practice renter's text: approve it for the Mac, throw it away, or take an approval back. The server refuses
     * all three for a real renter. Approving sends nothing: the helper on the Mac shows the text and reports "shown".
     */
    line: publicProcedure.input(z.object({ id: idInput, do: z.enum(["approve", "drop", "take_back"]) })).mutation(async ({ input, ctx }) => {
      const { db, store } = await open(ctx);
      const mac = macDbStore(db);
      const now = new Date();
      // Live, a real renter's text: the tap starts its wait and the Mac sends it; every rule is checked again when the Mac asks.
      const line = await mac.line(input.id);
      const thread = line ? await mac.thread(line.threadId) : null;
      if (thread && isRealRenter(thread) && (await currentRobotMode()) === "live") {
        const both = { desk: store, mac };
        return done(input.do === "approve" ? await approveLive(both, input.id, now) : input.do === "drop" ? await dropLive(both, input.id, now) : await takeBackLive(both, input.id, now));
      }
      return done(input.do === "approve" ? await approveLine(mac, input.id, now) : input.do === "drop" ? await dropLine(mac, input.id, now) : await takeBackLine(mac, input.id, now));
    }),

    /**
     * A guest card the robot wrote for a real renter's list: send it, throw it away, or take an approval back. Nothing
     * is emailed by the site; an approved card is picked up by the script in Peter's own Gmail and sent from there.
     */
    card: publicProcedure.input(z.object({ id: idInput, do: z.enum(["approve", "drop", "take_back"]) })).mutation(async ({ input, ctx }) => {
      const { db, store } = await open(ctx);
      const deps = { desk: store, mac: macDbStore(db), cards: cardDbStore(db) };
      const now = new Date();
      return done(input.do === "approve" ? await approveCard(deps, input.id, now) : input.do === "drop" ? await dropCard(deps, input.id, now) : await takeBackCard(deps, input.id, now));
    }),

    /** Pause, take over, hand back, guest card sent, tour time, a note dealt with; and for a practice renter, skip a day or remove. */
    act: publicProcedure.input(z.object({
      id: idInput,
      action: z.discriminatedUnion("do", [
        z.object({ do: z.literal("pause") }), z.object({ do: z.literal("resume") }), z.object({ do: z.literal("take") }), z.object({ do: z.literal("hand_back") }), z.object({ do: z.literal("guest_card_sent") }),
        z.object({ do: z.literal("tour_time"), at: z.string().datetime() }), z.object({ do: z.literal("note_done"), id: idInput }), z.object({ do: z.literal("skip_day") }), z.object({ do: z.literal("remove") }),
      ]),
    })).mutation(async ({ input, ctx }) => {
      const { store } = await open(ctx);
      const action = input.action.do === "tour_time" ? { do: "tour_time" as const, at: new Date(input.action.at) } : input.action;
      return done(await deskAct(store, input.id, action, new Date()));
    }),
  });
}
