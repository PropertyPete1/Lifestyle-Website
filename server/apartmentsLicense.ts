import { LICENSE_RECHECK_DAYS, licenseRecheckChange, licenseVerdict, type LicenseState, type LicenseVerdict, type TrecRecord } from "../shared/apartmentsLicense";

/**
 * Asking the Texas Real Estate Commission's public records about a license number (Dec 24, 2026; queue item 6, P2).
 *
 * The source is TREC's own file "Broker and Sales Agent License Holder Information" on the State of Texas open
 * data site (data.texas.gov, dataset s7ft-44qi). TREC links to it from its "High Value Data Sets" page and
 * says there that the data is updated daily. It is a plain public read: no sign-in, no key, nothing behind a
 * login. Only the license number is sent; the answer's name, status and expiration date are read.
 *
 * An answer is kept in memory for six hours, a failure for one minute, so the same number typed twice does not
 * ask twice. What the answer means is decided in shared/apartmentsLicense.ts. No test calls the real site: the
 * fetcher is handed in.
 */

export const TREC_DATASET_URL = "https://data.texas.gov/resource/s7ft-44qi.json";
export const TREC_SOURCE_NAME = "Texas Real Estate Commission, Broker and Sales Agent License Holder Information (data.texas.gov, dataset s7ft-44qi)";
const KEEP_ANSWER_MS = 6 * 60 * 60 * 1000;
const KEEP_FAILURE_MS = 60 * 1000;
const FIELDS = "license_type,license_number,full_name,first_name,middle_name,last_name,suffix,status,license_expiration_date";

/** The read for one license number. The number is digits only before it goes into the address. */
export function trecQueryUrl(license: string): string | null {
  const digits = license.replace(/\D/g, "");
  if (!/^\d{4,10}$/.test(digits)) return null;
  const params = new URLSearchParams({ $select: FIELDS, $where: `starts_with(license_number, '${digits}-') OR license_number = '${digits}'`, $limit: "20" });
  return `${TREC_DATASET_URL}?${params.toString()}`;
}

/** The records for a number, or null when the site could not be read. An empty list means the number is not on file. */
export async function fetchTrecRecords(license: string, fetcher: typeof fetch = fetch): Promise<TrecRecord[] | null> {
  const url = trecQueryUrl(license);
  if (!url) return [];
  try {
    const res = await fetcher(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (!Array.isArray(data)) return null;
    return data.filter((row): row is TrecRecord => Boolean(row) && typeof row === "object").slice(0, 20);
  } catch { return null; }
}

/** Today's date in Central time, as YYYY-MM-DD. */
export const centralDay = (now: Date) => now.toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

export type LicenseChecker = (license: string, typedName: string) => Promise<LicenseVerdict>;

/** A checker with its own memory. The live one is `checkTrecLicense`; tests make their own with a made-up fetcher. */
export function makeLicenseChecker(options: { fetcher?: typeof fetch; now?: () => Date } = {}): LicenseChecker {
  const kept = new Map<string, { at: number; records: TrecRecord[] | null }>();
  return async (license, typedName) => {
    const now = options.now?.() ?? new Date();
    const digits = license.replace(/\D/g, "");
    const hit = kept.get(digits);
    let records: TrecRecord[] | null;
    if (hit && now.getTime() - hit.at < (hit.records === null ? KEEP_FAILURE_MS : KEEP_ANSWER_MS)) records = hit.records;
    else {
      records = await fetchTrecRecords(digits, options.fetcher ?? fetch);
      if (kept.size > 5_000) kept.clear();
      kept.set(digits, { at: now.getTime(), records });
    }
    return licenseVerdict(digits, typedName, records, centralDay(now));
  };
}

export const checkTrecLicense: LicenseChecker = makeLicenseChecker();

/* ── looking again, for an account that already exists ─────────────── */

export type LicenseRow = { id: number; name: string; licenseNumber: string | null; licenseState: LicenseState | null };
export type LicenseRowStore = { update: (id: number, change: Record<string, unknown>) => Promise<void> };

/**
 * Looks one account's license up again and saves what changed. An account with no license number on file goes to
 * Peter's list. Returns the state it ended in.
 */
export async function recheckLicense(deps: { check: LicenseChecker; store: LicenseRowStore; now?: () => Date }, row: LicenseRow): Promise<LicenseState> {
  const now = deps.now?.() ?? new Date();
  const before = row.licenseState ?? "unchecked";
  if (!row.licenseNumber) {
    if (before === "unchecked") await deps.store.update(row.id, { licenseState: "review", licenseCheckedAt: now, licenseNote: "No license number is on this account." });
    return before === "unchecked" ? "review" : before;
  }
  const verdict = await deps.check(row.licenseNumber, row.name);
  const change = licenseRecheckChange(row, verdict, now);
  if (!change) {
    // The records could not be reached. A never-checked account still goes to Peter's list; anything else waits for the next look.
    if (before === "unchecked") { await deps.store.update(row.id, { licenseState: "review", licenseNote: "The state's records could not be reached. It will be looked up again." }); return "review"; }
    return before;
  }
  await deps.store.update(row.id, change);
  return "licenseState" in change ? change.licenseState : before;
}

export { LICENSE_RECHECK_DAYS };
