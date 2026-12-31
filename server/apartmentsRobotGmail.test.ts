import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import type { ApartmentRobotCard, ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "../shared/apartments";
import { CARD_LABELS, type CardClient, type CardCommunity, type CardMode } from "../shared/apartmentsRobotCards";
import type { DeskLead, RobotMode } from "../shared/apartmentsRobotDesk";
import { GMAIL_FAIL_WORDS, gmailCardsNotice, gmailHold, gmailSenderLine, macIsReading, readGmailCall, readPairingLine } from "../shared/apartmentsRobotGmail";
import { MAC_CARD_WORDS, afterTextsSent, approveCard, type CardStore } from "./apartmentsRobotCards";
import type { RobotStore } from "./apartmentsRobotDesk";
import { GMAIL_DOOR_PATH, gmailBearer, handleGmailCall, hashGmailKey, type GmailDoorDeps } from "./apartmentsRobotGmail";
import { handleMacCall, hashMacKey, macBearer, type MacStore } from "./apartmentsRobotMac";

/*
 * Guest cards from Peter's own Gmail (queue item 22). Made-up renters, communities and addresses only, kept in
 * memory. NO EMAIL IS SENT HERE and nothing reaches Google: the script that will live in his Google account is
 * run on this computer with stand-ins for Google's services (a list instead of Gmail), against the site's real
 * door code.
 */
const NOON = new Date("2026-12-29T18:00:00Z"); // noon Central, a Tuesday
const MINUTE = 60 * 1000;
const at = (ms: number, from: Date = NOON) => new Date(from.getTime() + ms);
const REAL = "+12107771234";
const TOKEN = "t".repeat(48);
const LINK = `https://lifestyledesignrealty.com/apartments?list=${TOKEN}`;
const FORM_LEAD: DeskLead = { consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null };
const OWNER = "peter@lifestyledesignrealty.com";
const PETER = { name: "Peter Allen", email: OWNER, phone: "(210) 555-0142" };
const JAMIE: CardClient = { name: "Jamie Rivera", phoneE164: REAL, email: "jamie@example.com", moveInDate: "2027-02-01", budget: 1500, beds: "2" };
const OAKS: CardCommunity = { id: 11, handle: "a".repeat(16), name: "The Oaks", live: true, leasingContactName: "Dana Lee", leasingContactEmail: "Leasing@TheOaks.example" };
const PINES: CardCommunity = { id: 13, handle: "c".repeat(16), name: "The Pines", live: true, leasingContactName: null, leasingContactEmail: "office@thepines.example" };
const KEY = `ldr_gmail_${"e".repeat(64)}`;

function world(options: { robot?: RobotMode; cards?: CardMode } = {}) {
  const threads = new Map<number, ApartmentRobotThread>();
  const messages: ApartmentRobotMessage[] = [];
  const cards: ApartmentRobotCard[] = [];
  let nextMessage = 1;
  let nextCard = 1;
  const state = { robot: options.robot ?? ("live" as RobotMode), cards: options.cards ?? ("auto" as CardMode), lead: FORM_LEAD as (DeskLead & { robots?: boolean }) | null, macSeenAt: NOON as Date | null, macConnected: true, keyHash: hashGmailKey(KEY) as string | null, seen: [] as string[] };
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
    closeNotes: async () => undefined,
    live: { send: async () => "auto" as const, setLine: async (id: number, change: Partial<ApartmentRobotMessage>) => { Object.assign(messages.find((item) => item.id === id)!, change); } },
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
    agent: async () => PETER,
    client: async () => JAMIE,
    communities: async (handles) => handles.map((handle) => [OAKS, PINES].find((item) => item.handle === handle)).filter((item): item is CardCommunity => Boolean(item)),
    cards: async (threadId) => cards.filter((card) => card.threadId === threadId),
    card: async (id) => cards.find((card) => card.id === id) ?? null,
    approved: async (limit) => cards.filter((card) => card.status === "approved").slice(0, limit),
    insert: async (threadId, rows, now) => { for (const row of rows) cards.push({ id: nextCard++, threadId, createdAt: now, handedAt: null, sentAt: null, ...row }); },
    set: async (id, change) => { Object.assign(cards.find((card) => card.id === id)!, change); },
    sentToday: async () => cards.filter((card) => card.status === "sent").length,
    toursWithCardOut: async () => [],
  };
  const deps = { desk, mac, cards: store };
  const door = (): GmailDoorDeps => ({ ...deps, keyHash: state.keyHash, macStatus: async () => ({ connected: state.macConnected, seenAt: state.macSeenAt }), seen: async (_now, as) => { state.seen.push(as); } });
  /** A real renter whose list text went, which is what writes the cards. */
  const renter = async (picks: CardCommunity[] = [OAKS]) => {
    const id = threads.size + 1;
    threads.set(id, {
      id, inquiryId: 5, locatorTeamId: null, name: "Jamie Rivera", phoneE164: REAL, sandbox: false, stage: "list_sent", paused: false, optedOutAt: null, lastInAt: null, lastOutAt: null, nudges: 0,
      listPicks: JSON.stringify(picks.map((item) => item.handle)), listToken: TOKEN, tourCommunityId: null, tourCommunity: null, tourEscortOnly: false, tourGuestCardSent: false, tourWhen: null, tourAt: null, waitingOn: null, nextCheckAt: NOON, createdAt: NOON, updatedAt: NOON,
    });
    const list = line(id, { body: `Jamie, here are a few I'd look at:\n${LINK}`, status: "sent", settledAt: NOON, notBefore: NOON });
    await afterTextsSent(deps, [list.id], NOON);
    return { id, list };
  };
  const ask = async (body: unknown, when: Date, token: string | null = KEY) => handleGmailCall(door(), token, JSON.stringify(body), when);
  const notes = (id: number) => messages.filter((item) => item.threadId === id && item.direction === "note");
  return { deps, door, state, threads, messages, cards, renter, ask, notes, store, mac, desk };
}

describe("the pairing line: nobody sees or types the key", () => {
  it("takes the line the script prints and nothing else; the key itself is refused in plain words", () => {
    const print = hashGmailKey(KEY);
    expect(readPairingLine(`  ldr-gmail-pair-${print}\n`)).toEqual({ ok: true, keyHash: print });
    expect(readPairingLine(KEY)).toEqual({ ok: false, problem: expect.stringContaining("looks like the key itself") });
    expect(readPairingLine(`ldr-gmail-pair-${KEY}`).ok).toBe(false);
    for (const bad of ["", null, undefined, print, `ldr-gmail-pair-${print.slice(1)}`, `ldr-gmail-pair-${print.toUpperCase()}`, `ldr-gmail-pair-${print} extra`]) expect(readPairingLine(bad).ok, String(bad)).toBe(false);
  });

  it("the Gmail key opens only the guest-card door, and the Mac's key does not open it", async () => {
    const w = world();
    expect(gmailBearer(`Bearer ${KEY}`)).toBe(KEY);
    expect(macBearer(`Bearer ${KEY}`)).toBeNull();
    const macKey = `ldr_mac_${"d".repeat(64)}`;
    expect(gmailBearer(`Bearer ${macKey}`)).toBeNull();
    expect((await w.ask({ do: "next", as: OWNER }, NOON, macKey)).status).toBe(401);
    expect((await w.ask({ do: "next", as: OWNER }, NOON, null)).status).toBe(401);
    expect((await w.ask({ do: "next", as: OWNER }, NOON, `ldr_gmail_${"f".repeat(64)}`)).json).toEqual({ ok: false, error: "unauthorized" });
    w.state.keyHash = null;
    expect((await w.ask({ do: "next", as: OWNER }, NOON)).status).toBe(401);
    expect((await handleGmailCall(null, KEY, "{}", NOON)).status).toBe(503);
    // The Mac's door does not know the Gmail key either.
    expect((await handleMacCall({ keyHash: hashMacKey(macKey), mac: w.mac, desk: w.desk, seen: async () => undefined, cards: w.store }, KEY, JSON.stringify({ do: "next", live: true, cards: true }), NOON)).status).toBe(401);
  });
});

describe("what the Gmail script may say", () => {
  it("every call names the one account it runs as; a report names card ids and a short reason, nothing else", () => {
    expect(readGmailCall(JSON.stringify({ do: "next", as: "Peter@LifestyleDesignRealty.com" }))).toEqual({ do: "next", as: OWNER });
    expect(readGmailCall(JSON.stringify({ do: "hello", as: OWNER }))).toEqual({ do: "hello", as: OWNER });
    expect(readGmailCall(JSON.stringify({ do: "report", as: OWNER, sent: [3, 3, 4], failed: [{ id: 5, why: "quota" }, { id: 6, why: "something new" }] }))).toEqual({ do: "report", as: OWNER, sent: [3, 4], failed: [{ id: 5, why: "quota" }, { id: 6, why: "error" }] });
    expect(readGmailCall(JSON.stringify({ do: "report", as: OWNER }))).toEqual({ do: "report", as: OWNER, sent: [], failed: [] });
    for (const bad of [{ do: "next" }, { do: "next", as: "a@b.example, c@d.example" }, { do: "next", as: "Peter <p@x.example>" }, { do: "send", as: OWNER }, { do: "report", as: OWNER, sent: [0] }, { do: "report", as: OWNER, sent: ["1"] }, { do: "report", as: OWNER, sent: [1], failed: [{ id: 1, why: "error" }] }, { do: "report", as: OWNER, failed: [2] }, { do: "report", as: OWNER, failed: [{ id: 2 }, { id: 2 }] }, { do: "report", as: OWNER, sent: Array.from({ length: 51 }, (_, index) => index + 1) }]) {
      expect(readGmailCall(JSON.stringify(bad)), JSON.stringify(bad)).toHaveProperty("error");
    }
    expect(readGmailCall("nope")).toEqual({ error: "invalid_json" });
    expect(readGmailCall("[]")).toEqual({ error: "invalid_body" });
  });
});

describe("when a card is handed to his Gmail", () => {
  it("an approved card goes to the script once, from his own address to the one leasing address, and 'sent' closes it", async () => {
    const w = world();
    const jamie = await w.renter();
    const [oaks] = w.cards;
    expect(oaks.status).toBe("approved");
    const first = (await w.ask({ do: "next", as: OWNER }, at(MINUTE))).json;
    expect(first).toEqual({ ok: true, hold: null, cards: [{ id: oaks.id, to: "leasing@theoaks.example", from: OWNER, subject: oaks.subject, body: oaks.body }] });
    expect((await w.ask({ do: "next", as: OWNER }, at(2 * MINUTE))).json.cards).toEqual([]);
    expect((await w.ask({ do: "report", as: OWNER, sent: [oaks.id] }, at(3 * MINUTE))).json).toEqual({ ok: true, sent: 1, failed: 0, ignored: 0 });
    expect([oaks.status, oaks.why, oaks.sentAt]).toEqual(["sent", "It went from your Gmail.", at(3 * MINUTE)]);
    // Said again, or said for a card that was never handed out: ignored.
    expect((await w.ask({ do: "report", as: OWNER, sent: [oaks.id, 999] }, at(4 * MINUTE))).json).toEqual({ ok: true, sent: 0, failed: 0, ignored: 2 });
    expect(w.notes(jamie.id).some((note) => /Mail app|Mac's Mail/.test(note.body))).toBe(false);
    expect(w.state.seen).toContain(OWNER);
  });

  it("with each-card-waits picked, nothing is handed out before his tap", async () => {
    const w = world({ cards: "approve" });
    await w.renter();
    expect(w.cards[0].status).toBe("draft");
    expect((await w.ask({ do: "next", as: OWNER }, at(MINUTE))).json).toEqual({ ok: true, hold: null, cards: [] });
    expect(await approveCard(w.deps, w.cards[0].id, at(2 * MINUTE))).toEqual({ ok: true });
    expect(((await w.ask({ do: "next", as: OWNER }, at(3 * MINUTE))).json.cards as unknown[]).length).toBe(1);
  });

  it("a script running under any other Google account is handed nothing", async () => {
    const w = world();
    await w.renter();
    expect((await w.ask({ do: "next", as: "someone@gmail.com" }, at(MINUTE))).json).toEqual({ ok: true, hold: "wrong_account", cards: [] });
    expect(w.cards[0].handedAt).toBeNull();
    expect((await w.ask({ do: "hello", as: "someone@gmail.com" }, at(MINUTE))).json).toMatchObject({ ok: true, account: "other", hold: "wrong_account" });
  });

  it("while his Mac is not reading texts, every card waits: a STOP arrives as a text", async () => {
    const w = world();
    await w.renter();
    for (const quiet of [{ macSeenAt: at(-31 * MINUTE) }, { macSeenAt: null }, { macConnected: false }]) {
      Object.assign(w.state, { macSeenAt: NOON, macConnected: true }, quiet);
      expect((await w.ask({ do: "next", as: OWNER }, at(MINUTE))).json, JSON.stringify(quiet)).toEqual({ ok: true, hold: "mac_quiet", cards: [] });
    }
    expect(w.cards[0].handedAt).toBeNull();
    Object.assign(w.state, { macSeenAt: at(-28 * MINUTE), macConnected: true });
    expect(((await w.ask({ do: "next", as: OWNER }, at(MINUTE))).json.cards as unknown[]).length).toBe(1);
    expect(macIsReading({ connected: true, seenAt: NOON.toISOString() }, at(10 * MINUTE))).toBe(true);
    expect(gmailHold({ as: OWNER, owner: null, mac: { connected: true, seenAt: NOON }, now: NOON })).toBe("wrong_account");
  });

  it("robot not live, or the cards switch off: nothing is handed out and a report changes nothing", async () => {
    const w = world();
    await w.renter();
    for (const off of [{ robot: "practice" as RobotMode }, { robot: "off" as RobotMode }, { cards: "off" as CardMode }]) {
      Object.assign(w.state, { robot: "live", cards: "auto" }, off);
      expect((await w.ask({ do: "next", as: OWNER }, at(MINUTE))).json).toEqual({ ok: true, hold: "off", cards: [] });
      expect((await w.ask({ do: "report", as: OWNER, sent: [w.cards[0].id] }, at(MINUTE))).json).toEqual({ ok: true, sent: 0, failed: 0, ignored: 1 });
    }
    expect(w.cards[0].status).toBe("approved");
  });

  it("'hello' is for set-up: it says where things stand and hands out nothing", async () => {
    const w = world();
    await w.renter();
    expect((await w.ask({ do: "hello", as: OWNER }, at(MINUTE))).json).toEqual({ ok: true, on: true, account: "match", macReading: true, hold: null });
    expect(w.cards[0].handedAt).toBeNull();
  });

  it("every rule of a card is still checked at the hand-over: a renter who said stop gets none, and night waits", async () => {
    const w = world();
    const jamie = await w.renter();
    const night = new Date("2026-12-30T04:30:00Z"); // 10:30 PM Central
    w.state.macSeenAt = night;
    expect((await w.ask({ do: "next", as: OWNER }, night)).json).toEqual({ ok: true, hold: null, cards: [] });
    w.state.macSeenAt = at(MINUTE);
    w.threads.set(jamie.id, { ...w.threads.get(jamie.id)!, stage: "stopped", optedOutAt: at(MINUTE) });
    expect((await w.ask({ do: "next", as: OWNER }, at(2 * MINUTE))).json.cards).toEqual([]);
    expect(w.cards[0].status).toBe("dropped");
  });

  it("a card his Gmail did not take goes back to waiting for a tap, and his note says why in plain words", async () => {
    const w = world();
    const jamie = await w.renter([OAKS, PINES]);
    const [oaks, pines] = w.cards;
    await w.ask({ do: "next", as: OWNER }, at(MINUTE));
    expect((await w.ask({ do: "report", as: OWNER, failed: [{ id: oaks.id, why: "quota" }, { id: pines.id, why: "unfinished" }] }, at(2 * MINUTE))).json).toEqual({ ok: true, sent: 0, failed: 2, ignored: 0 });
    expect([oaks.status, oaks.approvedAt, oaks.handedAt, pines.status]).toEqual(["draft", null, null, "draft"]);
    const told = w.notes(jamie.id).map((note) => note.body).join(" | ");
    expect(told).toContain(`The guest card to The Oaks did not go from your Gmail. It is back to waiting for your tap. ${GMAIL_FAIL_WORDS.quota}`);
    expect(told).toContain("Sent folder");
    expect(told).not.toMatch(/Mail app|Mac's Mail/);
    // In "on their own" a failed card is not tried again by itself: it needs his tap.
    expect((await w.ask({ do: "next", as: OWNER }, at(20 * MINUTE))).json.cards).toEqual([]);
  });
});

describe("with a Gmail sender connected, the Mac has no part in sending cards", () => {
  const MAC_KEY = `ldr_mac_${"d".repeat(64)}`;
  const macDoor = (w: ReturnType<typeof world>, elsewhere: boolean) => ({ keyHash: hashMacKey(MAC_KEY), mac: w.mac, desk: w.desk, seen: async () => undefined, cards: w.store, cardsElsewhere: elsewhere });

  it("the Mac is handed no card and its card reports are not read; without a Gmail sender it behaves as before", async () => {
    const w = world();
    await w.renter();
    const asked = (await handleMacCall(macDoor(w, true), MAC_KEY, JSON.stringify({ do: "next", live: true, cards: true }), at(MINUTE))).json;
    expect(asked.cards).toBeUndefined();
    expect(w.cards[0].handedAt).toBeNull();
    w.cards[0].handedAt = at(MINUTE);
    const told = (await handleMacCall(macDoor(w, true), MAC_KEY, JSON.stringify({ do: "report", sent: [], failed: [], held: [], notLeft: [], unsure: [], received: [], cardsSent: [w.cards[0].id] }), at(2 * MINUTE))).json;
    expect(told.cards).toBeUndefined();
    expect(w.cards[0].status).toBe("approved");
    w.cards[0].handedAt = null;
    expect(((await handleMacCall(macDoor(w, false), MAC_KEY, JSON.stringify({ do: "next", live: true, cards: true }), at(3 * MINUTE))).json.cards as unknown[]).length).toBe(1);
  });

  it("the Mac's report that a list text went still writes the cards, whoever sends them", async () => {
    const w = world();
    const jamie = await w.renter();
    w.cards.length = 0;
    const list = w.messages.find((item) => item.id === jamie.list.id)!;
    Object.assign(list, { status: "approved", handedAt: NOON });
    const answer = (await handleMacCall(macDoor(w, true), MAC_KEY, JSON.stringify({ do: "report", sent: [list.id], failed: [], held: [], notLeft: [], unsure: [], received: [] }), at(MINUTE))).json;
    expect(answer.sent).toBe(1);
    expect(w.cards.map((card) => [card.community, card.status])).toEqual([["The Oaks", "approved"]]);
  });
});

/* ── the real script, with stand-ins for Google ────────────────────── */

const SCRIPT = readFileSync(new URL("../scripts/apartments-guest-cards-gmail.gs", import.meta.url), "utf8");
const DOOR_URL = `https://lifestyledesignrealty.com${GMAIL_DOOR_PATH}`;

type Sent = { to: string; subject: string; body: string };
/** Google's services as plain objects on this computer. "Gmail" is a list; nothing leaves the test. */
function google(account = OWNER) {
  const state = { props: new Map<string, string>(), mail: [] as Sent[], quota: 100, logs: [] as string[], timers: [] as string[], account, mailThrows: false, urls: [] as string[] };
  let fetch: (url: string, options: { headers: { Authorization: string }; payload: string; method: string; followRedirects: boolean }) => { getResponseCode: () => number; getContentText: () => string } = () => { throw new Error("no door"); };
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: (key: string) => state.props.get(key) ?? null, setProperty: (key: string, value: string) => { state.props.set(key, String(value)); }, deleteProperty: (key: string) => { state.props.delete(key); } }) },
    Utilities: { DigestAlgorithm: { SHA_256: "sha256" }, Charset: { UTF_8: "utf8" }, getUuid: () => randomUUID(), computeDigest: (_alg: string, text: string) => Array.from(createHash("sha256").update(text, "utf8").digest()).map((byte) => (byte > 127 ? byte - 256 : byte)) },
    Session: { getEffectiveUser: () => ({ getEmail: () => state.account }) },
    MailApp: { getRemainingDailyQuota: () => state.quota, sendEmail: (to: string, subject: string, body: string) => { if (state.mailThrows) throw new Error("refused"); state.mail.push({ to, subject, body }); } },
    UrlFetchApp: { fetch: (url: string, options: never) => { state.urls.push(url); return fetch(url, options); } },
    ScriptApp: {
      getProjectTriggers: () => state.timers.map((name) => ({ getHandlerFunction: () => name })),
      deleteTrigger: (trigger: { getHandlerFunction: () => string }) => { state.timers.splice(state.timers.indexOf(trigger.getHandlerFunction()), 1); },
      newTrigger: (name: string) => ({ timeBased: () => ({ everyMinutes: (minutes: number) => ({ create: () => { state.timers.push(`${name}@${minutes}`.replace(/@5$/, "")); } }) }) }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    Logger: { log: (text: unknown) => { state.logs.push(String(text)); } },
  });
  vm.runInContext(SCRIPT, context);
  const run = (fn: string) => vm.runInContext(`${fn}()`, context) as string;
  /**
   * Google's fetch does not wait, the site's door does. So a round is run until it reaches a call the test has
   * no answer for; everything is put back, the real door answers that one call, and the round is run again.
   * Each call reaches the door exactly once.
   */
  const drive = async (fn: string, door: (token: string | null, body: string) => Promise<{ status: number; json: unknown }>) => {
    const answers: { status: number; text: string }[] = [];
    const bodies: unknown[] = [];
    for (let turn = 0; turn < 10; turn += 1) {
      const before = { props: new Map(state.props), mail: [...state.mail], logs: [...state.logs] };
      let waiting: { token: string | null; body: string } | null = null;
      let index = 0;
      fetch = (url, options) => {
        if (url !== DOOR_URL || options.method !== "post" || options.followRedirects !== false) throw new Error("the script called somewhere it should not");
        if (waiting) throw new Error("waiting");
        const mine = index++;
        if (mine < answers.length) return { getResponseCode: () => answers[mine].status, getContentText: () => answers[mine].text };
        waiting = { token: gmailBearer(options.headers.Authorization), body: options.payload };
        throw new Error("waiting");
      };
      const result = run(fn);
      if (!waiting) return { result, bodies };
      Object.assign(state, { props: before.props, mail: before.mail, logs: before.logs });
      const asked: { token: string | null; body: string } = waiting;
      const answer = await door(asked.token, asked.body);
      bodies.push(JSON.parse(asked.body));
      answers.push({ status: answer.status, text: JSON.stringify(answer.json) });
    }
    throw new Error("the round never finished");
  };
  return { state, run, drive };
}

describe("the script in his Google account, run here with stand-ins against the real door", () => {
  const paired = async (options: { cards?: CardMode; account?: string } = {}) => {
    const w = world({ cards: options.cards });
    const g = google(options.account);
    const line = g.run("setup");
    const read = readPairingLine(line);
    if (!read.ok) throw new Error("setup did not print a pairing line");
    w.state.keyHash = read.keyHash;
    let clock = at(MINUTE);
    const door = (token: string | null, body: string) => handleGmailCall(w.door(), token, body, clock);
    return { w, g, line, round: async (when: Date) => { clock = when; return g.drive("sendGuestCards", door); }, check: async (when: Date) => { clock = when; return g.drive("check", door); } };
  };

  it("setup makes its own key, keeps it, starts one five-minute timer, and prints only the one-way print of the key", async () => {
    const { g, line } = await paired();
    const key = g.state.props.get("LDR_KEY")!;
    expect(key).toMatch(/^ldr_gmail_[a-f0-9]{64}$/);
    expect(line).toBe(`ldr-gmail-pair-${hashGmailKey(key)}`);
    expect(g.state.logs.join("\n")).toContain(line);
    expect(g.state.logs.join("\n")).not.toContain(key);
    expect(g.state.timers).toEqual(["sendGuestCards"]);
    // Run again: the same key and line, still one timer. A new key only when asked for.
    expect(g.run("setup")).toBe(line);
    expect(g.state.timers).toEqual(["sendGuestCards"]);
    expect(g.run("newKey")).not.toBe(line);
    expect(g.run("stop")).toBe("stopped");
    expect(g.state.timers).toEqual([]);
    expect(g.state.mail).toHaveLength(0);
    expect(g.state.urls).toHaveLength(0);
  });

  it("a round sends each approved card once from his Gmail and tells the site; the card is never sent twice", async () => {
    const { w, g, round } = await paired();
    await w.renter([OAKS, PINES]);
    const [oaks, pines] = w.cards;
    const first = await round(at(MINUTE));
    expect(first.result).toBe("2 sent");
    expect(first.bodies).toEqual([{ do: "next", as: OWNER }, { do: "report", as: OWNER, sent: [oaks.id, pines.id], failed: [] }]);
    expect(g.state.mail).toEqual([{ to: "leasing@theoaks.example", subject: oaks.subject, body: oaks.body }, { to: "office@thepines.example", subject: pines.subject, body: pines.body }]);
    expect([oaks.status, pines.status]).toEqual(["sent", "sent"]);
    expect(oaks.body).toContain("Jamie Rivera");
    expect(`${oaks.subject} ${oaks.body}`).not.toMatch(/\d\s?%|bonus|escort/i);
    // Nothing more to send. And if the site ever handed the same card out again, the script would say "sent" and send nothing.
    expect((await round(at(6 * MINUTE))).result).toBe("nothing");
    Object.assign(oaks, { status: "approved", approvedAt: at(7 * MINUTE), handedAt: null, sentAt: null });
    expect((await round(at(8 * MINUTE))).result).toBe("0 sent");
    expect(g.state.mail).toHaveLength(2);
    expect(oaks.status).toBe("sent");
    // Counts only in the log: no address, no name, no card.
    expect(g.state.logs.join("\n")).not.toMatch(/theoaks|thepines|Jamie|Rivera/i);
  });

  it("check says where things stand and sends nothing; an unknown script is told to pair", async () => {
    const { w, g, check } = await paired();
    await w.renter();
    expect((await check(at(MINUTE))).result).toBe("ready");
    w.state.macSeenAt = at(-60 * MINUTE);
    expect((await check(at(MINUTE))).result).toBe("mac_quiet");
    w.state.keyHash = "0".repeat(64);
    expect((await check(at(MINUTE))).result).toBe("refused");
    expect(g.state.mail).toHaveLength(0);
    expect(w.cards[0].handedAt).toBeNull();
  });

  it("running under another Google account, it is handed nothing and sends nothing", async () => {
    const { w, g, round } = await paired({ account: "someone@gmail.com" });
    await w.renter();
    expect((await round(at(MINUTE))).result).toBe("nothing");
    expect(g.state.mail).toHaveLength(0);
    expect(w.cards[0].status).toBe("approved");
  });

  it("before his tap, while the Mac is quiet, or with the script not connected: nothing is sent", async () => {
    const { w, g, round } = await paired({ cards: "approve" });
    await w.renter();
    expect((await round(at(MINUTE))).result).toBe("nothing");
    await approveCard(w.deps, w.cards[0].id, at(2 * MINUTE));
    w.state.macSeenAt = at(-40 * MINUTE);
    expect((await round(at(3 * MINUTE))).result).toBe("nothing");
    w.state.macSeenAt = at(3 * MINUTE);
    const hash = w.state.keyHash;
    w.state.keyHash = null;
    expect((await round(at(4 * MINUTE))).result).toBe("nothing");
    expect(g.state.mail).toHaveLength(0);
    w.state.keyHash = hash;
    expect((await round(at(5 * MINUTE))).result).toBe("1 sent");
    expect(g.state.mail.map((mail) => mail.to)).toEqual(["leasing@theoaks.example"]);
  });

  it("Gmail refusing, or its daily limit: the card is reported failed and goes back to his tap", async () => {
    const { w, g, round } = await paired();
    const jamie = await w.renter([OAKS, PINES]);
    g.state.mailThrows = true;
    expect((await round(at(MINUTE))).result).toBe("0 sent");
    expect(w.cards.map((card) => card.status)).toEqual(["draft", "draft"]);
    g.state.mailThrows = false;
    g.state.quota = 0;
    await approveCard(w.deps, w.cards[0].id, at(2 * MINUTE));
    const second = await round(at(3 * MINUTE));
    expect(second.bodies.at(-1)).toEqual({ do: "report", as: OWNER, sent: [], failed: [{ id: w.cards[0].id, why: "quota" }] });
    expect(g.state.mail).toHaveLength(0);
    expect(w.notes(jamie.id).at(-1)!.body).toContain(GMAIL_FAIL_WORDS.quota);
  });

  it("a send that was started and never finished is not tried again by itself: the site is told first", async () => {
    const { w, g, round } = await paired();
    const jamie = await w.renter();
    const [oaks] = w.cards;
    // The run died between "started" and the send's answer: the ledger still says started.
    await w.ask({ do: "next", as: OWNER }, at(MINUTE), g.state.props.get("LDR_KEY")!);
    g.state.props.set("LDR_LEDGER", JSON.stringify({ [oaks.id]: "started" }));
    const next = await round(at(2 * MINUTE));
    expect(next.bodies[0]).toEqual({ do: "report", as: OWNER, sent: [], failed: [{ id: oaks.id, why: "unfinished" }] });
    expect(g.state.mail).toHaveLength(0);
    expect(oaks.status).toBe("draft");
    expect(w.notes(jamie.id).at(-1)!.body).toContain("Sent folder");
    expect(g.state.props.has("LDR_LEDGER")).toBe(false);
  });

  it("while the site cannot be told what happened, the script asks for nothing new", async () => {
    const { w, g, round } = await paired();
    await w.renter();
    g.state.props.set("LDR_LEDGER", JSON.stringify({ 77: "sent" }));
    const hash = w.state.keyHash;
    w.state.keyHash = null;
    const stuck = await round(at(MINUTE));
    expect(stuck.result).toBe("report waiting");
    expect(stuck.bodies).toHaveLength(1);
    expect(g.state.mail).toHaveLength(0);
    w.state.keyHash = hash;
    expect((await round(at(2 * MINUTE))).result).toBe("1 sent");
  });

  it("the script itself refuses a card that is not from this account, has more than one address, or a broken subject", () => {
    const g = google();
    g.run("setup");
    const probe = (card: unknown) => vm.runInNewContext(`${SCRIPT}\nldrCardProblem_(${JSON.stringify(card)}, "${OWNER}")`, {}) as string | null;
    const good = { id: 1, to: "leasing@theoaks.example", from: OWNER, subject: "Guest card", body: "Hello" };
    expect(probe(good)).toBeNull();
    expect(probe({ ...good, from: "someone@gmail.com" })).toBe("wrong_account");
    for (const bad of [{ to: "a@b.example, c@d.example" }, { to: "Dana <a@b.example>" }, { to: "a@b.example\nBcc: x@y.example" }, { subject: "Hi\nBcc: x@y.example" }, { subject: "" }, { body: "" }, { body: "x".repeat(20001) }, { from: "" }]) expect(probe({ ...good, ...bad }), JSON.stringify(bad).slice(0, 60)).toBe("bad_card");
    expect(probe(null)).toBe("bad_card");
  });
});

describe("what Peter reads", () => {
  it("the owner's page says where his Gmail stands in one sentence", () => {
    expect(gmailSenderLine({ paired: false, seenAt: null, as: null }, OWNER, NOON)).toContain("Not connected yet");
    expect(gmailSenderLine({ paired: true, seenAt: null, as: null }, OWNER, NOON)).toContain("has not asked yet");
    expect(gmailSenderLine({ paired: true, seenAt: at(-2 * MINUTE).toISOString(), as: OWNER }, OWNER, NOON)).toBe(`Connected. Sending as ${OWNER}. Last asked 11:58 AM.`);
    expect(gmailSenderLine({ paired: true, seenAt: at(-2 * MINUTE).toISOString(), as: "someone@gmail.com" }, OWNER, NOON)).toContain("not peter@lifestyledesignrealty.com");
    expect(gmailSenderLine({ paired: true, seenAt: at(-45 * MINUTE).toISOString(), as: OWNER }, OWNER, NOON)).toContain("has not asked since 11:15 AM");
  });

  it("the Robot tab speaks up only when an approved card is really stuck, with no name, address or figure", () => {
    const fine = { sender: { paired: true, seenAt: at(-2 * MINUTE).toISOString(), as: OWNER }, owner: OWNER, mac: { connected: true, seenAt: NOON }, now: NOON };
    expect(gmailCardsNotice({ ...fine, waiting: 2 })).toBeNull();
    expect(gmailCardsNotice({ ...fine, waiting: 0, sender: { paired: false, seenAt: null, as: null } })).toBeNull();
    expect(gmailCardsNotice({ ...fine, waiting: 1, sender: { paired: false, seenAt: null, as: null } })).toBe("1 guest card is approved and waiting. Your Gmail is not connected yet, so nothing can go.");
    expect(gmailCardsNotice({ ...fine, waiting: 3, sender: { ...fine.sender, seenAt: at(-50 * MINUTE).toISOString() } })).toBe("3 guest cards are approved and waiting. The Gmail script has not asked since 11:10 AM.");
    expect(gmailCardsNotice({ ...fine, waiting: 1, sender: { ...fine.sender, as: "someone@gmail.com" } })).toContain("different Google account");
    expect(gmailCardsNotice({ ...fine, waiting: 1, mac: { connected: true, seenAt: at(-40 * MINUTE) } })).toContain("while your Mac is not reading texts");
  });

  it("nothing he reads asks him about the Mail app any more (his word, Dec 29: 'I don't use mail. I use Gmail')", () => {
    const source = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
    for (const file of ["../client/src/pages/ApartmentsAdmin.tsx", "../client/src/components/apartments/Robot.tsx"]) expect(source(file), file).not.toMatch(/Mail app|Mac's Mail|--cards/);
    const words = [...Object.values(CARD_LABELS), MAC_CARD_WORDS.took, ...Object.values(MAC_CARD_WORDS.failed("The Oaks", 1)), ...Object.values(GMAIL_FAIL_WORDS)].join(" ");
    expect(words).not.toMatch(/Mail app|Mac's Mail|Mail is open/);
    expect(CARD_LABELS.approved).toBe("Approved. Going out from your Gmail.");
  });
});

describe("the site still sends no email, and the script can only send", () => {
  const code = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("the site's Gmail files hold no network call, mail service or program run: the script asks, the site answers", () => {
    for (const file of ["../shared/apartmentsRobotGmail.ts", "./apartmentsRobotGmail.ts", "./apartmentsRobotGmailLive.ts"]) {
      expect(code(file), file).not.toMatch(/fetch\(|nodemailer|sendgrid|mailgun|smtp|sendMail|sendEmail|googleapis|oauth|osascript|child_process|XMLHttpRequest|axios|https?:\/\//i);
      expect(code(file), file).not.toMatch(/commission|bonus|escortPercent|sendPercent/i);
      expect(code(file), file).not.toMatch(/status:\s*"sent"/);
    }
  });

  it("the script sends in one place, calls one address, reads no mail, and never prints the key or a card", () => {
    const script = code("../scripts/apartments-guest-cards-gmail.gs");
    expect(script.match(/MailApp\.sendEmail\(/g)).toHaveLength(1);
    expect(script.match(/UrlFetchApp\.fetch\(/g)).toHaveLength(1);
    expect(script).toMatch(/UrlFetchApp\.fetch\(LDR_DOOR,/);
    expect(script.match(/https?:\/\/[^"'\s]+/g)).toEqual([DOOR_URL]);
    expect(script).not.toMatch(/GmailApp|DriveApp|SpreadsheetApp|ContactsApp|CalendarApp|getInbox|search\(|\beval\(|new Function/);
    for (const logged of script.match(/Logger\.log\([^;]*\);/g) ?? []) expect(logged.replace(/"[^"]*"/g, '""'), logged).not.toMatch(/\bkey\b|\bcard\b|\.to\b|\.body\b|\.subject\b|ledger|answer\.cards/);
  });
});
