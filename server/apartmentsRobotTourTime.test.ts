import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "../shared/apartments";
import { isJustThanks, robotNextStep, robotOnReply, robotTexts, type RobotAction, type RobotLead, type RobotThread } from "../shared/apartmentsRobot";
import { settleStep, type DeskLead, type RobotMode } from "../shared/apartmentsRobotDesk";
import { settleLive } from "../shared/apartmentsRobotSend";
import { openTimesFrom, readOpenWeek } from "../shared/apartmentsRobotTimes";
import {
  NO_TOUR_TALK, TOUR_OPEN_WHY, centralDayKey, centralMoment, dayLabel, inOfficeHours, offeredIn, pickOffered, readTourTime, tourAskedWhy, tourTalkSoFar, tourTimeText,
  type TourRead, type TourTalk,
} from "../shared/apartmentsRobotTourTime";
import { deskAct, openRobotThread, robotHeart, robotReceive, runRobotRound, type RobotCommunity, type RobotStore } from "./apartmentsRobotDesk";

/* Made-up renters and communities only, kept in memory. Nothing here can send; the last test holds the new file to that. */
const NOON = new Date("2026-12-28T18:00:00Z"); // noon Central, a Monday
const HOUR = 60 * 60 * 1000;
const hours = (n: number, from: Date = NOON) => new Date(from.getTime() + n * HOUR);
const said = (read: TourRead) => (read.kind === "set" ? read.when : read.kind === "day" ? `day ${read.label}` : read.kind === "time" ? `time ${read.time.hour}:${String(read.time.minute).padStart(2, "0")}` : read.kind);
const read = (text: string, options?: Parameters<typeof readTourTime>[2]) => said(readTourTime(text, NOON, options));

describe("reading a tour day and time from a renter's own words", () => {
  it("reads a plain day and time, in Central time", () => {
    for (const [text, when] of [
      ["Saturday at 2", "Saturday, Jan 2, 2 PM"], ["saturday at 2pm works", "Saturday, Jan 2, 2 PM"], ["Can I do Saturday at 2?", "Saturday, Jan 2, 2 PM"], ["Saturday 2", "Saturday, Jan 2, 2 PM"],
      ["tomorrow at 10:30", "Tuesday, Dec 29, 10:30 AM"], ["tmrw 11am", "Tuesday, Dec 29, 11 AM"], ["1/2 at 3", "Saturday, Jan 2, 3 PM"], ["Jan 2 at 3pm", "Saturday, Jan 2, 3 PM"], ["the 2nd at noon", "Saturday, Jan 2, 12 PM"],
      ["Friday at 230pm", "Friday, Jan 1, 2:30 PM"], ["friday 2:30", "Friday, Jan 1, 2:30 PM"], ["thurs @ 4", "Thursday, Dec 31, 4 PM"], ["how about this Saturday around 1ish", "Saturday, Jan 2, 1 PM"], ["Thursday at 9", "Thursday, Dec 31, 9 AM"],
      ["wed at 11 a.m.", "Wednesday, Dec 30, 11 AM"], ["Wednesday morning at 10", "Wednesday, Dec 30, 10 AM"], ["today at 5", "Monday, Dec 28, 5 PM"],
    ] as const) expect(read(text), text).toBe(when);
    // No a.m. or p.m. said: 8 to 11 is the morning, 12 to 7 the afternoon. A tour is never at 2 in the night.
    expect(readTourTime("Saturday at 2", NOON)).toMatchObject({ kind: "set", at: new Date("2027-01-02T20:00:00Z"), sure: true, extra: 0 });
    expect(readTourTime("Saturday at 9", NOON)).toMatchObject({ at: new Date("2027-01-02T15:00:00Z") });
  });

  it("a weekday that is today means today while the time is ahead, and a week on once it has passed", () => {
    expect(read("Monday at 3")).toBe("Monday, Dec 28, 3 PM");
    expect(read("Monday at 11am")).toBe("Monday, Jan 4, 11 AM");
    // "today at 11am" at noon has passed: that is not an answer, and nothing is moved to another day.
    expect(read("today at 11am")).toBe("unclear");
  });

  it("gives back only the half that was said, and finishes it with the other half from an earlier text", () => {
    expect(read("Saturday")).toBe("day Saturday");
    expect(read("sat morning")).toBe("day Saturday");
    expect(read("tomorrow works")).toBe("day tomorrow");
    expect(read("2pm")).toBe("time 14:00");
    expect(read("around 2")).toBe("time 14:00");
    expect(read("2", { expecting: "time", have: { day: "2027-01-02", time: null } })).toBe("Saturday, Jan 2, 2 PM");
    expect(read("two", { expecting: "time", have: { day: "2027-01-02", time: null } })).toBe("Saturday, Jan 2, 2 PM");
    expect(read("Saturday", { expecting: "day", have: { day: null, time: { hour: 14, minute: 0 } } })).toBe("Saturday, Jan 2, 2 PM");
    // A day kept from an earlier text is dropped once it has passed.
    expect(read("2pm", { have: { day: "2026-12-20", time: null } })).toBe("time 14:00");
    // A bare number is a time only when a time was asked for or a day stands beside it.
    expect(read("2")).toBe("none");
    expect(read("Saturday for 2 people")).toBe("day Saturday");
  });

  it("never guesses: two days, a range, a choice, a date that is not real, and words about anything else", () => {
    for (const text of ["Saturday or Sunday at 2", "Saturday between 1 and 3", "sat 2-4pm", "Saturday at 2 or 3", "2/30 at 2", "midnight Saturday"]) expect(read(text), text).toBe("unclear");
    for (const text of ["I'd like a tour", "the first one", "yes", "ok sounds good", "we have 2 dogs", "call me at 210 555 0142", "under 1500", ""]) expect(read(text), text).toBe("none");
    // "Next Saturday" means two different days to different people: read, and marked as not sure.
    expect(readTourTime("next Saturday at 2", NOON)).toMatchObject({ kind: "set", sure: false });
    expect(readTourTime("next Monday at 2", NOON)).toMatchObject({ kind: "set", sure: true, when: "Monday, Jan 4, 2 PM" });
    // Other words in the text are counted, so a question riding along is not lost.
    expect(readTourTime("Saturday at 2, do they take big dogs and what is the deposit?", NOON)).toMatchObject({ kind: "set", extra: 5 });
    // More than six weeks out is not taken as sure.
    expect(readTourTime("3/20 at 2", NOON)).toMatchObject({ kind: "set", sure: false });
  });

  it("keeps Central time right across both clock changes", () => {
    expect(centralMoment("2027-01-02", { hour: 14, minute: 0 }).toISOString()).toBe("2027-01-02T20:00:00.000Z");
    expect(centralMoment("2027-07-01", { hour: 14, minute: 0 }).toISOString()).toBe("2027-07-01T19:00:00.000Z");
    expect(tourTimeText(centralMoment("2027-03-14", { hour: 10, minute: 0 }))).toBe("Sunday, Mar 14, 10 AM");
    expect(tourTimeText(centralMoment("2027-11-07", { hour: 10, minute: 0 }))).toBe("Sunday, Nov 7, 10 AM");
    // Late evening Central is already tomorrow in UTC; the day is still Central's.
    expect(centralDayKey(new Date("2026-12-29T04:30:00Z"))).toBe("2026-12-28");
    expect(said(readTourTime("tomorrow at 10", new Date("2026-12-29T04:30:00Z")))).toBe("Tuesday, Dec 29, 10 AM");
    expect([dayLabel("2026-12-28", NOON), dayLabel("2026-12-29", NOON), dayLabel("2027-01-02", NOON), dayLabel("2027-01-09", NOON)]).toEqual(["today", "tomorrow", "Saturday", "Jan 9"]);
  });

  it("knows the hours a tour may be set without a person looking: Monday to Saturday, 10 AM to 5 PM", () => {
    const at = (day: string, hour: number, minute = 0) => inOfficeHours(centralMoment(day, { hour, minute }));
    expect([at("2027-01-02", 10), at("2027-01-02", 14), at("2027-01-02", 17), at("2026-12-29", 12, 30)]).toEqual([true, true, true, true]);
    expect([at("2027-01-02", 9, 30), at("2027-01-02", 17, 30), at("2027-01-02", 19), at("2027-01-03", 13)]).toEqual([false, false, false, false]);
  });

  it("reads the times Peter's usual hours offered back out of the robot's own text, and matches a half answer to one of them", () => {
    const offers = openTimesFrom(readOpenWeek(JSON.stringify({ wed: { from: 9, until: 12 }, sat: { from: 10, until: 15 } })), NOON);
    expect(offers).toEqual(["Wednesday at 9 AM", "Saturday at 12 PM"]);
    const body = robotTexts.escortTimes({ name: "Jamie Rivera" }, { community: "Escort Ridge", times: offers });
    const offered = offeredIn(body, NOON);
    expect(offered.map(tourTimeText)).toEqual(["Wednesday, Dec 30, 9 AM", "Saturday, Jan 2, 12 PM"]);
    expect(pickOffered(readTourTime("Saturday works", NOON), offered)).toEqual(offered[1]);
    expect(pickOffered(readTourTime("9am", NOON), offered)).toEqual(offered[0]);
    expect(pickOffered(readTourTime("Friday", NOON), offered)).toBeNull();
    expect(pickOffered(readTourTime("either one", NOON), offered)).toBeNull();
    expect(offeredIn("Jamie, I'll take you through Escort Ridge myself. I'll text you a couple of times that work.", NOON)).toEqual([]);
  });
});

/* ── the rules ─────────────────────────────────────────────────────── */

const lead = (over: Partial<RobotLead> = {}): RobotLead => ({ name: "Jamie Rivera", phoneE164: "+12105550123", consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null, optedOutAt: null, ...over });
const OAKS_TOUR = { community: "The Oaks", escortOnly: false, guestCardSent: false, when: null, at: null };
const thread = (over: Partial<RobotThread> = {}): RobotThread => ({ lead: lead(), stage: "tour_wanted", lastOutAt: NOON, lastInAt: null, nudges: 0, startsToday: 0, listUrl: "https://example.com/l", listCount: 2, tour: OAKS_TOUR, ...over });
const texts = (actions: RobotAction[]) => actions.flatMap((action) => (action.kind === "text" ? [action.body] : []));
const notes = (actions: RobotAction[]) => actions.flatMap((action) => (action.kind === "tell_peter" ? [action.body] : []));
const kinds = (actions: RobotAction[]) => actions.map((action) => action.kind);
const reply = (over: Partial<RobotThread>, text: string, now: Date = NOON) => robotOnReply(thread(over), text, [], undefined, now);
const SATURDAY_2 = new Date("2027-01-02T20:00:00Z");

describe("the robot's rules when a renter answers with a day and time", () => {
  it("takes a plain time, says it heard it, and waits for the guest card before confirming", () => {
    const step = reply({}, "Saturday at 2 works");
    expect(step.stage).toBe("tour_wanted");
    expect(kinds(step.actions)).toEqual(["tour_time", "text", "guest_card", "tell_peter"]);
    expect(step.actions[0]).toEqual({ kind: "tour_time", at: SATURDAY_2, when: "Saturday, Jan 2, 2 PM" });
    expect(texts(step.actions)).toEqual(["Got it, Saturday, Jan 2, 2 PM. Let me get you registered with The Oaks and I'll confirm."]);
    expect(texts(step.actions).join(" ")).not.toContain("You're set");
    expect(notes(step.actions)[0]).toBe("Jamie Rivera picked Saturday, Jan 2, 2 PM to tour The Oaks. The robot confirms it to them once the guest card is out. If the time does not work, set another one here.");
    // An answer to their own text: it does not count against the day's three robot-started texts.
    expect(step.actions[1]).toMatchObject({ counts: false, mode: "draft" });
  });

  it("confirms at once when the guest card is already out, and Peter is told", () => {
    const step = reply({ tour: { ...OAKS_TOUR, guestCardSent: true } }, "Can I do Saturday at 2?");
    expect(step.stage).toBe("tour_set");
    expect(kinds(step.actions)).toEqual(["tour_time", "text", "tell_peter"]);
    expect(texts(step.actions)).toEqual(["You're set: The Oaks, Saturday, Jan 2, 2 PM. Bring a photo ID. Text me if anything changes."]);
    expect(notes(step.actions)[0]).toContain("They picked the time and the robot confirmed it.");
  });

  it("never sets a tour Peter has to be at: he is told the time and the renter is told it is being checked", () => {
    const escort = { ...OAKS_TOUR, community: "Escort Ridge", escortOnly: true, guestCardSent: true };
    const step = reply({ tour: escort }, "Saturday at 2");
    expect(step.stage).toBe("tour_wanted");
    expect(kinds(step.actions)).toEqual(["text", "tell_peter"]);
    expect(texts(step.actions)).toEqual(["Got it, Saturday, Jan 2, 2 PM. Let me make sure that works and I'll confirm."]);
    expect(notes(step.actions)[0]).toBe("Jamie Rivera asked to tour Escort Ridge Saturday, Jan 2, 2 PM. It pays only if you go with them, so the time is yours to confirm. Set the tour time here to confirm it, or text them another time.");
    // What the renter reads says nothing about pay or about who goes along.
    expect(texts(step.actions).join(" ")).not.toMatch(/pays|escort|commission/i);
    // "Saturday works" when Saturday at noon was one of the times offered.
    const talk: TourTalk = { ...NO_TOUR_TALK, offered: [new Date("2026-12-30T15:00:00Z"), new Date("2027-01-02T18:00:00Z")] };
    const picked = reply({ tour: escort, tourTalk: talk }, "Saturday works");
    expect(texts(picked.actions)).toEqual(["Got it, Saturday, Jan 2, 12 PM. Let me make sure that works and I'll confirm."]);
    expect(notes(picked.actions)[0]).toContain("picked Saturday, Jan 2, 12 PM to tour Escort Ridge with you");
    expect(kinds(picked.actions)).not.toContain("tour_time");
  });

  it("hands a time to Peter to check when it is a Sunday, early, late, very soon, or could mean another day", () => {
    for (const [text, why] of [
      ["Sunday at 1", "outside the usual leasing office hours"], ["Saturday at 9", "outside the usual leasing office hours"], ["Wednesday at 6pm", "outside the usual leasing office hours"],
      ["today at 1", "less than two hours away"], ["next Saturday at 2", "could mean another day"],
    ] as const) {
      const step = reply({ tour: { ...OAKS_TOUR, guestCardSent: true } }, text);
      expect(kinds(step.actions), text).toEqual(["text", "tell_peter"]);
      expect(step.stage, text).toBe("tour_wanted");
      expect(texts(step.actions)[0], text).toMatch(/^Got it, .+\. Let me make sure that works and I'll confirm\.$/);
      expect(notes(step.actions)[0], text).toContain(why);
    }
  });

  it("asks for the missing half once, one question to a text, and then stops asking", () => {
    const day = reply({}, "Saturday");
    expect(day).toEqual({ stage: "tour_wanted", actions: [{ kind: "text", mode: "draft", body: "What time Saturday?", why: tourAskedWhy("time"), counts: false }] });
    const time = reply({}, "2pm");
    expect(texts(time.actions)).toEqual(["What day works for you?"]);
    expect(time.actions[0]).toMatchObject({ why: tourAskedWhy("day") });
    // Their next text finishes it.
    expect(texts(reply({ tourTalk: { ...NO_TOUR_TALK, day: "2027-01-02", asked: ["time"] } }, "2").actions)[0]).toContain("Got it, Saturday, Jan 2, 2 PM.");
    expect(texts(reply({ tourTalk: { ...NO_TOUR_TALK, time: { hour: 14, minute: 0 }, asked: ["day"] } }, "Saturday").actions)[0]).toContain("Got it, Saturday, Jan 2, 2 PM.");
    // Asked once already and still only half an answer: a person takes it, as before.
    expect(reply({ tourTalk: { ...NO_TOUR_TALK, asked: ["time"] } }, "Saturday").stage).toBe("with_peter");
    expect(reply({ tourTalk: { ...NO_TOUR_TALK, asked: ["day"] } }, "around 3").stage).toBe("with_peter");
  });

  it("leaves everything it cannot read plainly to Peter, exactly as before", () => {
    for (const text of ["Saturday or Sunday at 2", "sometime this weekend between 1 and 3", "what time do they close Saturday?", "Saturday at 2, do they take big dogs and what is the deposit?", "Do they take a 70 lb dog?", "the first one"]) {
      const step = reply({}, text);
      expect(step.stage, text).toBe("with_peter");
      expect(kinds(step.actions), text).toEqual(["text", "tell_peter"]);
      expect(notes(step.actions)[0], text).toContain(text);
    }
    // Stop, a call, "are you a bot" and "no" are read before any day or time.
    expect(reply({}, "stop texting me, Saturday at 2").stage).toBe("stopped");
    expect(reply({}, "call me Saturday at 2").stage).toBe("with_peter");
    expect(texts(reply({}, "is this a bot? Saturday at 2").actions)[0]).toContain("automated assistant");
    expect(reply({}, "no not Saturday").stage).toBe("with_peter");
    // No community picked, Peter has the conversation, or they said stop: nothing is read as a tour time.
    expect(reply({ tour: null, stage: "list_sent" }, "Saturday at 2").stage).toBe("with_peter");
    expect(kinds(reply({ stage: "with_peter" }, "Saturday at 2").actions)).toEqual(["tell_peter"]);
    expect(kinds(reply({ stage: "stopped", lead: lead({ optedOutAt: NOON }) }, "Saturday at 2").actions)).toEqual(["wait"]);
    // Their heart is in but "what day and time work" has not reached them yet: only a whole answer counts.
    expect(reply({ stage: "list_sent" }, "we move Jan 15").stage).toBe("with_peter");
    expect(texts(reply({ stage: "list_sent" }, "Saturday at 2").actions)[0]).toContain("Got it, Saturday, Jan 2, 2 PM.");
    // Without the clock (older callers) the rules are what they were.
    expect(robotOnReply(thread(), "Saturday at 2").stage).toBe("with_peter");
  });

  it("a plain thanks or ok while a tour is being set up gets no answer and stays the robot's conversation", () => {
    for (const text of ["thanks!", "Ok thank you", "sounds good", "perfect, see you then", "👍", "k"]) expect(isJustThanks(text), text).toBe(true);
    for (const text of ["thanks, what's the address?", "ok but can we do 3", "thanks for nothing I found another place", "Saturday", ""]) expect(isJustThanks(text), text).toBe(false);
    const set = reply({ stage: "tour_set", tour: { ...OAKS_TOUR, guestCardSent: true, when: "Saturday, Jan 2, 2 PM", at: SATURDAY_2 } }, "Thanks!");
    expect(set).toEqual({ stage: "tour_set", actions: [{ kind: "wait", why: "They said thanks. Nothing to answer.", until: hours(20, SATURDAY_2) }] });
    expect(reply({}, "ok thanks").actions).toEqual([{ kind: "wait", why: "They said thanks. Nothing to answer.", until: null }]);
    // Before a tour is in play a bare "ok" is still a person's to read.
    expect(reply({ tour: null, stage: "list_sent" }, "ok thanks").stage).toBe("with_peter");
  });

  it("never confirms a time that has already passed while the guest card was not out", () => {
    const late = thread({ tour: { ...OAKS_TOUR, guestCardSent: true, when: "Saturday, Jan 2, 2 PM", at: SATURDAY_2 } });
    expect(texts(robotNextStep(late, hours(-1, SATURDAY_2)).actions)).toEqual(["You're set: The Oaks, Saturday, Jan 2, 2 PM. Bring a photo ID. Text me if anything changes."]);
    const step = robotNextStep(late, hours(1, SATURDAY_2));
    expect(step).toEqual({ stage: "tour_wanted", actions: [{ kind: "wait", why: "The time they picked has passed. Set a new one, or text them.", until: null }] });
  });

  it("writes no pay figure, no opt-out wording and no claim to be a person in any of the new texts", () => {
    const all = [robotTexts.askTourClock("Saturday"), robotTexts.askTourDay(), robotTexts.tourHeard({ community: "The Oaks", when: "Saturday, Jan 2, 2 PM" }), robotTexts.tourCheck({ when: "Saturday, Jan 2, 2 PM" })];
    for (const text of all) {
      expect(text).not.toMatch(/commission|bonus|%|\$|pays|escort|real person|human|reply stop|\bSTOP\b|opt.?out|unsubscrib|Dear |!!/i);
      expect(text.length).toBeLessThanOrEqual(120);
      expect(text.split("?").length - 1).toBeLessThanOrEqual(1);
    }
  });
});

/* ── the desk: whole conversations, kept in memory ─────────────────── */

const FORM_LEAD: DeskLead = { consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null };
const OAKS = "a".repeat(16);
const ESCORT = "b".repeat(16);
function world(options: { mode?: RobotMode; openTimes?: string[] } = {}) {
  const threads = new Map<number, ApartmentRobotThread>();
  const messages: ApartmentRobotMessage[] = [];
  let nextThread = 1;
  let nextMessage = 1;
  const communities: Record<string, RobotCommunity> = { [OAKS]: { id: 11, name: "The Oaks", escortOnly: false }, [ESCORT]: { id: 12, name: "Escort Ridge", escortOnly: true } };
  const store: RobotStore = {
    mode: async () => options.mode ?? "practice",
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
    due: async (now, limit) => [...threads.values()].filter((row) => !row.paused && row.nextCheckAt <= now).sort((a, b) => a.nextCheckAt.getTime() - b.nextCheckAt.getTime()).slice(0, limit),
    lead: async () => FORM_LEAD,
    lines: async (threadId) => messages.filter((line) => line.threadId === threadId),
    addLines: async (threadId, lines, now) => { for (const line of lines) messages.push({ ...line, id: nextMessage++, threadId, createdAt: now, settledAt: null, handedAt: null, macRef: null } as ApartmentRobotMessage); },
    closeNotes: async (threadId, which) => { for (const line of messages) if (line.threadId === threadId && line.direction === "note" && line.status === "open" && ("id" in which ? line.id === which.id : line.kind === which.kind)) line.status = "done"; },
    pickList: async () => ({ handles: [OAKS, ESCORT], names: ["The Oaks", "Escort Ridge"] }),
    community: async (handle) => communities[handle] ?? null,
    shift: async () => undefined,
    removeThread: async (threadId) => { threads.delete(threadId); },
    openTimes: async () => options.openTimes ?? [],
  };
  const row = (id: number) => threads.get(id)!;
  const out = (id: number) => messages.filter((line) => line.threadId === id && line.direction === "out").map((line) => line.body);
  const notesOf = (id: number) => messages.filter((line) => line.threadId === id && line.direction === "note");
  return { store, messages, row, out, notesOf };
}
const jamie = { inquiryId: 5, locatorTeamId: null, name: "Jamie Rivera", phoneE164: "+12105550123" };
const withList = async (options: Parameters<typeof world>[0] = {}) => {
  const w = world(options);
  const id = (await openRobotThread(w.store, jamie, NOON))!;
  await runRobotRound(w.store, NOON);
  await robotReceive(w.store, id, "next month. 2 bed downtown, under 1500. good credit, no evictions", hours(1));
  return { w, id };
};

describe("a whole tour talk at the desk (practice lines, nothing sent)", () => {
  it("heart, 'Saturday at 2', guest card out, 'You're set', thanks, and the follow-up the day after, with nobody typing a time", async () => {
    const { w, id } = await withList();
    await robotHeart(w.store, id, OAKS, hours(2));
    expect(w.out(id).at(-1)).toContain("What day and time work for a tour?");
    expect(await robotReceive(w.store, id, "Saturday at 2 works", hours(2.1))).toEqual({ ok: true });
    expect(w.row(id)).toMatchObject({ stage: "tour_wanted", tourWhen: "Saturday, Jan 2, 2 PM", tourAt: SATURDAY_2, tourGuestCardSent: false });
    expect(w.out(id).at(-1)).toBe("Got it, Saturday, Jan 2, 2 PM. Let me get you registered with The Oaks and I'll confirm.");
    // One reminder to send the guest card, written at the heart and not a second time.
    expect(w.notesOf(id).filter((line) => line.kind === "guest_card")).toHaveLength(1);
    expect(w.notesOf(id).at(-1)!.body).toContain("picked Saturday, Jan 2, 2 PM to tour The Oaks");
    await runRobotRound(w.store, hours(4));
    expect(w.out(id).join(" ")).not.toContain("You're set");
    // The guest card goes out: the tour is confirmed with the time they picked.
    expect(await deskAct(w.store, id, { do: "guest_card_sent" }, hours(5))).toEqual({ ok: true });
    expect(w.row(id).stage).toBe("tour_set");
    expect(w.out(id).at(-1)).toBe("You're set: The Oaks, Saturday, Jan 2, 2 PM. Bring a photo ID. Text me if anything changes.");
    // "Thanks!" is not a question: no text, and the robot keeps the conversation.
    const before = w.out(id).length;
    await robotReceive(w.store, id, "Thanks!", hours(5.1));
    expect(w.out(id)).toHaveLength(before);
    expect(w.row(id)).toMatchObject({ stage: "tour_set", waitingOn: "They said thanks. Nothing to answer.", nextCheckAt: hours(20, SATURDAY_2) });
    await runRobotRound(w.store, hours(21, SATURDAY_2));
    expect(w.row(id).stage).toBe("followed_up");
    expect(w.out(id).at(-1)).toContain("how did The Oaks go");
  });

  it("a day in one text and the time in the next make one tour time; each half is asked for once", async () => {
    const { w, id } = await withList();
    await robotHeart(w.store, id, OAKS, hours(2));
    await robotReceive(w.store, id, "Saturday", hours(2.1));
    expect(w.out(id).at(-1)).toBe("What time Saturday?");
    expect(w.row(id)).toMatchObject({ stage: "tour_wanted", tourAt: null });
    await robotReceive(w.store, id, "2", hours(2.2));
    expect(w.row(id)).toMatchObject({ stage: "tour_wanted", tourAt: SATURDAY_2 });
    expect(w.out(id).at(-1)).toContain("Got it, Saturday, Jan 2, 2 PM.");
    // They change their mind before it is confirmed: the newer time is the one kept.
    await robotReceive(w.store, id, "actually can we do Friday at 11", hours(2.3));
    expect(w.row(id)).toMatchObject({ tourWhen: "Friday, Jan 1, 11 AM" });
  });

  it("a heart on a second community starts the tour talk over: the first one's day is not carried across", async () => {
    const { w, id } = await withList();
    await robotHeart(w.store, id, OAKS, hours(2));
    await robotReceive(w.store, id, "Saturday", hours(2.1));
    await robotHeart(w.store, id, OAKS, hours(3));
    expect(tourTalkSoFar(await w.store.lines(id))).toEqual(NO_TOUR_TALK);
    await robotReceive(w.store, id, "2pm", hours(3.1));
    expect(w.out(id).at(-1)).toBe("What day works for you?");
    expect(w.row(id).tourAt).toBeNull();
  });

  it("at a complex Peter goes along to, the renter's pick is his to confirm and the robot never says 'You're set'", async () => {
    const { w, id } = await withList({ openTimes: ["Wednesday at 9 AM", "Saturday at 12 PM"] });
    await robotHeart(w.store, id, ESCORT, hours(2));
    expect(w.out(id).at(-1)).toBe("Jamie, I'll take you through Escort Ridge myself. Which works: Wednesday at 9 AM or Saturday at 12 PM?");
    expect(tourTalkSoFar(await w.store.lines(id)).offered.map(tourTimeText)).toEqual(["Wednesday, Dec 30, 9 AM", "Saturday, Jan 2, 12 PM"]);
    await robotReceive(w.store, id, "Saturday works", hours(2.1));
    expect(w.out(id).at(-1)).toBe("Got it, Saturday, Jan 2, 12 PM. Let me make sure that works and I'll confirm.");
    expect(w.notesOf(id).at(-1)!.body).toContain("picked Saturday, Jan 2, 12 PM to tour Escort Ridge with you");
    expect(w.row(id)).toMatchObject({ stage: "tour_wanted", tourAt: null, tourWhen: null });
    await deskAct(w.store, id, { do: "guest_card_sent" }, hours(3));
    await runRobotRound(w.store, hours(30));
    expect(w.out(id).join(" ")).not.toContain("You're set");
  });

  it("the tour talk is read from the conversation's own lines, skipping texts that were thrown away", () => {
    const line = (direction: string, body: string, why: string | null, at: Date, status = "practice") => ({ direction, kind: "text", body, why, status, createdAt: at });
    const lines = [
      line("in", "Saturday at 4", null, hours(-30)),
      line("out", robotTexts.askTourTime({ name: "Jamie" }, "The Oaks"), TOUR_OPEN_WHY.self, hours(1)),
      line("in", "Saturday", null, hours(2)),
      line("out", "What time Saturday?", tourAskedWhy("time"), hours(2), "dropped"),
      line("out", "What time Saturday?", tourAskedWhy("time"), hours(2.1)),
    ];
    expect(tourTalkSoFar(lines)).toEqual({ day: "2027-01-02", time: null, asked: ["time"], offered: [] });
    expect(tourTalkSoFar(lines.slice(0, 1))).toEqual(NO_TOUR_TALK);
  });

  it("in live, the time they picked is kept at once; only the stage waits for the text to really go", () => {
    const row = { id: 1, name: "Jamie Rivera", stage: "tour_wanted", nudges: 0, listPicks: null } as ApartmentRobotThread;
    const step = reply({ tour: { ...OAKS_TOUR, guestCardSent: true } }, "Saturday at 2");
    const settled = settleStep(row, step, NOON, { from: "reply", guestCardOpen: false, startsToday: 0 });
    expect(settled.change).toMatchObject({ stage: "tour_set", tourAt: SATURDAY_2, tourWhen: "Saturday, Jan 2, 2 PM" });
    const live = settleLive(row, settled, { send: "auto", now: NOON, waitMs: 90_000, stopConfirmation: false });
    expect(live.change).toMatchObject({ tourAt: SATURDAY_2, tourWhen: "Saturday, Jan 2, 2 PM" });
    expect(live.change.stage).toBeUndefined();
    const text = live.lines.find((item) => item.kind === "text")!;
    expect(text).toMatchObject({ status: "approved", onSent: JSON.stringify({ stage: "tour_set" }) });
    // With "I approve each text" it waits for his tap like every other text.
    expect(settleLive(row, settled, { send: "approve", now: NOON, waitMs: 90_000, stopConfirmation: false }).lines.find((item) => item.kind === "text")).toMatchObject({ status: "draft", notBefore: null });
  });
});

describe("the tour-time reader cannot send or reach anything", () => {
  it("has no network, phone, database or program call, imports nothing, and never names a pay field", () => {
    const source = readFileSync(new URL("../shared/apartmentsRobotTourTime.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/\bfetch\(|https?:\/\/|XMLHttpRequest|WebSocket|child_process|node:|require\(|twilio|osascript|sendMessage|getDb|drizzle/i);
    expect(source).not.toMatch(/^import /m);
    expect(source).not.toMatch(/commission|bonus|escortPercent|sendPercent/i);
  });
});
