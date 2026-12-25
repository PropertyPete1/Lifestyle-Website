/**
 * The daily read of the commission sheet: the rules (Dec 25, 2026; queue item 8). No network, no database.
 *
 * Peter, Dec 21 2026: "it should be automatically updated, and we can see it automatically once he updates it.
 * Edit gets updated automatically on the site." Dec 23: "ill update commissions monthly".
 *
 * The site itself reads ONE tab of ONE sheet, the Commissions tab of Peter's own file, through the sheet's
 * plain "anyone with the link can view" download. No sign-in, no key, no paid service, nothing typed by hand.
 * It never writes to the sheet. The other tabs are never asked for, and a download that is not the Commissions
 * tab is refused whole (checkSheetHeader).
 *
 * Three rules keep a daily read from doing harm:
 *  1. The newest word wins. Pay an agent typed or reported in the app stays until the sheet's own row changes
 *     (sheetPayDecision). A sheet that has not changed never undoes it.
 *  2. A brake. A read that would take the pay off many complexes, or change most of them at once, or that
 *     came back with half its rows missing, changes NOTHING and waits for Peter (sheetBrake).
 *  3. Off until Peter turns it on, and it can be turned off again.
 */

export const SHEET_SYNC_SETTING = "apartments.sheetSync";
export const SHEET_SYNC_STATE_SETTING = "apartments.sheetSync.state";

/** Peter's file "Apartment Commissions - LDR" and its Commissions tab (the tab's own number, read Dec 25 2026). */
export const COMMISSION_SHEET_ID = "1RkNbuU_7Hp6kLsnTouQGS-u-8UvsR8dBOqyMbhDoIkk";
export const COMMISSION_SHEET_TAB = "Commissions";
export const COMMISSION_SHEET_GID = 869042478;
/** The tab by its number: a tab that is gone answers with an error, never with another tab. */
export const SHEET_EXPORT_URL = `https://docs.google.com/spreadsheets/d/${COMMISSION_SHEET_ID}/export?format=csv&gid=${COMMISSION_SHEET_GID}`;
export const SHEET_MAX_BYTES = 8 * 1024 * 1024;
export const SHEET_MAX_HOPS = 4;

/** Off unless the setting says "on". */
export const sheetSyncOn = (value: string | null | undefined): boolean => value === "on";

/** Only Google's own sheet hosts, only https, no odd port, no name and password in the address. */
export function sheetHostAllowed(address: string): boolean {
  let url: URL;
  try { url = new URL(address); } catch { return false; }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return host === "docs.google.com" || host.endsWith(".googleusercontent.com");
}

const HEADER_MUST_HAVE = ["metro", "complex", "pays locators", "commission %", "complex id"] as const;

/** The first line of a CSV, split on commas with quotes honored, lowercased, punctuation at the end dropped. */
function headerCells(csv: string): string[] {
  const line = csv.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) { if (ch === '"' && line[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === ",") { cells.push(cell); cell = ""; }
    else cell += ch;
  }
  cells.push(cell);
  return cells.map((text) => text.trim().toLowerCase().replace(/[?:]+$/, "").trim());
}

/**
 * Is this download the Commissions tab? Its first line must carry the tab's own column names. Anything else is
 * refused before a single row is read: a sign-in page, another tab, a tab whose first line names another
 * company's data.
 */
export function checkSheetHeader(csv: string): { ok: true } | { ok: false; reason: string } {
  const start = csv.slice(0, 400).trimStart().toLowerCase();
  if (!csv.trim()) return { ok: false, reason: "The sheet came back empty." };
  if (start.startsWith("<!doctype") || start.startsWith("<html")) return { ok: false, reason: "Google sent a web page instead of the sheet. The sheet's sharing must be \"Anyone with the link can view\"." };
  const cells = headerCells(csv);
  if (cells.some((cell) => cell.includes("smart apartment"))) return { ok: false, reason: "That is not the Commissions tab. Nothing was read." };
  const missing = HEADER_MUST_HAVE.filter((name) => !cells.includes(name));
  if (missing.length) return { ok: false, reason: `That is not the Commissions tab: the first row has no "${missing[0]}" column. Nothing was read.` };
  return { ok: true };
}

export type SheetPayRow = { paysLocators: "yes" | "no" | "call_back" | null; percent: number | null; escortPercent: number | null; flat: number | null; bonus: number | null; confirmedOn: string | null; payUnreadable: boolean };

/** What a sheet row says about pay, as one short line. A row that says nothing about pay is "". */
export function sheetPayMark(row: SheetPayRow): string {
  const parts = [row.paysLocators ?? "", row.percent ?? "", row.escortPercent ?? "", row.flat ?? "", row.bonus ?? "", row.confirmedOn ?? "", row.payUnreadable ? "?" : ""];
  return parts.every((part) => part === "") ? "" : parts.join("|").slice(0, 64);
}

export type SheetPayDecision = "apply" | "same" | "keep_app";

/**
 * Whether the sheet's row may change the pay on file.
 *  - seen: what the sheet said about this community at the last look (null = never looked).
 *  - mark: what it says now.
 *  - appSetLast: the newest pay on file was typed or reported in the app, not loaded from a sheet.
 *
 * same      the sheet has not changed since the last look: whatever is on file stays.
 * keep_app  first look, and an agent's own entry is the newest thing known: it stays; the sheet's row is noted.
 * apply     the sheet's row is new or changed: it is the newest word.
 */
export function sheetPayDecision(input: { seen: string | null | undefined; mark: string; appSetLast: boolean }): SheetPayDecision {
  if (input.seen === null || input.seen === undefined) return input.appSetLast ? "keep_app" : "apply";
  return input.seen === input.mark ? "same" : "apply";
}

/** What to store as "seen" after a look, or undefined to leave the column alone (a blank row on a never-looked community stores nothing). */
export function sheetSeenAfter(seen: string | null | undefined, mark: string): string | undefined {
  if (seen === mark) return undefined;
  if ((seen === null || seen === undefined) && mark === "") return undefined;
  return mark;
}

export type SheetCounts = {
  /** Rows the sheet had. */
  rows: number;
  created: number;
  updated: number;
  unchanged: number;
  /** Pay set or changed, new communities included. */
  payChanged: number;
  /** Of those, communities that already had pay and got different pay. */
  payReplaced: number;
  payCleared: number;
  /** Communities whose pay differs from the sheet but was left alone because an agent's entry is newer. */
  keptAppPay: number;
  skipped: number;
  unreadable: number;
  /** Communities with pay on file before this look. */
  onFileWithPay: number;
};

export const BRAKE_MIN_ON_FILE = 10;

/**
 * The brake. Reasons to change nothing and wait for Peter; an empty list means go.
 * lastRows = how many rows the sheet had at the last good load (null = no load yet).
 */
export function sheetBrake(counts: SheetCounts, lastRows: number | null): string[] {
  const reasons: string[] = [];
  if (counts.rows === 0) reasons.push("The sheet had no rows.");
  if (lastRows !== null && lastRows >= 20 && counts.rows < lastRows / 2) reasons.push(`The sheet has ${counts.rows} rows. Last time it had ${lastRows}.`);
  if (counts.onFileWithPay >= BRAKE_MIN_ON_FILE) {
    const clearLimit = Math.max(5, Math.ceil(counts.onFileWithPay * 0.1));
    if (counts.payCleared > clearLimit) reasons.push(`It would take the pay off ${counts.payCleared} of ${counts.onFileWithPay} paying complexes.`);
    const changeLimit = Math.max(25, Math.ceil(counts.onFileWithPay * 0.5));
    if (counts.payReplaced > changeLimit) reasons.push(`It would change the pay at ${counts.payReplaced} of ${counts.onFileWithPay} paying complexes at once.`);
  }
  if (counts.rows >= 20 && counts.unreadable > counts.rows / 2) reasons.push(`${counts.unreadable} of ${counts.rows} rows could not be read.`);
  return reasons;
}

export type SheetSyncStatus = "never" | "loaded" | "held" | "failed";
export type SheetSyncState = {
  /** Central day (YYYY-MM-DD) of the last look. */
  day: string | null;
  /** When that look ended. */
  at: string | null;
  status: SheetSyncStatus;
  /** One plain sentence about the last look. */
  message: string;
  counts: SheetCounts | null;
  /** Why it was held. */
  reasons: string[];
  /** Looks that failed today. */
  tries: number;
  /** Rows at the last good load. */
  lastRows: number | null;
  /** When the last good load ended. */
  loadedAt: string | null;
  /** Up to five rows the sheet's owner can fix ("line 12: ..."). */
  notes: string[];
};

export const NEVER_LOOKED: SheetSyncState = { day: null, at: null, status: "never", message: "It has not looked yet.", counts: null, reasons: [], tries: 0, lastRows: null, loadedAt: null, notes: [] };

/** The stored state, or "never" when there is none or it cannot be read. */
export function readSheetSyncState(value: string | null | undefined): SheetSyncState {
  if (!value) return NEVER_LOOKED;
  try {
    const data = JSON.parse(value) as Partial<SheetSyncState> | null;
    if (!data || typeof data !== "object" || !["never", "loaded", "held", "failed"].includes(String(data.status))) return NEVER_LOOKED;
    return {
      ...NEVER_LOOKED, ...data,
      reasons: Array.isArray(data.reasons) ? data.reasons.filter((item): item is string => typeof item === "string").slice(0, 6) : [],
      notes: Array.isArray(data.notes) ? data.notes.filter((item): item is string => typeof item === "string").slice(0, 5) : [],
      tries: Number.isInteger(data.tries) ? Number(data.tries) : 0,
      lastRows: typeof data.lastRows === "number" ? data.lastRows : null,
    };
  } catch { return NEVER_LOOKED; }
}

/** Central time: the day and the minutes since midnight. */
export function centralClock(now: Date): { day: string; minutes: number } {
  const day = now.toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const [hour, minute] = now.toLocaleTimeString("en-GB", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hour12: false }).split(":").map(Number);
  return { day, minutes: (hour % 24) * 60 + minute };
}

/** The daily look starts at 5:30 AM Central, before the team does. */
export const SHEET_SYNC_FIRST_MINUTE = 5 * 60 + 30;
export const SHEET_SYNC_RETRY_MS = 60 * 60 * 1000;
export const SHEET_SYNC_MAX_TRIES = 4;

/**
 * Is a look due? Once a day, at or after 5:30 AM Central. A look that failed (Google could not be reached) is
 * tried again an hour later, four times a day at most. A held look is not repeated the same day: it waits for Peter.
 */
export function sheetSyncDue(input: { on: boolean; state: SheetSyncState; now: Date }): boolean {
  if (!input.on) return false;
  const clock = centralClock(input.now);
  if (clock.minutes < SHEET_SYNC_FIRST_MINUTE) return false;
  if (input.state.day !== clock.day) return true;
  if (input.state.status !== "failed" || input.state.tries >= SHEET_SYNC_MAX_TRIES) return false;
  const last = input.state.at ? Date.parse(input.state.at) : NaN;
  return !Number.isFinite(last) || input.now.getTime() - last >= SHEET_SYNC_RETRY_MS;
}

/** One sentence for the owner's screen about a load that went through. */
export function loadedMessage(counts: SheetCounts): string {
  const parts: string[] = [];
  if (counts.payChanged) parts.push(`pay set or changed at ${counts.payChanged}`);
  if (counts.payCleared) parts.push(`pay taken off ${counts.payCleared}`);
  if (counts.created) parts.push(`${counts.created} new`);
  if (counts.keptAppPay) parts.push(`${counts.keptAppPay} kept as an agent entered them`);
  const changed = parts.length ? parts.join(", ") : "nothing had changed";
  return `Read ${counts.rows} rows: ${changed}.`;
}

/** The one person who can act on a held or failing read: the owner. */
export const SHEET_OWNER_EMAIL = "peter@lifestyledesignrealty.com";
export const isSheetOwner = (email: string | null | undefined): boolean => (email ?? "").trim().toLowerCase() === SHEET_OWNER_EMAIL;
export const SHEET_STALE_DAYS = 3;

/**
 * One line for the owner at the top of his office when the daily read needs him, or null. Nothing while it is
 * off. No pay figure and no complex name is ever in it.
 */
export function sheetOwnerNotice(input: { on: boolean; state: SheetSyncState; now: Date }): string | null {
  if (!input.on) return null;
  const { state } = input;
  if (state.status === "held") return "This morning's read of your commission sheet was held. Nothing was changed. Open Owner settings to see why.";
  if (state.status === "failed" && state.tries >= SHEET_SYNC_MAX_TRIES) return `Your commission sheet could not be read today. ${state.message}`;
  const last = state.loadedAt ? Date.parse(state.loadedAt) : NaN;
  if (Number.isFinite(last) && input.now.getTime() - last > SHEET_STALE_DAYS * 24 * 60 * 60 * 1000) return `Your commission sheet has not loaded since ${new Date(last).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" })}. Open Owner settings.`;
  return null;
}
