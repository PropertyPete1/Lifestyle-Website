import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "../shared/apartments";
import { ROBOT_MAX_STARTS_PER_DAY, robotTexts } from "../shared/apartmentsRobot";
import { ROBOT_LIVE_BUILT, ROBOT_MODES, ROBOT_PRACTICE_LINK, robotMode, type DeskLead, type RobotMode } from "../shared/apartmentsRobotDesk";
import { MAC_APPROVAL_GOOD_FOR_MS, MAC_HAND_OUT_AGAIN_MS, wipedThread } from "../shared/apartmentsRobotMac";
import {
  ROBOT_PACE, afterSent, holdReason, isActivelyTexting, liveWordMatches, nextNineCentral, notBeforeFrom, pickWait, readMacLiveCall, readOnSent, sendMode, sentStartsToday, settleLive,
  type SendMode,
} from "../shared/apartmentsRobotSend";
import { PHONE_FINE, PHONE_PROBE_EVERY_MS, PHONE_RETRY_MS, PHONE_SILENT_AFTER_MS, afterNotLeft, phoneHeld, phoneNotice, readPhoneState, watchWithPhone, withPhoneText, type PhoneState } from "../shared/apartmentsRobotPhone";
import { macWatch } from "../shared/apartmentsRobotWatch";
import { deskAct, openRobotThread, robotHeart, robotReceive, runRobotRound, startSandbox, type RobotStore } from "./apartmentsRobotDesk";
import { handleMacCall, hashMacKey, type MacStore } from "./apartmentsRobotMac";
import { approveLive, dropLive, handOutLive, switchRobot, takeBackLive, takeReportLive } from "./apartmentsRobotSend";

/*
 * Made-up renters only, kept in memory. NO TEXT IS SENT HERE: there is no phone, no Mac and no network in these
 * tests. "The Mac" is the test calling the same two functions the Mac's door calls. The mode is forced to "live"
 * in the made-up store; on the real site live is off until Peter types the word (the first tests hold that).
 */
const NOON = new Date("2026-12-28T18:00:00Z"); // noon Central, a Monday
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const at = (ms: number, from: Date = NOON) => new Date(from.getTime() + ms);
const REAL = "+12107771234";
const FORM_LEAD: DeskLead = { consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null };
const OAKS = "a".repeat(16);
const ESCORT = "b".repeat(16);
const jamie = { inquiryId: 5, locatorTeamId: null, name: "Jamie Rivera", phoneE164: REAL };

function world(options: { mode?: RobotMode; send?: SendMode; lead?: (DeskLead & { robots?: boolean }) | null; list?: boolean; random?: () => number } = {}) {
  const threads = new Map<number, ApartmentRobotThread>();
  const messages: ApartmentRobotMessage[] = [];
  let nextThread = 1;
  let nextMessage = 1;
  const state = { mode: options.mode ?? ("live" as RobotMode), send: options.send ?? ("approve" as SendMode), lead: options.lead === undefined ? FORM_LEAD : options.lead, lists: [] as { name: string; handles: string[] }[], canList: options.list ?? true, phone: PHONE_FINE as PhoneState, phoneWrites: 0 };
  const desk: RobotStore = {
    mode: async () => state.mode,
    thread: async (id) => threads.get(id) ?? null,
    threadByPhone: async (phone) => [...threads.values()].find((row) => row.phoneE164 === phone) ?? null,
    insertThread: async (values) => {
      const id = nextThread++;
      threads.set(id, {
        id, inquiryId: values.inquiryId ?? null, locatorTeamId: values.locatorTeamId ?? null, name: values.name, phoneE164: values.phoneE164, sandbox: values.sandbox ?? false, stage: values.stage ?? "new", paused: false, optedOutAt: null,
        lastInAt: null, lastOutAt: null, nudges: 0, listPicks: null, listToken: null, tourCommunityId: null, tourCommunity: null, tourEscortOnly: false, tourGuestCardSent: false, tourWhen: null, tourAt: null, waitingOn: null,
        nextCheckAt: values.nextCheckAt ?? NOON, createdAt: NOON, updatedAt: NOON,
      });
      return id;
    },
    updateThread: async (id, change) => { const row = threads.get(id); if (row) threads.set(id, { ...row, ...change }); },
    due: async (now, limit) => [...threads.values()].filter((row) => !row.paused && row.nextCheckAt <= now).slice(0, limit),
    lead: async () => state.lead,
    lines: async (threadId) => messages.filter((line) => line.threadId === threadId),
    addLines: async (threadId, lines, now) => { for (const line of lines) messages.push({ handedAt: null, macRef: null, notBefore: null, waitMs: null, onSent: null, ...line, id: nextMessage++, threadId, createdAt: now, settledAt: line.settledAt ?? (line.status === "practice" || line.status === "received" ? now : null) }); },
    closeNotes: async (threadId, which) => { for (const line of messages) if (line.threadId === threadId && line.direction === "note" && line.status === "open" && ("id" in which ? line.id === which.id : line.kind === which.kind)) line.status = "done"; },
    pickList: async () => ({ handles: [OAKS, ESCORT], names: ["The Oaks", "Escort Ridge"] }),
    community: async (handle) => (handle === OAKS ? { id: 11, name: "The Oaks", escortOnly: false } : handle === ESCORT ? { id: 12, name: "Escort Ridge", escortOnly: true } : null),
    shift: async () => undefined,
    removeThread: async (threadId) => { threads.delete(threadId); },
    live: {
      send: async () => state.send,
      random: options.random ?? (() => 0.5),
      setLine: async (id, change) => { Object.assign(messages.find((line) => line.id === id)!, change); },
      phone: { read: async () => state.phone, write: async (next) => { state.phone = next; state.phoneWrites += 1; } },
      makeList: async (row, handles) => { if (!state.canList) return null; state.lists.push({ name: row.name, handles }); return { token: "t".repeat(48), url: `https://lifestyledesignrealty.com/apartments?list=${"t".repeat(48)}` }; },
    },
  };
  const mac: MacStore = {
    mode: async () => state.mode,
    line: async (id) => messages.find((line) => line.id === id) ?? null,
    thread: desk.thread,
    threadByPhone: desk.threadByPhone,
    approved: async (limit) => messages.filter((line) => line.status === "approved" && line.direction === "out").slice(0, limit),
    setLine: async (id, change) => { Object.assign(messages.find((line) => line.id === id)!, change); },
    addNote: async (threadId, body, why, now) => { messages.push({ id: nextMessage++, threadId, direction: "note", kind: "tell_peter", body, why, status: "open", counts: false, createdAt: now, settledAt: null, handedAt: null, macRef: null, notBefore: null, waitMs: null, onSent: null }); },
    hasRef: async (ref) => messages.some((line) => line.macRef === ref),
    stampRef: async (threadId, ref) => { const line = [...messages].reverse().find((item) => item.threadId === threadId && item.direction === "in" && !item.macRef); if (line) line.macRef = ref; },
    listenTo: async () => [...threads.values()].filter((row) => !row.sandbox).map((row) => row.phoneE164),
    wipeReal: async (now) => { for (const row of threads.values()) if (!row.sandbox) threads.set(row.id, { ...row, ...wipedThread(now) }); return 0; },
  };
  const deps = { desk, mac };
  const row = (id: number) => threads.get(id)!;
  const out = (id: number) => messages.filter((line) => line.threadId === id && line.direction === "out");
  const notes = (id: number) => messages.filter((line) => line.threadId === id && line.direction === "note");
  /** A real form lead whose hello the robot has written. */
  const lead = async (when: Date = NOON) => {
    const id = (await openRobotThread(desk, jamie, when))!;
    await runRobotRound(desk, when);
    return id;
  };
  /** What the Mac would do: ask, then say every text it was handed went. Returns the texts it was handed. */
  const macRound = async (when: Date) => {
    const handed = await handOutLive(deps, when);
    if (handed.texts.length) await takeReportLive(deps, { do: "report", sent: handed.texts.map((text) => text.id), failed: [], held: [], notLeft: [], unsure: [], received: [] }, when, robotReceive);
    return handed.texts;
  };
  const hears = (phone: string, body: string, when: Date, ref = `ref-${when.getTime()}`) => takeReportLive(deps, { do: "report", sent: [], failed: [], held: [], notLeft: [], unsure: [], received: [{ phoneE164: phone, body, ref }] }, when, robotReceive);
  return { desk, mac, deps, state, threads, messages, row, out, notes, lead, macRound, hears };
}

describe("live is off until Peter turns it on", () => {
  it("only the exact word 'live' in the setting is live, the plain switch cannot say it, and no way of sending is picked by default", () => {
    expect(ROBOT_LIVE_BUILT).toBe(true);
    expect(robotMode("live")).toBe("live");
    for (const value of [null, undefined, "", "LIVE", "Live", "on", "true", "live ", "auto", "approve"]) expect(robotMode(value)).toBe("off");
    expect(ROBOT_MODES).toEqual(["off", "practice"]);
    expect(sendMode(null)).toBe("off");
    expect(sendMode("yes")).toBe("off");
    expect(sendMode("approve")).toBe("approve");
    expect(sendMode("auto")).toBe("auto");
    expect(liveWordMatches("LIVE")).toBe(true);
    expect(liveWordMatches("live")).toBe(false);
    expect(liveWordMatches("")).toBe(false);
  });
});

describe("the owner's switch", () => {
  const deps = (built: boolean) => {
    const log: string[] = [];
    return { log, deps: { built, set: async (mode: RobotMode) => { log.push(`set ${mode}`); }, wipePractice: async () => { log.push("wipe"); return 4; } } };
  };

  it("refuses live until it is all built, whatever is typed, and changes nothing", async () => {
    const { log, deps: d } = deps(false);
    expect(await switchRobot(d, { mode: "live", word: "LIVE" }, NOON)).toMatchObject({ ok: false });
    expect(log).toEqual([]);
  });

  it("once built, turns live on only with the word typed in, and clears real renters' practice lines first", async () => {
    const { log, deps: d } = deps(true);
    for (const word of [undefined, "", "live", "yes", "LIVE!"]) expect(await switchRobot(d, { mode: "live", word }, NOON)).toEqual({ ok: false, problem: "Type LIVE in the box to turn live on." });
    expect(log).toEqual([]);
    expect(await switchRobot(d, { mode: "live", word: " LIVE " }, NOON)).toEqual({ ok: true, wiped: 4 });
    expect(log).toEqual(["wipe", "set live"]);
    expect(await switchRobot(d, { mode: "off" }, NOON)).toEqual({ ok: true, wiped: 0 });
    expect(await switchRobot(d, { mode: "practice" }, NOON)).toEqual({ ok: true, wiped: 0 });
    expect(log).toEqual(["wipe", "set live", "set off", "set practice"]);
  });

  it("the site's own routes: live has one door, it hands in the built flag, and the plain switch cannot say live", () => {
    const router = readFileSync(new URL("./apartmentsRouter.ts", import.meta.url), "utf8");
    expect(router.match(/switchRobot\(/g)).toHaveLength(1);
    expect(router).toContain("switchRobot({ built: ROBOT_LIVE_BUILT,");
    expect(router).toContain("setRobot: adminProcedure.input(z.object({ mode: z.enum(ROBOT_MODES) }))");
    expect(router.match(/setSiteSetting\(ROBOT_SETTING/g)).toHaveLength(2);
  });
});

describe("the random wait (Peter, Dec 28: 1 to 2 minutes when they are texting, 5 to 10 minutes when not)", () => {
  it("is 60 to 120 seconds when active and 5 to 10 minutes when not, in whole seconds", () => {
    for (let i = 0; i <= 100; i += 1) {
      const active = pickWait(true, null, () => i / 100);
      const idle = pickWait(false, null, () => i / 100);
      expect(active).toBeGreaterThanOrEqual(60 * SECOND); expect(active).toBeLessThanOrEqual(120 * SECOND); expect(active % SECOND).toBe(0);
      expect(idle).toBeGreaterThanOrEqual(5 * MINUTE); expect(idle).toBeLessThanOrEqual(10 * MINUTE); expect(idle % SECOND).toBe(0);
    }
    expect(pickWait(true, null, () => 0.999999)).toBe(120 * SECOND);
    expect(pickWait(false, null, () => 0)).toBe(5 * MINUTE);
  });

  it("is never the same wait twice in a row, even when the dice keep landing the same", () => {
    for (const roll of [0, 0.5, 0.999999]) {
      const first = pickWait(true, null, () => roll);
      const second = pickWait(true, first, () => roll);
      expect(second).not.toBe(first);
      expect(second).toBeGreaterThanOrEqual(ROBOT_PACE.active.min); expect(second).toBeLessThanOrEqual(ROBOT_PACE.active.max);
      const slow = pickWait(false, pickWait(false, null, () => roll), () => roll);
      expect(slow).not.toBe(pickWait(false, null, () => roll));
      expect(slow).toBeGreaterThanOrEqual(ROBOT_PACE.idle.min); expect(slow).toBeLessThanOrEqual(ROBOT_PACE.idle.max);
    }
  });

  it("'actively texting' means their text came within ten minutes of the last text either way; the robot's own turn never is", () => {
    const line = (direction: "in" | "out", status: ApartmentRobotMessage["status"], when: Date) => ({ direction, kind: "text" as const, status, createdAt: when, settledAt: when });
    expect(isActivelyTexting("reply", [line("out", "sent", at(-3 * MINUTE))], NOON)).toBe(true);
    expect(isActivelyTexting("reply", [line("in", "received", at(-9 * MINUTE))], NOON)).toBe(true);
    expect(isActivelyTexting("reply", [line("out", "sent", at(-11 * MINUTE))], NOON)).toBe(false);
    expect(isActivelyTexting("reply", [], NOON)).toBe(false);
    // A text that never went (a draft, a thrown-away one, a practice line) is not a text between them.
    expect(isActivelyTexting("reply", [line("out", "draft", at(-MINUTE)), line("out", "dropped", at(-MINUTE)), line("out", "practice", at(-MINUTE))], NOON)).toBe(false);
    expect(isActivelyTexting("clock", [line("in", "received", at(-MINUTE))], NOON)).toBe(false);
  });

  it("outside 9 AM to 8 PM Central a text waits for 9 AM plus its wait; the stop confirmation alone goes at any hour", () => {
    expect(notBeforeFrom(NOON, 90 * SECOND)).toEqual(at(90 * SECOND));
    const late = new Date("2026-12-29T01:59:00Z"); // 7:59 PM Central
    expect(notBeforeFrom(late, 90 * SECOND)).toEqual(new Date("2026-12-29T15:01:30Z")); // 9:01:30 AM Central the next day
    const night = new Date("2026-12-29T09:00:00Z"); // 3 AM Central
    expect(notBeforeFrom(night, 6 * MINUTE)).toEqual(new Date("2026-12-29T15:06:00Z"));
    expect(notBeforeFrom(night, 90 * SECOND, true)).toEqual(new Date("2026-12-29T09:01:30Z"));
    // The night the clocks go forward (Mar 14, 2027): 9 AM is still 9 AM.
    expect(nextNineCentral(new Date("2027-03-14T04:00:00Z"))).toEqual(new Date("2027-03-14T14:00:00Z"));
    expect(nextNineCentral(new Date("2027-11-07T03:00:00Z"))).toEqual(new Date("2027-11-07T15:00:00Z"));
  });
});

describe("a conversation in live, every text waiting for Peter's tap", () => {
  it("a new form lead's hello is a draft; the conversation has not moved and the Mac is handed nothing", async () => {
    const w = world();
    const id = await w.lead();
    expect(w.out(id)).toHaveLength(1);
    expect(w.out(id)[0]).toMatchObject({ status: "draft", body: robotTexts.hello({ name: "Jamie Rivera" }), notBefore: null });
    expect(w.row(id)).toMatchObject({ stage: "new", lastOutAt: null, waitingOn: "A text is waiting for your tap." });
    expect((await handOutLive(w.deps, at(HOUR))).texts).toEqual([]);
    // While it waits the robot writes nothing more on its own, however often the round runs.
    await runRobotRound(w.desk, at(25 * HOUR));
    await runRobotRound(w.desk, at(50 * HOUR));
    expect(w.out(id)).toHaveLength(1);
  });

  it("his tap starts the wait; the Mac gets it only after the wait, and the conversation moves only when the Mac says it went", async () => {
    const w = world();
    const id = await w.lead();
    const hello = w.out(id)[0];
    expect(await approveLive(w.deps, hello.id, at(MINUTE))).toEqual({ ok: true });
    expect(hello.status).toBe("approved");
    const wait = hello.notBefore!.getTime() - at(MINUTE).getTime();
    expect(wait).toBeGreaterThanOrEqual(5 * MINUTE); expect(wait).toBeLessThanOrEqual(10 * MINUTE);
    expect((await handOutLive(w.deps, at(-SECOND, hello.notBefore!))).texts).toEqual([]);
    expect(w.row(id).stage).toBe("new");
    const handed = await handOutLive(w.deps, hello.notBefore!);
    expect(handed).toMatchObject({ mode: "live", practice: false, texts: [{ id: hello.id, to: REAL, name: "Jamie Rivera", body: hello.body }], listen: [REAL] });
    // Handed out, not yet reported: still not moved, and not handed out twice.
    expect(w.row(id)).toMatchObject({ stage: "new", lastOutAt: null });
    expect((await handOutLive(w.deps, at(MINUTE, hello.notBefore!))).texts).toEqual([]);
    const went = at(2 * MINUTE, hello.notBefore!);
    expect(await takeReportLive(w.deps, { do: "report", sent: [hello.id], failed: [], held: [], notLeft: [], unsure: [], received: [] }, went, robotReceive)).toMatchObject({ sent: 1, ignored: 0 });
    expect(hello).toMatchObject({ status: "sent", settledAt: went });
    expect(w.row(id)).toMatchObject({ stage: "hello_sent", lastOutAt: went, waitingOn: null });
    // A text that went is never handed out again, and a second "sent" for it changes nothing.
    expect((await handOutLive(w.deps, at(HOUR, went))).texts).toEqual([]);
    expect(await takeReportLive(w.deps, { do: "report", sent: [hello.id], failed: [], held: [], notLeft: [], unsure: [], received: [] }, at(HOUR, went), robotReceive)).toMatchObject({ sent: 0, ignored: 1 });
    expect(w.row(id).lastOutAt).toEqual(went);
  });

  it("'Throw away' moves nothing, and 'Take it back' undoes an approval before the Mac has it", async () => {
    const w = world();
    const id = await w.lead();
    const hello = w.out(id)[0];
    await approveLive(w.deps, hello.id, at(MINUTE));
    expect(await takeBackLive(w.deps, hello.id, at(2 * MINUTE))).toEqual({ ok: true });
    expect(hello).toMatchObject({ status: "draft", notBefore: null });
    expect((await handOutLive(w.deps, at(HOUR))).texts).toEqual([]);
    expect(await dropLive(w.deps, hello.id, at(3 * MINUTE))).toEqual({ ok: true });
    expect(hello.status).toBe("dropped");
    expect(w.row(id)).toMatchObject({ stage: "new", lastOutAt: null, nudges: 0 });
    expect((await handOutLive(w.deps, at(HOUR))).texts).toEqual([]);
    expect(await approveLive(w.deps, hello.id, at(4 * MINUTE))).toMatchObject({ ok: false });
    // In the Mac's hands it can be neither thrown away nor taken back: it may be going out this second.
    await runRobotRound(w.desk, at(25 * HOUR));
    const again = w.out(id)[1];
    await approveLive(w.deps, again.id, at(25 * HOUR));
    await handOutLive(w.deps, again.notBefore!);
    expect(await dropLive(w.deps, again.id, at(MINUTE, again.notBefore!))).toEqual({ ok: false, problem: "Your Mac has that one right now." });
    expect(await takeBackLive(w.deps, again.id, at(MINUTE, again.notBefore!))).toMatchObject({ ok: false });
  });

  it("when they write before a draft went, the draft is thrown away and the robot answers what they said", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    const [first] = await w.macRound(at(10 * MINUTE));
    expect(first.body).toBe(robotTexts.hello({ name: "Jamie Rivera" }));
    await w.hears(REAL, "next month. 2 bed downtown, under 1500. good credit, no evictions", at(12 * MINUTE));
    const list = w.out(id)[1];
    expect(list.status).toBe("approved");
    await w.hears(REAL, "actually can you call me", at(12 * MINUTE + 20 * SECOND), "ref-second");
    expect(list.status).toBe("dropped");
    // The list and the "how it works" text that follows it are both out of date now.
    expect(w.out(id).map((line) => line.status)).toEqual(["sent", "dropped", "dropped", "approved"]);
    expect(w.out(id)[2].body).toBe(robotTexts.howItWorks());
    expect(w.out(id)[3].body).toBe(robotTexts.callComing());
    expect(w.row(id).stage).toBe("with_peter");
  });
});

describe("a conversation in live, texts going on their own", () => {
  it("answers in 1 to 2 minutes while they are texting and in 5 to 10 when they are not, with the real list link", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    const hello = w.out(id)[0];
    expect(hello.status).toBe("approved");
    const helloWait = hello.notBefore!.getTime() - NOON.getTime();
    expect(helloWait).toBeGreaterThanOrEqual(5 * MINUTE); expect(helloWait).toBeLessThanOrEqual(10 * MINUTE);
    expect(await w.macRound(at(4 * MINUTE))).toEqual([]);
    const went = hello.notBefore!;
    expect(await w.macRound(went)).toHaveLength(1);
    expect(w.row(id).stage).toBe("hello_sent");

    // They answer three minutes later: actively texting.
    const yesAt = at(3 * MINUTE, went);
    expect(await w.hears(REAL, "next month. 2 bed downtown, under 1500. good credit, no evictions", yesAt)).toMatchObject({ received: 1 });
    const list = w.out(id)[1];
    expect(list.status).toBe("approved");
    const listWait = list.notBefore!.getTime() - yesAt.getTime();
    expect(listWait).toBeGreaterThanOrEqual(60 * SECOND); expect(listWait).toBeLessThanOrEqual(120 * SECOND);
    expect(list.body).not.toContain(ROBOT_PRACTICE_LINK);
    expect(list.body).toContain(`https://lifestyledesignrealty.com/apartments?list=${"t".repeat(48)}`);
    expect(w.state.lists).toEqual([{ name: "Jamie Rivera", handles: [OAKS, ESCORT] }]);
    // The list is theirs at once; "list sent" only once it really went.
    expect(w.row(id)).toMatchObject({ stage: "hello_sent", listToken: "t".repeat(48) });
    expect(await w.macRound(at(59 * SECOND, yesAt))).toEqual([]);
    // The list goes first and "how it works" right behind it, in the same round and in that order.
    expect((await w.macRound(list.notBefore!)).map((text) => text.body)).toEqual([list.body]);
    expect((await w.macRound(at(15 * SECOND, list.notBefore!))).map((text) => text.body)).toEqual([robotTexts.howItWorks()]);
    expect(list.body).toMatch(/:\n\nhttps:\/\/lifestyledesignrealty\.com\/apartments\?list=t+\n\nTell me which ones you like/);
    expect(w.row(id).stage).toBe("list_sent");

    // They answer an hour later: not active any more, so 5 to 10 minutes.
    const lateAt = at(HOUR, list.notBefore!);
    await w.hears(REAL, "is this a bot?", lateAt);
    const bot = w.out(id)[3];
    expect(bot.body).toBe(robotTexts.bot());
    const botWait = bot.notBefore!.getTime() - lateAt.getTime();
    expect(botWait).toBeGreaterThanOrEqual(5 * MINUTE); expect(botWait).toBeLessThanOrEqual(10 * MINUTE);
    // No text holds a pay word or a number that could be one.
    // ("How it works" says the apartment pays Peter, which he wants every renter told; it names no amount.)
    for (const line of w.out(id).filter((item) => item.body !== robotTexts.howItWorks())) expect(line.body).not.toMatch(/commission|bonus|escort|%|\$|pays/i);
    expect(robotTexts.howItWorks()).not.toMatch(/commission|bonus|escort|%|\$|\d{2,}/i);
  });

  it("two waits in a row are never the same, even with the same dice", async () => {
    const w = world({ send: "auto", random: () => 0.25 });
    const id = await w.lead();
    await w.macRound(w.out(id)[0].notBefore!);
    await w.hears(REAL, "who is this", at(HOUR), "ref-who-1");
    await w.macRound(w.out(id)[1].notBefore!);
    await w.hears(REAL, "who is this", at(3 * HOUR), "ref-who-2");
    const waits = w.out(id).map((line) => line.waitMs);
    expect(waits[1]).not.toBe(waits[0]);
    expect(waits[2]).not.toBe(waits[1]);
  });

  it("a list that cannot be made is never sent as a text with no link: it goes to Peter", async () => {
    const w = world({ send: "auto", list: false });
    const id = await w.lead();
    await w.macRound(w.out(id)[0].notBefore!);
    await w.hears(REAL, "next month. 2 bed downtown, under 1500. good credit, no evictions", at(HOUR));
    expect(w.out(id)).toHaveLength(1);
    expect(w.notes(id).map((note) => note.why)).toContain("The list link could not be made.");
    expect(w.row(id).stage).toBe("with_peter");
    // With a tap instead: the tap is refused and the text stays a draft.
    const tap = world({ send: "approve", list: false });
    const other = await tap.lead();
    await approveLive(tap.deps, tap.out(other)[0].id, NOON);
    await tap.macRound(tap.out(other)[0].notBefore!);
    await tap.hears(REAL, "next month. 2 bed downtown, under 1500. good credit, no evictions", at(HOUR));
    const draft = tap.out(other)[1];
    expect(draft.body).toContain(ROBOT_PRACTICE_LINK);
    expect(await approveLive(tap.deps, draft.id, at(HOUR + MINUTE))).toMatchObject({ ok: false });
    expect(draft.status).toBe("draft");
  });

  it("a heart on the list they were sent asks for a tour; the guest card still comes before any confirmation", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    await w.macRound(w.out(id)[0].notBefore!);
    await w.hears(REAL, "next month. 2 bed downtown, under 1500. good credit, no evictions", at(HOUR));
    await w.macRound(w.out(id)[1].notBefore!);
    await w.macRound(at(15 * SECOND, w.out(id)[1].notBefore!));
    expect(await robotHeart(w.desk, id, OAKS, at(2 * HOUR))).toEqual({ ok: true });
    const ask = w.out(id)[3];
    expect(ask).toMatchObject({ status: "approved", body: robotTexts.askTourTime({ name: "Jamie Rivera" }, "The Oaks") });
    expect(w.notes(id).some((note) => note.kind === "guest_card" && note.status === "open")).toBe(true);
    await w.macRound(ask.notBefore!);
    expect(w.row(id).stage).toBe("tour_wanted");
    expect(w.out(id).some((line) => /You're set/.test(line.body))).toBe(false);
  });
});

describe("every rule is checked again when a text is handed to the Mac", () => {
  const approvedHello = async (options: Parameters<typeof world>[0] = {}) => {
    const w = world({ send: "auto", ...options });
    const id = await w.lead();
    return { w, id, hello: w.out(id)[0] };
  };

  it("stop: nothing more goes but the confirmation, which goes at any hour; a text already approved is thrown away", async () => {
    const { w, id, hello } = await approvedHello();
    await w.macRound(hello.notBefore!);
    await w.hears(REAL, "next month. 2 bed downtown, under 1500. good credit, no evictions", at(HOUR));
    const list = w.out(id)[1];
    const night = new Date("2026-12-29T05:00:00Z"); // 11 PM Central
    // The list text is in the Mac's hands when STOP arrives, so it cannot be recalled by the drop; the hand-out rule still stops it.
    list.handedAt = at(-MINUTE, night);
    expect(await w.hears(REAL, "STOP", night)).toMatchObject({ received: 1 });
    expect(w.row(id)).toMatchObject({ stage: "stopped", optedOutAt: night });
    const confirmation = w.out(id)[3];
    expect(confirmation.body).toBe(robotTexts.stopped());
    expect(w.out(id)[2]).toMatchObject({ body: robotTexts.howItWorks(), status: "dropped" });
    expect(confirmation.notBefore!.getTime() - night.getTime()).toBeLessThanOrEqual(10 * MINUTE);
    const handed = await handOutLive(w.deps, at(MAC_HAND_OUT_AGAIN_MS + MINUTE, night));
    expect(handed.texts.map((text) => text.id)).toEqual([]);
    // The older list text was looked at first and thrown away; the confirmation goes on the next ask.
    expect(list.status).toBe("dropped");
    const next = await handOutLive(w.deps, at(MAC_HAND_OUT_AGAIN_MS + 2 * MINUTE, night));
    expect(next.texts.map((text) => text.id)).toEqual([confirmation.id]);
    await takeReportLive(w.deps, { do: "report", sent: [confirmation.id], failed: [], held: [], notLeft: [], unsure: [], received: [] }, at(MAC_HAND_OUT_AGAIN_MS + 3 * MINUTE, night), robotReceive);
    // After that, nothing: not on the robot's own turn, not on anything else they write.
    await runRobotRound(w.desk, at(72 * HOUR));
    await w.hears(REAL, "hello?", at(73 * HOUR));
    expect(w.out(id)).toHaveLength(4);
    expect((await handOutLive(w.deps, at(74 * HOUR))).texts).toEqual([]);
  });

  it("hours: a text whose wait ends after 8 PM waits for the morning, and nothing is handed out at night", async () => {
    const evening = new Date("2026-12-29T01:57:00Z"); // 7:57 PM Central
    const w = world({ send: "auto" });
    const id = (await openRobotThread(w.desk, jamie, evening))!;
    await runRobotRound(w.desk, evening);
    const hello = w.out(id)[0];
    expect(hello.notBefore!.getTime()).toBeGreaterThan(new Date("2026-12-29T15:00:00Z").getTime());
    expect((await handOutLive(w.deps, new Date("2026-12-29T03:00:00Z"))).texts).toEqual([]);
    // Even a text whose wait is over is held at night (an approval can be given at any hour).
    hello.notBefore = evening;
    expect((await handOutLive(w.deps, new Date("2026-12-29T03:00:00Z"))).texts).toEqual([]);
    expect((await handOutLive(w.deps, new Date("2026-12-29T02:01:00Z"))).texts).toEqual([]); // 8:01 PM
    expect((await handOutLive(w.deps, new Date("2026-12-29T09:00:00Z"))).texts).toEqual([]); // 3 AM
  });

  it("an approval over 12 hours old goes back to waiting for a tap; a paused conversation hands out nothing", async () => {
    const { w, id, hello } = await approvedHello();
    await deskAct(w.desk, id, { do: "pause" }, NOON);
    expect((await handOutLive(w.deps, hello.notBefore!)).texts).toEqual([]);
    await w.desk.updateThread(id, { paused: false });
    expect((await handOutLive(w.deps, at(MAC_APPROVAL_GOOD_FOR_MS + MINUTE))).texts).toEqual([]);
    expect(hello).toMatchObject({ status: "draft", notBefore: null });
    expect(w.row(id).waitingOn).toMatch(/needs your tap/);
  });

  it("their standing is read fresh: an outside agent's lead, another locator's, no agreement to texts, or a form entry that is gone is thrown away, never handed out", async () => {
    for (const lead of [{ ...FORM_LEAD, subscriberId: 9 }, { ...FORM_LEAD, robots: false }, { ...FORM_LEAD, consentText: null }, { ...FORM_LEAD, consentText: "I agree to be emailed." }, null]) {
      const { w, hello } = await approvedHello();
      w.state.lead = lead;
      expect((await handOutLive(w.deps, hello.notBefore!)).texts).toEqual([]);
      expect(hello.status).toBe("dropped");
    }
  });

  it("the day's count: after three texts the robot started went today, a fourth waits", async () => {
    const { w, id, hello } = await approvedHello();
    for (let i = 0; i < ROBOT_MAX_STARTS_PER_DAY; i += 1) w.messages.push({ id: 900 + i, threadId: id, direction: "out", kind: "text", body: "earlier", why: null, status: "sent", counts: true, createdAt: at(-HOUR), settledAt: at(-HOUR), handedAt: at(-HOUR), macRef: null, notBefore: null, waitMs: null, onSent: null });
    expect(sentStartsToday(w.messages.filter((line) => line.threadId === id), NOON)).toBe(3);
    expect((await handOutLive(w.deps, hello.notBefore!)).texts).toEqual([]);
    expect(hello.status).toBe("approved");
  });

  it("the reasons, one by one", () => {
    const thread = { sandbox: false, phoneE164: REAL, name: "Jamie Rivera", paused: false, stage: "new" as const, optedOutAt: null };
    const line = { direction: "out" as const, kind: "text" as const, status: "approved" as const, counts: true, createdAt: NOON, settledAt: NOON, handedAt: null, notBefore: at(MINUTE) };
    const base = { mode: "live" as RobotMode, send: "auto" as SendMode, thread, lead: FORM_LEAD, line, now: at(2 * MINUTE), sentStartsToday: 0 };
    expect(holdReason(base)).toBeNull();
    expect(holdReason({ ...base, mode: "practice" })).toBe("The robot is not live.");
    expect(holdReason({ ...base, mode: "off" })).toBe("The robot is not live.");
    expect(holdReason({ ...base, send: "off" })).toBe("No way of sending is picked.");
    expect(holdReason({ ...base, thread: { ...thread, sandbox: true } })).toBe("Not a real renter.");
    expect(holdReason({ ...base, thread: { ...thread, phoneE164: "+12105550123" } })).toBe("Not a real renter.");
    expect(holdReason({ ...base, line: { ...line, status: "draft" } })).toBe("Not an approved text.");
    expect(holdReason({ ...base, line: { ...line, status: "sent" } })).toBe("Not an approved text.");
    expect(holdReason({ ...base, line: { ...line, direction: "note" } })).toBe("Not an approved text.");
    expect(holdReason({ ...base, line: { ...line, notBefore: null } })).toBe("Its wait is not over.");
    expect(holdReason({ ...base, now: at(30 * SECOND) })).toBe("Its wait is not over.");
    expect(holdReason({ ...base, thread: { ...thread, phoneE164: "+442071234567" } })).toBe("There is no US mobile number on file.");
    expect(holdReason({ ...base, thread: { ...thread, paused: true } })).toBe("Paused.");
    expect(holdReason({ ...base, thread: { ...thread, stage: "stopped" } })).toBe("They said stop.");
    expect(holdReason({ ...base, thread: { ...thread, optedOutAt: at(-HOUR) } })).toBeNull(); // written after their stop: the confirmation
    expect(holdReason({ ...base, thread: { ...thread, optedOutAt: at(HOUR) } })).toBe("They said stop.");
    expect(holdReason({ ...base, sentStartsToday: 3 })).toBe("Enough texts for one day.");
    expect(holdReason({ ...base, sentStartsToday: 3, line: { ...line, counts: false } })).toBeNull(); // an answer to their own text
    expect(holdReason({ ...base, line: { ...line, handedAt: at(MINUTE) } })).toBe("The Mac has it.");
  });
});

describe("what the Mac reports in live", () => {
  it("'sent' is taken only for a text this site handed out; anything else is ignored and moves nothing", async () => {
    const w = world();
    const id = await w.lead();
    const hello = w.out(id)[0];
    const report = (sent: number[]) => takeReportLive(w.deps, { do: "report", sent, failed: [], held: [], notLeft: [], unsure: [], received: [] }, at(HOUR), robotReceive);
    expect(await report([hello.id])).toMatchObject({ sent: 0, ignored: 1 }); // a draft
    await approveLive(w.deps, hello.id, NOON);
    expect(await report([hello.id, 4040])).toMatchObject({ sent: 0, ignored: 2 }); // approved but never handed out; and an id that does not exist
    expect(hello.status).toBe("approved");
    expect(w.row(id)).toMatchObject({ stage: "new", lastOutAt: null });
    // A practice renter's line is never marked sent, whatever the Mac says.
    const practice = await startSandbox(w.desk, "Test Renter", NOON);
    if (!practice.ok) throw new Error(practice.problem);
    const line = w.out(practice.id)[0];
    expect(line.status).toBe("practice");
    Object.assign(line, { status: "approved", handedAt: NOON });
    expect(await report([line.id])).toMatchObject({ sent: 0, ignored: 1 });
    expect(line.status).toBe("approved");
    expect((await handOutLive(w.deps, at(2 * HOUR))).texts.every((text) => text.to === REAL)).toBe(true);
  });

  it("a text the Mac could not send goes back to waiting for a tap, with a note for Peter", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    const hello = w.out(id)[0];
    await handOutLive(w.deps, hello.notBefore!);
    expect(await takeReportLive(w.deps, { do: "report", sent: [], failed: [hello.id], held: [], notLeft: [], unsure: [], received: [] }, at(HOUR), robotReceive)).toMatchObject({ failed: 1 });
    expect(hello).toMatchObject({ status: "draft", notBefore: null, handedAt: null });
    expect(w.row(id).stage).toBe("new");
    expect(w.notes(id)).toHaveLength(1);
  });

  it("a text the Mac held back because the renter had just written is thrown away, and the robot answers what they said", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    await w.macRound(w.out(id)[0].notBefore!);
    await w.hears(REAL, "next month. 2 bed downtown, under 1500. good credit, no evictions", at(HOUR), "ref-yes");
    const list = w.out(id)[1];
    await handOutLive(w.deps, list.notBefore!);
    const later = at(10 * SECOND, list.notBefore!);
    expect(await takeReportLive(w.deps, { do: "report", sent: [], failed: [], held: [list.id], notLeft: [], unsure: [], received: [{ phoneE164: REAL, body: "actually call me", ref: "ref-call" }] }, later, robotReceive)).toMatchObject({ held: 1, received: 1, sent: 0 });
    expect(list.status).toBe("dropped");
    expect(w.out(id).at(-1)).toMatchObject({ status: "approved", body: robotTexts.callComing() });
    expect(w.notes(id).some((note) => /could not send/.test(note.body))).toBe(false);
    // "held" for a text that was never handed out is ignored.
    expect(await takeReportLive(w.deps, { do: "report", sent: [], failed: [], held: [w.out(id).at(-1)!.id], notLeft: [], unsure: [], received: [] }, later, robotReceive)).toMatchObject({ held: 0, ignored: 1 });
  });

  it("a text received is read once, and only from a number that has a real robot conversation", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    await w.macRound(w.out(id)[0].notBefore!);
    expect(await w.hears("+12108880000", "hi who is this", at(HOUR))).toMatchObject({ received: 0, ignored: 1 });
    expect(w.messages.some((line) => line.body === "hi who is this")).toBe(false);
    expect(await w.hears(REAL, "who is this", at(HOUR), "ref-same")).toMatchObject({ received: 1 });
    expect(await w.hears(REAL, "who is this", at(HOUR + MINUTE), "ref-same")).toMatchObject({ received: 0, ignored: 1 });
    expect(w.messages.filter((line) => line.direction === "in")).toHaveLength(1);
  });

  it("is read strictly: 'shown' belongs to practice, an id cannot be both sent and failed", () => {
    expect(readMacLiveCall('{"do":"next"}')).toEqual({ do: "next", live: false, phoneTextAt: null });
    expect(readMacLiveCall('{"do":"next","live":true}')).toEqual({ do: "next", live: true, phoneTextAt: null });
    expect(readMacLiveCall('{"do":"next","live":"yes"}')).toEqual({ do: "next", live: false, phoneTextAt: null });
    expect(readMacLiveCall('{"do":"next","live":true,"phoneTextAt":1798761600000}')).toEqual({ do: "next", live: true, phoneTextAt: 1798761600000 });
    expect(readMacLiveCall('{"do":"next","live":true,"phoneTextAt":"yesterday"}')).toEqual({ do: "next", live: true, phoneTextAt: null });
    expect(readMacLiveCall('{"do":"report","sent":[3],"notLeft":[4],"unsure":[5]}')).toEqual({ do: "report", sent: [3], failed: [], held: [], notLeft: [4], unsure: [5], received: [] });
    // One text, one outcome.
    expect(readMacLiveCall('{"do":"report","sent":[3],"notLeft":[3]}')).toEqual({ error: "invalid_ids" });
    expect(readMacLiveCall('{"do":"report","notLeft":[3],"unsure":[3]}')).toEqual({ error: "invalid_ids" });
    expect(readMacLiveCall('{"do":"report","unsure":"all"}')).toEqual({ error: "invalid_ids" });
    expect(readMacLiveCall('{"do":"report","sent":[3,3,4],"held":[9]}')).toEqual({ do: "report", sent: [3, 4], failed: [], held: [9], notLeft: [], unsure: [], received: [] });
    expect(readMacLiveCall('{"do":"report","sent":[3],"held":[3]}')).toEqual({ error: "invalid_ids" });
    expect(readMacLiveCall('{"do":"report","shown":[3]}')).toEqual({ error: "shown_is_for_practice" });
    expect(readMacLiveCall('{"do":"report","sent":[3],"failed":[3]}')).toEqual({ error: "invalid_ids" });
    expect(readMacLiveCall('{"do":"report","sent":["3"]}')).toEqual({ error: "invalid_ids" });
    expect(readMacLiveCall('{"do":"report","received":[{"phoneE164":"2105551234","body":"hi","ref":"abcdef"}]}')).toEqual({ error: "invalid_received" });
    expect(readMacLiveCall("not json")).toEqual({ error: "invalid_json" });
    expect(readMacLiveCall('{"do":"send"}')).toEqual({ error: "unknown_action" });
  });

  it("the door answers live calls only in live; in practice 'sent' is still not a word the site takes", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    const hello = w.out(id)[0];
    const key = `ldr_mac_${"a".repeat(64)}`;
    const deps = { keyHash: hashMacKey(key), mac: w.mac, desk: w.desk, seen: async () => undefined };
    // The practice helper (it does not say "live") is handed nothing, not even a number to listen to.
    expect(await handleMacCall(deps, key, '{"do":"next"}', hello.notBefore!)).toMatchObject({ status: 200, json: { ok: true, mode: "live", practice: false, texts: [], listen: [] } });
    expect(hello.handedAt).toBeNull();
    const first = await handleMacCall(deps, key, '{"do":"next","live":true}', hello.notBefore!);
    expect(first).toMatchObject({ status: 200, json: { ok: true, mode: "live", practice: false, texts: [{ id: hello.id, to: REAL }] } });
    expect(await handleMacCall(deps, key, '{"do":"report","shown":[1]}', hello.notBefore!)).toMatchObject({ status: 400 });
    expect(await handleMacCall(deps, "ldr_mac_" + "b".repeat(64), '{"do":"next"}', hello.notBefore!)).toMatchObject({ status: 401 });
    expect(await handleMacCall(deps, key, JSON.stringify({ do: "report", sent: [hello.id] }), at(MINUTE, hello.notBefore!))).toMatchObject({ status: 200, json: { ok: true, practice: false, sent: 1 } });
    expect(w.row(id).stage).toBe("hello_sent");
    w.state.mode = "practice";
    expect(await handleMacCall(deps, key, JSON.stringify({ do: "report", sent: [hello.id] }), at(HOUR))).toMatchObject({ status: 400, json: { error: "sent_is_not_accepted_in_practice" } });
    expect(await handleMacCall(deps, key, '{"do":"next"}', at(HOUR))).toMatchObject({ status: 200, json: { practice: true, texts: [] } });
  });
});

describe("a text that did not leave is never called sent (queue item 31: his phone stopped passing texts to the Mac)", () => {
  const report = (w: ReturnType<typeof world>, part: { sent?: number[]; notLeft?: number[]; unsure?: number[] }, when: Date) =>
    takeReportLive(w.deps, { do: "report", sent: part.sent ?? [], failed: [], held: [], notLeft: part.notLeft ?? [], unsure: part.unsure ?? [], received: [] }, when, robotReceive);
  /** A second and third real renter, so there are other texts to hold. */
  const another = async (w: ReturnType<typeof world>, n: number, when: Date) => {
    const id = (await openRobotThread(w.desk, { ...jamie, inquiryId: 5 + n, name: `Renter ${n}`, phoneE164: `+1210777200${n}` }, when))!;
    await runRobotRound(w.desk, when);
    return id;
  };

  it("not left: the text stays approved and is tried again in five minutes; the conversation has not moved, nothing counts against the day, no note piles up", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    const hello = w.out(id)[0];
    const due = hello.notBefore!;
    const handed = await handOutLive(w.deps, due);
    expect(handed.texts.map((text) => text.id)).toEqual([hello.id]);
    expect(await report(w, { notLeft: [hello.id] }, due)).toMatchObject({ sent: 0, notLeft: 1, ignored: 0 });
    expect(hello.status).toBe("approved");
    expect(hello.handedAt).toBeNull();
    expect(hello.notBefore).toEqual(at(PHONE_RETRY_MS, due));
    expect(w.row(id).stage).toBe("new");
    expect(w.row(id).lastOutAt).toBeNull();
    expect(w.row(id).waitingOn).toBe("A text did not leave your Mac. It will be tried again.");
    expect(w.notes(id)).toEqual([]);
    expect(sentStartsToday(w.messages.filter((line) => line.threadId === id), due)).toBe(0);
    expect(w.state.phone.fails).toBe(1);
    // One failure is not yet "the phone is off": it is simply tried again when its five minutes are up, and not before.
    expect((await handOutLive(w.deps, at(PHONE_RETRY_MS - SECOND, due))).texts).toEqual([]);
    expect((await handOutLive(w.deps, at(PHONE_RETRY_MS, due))).texts.map((text) => text.id)).toEqual([hello.id]);
    expect(phoneNotice({ mode: "live", send: "auto", state: w.state.phone, now: due })).toBeNull();
  });

  it("two in a row: every other text is held, one is tried every ten minutes, and it all goes on by itself the moment one leaves", async () => {
    const w = world({ send: "auto" });
    const first = await w.lead();
    const second = await another(w, 1, NOON);
    const third = await another(w, 2, NOON);
    const hello = (id: number) => w.out(id)[0];
    const start = at(11 * MINUTE); // every hello's wait (5 to 10 minutes) is over
    let handed = await handOutLive(w.deps, start);
    expect(handed.texts).toHaveLength(3);
    await report(w, { notLeft: handed.texts.map((text) => text.id) }, start);
    expect(phoneHeld(w.state.phone)).toBe(true);
    expect(phoneNotice({ mode: "live", send: "auto", state: w.state.phone, now: start })).toBe("Your phone is not passing texts to this Mac. On your iPhone: Settings, Apps, Messages, Text Message Forwarding, turn on this Mac. The robot's texts are waiting; it tries one every 10 minutes and goes on by itself once one leaves.");

    // Their five minutes are up. Held: ONE text is tried, the other two stay where they are.
    const later = at(PHONE_RETRY_MS, start);
    handed = await handOutLive(w.deps, later);
    expect(handed.texts).toHaveLength(1);
    expect([hello(second), hello(third)].filter((line) => line.handedAt === null)).toHaveLength(2);
    // The Mac asks again 15 seconds later, and again: nothing more until ten minutes have gone by.
    await report(w, { notLeft: [handed.texts[0].id] }, later);
    expect((await handOutLive(w.deps, at(PHONE_RETRY_MS, later))).texts).toEqual([]);
    expect((await handOutLive(w.deps, at(PHONE_PROBE_EVERY_MS - SECOND, later))).texts).toEqual([]);
    const again = at(PHONE_PROBE_EVERY_MS, later);
    handed = await handOutLive(w.deps, again);
    expect(handed.texts).toHaveLength(1);
    // This one leaves: the phone is back. The hold is over at once and the rest go on the next ask.
    await report(w, { sent: [handed.texts[0].id] }, again);
    expect(w.state.phone).toMatchObject({ fails: 0, failedAt: null, triedAt: null });
    expect(phoneNotice({ mode: "live", send: "auto", state: w.state.phone, now: again })).toBeNull();
    const rest = await handOutLive(w.deps, at(15 * SECOND, again));
    expect(rest.texts).toHaveLength(2);
    await report(w, { sent: rest.texts.map((text) => text.id) }, at(15 * SECOND, again));
    expect([first, second, third].map((id) => hello(id).status)).toEqual(["sent", "sent", "sent"]);
    expect([first, second, third].map((id) => w.row(id).stage)).toEqual(["hello_sent", "hello_sent", "hello_sent"]);
  });

  it("while held, the numbers to listen to are still handed out, and a stop is still obeyed", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    w.state.phone = afterNotLeft(afterNotLeft(PHONE_FINE, NOON), NOON);
    w.state.phone = { ...w.state.phone, triedAt: at(10 * MINUTE).toISOString() };
    const handed = await handOutLive(w.deps, at(11 * MINUTE));
    expect(handed.texts).toEqual([]);
    expect(handed.listen).toEqual([REAL]);
    await w.hears(REAL, "stop", at(12 * MINUTE));
    expect(w.row(id).stage).toBe("stopped");
  });

  it("unsure: never called sent and never sent again by itself; it goes back to Peter's tap with a note that says what to look at", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    const hello = w.out(id)[0];
    await handOutLive(w.deps, hello.notBefore!);
    expect(await report(w, { unsure: [hello.id] }, hello.notBefore!)).toMatchObject({ sent: 0, unsure: 1 });
    expect(hello.status).toBe("draft");
    expect(w.row(id).stage).toBe("new");
    expect(w.notes(id).map((note) => note.body)).toEqual(["Your Mac handed a text to Messages but could not tell if it left. Look at this conversation on your phone. If the text is not there, tap Send it again. If it is there, throw this one away."]);
    expect((await handOutLive(w.deps, at(HOUR))).texts).toEqual([]);
    // It is not a known failure, so it does not count toward "the phone is off".
    expect(w.state.phone.fails).toBe(0);
  });

  it("'not left' and 'unsure' are taken only for a text this site handed out, like 'sent'", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    const hello = w.out(id)[0];
    expect(await report(w, { notLeft: [hello.id, 999], unsure: [998] }, hello.notBefore!)).toMatchObject({ notLeft: 0, unsure: 0, ignored: 3 });
    expect(w.state.phone.fails).toBe(0);
    expect(w.state.phoneWrites).toBe(0);
  });

  it("the Mac says when a phone text last came in: kept at most every five minutes, never a time that cannot be right", async () => {
    const w = world({ send: "auto" });
    await w.lead();
    const seen = NOON.getTime() - HOUR;
    await handOutLive(w.deps, NOON, seen);
    expect(w.state.phone.textAt).toBe(new Date(seen).toISOString());
    await handOutLive(w.deps, NOON, seen + MINUTE);
    await handOutLive(w.deps, NOON, seen - HOUR);
    await handOutLive(w.deps, NOON, null);
    expect(w.state.phoneWrites).toBe(1);
    await handOutLive(w.deps, NOON, seen + 6 * MINUTE);
    expect(w.state.phoneWrites).toBe(2);
    expect(withPhoneText(PHONE_FINE, 12345, NOON)).toBeNull();
    expect(withPhoneText(PHONE_FINE, NOON.getTime() + 3 * 24 * HOUR, NOON)).toBeNull();
    expect(withPhoneText(PHONE_FINE, 1.5, NOON)).toBeNull();
  });

  it("a whole day with no phone text coming in on the Mac gets one plain line, said as a sign and not as a fact", () => {
    const quiet = { ...PHONE_FINE, textAt: at(-PHONE_SILENT_AFTER_MS).toISOString() };
    expect(phoneNotice({ mode: "live", send: "auto", state: quiet, now: NOON })).toBe("Your Mac has not seen a phone text come in since Dec 27, 12:00 PM. If your phone has had texts since then, it is not passing them to this Mac, and the robot cannot text renters or read their replies. On your iPhone: Settings, Apps, Messages, Text Message Forwarding, turn on this Mac.");
    expect(phoneNotice({ mode: "live", send: "auto", state: { ...PHONE_FINE, textAt: at(-PHONE_SILENT_AFTER_MS + MINUTE).toISOString() }, now: NOON })).toBeNull();
    // Never heard from the helper at all (an older helper): nothing is claimed.
    expect(phoneNotice({ mode: "live", send: "auto", state: PHONE_FINE, now: NOON })).toBeNull();
    // Not live, or no way of sending picked: nothing is meant to leave, so nothing is said.
    const held = afterNotLeft(afterNotLeft(PHONE_FINE, NOON), NOON);
    expect(phoneNotice({ mode: "practice", send: "auto", state: held, now: NOON })).toBeNull();
    expect(phoneNotice({ mode: "live", send: "off", state: held, now: NOON })).toBeNull();
  });

  it("the Mac-quiet line stays as it is and comes first; the phone's line shows only when the Mac is asking", () => {
    const line = "Your phone is not passing texts to this Mac.";
    const fine = macWatch({ mode: "live", send: "auto", mac: { connected: true, seenAt: NOON }, threads: [], lines: [], now: NOON });
    expect(watchWithPhone(fine, null)).toBe(fine);
    expect(watchWithPhone(fine, line)).toEqual({ state: "phone", waiting: 0, why: null, notice: line });
    const quiet = macWatch({ mode: "live", send: "auto", mac: { connected: false, seenAt: null }, threads: [{ id: 1, sandbox: false, phoneE164: REAL, paused: false, stage: "hello_sent", optedOutAt: null }], lines: [], now: NOON });
    expect(quiet.notice).toContain("your Mac has no key");
    expect(watchWithPhone(quiet, line)).toBe(quiet);
  });

  it("a stored value that cannot be read is 'all fine': a broken setting never holds a text back", () => {
    for (const value of [null, "", "not json", "[]", '{"fails":"many"}', '{"fails":-3}', '{"fails":0,"triedAt":"2026-12-30T00:00:00.000Z"}']) expect(phoneHeld(readPhoneState(value))).toBe(false);
    expect(readPhoneState('{"fails":3,"failedAt":"2026-12-30T01:00:00.000Z","triedAt":"nope","textAt":"2026-12-28T23:35:00.000Z"}')).toEqual({ fails: 3, failedAt: "2026-12-30T01:00:00.000Z", triedAt: null, textAt: "2026-12-28T23:35:00.000Z" });
  });

  it("the phone's rules send nothing, call nothing and name no renter; the site keeps what it knows in one setting", () => {
    const code = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(code("../shared/apartmentsRobotPhone.ts")).not.toMatch(/fetch\(|twilio|sendSms|sendText|nodemailer|osascript|child_process|XMLHttpRequest|axios|https?:|getDb|setSiteSetting|\.name\b|phoneE164|body\b/i);
    expect(code("./apartmentsRobotSendLive.ts").match(/setSiteSetting\(/g)).toHaveLength(1);
    expect(code("./apartmentsRobotSendLive.ts")).toContain("setSiteSetting(PHONE_SETTING, JSON.stringify(state))");
  });
});

describe("who live touches", () => {
  it("never a practice renter: its lines stay practice lines and are never handed out in live", async () => {
    const w = world({ send: "auto" });
    const made = await startSandbox(w.desk, "Test Renter", NOON);
    if (!made.ok) throw new Error(made.problem);
    expect(w.out(made.id)[0].status).toBe("practice");
    await robotReceive(w.desk, made.id, "next month. 2 bed downtown, under 1500. good credit, no evictions", at(MINUTE));
    expect(w.out(made.id).every((line) => line.status === "practice")).toBe(true);
    expect(w.state.lists).toEqual([]);
    expect(await handOutLive(w.deps, at(HOUR))).toMatchObject({ texts: [], listen: [] });
  });

  it("with no way of sending picked, texts are written and none can be approved or handed out", async () => {
    const w = world({ send: "off" });
    const id = await w.lead();
    const hello = w.out(id)[0];
    expect(hello.status).toBe("draft");
    expect(await approveLive(w.deps, hello.id, NOON)).toEqual({ ok: false, problem: "Pick how texts go first (the apartments admin page)." });
    expect(await handOutLive(w.deps, at(HOUR))).toMatchObject({ texts: [], listen: [] });
  });

  it("outside live nothing here does anything: no approval, no hand-out, no 'sent'", async () => {
    const w = world({ mode: "practice", send: "auto" });
    const id = await w.lead();
    const hello = w.out(id)[0];
    expect(hello.status).toBe("practice");
    expect(await approveLive(w.deps, hello.id, NOON)).toEqual({ ok: false, problem: "The robot is not live." });
    Object.assign(hello, { status: "approved", handedAt: NOON, notBefore: NOON, settledAt: NOON });
    expect((await handOutLive(w.deps, at(MINUTE))).texts).toEqual([]);
    expect(await takeReportLive(w.deps, { do: "report", sent: [hello.id], failed: [], held: [], notLeft: [], unsure: [], received: [] }, at(MINUTE), robotReceive)).toMatchObject({ sent: 0, ignored: 1 });
    expect(hello.status).toBe("approved");
  });

  it("when Peter takes a conversation, what the robot wrote and has not sent is thrown away", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    const hello = w.out(id)[0];
    expect(await deskAct(w.desk, id, { do: "take" }, at(MINUTE))).toEqual({ ok: true });
    expect(hello.status).toBe("dropped");
    expect(w.row(id).stage).toBe("with_peter");
    expect((await handOutLive(w.deps, at(HOUR))).texts).toEqual([]);
  });
});

describe("what a step becomes in live", () => {
  const text = { direction: "out" as const, kind: "text" as const, body: "hi", why: "w", status: "practice" as const, counts: true };
  it("a stop, a hand-over to Peter and their own START hold at once; everything else rides on the text", () => {
    const base = { send: "approve" as SendMode, now: NOON, waitMs: 90 * SECOND, stopConfirmation: false };
    const move = settleLive({ stage: "new" }, { change: { stage: "hello_sent", lastOutAt: NOON }, lines: [text] }, base);
    expect(move.change.stage).toBeUndefined();
    expect(move.change.lastOutAt).toBeUndefined();
    expect(move.lines[0]).toMatchObject({ status: "draft", notBefore: null, waitMs: 90 * SECOND });
    expect(readOnSent(move.lines[0].onSent)).toEqual({ stage: "hello_sent" });
    const nudge = settleLive({ stage: "hello_sent" }, { change: { nudges: 1, lastOutAt: NOON }, lines: [text] }, base);
    expect(nudge.change.nudges).toBeUndefined();
    expect(readOnSent(nudge.lines[0].onSent)).toEqual({ nudges: 1 });
    const stop = settleLive({ stage: "list_sent" }, { change: { stage: "stopped", optedOutAt: NOON }, lines: [text] }, { ...base, send: "auto", stopConfirmation: true });
    expect(stop.change).toMatchObject({ stage: "stopped", optedOutAt: NOON });
    expect(stop.lines[0]).toMatchObject({ status: "approved", onSent: null });
    const peter = settleLive({ stage: "list_sent" }, { change: { stage: "with_peter" }, lines: [text] }, base);
    expect(peter.change.stage).toBe("with_peter");
    const start = settleLive({ stage: "stopped" }, { change: { stage: "hello_sent", optedOutAt: null }, lines: [text] }, base);
    expect(start.change).toMatchObject({ stage: "hello_sent", optedOutAt: null });
    // A step with no text changes the conversation exactly as before.
    const quiet = { change: { waitingOn: "Waiting for their answer.", nextCheckAt: at(HOUR) }, lines: [] };
    expect(settleLive({ stage: "hello_sent" }, quiet, base).change).toEqual(quiet.change);
    expect(afterSent('{"stage":"list_sent","nudges":2,"optedOutAt":"x"}', NOON)).toEqual({ stage: "list_sent", nudges: 2, lastOutAt: NOON, waitingOn: null, nextCheckAt: at(30 * MINUTE) });
    expect(afterSent("not json", NOON)).toMatchObject({ lastOutAt: NOON });
  });
});

describe("end to end: the real helper script against the real door, with stand-ins for the Mac's two programs", () => {
  it("hello goes after its wait, their reply is read, and the list goes 1 to 2 minutes later; the stand-in is asked to send each text once", async () => {
    const w = world({ send: "auto" });
    const id = await w.lead();
    const key = `ldr_mac_${"d".repeat(64)}`;
    const clock = { now: NOON };
    const deps = { keyHash: hashMacKey(key), mac: w.mac, desk: w.desk, seen: async () => undefined };
    const server = createServer((req, res) => {
      let text = "";
      req.on("data", (chunk) => { text += chunk; });
      req.on("end", () => { void handleMacCall(deps, (String(req.headers.authorization ?? "").match(/^Bearer (.+)$/) ?? [])[1] ?? null, text, clock.now).then((answer) => { res.statusCode = answer.status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(answer.json)); }); });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const dir = mkdtempSync(join(tmpdir(), "ldr-e2e-"));
    try {
      const log = join(dir, "programs.log");
      const rowsFile = join(dir, "rows.json");
      writeFileSync(rowsFile, "[]");
      const stand = (name: string, body: string) => { const file = join(dir, name); writeFileSync(file, `#!/usr/bin/env node\nconst fs = require("node:fs");\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ program: ${JSON.stringify(name)}, args: process.argv.slice(2) }) + "\\n");\n${body}\n`); chmodSync(file, 0o755); return file; };
      const env = { PATH: process.env.PATH ?? "", HOME: "/nonexistent-home-for-tests", LDR_SITE: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, LDR_ROBOT_KEY: key, LDR_ROBOT_OSASCRIPT: stand("osascript", ""), LDR_ROBOT_SQLITE: stand("sqlite3", `const q = process.argv[process.argv.length - 1];\nprocess.stdout.write(q.includes("MAX(ROWID)") ? '[{"newest":100}]' : q.includes("m.is_from_me = 1") ? '[{"row":101,"sent":1,"delivered":1,"error":0}]' : q.includes("AS phoneTextAt") ? '[{"phoneTextAt":null}]' : fs.readFileSync(${JSON.stringify(rowsFile)}, "utf8"));`), LDR_ROBOT_HOME: dir, LDR_ROBOT_CHECK_MS: "200" };
      const helper = () => new Promise<string>((resolve) => { execFile(process.execPath, [fileURLToPath(new URL("../scripts/apartments-robot-mac-helper.mjs", import.meta.url)), "--live", "--once"], { env, timeout: 20_000 }, (_error, stdout, stderr) => resolve(`${stdout}\n${stderr}`)); });
      const sends = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { program: string; args: string[] }).filter((item) => item.program === "osascript").map((item) => item.args.slice(-2)) : []);

      // Before the hello's wait is over the Mac is handed nothing.
      const hello = w.out(id)[0];
      clock.now = at(-SECOND, hello.notBefore!);
      await helper();
      expect(sends()).toEqual([]);
      clock.now = hello.notBefore!;
      expect(await helper()).toContain("Sent to Jamie Rivera at (210) 777-1234.");
      expect(sends()).toEqual([[REAL, robotTexts.hello({ name: "Jamie Rivera" })]]);
      expect(hello.status).toBe("sent");
      expect(w.row(id).stage).toBe("hello_sent");

      // They answer three minutes later; the helper reads it from the stand-in store and passes it on.
      const yesAt = at(3 * MINUTE, hello.notBefore!);
      clock.now = yesAt;
      writeFileSync(rowsFile, JSON.stringify([{ row: 101, guid: "E2E-YES-0001", phone: REAL, body: "next month. 2 bed downtown, under 1500. good credit, no evictions" }]));
      expect(await helper()).toContain("Passed 1 new text to the site.");
      writeFileSync(rowsFile, "[]");
      const list = w.out(id)[1];
      expect(list.status).toBe("approved");
      const wait = list.notBefore!.getTime() - yesAt.getTime();
      expect(wait).toBeGreaterThanOrEqual(60 * SECOND); expect(wait).toBeLessThanOrEqual(120 * SECOND);
      clock.now = at(30 * SECOND, yesAt);
      await helper();
      expect(sends()).toHaveLength(1);
      clock.now = list.notBefore!;
      await helper();
      expect(sends()).toHaveLength(2);
      expect(sends()[1][0]).toBe(REAL);
      expect(sends()[1][1]).toContain("https://lifestyledesignrealty.com/apartments?list=");
      expect(w.row(id).stage).toBe("list_sent");
      // The next ask, seconds later, sends "how it works" right behind the list. After that, nothing more.
      clock.now = at(15 * SECOND, list.notBefore!);
      await helper();
      expect(sends()).toHaveLength(3);
      expect(sends()[2]).toEqual([REAL, robotTexts.howItWorks()]);
      clock.now = at(5 * MINUTE, list.notBefore!);
      await helper();
      expect(sends()).toHaveLength(3);
      expect(w.messages.filter((line) => line.direction === "in")).toHaveLength(1);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("the site's side of live never sends by itself", () => {
  const code = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("holds no network call, phone service, mail or program run; a text reaches a phone only through the Mac asking", () => {
    for (const file of ["../shared/apartmentsRobotSend.ts", "./apartmentsRobotSend.ts", "./apartmentsRobotSendLive.ts"]) {
      expect(code(file), file).not.toMatch(/fetch\(|twilio|sendSms|sendText|nodemailer|osascript|child_process|XMLHttpRequest|axios|http:\/\//i);
    }
    // The one address on the database side is the site's own, for the list link.
    expect(code("./apartmentsRobotSendLive.ts").match(/https:\/\/[a-z.]+/g)).toEqual(["https://lifestyledesignrealty.com"]);
    expect(code("./apartmentsRobotSendLive.ts")).not.toMatch(/status:\s*"(sent|approved)"/);
    // The only address in either file is the check that a list link is a real https one.
    expect(code("../shared/apartmentsRobotSend.ts")).not.toMatch(/https:/);
  });

  it("'sent' is written in exactly one place: the Mac's own report of a text this site handed out", () => {
    const server = code("./apartmentsRobotSend.ts");
    expect(server.match(/status:\s*"sent"/g)).toHaveLength(1);
    expect(server).toMatch(/const found = await handed\(id\);\s*if \(!found\) \{ result\.ignored \+= 1; continue; \}\s*await deps\.desk\.live\.setLine\(id, \{ status: "sent"/);
    for (const file of ["./apartmentsRobotDesk.ts", "./apartmentsRobotLive.ts", "./apartmentsRobotRouter.ts", "./apartmentsRobotMac.ts", "./apartmentsRobotMacLive.ts", "../shared/apartmentsRobotDesk.ts", "../shared/apartmentsRobotMac.ts"]) expect(code(file), file).not.toMatch(/status:\s*"sent"/);
    // "approved" for a real renter is written by Peter's tap, or by the step itself when he picked "send on its own": nowhere else.
    expect(server.match(/status:\s*"approved"/g)).toHaveLength(1);
    expect(code("../shared/apartmentsRobotSend.ts").match(/"approved" : "draft"/g)).toHaveLength(1);
  });
});
