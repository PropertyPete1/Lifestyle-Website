import { officeOpen } from "./apartmentsSubscriberOffice";
import { openCrmKey } from "./apartmentsSecrets";
import type { SubscriberRow } from "./apartmentsSubscribers";
import { fubHeaders } from "./fub";

/**
 * A subscriber's leads go into THEIR OWN Follow Up Boss, with THEIR OWN key (Dec 24, 2026; queue item 6,
 * step 3). Nothing in this file reads the site's key: a renter who writes in through an outside agent's list
 * or form is that agent's client, and never lands in Lifestyle Design Realty's Follow Up Boss.
 *
 * No key connected, a key that no longer opens, or a shut office: nothing is sent anywhere ("skipped"). The
 * lead is still saved on the site, on the subscriber's own Leads tab.
 */

const FUB_API_URL = "https://api.followupboss.com/v1";
const TIMEOUT_MS = 15_000;
export const SUBSCRIBER_LEAD_SOURCE = "Lifestyle Design Locators";
export const SUBSCRIBER_LEAD_TAG = "Apartment Search";

export type SubscriberLead = { name: string; phone: string | null; email: string | null; note: string };
export type SubscriberLeadResult = { status: "synced"; personId: string | null } | { status: "failed"; error: string } | { status: "skipped" };
export type LeadOptions = { secret?: string; fetcher?: typeof fetch; now?: Date };

/** Their key, opened only at the moment of the call. Null when they have none, it no longer opens, or their office is shut. */
function keyFor(sub: SubscriberRow, options: LeadOptions): string | null {
  if (!officeOpen(sub, options.now ?? new Date())) return null;
  if (sub.crmKind !== "follow_up_boss") return null;
  return options.secret === undefined ? openCrmKey(sub.crmKeyCipher) : openCrmKey(sub.crmKeyCipher, options.secret);
}

/** A new renter lead, into the subscriber's Follow Up Boss. What Follow Up Boss answers is never passed on beyond its status number. */
export async function sendSubscriberLead(sub: SubscriberRow, lead: SubscriberLead, options: LeadOptions = {}): Promise<SubscriberLeadResult> {
  const key = keyFor(sub, options);
  if (!key) return { status: "skipped" };
  const [firstName, ...rest] = lead.name.trim().split(/\s+/);
  const body = {
    source: SUBSCRIBER_LEAD_SOURCE, type: "General Inquiry", message: lead.note || undefined,
    person: { firstName, lastName: rest.join(" ") || undefined, emails: lead.email ? [{ value: lead.email }] : undefined, phones: lead.phone ? [{ value: lead.phone }] : undefined, tags: [SUBSCRIBER_LEAD_TAG] },
  };
  try {
    const res = await (options.fetcher ?? fetch)(`${FUB_API_URL}/events`, { method: "POST", headers: fubHeaders(key), body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { status: "failed", error: `Follow Up Boss answered ${res.status}` };
    const data = (await res.json().catch(() => ({}))) as { id?: number | string; personId?: number | string; person?: { id?: number | string } };
    const personId = data?.person?.id ?? data?.personId ?? data?.id;
    return { status: "synced", personId: personId ? String(personId) : null };
  } catch {
    return { status: "failed", error: "Follow Up Boss could not be reached" };
  }
}

/** A line on one of THEIR contacts (a client loved an apartment). The person id is one from their own Follow Up Boss. */
export async function sendSubscriberNote(sub: SubscriberRow, input: { personId: string; subject: string; body: string }, options: LeadOptions = {}): Promise<{ ok: boolean }> {
  const key = keyFor(sub, options);
  if (!key || !/^\d{1,20}$/.test(input.personId)) return { ok: false };
  try {
    const res = await (options.fetcher ?? fetch)(`${FUB_API_URL}/notes`, { method: "POST", headers: fubHeaders(key), body: JSON.stringify({ personId: Number(input.personId), subject: input.subject, body: input.body }), signal: AbortSignal.timeout(TIMEOUT_MS) });
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}
