import { createHash, timingSafeEqual } from "crypto";
import type { Request, Response } from "express";
import { tidyEmail } from "../shared/apartmentsRobotCards";
import { GMAIL_FAIL_WORDS, gmailHold, macIsReading, readGmailCall, type GmailFailWhy, type GmailHold } from "../shared/apartmentsRobotGmail";
import { handOutCards, takeCardsReport, type CardDeps, type CardReportWords } from "./apartmentsRobotCards";

/**
 * The door a script in Peter's own Gmail knocks on for guest cards (queue item 22, Dec 29, 2026). Peter: "I don't
 * use mail. I use Gmail".
 *
 * THIS FILE SENDS NOTHING AND NEVER CALLS OUT. The script asks, the site answers. What it answers with is only
 * ever an approved guest card of a real renter that passes every rule again at that moment
 * (server/apartmentsRobotCards.ts), and only when the script says it runs as Peter's own work address and the
 * helper on his Mac is reading texts (so a STOP is seen before a card goes). The key for this door opens nothing
 * else: no text, no renter's number, no list. A test holds this file to having no network call or mail service.
 */

export const GMAIL_DOOR_PATH = "/api/apartments/robot/cards";
export const GMAIL_DOOR_MAX_BYTES = 16 * 1024;
/** The script asks every five minutes and reports after each round: a few dozen calls an hour at most. */
export const GMAIL_DOOR_CALLS_PER_HOUR = 120;
export const GMAIL_DOOR_AUTH_FAILURES_PER_HOUR = 20;

export const hashGmailKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");
export function gmailKeyMatches(token: string | null, keyHash: string | null): boolean {
  if (!token || !keyHash || !/^[a-f0-9]{64}$/.test(keyHash)) return false;
  return timingSafeEqual(Buffer.from(hashGmailKey(token), "hex"), Buffer.from(keyHash, "hex"));
}
export function gmailBearer(header: unknown): string | null {
  const match = String(header ?? "").match(/^Bearer\s+(ldr_gmail_[a-f0-9]{64})$/);
  return match ? match[1] : null;
}

export type GmailDoorDeps = CardDeps & {
  keyHash: string | null;
  /** Whether the Mac has a key and when it last asked: cards wait while nothing is reading renters' texts. */
  macStatus: () => Promise<{ connected: boolean; seenAt: string | Date | null }>;
  /** Notes that the script asked, and as whom. */
  seen: (now: Date, as: string) => Promise<void>;
};
export type GmailDoorAnswer = { status: number; json: Record<string, unknown> };

/** What a card and Peter's note say when his Gmail took it or did not. */
export const gmailCardWords = (whys: ReadonlyMap<number, GmailFailWhy>): CardReportWords => ({
  took: "It went from your Gmail.",
  failed: (community, cardId) => {
    const why = GMAIL_FAIL_WORDS[whys.get(cardId) ?? "error"];
    return { card: `It did not go from your Gmail. ${why} It needs your tap.`.slice(0, 300), note: `The guest card to ${community} did not go from your Gmail. It is back to waiting for your tap. ${why}`, why: "The script in your Gmail reported a problem." };
  },
});

/** One call from the Gmail script, already read off the wire. No key on file, or the wrong key: the same plain "no". */
export async function handleGmailCall(deps: GmailDoorDeps | null, token: string | null, body: string, now: Date): Promise<GmailDoorAnswer> {
  if (!deps) return { status: 503, json: { ok: false, error: "unavailable" } };
  if (!gmailKeyMatches(token, deps.keyHash)) return { status: 401, json: { ok: false, error: "unauthorized" } };
  const call = readGmailCall(body);
  if ("error" in call) return { status: 400, json: { ok: false, error: call.error } };
  await deps.seen(now, call.as);
  const robot = await deps.mac.mode();
  const mode = await deps.cards.mode();
  const on = robot === "live" && mode !== "off";

  if (call.do === "report") {
    const whys = new Map(call.failed.map((item) => [item.id, item.why]));
    const taken = await takeCardsReport(deps, { sent: call.sent, failed: call.failed.map((item) => item.id) }, now, gmailCardWords(whys));
    return { status: 200, json: { ok: true, ...taken } };
  }

  const owner = tidyEmail((await deps.cards.agent())?.email);
  const mac = await deps.macStatus();
  const hold: GmailHold | "off" = !on ? "off" : gmailHold({ as: call.as, owner, mac, now });
  // "hello" is for set-up: it says where things stand and hands out nothing.
  if (call.do === "hello") return { status: 200, json: { ok: true, on, account: owner !== null && call.as === owner ? "match" : "other", macReading: macIsReading(mac, now), hold } };
  return { status: 200, json: { ok: true, hold, cards: hold === null ? await handOutCards(deps, now) : [] } };
}

const authFailures = new Map<string, number[]>();
let calls: number[] = [];
const lastHour = (list: number[], now: number) => list.filter((at) => now - at < 60 * 60_000);
/** Test hook. */
export function resetGmailDoorLimits() { authFailures.clear(); calls = []; }

/** The Express side: counts wrong keys per address and calls per hour, then answers. Never logs a key, an address or a card. */
export function gmailDoorHandler(deps: () => Promise<GmailDoorDeps | null>, clock: () => Date = () => new Date()) {
  return async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const now = clock();
      const at = now.getTime();
      const ip = req.ip || req.socket?.remoteAddress || "unknown";
      const failures = lastHour(authFailures.get(ip) ?? [], at);
      if (failures.length >= GMAIL_DOOR_AUTH_FAILURES_PER_HOUR) { res.setHeader("Retry-After", "3600"); return res.status(429).json({ ok: false, error: "too_many_failed_keys" }); }
      calls = lastHour(calls, at);
      if (calls.length >= GMAIL_DOOR_CALLS_PER_HOUR) { res.setHeader("Retry-After", "600"); return res.status(429).json({ ok: false, error: "rate_limited" }); }
      if (!Buffer.isBuffer(req.body)) return res.status(500).json({ ok: false, error: "server_misconfigured" });
      const answer = await handleGmailCall(await deps(), gmailBearer(req.headers.authorization), req.body.toString("utf8"), now);
      if (answer.status === 401) {
        if (authFailures.size > 10_000) authFailures.clear();
        authFailures.set(ip, [...failures, at]);
        res.setHeader("WWW-Authenticate", "Bearer");
      } else calls.push(at);
      return res.status(answer.status).json(answer.json);
    } catch (error) {
      console.error("[apartments-robot-gmail] failed", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
      return res.status(500).json({ ok: false, error: "failed" });
    }
  };
}
