import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { withinRobotHours } from "./apartmentsRobot";
import { centralToday } from "./apartmentsPayReport";
import type { RobotMode } from "./apartmentsRobotDesk";
import { MAC_APPROVAL_GOOD_FOR_MS } from "./apartmentsRobotMac";
import { isRealRenter, type SendMode } from "./apartmentsRobotSend";

/**
 * Watching the Mac (queue item 20, Dec 29, 2026). The robot's texts leave from the helper on Peter's Mac, and the
 * helper is also the only thing that reads a renter's reply. When the Mac sleeps, restarts or the helper stops,
 * the site keeps writing texts that go nowhere and nobody is told. The main chat, Dec 29: "Worth building here:
 * the site tells Peter when texts are waiting and the Mac has not asked for 30 minutes."
 *
 * Pure functions: this file only decides whether to show Peter a line on the site and what it says. It sends
 * nothing (no text, no email, no push), reaches nothing, and changes nothing. The line never holds a renter's
 * name, number or words, and never a pay figure.
 */

/** The Mac counts as quiet when it has not asked for this long. (The time it last asked is saved at most every five minutes.) */
export const MAC_QUIET_AFTER_MS = 30 * 60 * 1000;

type Thread = Pick<ApartmentRobotThread, "id" | "sandbox" | "phoneE164" | "paused" | "stage" | "optedOutAt">;
type Line = Pick<ApartmentRobotMessage, "threadId" | "direction" | "kind" | "status" | "createdAt"> & { settledAt?: Date | null; notBefore?: Date | null };

const stopped = (thread: Thread) => thread.stage === "stopped" || Boolean(thread.optedOutAt);
/** The one text that may still go to someone who said stop: the confirmation written when they said it (the same rule the hand-out uses). */
const isStopConfirmation = (thread: Thread, line: Pick<Line, "createdAt">) => Boolean(thread.optedOutAt) && line.createdAt.getTime() >= thread.optedOutAt!.getTime();

/**
 * True when this text is ready for the Mac right now: a real renter's text, approved, its wait over, and inside
 * the hours a text may go. A text that is still waiting for its minute, for 9 AM or for Peter's tap is not the
 * Mac's to send yet, so a quiet Mac is not holding it up.
 */
export function dueForMac(thread: Thread, line: Line, now: Date): boolean {
  if (!isRealRenter(thread)) return false;
  if (line.direction !== "out" || line.kind !== "text" || line.status !== "approved") return false;
  // An approval over 12 hours old goes back to waiting for a tap; it is not the Mac's to send.
  if (now.getTime() - (line.settledAt ?? line.createdAt).getTime() > MAC_APPROVAL_GOOD_FOR_MS) return false;
  if (!line.notBefore || line.notBefore.getTime() > now.getTime()) return false;
  // The stop confirmation answers their own text: it goes at any hour and through a pause. Nothing else does.
  if (stopped(thread)) return isStopConfirmation(thread, line);
  if (thread.paused) return false;
  return withinRobotHours(now);
}

/** A real renter's conversation the robot is still in: a reply from them has to be read by the Mac. */
export const robotIsListening = (thread: Thread) => isRealRenter(thread) && !stopped(thread) && !thread.paused && thread.stage !== "with_peter";

export type MacWatch = {
  /** fine: nothing to tell. texts_waiting: texts are ready and the Mac is not taking them. not_listening: nothing is waiting, but replies are not being read. phone: the Mac is asking, but his phone is not passing texts to it (queue item 31). */
  state: "fine" | "texts_waiting" | "not_listening" | "phone";
  /** How many texts are ready for the Mac right now. */
  waiting: number;
  /** Why the Mac counts as quiet; null when it does not. */
  why: "no_key" | "never_asked" | "quiet" | null;
  /** The one line for Peter, or null. No name, no number, no figure. */
  notice: string | null;
};

const FINE: MacWatch = { state: "fine", waiting: 0, why: null, notice: null };

/** "2:14 PM" for today, "Dec 28, 2:14 PM" for another day; Central time. */
export function centralClock(at: Date, now: Date): string {
  const time = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }).format(at);
  if (centralToday(at) === centralToday(now)) return time;
  return `${new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" }).format(at)}, ${time}`;
}

const readSeen = (seenAt: string | Date | null | undefined): Date | null => {
  if (!seenAt) return null;
  const at = seenAt instanceof Date ? seenAt : new Date(seenAt);
  return Number.isFinite(at.getTime()) ? at : null;
};

/**
 * Whether Peter should be told about his Mac. Only in live with a way of sending picked: in practice or off
 * nothing is meant to leave, so a quiet Mac holds nothing up.
 */
export function macWatch(input: {
  mode: RobotMode; send: SendMode;
  /** Whether a key for the Mac is on file, and when the Mac last asked. */
  mac: { connected: boolean; seenAt: string | Date | null };
  threads: readonly Thread[]; lines: readonly Line[]; now: Date;
}): MacWatch {
  const { mode, send, mac, now } = input;
  if (mode !== "live" || send === "off") return FINE;
  const seen = readSeen(mac.seenAt);
  const why: MacWatch["why"] = !mac.connected ? "no_key" : !seen ? "never_asked" : now.getTime() - seen.getTime() >= MAC_QUIET_AFTER_MS ? "quiet" : null;
  if (!why) return FINE;

  const byId = new Map(input.threads.map((thread) => [thread.id, thread]));
  const waiting = input.lines.filter((line) => { const thread = byId.get(line.threadId); return Boolean(thread) && dueForMac(thread!, line, now); }).length;
  const fix = "Check that your Mac is on and awake and its helper is running.";

  if (waiting > 0) {
    const count = waiting === 1 ? "1 text is waiting to go out" : `${waiting} texts are waiting to go out`;
    const notice = why === "no_key" ? `${count}, and your Mac has no key. Nothing can send until its helper is set up.`
      : why === "never_asked" ? `${count}, and your Mac's helper has not asked for ${waiting === 1 ? "it" : "them"} yet. ${fix}`
      : `${count}, and your Mac has not asked since ${centralClock(seen!, now)}. ${fix}`;
    return { state: "texts_waiting", waiting, why, notice };
  }

  // Nothing is waiting, but a renter the robot is talking with may write back, and only the Mac reads replies.
  // Said during texting hours only, so a Mac that sleeps at night does not raise a flag every morning before nine.
  if (!withinRobotHours(now) || !input.threads.some(robotIsListening)) return FINE;
  const notice = why === "no_key" ? "The robot is live, but your Mac has no key. No text can go out and replies from renters are not being read."
    : why === "never_asked" ? `The robot is live, but your Mac's helper has not asked yet. Replies from renters are not being read. ${fix}`
    : `The robot is live, but your Mac has not asked since ${centralClock(seen!, now)}. Replies from renters are not being read. ${fix}`;
  return { state: "not_listening", waiting: 0, why, notice };
}
