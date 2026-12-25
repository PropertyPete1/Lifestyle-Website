import {
  NEVER_LOOKED, SHEET_EXPORT_URL, SHEET_MAX_BYTES, SHEET_MAX_HOPS, SHEET_SYNC_SETTING, SHEET_SYNC_STATE_SETTING,
  centralClock, checkSheetHeader, loadedMessage, readSheetSyncState, sheetBrake, sheetHostAllowed, sheetSyncDue, sheetSyncOn,
  type SheetCounts, type SheetSyncState,
} from "../shared/apartmentsSheetSync";
import type { BulkCommitResult } from "./apartmentsBulk";

/**
 * The daily read of the commission sheet: fetching it and running one look (Dec 25, 2026; queue item 8).
 *
 * The site downloads the Commissions tab of Peter's own sheet by itself. The sheet is shared "anyone with the
 * link can view", so the download needs no sign-in and no key: one plain GET to Google, nothing sent but the
 * address. The site never writes to the sheet and never asks for another tab.
 *
 * One look = download, make sure it is the Commissions tab, work out what would change WITHOUT writing, put it
 * through the brake, and only then load it. What the rules decide is in shared/apartmentsSheetSync.ts; the
 * loading itself is the same loader the paste box and the keyed door use (server/apartmentsBulk.ts).
 *
 * No test calls Google: the fetcher is handed in.
 */

export type SheetFetch = { ok: true; csv: string } | { ok: false; message: string };

const NOT_SHARED = "Google would not hand over the sheet. Its sharing must be \"Anyone with the link can view\".";
const NOT_REACHED = "Google Sheets could not be reached. It will try again.";

/**
 * Downloads the Commissions tab as CSV. Redirects are followed by hand and only to Google's own sheet hosts;
 * no cookie or key is ever sent; the answer is capped at 8 MB and must be CSV.
 */
export async function fetchSheetCsv(fetcher: typeof fetch = fetch, timeoutMs = 25_000): Promise<SheetFetch> {
  let address = SHEET_EXPORT_URL;
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    for (let hop = 0; hop <= SHEET_MAX_HOPS; hop += 1) {
      if (!sheetHostAllowed(address)) return { ok: false, message: "Google sent the download somewhere unexpected. Nothing was read." };
      const res = await fetcher(address, { method: "GET", redirect: "manual", credentials: "omit", headers: { Accept: "text/csv" }, signal });
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get("location");
        if (!next) return { ok: false, message: NOT_REACHED };
        address = new URL(next, address).toString();
        // A sheet that is not shared sends the reader to the sign-in page. The site never signs in.
        if (/(^|\.)accounts\.google\.com$/i.test(new URL(address).hostname)) return { ok: false, message: NOT_SHARED };
        continue;
      }
      if (res.status === 401 || res.status === 403) return { ok: false, message: NOT_SHARED };
      if (res.status === 400 || res.status === 404) return { ok: false, message: "Google could not find the Commissions tab. Was the tab or the sheet deleted or replaced?" };
      if (!res.ok) return { ok: false, message: NOT_REACHED };
      const type = String(res.headers.get("content-type") ?? "").toLowerCase();
      if (type.includes("text/html")) return { ok: false, message: NOT_SHARED };
      if (Number(res.headers.get("content-length") ?? 0) > SHEET_MAX_BYTES) return { ok: false, message: "The sheet is too big to read. Nothing was read." };
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > SHEET_MAX_BYTES) return { ok: false, message: "The sheet is too big to read. Nothing was read." };
      return { ok: true, csv: bytes.toString("utf8") };
    }
    return { ok: false, message: NOT_REACHED };
  } catch { return { ok: false, message: NOT_REACHED }; }
}

export type SheetSyncDeps = {
  fetchCsv: () => Promise<SheetFetch>;
  /** The loader. dryRun works everything out and writes nothing. */
  commit: (csv: string, dryRun: boolean) => Promise<BulkCommitResult>;
  loadState: () => Promise<SheetSyncState>;
  saveState: (state: SheetSyncState) => Promise<void>;
  now?: () => Date;
};

export function countsOf(result: BulkCommitResult): SheetCounts {
  return { rows: result.rows, created: result.created, updated: result.updated, unchanged: result.unchanged, payChanged: result.payChanged, payReplaced: result.payReplaced, payCleared: result.payCleared, keptAppPay: result.keptAppPay, skipped: result.skipped.length, unreadable: result.errors.length, onFileWithPay: result.onFileWithPay };
}

/** Up to five things the sheet's owner can fix, without any pay figure. */
export function notesOf(result: BulkCommitResult): string[] {
  return [
    ...result.errors.map((item) => `Row ${item.line}: ${item.message}`),
    ...result.skipped.map((item) => `Row ${item.line}, ${item.name}: ${item.reason ?? "skipped"}`),
  ].map((line) => line.slice(0, 200)).slice(0, 5);
}

export type SheetLook = { status: "loaded" | "held" | "failed" | "checked"; message: string; counts: SheetCounts | null; reasons: string[]; notes: string[] };

/**
 * One look at the sheet.
 *  - "check": download and work out what would change. Writes nothing and saves nothing.
 *  - "load":  the same, then loads it unless the brake holds it. force = Peter read the reasons and said load it anyway.
 * It never throws: what went wrong is in the answer, in plain words.
 */
export async function lookAtSheet(deps: SheetSyncDeps, options: { mode: "check" | "load"; force?: boolean }): Promise<SheetLook> {
  const now = deps.now?.() ?? new Date();
  const clock = centralClock(now);
  const before = await deps.loadState().catch(() => NEVER_LOOKED);
  const save = async (look: SheetLook): Promise<SheetLook> => {
    if (options.mode === "check") return look;
    const failed = look.status === "failed";
    await deps.saveState({
      day: clock.day, at: now.toISOString(), status: look.status as SheetSyncState["status"], message: look.message, counts: look.counts, reasons: look.reasons, notes: look.notes,
      tries: failed ? (before.day === clock.day ? before.tries : 0) + 1 : 0,
      lastRows: look.status === "loaded" && look.counts ? look.counts.rows : before.lastRows,
      loadedAt: look.status === "loaded" ? now.toISOString() : before.loadedAt,
    }).catch(() => undefined);
    return look;
  };
  try {
    const fetched = await deps.fetchCsv();
    if (!fetched.ok) return save({ status: "failed", message: fetched.message, counts: null, reasons: [], notes: [] });
    const header = checkSheetHeader(fetched.csv);
    if (!header.ok) return save({ status: "failed", message: header.reason, counts: null, reasons: [], notes: [] });
    const preview = await deps.commit(fetched.csv, true);
    const counts = countsOf(preview);
    const notes = notesOf(preview);
    const reasons = sheetBrake(counts, before.lastRows);
    if (options.mode === "check") return { status: "checked", message: reasons.length ? "It would be held: nothing would change until you say so." : loadedMessage(counts).replace(/^Read/, "It would read"), counts, reasons, notes };
    if (reasons.length && !options.force) return save({ status: "held", message: "Held. Nothing was changed. Look at the sheet, then load it yourself if it is right.", counts, reasons, notes });
    const done = await deps.commit(fetched.csv, false);
    return save({ status: "loaded", message: loadedMessage(countsOf(done)), counts: countsOf(done), reasons: [], notes: notesOf(done) });
  } catch (error) {
    // Never the raw error: a database error can quote a row.
    const tooMany = error instanceof Error && error.message === "too_many_rows";
    return save({ status: "failed", message: tooMany ? "The sheet has more rows than one load takes. Nothing was changed." : "The load did not finish. Nothing was changed. It will try again.", counts: null, reasons: [], notes: [] });
  }
}

let running = false;

/**
 * The daily look, called by the scheduler's existing apartments job (no job of its own). It does nothing while
 * the switch is off, before 5:30 AM Central, or once today's look is done. One look at a time.
 */
export async function runDueSheetSync(deps: SheetSyncDeps & { isOn: () => Promise<boolean> }): Promise<SheetLook | { skipped: "off" | "not_due" | "busy" }> {
  if (running) return { skipped: "busy" };
  running = true;
  try {
    if (!(await deps.isOn())) return { skipped: "off" };
    const now = deps.now?.() ?? new Date();
    if (!sheetSyncDue({ on: true, state: await deps.loadState(), now })) return { skipped: "not_due" };
    return await lookAtSheet(deps, { mode: "load" });
  } catch { return { skipped: "not_due" }; } finally { running = false; }
}

export { SHEET_SYNC_SETTING, SHEET_SYNC_STATE_SETTING, readSheetSyncState, sheetSyncOn };
