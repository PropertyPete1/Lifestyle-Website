import { createHash, randomBytes, timingSafeEqual } from "crypto";
import type { Request, Response } from "express";
import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import type { RobotMode } from "../shared/apartmentsRobotDesk";
import {
  MAC_HAND_OUT_LIMIT, approvalRanOut, approveProblem, dropProblem, isPracticeRenter, mayHandOut, readMacCall, takeBackProblem,
  type MacCall,
} from "../shared/apartmentsRobotMac";
import { readMacCardsCall } from "../shared/apartmentsRobotCards";
import { readMacLiveCall } from "../shared/apartmentsRobotSend";
import { afterTextsSent, handOutCards, takeCardsReport, type CardStore } from "./apartmentsRobotCards";
import { robotReceive, type DeskResult, type RobotStore } from "./apartmentsRobotDesk";
import { handOutLive, takeReportLive } from "./apartmentsRobotSend";

/**
 * The door Peter's Mac knocks on, and the approve / throw away buttons (Dec 24, 2026; queue item 7, part 4).
 *
 * NOTHING HERE SENDS A TEXT, and nothing here can make the Mac send one. This file never calls out: the Mac
 * asks, the site answers. What it answers with is only ever an approved text of a made-up practice renter
 * (shared/apartmentsRobotMac.ts holds that rule), marked `practice: true`. The site takes back "shown", never
 * "sent": a report that claims a text was sent is refused whole. A real renter's number never goes out.
 */

export const MAC_DOOR_PATH = "/api/apartments/robot/mac";
export const MAC_DOOR_MAX_BYTES = 64 * 1024;
/** In live the helper asks every 15 seconds (240 an hour) so a 1 to 2 minute answer goes on time, plus its reports. */
export const MAC_DOOR_CALLS_PER_HOUR = 900;
export const MAC_DOOR_AUTH_FAILURES_PER_HOUR = 20;

export type MacLineChange = Partial<Pick<ApartmentRobotMessage, "status" | "settledAt" | "handedAt">>;
export type MacStore = {
  mode: () => Promise<RobotMode>;
  line: (id: number) => Promise<ApartmentRobotMessage | null>;
  thread: (id: number) => Promise<ApartmentRobotThread | null>;
  threadByPhone: (phoneE164: string) => Promise<ApartmentRobotThread | null>;
  /** Texts Peter approved that the Mac has not reported on, oldest first. */
  approved: (limit: number) => Promise<ApartmentRobotMessage[]>;
  setLine: (id: number, change: MacLineChange) => Promise<void>;
  addNote: (threadId: number, body: string, why: string, now: Date) => Promise<void>;
  /** Whether a text with the Mac's id for it was already read. */
  hasRef: (ref: string) => Promise<boolean>;
  /** Writes the Mac's id on the newest text from the renter in a conversation that has none. */
  stampRef: (threadId: number, ref: string) => Promise<void>;
  /** Live only: the numbers that have a real robot conversation, the only ones the helper may read texts from. */
  listenTo?: (limit: number) => Promise<string[]>;
  /** Clears every real renter's practice lines and sets those conversations back to new. Returns how many conversations. */
  wipeReal: (now: Date) => Promise<number>;
};

const problem = (text: string): DeskResult => ({ ok: false, problem: text });

async function lineAndThread(store: MacStore, lineId: number) {
  const line = await store.line(lineId);
  const thread = line ? await store.thread(line.threadId) : null;
  return line && thread ? { line, thread } : null;
}

/** Peter taps "Approve for my Mac" on a practice renter's text. It waits for the Mac; nothing is sent. */
export async function approveLine(store: MacStore, lineId: number, now: Date): Promise<DeskResult> {
  const found = await lineAndThread(store, lineId);
  if (!found) return problem("That text is gone.");
  const why = approveProblem(await store.mode(), found.thread, found.line);
  if (why) return problem(why);
  await store.setLine(lineId, { status: "approved", settledAt: now, handedAt: null });
  return { ok: true };
}

/** "Throw away": the text will never be handed to the Mac. */
export async function dropLine(store: MacStore, lineId: number, now: Date): Promise<DeskResult> {
  const found = await lineAndThread(store, lineId);
  if (!found) return problem("That text is gone.");
  const why = dropProblem(found.thread, found.line);
  if (why) return problem(why);
  await store.setLine(lineId, { status: "dropped", settledAt: now, handedAt: null });
  return { ok: true };
}

/** "Take it back": an approval is undone before the Mac has the text. */
export async function takeBackLine(store: MacStore, lineId: number, now: Date): Promise<DeskResult> {
  const found = await lineAndThread(store, lineId);
  if (!found) return problem("That text is gone.");
  const why = takeBackProblem(found.thread, found.line, now);
  if (why) return problem(why);
  await store.setLine(lineId, { status: "practice", settledAt: now, handedAt: null });
  return { ok: true };
}

export type MacText = { id: number; to: string; name: string; body: string };
export type MacHandOut = { mode: RobotMode; practice: true; texts: MacText[] };

/**
 * What the Mac is given when it asks. Only approved texts of practice renters, checked again right now (hours,
 * stop, pause, how old the approval is). While the robot is off the robot's tables are not touched at all.
 */
export async function handOut(store: MacStore, now: Date): Promise<MacHandOut> {
  const mode = await store.mode();
  if (mode === "off") return { mode, practice: true, texts: [] };
  const texts: MacText[] = [];
  const threads = new Map<number, ApartmentRobotThread | null>();
  for (const line of await store.approved(50)) {
    if (!threads.has(line.threadId)) threads.set(line.threadId, await store.thread(line.threadId));
    const thread = threads.get(line.threadId);
    if (!thread) continue;
    // An approval that sat too long goes back to waiting for a tap; an old text is never handed out unread.
    if (approvalRanOut(line, now)) { await store.setLine(line.id, { status: "practice", handedAt: null }); continue; }
    if (texts.length >= MAC_HAND_OUT_LIMIT || !mayHandOut(mode, thread, line, now)) continue;
    await store.setLine(line.id, { handedAt: now });
    texts.push({ id: line.id, to: thread.phoneE164, name: thread.name, body: line.body });
  }
  return { mode, practice: true, texts };
}

export type MacReportResult = { mode: RobotMode; shown: number; failed: number; received: number; ignored: number };

/**
 * What the Mac reports back. "Shown" closes a practice text as rehearsed. A text received is read only when it is
 * from a practice renter's number and was not read before; anything else is dropped without being stored.
 */
export async function takeReport(mac: MacStore, desk: RobotStore, report: Extract<MacCall, { do: "report" }>, now: Date): Promise<MacReportResult> {
  const mode = await mac.mode();
  const result: MacReportResult = { mode, shown: 0, failed: 0, received: 0, ignored: 0 };
  if (mode === "off") { result.ignored = report.shown.length + report.failed.length + report.received.length; return result; }
  const handed = async (id: number) => {
    const found = await lineAndThread(mac, id);
    return found && found.line.status === "approved" && found.line.handedAt && isPracticeRenter(found.thread) ? found : null;
  };
  for (const id of report.shown) {
    if (!(await handed(id))) { result.ignored += 1; continue; }
    await mac.setLine(id, { status: "rehearsed", settledAt: now });
    result.shown += 1;
  }
  for (const id of report.failed) {
    const found = await handed(id);
    if (!found) { result.ignored += 1; continue; }
    await mac.setLine(id, { status: "practice", settledAt: now, handedAt: null });
    await mac.addNote(found.thread.id, "Your Mac could not show one of the approved practice texts. It is back to waiting for your tap.", "The helper on the Mac reported a problem.", now);
    result.failed += 1;
  }
  for (const text of report.received) {
    const thread = await mac.threadByPhone(text.phoneE164);
    if (!thread || !isPracticeRenter(thread) || (await mac.hasRef(text.ref))) { result.ignored += 1; continue; }
    const read = await robotReceive(desk, thread.id, text.body, now);
    if (!read.ok) { result.ignored += 1; continue; }
    await mac.stampRef(thread.id, text.ref);
    result.received += 1;
  }
  return result;
}

/* ── the key only his Mac holds ────────────────────────────────────── */

export const hashMacKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");
/** A new key: the plain key for Peter to copy once, and the hash that is stored. The plain key is never kept. */
export function newMacKey(): { key: string; keyHash: string } {
  const key = `ldr_mac_${randomBytes(32).toString("hex")}`;
  return { key, keyHash: hashMacKey(key) };
}
export function macKeyMatches(token: string | null, keyHash: string | null): boolean {
  if (!token || !keyHash || !/^[a-f0-9]{64}$/.test(keyHash)) return false;
  return timingSafeEqual(Buffer.from(hashMacKey(token), "hex"), Buffer.from(keyHash, "hex"));
}
export function macBearer(header: unknown): string | null {
  const match = String(header ?? "").match(/^Bearer\s+(ldr_mac_[a-f0-9]{64})$/);
  return match ? match[1] : null;
}

/* ── the door ──────────────────────────────────────────────────────── */

export type MacDoorDeps = {
  keyHash: string | null; mac: MacStore; desk: RobotStore; seen: (now: Date) => Promise<void>;
  /** Guest cards (queue item 16). Left out = the door knows nothing of cards, exactly as before. */
  cards?: CardStore;
  /**
   * True when a Gmail sender is connected (queue item 22): cards then leave from Peter's Gmail and the Mac is
   * handed none and its card reports are not read. The Mac's report that a list text went still writes the cards.
   */
  cardsElsewhere?: boolean;
};
export type MacDoorAnswer = { status: number; json: Record<string, unknown> };

/** One call from the Mac, already read off the wire. No key on file, or the wrong key: the same plain "no". */
export async function handleMacCall(deps: MacDoorDeps | null, token: string | null, body: string, now: Date): Promise<MacDoorAnswer> {
  if (!deps) return { status: 503, json: { ok: false, error: "unavailable" } };
  if (!macKeyMatches(token, deps.keyHash)) return { status: 401, json: { ok: false, error: "unauthorized" } };
  // Live (queue item 11; off until Peter types the word): real renters' approved texts, and "sent" is taken back.
  if ((await deps.mac.mode()) === "live") {
    const live = readMacLiveCall(body);
    if ("error" in live) return { status: 400, json: { ok: false, error: live.error } };
    await deps.seen(now);
    const both = { desk: deps.desk, mac: deps.mac };
    // A helper that did not say it is the live one (the practice helper) is handed nothing: no text, no number.
    // Guest cards ride on the same call, only for a helper that says it handles them (started with --cards). The site still sends nothing.
    const cardCall = deps.cards ? readMacCardsCall(body) : null;
    if (cardCall && "error" in cardCall) return { status: 400, json: { ok: false, error: cardCall.error } };
    const withCards = deps.cards ? { ...both, cards: deps.cards } : null;
    // With a Gmail sender connected, the Mac has no part in sending cards.
    const sendsCards = Boolean(withCards) && !deps.cardsElsewhere;
    if (live.do === "next") {
      const texts = live.live ? await handOutLive(both, now, live.phoneTextAt) : { mode: "live", practice: false, texts: [], listen: [] };
      return { status: 200, json: { ok: true, ...texts, ...(withCards && sendsCards && cardCall?.wants ? { cards: await handOutCards(withCards, now) } : {}) } };
    }
    const taken = await takeReportLive(both, live, now, robotReceive);
    if (!withCards || !cardCall) return { status: 200, json: { ok: true, practice: false, ...taken } };
    // A list text that really went is what calls for its cards, whoever sends them.
    await afterTextsSent(withCards, live.sent, now);
    if (!sendsCards) return { status: 200, json: { ok: true, practice: false, ...taken } };
    return { status: 200, json: { ok: true, practice: false, ...taken, cards: await takeCardsReport(withCards, cardCall, now) } };
  }
  const call = readMacCall(body);
  if ("error" in call) return { status: 400, json: { ok: false, error: call.error } };
  await deps.seen(now);
  if (call.do === "next") return { status: 200, json: { ok: true, ...(await handOut(deps.mac, now)) } };
  return { status: 200, json: { ok: true, practice: true, ...(await takeReport(deps.mac, deps.desk, call, now)) } };
}

const authFailures = new Map<string, number[]>();
let calls: number[] = [];
const lastHour = (list: number[], now: number) => list.filter((at) => now - at < 60 * 60_000);
/** Test hook. */
export function resetMacDoorLimits() { authFailures.clear(); calls = []; }

/** The Express side: counts wrong keys per address and calls per hour, then answers. Never logs a key, a number or a text. */
export function macDoorHandler(deps: () => Promise<MacDoorDeps | null>, clock: () => Date = () => new Date()) {
  return async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const now = clock();
      const at = now.getTime();
      const ip = req.ip || req.socket?.remoteAddress || "unknown";
      const failures = lastHour(authFailures.get(ip) ?? [], at);
      if (failures.length >= MAC_DOOR_AUTH_FAILURES_PER_HOUR) { res.setHeader("Retry-After", "3600"); return res.status(429).json({ ok: false, error: "too_many_failed_keys" }); }
      calls = lastHour(calls, at);
      if (calls.length >= MAC_DOOR_CALLS_PER_HOUR) { res.setHeader("Retry-After", "600"); return res.status(429).json({ ok: false, error: "rate_limited" }); }
      if (!Buffer.isBuffer(req.body)) return res.status(500).json({ ok: false, error: "server_misconfigured" });
      const answer = await handleMacCall(await deps(), macBearer(req.headers.authorization), req.body.toString("utf8"), now);
      if (answer.status === 401) {
        if (authFailures.size > 10_000) authFailures.clear();
        authFailures.set(ip, [...failures, at]);
        res.setHeader("WWW-Authenticate", "Bearer");
      } else calls.push(at);
      return res.status(answer.status).json(answer.json);
    } catch (error) {
      console.error("[apartments-robot-mac] failed", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
      return res.status(500).json({ ok: false, error: "failed" });
    }
  };
}
