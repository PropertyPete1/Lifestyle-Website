import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { ROBOT_HOURS, ROBOT_MAX_STARTS_PER_DAY, centralHour, robotMayText, withinRobotHours, type RobotStage } from "./apartmentsRobot";
import { centralToday } from "./apartmentsPayReport";
import { ROBOT_PRACTICE_LINK, isSandboxPhone, type DeskChange, type DeskLead, type DeskLine, type RobotMode } from "./apartmentsRobotDesk";
import { MAC_APPROVAL_GOOD_FOR_MS, MAC_HAND_OUT_AGAIN_MS, MAC_REPORT_LIMIT, type MacReceived } from "./apartmentsRobotMac";

/**
 * The texting robot's real-send rules (queue item 11, started Dec 28, 2026). Peter, Dec 28: "respond promptly
 * between 1 to 2 minutes. pick a random time, 1 to 2 minutes if they're actively texting us, and if they're not
 * actively texting us, respond every 5 to 10 minutes."
 *
 * Pure functions: this file decides, it does not send, and it reaches nothing. What it decides:
 *  - the two switches (the robot's mode gains "live"; how texts go: each waits for Peter's tap, or on its own);
 *  - the random wait for every text and the moment before which it may not go;
 *  - whether an approved text of a REAL renter may be handed to Peter's Mac right now (every rule checked again);
 *  - what the Mac may report back in live, and what a conversation becomes once a text really went.
 *
 * LIVE IS OFF BY DEFAULT. Only Peter turns it on, by typing the word on the owner's page, and he also has to pick
 * how texts go and run the helper on his own Mac with --live. The first real text needs his own go. Setting
 * `ROBOT_LIVE_BUILT` to false makes a stored "live" read as off everywhere at once.
 */

export { ROBOT_LIVE_BUILT } from "./apartmentsRobotDesk";

/** How texts go in live. Both ways are off until Peter picks one. */
export const ROBOT_SEND_SETTING = "apartments.robotSend";
export const SEND_MODES = ["off", "approve", "auto"] as const;
export type SendMode = (typeof SEND_MODES)[number];
/** Off unless the setting says exactly "approve" (every text waits for his tap) or "auto" (texts go on their own). */
export const sendMode = (value: string | null | undefined): SendMode => (value === "approve" || value === "auto" ? value : "off");
export const SEND_MODE_LABELS: Record<SendMode, string> = { off: "Nothing goes out", approve: "I approve each text", auto: "Send on its own" };
/** The word Peter types to turn live on. Typed, not clicked, so it cannot happen by a slip. */
export const ROBOT_LIVE_WORD = "LIVE";
export const liveWordMatches = (typed: string) => typed.trim() === ROBOT_LIVE_WORD;

/* ── the random wait ───────────────────────────────────────────────── */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Peter's timing. "Active" = their text came within ten minutes of the last text either way. */
export const ROBOT_PACE = { activeWithinMs: 10 * MINUTE, active: { min: 60 * SECOND, max: 120 * SECOND }, idle: { min: 5 * MINUTE, max: 10 * MINUTE } } as const;

type TimedLine = Pick<ApartmentRobotMessage, "direction" | "kind" | "status" | "createdAt"> & { settledAt?: Date | null };
/** When a line really happened as a text: a text from them when it came, a text from us when the Mac said it went. Anything else never happened. */
const happenedAt = (line: TimedLine): Date | null => (line.kind !== "text" ? null : line.direction === "in" ? line.createdAt : line.direction === "out" && line.status === "sent" ? (line.settledAt ?? line.createdAt) : null);

/**
 * Whether the renter is actively texting: this step answers a text of theirs, and that text came within ten
 * minutes of the last text either way. `before` is the conversation as it stood before their text was added.
 * A hello, a nudge and a follow-up are the robot's own turn, so they are never "active".
 */
export function isActivelyTexting(from: "clock" | "reply", before: readonly TimedLine[], now: Date): boolean {
  if (from !== "reply") return false;
  let last: Date | null = null;
  for (const line of before) { const at = happenedAt(line); if (at && (!last || at > last)) last = at; }
  return Boolean(last) && now.getTime() - last!.getTime() <= ROBOT_PACE.activeWithinMs;
}

/**
 * The wait for one text, in whole seconds: 60 to 120 seconds when they are actively texting, 5 to 10 minutes
 * otherwise, picked at random and never the same as the wait before it. `random` gives 0 up to 1.
 */
export function pickWait(active: boolean, lastWaitMs: number | null, random: () => number = Math.random): number {
  const range = active ? ROBOT_PACE.active : ROBOT_PACE.idle;
  const seconds = (range.max - range.min) / SECOND;
  for (let tries = 0; tries < 6; tries += 1) {
    const wait = range.min + Math.min(seconds, Math.max(0, Math.floor(random() * (seconds + 1)))) * SECOND;
    if (wait !== lastWaitMs) return wait;
  }
  return lastWaitMs === range.max ? range.max - SECOND : (lastWaitMs ?? range.min) + SECOND;
}

/** The next 9 AM Central at or after a moment that is outside texting hours. */
export function nextNineCentral(at: Date): Date {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(at);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
  const intoDay = part("hour") * 3600 + part("minute") * 60 + part("second");
  const open = ROBOT_HOURS.from * 3600;
  let nine = new Date(Math.floor(at.getTime() / SECOND) * SECOND + (intoDay < open ? open - intoDay : 86400 - intoDay + open) * SECOND);
  // The two nights a year the clocks change, the sum lands an hour off; put it back on 9.
  const hour = centralHour(nine);
  if (hour !== ROBOT_HOURS.from) nine = new Date(nine.getTime() + (ROBOT_HOURS.from - hour) * 3600 * SECOND);
  return nine;
}

/**
 * The moment before which a text may not go: its wait after `from`. When that lands outside 9 AM to 8 PM Central
 * it becomes the next 9 AM plus the same wait. The stop confirmation answers their own text, so it goes at any hour.
 */
export function notBeforeFrom(from: Date, waitMs: number, anyHour = false): Date {
  const at = new Date(from.getTime() + waitMs);
  return anyHour || withinRobotHours(at) ? at : new Date(nextNineCentral(at).getTime() + waitMs);
}

/* ── a step in live: what is written now, what waits until the text went ── */

/** The part of a conversation's change that waits until the Mac reports the text really went. */
export type OnSent = Partial<Pick<ApartmentRobotThread, "stage" | "nudges">>;
export const readOnSent = (value: string | null | undefined): OnSent => {
  try {
    const parsed: unknown = JSON.parse(value ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const data = parsed as Record<string, unknown>;
    const out: OnSent = {};
    if (typeof data.stage === "string") out.stage = data.stage as RobotStage;
    if (Number.isInteger(data.nudges) && (data.nudges as number) >= 0) out.nudges = data.nudges as number;
    return out;
  } catch { return {}; }
};

/** Stages that are a person's decision or the renter's own word: they hold at once, whether or not a text goes. */
const HOLDS_AT_ONCE: readonly RobotStage[] = ["stopped", "with_peter"];

export type LiveLine = DeskLine & { status: DeskLine["status"]; notBefore: Date | null; waitMs: number | null; onSent: string | null; settledAt: Date | null };

/**
 * Turns one settled step (shared/apartmentsRobotDesk.ts `settleStep`) into what live writes. A text becomes a
 * `draft` (waits for Peter's tap) or, when texts go on their own, `approved` with its "not before". The
 * conversation does NOT move on for a text that has not gone: its new stage and its nudge count ride on the
 * text and are applied when the Mac reports it sent. A stop, a hand-over to Peter and every note hold at once.
 */
export function settleLive(
  row: Pick<ApartmentRobotThread, "stage">,
  settled: { change: DeskChange; lines: DeskLine[] },
  input: { send: SendMode; now: Date; waitMs: number; stopConfirmation: boolean },
): { change: DeskChange; lines: LiveLine[] } {
  const texts = settled.lines.filter((line) => line.direction === "out" && line.kind === "text");
  const plain = (line: DeskLine): LiveLine => ({ ...line, notBefore: null, waitMs: null, onSent: null, settledAt: null });
  if (!texts.length) return { change: settled.change, lines: settled.lines.map(plain) };
  const { stage, nudges, lastOutAt: _went, ...rest } = settled.change;
  const change: DeskChange = { ...rest };
  const later: OnSent = {};
  // Their own START holds at once too: they are back before the "you're back" text goes.
  const optIn = "optedOutAt" in settled.change && settled.change.optedOutAt === null;
  if (stage !== undefined) { if (optIn || HOLDS_AT_ONCE.includes(stage)) change.stage = stage; else later.stage = stage; }
  // A nudge is counted when it goes; an answer from them clears the count at once.
  if (nudges !== undefined) { if (nudges === 0) change.nudges = 0; else later.nudges = nudges; }
  const auto = input.send === "auto";
  change.waitingOn = auto ? "A text is on its way." : input.send === "approve" ? "A text is waiting for your tap." : "A text is written. Nothing goes out until you pick how texts go.";
  // Nothing more is written on this conversation while a text waits; the desk looks again a day on in case it never goes.
  change.nextCheckAt = new Date(input.now.getTime() + 24 * 60 * MINUTE);
  // The list text carries the move when there is one ("how it works" follows it and is only an extra); otherwise the last text does.
  const last = texts.find((line) => line.body.includes(ROBOT_PRACTICE_LINK)) ?? texts[texts.length - 1];
  const lines = settled.lines.map((line): LiveLine => {
    if (!texts.includes(line)) return plain(line);
    return {
      ...line, status: auto ? "approved" : "draft", waitMs: input.waitMs, settledAt: auto ? input.now : null,
      notBefore: auto ? notBeforeFrom(input.now, input.waitMs, input.stopConfirmation) : null,
      // What the conversation becomes rides on the last text of the step.
      onSent: line === last && Object.keys(later).length ? JSON.stringify(later) : null,
    };
  });
  return { change, lines };
}

/** What a conversation becomes the moment the Mac reports a text went. */
export function afterSent(onSent: string | null | undefined, now: Date): DeskChange {
  return { ...readOnSent(onSent), lastOutAt: now, waitingOn: null, nextCheckAt: new Date(now.getTime() + 30 * MINUTE) };
}

/* ── approving, throwing away, handing to the Mac ──────────────────── */

type Line = Pick<ApartmentRobotMessage, "direction" | "kind" | "status" | "counts" | "createdAt" | "settledAt" | "handedAt" | "notBefore">;
type Thread = Pick<ApartmentRobotThread, "sandbox" | "phoneE164" | "name" | "paused" | "stage" | "optedOutAt">;

const stopped = (thread: Thread) => thread.stage === "stopped" || Boolean(thread.optedOutAt);
/** The one text that may still go to someone who said stop: the confirmation written when they said it. */
export const isStopConfirmation = (thread: Thread, line: Pick<Line, "createdAt">) => Boolean(thread.optedOutAt) && line.createdAt.getTime() >= thread.optedOutAt!.getTime();
/** A real renter: not marked practice and not holding a made-up number. Live never touches anyone else. */
export const isRealRenter = (thread: Pick<Thread, "sandbox" | "phoneE164">) => !thread.sandbox && !isSandboxPhone(thread.phoneE164);
const inMacsHands = (line: Pick<Line, "handedAt">, now: Date) => Boolean(line.handedAt) && now.getTime() - line.handedAt!.getTime() < MAC_HAND_OUT_AGAIN_MS;

/** The lead's own standing, checked fresh: their form, their saved agreement to texts, a US number, not an outside agent's, and still the robot's lead. A stop is looked at separately. */
export function leadProblem(thread: Thread, lead: (DeskLead & { robots?: boolean }) | null): string | null {
  if (!lead) return "Their form entry is no longer on file.";
  if (lead.robots === false) return "This lead belongs to another locator.";
  const may = robotMayText({ name: thread.name, phoneE164: thread.phoneE164, consentText: lead.consentText, source: lead.source, subscriberId: lead.subscriberId, optedOutAt: null });
  return may.ok ? null : may.why;
}

/** Null when Peter may approve this text; otherwise why not, in plain words. */
export function approveLiveProblem(mode: RobotMode, send: SendMode, thread: Thread, lead: (DeskLead & { robots?: boolean }) | null, line: Line): string | null {
  if (mode !== "live") return "The robot is not live.";
  if (send === "off") return "Pick how texts go first (the apartments admin page).";
  if (!isRealRenter(thread)) return "That is a practice renter.";
  if (line.direction !== "out" || line.kind !== "text") return "Only a text the robot wrote can be approved.";
  if (line.status !== "draft") return line.status === "approved" ? "That one is already approved." : "That text is already dealt with.";
  if (stopped(thread) && !isStopConfirmation(thread, line)) return "They said stop.";
  return leadProblem(thread, lead);
}

/** Null when a text can be thrown away or an approval taken back: waiting, and not in the Mac's hands right now. */
export function dropLiveProblem(thread: Thread, line: Line, now: Date): string | null {
  if (!isRealRenter(thread)) return "That is a practice renter.";
  if (line.direction !== "out" || line.kind !== "text") return "Only a text the robot wrote can be thrown away.";
  if (line.status !== "draft" && line.status !== "approved") return "That text is already dealt with.";
  if (inMacsHands(line, now)) return "Your Mac has that one right now.";
  return null;
}

/** Texts the robot started that really went today (Central). Answers to their own texts are not counted. */
export function sentStartsToday(lines: readonly (Pick<ApartmentRobotMessage, "direction" | "kind" | "status" | "counts" | "createdAt"> & { settledAt?: Date | null })[], now: Date): number {
  const today = centralToday(now);
  return lines.filter((line) => line.direction === "out" && line.kind === "text" && line.counts && line.status === "sent" && centralToday(line.settledAt ?? line.createdAt) === today).length;
}

/**
 * Whether an approved text of a real renter may be handed to the Mac right now. Every rule is checked again at
 * this moment, because an approval, an answer or a heart can be hours old: live and a way of sending picked, a
 * real renter, their form and agreement still on file, never after stop (but for the stop confirmation), not
 * paused, its wait over, 9 AM to 8 PM Central, the approval under 12 hours old, and the day's count not used up.
 * Returns null when it may go, or the reason it stays.
 */
export function holdReason(input: { mode: RobotMode; send: SendMode; thread: Thread; lead: (DeskLead & { robots?: boolean }) | null; line: Line; now: Date; sentStartsToday: number }): string | null {
  const { mode, send, thread, lead, line, now } = input;
  if (mode !== "live") return "The robot is not live.";
  if (send === "off") return "No way of sending is picked.";
  if (!isRealRenter(thread)) return "Not a real renter.";
  if (line.direction !== "out" || line.kind !== "text" || line.status !== "approved") return "Not an approved text.";
  if (now.getTime() - (line.settledAt ?? line.createdAt).getTime() > MAC_APPROVAL_GOOD_FOR_MS) return "The approval is too old.";
  if (inMacsHands(line, now)) return "The Mac has it.";
  const lost = leadProblem(thread, lead);
  if (lost) return lost;
  if (!line.notBefore || line.notBefore.getTime() > now.getTime()) return "Its wait is not over.";
  // The stop confirmation answers their own text, so it goes at any hour and through a pause. Nothing else goes after a stop.
  if (stopped(thread)) return isStopConfirmation(thread, line) ? null : "They said stop.";
  if (thread.paused) return "Paused.";
  if (!withinRobotHours(now)) return "Outside texting hours.";
  if (line.counts && input.sentStartsToday >= ROBOT_MAX_STARTS_PER_DAY) return "Enough texts for one day.";
  return null;
}

/* ── what the Mac says back in live ────────────────────────────────── */

export type MacLiveCall =
  /**
   * `live` is true only from the helper started with --live. Without it nothing is handed out, so a practice helper is never given a real number.
   * `phoneTextAt`: when the Mac last saw a phone text come in (milliseconds), or null when the helper did not say (queue item 31).
   */
  | { do: "next"; live: boolean; phoneTextAt: number | null }
  /**
   * `sent`: ids of texts that left (the Mac's own message record says so). `failed`: ids the Messages app would not
   * take. `held`: ids it was handed and did NOT send because that renter had just written (their text is in
   * `received`). `notLeft`: ids Messages took but its record says did NOT leave (queue item 31). `unsure`: ids
   * Messages took and the record does not say either way. `received`: texts that came in.
   */
  | { do: "report"; sent: number[]; failed: number[]; held: number[]; notLeft: number[]; unsure: number[]; received: MacReceived[] };

const ids = (value: unknown): number[] | null => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAC_REPORT_LIMIT) return null;
  return value.every((item) => Number.isInteger(item) && item > 0) ? Array.from(new Set(value as number[])) : null;
};

/** Reads the helper's call in live. Anything not shaped exactly right is refused whole. "shown" belongs to practice and is refused here. */
export function readMacLiveCall(text: string): MacLiveCall | { error: string } {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { error: "invalid_json" }; }
  if (!json || typeof json !== "object" || Array.isArray(json)) return { error: "invalid_body" };
  const data = json as Record<string, unknown>;
  if (data.do === "next") return { do: "next", live: data.live === true, phoneTextAt: Number.isInteger(data.phoneTextAt) && (data.phoneTextAt as number) > 0 ? (data.phoneTextAt as number) : null };
  if (data.do !== "report") return { error: "unknown_action" };
  if ("shown" in data) return { error: "shown_is_for_practice" };
  const sent = ids(data.sent);
  const failed = ids(data.failed);
  const held = ids(data.held);
  const notLeft = ids(data.notLeft);
  const unsure = ids(data.unsure);
  if (!sent || !failed || !held || !notLeft || !unsure) return { error: "invalid_ids" };
  // One text, one outcome: an id named twice is refused whole.
  const all = [...sent, ...failed, ...held, ...notLeft, ...unsure];
  if (new Set(all).size !== all.length) return { error: "invalid_ids" };
  const list = data.received === undefined ? [] : data.received;
  if (!Array.isArray(list) || list.length > MAC_REPORT_LIMIT) return { error: "invalid_received" };
  const received: MacReceived[] = [];
  for (const item of list) {
    const entry = item as Record<string, unknown> | null;
    if (!entry || typeof entry !== "object" || typeof entry.phoneE164 !== "string" || typeof entry.body !== "string" || typeof entry.ref !== "string") return { error: "invalid_received" };
    if (!/^\+1\d{10}$/.test(entry.phoneE164) || !/^[A-Za-z0-9_\-:.]{6,80}$/.test(entry.ref) || !entry.body.trim() || entry.body.length > 2000) return { error: "invalid_received" };
    received.push({ phoneE164: entry.phoneE164, body: entry.body, ref: entry.ref });
  }
  return { do: "report", sent, failed, held, notLeft, unsure, received };
}

/** How a text's state reads on the Robot tab in live. */
export const LIVE_LINE_LABELS: Record<string, string> = {
  draft: "Waiting for your tap. Not sent.",
  approved: "Approved. Going out from your Mac.",
  sent: "Sent from your phone",
  dropped: "Thrown away. Not sent.",
};
