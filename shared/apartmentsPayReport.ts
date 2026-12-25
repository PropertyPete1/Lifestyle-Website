/**
 * "Report this pay" (Dec 24, 2026). Peter, Dec 23: 'a "report this pay" button that corrects a complex's pay
 * with a date'. An agent who learns what a community really pays (the office said so, or the check came in
 * different from the pay on file) reports it in a few taps. The report carries the day they learned it, so an
 * older report never writes over newer pay: it is kept in the history instead.
 *
 * Pure rules only. Locator-side: nothing here is ever sent to a renter.
 */

export type PayNumbers = { percent: number | null; escortPercent: number | null; flat: number | null; bonus: number | null };
export type PayReport = PayNumbers & {
  /** The day the agent learned this, YYYY-MM-DD. */
  asOf: string;
  /** The community said it no longer pays locators. */
  stopped: boolean;
  note: string | null;
};

/** A report older than this is too old to trust as today's pay. */
export const PAY_REPORT_MAX_AGE_DAYS = 365;
export const PAY_PERCENT_MAX = 300;
export const PAY_DOLLARS_MAX = 50_000;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 24 * 60 * 60 * 1000;
const isDay = (value: string | null | undefined): value is string => Boolean(value && ISO_DAY.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)));
const dayMs = (value: string) => Date.parse(`${value}T12:00:00Z`);

/** Today in Central time, the office's day: YYYY-MM-DD. */
export function centralToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Whole days from one day to another; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((dayMs(to) - dayMs(from)) / DAY);
}

const whole = (value: number | null, max: number) => value === null || (Number.isInteger(value) && value >= 1 && value <= max);

/** What is wrong with a report, in plain words. Empty when it can be saved. */
export function payReportProblems(report: PayReport, today: string): string[] {
  const problems: string[] = [];
  if (!isDay(report.asOf)) problems.push("Pick the day you learned this.");
  else if (report.asOf > today) problems.push("That day has not come yet.");
  else if (daysBetween(report.asOf, today) > PAY_REPORT_MAX_AGE_DAYS) problems.push("That is over a year old. Call the community and report what they pay now.");
  const hasPay = report.percent !== null || report.escortPercent !== null || report.flat !== null;
  if (report.stopped) {
    if (hasPay || report.bonus !== null) problems.push("Either they stopped paying or they pay this. Not both.");
  } else {
    if (!hasPay) problems.push("Add what they pay: a percent or a flat fee.");
    if (!whole(report.percent, PAY_PERCENT_MAX) || !whole(report.escortPercent, PAY_PERCENT_MAX)) problems.push("Percent is of one month's rent: 100 means a full month.");
    if (!whole(report.flat, PAY_DOLLARS_MAX) || !whole(report.bonus, PAY_DOLLARS_MAX)) problems.push("Dollar amounts are whole dollars.");
  }
  return problems;
}

/** What is on file for a community when a report comes in. */
export type PayOnFile = PayNumbers & { basis: "market_rent" | "net_effective" | "flat" | "unknown"; paysLocators: "yes" | "no" | "call_back" | null; confirmedOn: string | null };

/**
 * The newest word wins. A report dated before the day the pay on file was confirmed is kept in the history
 * and changes nothing; one dated the same day or later becomes the pay on file.
 */
export function payReportApplies(onFile: Pick<PayOnFile, "confirmedOn">, asOf: string): boolean {
  return !(isDay(onFile.confirmedOn) && onFile.confirmedOn > asOf);
}

export type PayReportPlan = {
  /** False: newer pay is already on file, so only the history gets a line. */
  applies: boolean;
  /** The pay on file after the report, when it applies. */
  pay: PayNumbers & { basis: PayOnFile["basis"]; paysLocators: PayOnFile["paysLocators"]; confirmedOn: string };
  /** What changed, one line each ("Send 100% → 75%"). Empty when the report matches what is on file. */
  changes: string[];
};

const pct = (value: number | null) => (value === null ? "none" : `${value}%`);
const usd = (value: number | null) => (value === null ? "none" : `$${value.toLocaleString("en-US")}`);

/** What changes between two sets of pay numbers, in the words on the pay sheet. */
export function payChangeLines(before: PayNumbers, after: PayNumbers): string[] {
  return [
    before.percent !== after.percent ? `Send ${pct(before.percent)} → ${pct(after.percent)}` : null,
    before.escortPercent !== after.escortPercent ? `Escort ${pct(before.escortPercent)} → ${pct(after.escortPercent)}` : null,
    before.flat !== after.flat ? `Flat ${usd(before.flat)} → ${usd(after.flat)}` : null,
    before.bonus !== after.bonus ? `Bonus ${usd(before.bonus)} → ${usd(after.bonus)}` : null,
  ].filter((line): line is string => line !== null);
}

/** Works out what a report does. Call payReportProblems first; this assumes a clean report. */
export function planPayReport(onFile: PayOnFile, report: PayReport): PayReportPlan {
  const numbers: PayNumbers = report.stopped ? { percent: null, escortPercent: null, flat: null, bonus: null } : { percent: report.percent, escortPercent: report.escortPercent, flat: report.flat, bonus: report.bonus };
  const basis: PayOnFile["basis"] = report.stopped ? "unknown" : numbers.flat !== null ? "flat" : onFile.basis === "flat" ? "unknown" : onFile.basis;
  const changes = payChangeLines(onFile, numbers);
  if (report.stopped && onFile.paysLocators !== "no") changes.push("Marked as not paying locators");
  if (!report.stopped && onFile.paysLocators === "no") changes.push("Marked as paying locators again");
  return { applies: payReportApplies(onFile, report.asOf), pay: { ...numbers, basis, paysLocators: report.stopped ? "no" : "yes", confirmedOn: report.asOf }, changes };
}

/**
 * The percent a paid lease worked out to: what came in over one month's rent, to the nearest whole percent.
 * Null when it cannot be worked out or lands outside 1 to 300, so a typo never becomes a suggestion.
 */
export function percentFromLease(rentCents: number | null | undefined, paidCents: number | null | undefined): number | null {
  if (!rentCents || !paidCents || rentCents <= 0 || paidCents <= 0) return null;
  const percent = Math.round((paidCents / rentCents) * 100);
  return percent >= 1 && percent <= PAY_PERCENT_MAX ? percent : null;
}

/** "Dec 20, 2026" for a YYYY-MM-DD day. */
export function dayLabel(value: string | null | undefined, withYear = true): string {
  if (!isDay(value)) return "";
  return new Date(`${value}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
}
