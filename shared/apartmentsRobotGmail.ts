import { tidyEmail } from "./apartmentsRobotCards";
import { MAC_REPORT_LIMIT } from "./apartmentsRobotMac";
import { MAC_QUIET_AFTER_MS, centralClock } from "./apartmentsRobotWatch";

/**
 * Guest cards leave from Peter's own Gmail (queue item 22, Dec 29, 2026). Peter: "I don't use mail. I use Gmail".
 * This replaces the Mail-app step of item 16: nobody opens, sets up or looks at the Mail app on his Mac.
 *
 * THE SITE STILL SENDS NO EMAIL. A small script that lives in Peter's own Google account (it runs as him, on
 * Google's side, on a timer) asks this site for approved cards and sends each one from his work Gmail. The site
 * only answers: the same kind of keyed door the Mac uses for texts, with its own key that can do nothing but
 * guest cards. Nobody types a password, and nobody ever sees the key: the script makes it, keeps it, and shows
 * only a one-way print of it (the "pairing line"), which is pasted on the owner's page.
 *
 * Pure functions: this file decides and reads. It sends nothing and reaches nothing.
 */

/** The print (SHA-256) of the Gmail sender's key, when it last asked, and the Google account it said it runs as. */
export const GMAIL_KEY_SETTING = "apartments.robotGmailKeyHash";
export const GMAIL_SEEN_SETTING = "apartments.robotGmailSeenAt";
export const GMAIL_AS_SETTING = "apartments.robotGmailAs";

export const GMAIL_PAIR_PREFIX = "ldr-gmail-pair-";
export const GMAIL_KEY_PREFIX = "ldr_gmail_";

export type PairingRead = { ok: true; keyHash: string } | { ok: false; problem: string };

/**
 * Reads the pairing line the script prints at set-up: the prefix and 64 characters. It is a one-way print of the
 * key, so it opens nothing by itself. The key itself is refused in plain words and never stored: it should not
 * leave the script.
 */
export function readPairingLine(text: string | null | undefined): PairingRead {
  const value = (text ?? "").trim();
  if (!value) return { ok: false, problem: "Paste the line the Gmail script printed." };
  if (value.toLowerCase().includes(GMAIL_KEY_PREFIX)) return { ok: false, problem: "That looks like the key itself. The key stays inside the script. Paste the line that starts with ldr-gmail-pair- instead." };
  const found = value.match(/^ldr-gmail-pair-([a-f0-9]{64})$/);
  return found ? { ok: true, keyHash: found[1] } : { ok: false, problem: "That is not the pairing line. It starts with ldr-gmail-pair- and has 64 more characters." };
}

/* ── what the sender may say ───────────────────────────────────────── */

/** Why a card did not go, in the sender's own short words. Anything else it says is read as "error". */
export const GMAIL_FAIL_WHYS = ["quota", "wrong_account", "bad_card", "unfinished", "error"] as const;
export type GmailFailWhy = (typeof GMAIL_FAIL_WHYS)[number];

/** The same reasons in plain words, for the note Peter gets. */
export const GMAIL_FAIL_WORDS: Record<GmailFailWhy, string> = {
  quota: "Gmail's sending limit for the day was reached.",
  wrong_account: "The Gmail script is running under a different Google account than your work email.",
  bad_card: "The Gmail script did not get the card in a shape it would send.",
  unfinished: "A send was started and never finished, so it may or may not have gone. Look in your Gmail's Sent folder before you send it again.",
  error: "Gmail did not take it.",
};

export type GmailCall =
  | { do: "hello"; as: string }
  | { do: "next"; as: string }
  | { do: "report"; as: string; sent: number[]; failed: { id: number; why: GmailFailWhy }[] };

const isId = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;

/**
 * One call from the Gmail sender. Every call says which Google account it runs as (`as`): one plain address.
 * A report names card ids only, never an address or a card's words. A card cannot be both sent and failed.
 */
export function readGmailCall(text: string): GmailCall | { error: string } {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { error: "invalid_json" }; }
  if (!json || typeof json !== "object" || Array.isArray(json)) return { error: "invalid_body" };
  const data = json as Record<string, unknown>;
  const as = typeof data.as === "string" ? tidyEmail(data.as) : null;
  if (!as) return { error: "invalid_account" };
  if (data.do === "hello" || data.do === "next") return { do: data.do, as };
  if (data.do !== "report") return { error: "invalid_call" };
  const sentRaw = data.sent ?? [];
  const failedRaw = data.failed ?? [];
  if (!Array.isArray(sentRaw) || !Array.isArray(failedRaw) || sentRaw.length > MAC_REPORT_LIMIT || failedRaw.length > MAC_REPORT_LIMIT) return { error: "invalid_card_ids" };
  if (!sentRaw.every(isId)) return { error: "invalid_card_ids" };
  const sent = Array.from(new Set(sentRaw as number[]));
  const failed: { id: number; why: GmailFailWhy }[] = [];
  for (const item of failedRaw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { error: "invalid_card_ids" };
    const { id, why } = item as { id?: unknown; why?: unknown };
    if (!isId(id) || sent.includes(id) || failed.some((had) => had.id === id)) return { error: "invalid_card_ids" };
    failed.push({ id, why: (GMAIL_FAIL_WHYS as readonly string[]).includes(String(why)) ? (why as GmailFailWhy) : "error" });
  }
  return { do: "report", as, sent, failed };
}

/* ── when cards are held back ──────────────────────────────────────── */

export type GmailHold = "wrong_account" | "mac_quiet" | null;

const readAt = (value: string | Date | null | undefined): Date | null => {
  if (!value) return null;
  const at = value instanceof Date ? value : new Date(value);
  return Number.isFinite(at.getTime()) ? at : null;
};

/** True when the helper on Peter's Mac has a key and asked within the last 30 minutes, so renters' texts are being read. */
export function macIsReading(mac: { connected: boolean; seenAt: string | Date | null }, now: Date): boolean {
  const seen = readAt(mac.seenAt);
  return mac.connected && seen !== null && now.getTime() - seen.getTime() < MAC_QUIET_AFTER_MS;
}

/**
 * Whether the Gmail sender is handed any card right now, before each card's own rules are checked.
 *  - wrong_account: the script says it runs as someone other than Peter's work address. A card says it is from
 *    him, so it only ever leaves from his own account.
 *  - mac_quiet: a renter's STOP arrives as a text, and only the helper on his Mac reads texts. While the Mac is
 *    not reading, a card could go for someone who has just said stop, so every card waits until it is.
 */
export function gmailHold(input: { as: string; owner: string | null; mac: { connected: boolean; seenAt: string | Date | null }; now: Date }): GmailHold {
  if (!input.owner || input.as.toLowerCase() !== input.owner.toLowerCase()) return "wrong_account";
  if (!macIsReading(input.mac, input.now)) return "mac_quiet";
  return null;
}

/* ── what the owner's page and the Robot tab say ───────────────────── */

export type GmailSender = { paired: boolean; seenAt: string | null; as: string | null };

/** How long the Gmail sender may be silent before Peter is told. It asks every five minutes. */
export const GMAIL_QUIET_AFTER_MS = 30 * 60 * 1000;

/** One sentence on where the Gmail sender stands. No address but his own, no renter, no figure. */
export function gmailSenderLine(sender: GmailSender, owner: string | null, now: Date): string {
  if (!sender.paired) return "Not connected yet. Until it is, an approved card waits and nothing goes.";
  const seen = readAt(sender.seenAt);
  if (!seen) return "Connected. The script has not asked yet; it asks every five minutes.";
  const when = centralClock(seen, now);
  if (sender.as && owner && sender.as.toLowerCase() !== owner.toLowerCase()) return `Connected, but the script runs as ${sender.as}, not ${owner}. No card goes until it runs under your work email.`;
  if (now.getTime() - seen.getTime() >= GMAIL_QUIET_AFTER_MS) return `Connected, but the script has not asked since ${when}. Cards are waiting until it does.`;
  return `Connected. Sending as ${sender.as ?? "your work email"}. Last asked ${when}.`;
}

/**
 * The one line for Peter on the Robot tab when approved cards are not going anywhere, or null. Only said when a
 * card is actually waiting. No renter's name, no address, no figure.
 */
export function gmailCardsNotice(input: { waiting: number; sender: GmailSender; owner: string | null; mac: { connected: boolean; seenAt: string | Date | null }; now: Date }): string | null {
  const { waiting, sender, now } = input;
  if (waiting <= 0) return null;
  const count = waiting === 1 ? "1 guest card is approved and waiting" : `${waiting} guest cards are approved and waiting`;
  if (!sender.paired) return `${count}. Your Gmail is not connected yet, so nothing can go.`;
  const seen = readAt(sender.seenAt);
  if (sender.as && input.owner && sender.as.toLowerCase() !== input.owner.toLowerCase()) return `${count}. The Gmail script runs under a different Google account than your work email, so nothing goes.`;
  if (!seen || now.getTime() - seen.getTime() >= GMAIL_QUIET_AFTER_MS) return `${count}. The Gmail script has not asked ${seen ? `since ${centralClock(seen, now)}` : "yet"}.`;
  if (!macIsReading(input.mac, now)) return `${count}. Cards hold back while your Mac is not reading texts, in case a renter has said stop.`;
  return null;
}
