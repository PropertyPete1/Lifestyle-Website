import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "../shared/apartments";
import { ROBOT_MAX_NUDGES, ROBOT_MAX_STARTS_PER_DAY } from "../shared/apartmentsRobot";
import {
  ROBOT_MODES, ROBOT_PRACTICE_LINK, SANDBOX_PHONES, deskView, handBack, isSandboxPhone, listNoteForPeter, nextOpening, robotListFor, robotMode, robotTakesLead, seesRobotDesk, startsToday, tourTimeText, wantsFromWords,
  type DeskCommunity, type DeskLead, type ListPick, type RobotMode,
} from "../shared/apartmentsRobotDesk";
import { CLOSED_WEEK, openTimesFrom, readOpenWeek } from "../shared/apartmentsRobotTimes";
import { deskAct, openRobotThread, robotHeart, robotReceive, runRobotRound, startSandbox, stepThread, type RobotCommunity, type RobotStore } from "./apartmentsRobotDesk";

/* Made-up renters only, kept in memory. Nothing here can send: the desk has no way to, and the last test holds it to that. */
const NOON = new Date("2026-12-28T18:00:00Z"); // noon Central, a Monday
const HOUR = 60 * 60 * 1000;
const hours = (n: number, from: Date = NOON) => new Date(from.getTime() + n * HOUR);
const FORM_LEAD: DeskLead = { consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null };
const OAKS = "a".repeat(16);
const ESCORT = "b".repeat(16);

function world(options: { mode?: RobotMode; list?: ListPick; leads?: Record<number, DeskLead | null> } = {}) {
  const threads = new Map<number, ApartmentRobotThread>();
  const messages: ApartmentRobotMessage[] = [];
  let nextThread = 1;
  let nextMessage = 1;
  const state = { mode: options.mode ?? "practice" as RobotMode, reads: 0, writes: 0 };
  const communities: Record<string, RobotCommunity> = { [OAKS]: { id: 11, name: "The Oaks", escortOnly: false }, [ESCORT]: { id: 12, name: "Escort Ridge", escortOnly: true } };
  const store: RobotStore = {
    mode: async () => state.mode,
    thread: async (id) => { state.reads += 1; return threads.get(id) ?? null; },
    threadByPhone: async (phone) => { state.reads += 1; return [...threads.values()].find((row) => row.phoneE164 === phone) ?? null; },
    insertThread: async (values) => {
      state.writes += 1;
      const id = nextThread++;
      threads.set(id, {
        id, inquiryId: values.inquiryId ?? null, locatorTeamId: values.locatorTeamId ?? null, name: values.name, phoneE164: values.phoneE164, sandbox: values.sandbox ?? false, stage: values.stage ?? "new", paused: false, optedOutAt: null,
        lastInAt: null, lastOutAt: null, nudges: 0, listPicks: null, listToken: null, tourCommunityId: null, tourCommunity: null, tourEscortOnly: false, tourGuestCardSent: false, tourWhen: null, tourAt: null, waitingOn: null,
        nextCheckAt: values.nextCheckAt ?? NOON, createdAt: NOON, updatedAt: NOON,
      });
      return id;
    },
    updateThread: async (id, change) => { state.writes += 1; const row = threads.get(id); if (row) threads.set(id, { ...row, ...change }); },
    due: async (now, limit) => { state.reads += 1; return [...threads.values()].filter((row) => !row.paused && row.nextCheckAt <= now).sort((a, b) => a.nextCheckAt.getTime() - b.nextCheckAt.getTime()).slice(0, limit); },
    lead: async (row) => (row.inquiryId !== null && options.leads && row.inquiryId in options.leads ? options.leads[row.inquiryId] : FORM_LEAD),
    lines: async (threadId) => messages.filter((line) => line.threadId === threadId),
    addLines: async (threadId, lines, now) => { state.writes += 1; for (const line of lines) messages.push({ ...line, id: nextMessage++, threadId, createdAt: now, settledAt: null, handedAt: null, macRef: null }); },
    closeNotes: async (threadId, which) => { for (const line of messages) if (line.threadId === threadId && line.direction === "note" && line.status === "open" && ("id" in which ? line.id === which.id : line.kind === which.kind)) line.status = "done"; },
    pickList: async () => options.list ?? { handles: [OAKS, ESCORT], names: ["The Oaks", "Escort Ridge"] },
    community: async (handle) => communities[handle] ?? null,
    shift: async (threadId, ms) => {
      const row = threads.get(threadId)!;
      const back = (date: Date | null) => (date ? new Date(date.getTime() - ms) : null);
      threads.set(threadId, { ...row, lastInAt: back(row.lastInAt), lastOutAt: back(row.lastOutAt), tourAt: back(row.tourAt) });
      for (const line of messages) if (line.threadId === threadId) line.createdAt = new Date(line.createdAt.getTime() - ms);
    },
    removeThread: async (threadId) => { threads.delete(threadId); for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i].threadId === threadId) messages.splice(i, 1); },
  };
  const row = (id: number) => threads.get(id)!;
  const out = (id: number) => messages.filter((line) => line.threadId === id && line.direction === "out").map((line) => line.body);
  const notes = (id: number) => messages.filter((line) => line.threadId === id && line.direction === "note");
  return { store, threads, messages, state, row, out, notes };
}
const jamie = { inquiryId: 5, locatorTeamId: null, name: "Jamie Rivera", phoneE164: "+12105550123" };

describe("the robot's switch", () => {
  it("is off unless the setting says exactly practice (or exactly live, which only the typed word can store)", () => {
    expect([null, undefined, "", "off", "on", "LIVE", "Practice", "practice "].map(robotMode)).toEqual(["off", "off", "off", "off", "off", "off", "off", "off"]);
    expect(robotMode("live")).toBe("live");
    expect(robotMode("practice")).toBe("practice");
    expect(ROBOT_MODES).toEqual(["off", "practice"]);
  });

  it("while off, a new lead opens nothing and a round reads and writes nothing", async () => {
    const w = world({ mode: "off" });
    expect(await openRobotThread(w.store, jamie, NOON)).toBeNull();
    expect(await runRobotRound(w.store, NOON)).toEqual({ skipped: "off" });
    expect(await startSandbox(w.store, "Test Renter", NOON)).toMatchObject({ ok: false });
    expect([w.threads.size, w.messages.length, w.state.reads, w.state.writes]).toEqual([0, 0, 0, 0]);
  });
});

describe("whose leads the robot takes", () => {
  it("takes the team's leads with no locator and Peter's own; never another locator's or an outside agent's", () => {
    expect(robotTakesLead({ subscriberId: null, hasLocator: false, locatorEmail: null })).toBe(true);
    expect(robotTakesLead({ subscriberId: null, hasLocator: true, locatorEmail: " Peter@LifestyleDesignRealty.com " })).toBe(true);
    expect(robotTakesLead({ subscriberId: null, hasLocator: true, locatorEmail: "trey@example.com" })).toBe(false);
    expect(robotTakesLead({ subscriberId: null, hasLocator: true, locatorEmail: null })).toBe(false);
    expect(robotTakesLead({ subscriberId: 9, hasLocator: false, locatorEmail: null })).toBe(false);
  });

  it("shows the Robot tab to Peter and team leads only", () => {
    expect(seesRobotDesk({ email: "peter@lifestyledesignrealty.com", teamLead: false })).toBe(true);
    expect(seesRobotDesk({ email: "trey@example.com", teamLead: true })).toBe(true);
    expect(seesRobotDesk({ email: "agent@example.com", teamLead: false })).toBe(false);
    expect(seesRobotDesk({ email: null, teamLead: false })).toBe(false);
  });
});

describe("a conversation in practice", () => {
  it("a new form lead gets a hello written as a practice line, then the robot waits a day", async () => {
    const w = world();
    const id = (await openRobotThread(w.store, jamie, NOON))!;
    expect(await runRobotRound(w.store, NOON)).toEqual({ looked: 1, wrote: 1 });
    expect(w.row(id)).toMatchObject({ stage: "hello_sent", lastOutAt: NOON, nudges: 0 });
    expect(w.messages).toHaveLength(1);
    expect(w.messages[0]).toMatchObject({ direction: "out", status: "practice", counts: true });
    expect(w.messages[0].body).toContain("it's Peter with Lifestyle Design Realty");
    expect(w.messages[0].body).not.toMatch(/STOP|opt out/i);
    // Nothing more until a day has passed.
    expect(await runRobotRound(w.store, hours(1))).toEqual({ looked: 1, wrote: 0 });
    expect(w.row(id).nextCheckAt).toEqual(hours(24));
    expect(await runRobotRound(w.store, hours(2))).toEqual({ looked: 0, wrote: 0 });
  });

  it("nudges twice after silence, then goes quiet and tells Peter", async () => {
    const w = world();
    const id = (await openRobotThread(w.store, jamie, NOON))!;
    for (const at of [0, 24, 48, 72, 96]) await runRobotRound(w.store, hours(at));
    expect(w.out(id)).toHaveLength(1 + ROBOT_MAX_NUDGES);
    expect(w.row(id)).toMatchObject({ stage: "with_peter", nudges: ROBOT_MAX_NUDGES });
    expect(w.notes(id).map((line) => line.body).join(" ")).toContain("has not answered");
    // With Peter: the robot writes nothing more, however long it is left.
    await runRobotRound(w.store, hours(400));
    expect(w.out(id)).toHaveLength(1 + ROBOT_MAX_NUDGES);
  });

  it("never writes outside 9 AM to 8 PM Central, and looks again at 9", async () => {
    const w = world();
    const night = new Date("2026-12-29T05:00:00Z"); // 11 PM Central
    const id = (await openRobotThread(w.store, jamie, night))!;
    expect(await runRobotRound(w.store, night)).toEqual({ looked: 1, wrote: 0 });
    expect(w.row(id).stage).toBe("new");
    expect(w.row(id).waitingOn).toContain("Outside texting hours");
    expect(w.row(id).nextCheckAt).toEqual(new Date("2026-12-29T15:00:00Z"));
    expect(await runRobotRound(w.store, new Date("2026-12-29T15:00:00Z"))).toEqual({ looked: 1, wrote: 1 });
  });

  it("a lead it may not text gets nothing: an outside agent's, or one whose form entry has no agreement to texts", async () => {
    const w = world({ leads: { 5: { consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: 4 }, 6: { consentText: null, source: "form", subscriberId: null }, 7: null } });
    const ids = [(await openRobotThread(w.store, jamie, NOON))!, (await openRobotThread(w.store, { ...jamie, inquiryId: 6, phoneE164: "+12105550124" }, NOON))!, (await openRobotThread(w.store, { ...jamie, inquiryId: 7, phoneE164: "+12105550125" }, NOON))!];
    await runRobotRound(w.store, NOON);
    expect(w.messages).toHaveLength(0);
    expect(ids.map((id) => w.row(id).stage)).toEqual(["new", "new", "new"]);
    expect(w.row(ids[0]).waitingOn).toContain("outside agent");
    expect(w.row(ids[1]).waitingOn).toContain("no agreement");
    expect(w.row(ids[2]).waitingOn).toContain("no longer on file");
  });

  it("the same phone on a second form stays one conversation, and a stop is never cleared by it", async () => {
    const w = world();
    const id = (await openRobotThread(w.store, jamie, NOON))!;
    await runRobotRound(w.store, NOON);
    await robotReceive(w.store, id, "STOP", hours(1));
    expect(w.row(id)).toMatchObject({ stage: "stopped", optedOutAt: hours(1) });
    expect(await openRobotThread(w.store, { ...jamie, inquiryId: 77 }, hours(2))).toBe(id);
    expect(w.threads.size).toBe(1);
    expect(w.row(id)).toMatchObject({ stage: "stopped", optedOutAt: hours(1), inquiryId: 77 });
    const before = w.out(id).length;
    await runRobotRound(w.store, hours(30));
    expect(w.out(id)).toHaveLength(before);
  });
});

describe("when the renter writes", () => {
  const started = async (options: Parameters<typeof world>[0] = {}) => { const w = world(options); const id = (await openRobotThread(w.store, jamie, NOON))!; await runRobotRound(w.store, NOON); return { w, id }; };

  it("stop is the last thing they get, at any hour, even on a paused conversation", async () => {
    const { w, id } = await started();
    await deskAct(w.store, id, { do: "pause" }, hours(1));
    const night = new Date("2026-12-29T07:00:00Z");
    expect(await robotReceive(w.store, id, "please stop texting me", night)).toEqual({ ok: true });
    expect(w.row(id)).toMatchObject({ stage: "stopped", optedOutAt: night });
    expect(w.out(id).at(-1)).toContain("I won't text you again");
    const count = w.out(id).length;
    await robotReceive(w.store, id, "hello?", hours(40));
    await deskAct(w.store, id, { do: "resume" }, hours(41));
    await runRobotRound(w.store, hours(80));
    expect(w.out(id)).toHaveLength(count);
    expect(await deskAct(w.store, id, { do: "hand_back" }, hours(81))).toMatchObject({ ok: false });
    expect(await deskAct(w.store, id, { do: "take" }, hours(81))).toMatchObject({ ok: false });
    expect(w.row(id).stage).toBe("stopped");
  });

  it("yes gets a list of names with no real link, and the list's reason never holds a number", async () => {
    const { w, id } = await started();
    await robotReceive(w.store, id, "Yes please", hours(1));
    expect(w.row(id)).toMatchObject({ stage: "list_sent", listPicks: JSON.stringify([OAKS, ESCORT]), listToken: null });
    const line = w.messages.filter((message) => message.direction === "out").at(-1)!;
    // Peter, Dec 28 2026: the list text asks them to say who sent them, and he is told at once who needs him along and that every complex needs a guest card.
    expect(line.body).toContain("tell them Peter Allen with Lifestyle Design Realty sent you");
    const note = w.notes(id).at(-1)!;
    expect(note.body).toMatch(/^Jamie Rivera's list: The Oaks, Escort Ridge\./);
    expect(note.body).toMatch(/Guest cards: all 2 need one/);
    expect(line.body).toContain(ROBOT_PRACTICE_LINK);
    expect(line.body).not.toMatch(/https?:/);
    expect(line.why).toContain("The Oaks, Escort Ridge");
    for (const message of w.messages) expect(`${message.body} ${message.why ?? ""}`).not.toMatch(/\d\s?%|\$\s?\d|commission|bonus/i);
  });

  it("a yes with nothing to put on a list goes to Peter instead of an empty text", async () => {
    const { w, id } = await started({ list: { handles: [], names: [] } });
    await robotReceive(w.store, id, "yes", hours(1));
    expect(w.row(id).stage).toBe("with_peter");
    expect(w.out(id)).toHaveLength(1);
    expect(w.notes(id).at(-1)!.body).toContain("found no live community");
  });

  it("a paused conversation keeps their text and writes no answer", async () => {
    const { w, id } = await started();
    await deskAct(w.store, id, { do: "pause" }, hours(1));
    await robotReceive(w.store, id, "yes", hours(2));
    expect(w.out(id)).toHaveLength(1);
    expect(w.messages.at(-1)).toMatchObject({ direction: "in", status: "received", body: "yes" });
    expect(w.row(id)).toMatchObject({ stage: "hello_sent", paused: true });
  });

  it("something it does not understand goes to Peter with one holding line; he can hand it back", async () => {
    const { w, id } = await started();
    await robotReceive(w.store, id, "do you take section 8 and what about my dog", hours(1));
    expect(w.row(id).stage).toBe("with_peter");
    expect(w.notes(id).at(-1)).toMatchObject({ kind: "tell_peter", status: "open" });
    await robotReceive(w.store, id, "hello??", hours(2));
    expect(w.out(id)).toHaveLength(2);
    expect(await deskAct(w.store, id, { do: "note_done", id: w.notes(id)[0].id }, hours(3))).toEqual({ ok: true });
    expect(w.notes(id)[0].status).toBe("done");
    expect(await deskAct(w.store, id, { do: "hand_back" }, hours(3))).toEqual({ ok: true });
    expect(w.row(id)).toMatchObject({ stage: "hello_sent", nudges: 0, lastOutAt: hours(3) });
    expect(await deskAct(w.store, id, { do: "hand_back" }, hours(3))).toMatchObject({ ok: false });
  });
});

describe("a tour", () => {
  const withList = async () => { const w = world(); const id = (await openRobotThread(w.store, jamie, NOON))!; await runRobotRound(w.store, NOON); await robotReceive(w.store, id, "yes", hours(1)); return { w, id }; };

  it("is never confirmed before the guest card is out, and the reminder to send it is written once", async () => {
    const { w, id } = await withList();
    expect(await robotHeart(w.store, id, OAKS, hours(2))).toEqual({ ok: true });
    expect(w.row(id)).toMatchObject({ stage: "tour_wanted", tourCommunity: "The Oaks", tourGuestCardSent: false });
    expect(w.out(id).at(-1)).toContain("What day and time");
    const at = hours(50);
    expect(await deskAct(w.store, id, { do: "tour_time", at }, hours(3))).toEqual({ ok: true });
    await runRobotRound(w.store, hours(4));
    await runRobotRound(w.store, hours(30));
    expect(w.row(id).stage).toBe("tour_wanted");
    expect(w.out(id).join(" ")).not.toContain("You're set");
    expect(w.notes(id).filter((line) => line.kind === "guest_card")).toHaveLength(1);
    // The guest card goes out: now the tour is confirmed, with the time said in Central time.
    expect(await deskAct(w.store, id, { do: "guest_card_sent" }, hours(31))).toEqual({ ok: true });
    expect(w.row(id)).toMatchObject({ stage: "tour_set", tourGuestCardSent: true });
    expect(w.out(id).at(-1)).toBe(`You're set: The Oaks, ${tourTimeText(at)}. Bring a photo ID. Text me if anything changes.`);
    expect(w.notes(id).filter((line) => line.kind === "guest_card")[0].status).toBe("done");
    // The follow-up goes out the day after the tour, not before.
    await runRobotRound(w.store, hours(60));
    expect(w.row(id).stage).toBe("tour_set");
    await runRobotRound(w.store, new Date(at.getTime() + 21 * HOUR));
    expect(w.row(id).stage).toBe("followed_up");
    expect(w.out(id).at(-1)).toContain("how did The Oaks go");
  });

  it("at a complex that pays only when the agent goes along, Peter is told and the robot does not set the tour", async () => {
    const { w, id } = await withList();
    await robotHeart(w.store, id, ESCORT, hours(2));
    expect(w.row(id)).toMatchObject({ stage: "tour_wanted", tourEscortOnly: true });
    expect(w.out(id).at(-1)).toContain("I'll take you through Escort Ridge myself");
    expect(w.notes(id).at(-1)!.body).toContain("only if you go with them");
    await deskAct(w.store, id, { do: "guest_card_sent" }, hours(3));
    await deskAct(w.store, id, { do: "tour_time", at: hours(50) }, hours(3));
    await runRobotRound(w.store, hours(30));
    expect(w.row(id).stage).toBe("tour_wanted");
    expect(w.out(id).join(" ")).not.toContain("You're set");
  });

  it("a heart on a community that is gone, a time that has passed, and steps with no community are refused", async () => {
    const { w, id } = await withList();
    expect(await robotHeart(w.store, id, "c".repeat(16), hours(2))).toMatchObject({ ok: false });
    expect(await deskAct(w.store, id, { do: "guest_card_sent" }, hours(2))).toMatchObject({ ok: false });
    expect(await deskAct(w.store, id, { do: "tour_time", at: hours(50) }, hours(2))).toMatchObject({ ok: false });
    await robotHeart(w.store, id, OAKS, hours(2));
    expect(await deskAct(w.store, id, { do: "tour_time", at: hours(1) }, hours(2))).toMatchObject({ ok: false });
  });
});

describe("the daily count", () => {
  it("counts only texts the robot started today in Central time, not answers and not thrown-away drafts", () => {
    const line = (over: Partial<ApartmentRobotMessage>) => ({ direction: "out" as const, kind: "text" as const, status: "practice" as const, counts: true, createdAt: NOON, ...over });
    expect(startsToday([line({}), line({ counts: false }), line({ status: "dropped" }), line({ direction: "in", status: "received" }), line({ createdAt: hours(-20) }), line({ createdAt: new Date("2026-12-29T06:30:00Z") })], NOON)).toBe(1);
    // 11:30 PM Central on the 28th is still the 28th.
    expect(startsToday([line({ createdAt: new Date("2026-12-29T05:30:00Z") })], new Date("2026-12-29T05:45:00Z"))).toBe(1);
  });

  it("after three in a day the robot waits for the next day's opening", async () => {
    const w = world();
    const id = (await openRobotThread(w.store, jamie, NOON))!;
    for (let i = 0; i < ROBOT_MAX_STARTS_PER_DAY; i += 1) await w.store.addLines(id, [{ direction: "out", kind: "text", body: "x", why: null, status: "practice", counts: true }], NOON);
    await stepThread(w.store, w.row(id), hours(1));
    expect(w.row(id).waitingOn).toContain("Enough texts for one day");
    expect(w.row(id).nextCheckAt).toEqual(new Date("2026-12-29T15:00:00Z"));
    expect(nextOpening(NOON, false)).toEqual(hours(0.5));
  });
});

describe("practice renters", () => {
  it("get a number nobody has, can skip a day to see the nudge, and can be removed; a real lead cannot", async () => {
    const w = world();
    expect(SANDBOX_PHONES).toHaveLength(100);
    expect(SANDBOX_PHONES.every(isSandboxPhone)).toBe(true);
    expect(isSandboxPhone("+12105550123")).toBe(true);
    expect(isSandboxPhone("+12105551234")).toBe(false);
    const made = await startSandbox(w.store, "  Test   Renter ", NOON);
    const second = await startSandbox(w.store, "Second One", NOON);
    if (!made.ok || !second.ok) throw new Error("expected two practice renters");
    expect(w.row(made.id)).toMatchObject({ name: "Test Renter", sandbox: true, phoneE164: SANDBOX_PHONES[0], stage: "hello_sent", inquiryId: null });
    expect(w.row(second.id).phoneE164).toBe(SANDBOX_PHONES[1]);
    expect(await deskAct(w.store, made.id, { do: "skip_day" }, hours(1))).toEqual({ ok: true });
    expect(w.out(made.id)).toHaveLength(2);
    expect(w.row(made.id).nudges).toBe(1);
    expect(await startSandbox(w.store, "x", NOON)).toMatchObject({ ok: false });
    const real = (await openRobotThread(w.store, jamie, NOON))!;
    expect(await deskAct(w.store, real, { do: "skip_day" }, NOON)).toMatchObject({ ok: false });
    expect(await deskAct(w.store, real, { do: "remove" }, NOON)).toMatchObject({ ok: false });
    expect(await deskAct(w.store, made.id, { do: "remove" }, NOON)).toEqual({ ok: true });
    expect(w.threads.has(made.id)).toBe(false);
    expect(w.messages.some((line) => line.threadId === made.id)).toBe(false);
    // A real lead whose number happens to be a practice renter's does not take that conversation over.
    expect(await openRobotThread(w.store, { ...jamie, inquiryId: 9, phoneE164: SANDBOX_PHONES[1] }, NOON)).toBeNull();
  });
});

describe("the robot's list", () => {
  const c = (id: number, over: Partial<DeskCommunity> = {}): DeskCommunity => ({ id, handle: id.toString(16).padStart(16, "0"), name: `Place ${id}`, rentMin: null, bedsMax: null, sendPercent: null, escortPercent: null, flat: null, paysLocators: null, hasPhotos: false, ...over });
  const all = [c(1, { rentMin: 900, bedsMax: 2 }), c(2, { rentMin: 1500, bedsMax: 3, sendPercent: 100 }), c(3, { rentMin: 1100, bedsMax: 1, sendPercent: 150 }), c(4, { sendPercent: 75 }), c(5, { rentMin: 2500, bedsMax: 3, sendPercent: 200 }), c(6, { rentMin: 1000, bedsMax: 2, sendPercent: 50 })];
  const names = (pick: ListPick) => pick.names;

  it("keeps to their rent and bedrooms, puts what they asked about first and paying complexes next", () => {
    expect(names(robotListFor({ communityId: null, budget: null, beds: null }, all))).toEqual(["Place 5", "Place 3", "Place 2", "Place 4", "Place 6"]);
    expect(names(robotListFor({ communityId: null, budget: 1600, beds: "2 bedrooms" }, all))).toEqual(["Place 2", "Place 4", "Place 6", "Place 1"]);
    expect(names(robotListFor({ communityId: 1, budget: 1600, beds: "2" }, all))).toEqual(["Place 1", "Place 2", "Place 4", "Place 6"]);
    expect(names(robotListFor({ communityId: null, budget: null, beds: "Studio" }, all))).toHaveLength(5);
    // What they say in a text is read the way Peter would read it; anything unclear is left alone.
    expect(wantsFromWords(["Yes please. 2 bed in San Antonio under 1500, moving Feb 1"])).toEqual({ beds: "2", budget: 1500 });
    expect(wantsFromWords(["need a two bedroom, budget is $1,650"])).toEqual({ beds: "2", budget: 1650 });
    expect(wantsFromWords(["studio is fine, 1.2k max"])).toEqual({ beds: "studio", budget: 1200 });
    expect(wantsFromWords(["3br 1800 a month"])).toEqual({ beds: "3", budget: 1800 });
    expect(wantsFromWords(["actually make it 1 bed", "2 bed under 1500"])).toEqual({ beds: "1", budget: 1500 });
    expect(wantsFromWords(["yes", "call me at 210 555 0142", "moving Feb 1 2027", "I'm at 1500 Main St", "we have 2 dogs", "under 30 minutes from work", ""])).toEqual({ beds: null, budget: null });
  });

  it("uses the whole market rather than a list of one, and gives nothing when there is nothing", () => {
    expect(names(robotListFor({ communityId: null, budget: 950, beds: "2" }, all.filter((row) => row.id !== 4)))).toEqual(["Place 5", "Place 3", "Place 2", "Place 6", "Place 1"]);
    expect(robotListFor({ communityId: null, budget: null, beds: null }, [])).toEqual({ handles: [], names: [] });
  });
});

describe("what the Robot tab is given", () => {
  it("names, lines and reasons; no pay figure anywhere", async () => {
    const w = world();
    const id = (await openRobotThread(w.store, jamie, NOON))!;
    await runRobotRound(w.store, NOON);
    await robotReceive(w.store, id, "yes", hours(1));
    await robotHeart(w.store, id, ESCORT, hours(2));
    const view = deskView(w.row(id), await w.store.lines(id), new Map([[OAKS, "The Oaks"]]));
    expect(view).toMatchObject({ name: "Jamie Rivera", phone: "(210) 555-0123", stage: "tour_wanted", stageLabel: "Wants a tour", sandbox: false, needsYou: 2 });
    expect(view.list).toEqual([{ handle: OAKS, name: "The Oaks" }, { handle: ESCORT, name: "Removed community" }]);
    expect(view.tour).toEqual({ community: "Escort Ridge", escortOnly: true, guestCardSent: false, when: null });
    expect(JSON.stringify(view)).not.toMatch(/percent|commission|bonus|\d\s?%|\$\s?\d/i);
    expect(handBack(w.row(id), NOON).stage).toBe("tour_wanted");
  });
});

describe("nothing can send", () => {
  it("the desk, its database side and its routes hold no network call, phone service or mail, and never mark a line approved or sent", () => {
    for (const file of ["../shared/apartmentsRobotDesk.ts", "./apartmentsRobotDesk.ts", "./apartmentsRobotLive.ts", "./apartmentsRobotRouter.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/fetch\(|twilio|sendSms|sendText|nodemailer|osascript|XMLHttpRequest|axios|https?:\/\//i);
      expect(code, file).not.toMatch(/status:\s*"(approved|sent|draft)"/);
    }
  });
});

describe("Peter's usual open hours for a tour he takes himself", () => {
  const week = readOpenWeek(JSON.stringify({ mon: { from: 10, until: 17 }, wed: { from: 9, until: 12 }, sat: { from: 9, until: 14 }, sun: null, tue: { from: 7, until: 12 }, thu: { from: 12, until: 12 }, fri: "all day" }));

  it("are read carefully: a day that is not shaped right is not open", () => {
    expect(week).toEqual({ ...CLOSED_WEEK, mon: { from: 10, until: 17 }, wed: { from: 9, until: 12 }, sat: { from: 9, until: 14 } });
    expect(readOpenWeek(null)).toEqual(CLOSED_WEEK);
    expect(readOpenWeek("not json")).toEqual(CLOSED_WEEK);
    expect(readOpenWeek("[1,2]")).toEqual(CLOSED_WEEK);
  });

  it("offer one time on each of his next three open days, never today, early then mid-day then late", () => {
    // NOON is Monday at noon Central: Monday itself is never offered, and next Monday is not reached (six days ahead at most).
    expect(openTimesFrom(week, NOON)).toEqual(["Wednesday at 9 AM", "Saturday at 11 AM"]);
    expect(openTimesFrom(week, hours(48))).toEqual(["Saturday at 9 AM", "Monday at 1 PM"]);
    expect(openTimesFrom(readOpenWeek(JSON.stringify({ tue: { from: 10, until: 17 }, wed: { from: 10, until: 17 }, thu: { from: 10, until: 17 }, fri: { from: 10, until: 17 } })), NOON)).toEqual(["Tuesday at 10 AM", "Wednesday at 1 PM", "Thursday at 4 PM"]);
    expect(openTimesFrom(CLOSED_WEEK, NOON)).toEqual([]);
    // 11:30 PM Central on Monday is still Monday: the first day offered is Tuesday.
    expect(openTimesFrom(readOpenWeek(JSON.stringify({ tue: { from: 8, until: 20 } })), new Date("2026-12-29T05:30:00Z"))).toEqual(["Tuesday at 8 AM"]);
  });

  it("reach the renter and Peter when the complex pays only if he goes along; with none saved he is asked to text a time", async () => {
    const w = world();
    w.store.openTimes = async (now) => openTimesFrom(week, now);
    const id = (await openRobotThread(w.store, jamie, NOON))!;
    await runRobotRound(w.store, NOON);
    await robotReceive(w.store, id, "yes", hours(1));
    await robotHeart(w.store, id, ESCORT, hours(2));
    expect(w.out(id).at(-1)).toBe("Jamie, I'll take you through Escort Ridge myself. Which works: Wednesday at 9 AM or Saturday at 11 AM?");
    expect(w.notes(id).at(-1)!.body).toContain("Times offered: Wednesday at 9 AM; Saturday at 11 AM.");
    const none = world();
    const other = (await openRobotThread(none.store, jamie, NOON))!;
    await runRobotRound(none.store, NOON);
    await robotReceive(none.store, other, "yes", hours(1));
    await robotHeart(none.store, other, ESCORT, hours(2));
    expect(none.out(other).at(-1)).toContain("I'll text you a couple of times that work.");
  });
});

describe("the note Peter gets when a list goes out", () => {
  const c = (id: number, name: string, pay: { send?: number; escort?: number; flat?: number }) => ({ id, handle: id.toString(16).padStart(16, "0"), name, sendPercent: pay.send ?? null, escortPercent: pay.escort ?? null, flat: pay.flat ?? null, paysLocators: "yes" as const, hasPhotos: true, rentMin: 1200, bedsMax: 2 });

  it("names who needs him along and who pays more with him there, with no number", () => {
    const list = robotListFor({ communityId: null, budget: null, beds: null }, [c(1, "Send Only Flats", { send: 100 }), c(2, "Go Along Ridge", { escort: 125 }), c(3, "Better Together Lofts", { send: 75, escort: 100 }), c(4, "Flat Fee Court", { flat: 500, escort: 50 })]);
    expect(list.goAlong).toEqual(["Go Along Ridge"]);
    expect(list.betterAlong).toEqual(["Better Together Lofts"]);
    const note = listNoteForPeter("Jamie Rivera", list);
    expect(note).toContain("You have to go with them to: Go Along Ridge");
    expect(note).toContain("Worth going along to: Better Together Lofts.");
    expect(note).toContain("Guest cards: all 4 need one");
    expect(note).not.toMatch(/\d\s?%|\$\s?\d|commission|bonus|percent/i);
  });

  it("says so plainly when nobody needs him along", () => {
    const note = listNoteForPeter("Jamie Rivera", { handles: ["a"], names: ["Send Only Flats"], goAlong: [], betterAlong: [] });
    expect(note).toBe("Jamie Rivera's list: Send Only Flats. None of these needs you along. Guest cards: this complex needs one before the client calls or walks in.");
  });

  it("never reaches the renter: it is a note, and the list text names no community and no pay", async () => {
    const { robotTexts } = await import("../shared/apartmentsRobot");
    const text = robotTexts.list({ name: "Jamie Rivera" }, { url: "[list link]", count: 4 });
    expect(text).not.toMatch(/Go Along|along|escort|guest card/i);
  });
});
