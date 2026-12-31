import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ApartmentRobotCard, ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "../shared/apartments";
import {
  CARDS_PER_DAY, CARD_HAND_OUT_LIMIT, ROBOT_CARDS_READY, cardHoldReason, cardMode, cardsNoteForPeter, planCards, readMacCardsCall, tidyEmail, unitTypeFrom, writeCard,
  type CardClient, type CardCommunity, type CardMode,
} from "../shared/apartmentsRobotCards";
import type { DeskLead, RobotMode } from "../shared/apartmentsRobotDesk";
import { MAC_APPROVAL_GOOD_FOR_MS } from "../shared/apartmentsRobotMac";
import { afterTextsSent, approveCard, dropCard, handOutCards, makeCardsFor, takeBackCard, takeCardsReport, type CardStore } from "./apartmentsRobotCards";
import type { RobotStore } from "./apartmentsRobotDesk";
import { handleMacCall, hashMacKey, type MacStore } from "./apartmentsRobotMac";

/*
 * Made-up renters, communities and addresses only, kept in memory. NO EMAIL IS SENT HERE: there is no Mac, no
 * Mail app and no network in these tests. "The Mac" is the test calling the same functions the Mac's door calls.
 * The cards switch is forced on in the made-up store; on the real site it reads "off" until `ROBOT_CARDS_READY`
 * is flipped after Peter's go (the first tests hold that).
 */
const NOON = new Date("2026-12-29T18:00:00Z"); // noon Central, a Tuesday
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const at = (ms: number, from: Date = NOON) => new Date(from.getTime() + ms);
const REAL = "+12107771234";
const TOKEN = "t".repeat(48);
const LINK = `https://lifestyledesignrealty.com/apartments?list=${TOKEN}`;
const FORM_LEAD: DeskLead = { consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null };
const PETER = { name: "Peter Allen", email: "peter@lifestyledesignrealty.com", phone: "(210) 555-0142" };
const JAMIE: CardClient = { name: "Jamie Rivera", phoneE164: REAL, email: "jamie@example.com", moveInDate: "2027-02-01", budget: 1500, beds: "2" };
const OAKS: CardCommunity = { id: 11, handle: "a".repeat(16), name: "The Oaks", live: true, leasingContactName: "Dana Lee", leasingContactEmail: "Leasing@TheOaks.example" };
const RIDGE: CardCommunity = { id: 12, handle: "b".repeat(16), name: "Escort Ridge", live: true, leasingContactName: null, leasingContactEmail: null };
const PINES: CardCommunity = { id: 13, handle: "c".repeat(16), name: "The Pines", live: true, leasingContactName: null, leasingContactEmail: "office@thepines.example" };

function world(options: { robot?: RobotMode; cards?: CardMode; lead?: (DeskLead & { robots?: boolean }) | null; communities?: CardCommunity[] } = {}) {
  const threads = new Map<number, ApartmentRobotThread>();
  const messages: ApartmentRobotMessage[] = [];
  const cards: ApartmentRobotCard[] = [];
  let nextMessage = 1;
  let nextCard = 1;
  const state = { robot: options.robot ?? ("live" as RobotMode), cards: options.cards ?? ("approve" as CardMode), lead: options.lead === undefined ? FORM_LEAD : options.lead, communities: options.communities ?? [OAKS, RIDGE, PINES], agent: PETER as typeof PETER | null, client: JAMIE as CardClient | null };
  const line = (threadId: number, values: Partial<ApartmentRobotMessage>): ApartmentRobotMessage => {
    const row: ApartmentRobotMessage = { id: nextMessage++, threadId, direction: "out", kind: "text", body: "", why: null, status: "draft", counts: false, createdAt: NOON, settledAt: null, handedAt: null, macRef: null, notBefore: null, waitMs: null, onSent: null, ...values };
    messages.push(row);
    return row;
  };
  const desk = {
    mode: async () => state.robot,
    thread: async (id: number) => threads.get(id) ?? null,
    threadByPhone: async (phone: string) => Array.from(threads.values()).find((row) => row.phoneE164 === phone) ?? null,
    updateThread: async (id: number, change: Partial<ApartmentRobotThread>) => { const row = threads.get(id); if (row) threads.set(id, { ...row, ...change }); },
    lead: async () => state.lead,
    lines: async (threadId: number) => messages.filter((item) => item.threadId === threadId),
    closeNotes: async (threadId: number, which: { kind: string } | { id: number }) => { for (const item of messages) if (item.threadId === threadId && item.direction === "note" && item.status === "open" && ("id" in which ? item.id === which.id : item.kind === which.kind)) item.status = "done"; },
    live: { send: async () => "approve" as const, setLine: async (id: number, change: Partial<ApartmentRobotMessage>) => { Object.assign(messages.find((item) => item.id === id)!, change); } },
  } as unknown as RobotStore;
  const mac = {
    mode: async () => state.robot,
    line: async (id: number) => messages.find((item) => item.id === id) ?? null,
    thread: desk.thread,
    threadByPhone: desk.threadByPhone,
    approved: async () => [],
    setLine: async (id: number, change: Partial<ApartmentRobotMessage>) => { Object.assign(messages.find((item) => item.id === id)!, change); },
    addNote: async (threadId: number, body: string, why: string, now: Date) => { line(threadId, { direction: "note", kind: "tell_peter", body, why, status: "open", createdAt: now }); },
    hasRef: async () => false,
    stampRef: async () => undefined,
    listenTo: async () => [],
    wipeReal: async () => 0,
  } as unknown as MacStore;
  const store: CardStore = {
    mode: async () => state.cards,
    agent: async () => state.agent,
    client: async () => state.client,
    communities: async (handles) => handles.map((handle) => state.communities.find((item) => item.handle === handle)).filter((item): item is CardCommunity => Boolean(item)),
    cards: async (threadId) => cards.filter((card) => card.threadId === threadId),
    card: async (id) => cards.find((card) => card.id === id) ?? null,
    approved: async (limit) => cards.filter((card) => card.status === "approved").slice(0, limit),
    insert: async (threadId, rows, now) => { for (const row of rows) cards.push({ id: nextCard++, threadId, createdAt: now, handedAt: null, sentAt: null, ...row }); },
    set: async (id, change) => { Object.assign(cards.find((card) => card.id === id)!, change); },
    sentToday: async () => cards.filter((card) => card.status === "sent").length,
    toursWithCardOut: async () => Array.from(threads.values()).filter((row) => row.tourCommunityId !== null && !row.tourGuestCardSent && cards.some((card) => card.threadId === row.id && card.communityId === row.tourCommunityId && card.status === "sent")).map((row) => row.id),
  };
  const deps = { desk, mac, cards: store };
  /** A real renter whose list text is written; `sent` = the Mac already reported it went. */
  const renter = (values: Partial<ApartmentRobotThread> = {}, sent = true) => {
    const id = threads.size + 1;
    threads.set(id, {
      id, inquiryId: 5, locatorTeamId: null, name: "Jamie Rivera", phoneE164: REAL, sandbox: false, stage: "list_sent", paused: false, optedOutAt: null, lastInAt: null, lastOutAt: null, nudges: 0,
      listPicks: JSON.stringify([OAKS.handle, RIDGE.handle]), listToken: TOKEN, tourCommunityId: null, tourCommunity: null, tourEscortOnly: false, tourGuestCardSent: false, tourWhen: null, tourAt: null, waitingOn: null, nextCheckAt: NOON, createdAt: NOON, updatedAt: NOON, ...values,
    });
    const hello = line(id, { body: "Hi Jamie, it's Peter.", status: "sent", settledAt: NOON });
    const list = line(id, { body: `Jamie, here are 2 I'd look at:\n${LINK}`, status: sent ? "sent" : "approved", settledAt: NOON, handedAt: sent ? null : NOON, notBefore: NOON });
    return { id, hello, list };
  };
  const row = (id: number) => threads.get(id)!;
  const notes = (id: number) => messages.filter((item) => item.threadId === id && item.direction === "note");
  return { deps, desk, mac, store, state, threads, messages, cards, line, renter, row, notes };
}

describe("guest cards go only through the lock and the owner's switch", () => {
  it("the lock was opened on Peter's go (Dec 29 2026); the switch still starts off, and a shut lock reads off whatever is stored", () => {
    expect(ROBOT_CARDS_READY).toBe(true);
    for (const stored of ["on", "live", "", null, undefined]) expect(cardMode(stored)).toBe("off");
    for (const stored of ["approve", "auto", "on", "live", "", null, undefined]) expect(cardMode(stored, false)).toBe("off");
  });

  it("once open, only the exact words turn it on", () => {
    expect(cardMode("approve", true)).toBe("approve");
    expect(cardMode("auto", true)).toBe("auto");
    for (const stored of ["Auto", "on", "yes", "live", " approve", "", null, undefined]) expect(cardMode(stored, true)).toBe("off");
  });

  it("with the switch off, as it is on the real site, a list that went writes no card and the Mac is handed none", async () => {
    const w = world({ cards: "off" });
    const jamie = w.renter();
    expect(await afterTextsSent(w.deps, [jamie.list.id], NOON)).toBe(0);
    expect(await makeCardsFor(w.deps, w.row(jamie.id), NOON)).toBe(0);
    expect(w.cards).toHaveLength(0);
    expect(w.notes(jamie.id)).toHaveLength(0);
    expect(await handOutCards(w.deps, NOON)).toEqual([]);
  });

  it("the site's own routes read the switch through the lock and refuse to turn it on while it is shut", () => {
    const live = readFileSync(new URL("./apartmentsRobotCardsLive.ts", import.meta.url), "utf8");
    expect(live).toMatch(/cardMode\(row\?\.value\)/);
    const router = readFileSync(new URL("./apartmentsRouter.ts", import.meta.url), "utf8");
    expect(router).toMatch(/setRobotCards:[\s\S]{0,400}ROBOT_CARDS_READY/);
  });
});

describe("what a card is", () => {
  it("one plain address or nothing: nothing typed in a contact box can add a second recipient or a header", () => {
    expect(tidyEmail(" Leasing@TheOaks.example ")).toBe("leasing@theoaks.example");
    for (const bad of ["", null, "leasing", "a@b", "a@b.com, c@d.com", "a@b.com;c@d.com", "a@b.com\nBcc: x@y.com", "Dana <a@b.com>", "a b@c.com", "a@b@c.com", `${"x".repeat(250)}@b.com`]) expect(tidyEmail(bad), String(bad)).toBeNull();
  });

  it("is Steven's own guest card, for our brokerage, from Peter, with what the renter typed, and never a pay figure", () => {
    const card = writeCard(PETER, JAMIE, OAKS, "2026-12-29");
    expect(card.subject).toBe("Guest Card: Jamie Rivera at The Oaks (Lifestyle Design Realty)");
    for (const part of ["GUEST CARD", "Community: The Oaks", "Date: Dec 29, 2026", "Peter Allen", "peter@lifestyledesignrealty.com", "Jamie Rivera", "jamie@example.com", "(210) 777-1234", "Leasing Contact: Dana Lee", "Unit Type: 2 Bedroom", "Desired Move-In: Feb 1, 2027", "Monthly Budget: $1,500"]) expect(card.body).toContain(part);
    // Steven's notice says a referral commission is owed; what a community pays is never on a card. The only dollar figure is the renter's own budget.
    expect(card.body).not.toMatch(/bonus|escort|\d\s?%|percent/i);
    expect(card.body.match(/\$[\d,]+/g)).toEqual(["$1,500"]);
    expect(unitTypeFrom("studio")).toBe("Studio");
    expect(unitTypeFrom("3 bed")).toBe("3 Bedroom");
    expect(unitTypeFrom("a house")).toBe("");
    expect(unitTypeFrom(null)).toBe("");
  });

  it("one card per live community on the list, never a second for the same one; no address is said, not guessed", () => {
    const gone = { ...PINES, live: false };
    const plan = planCards({ mode: "approve", agent: PETER, client: JAMIE, communities: [OAKS, RIDGE, gone, OAKS], have: [], now: NOON });
    expect(plan.add.map((card) => [card.community, card.status, card.toEmail])).toEqual([["The Oaks", "draft", "leasing@theoaks.example"], ["Escort Ridge", "no_address", null]]);
    expect(plan.add.every((card) => card.approvedAt === null)).toBe(true);
    // Their second list: only the new community gets a card, and a card that had no address is filled once one is on file.
    const again = planCards({ mode: "auto", agent: PETER, client: JAMIE, communities: [OAKS, { ...RIDGE, leasingContactEmail: "hello@ridge.example" }, PINES], have: [{ id: 1, communityId: 11, status: "sent" }, { id: 2, communityId: 12, status: "no_address" }], now: NOON });
    expect(again.add.map((card) => [card.community, card.status])).toEqual([["The Pines", "approved"]]);
    expect(again.add[0].approvedAt).toEqual(NOON);
    expect(again.fill).toEqual([{ id: 2, change: { toEmail: "hello@ridge.example", status: "approved", why: "A list went out. Cards go on their own.", approvedAt: NOON } }]);
    expect(planCards({ mode: "off", agent: PETER, client: JAMIE, communities: [OAKS], have: [], now: NOON })).toEqual({ add: [], fill: [] });
  });

  it("Peter's note names the communities and says which have nowhere to go; it holds no number", () => {
    const note = cardsNoteForPeter("Jamie Rivera", "approve", [{ community: "The Oaks", status: "draft" }, { community: "Escort Ridge", status: "no_address" }])!;
    expect(note).toBe("Guest cards for Jamie Rivera are written and wait for your tap: The Oaks. No leasing email on file, so no card can go to: Escort Ridge.");
    expect(cardsNoteForPeter("Jamie Rivera", "auto", [{ community: "The Oaks", status: "approved" }])).toBe("Guest cards for Jamie Rivera are going from your email to: The Oaks.");
    expect(cardsNoteForPeter("Jamie Rivera", "approve", [])).toBeNull();
  });
});

describe("a list that really went calls for its cards", () => {
  it("the list text makes them, a hello does not, and a second report of the same list makes no doubles", async () => {
    const w = world();
    const jamie = w.renter();
    expect(await afterTextsSent(w.deps, [jamie.hello.id], NOON)).toBe(0);
    expect(w.cards).toHaveLength(0);
    expect(await afterTextsSent(w.deps, [jamie.list.id], NOON)).toBe(2);
    expect(w.cards.map((card) => [card.community, card.status, card.toEmail])).toEqual([["The Oaks", "draft", "leasing@theoaks.example"], ["Escort Ridge", "no_address", null]]);
    expect(w.notes(jamie.id).map((note) => note.body)).toEqual(["Guest cards for Jamie Rivera are written and wait for your tap: The Oaks. No leasing email on file, so no card can go to: Escort Ridge."]);
    expect(await afterTextsSent(w.deps, [jamie.list.id], at(MINUTE))).toBe(0);
    expect(w.cards).toHaveLength(2);
    expect(w.notes(jamie.id)).toHaveLength(1);
  });

  it("a text that has not gone, a practice renter, a renter who said stop, an outside agent's lead and another locator's lead get no card", async () => {
    const waiting = world();
    const notSent = waiting.renter({}, false);
    expect(await afterTextsSent(waiting.deps, [notSent.list.id], NOON)).toBe(0);

    const practice = world();
    const made = practice.renter({ sandbox: true, phoneE164: "+12105550100" });
    expect(await makeCardsFor(practice.deps, practice.row(made.id), NOON)).toBe(0);

    const stop = world();
    const said = stop.renter({ stage: "stopped", optedOutAt: NOON });
    expect(await makeCardsFor(stop.deps, stop.row(said.id), NOON)).toBe(0);

    for (const lead of [{ ...FORM_LEAD, subscriberId: 9 }, { ...FORM_LEAD, robots: false }, { ...FORM_LEAD, consentText: "" }, null]) {
      const w = world({ lead });
      const one = w.renter();
      expect(await makeCardsFor(w.deps, w.row(one.id), NOON)).toBe(0);
      expect(w.cards).toHaveLength(0);
    }
    expect([...waiting.cards, ...practice.cards, ...stop.cards]).toHaveLength(0);
  });

  it("outside live nothing is written", async () => {
    for (const robot of ["off", "practice"] as const) {
      const w = world({ robot });
      const one = w.renter();
      expect(await makeCardsFor(w.deps, w.row(one.id), NOON)).toBe(0);
      expect(w.cards).toHaveLength(0);
    }
  });

  it("with Peter's own row or their form entry missing, no card is written and he is told to send them by hand", async () => {
    const w = world();
    w.state.agent = null;
    const one = w.renter();
    expect(await makeCardsFor(w.deps, w.row(one.id), NOON)).toBe(0);
    expect(w.cards).toHaveLength(0);
    expect(w.notes(one.id)[0].body).toContain("could not be written");
  });
});

describe("Peter's taps, and what the Mac is handed", () => {
  const ready = async (mode: CardMode = "approve") => {
    const w = world({ cards: mode });
    const jamie = w.renter();
    await afterTextsSent(w.deps, [jamie.list.id], NOON);
    return { w, jamie, oaks: w.cards[0], ridge: w.cards[1] };
  };

  it("a draft is not handed out; his tap approves it; the Mac gets it once, from his own address, to the one leasing address", async () => {
    const { w, oaks, ridge } = await ready();
    expect(await handOutCards(w.deps, at(MINUTE))).toEqual([]);
    expect(await approveCard(w.deps, ridge.id, at(MINUTE))).toEqual({ ok: false, problem: "No leasing email is on file for this community." });
    expect(await approveCard(w.deps, oaks.id, at(MINUTE))).toEqual({ ok: true });
    expect(await approveCard(w.deps, oaks.id, at(MINUTE))).toEqual({ ok: false, problem: "That one is already approved." });
    const handed = await handOutCards(w.deps, at(2 * MINUTE));
    expect(handed).toEqual([{ id: oaks.id, to: "leasing@theoaks.example", from: "peter@lifestyledesignrealty.com", subject: oaks.subject, body: oaks.body }]);
    // While the Mac holds it, it is not handed out again and cannot be thrown away.
    expect(await handOutCards(w.deps, at(3 * MINUTE))).toEqual([]);
    expect(await dropCard(w.deps, oaks.id, at(3 * MINUTE))).toEqual({ ok: false, problem: "Your Mac has that one right now." });
    expect(await takeCardsReport(w.deps, { sent: [oaks.id], failed: [] }, at(4 * MINUTE))).toEqual({ sent: 1, failed: 0, ignored: 0 });
    expect(oaks.status).toBe("sent");
    expect(oaks.sentAt).toEqual(at(4 * MINUTE));
    // Said again, it is ignored: a card is sent once.
    expect(await takeCardsReport(w.deps, { sent: [oaks.id], failed: [] }, at(5 * MINUTE))).toEqual({ sent: 0, failed: 0, ignored: 1 });
    expect(await handOutCards(w.deps, at(20 * MINUTE))).toEqual([]);
  });

  it("'sent' is taken only for a card this site handed out", async () => {
    const { w, oaks } = await ready();
    expect(await takeCardsReport(w.deps, { sent: [oaks.id, 999], failed: [] }, at(MINUTE))).toEqual({ sent: 0, failed: 0, ignored: 2 });
    await approveCard(w.deps, oaks.id, at(MINUTE));
    expect(await takeCardsReport(w.deps, { sent: [oaks.id], failed: [] }, at(2 * MINUTE))).toEqual({ sent: 0, failed: 0, ignored: 1 });
    expect(oaks.status).toBe("approved");
  });

  it("'Throw away' and 'Take it back'", async () => {
    const { w, oaks, ridge } = await ready();
    await approveCard(w.deps, oaks.id, at(MINUTE));
    expect(await takeBackCard(w.deps, oaks.id, at(2 * MINUTE))).toEqual({ ok: true });
    expect(oaks.status).toBe("draft");
    expect(await takeBackCard(w.deps, oaks.id, at(2 * MINUTE))).toEqual({ ok: false, problem: "That card is not on its way." });
    expect(await dropCard(w.deps, oaks.id, at(3 * MINUTE))).toEqual({ ok: true });
    expect(await dropCard(w.deps, ridge.id, at(3 * MINUTE))).toEqual({ ok: true });
    expect(await approveCard(w.deps, oaks.id, at(4 * MINUTE))).toEqual({ ok: false, problem: "That card is already dealt with." });
    expect(await handOutCards(w.deps, at(5 * MINUTE))).toEqual([]);
  });

  it("on their own: a card with an address is approved the moment the list went, and still passes every rule at the hand-over", async () => {
    const { w, oaks, ridge } = await ready("auto");
    expect([oaks.status, ridge.status]).toEqual(["approved", "no_address"]);
    expect((await handOutCards(w.deps, at(MINUTE))).map((card) => card.to)).toEqual(["leasing@theoaks.example"]);
  });

  it("a card the Mac could not send goes back to waiting for a tap, with a note", async () => {
    const { w, jamie, oaks } = await ready();
    await approveCard(w.deps, oaks.id, at(MINUTE));
    await handOutCards(w.deps, at(2 * MINUTE));
    expect(await takeCardsReport(w.deps, { sent: [], failed: [oaks.id] }, at(3 * MINUTE))).toEqual({ sent: 0, failed: 1, ignored: 0 });
    expect([oaks.status, oaks.approvedAt, oaks.handedAt]).toEqual(["draft", null, null]);
    expect(w.notes(jamie.id).at(-1)!.body).toContain("could not send the guest card to The Oaks");
  });
});

describe("every rule is checked again when a card is handed to the Mac", () => {
  const approved = async (lead?: (DeskLead & { robots?: boolean }) | null) => {
    const w = world();
    const jamie = w.renter();
    await afterTextsSent(w.deps, [jamie.list.id], NOON);
    await approveCard(w.deps, w.cards[0].id, NOON);
    if (lead !== undefined) w.state.lead = lead;
    return { w, jamie, oaks: w.cards[0] };
  };

  it("they said stop after the tap: the card is thrown away, never handed out, and cannot be approved again", async () => {
    const { w, jamie, oaks } = await approved();
    await w.desk.updateThread(jamie.id, { stage: "stopped", optedOutAt: at(MINUTE) });
    expect(await handOutCards(w.deps, at(2 * MINUTE))).toEqual([]);
    expect(oaks.status).toBe("dropped");
    expect(await approveCard(w.deps, oaks.id, at(3 * MINUTE))).toEqual({ ok: false, problem: "That card is already dealt with." });
  });

  it("their standing is read fresh: an outside agent's lead, another locator's, no agreement on file, or a form entry that is gone is thrown away", async () => {
    for (const lead of [{ ...FORM_LEAD, subscriberId: 4 }, { ...FORM_LEAD, robots: false }, { ...FORM_LEAD, consentText: "" }, null]) {
      const { w, oaks } = await approved(lead);
      expect(await handOutCards(w.deps, at(MINUTE))).toEqual([]);
      expect(oaks.status).toBe("dropped");
    }
  });

  it("paused, at night, or with the cards switch or the robot off: it stays put and nothing is handed out", async () => {
    const paused = await approved();
    await paused.w.desk.updateThread(paused.jamie.id, { paused: true });
    expect(await handOutCards(paused.w.deps, at(MINUTE))).toEqual([]);
    expect(paused.oaks.status).toBe("approved");

    const night = await approved();
    expect(await handOutCards(night.w.deps, at(9 * HOUR))).toEqual([]); // 9 PM Central
    expect(night.oaks.status).toBe("approved");

    const off = await approved();
    off.w.state.cards = "off";
    expect(await handOutCards(off.w.deps, at(MINUTE))).toEqual([]);
    off.w.state.cards = "approve";
    off.w.state.robot = "practice";
    expect(await handOutCards(off.w.deps, at(MINUTE))).toEqual([]);
    expect(await takeCardsReport(off.w.deps, { sent: [off.oaks.id], failed: [] }, at(MINUTE))).toEqual({ sent: 0, failed: 0, ignored: 1 });
    expect(off.oaks.status).toBe("approved");
  });

  it("an approval over 12 hours old goes back to waiting for a tap", async () => {
    const { w, oaks } = await approved();
    expect(await handOutCards(w.deps, at(MAC_APPROVAL_GOOD_FOR_MS + MINUTE))).toEqual([]);
    expect([oaks.status, oaks.approvedAt]).toEqual(["draft", null]);
  });

  it("five a call at most, and no more than the day's count", async () => {
    const many = Array.from({ length: 8 }, (_, index): CardCommunity => ({ id: 100 + index, handle: String(index).repeat(16), name: `Place ${index}`, live: true, leasingContactName: null, leasingContactEmail: `office${index}@place.example` }));
    const w = world({ cards: "auto", communities: many });
    const jamie = w.renter({ listPicks: JSON.stringify(many.map((item) => item.handle)) });
    await afterTextsSent(w.deps, [jamie.list.id], NOON);
    expect(await handOutCards(w.deps, at(MINUTE))).toHaveLength(CARD_HAND_OUT_LIMIT);
    const base = { robot: "live" as const, mode: "auto" as const, thread: w.row(jamie.id), lead: FORM_LEAD, card: { ...w.cards[7] }, now: at(MINUTE) };
    expect(cardHoldReason({ ...base, sentToday: CARDS_PER_DAY - 1 })).toBeNull();
    expect(cardHoldReason({ ...base, sentToday: CARDS_PER_DAY })).toBe("Enough cards for one day.");
    expect(cardHoldReason({ ...base, card: { ...w.cards[7], toEmail: "a@b.com, c@d.com" }, sentToday: 0 })).toBe("No plain address.");
  });
});

describe("the guest card and the tour", () => {
  it("a card that went for the community they want to see counts as 'guest card sent', whichever came first", async () => {
    // The heart first, then the card goes.
    const first = world();
    const one = first.renter({ stage: "tour_wanted", tourCommunityId: OAKS.id, tourCommunity: "The Oaks" });
    first.line(one.id, { direction: "note", kind: "guest_card", body: "Send the guest card to The Oaks.", status: "open" });
    await afterTextsSent(first.deps, [one.list.id], NOON);
    await approveCard(first.deps, first.cards[0].id, NOON);
    await handOutCards(first.deps, at(MINUTE));
    expect(first.row(one.id).tourGuestCardSent).toBe(false);
    await takeCardsReport(first.deps, { sent: [first.cards[0].id], failed: [] }, at(2 * MINUTE));
    expect(first.row(one.id).tourGuestCardSent).toBe(true);
    expect(first.notes(one.id).find((note) => note.kind === "guest_card")!.status).toBe("done");

    // The card first, then the heart: the next time the Mac asks, the conversation is told the card is out.
    const later = world();
    const two = later.renter();
    await afterTextsSent(later.deps, [two.list.id], NOON);
    await approveCard(later.deps, later.cards[0].id, NOON);
    await handOutCards(later.deps, at(MINUTE));
    await takeCardsReport(later.deps, { sent: [later.cards[0].id], failed: [] }, at(2 * MINUTE));
    await later.desk.updateThread(two.id, { tourCommunityId: OAKS.id, tourCommunity: "The Oaks", tourGuestCardSent: false });
    await handOutCards(later.deps, at(3 * MINUTE));
    expect(later.row(two.id).tourGuestCardSent).toBe(true);
    // A community whose card has NOT gone is never marked.
    await later.desk.updateThread(two.id, { tourCommunityId: RIDGE.id, tourCommunity: "Escort Ridge", tourGuestCardSent: false });
    await handOutCards(later.deps, at(4 * MINUTE));
    expect(later.row(two.id).tourGuestCardSent).toBe(false);
  });
});

describe("the Mac's door", () => {
  const KEY = `ldr_mac_${"d".repeat(64)}`;
  const door = (w: ReturnType<typeof world>, withCards = true) => ({ keyHash: hashMacKey(KEY), mac: w.mac, desk: w.desk, seen: async () => undefined, ...(withCards ? { cards: w.store } : {}) });
  const ask = async (w: ReturnType<typeof world>, body: unknown, when: Date, withCards = true) => (await handleMacCall(door(w, withCards), KEY, JSON.stringify(body), when)).json;

  it("only a helper that says it handles cards is handed one; the helper already on his Mac gets exactly what it got before", async () => {
    const w = world({ cards: "auto" });
    const jamie = w.renter();
    await afterTextsSent(w.deps, [jamie.list.id], NOON);
    const old = await ask(w, { do: "next", live: true }, at(MINUTE));
    expect(Object.keys(old).sort()).toEqual(["listen", "mode", "ok", "practice", "texts"]);
    expect(w.cards[0].handedAt).toBeNull();
    // The practice helper (no live flag) is handed nothing even if it asks for cards.
    expect((await ask(w, { do: "next", cards: true }, at(MINUTE))).cards).toBeUndefined();
    const fresh = await ask(w, { do: "next", live: true, cards: true }, at(MINUTE));
    expect((fresh.cards as { to: string }[]).map((card) => card.to)).toEqual(["leasing@theoaks.example"]);
    expect((await ask(w, { do: "report", sent: [], failed: [], held: [], notLeft: [], unsure: [], received: [], cardsSent: [w.cards[0].id] }, at(2 * MINUTE))).cards).toEqual({ sent: 1, failed: 0, ignored: 0 });
    expect(w.cards[0].status).toBe("sent");
  });

  it("the Mac's own report that the list text went is what writes the cards", async () => {
    const w = world();
    const jamie = w.renter({}, false);
    const answer = await ask(w, { do: "report", sent: [jamie.list.id], failed: [], held: [], notLeft: [], unsure: [], received: [] }, at(MINUTE));
    expect(answer.sent).toBe(1);
    expect(w.cards.map((card) => [card.community, card.status])).toEqual([["The Oaks", "draft"], ["Escort Ridge", "no_address"]]);
  });

  it("a door that was given no card store, and a badly shaped card report, change nothing", async () => {
    const w = world({ cards: "auto" });
    const jamie = w.renter({}, false);
    const plain = await ask(w, { do: "report", sent: [jamie.list.id], failed: [], held: [], notLeft: [], unsure: [], received: [], cardsSent: [1] }, at(MINUTE), false);
    expect(plain.cards).toBeUndefined();
    expect(w.cards).toHaveLength(0);
    for (const bad of [{ cardsSent: "1" }, { cardsSent: [0] }, { cardsSent: [1.5] }, { cardsSent: [1], cardsFailed: [1] }, { cardsFailed: Array.from({ length: 51 }, (_, index) => index + 1) }]) {
      expect((await handleMacCall(door(w), KEY, JSON.stringify({ do: "report", sent: [], failed: [], held: [], notLeft: [], unsure: [], received: [], ...bad }), at(MINUTE))).status).toBe(400);
    }
    expect(readMacCardsCall(JSON.stringify({ do: "next", live: true, cards: true, cardsSent: [3] }))).toEqual({ wants: true, sent: [], failed: [] });
    expect(readMacCardsCall(JSON.stringify({ do: "next", live: true, cards: "true" }))).toEqual({ wants: false, sent: [], failed: [] });
    expect(readMacCardsCall("nope")).toEqual({ error: "invalid_json" });
  });
});

describe("the site's side of guest cards never sends by itself", () => {
  const code = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("holds no network call, mail service or program run; a card leaves only through the Mac asking", () => {
    for (const file of ["../shared/apartmentsRobotCards.ts", "./apartmentsRobotCards.ts", "./apartmentsRobotCardsLive.ts"]) {
      expect(code(file), file).not.toMatch(/fetch\(|nodemailer|sendgrid|mailgun|smtp|sendMail|sendEmail|osascript|child_process|XMLHttpRequest|axios|https?:\/\//i);
    }
  });

  it("'sent' is written in exactly one place: the Mac's own report of a card this site handed out", () => {
    const server = code("./apartmentsRobotCards.ts");
    expect(server.match(/status:\s*"sent"/g)).toHaveLength(1);
    expect(server).toMatch(/const found = await handed\(id\);\s*if \(!found\) \{ result\.ignored \+= 1; continue; \}\s*await deps\.cards\.set\(id, \{ status: "sent"/);
    for (const file of ["../shared/apartmentsRobotCards.ts", "./apartmentsRobotCardsLive.ts", "./apartmentsRobotRouter.ts"]) expect(code(file), file).not.toMatch(/status:\s*"sent"/);
  });

  it("no pay field is ever read for a card", () => {
    for (const file of ["../shared/apartmentsRobotCards.ts", "./apartmentsRobotCards.ts", "./apartmentsRobotCardsLive.ts"]) expect(code(file), file).not.toMatch(/commission|bonus|escortPercent|sendPercent|\bflat\b/i);
  });
});
