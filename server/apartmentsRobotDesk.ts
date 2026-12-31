import type { ApartmentRobotThread, InsertApartmentRobotThread } from "../drizzle/schema";
import { robotNextStep, robotOnReply, type RobotStep } from "../shared/apartmentsRobot";
import {
  SANDBOX_LEAD, SANDBOX_PHONES, handBack, hasOpenGuestCard, settleStep, startsToday, toRobotThread, tourTimeText,
  type DeskChange, type DeskLead, type DeskLine, type DeskSavedLine, type ListPick, type RobotMode,
} from "../shared/apartmentsRobotDesk";
import { dropWaiting, hasWaitingText, writeLive, type LiveExtras } from "./apartmentsRobotSend";

/**
 * The robot's desk, the part that keeps conversations (Dec 24, 2026; queue item 7, part 2).
 *
 * NOTHING HERE CAN SEND A TEXT. This file reads and writes the two robot tables through `RobotStore` and asks the
 * rules (shared/apartmentsRobot.ts) what to write next. "off" (the default): nothing is read, nothing is
 * written. "practice": the robot writes what it WOULD say as `practice` lines for Peter to read. "live" (queue
 * item 11; off until Peter types the word on the owner's page): a real renter's step is handed to ./apartmentsRobotSend.ts,
 * which keeps texts waiting for Peter's tap or his Mac. No line is marked approved or sent by this file, and no
 * phone, text service or network is reachable from it. A test fails if one is added.
 */

export type RobotCommunity = { id: number; name: string; escortOnly: boolean };
export type RobotStore = {
  mode: () => Promise<RobotMode>;
  thread: (id: number) => Promise<ApartmentRobotThread | null>;
  threadByPhone: (phoneE164: string) => Promise<ApartmentRobotThread | null>;
  insertThread: (values: InsertApartmentRobotThread) => Promise<number>;
  updateThread: (id: number, change: DeskChange) => Promise<void>;
  /** Conversations whose turn has come: not paused, next look at or before now, oldest first. */
  due: (now: Date, limit: number) => Promise<ApartmentRobotThread[]>;
  /** The person behind a conversation, read fresh from their inquiry; null when the inquiry is gone. */
  lead: (row: ApartmentRobotThread) => Promise<DeskLead | null>;
  lines: (threadId: number) => Promise<DeskSavedLine[]>;
  addLines: (threadId: number, lines: DeskLine[], now: Date) => Promise<void>;
  /** Marks a conversation's open notes of one kind (or one note by id) as done. */
  closeNotes: (threadId: number, which: { kind: "guest_card" | "tell_peter" } | { id: number }, now: Date) => Promise<void>;
  /** The robot's list for this person. Handles and names only. */
  pickList: (row: ApartmentRobotThread) => Promise<ListPick>;
  community: (handle: string) => Promise<RobotCommunity | null>;
  /** Practice renters only: moves a conversation's clock back, as if that much time had passed. */
  shift: (threadId: number, ms: number) => Promise<void>;
  removeThread: (threadId: number) => Promise<void>;
  /** A real renter said stop: the team's own records are told, so nobody texts them from anywhere else. Never throws. */
  toldToStop?: (row: ApartmentRobotThread, now: Date) => Promise<void>;
  /** Peter's usual open times for a tour he takes himself, as said in a text. Left out = none to offer. */
  openTimes?: (now: Date) => Promise<string[]>;
  /** The real-send side's extras (queue item 11). Left out = live writes drafts that cannot go anywhere. */
  live?: LiveExtras;
};

export type DeskResult = { ok: true } | { ok: false; problem: string };
const problem = (text: string): DeskResult => ({ ok: false, problem: text });

async function write(store: RobotStore, row: ApartmentRobotThread, step: RobotStep, now: Date, from: "clock" | "reply", lines: DeskSavedLine[]): Promise<number> {
  const list = step.actions.some((action) => action.kind === "make_list") ? await store.pickList(row) : null;
  const settled = settleStep(row, step, now, { from, guestCardOpen: hasOpenGuestCard(lines), list, startsToday: startsToday(lines, now) });
  // Stop reaches Follow Up Boss too, so an agent or another automation does not text them later.
  if (step.optOut && !row.sandbox) await store.toldToStop?.(row, now).catch(() => undefined);
  // Live, a real renter: texts wait for Peter's tap or his Mac, and the conversation moves only when one really went.
  if (!row.sandbox && (await store.mode()) === "live") return writeLive(store, row, settled, now, from, lines);
  if (settled.lines.length) await store.addLines(row.id, settled.lines, now);
  await store.updateThread(row.id, settled.change);
  return settled.lines.length;
}

/** The robot's own turn on one conversation. Writes practice lines only. */
export async function stepThread(store: RobotStore, row: ApartmentRobotThread, now: Date): Promise<number> {
  if (row.paused) return 0;
  const lead = row.sandbox ? SANDBOX_LEAD : await store.lead(row);
  if (!lead) { await store.updateThread(row.id, { waitingOn: "Their form entry is no longer on file.", nextCheckAt: new Date(now.getTime() + 24 * 60 * 60 * 1000) }); return 0; }
  const lines = await store.lines(row.id);
  // Live: while a text of theirs has not gone yet, the robot writes nothing more on its own.
  if (!row.sandbox && hasWaitingText(lines) && (await store.mode()) === "live") { await store.updateThread(row.id, { nextCheckAt: new Date(now.getTime() + 24 * 60 * 60 * 1000) }); return 0; }
  return write(store, row, robotNextStep(toRobotThread(row, lead, lines, now), now), now, "clock", lines);
}

/** One round for the scheduler: every conversation whose turn has come, a few at a time. Does nothing at all while the robot is off. */
export async function runRobotRound(store: RobotStore, now: Date, limit = 20): Promise<{ skipped: "off" } | { looked: number; wrote: number }> {
  if ((await store.mode()) === "off") return { skipped: "off" };
  const rows = await store.due(now, limit);
  let wrote = 0;
  for (const row of rows) wrote += await stepThread(store, row, now);
  return { looked: rows.length, wrote };
}

/**
 * A new form lead that is the robot's. With the robot off nothing is written. One conversation per phone number:
 * a person who fills in a second form keeps their conversation (and their "stop", which the robot never clears).
 */
export async function openRobotThread(store: RobotStore, lead: { inquiryId: number; locatorTeamId: number | null; name: string; phoneE164: string | null }, now: Date): Promise<number | null> {
  if ((await store.mode()) === "off" || !lead.phoneE164) return null;
  const existing = await store.threadByPhone(lead.phoneE164);
  if (existing) {
    if (existing.sandbox) return null;
    await store.updateThread(existing.id, { inquiryId: lead.inquiryId, locatorTeamId: lead.locatorTeamId, name: lead.name });
    await store.addLines(existing.id, [{ direction: "note", kind: "tell_peter", body: `${lead.name} filled in a form again.`, why: "Same phone number, so it stays one conversation.", status: "open", counts: false }], now);
    return existing.id;
  }
  return store.insertThread({ inquiryId: lead.inquiryId, locatorTeamId: lead.locatorTeamId, name: lead.name, phoneE164: lead.phoneE164, stage: "new", nextCheckAt: now });
}

/**
 * A text from the renter. Stop wins at any stage and at any hour. Until Peter's Mac is connected the only way in
 * is the box on the Robot tab, and that box is for made-up practice renters only (the router refuses others).
 */
export async function robotReceive(store: RobotStore, threadId: number, text: string, now: Date, given?: string[]): Promise<DeskResult> {
  const openTimes = given ?? (await store.openTimes?.(now)) ?? [];
  const body = text.trim().slice(0, 1000);
  if (!body) return problem("Type what they texted.");
  const row = await store.thread(threadId);
  if (!row) return problem("That conversation is gone.");
  const lead = row.sandbox ? SANDBOX_LEAD : await store.lead(row);
  if (!lead) return problem("Their form entry is no longer on file.");
  // Live: they wrote first, so a text that has not gone yet is out of date. It is thrown away and the robot answers what they said.
  if (!row.sandbox && (await store.mode()) === "live") await dropWaiting(store, threadId, now);
  const before = await store.lines(threadId);
  await store.addLines(threadId, [{ direction: "in", kind: "text", body, why: null, status: "received", counts: false }], now);
  await store.updateThread(threadId, { lastInAt: now });
  const step = robotOnReply(toRobotThread({ ...row, lastInAt: now }, lead, before, now), body, openTimes, undefined, now);
  // A paused conversation still hears "stop" (and their own "start"); anything else is kept and waits for Peter.
  if (row.paused && !step.optOut && !step.optIn) return { ok: true };
  await write(store, { ...row, lastInAt: now }, step, now, "reply", before);
  return { ok: true };
}

/** They tapped a heart on a community: that is the one they want to see. Read by the rules as "I'd like a tour". */
export async function robotHeart(store: RobotStore, threadId: number, handle: string, now: Date, given?: string[]): Promise<DeskResult> {
  const openTimes = given ?? (await store.openTimes?.(now)) ?? [];
  const row = await store.thread(threadId);
  if (!row) return problem("That conversation is gone.");
  if (row.stage === "stopped" || row.optedOutAt) return problem("They said stop.");
  const community = await store.community(handle);
  if (!community) return problem("That community is not on the site any more.");
  const tour: DeskChange = { tourCommunityId: community.id, tourCommunity: community.name, tourEscortOnly: community.escortOnly, tourGuestCardSent: false, tourWhen: null, tourAt: null };
  await store.updateThread(threadId, tour);
  await store.closeNotes(threadId, { kind: "guest_card" }, now);
  await store.addLines(threadId, [{ direction: "in", kind: "text", body: `♥ Tapped the heart on ${community.name}.`, why: "A heart on their list, not a text.", status: "received", counts: false }], now);
  if (row.paused) return { ok: true };
  const lead = row.sandbox ? SANDBOX_LEAD : await store.lead(row);
  if (!lead) return problem("Their form entry is no longer on file.");
  const next = { ...row, ...tour } as ApartmentRobotThread;
  const lines = (await store.lines(threadId)).filter((line) => !(line.kind === "guest_card" && line.status === "open"));
  await write(store, next, robotOnReply(toRobotThread(next, lead, lines, now), "I'd like a tour", openTimes), now, "reply", lines);
  return { ok: true };
}

export type DeskAction =
  | { do: "pause" } | { do: "resume" }
  /** Peter takes the conversation; the robot writes nothing more on it. */
  | { do: "take" }
  /** Peter gives it back to the robot. */
  | { do: "hand_back" }
  | { do: "guest_card_sent" }
  | { do: "tour_time"; at: Date }
  | { do: "note_done"; id: number }
  /** Practice renters only. */
  | { do: "skip_day" } | { do: "remove" };

/** What Peter (or a team lead) does on the Robot tab. None of these sends anything. */
export async function deskAct(store: RobotStore, threadId: number, action: DeskAction, now: Date): Promise<DeskResult> {
  const row = await store.thread(threadId);
  if (!row) return problem("That conversation is gone.");
  const stopped = row.stage === "stopped" || Boolean(row.optedOutAt);
  const again = async () => { const fresh = await store.thread(threadId); if (fresh) await stepThread(store, fresh, now); };
  switch (action.do) {
    case "pause": await store.updateThread(threadId, { paused: true }); return { ok: true };
    case "resume": await store.updateThread(threadId, { paused: false, nextCheckAt: now }); await again(); return { ok: true };
    case "take":
      if (stopped) return problem("They said stop.");
      // Peter has it: nothing the robot wrote and has not sent goes out after this.
      if (!row.sandbox) await dropWaiting(store, threadId, now);
      await store.updateThread(threadId, { stage: "with_peter", waitingOn: null }); return { ok: true };
    case "hand_back":
      if (stopped) return problem("They said stop. Only their own START brings them back.");
      if (row.stage !== "with_peter") return problem("The robot already has this one.");
      await store.updateThread(threadId, handBack(row, now)); return { ok: true };
    case "guest_card_sent":
      if (!row.tourCommunity) return problem("No community is picked for a tour yet.");
      await store.updateThread(threadId, { tourGuestCardSent: true, nextCheckAt: now });
      await store.closeNotes(threadId, { kind: "guest_card" }, now);
      if (!row.paused) await again();
      return { ok: true };
    case "tour_time":
      if (!row.tourCommunity) return problem("No community is picked for a tour yet.");
      if (!(action.at.getTime() > now.getTime())) return problem("Pick a time that has not passed.");
      await store.updateThread(threadId, { tourAt: action.at, tourWhen: tourTimeText(action.at), nextCheckAt: now, ...(row.stage === "tour_set" ? { stage: "tour_wanted" as const } : {}) });
      if (!row.paused) await again();
      return { ok: true };
    case "note_done": await store.closeNotes(threadId, { id: action.id }, now); return { ok: true };
    case "skip_day":
      if (!row.sandbox) return problem("Only a practice renter's clock can be moved.");
      await store.shift(threadId, 24 * 60 * 60 * 1000);
      await store.updateThread(threadId, { nextCheckAt: now });
      if (!row.paused) await again();
      return { ok: true };
    case "remove":
      if (!row.sandbox) return problem("Only a practice renter can be removed.");
      await store.removeThread(threadId); return { ok: true };
  }
}

/** A made-up renter for Peter to try the robot on. Its number is from the range kept for examples; nobody has it. */
export async function startSandbox(store: RobotStore, name: string, now: Date): Promise<{ ok: true; id: number } | { ok: false; problem: string }> {
  if ((await store.mode()) === "off") return { ok: false, problem: "Turn practice on first (Peter does that on the apartments admin page)." };
  const clean = name.trim().replace(/\s+/g, " ").slice(0, 80);
  if (clean.length < 2) return { ok: false, problem: "Give the practice renter a name." };
  for (const phone of SANDBOX_PHONES) {
    if (await store.threadByPhone(phone)) continue;
    const id = await store.insertThread({ inquiryId: null, locatorTeamId: null, name: clean, phoneE164: phone, sandbox: true, stage: "new", nextCheckAt: now });
    const row = await store.thread(id);
    if (row) await stepThread(store, row, now);
    return { ok: true, id };
  }
  return { ok: false, problem: "There are 100 practice renters already. Remove a few first." };
}
