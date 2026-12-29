import { tidyEmail } from "./apartmentsRobotCards";

/**
 * A community's own leasing email, read from its own page by the daily site reader (queue item 16, Dec 29, 2026).
 * Why: a guest card can only go where a leasing address is on file, and on Dec 26 no paying community had one.
 *
 * Pure rules. The address a PERSON typed (in the office, or in Peter's sheet) always wins: the reader fills the
 * leasing email only where it is blank, and later changes only an address it wrote itself. Which ones it wrote is
 * kept in one site setting (no new column), as a map of community id to the address it last wrote.
 */

export const LEASING_EMAILS_SETTING = "apartments.leasingEmailsRead";
/** The most communities remembered in the setting. Far above the paying list; the oldest ids fall off first. */
export const LEASING_EMAILS_KEPT = 3000;

export type LeasingEmailsRead = Record<string, string>;
export function readLeasingEmails(value: string | null | undefined): LeasingEmailsRead {
  try {
    const parsed: unknown = JSON.parse(value ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: LeasingEmailsRead = {};
    for (const [id, email] of Object.entries(parsed as Record<string, unknown>)) { const tidy = typeof email === "string" ? tidyEmail(email) : null; if (/^\d+$/.test(id) && tidy) out[id] = tidy; }
    return out;
  } catch { return {}; }
}

/**
 * What the reader may write as a community's leasing email after a visit, or null to leave it exactly as it is.
 * It writes when the page gave one plain address AND the leasing email is blank, or still holds the very address
 * the reader wrote before (so a community that changes its address is followed). An address a person typed is
 * never replaced, and a page that gives no address never clears one.
 */
export function leasingEmailToWrite(current: string | null | undefined, wroteBefore: string | undefined, found: string | null | undefined): string | null {
  const next = tidyEmail(found);
  if (!next) return null;
  const now = (current ?? "").trim().toLowerCase();
  if (now === next) return null;
  if (!now) return next;
  return wroteBefore !== undefined && now === wroteBefore ? next : null;
}

/** The setting after the reader wrote an address for one community. */
export function noteLeasingEmail(read: LeasingEmailsRead, communityId: number, email: string): LeasingEmailsRead {
  const next = { ...read, [String(communityId)]: email };
  const ids = Object.keys(next).map(Number).sort((a, b) => a - b);
  for (const id of ids.slice(0, Math.max(0, ids.length - LEASING_EMAILS_KEPT))) delete next[String(id)];
  return next;
}
