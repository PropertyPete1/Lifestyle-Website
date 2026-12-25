import { COMMISSION_SHEET_TAB, SHEET_SYNC_FIRST_MINUTE, isSheetOwner, sheetOwnerNotice } from "../shared/apartmentsSheetSync";
import { commitBulkCommissions } from "./apartmentsBulk";
import { SHEET_SYNC_SETTING, SHEET_SYNC_STATE_SETTING, fetchSheetCsv, lookAtSheet, readSheetSyncState, runDueSheetSync, sheetSyncOn, type SheetLook, type SheetSyncDeps } from "./apartmentsSheetSync";
import { getDb, getSiteSettings, setSiteSetting } from "./db";

/**
 * The live pieces of the daily sheet read: the site's own database and settings, and the real download.
 * Nothing here runs until Peter turns the daily load on at /apartments/admin, or presses a button there.
 */

/** Who the pay history names for a row the sheet's "Confirmed by" leaves blank. */
export const SHEET_SET_BY = "Commission sheet";

export async function sheetSyncIsOn(): Promise<boolean> {
  const [row] = await getSiteSettings([SHEET_SYNC_SETTING]);
  return sheetSyncOn(row?.value);
}

export async function sheetSyncState() {
  const [row] = await getSiteSettings([SHEET_SYNC_STATE_SETTING]);
  return readSheetSyncState(row?.value);
}

function liveDeps(): SheetSyncDeps {
  return {
    fetchCsv: () => fetchSheetCsv(),
    commit: async (csv, dryRun) => {
      const db = await getDb();
      if (!db) throw new Error("no_database");
      // New complexes with an address go live, as they did when the sheet was first loaded (Dec 23, 2026); renters see every complex.
      return commitBulkCommissions(db, { text: csv, defaultMarket: null, confirmed: false, makeLive: true, setBy: { teamId: null, name: SHEET_SET_BY }, via: "sheet", keepAppPay: true, dryRun });
    },
    loadState: sheetSyncState,
    saveState: async (state) => { await setSiteSetting(SHEET_SYNC_STATE_SETTING, JSON.stringify(state)); },
  };
}

/** The round the scheduler's apartments job calls. Counts only reach the log: no name, no pay. */
export async function runDueSheetSyncLive(): Promise<void> {
  const result = await runDueSheetSync({ ...liveDeps(), isOn: sheetSyncIsOn });
  if ("skipped" in result) return;
  console.info(`[apartments-sheet] ${result.status}${result.counts ? `: ${result.counts.rows} rows, ${result.counts.payChanged} pay set, ${result.counts.payCleared} cleared, ${result.counts.created} new, ${result.counts.keptAppPay} kept` : ""}`);
}

/** Peter's buttons: look without changing anything, or load now (force = load even though it was held). */
export async function sheetLookNow(mode: "check" | "load", force = false): Promise<SheetLook> {
  return lookAtSheet(liveDeps(), { mode, force });
}

/** What the owner's screen shows. */
export async function sheetSyncStatus() {
  return { on: await sheetSyncIsOn(), state: await sheetSyncState(), tab: COMMISSION_SHEET_TAB, firstMinute: SHEET_SYNC_FIRST_MINUTE };
}

/** The line at the top of the owner's office when the read needs him. Null for everyone else, and it never throws. */
export async function sheetNoticeFor(email: string | null | undefined): Promise<string | null> {
  if (!isSheetOwner(email)) return null;
  try {
    const rows = await getSiteSettings([SHEET_SYNC_SETTING, SHEET_SYNC_STATE_SETTING]);
    const value = (key: string) => rows.find((row) => row.key === key)?.value;
    return sheetOwnerNotice({ on: sheetSyncOn(value(SHEET_SYNC_SETTING)), state: readSheetSyncState(value(SHEET_SYNC_STATE_SETTING)), now: new Date() });
  } catch { return null; }
}
