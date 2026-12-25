import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { withinRobotHours } from "./apartmentsRobot";
import { isSandboxPhone, type RobotMode } from "./apartmentsRobotDesk";

/**
 * The Mac's side of the texting robot (Dec 24, 2026; queue item 7, part 4): the rules for approving a text,
 * handing it to the helper on Peter's Mac, and taking back what the helper reports.
 *
 * STILL NOTHING CAN SEND A REAL TEXT. This is a rehearsal of the whole path with made-up practice renters only:
 *  - A text can be approved only on a practice renter (a number from the 555-01xx example range nobody has).
 *  - Only those approved practice texts are ever handed to the Mac, and every hand-out says `practice: true`.
 *  - The helper script shows them and reports "shown". It holds no code that opens Messages.
 *  - A real renter's number, name or text never leaves the site through this door, and a text the Mac reports
 *    as received is read only when it is from a practice renter's number.
 * The first real text needs Peter's own go, and code that does not exist yet.
 */

/** Where the hash of the Mac's key is kept (the key itself is shown once and never stored), and when the Mac last asked. */
export const MAC_KEY_SETTING = "apartments.robotMacKeyHash";
export const MAC_SEEN_SETTING = "apartments.robotMacSeenAt";
/** The most texts handed to the Mac in one call. */
export const MAC_HAND_OUT_LIMIT = 5;
/** A text handed out and never reported on is handed out again after this long. */
export const MAC_HAND_OUT_AGAIN_MS = 10 * 60 * 1000;
/** An approval is good for this long. After that the text is too old to go out unread: it goes back to waiting for a tap. */
export const MAC_APPROVAL_GOOD_FOR_MS = 12 * 60 * 60 * 1000;
/** The most of each kind of thing in one report from the Mac. */
export const MAC_REPORT_LIMIT = 50;

type Line = Pick<ApartmentRobotMessage, "direction" | "kind" | "status" | "createdAt" | "settledAt" | "handedAt">;
type Thread = Pick<ApartmentRobotThread, "sandbox" | "phoneE164" | "paused" | "stage" | "optedOutAt">;

const stopped = (thread: Thread) => thread.stage === "stopped" || Boolean(thread.optedOutAt);
/** The one text that may still go to someone who said stop: the confirmation written when they said it. */
const isStopConfirmation = (thread: Thread, line: Line) => Boolean(thread.optedOutAt) && line.createdAt.getTime() >= thread.optedOutAt!.getTime();
/** A practice renter: marked as one AND holding a number from the example range. Both, so a slip in either cannot reach a real phone. */
export const isPracticeRenter = (thread: Pick<Thread, "sandbox" | "phoneE164">) => thread.sandbox && isSandboxPhone(thread.phoneE164);

/** Null when Peter may approve this text for his Mac; otherwise why not, in plain words. */
export function approveProblem(mode: RobotMode, thread: Thread, line: Line): string | null {
  if (mode !== "practice") return "The robot is off.";
  if (line.direction !== "out" || line.kind !== "text") return "Only a text the robot wrote can be approved.";
  if (!isPracticeRenter(thread)) return "A real renter's text cannot be approved yet. Only practice renters, until Peter says go.";
  if (line.status !== "practice") return line.status === "approved" ? "That one is already approved." : "That text is already dealt with.";
  if (stopped(thread) && !isStopConfirmation(thread, line)) return "They said stop.";
  return null;
}

/** Null when this text may be thrown away (practice renters only: a real renter's practice lines are cleared all at once, by the owner). */
export function dropProblem(thread: Thread, line: Line): string | null {
  if (line.direction !== "out" || line.kind !== "text") return "Only a text the robot wrote can be thrown away.";
  if (!isPracticeRenter(thread)) return "Only a practice renter's text can be thrown away here.";
  if (line.status !== "practice" && line.status !== "approved") return "That text is already dealt with.";
  return null;
}

/** Null when an approval can be taken back: approved, and not in the Mac's hands right now. */
export function takeBackProblem(thread: Thread, line: Line, now: Date): string | null {
  if (!isPracticeRenter(thread)) return "Only a practice renter's text can be changed here.";
  if (line.status !== "approved") return "That text is not waiting for your Mac.";
  if (line.handedAt && now.getTime() - line.handedAt.getTime() < MAC_HAND_OUT_AGAIN_MS) return "Your Mac has that one right now.";
  return null;
}

/** True when an approval has sat too long to be used. */
export const approvalRanOut = (line: Line, now: Date) => line.status === "approved" && now.getTime() - (line.settledAt ?? line.createdAt).getTime() > MAC_APPROVAL_GOOD_FOR_MS;

/**
 * Whether an approved text may be handed to the Mac right now. Checked at the moment of the hand-out, not when
 * it was approved: the hours, a stop, and a pause can all have changed since.
 */
export function mayHandOut(mode: RobotMode, thread: Thread, line: Line, now: Date): boolean {
  if (mode !== "practice") return false;
  if (!isPracticeRenter(thread)) return false;
  if (line.direction !== "out" || line.kind !== "text" || line.status !== "approved") return false;
  if (approvalRanOut(line, now)) return false;
  if (line.handedAt && now.getTime() - line.handedAt.getTime() < MAC_HAND_OUT_AGAIN_MS) return false;
  // The stop confirmation answers their own text, so it goes at any hour and through a pause. Nothing else does.
  if (stopped(thread)) return isStopConfirmation(thread, line);
  if (thread.paused) return false;
  return withinRobotHours(now);
}

/* ── what the Mac says back ────────────────────────────────────────── */

export type MacReceived = { phoneE164: string; body: string; ref: string };
export type MacCall =
  | { do: "next" }
  /**
   * `shown`: ids of texts the helper showed (practice; nothing was sent). `failed`: ids it could not show.
   * `received`: texts that came in. There is no "sent" here on purpose: the site does not accept one yet.
   */
  | { do: "report"; shown: number[]; failed: number[]; received: MacReceived[] };

const ids = (value: unknown): number[] | null => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAC_REPORT_LIMIT) return null;
  return value.every((item) => Number.isInteger(item) && item > 0) ? Array.from(new Set(value as number[])) : null;
};

/** Reads the helper's call. Anything not shaped exactly right is refused whole; nothing is guessed. */
export function readMacCall(text: string): MacCall | { error: string } {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { error: "invalid_json" }; }
  if (!json || typeof json !== "object" || Array.isArray(json)) return { error: "invalid_body" };
  const data = json as Record<string, unknown>;
  if (data.do === "next") return { do: "next" };
  if (data.do !== "report") return { error: "unknown_action" };
  if ("sent" in data) return { error: "sent_is_not_accepted_in_practice" };
  const shown = ids(data.shown);
  const failed = ids(data.failed);
  if (!shown || !failed) return { error: "invalid_ids" };
  const list = data.received === undefined ? [] : data.received;
  if (!Array.isArray(list) || list.length > MAC_REPORT_LIMIT) return { error: "invalid_received" };
  const received: MacReceived[] = [];
  for (const item of list) {
    const row = item as Record<string, unknown> | null;
    if (!row || typeof row !== "object" || typeof row.phoneE164 !== "string" || typeof row.body !== "string" || typeof row.ref !== "string") return { error: "invalid_received" };
    if (!/^\+1\d{10}$/.test(row.phoneE164) || !/^[A-Za-z0-9_\-:.]{6,80}$/.test(row.ref) || !row.body.trim() || row.body.length > 2000) return { error: "invalid_received" };
    received.push({ phoneE164: row.phoneE164, body: row.body, ref: row.ref });
  }
  return { do: "report", shown, failed, received };
}

/* ── starting real renters' practice over ──────────────────────────── */

/**
 * What a real renter's conversation is set back to when the practice lines are cleared: as if the robot had
 * never written to them. Their pause stays. A stop is never cleared (none can exist on a real renter while the
 * robot only practises, but the rule is written here so it holds later).
 */
export function wipedThread(now: Date) {
  return {
    stage: "new" as const, lastInAt: null, lastOutAt: null, nudges: 0, listPicks: null, listToken: null, tourCommunityId: null, tourCommunity: null,
    tourEscortOnly: false, tourGuestCardSent: false, tourWhen: null, tourAt: null, waitingOn: null, nextCheckAt: now,
  };
}

/** How a text's state reads on the Robot tab. */
export const MAC_LINE_LABELS: Record<string, string> = {
  practice: "Practice, not sent",
  approved: "Approved. Waiting for your Mac. Not sent.",
  rehearsed: "Shown on your Mac. Not sent.",
  dropped: "Thrown away",
};
