import type { RobotMode } from "./apartmentsRobotDesk";
import type { SendMode } from "./apartmentsRobotSend";
import { centralClock, type MacWatch } from "./apartmentsRobotWatch";

/**
 * Is Peter's phone passing texts to his Mac? (queue item 31, Dec 30, 2026)
 *
 * Found Dec 30: his iPhone stopped passing texts to the Mac after Dec 28. The helper took "Messages accepted the
 * hand-off" as sent, but Messages only writes the failure into its own record afterwards. So a renter's text
 * could read "Sent from your phone" on the site when it never left.
 *
 * Now the helper looks each text up in the Mac's own message record after handing it over and says one of three
 * things: it left, it did NOT leave, or the record does not say. This file holds the site's rules for the second
 * case: a text that did not leave stays approved and is tried again; after two in a row the site holds every
 * other text, tries one every ten minutes, tells Peter in one plain line, and goes on by itself once one leaves.
 *
 * Pure functions. Nothing here sends, calls or writes anything, and the line for Peter holds no renter's name,
 * number or words and no figure.
 */

/** Where the site keeps what it knows about the phone (one small JSON value; no table). */
export const PHONE_SETTING = "apartments.robotPhone";
/** This many texts in a row that did not leave = the phone is not passing texts. */
export const PHONE_FAILS_TO_HOLD = 2;
/** A text that did not leave is tried again after this long. */
export const PHONE_RETRY_MS = 5 * 60 * 1000;
/** While texts are held, one is tried this often to see whether the phone is back. */
export const PHONE_PROBE_EVERY_MS = 10 * 60 * 1000;
/** No phone text seen coming in on the Mac for this long = worth a line, before a lead is lost. */
export const PHONE_SILENT_AFTER_MS = 24 * 60 * 60 * 1000;
/** The Mac's "newest phone text" time is saved again only when it moved by this much (it changes all day). */
export const PHONE_TEXT_SAVE_STEP_MS = 5 * 60 * 1000;

export type PhoneState = {
  /** Texts in a row that the Mac's record says did not leave. Back to 0 the moment one leaves. */
  fails: number;
  /** When the newest of those was reported. */
  failedAt: string | null;
  /** While held: when a text was last handed to the Mac to try. */
  triedAt: string | null;
  /** When the Mac last saw a phone text come in, as its helper reported it. */
  textAt: string | null;
};

export const PHONE_FINE: PhoneState = { fails: 0, failedAt: null, triedAt: null, textAt: null };

const isoOrNull = (value: unknown): string | null => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  return Number.isFinite(new Date(value).getTime()) ? value : null;
};

/** Reads the stored value. Anything unreadable is "all fine": a broken setting never holds texts back. */
export function readPhoneState(value: string | null | undefined): PhoneState {
  if (!value) return PHONE_FINE;
  let data: unknown;
  try { data = JSON.parse(value); } catch { return PHONE_FINE; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return PHONE_FINE;
  const row = data as Record<string, unknown>;
  const fails = Number.isInteger(row.fails) && (row.fails as number) > 0 ? Math.min(row.fails as number, 9999) : 0;
  return { fails, failedAt: fails ? isoOrNull(row.failedAt) : null, triedAt: fails ? isoOrNull(row.triedAt) : null, textAt: isoOrNull(row.textAt) };
}

/** True when the site holds texts back because the phone is not passing them. */
export const phoneHeld = (state: PhoneState) => state.fails >= PHONE_FAILS_TO_HOLD;

/** While held: whether it is time to hand the Mac one text to see if the phone is back. */
export function mayProbe(state: PhoneState, now: Date): boolean {
  if (!phoneHeld(state)) return true;
  const tried = state.triedAt ? new Date(state.triedAt).getTime() : null;
  return tried === null || now.getTime() - tried >= PHONE_PROBE_EVERY_MS;
}

/** How many texts may be handed to the Mac in one call: the usual number, or one try, or none. */
export const phoneHandOutLimit = (state: PhoneState, now: Date, usual: number) => (!phoneHeld(state) ? usual : mayProbe(state, now) ? 1 : 0);

/** The Mac's record says a text did not leave. */
export const afterNotLeft = (state: PhoneState, now: Date): PhoneState => ({ ...state, fails: Math.min(state.fails + 1, 9999), failedAt: now.toISOString() });
/** A text left: whatever was wrong is over. */
export const afterLeft = (state: PhoneState): PhoneState => (state.fails || state.failedAt || state.triedAt ? { ...state, fails: 0, failedAt: null, triedAt: null } : state);
/** A text was handed to the Mac while held. */
export const afterProbe = (state: PhoneState, now: Date): PhoneState => ({ ...state, triedAt: now.toISOString() });

/**
 * The Mac's helper says when a phone text last came in. Null when there is nothing worth saving: no time, a time
 * that cannot be right (before 2020 or more than a day ahead), an older time, or one that barely moved.
 */
export function withPhoneText(state: PhoneState, atMs: number | null, now: Date): PhoneState | null {
  if (atMs === null || !Number.isInteger(atMs) || atMs < Date.UTC(2020, 0, 1) || atMs > now.getTime() + 24 * 60 * 60 * 1000) return null;
  const before = state.textAt ? new Date(state.textAt).getTime() : null;
  if (before !== null && atMs - before < PHONE_TEXT_SAVE_STEP_MS) return null;
  return { ...state, textAt: new Date(atMs).toISOString() };
}

const TURN_IT_ON = "On your iPhone: Settings, Apps, Messages, Text Message Forwarding, turn on this Mac.";

/**
 * The one line for Peter about his phone, or null. Only in live with a way of sending picked. Two cases:
 *  - texts are known not to have left (two in a row): said at any hour, it is a fact;
 *  - nothing has failed, but the Mac has seen no phone text come in for a day: said as what it is, a sign.
 */
export function phoneNotice(input: { mode: RobotMode; send: SendMode; state: PhoneState; now: Date }): string | null {
  const { mode, send, state, now } = input;
  if (mode !== "live" || send === "off") return null;
  if (phoneHeld(state)) return `Your phone is not passing texts to this Mac. ${TURN_IT_ON} The robot's texts are waiting; it tries one every 10 minutes and goes on by itself once one leaves.`;
  const text = state.textAt ? new Date(state.textAt) : null;
  if (text && now.getTime() - text.getTime() >= PHONE_SILENT_AFTER_MS) {
    return `Your Mac has not seen a phone text come in since ${centralClock(text, now)}. If your phone has had texts since then, it is not passing them to this Mac, and the robot cannot text renters or read their replies. ${TURN_IT_ON}`;
  }
  return null;
}

/** The Mac-quiet line (queue item 20) comes first and stays as it is; the phone's line shows only when that one has nothing to say. */
export function watchWithPhone(watch: MacWatch, notice: string | null): MacWatch {
  if (watch.notice || !notice) return watch;
  return { state: "phone", waiting: watch.waiting, why: null, notice };
}
