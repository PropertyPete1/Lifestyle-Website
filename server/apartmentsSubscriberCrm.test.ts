import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ApartmentSubscriber } from "../drizzle/schema";
import { openCrmKey } from "./apartmentsSecrets";
import { checkFubKey, connectSubscriberCrm, disconnectSubscriberCrm, searchSubscriberClients, tidyCrmKey, type CrmDeps, type KeyCheck } from "./apartmentsSubscriberCrm";
import { presentSubscriber, type SubscriberStore } from "./apartmentsSubscribers";
import { searchFubPeopleWithKey } from "./fub";

/* Made-up keys and people only. No call leaves the test. */
const NOW = new Date("2026-12-24T18:00:00Z");
const SECRET = "a-test-server-secret-of-good-length";
const KEY = "fka_madeUpKeyForTests0000000000wxyz";
const inDays = (days: number) => new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000);

function world(options: { check?: KeyCheck; status?: ApartmentSubscriber["status"] } = {}) {
  const row = {
    id: 1, name: "Jo Rivers", email: "jo@example.com", phoneE164: "+15125550142", brokerageName: null, brokerageLicense: null, brokerName: null, brokerPhone: null, brokerEmail: null, brokerAddressLine: null, brokerCityLine: null,
    status: options.status ?? "active", periodEndsAt: inDays(20), pastDueSince: null, billingCustomerId: null, billingSubscriptionId: null, crmKind: "none", crmKeyCipher: null, crmKeyLast4: null, crmConnectedAt: null,
    licenseNumber: "712345", termsAgreedAt: NOW, trialStartedAt: null, licenseState: "active", licenseCheckedAt: NOW, licenseNote: null, licenseHolderName: null, licenseExpiresOn: null, emailOptOutAt: null, emailToken: null, campaignPersonId: null, campaignTag: null, campaignSyncedAt: null, createdAt: NOW, updatedAt: NOW,
  } as ApartmentSubscriber;
  const checked: string[] = [];
  const searched: { key: string; query: string }[] = [];
  const store = { update: async (_id: number, change: Partial<ApartmentSubscriber>) => { Object.assign(row, change); } } as unknown as SubscriberStore;
  const deps: CrmDeps = {
    store, secret: SECRET, now: () => NOW,
    checkKey: async (key) => { checked.push(key); return options.check ?? { ok: true }; },
    searchPeople: async (key, query) => { searched.push({ key, query }); return { ok: true, people: [{ id: "55", name: "Ana Client", email: "ana@example.com", phone: "+15125550199" }] }; },
  };
  return { row, deps, store, checked, searched };
}

describe("connecting their own Follow Up Boss", () => {
  it("checks the key, seals it and keeps only the last four readable", async () => {
    const w = world();
    expect(await connectSubscriberCrm(w.deps, 1, `  ${KEY}\n`)).toEqual({ ok: true, last4: "wxyz" });
    expect(w.checked).toEqual([KEY]);
    expect(w.row).toMatchObject({ crmKind: "follow_up_boss", crmKeyLast4: "wxyz", crmConnectedAt: NOW });
    expect(w.row.crmKeyCipher).not.toContain(KEY);
    expect(openCrmKey(w.row.crmKeyCipher, SECRET)).toBe(KEY);
    // What their browser gets back: connected, the last four, and no key in any form.
    const wire = JSON.stringify(presentSubscriber(w.row, NOW));
    expect(wire).toContain('"last4":"wxyz"');
    expect(wire).not.toContain(KEY);
    expect(wire).not.toContain(w.row.crmKeyCipher!);
  });

  it("never saves a key Follow Up Boss refuses, or one it could not check", async () => {
    const refused = world({ check: { ok: false, reason: "refused" } });
    expect(await connectSubscriberCrm(refused.deps, 1, KEY)).toMatchObject({ ok: false, message: "Follow Up Boss did not accept that key. Copy it again from Admin, API and paste the whole thing." });
    expect(refused.row).toMatchObject({ crmKind: "none", crmKeyCipher: null });
    const down = world({ check: { ok: false, reason: "unreachable" } });
    expect(await connectSubscriberCrm(down.deps, 1, KEY)).toMatchObject({ ok: false, message: "Follow Up Boss could not be reached just now. Nothing was saved. Try again in a minute." });
    expect(down.row.crmKeyCipher).toBeNull();
  });

  it("does not send anything that cannot be a key", async () => {
    const w = world();
    for (const bad of ["", "short", "has spaces in the middle of it 1234567890", "x".repeat(201), "<script>alert(1)</script>aaaaaaaaaaaa"]) {
      expect(tidyCrmKey(bad)).toBeNull();
      expect((await connectSubscriberCrm(w.deps, 1, bad)).ok).toBe(false);
    }
    expect(w.checked).toEqual([]);
  });

  it("disconnecting takes the key off the site", async () => {
    const w = world();
    await connectSubscriberCrm(w.deps, 1, KEY);
    await disconnectSubscriberCrm(w.store, 1);
    expect(w.row).toMatchObject({ crmKind: "none", crmKeyCipher: null, crmKeyLast4: null, crmConnectedAt: null });
    expect(presentSubscriber(w.row, NOW).crm).toEqual({ kind: "none", connected: false, last4: null });
  });

  it("the live check is one read and reads the answer by its status", async () => {
    const calls: { url: string; method?: string }[] = [];
    const answer = (status: number) => (async (url: RequestInfo | URL, init?: RequestInit) => { calls.push({ url: String(url), method: init?.method }); return new Response("{}", { status }); }) as typeof fetch;
    expect(await checkFubKey(KEY, answer(200))).toEqual({ ok: true });
    expect(await checkFubKey(KEY, answer(401))).toEqual({ ok: false, reason: "refused" });
    expect(await checkFubKey(KEY, answer(500))).toEqual({ ok: false, reason: "unreachable" });
    expect(await checkFubKey(KEY, (async () => { throw new Error("offline"); }) as typeof fetch)).toEqual({ ok: false, reason: "unreachable" });
    expect(calls.every((call) => call.method === "GET" && call.url === "https://api.followupboss.com/v1/identity")).toBe(true);
  });
});

describe("a subscriber's client search", () => {
  it("uses their own key and returns their own people", async () => {
    const w = world();
    await connectSubscriberCrm(w.deps, 1, KEY);
    expect(await searchSubscriberClients(w.deps, w.row, "  an ")).toEqual({ ok: true, connected: true, people: [{ id: "55", name: "Ana Client", email: "ana@example.com", phone: "+15125550199" }] });
    expect(w.searched).toEqual([{ key: KEY, query: "an" }]);
  });

  it("with no key connected finds nobody and calls nobody", async () => {
    const w = world();
    expect(await searchSubscriberClients(w.deps, w.row, "ana")).toEqual({ ok: true, connected: false, people: [] });
    expect(w.searched).toEqual([]);
  });

  it("never reaches for the site's own key", async () => {
    const before = process.env.FUB_API_KEY;
    process.env.FUB_API_KEY = "the-sites-own-key-must-never-be-used";
    try {
      const w = world();
      // A sealed key that no longer opens (the server secret changed): refused, not swapped for another key.
      Object.assign(w.row, { crmKind: "follow_up_boss", crmKeyCipher: "v1.broken.broken.broken", crmKeyLast4: "wxyz" });
      expect(await searchSubscriberClients(w.deps, w.row, "ana")).toMatchObject({ ok: false, message: "Your Follow Up Boss key needs to be connected again." });
      expect(w.searched).toEqual([]);
      // The search with a key passed in sends that key and no other.
      const seen: string[] = [];
      const fetcher = (async (_url: RequestInfo | URL, init?: RequestInit) => { seen.push(String((init?.headers as Record<string, string>).Authorization)); return new Response(JSON.stringify({ people: [] }), { status: 200 }); }) as typeof fetch;
      await searchFubPeopleWithKey(KEY, { query: "ana", everyone: true }, fetcher);
      expect(seen).toEqual([`Basic ${Buffer.from(`${KEY}:`).toString("base64")}`]);
      expect((await searchFubPeopleWithKey("", { query: "ana", everyone: true }, fetcher)).ok).toBe(false);
      expect(seen).toHaveLength(1);
      // And the file itself never names the site's key.
      expect(readFileSync(new URL("./apartmentsSubscriberCrm.ts", import.meta.url), "utf8")).not.toContain("FUB_API_KEY");
    } finally {
      if (before === undefined) delete process.env.FUB_API_KEY; else process.env.FUB_API_KEY = before;
    }
  });

  it("is shut when the office is shut", async () => {
    for (const status of ["none", "canceled"] as const) {
      const w = world({ status });
      await connectSubscriberCrm(w.deps, 1, KEY);
      Object.assign(w.row, { periodEndsAt: inDays(-1) });
      expect(await searchSubscriberClients(w.deps, w.row, "ana")).toMatchObject({ ok: false, message: "Your office is not open. Check your subscription." });
      expect(w.searched).toEqual([]);
    }
  });

  it("does not pass on what Follow Up Boss said when it fails", async () => {
    const w = world();
    await connectSubscriberCrm(w.deps, 1, KEY);
    w.deps.searchPeople = async () => ({ ok: false, error: `FUB 500 for ${KEY}` });
    const result = await searchSubscriberClients(w.deps, w.row, "ana");
    expect(result).toEqual({ ok: false, message: "Follow Up Boss did not answer. Try again." });
  });
});
