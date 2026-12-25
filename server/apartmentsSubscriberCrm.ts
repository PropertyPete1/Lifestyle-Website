import { subscriptionAccess } from "../shared/apartmentsSubscription";
import { crmKeyLast4, openCrmKey, sealCrmKey } from "./apartmentsSecrets";
import type { SubscriberRow, SubscriberStore } from "./apartmentsSubscribers";
import { FUB_PEOPLE_SEARCH_MIN, fubHeaders, searchFubPeopleWithKey, type FubPersonMatch } from "./fub";

/**
 * An outside agent's own CRM (Dec 24, 2026; queue item 6, step 5). Follow Up Boss first.
 *
 * The subscriber pastes their own key once. It is checked with one read-only call to their Follow Up Boss,
 * sealed (server/apartmentsSecrets.ts) and saved. After that it is opened only here, at the moment a call to
 * THEIR Follow Up Boss is made. It is never returned to a browser and never logged, and nothing in this file
 * reads the site's own key: a subscriber with no key connected gets nothing, never Peter's contacts.
 */

const FUB_API_URL = "https://api.followupboss.com/v1";
export type KeyCheck = { ok: true } | { ok: false; reason: "refused" | "unreachable" };
export type CrmDeps = {
  store: SubscriberStore;
  /** One read-only call that proves the key works. */
  checkKey: (key: string) => Promise<KeyCheck>;
  searchPeople: (key: string, query: string) => Promise<{ ok: true; people: FubPersonMatch[] } | { ok: false; error: string }>;
  secret?: string;
  now?: () => Date;
};

/** The live check: who does this key belong to? A read, nothing is changed in their account. */
export async function checkFubKey(key: string, fetcher: typeof fetch = fetch): Promise<KeyCheck> {
  try {
    const res = await fetcher(`${FUB_API_URL}/identity`, { method: "GET", headers: fubHeaders(key), signal: AbortSignal.timeout(10_000) });
    if (res.ok) return { ok: true };
    return { ok: false, reason: res.status === 401 || res.status === 403 ? "refused" : "unreachable" };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

export const liveCrmDeps = (store: SubscriberStore): CrmDeps => ({ store, checkKey: (key) => checkFubKey(key), searchPeople: (key, query) => searchFubPeopleWithKey(key, { query, everyone: true }) });

/** A key as pasted: no spaces or line breaks around it. Null when it cannot be a key. */
export function tidyCrmKey(value: string): string | null {
  const key = value.trim();
  return /^[A-Za-z0-9_\-.]{20,200}$/.test(key) ? key : null;
}

export type ConnectResult = { ok: true; last4: string | null } | { ok: false; message: string };

/** Checks the key against their Follow Up Boss, then seals and saves it. A key that does not work is never saved. */
export async function connectSubscriberCrm(deps: CrmDeps, subscriberId: number, pasted: string): Promise<ConnectResult> {
  const key = tidyCrmKey(pasted);
  if (!key) return { ok: false, message: "That does not look like a Follow Up Boss API key. Copy it again from Admin, API in Follow Up Boss and paste the whole thing." };
  const checked = await deps.checkKey(key);
  if (!checked.ok) return { ok: false, message: checked.reason === "refused" ? "Follow Up Boss did not accept that key. Copy it again from Admin, API and paste the whole thing." : "Follow Up Boss could not be reached just now. Nothing was saved. Try again in a minute." };
  let sealed: string;
  try { sealed = deps.secret === undefined ? sealCrmKey(key) : sealCrmKey(key, deps.secret); } catch { return { ok: false, message: "Keys cannot be stored right now. Nothing was saved." }; }
  const last4 = crmKeyLast4(key);
  await deps.store.update(subscriberId, { crmKind: "follow_up_boss", crmKeyCipher: sealed, crmKeyLast4: last4, crmConnectedAt: deps.now?.() ?? new Date() });
  return { ok: true, last4 };
}

/** Takes their key off the site. Nothing is changed in their Follow Up Boss. */
export async function disconnectSubscriberCrm(store: SubscriberStore, subscriberId: number): Promise<void> {
  await store.update(subscriberId, { crmKind: "none", crmKeyCipher: null, crmKeyLast4: null, crmConnectedAt: null });
}

export type ClientSearch = { ok: true; people: FubPersonMatch[]; connected: boolean } | { ok: false; message: string };

/**
 * A subscriber's client search: their own Follow Up Boss, with their own key, and only while their office is
 * open. No key, a key that no longer opens, or a shut office: an empty list. It never falls back to another key.
 */
export async function searchSubscriberClients(deps: Pick<CrmDeps, "searchPeople" | "secret" | "now">, row: SubscriberRow, query: string, now: Date = deps.now?.() ?? new Date()): Promise<ClientSearch> {
  if (!subscriptionAccess({ status: row.status, periodEndsAt: row.periodEndsAt, pastDueSince: row.pastDueSince }, now).open) return { ok: false, message: "Your office is not open. Check your subscription." };
  if (row.crmKind !== "follow_up_boss") return { ok: true, people: [], connected: false };
  const key = deps.secret === undefined ? openCrmKey(row.crmKeyCipher) : openCrmKey(row.crmKeyCipher, deps.secret);
  if (!key) return { ok: false, message: "Your Follow Up Boss key needs to be connected again." };
  const text = query.trim().replace(/\s+/g, " ");
  if (text.length < FUB_PEOPLE_SEARCH_MIN) return { ok: true, people: [], connected: true };
  const found = await deps.searchPeople(key, text);
  // Whatever Follow Up Boss answered is not passed on: an error text could repeat part of a request.
  return found.ok ? { ok: true, people: found.people, connected: true } : { ok: false, message: "Follow Up Boss did not answer. Try again." };
}
