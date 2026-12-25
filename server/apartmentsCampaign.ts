import type { ApartmentSubscriber } from "../drizzle/schema";
import {
  CAMPAIGN_SEND_TAGS, CAMPAIGN_SOURCE, CAMPAIGN_STANDING_TAGS, campaignEmailDue, campaignStanding, fubSaysUnsubscribed, sameTags, standingTags, tidyEmailToken, withoutSendTags,
  type CampaignEmail, type CampaignStanding,
} from "../shared/apartmentsCampaign";
import { fubHeaders } from "./fub";

/**
 * The monthly email hand-off (Dec 24, 2026; queue item 6, P4). The site sends no email. It keeps one contact per
 * outside-agent sign-up in the brokerage's own Follow Up Boss, through the site's stored connection, and sets
 * tags on it: one that says where the person stands (signed up, trial, subscriber, ended, unsubscribed) and,
 * once a month, one that says "send this person's email now". Follow Up Boss sends the email from Peter's work
 * address with the automation he sets up there (the steps are in docs/apartments-monthly-emails.md).
 *
 * Why the monthly tag: a Follow Up Boss action plan is a fixed list of steps that ends. It cannot repeat every
 * month by itself, and no step starts another plan. An automation can start a plan when a tag is ADDED, and a
 * plan step can take a tag off. So the site adds the send tag once a month, the plan sends one email and takes
 * the tag off, and next month the site adds it again.
 *
 * Nothing here runs until Peter turns the hand-off on at /apartments/admin (off by default: the wording has to
 * be approved first). A person who unsubscribes, on our page or with the link Follow Up Boss puts in its
 * emails, never gets a send tag again. Everything that reaches outside comes in through `CampaignDeps`; the
 * tests make no call.
 */

export const CAMPAIGN_HANDOFF_SETTING = "apartments.campaignHandoff";
/** Off unless Peter turned it on. */
export const campaignHandoffOn = (value: string | null | undefined) => value === "on";
const FUB_API = "https://api.followupboss.com/v1";

export type CampaignRow = Pick<ApartmentSubscriber, "id" | "name" | "email" | "phoneE164" | "status" | "periodEndsAt" | "pastDueSince" | "trialStartedAt" | "createdAt" | "emailOptOutAt" | "campaignPersonId" | "campaignTag" | "campaignSyncedAt" | "campaignPulseAt" | "campaignPulseTag">;
export type CampaignChange = Partial<Pick<ApartmentSubscriber, "emailOptOutAt" | "campaignPersonId" | "campaignTag" | "campaignSyncedAt" | "campaignPulseAt" | "campaignPulseTag">>;
export type CampaignDeps = { apiKey: string | null; fetcher?: typeof fetch; update: (id: number, change: CampaignChange) => Promise<void>; now?: () => Date };
export type CampaignOutcome = { result: "no_connection" | "unchanged" | "synced" | "failed"; standing: CampaignStanding; emailAsked: CampaignEmail | null; calls: number };

/** Does this row need a visit to Follow Up Boss: no contact yet, a standing that changed, or a monthly email that is due? */
export function campaignNeedsSync(row: CampaignRow, now: Date = new Date()): boolean {
  return !row.campaignPersonId || row.campaignTag !== CAMPAIGN_STANDING_TAGS[campaignStanding(row, now)] || campaignEmailDue(row, now) !== null;
}

type Person = { id: string; tags: string[] };
const tagsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === "string" && tag.trim() !== "") : []);
const personOf = (value: unknown): Person | null => {
  const row = value as { id?: unknown; tags?: unknown } | null;
  return row && (typeof row.id === "number" || typeof row.id === "string") && /^\d+$/.test(String(row.id)) ? { id: String(row.id), tags: tagsOf(row.tags) } : null;
};

/**
 * One person: makes sure their contact exists, sets the standing tag, and adds the send tag when their monthly
 * email is due. A failure anywhere changes nothing on our row, so the next round tries again.
 */
export async function syncCampaignContact(deps: CampaignDeps, row: CampaignRow): Promise<CampaignOutcome> {
  const now = deps.now?.() ?? new Date();
  let standing = campaignStanding(row, now);
  let due = campaignEmailDue(row, now);
  const out = (result: CampaignOutcome["result"], calls: number, asked: CampaignEmail | null = null): CampaignOutcome => ({ result, standing, emailAsked: asked, calls });
  if (!campaignNeedsSync(row, now)) return out("unchanged", 0);
  if (!deps.apiKey) return out("no_connection", 0);
  const fetcher = deps.fetcher ?? fetch;
  let calls = 0;
  const call = async (method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: unknown }> => {
    calls += 1;
    const res = await fetcher(`${FUB_API}${path}`, { method, headers: fubHeaders(deps.apiKey!), body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12_000) });
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
  };
  try {
    let person: Person | null = null;
    if (row.campaignPersonId && /^\d+$/.test(row.campaignPersonId)) {
      const found = await call("GET", `/people/${row.campaignPersonId}?fields=id,tags`);
      if (found.ok) person = personOf(found.data);
      else if (found.status !== 404) return out("failed", calls);
    }
    if (!person) {
      const found = await call("GET", `/people?${new URLSearchParams({ email: row.email, fields: "id,tags", limit: "1" }).toString()}`);
      if (!found.ok) return out("failed", calls);
      person = personOf(((found.data as { people?: unknown[] }).people ?? [])[0]);
    }
    if (!person) {
      // Made with no tag on purpose: Follow Up Boss does not start an automation for a tag that arrives with a new contact, so the tags go on in the next call.
      const [firstName, ...rest] = row.name.trim().split(/\s+/);
      const made = await call("POST", "/people", { firstName, lastName: rest.join(" "), emails: [{ value: row.email }], phones: [{ value: row.phoneE164 }], source: CAMPAIGN_SOURCE });
      person = made.ok ? personOf(made.data) : null;
      if (!person) return out("failed", calls);
    }
    const change: CampaignChange = { campaignPersonId: person.id, campaignSyncedAt: now };
    // They used the unsubscribe link in one of Follow Up Boss's emails: it stops for good on our side too.
    if (fubSaysUnsubscribed(person.tags) && !row.emailOptOutAt) { change.emailOptOutAt = now; standing = "unsubscribed"; due = null; }
    let tags = standingTags(person.tags, standing);
    // A send tag still on the contact (the plan has not taken it off) would not count as "added" again, so it comes off first.
    if (due) tags = withoutSendTags(tags);
    if (!sameTags(tags, person.tags) && !(await call("PUT", `/people/${person.id}`, { tags })).ok) return out("failed", calls);
    change.campaignTag = CAMPAIGN_STANDING_TAGS[standing];
    if (due) {
      const sendTag = CAMPAIGN_SEND_TAGS[due];
      if (!(await call("PUT", `/people/${person.id}`, { tags: [...tags, sendTag] })).ok) {
        // The standing is right; only the monthly ask failed. Save the standing and ask again next round.
        await deps.update(row.id, change);
        return out("failed", calls);
      }
      change.campaignPulseAt = now;
      change.campaignPulseTag = sendTag;
    }
    await deps.update(row.id, change);
    return out("synced", calls, due);
  } catch { return out("failed", calls); }
}

/** A round over many rows: only the ones that need a visit, a few at a time, so one call of the scheduler never floods Follow Up Boss. */
export async function runCampaignRound(deps: CampaignDeps, rows: CampaignRow[], limit = 5): Promise<{ looked: number; synced: number; failed: number; emailsAsked: number }> {
  const now = deps.now?.() ?? new Date();
  const due = rows.filter((row) => campaignNeedsSync(row, now)).slice(0, Math.max(0, limit));
  const tally = { looked: due.length, synced: 0, failed: 0, emailsAsked: 0 };
  for (const row of due) {
    const outcome = await syncCampaignContact(deps, row);
    if (outcome.result === "synced") tally.synced += 1; else if (outcome.result !== "unchanged") tally.failed += 1;
    if (outcome.emailAsked) tally.emailsAsked += 1;
    // Follow Up Boss is down or the key is gone: stop this round.
    if (outcome.result === "no_connection") break;
  }
  return tally;
}

/* ── unsubscribing ─────────────────────────────────────────────────── */

export type UnsubscribeStore = {
  byEmailToken: (token: string) => Promise<{ id: number; emailOptOutAt: Date | null } | null>;
  byEmail: (email: string) => Promise<{ id: number; emailOptOutAt: Date | null } | null>;
  update: (id: number, change: { emailOptOutAt: Date }) => Promise<void>;
};

/**
 * Stops the monthly email for good, by the token in their own link or by the address typed on the page. No
 * sign-in. Returns the account's id when one was found (so its Follow Up Boss tag can be set), and says nothing
 * to the caller about whether one was.
 */
export async function unsubscribeFromEmail(store: UnsubscribeStore, input: { token?: string | null; email?: string | null }, now: Date = new Date()): Promise<number | null> {
  const token = tidyEmailToken(input.token);
  const email = (input.email ?? "").trim().toLowerCase();
  const row = token ? await store.byEmailToken(token) : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 320 ? await store.byEmail(email) : null;
  if (!row) return null;
  // The first day they asked is kept.
  if (!row.emailOptOutAt) await store.update(row.id, { emailOptOutAt: now });
  return row.id;
}
