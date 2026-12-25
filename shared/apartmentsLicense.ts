/**
 * Is this person a Texas agent with an ACTIVE license? (Dec 24, 2026; queue item 6, P1 and P2.)
 *
 * Peter: "they have to sign up though and have to have an active agent license number, and then they can get a
 * free trial" and "They need an active license to get the free trial as well."
 *
 * The facts come from the Texas Real Estate Commission's own public file, "Broker and Sales Agent License Holder
 * Information", which TREC publishes on the State of Texas open data site (data.texas.gov, dataset s7ft-44qi;
 * linked from TREC's "High Value Data Sets" page, which says the data is updated daily). No sign-in and no key.
 * server/apartmentsLicense.ts does the asking; this file only decides what an answer means. Pure, and tested in
 * server/apartmentsLicense.test.ts with made-up records.
 *
 * Three outcomes matter:
 *  - "active": the number is on file, a person holds it, the state says Active, and the name matches. Goes ahead.
 *  - "inactive", "not_found", "company": no free trial, with a plain message.
 *  - "review": it could not be settled by a machine (the records could not be reached, the name is close but not
 *    the same, a probation status, a word we do not know). The account waits for Peter's OK.
 */

/** One row of TREC's file, as the open data site returns it. Only the fields read here. */
export type TrecRecord = {
  license_type?: string | null;
  license_number?: string | null;
  full_name?: string | null;
  first_name?: string | null;
  middle_name?: string | null;
  last_name?: string | null;
  suffix?: string | null;
  status?: string | null;
  license_expiration_date?: string | null;
};

export type LicenseReviewWhy = "source_down" | "name_close" | "name_different" | "probation" | "unknown_status" | "past_expiration";
export type LicenseVerdict =
  | { kind: "active"; holderName: string; expiresOn: string | null; statusWords: string }
  | { kind: "inactive"; holderName: string; expiresOn: string | null; statusWords: string }
  | { kind: "not_found" }
  | { kind: "company"; holderName: string }
  | { kind: "review"; why: LicenseReviewWhy; holderName: string | null; expiresOn: string | null; statusWords: string | null };

/** How a subscriber's license stands on their row. */
export const LICENSE_STATES = ["unchecked", "active", "review", "approved", "declined", "inactive"] as const;
export type LicenseState = (typeof LICENSE_STATES)[number];

/** Checked again this often once an account exists. */
export const LICENSE_RECHECK_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

const SUFFIXES = new Set(["JR", "SR", "II", "III", "IV", "V"]);
/** A name as capital letters and single spaces: no accents, no punctuation, no "Jr". */
export function nameTokens(value: string | null | undefined): string[] {
  return (value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z\s-]/g, " ").replace(/-/g, " ").split(/\s+/).filter((token) => token && !SUFFIXES.has(token));
}

export type NameMatch = "same" | "close" | "different";
/**
 * Does the name typed at sign-up belong to this license? "same" needs the first and the last name to be equal
 * (a middle name, a suffix, capitals and accents do not count). "close" is the same last name with a first
 * name that could be a short form (Jo / Joanna, or the same first letter), or the same first name with one
 * half of a two-part last name. Anything else is "different". Only "same" goes ahead without a person looking.
 */
export function matchLicenseName(typed: string, record: Pick<TrecRecord, "first_name" | "last_name" | "full_name">): NameMatch {
  const mine = nameTokens(typed);
  if (mine.length < 2) return "different";
  const whole = nameTokens(record.full_name);
  const first = nameTokens(record.first_name)[0] ?? whole[0] ?? "";
  const last = nameTokens(record.last_name).length ? nameTokens(record.last_name) : whole.slice(-1);
  if (!first || !last.length) return "different";
  const myFirst = mine[0];
  const myLast = mine.slice(-last.length);
  const lastSame = myLast.join(" ") === last.join(" ");
  if (myFirst === first && lastSame) return "same";
  const firstClose = myFirst === first || myFirst[0] === first[0] && (myFirst.startsWith(first) || first.startsWith(myFirst) || myFirst.length === 1 || first.length === 1) || myFirst[0] === first[0];
  if (lastSame && firstClose) return "close";
  // The same first name and one half of a two-part last name (a married or a hyphenated name).
  if (myFirst === first && (last.includes(mine[mine.length - 1]) || mine.slice(1).some((token) => last.includes(token)))) return "close";
  return "different";
}

/** "12/31/2028" or "20281231" as 2028-12-31. Null when it is not a day. */
export function trecDay(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  const iso = text.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

const digitsOf = (value: string | null | undefined) => (value ?? "").split("-")[0].replace(/\D/g, "");
const tidy = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
/** A broker company, a partnership or a branch: a license no person signs up with. */
const isCompany = (record: TrecRecord) => /-BB$/i.test(tidy(record.license_number)) || (/compan|corporat|llc|partnership|branch|organization|trust/i.test(tidy(record.license_type)) && !tidy(record.first_name) && !tidy(record.last_name));

type StatusKind = "active" | "inactive" | "probation" | "unknown";
/** TREC's status words, sorted into ours. A word we have not seen is "unknown": a person looks. */
export function trecStatusKind(status: string | null | undefined): StatusKind {
  const words = tidy(status).toLowerCase();
  if (words === "active" || words === "current and active") return "active";
  if (/probation/.test(words)) return /inactive/.test(words) ? "inactive" : "probation";
  if (/inactive|expired|suspend|revok|relinquish|deceased|surrender|denied|cancel/.test(words)) return "inactive";
  return "unknown";
}

/**
 * What TREC's records say about one license number and the name typed with it. `records` is what the open data
 * site returned for that number (null when it could not be reached). `today` is YYYY-MM-DD in Central time.
 */
export function licenseVerdict(license: string, typedName: string, records: TrecRecord[] | null, today: string): LicenseVerdict {
  if (records === null) return { kind: "review", why: "source_down", holderName: null, expiresOn: null, statusWords: null };
  const mine = records.filter((record) => digitsOf(record.license_number) === license.replace(/\D/g, "") && license.replace(/\D/g, "") !== "");
  if (!mine.length) return { kind: "not_found" };
  const people = mine.filter((record) => !isCompany(record));
  if (!people.length) return { kind: "company", holderName: tidy(mine[0].full_name) };
  // Someone who went from sales agent to broker can be on file twice: the active record is the one that counts.
  const rank: Record<StatusKind, number> = { active: 0, probation: 1, unknown: 2, inactive: 3 };
  const record = [...people].sort((a, b) => rank[trecStatusKind(a.status)] - rank[trecStatusKind(b.status)])[0];
  const holderName = tidy(record.full_name) || tidy(`${record.first_name ?? ""} ${record.last_name ?? ""}`);
  const expiresOn = trecDay(record.license_expiration_date);
  const statusWords = tidy(record.status) || "no status";
  const facts = { holderName, expiresOn, statusWords };
  const status = trecStatusKind(record.status);
  if (status === "inactive") return { kind: "inactive", ...facts };
  const name = matchLicenseName(typedName, record);
  if (name !== "same") return { kind: "review", why: name === "close" ? "name_close" : "name_different", ...facts };
  if (status === "probation") return { kind: "review", why: "probation", ...facts };
  if (status === "unknown") return { kind: "review", why: "unknown_status", ...facts };
  if (expiresOn && expiresOn < today) return { kind: "review", why: "past_expiration", ...facts };
  return { kind: "active", ...facts };
}

/** A verdict that stops a sign-up before a code is texted, in plain words. Null when the sign-up goes ahead. */
export function licenseRefusal(license: string, verdict: LicenseVerdict): string | null {
  switch (verdict.kind) {
    case "not_found": return `We could not find license ${license} in the Texas Real Estate Commission's records. Check the number and try again.`;
    case "company": return `License ${license} belongs to a company. Sign up with your own license number.`;
    case "inactive": return `Texas records show license ${license} is not active right now (they say "${verdict.statusWords}"). The free trial is for agents with an active license. Once the Texas Real Estate Commission shows it as active, sign up again.`;
    default: return null;
  }
}

const REVIEW_NOTES: Record<LicenseReviewWhy, string> = {
  source_down: "The state's records could not be reached when they signed up.",
  name_close: "The name is close to the one on the license, but not the same.",
  name_different: "The name is not the one on the license.",
  probation: "The license is active but on probation.",
  unknown_status: "The state gave a status we do not know.",
  past_expiration: "The state says active, but the expiration date on file has passed.",
};

/** What a verdict puts on the subscriber's row. The note is for Peter's "Needs your OK" list: what the records said. */
export function licenseRowFrom(verdict: LicenseVerdict, at: Date): { licenseState: LicenseState; licenseCheckedAt: Date; licenseNote: string | null; licenseHolderName: string | null; licenseExpiresOn: string | null } {
  const on = (holder: string | null, words: string | null, expires: string | null) => [holder ? `On the license: ${holder}.` : null, words ? `Status: ${words}.` : null, expires ? `Expires ${expires}.` : null].filter(Boolean).join(" ");
  switch (verdict.kind) {
    case "active": return { licenseState: "active", licenseCheckedAt: at, licenseNote: on(verdict.holderName, verdict.statusWords, verdict.expiresOn), licenseHolderName: verdict.holderName.slice(0, 190), licenseExpiresOn: verdict.expiresOn };
    case "inactive": return { licenseState: "inactive", licenseCheckedAt: at, licenseNote: on(verdict.holderName, verdict.statusWords, verdict.expiresOn), licenseHolderName: verdict.holderName.slice(0, 190), licenseExpiresOn: verdict.expiresOn };
    case "not_found": return { licenseState: "inactive", licenseCheckedAt: at, licenseNote: "The number is not in the state's records.", licenseHolderName: null, licenseExpiresOn: null };
    case "company": return { licenseState: "inactive", licenseCheckedAt: at, licenseNote: `The number belongs to a company: ${verdict.holderName}.`.slice(0, 300), licenseHolderName: verdict.holderName.slice(0, 190), licenseExpiresOn: null };
    case "review": return { licenseState: "review", licenseCheckedAt: at, licenseNote: `${REVIEW_NOTES[verdict.why]} ${on(verdict.holderName, verdict.statusWords, verdict.expiresOn)}`.trim().slice(0, 300), licenseHolderName: verdict.holderName?.slice(0, 190) ?? null, licenseExpiresOn: verdict.expiresOn };
  }
}

/** The one question the rest of the site asks: has this account a verified active license? The state said so, or Peter did. */
export function licenseVerified(row: { licenseState: LicenseState | null | undefined }): boolean {
  return row.licenseState === "active" || row.licenseState === "approved";
}
/** Accounts that wait for Peter: not settled by the records, gone inactive since, or never checked. */
export function licenseNeedsOwner(row: { licenseState: LicenseState | null | undefined }): boolean {
  return row.licenseState === "review" || row.licenseState === "inactive" || row.licenseState === "unchecked" || row.licenseState == null;
}

/** One plain line for the agent's own account page. */
export function licenseLine(row: { licenseState: LicenseState | null | undefined; licenseNumber: string | null }): string {
  const number = row.licenseNumber ? ` ${row.licenseNumber}` : "";
  switch (row.licenseState) {
    case "active": return `License${number} is active with the Texas Real Estate Commission.`;
    case "approved": return `License${number} is confirmed.`;
    case "declined": return `We could not confirm license${number}, so this account cannot start a trial.`;
    case "inactive": return `Texas records show license${number} is not active. Your trial or the pay numbers open again once it is.`;
    default: return `We are confirming license${number} by hand. You will be able to start your free trial as soon as it is confirmed.`;
  }
}

/**
 * When an account's license is looked up again: never checked, checked over a month ago, or the trial has just
 * turned into a paid month and it has not been checked since. A declined account is left alone.
 */
export function licenseRecheckDue(row: { licenseState: LicenseState | null | undefined; licenseCheckedAt: Date | null; status: string; trialStartedAt: Date | null }, now: Date, trialDays: number): boolean {
  if (row.licenseState === "declined") return false;
  if (!row.licenseCheckedAt) return true;
  // An account that is waiting (the records were down, or the license was not active) is looked up again soon, so it opens by itself once the state's file is right.
  if ((row.licenseState === "review" || row.licenseState === "inactive" || row.licenseState === "unchecked") && now.getTime() - row.licenseCheckedAt.getTime() >= 60 * 60 * 1000) return true;
  if (now.getTime() - row.licenseCheckedAt.getTime() >= LICENSE_RECHECK_DAYS * DAY) return true;
  if (row.status === "active" && row.trialStartedAt) {
    const trialEnd = row.trialStartedAt.getTime() + trialDays * DAY;
    return now.getTime() >= trialEnd && row.licenseCheckedAt.getTime() < trialEnd;
  }
  return false;
}

/**
 * What a later look changes. A verdict that says "inactive" always wins: the pay numbers shut and the account
 * goes on Peter's list. A clean "active" clears a review. Anything unsure (records down, a name that is only
 * close) leaves an account Peter already approved, or one the state already cleared, as it is.
 */
export function licenseRecheckChange(row: { licenseState: LicenseState | null | undefined }, verdict: LicenseVerdict, at: Date): ReturnType<typeof licenseRowFrom> | { licenseCheckedAt: Date } | null {
  if (verdict.kind === "review" && verdict.why === "source_down") return null;
  if (verdict.kind === "active" || verdict.kind === "inactive" || verdict.kind === "not_found" || verdict.kind === "company") return licenseRowFrom(verdict, at);
  // A review verdict on an account that is already cleared: Peter's OK (or the state's earlier answer) stands for a name; a probation or an odd status goes back to him.
  if (licenseVerified(row) && (verdict.why === "name_close" || verdict.why === "name_different") && row.licenseState === "approved") return { licenseCheckedAt: at };
  return licenseRowFrom(verdict, at);
}
