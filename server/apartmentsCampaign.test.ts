import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_SEND_TAGS, CAMPAIGN_STANDING_TAGS, UNSUBSCRIBE_DONE, campaignEmailDue, campaignEmailFor, campaignStanding, fubSaysUnsubscribed, isCampaignTag, standingTags, tidyEmailToken, withoutSendTags,
} from "../shared/apartmentsCampaign";
import { SUBSCRIBER_TERMS_TEXT } from "../shared/apartmentsSubscription";
import { campaignHandoffOn, campaignNeedsSync, runCampaignRound, syncCampaignContact, unsubscribeFromEmail, type CampaignChange, type CampaignDeps, type CampaignRow } from "./apartmentsCampaign";

/* Made-up people only. No test here reaches Follow Up Boss or sends anything: every call lands in a made-up one below. */
const NOW = new Date("2026-12-24T18:00:00Z");
const days = (n: number) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000);
const KEY = "fka_madeUpSiteKeyForTests000000";
const person = (over: Partial<CampaignRow> = {}): CampaignRow => ({
  id: 1, name: "Jo Ann Rivers", email: "jo@example.com", phoneE164: "+15125550142", status: "none", periodEndsAt: null, pastDueSince: null, trialStartedAt: null, createdAt: days(-1), emailOptOutAt: null,
  campaignPersonId: null, campaignTag: null, campaignSyncedAt: null, campaignPulseAt: null, campaignPulseTag: null, ...over,
});
const paid = (over: Partial<CampaignRow> = {}) => person({ status: "active", periodEndsAt: days(20), trialStartedAt: days(-17), createdAt: days(-17), ...over });
const trialOver = (over: Partial<CampaignRow> = {}) => person({ status: "trialing", periodEndsAt: days(-1), trialStartedAt: days(-8), createdAt: days(-8), ...over });

/** A made-up Follow Up Boss: contacts by id, every call written down. */
function crm(options: { people?: Array<{ id: number; email: string; tags: string[] }>; failOn?: (method: string, path: string) => boolean } = {}) {
  const people = [...(options.people ?? [])];
  const calls: Array<{ method: string; path: string; body: any; auth: string | null }> = [];
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
  const fetcher = (async (url: string, init?: RequestInit) => {
    const path = url.replace("https://api.followupboss.com/v1", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, path, body, auth: (init?.headers as Record<string, string>)?.Authorization ?? null });
    if (!url.startsWith("https://api.followupboss.com/v1/")) return json(500, {});
    if (options.failOn?.(method, path)) return json(503, {});
    const byId = path.match(/^\/people\/(\d+)/);
    if (method === "GET" && byId) { const found = people.find((item) => item.id === Number(byId[1])); return found ? json(200, found) : json(404, {}); }
    if (method === "GET" && path.startsWith("/people?")) { const email = new URLSearchParams(path.split("?")[1]).get("email"); return json(200, { people: people.filter((item) => item.email === email) }); }
    if (method === "POST" && path === "/people") { const made = { id: 9000 + people.length, email: body.emails[0].value, tags: body.tags ?? [] }; people.push(made); return json(201, made); }
    if (method === "PUT" && byId) { const found = people.find((item) => item.id === Number(byId[1]))!; found.tags = body.tags; return json(200, found); }
    return json(404, {});
  }) as unknown as typeof fetch;
  return { people, calls, fetcher };
}
function world(row: CampaignRow, fub = crm(), apiKey: string | null = KEY) {
  const changes: CampaignChange[] = [];
  const deps: CampaignDeps = { apiKey, fetcher: fub.fetcher, now: () => NOW, update: async (_id, change) => { changes.push(change); Object.assign(row, change); } };
  return { deps, fub, changes, row };
}

describe("where a sign-up stands", () => {
  it("paid is a subscriber, the free trial is a trial, and everything that ran out is ended", () => {
    expect(campaignStanding(paid(), NOW)).toBe("subscriber");
    expect(campaignStanding(person({ status: "past_due", pastDueSince: days(-2), periodEndsAt: days(-2), trialStartedAt: days(-40) }), NOW)).toBe("subscriber");
    expect(campaignStanding(person({ status: "trialing", periodEndsAt: days(3), trialStartedAt: days(-4) }), NOW)).toBe("trial");
    expect(campaignStanding(trialOver(), NOW)).toBe("ended");
    expect(campaignStanding(person({ status: "canceled", periodEndsAt: days(10), trialStartedAt: days(-40) }), NOW)).toBe("ended");
    expect(campaignStanding(person({ status: "canceled", periodEndsAt: days(-10), trialStartedAt: days(-40) }), NOW)).toBe("ended");
    expect(campaignStanding(person({ status: "past_due", pastDueSince: days(-9), periodEndsAt: days(-9), trialStartedAt: days(-40) }), NOW)).toBe("ended");
  });

  it("a sign-up who has not started the trial is left alone for a week, then gets the win-back side", () => {
    expect(campaignStanding(person({ createdAt: days(-6) }), NOW)).toBe("signed_up");
    expect(campaignStanding(person({ createdAt: days(-7) }), NOW)).toBe("ended");
  });

  it("unsubscribed beats everything", () => {
    for (const row of [paid(), trialOver(), person()]) expect(campaignStanding({ ...row, emailOptOutAt: days(-1) }, NOW)).toBe("unsubscribed");
  });

  it("two tracks only: paid gets keep subscribed, ended gets win back, nobody else gets an email", () => {
    expect((["signed_up", "trial", "subscriber", "ended", "unsubscribed"] as const).map(campaignEmailFor)).toEqual([null, null, "keep", "winback", null]);
  });
});

describe("when the monthly email is due", () => {
  const pulsed = (tag: string, ago: number) => ({ campaignPulseAt: days(-ago), campaignPulseTag: tag });
  it("the first time on a track, then every 30 days", () => {
    expect(campaignEmailDue(paid(), NOW)).toBe("keep");
    expect(campaignEmailDue(paid(pulsed(CAMPAIGN_SEND_TAGS.keep, 29)), NOW)).toBeNull();
    expect(campaignEmailDue(paid(pulsed(CAMPAIGN_SEND_TAGS.keep, 30)), NOW)).toBe("keep");
    expect(campaignEmailDue(trialOver(), NOW)).toBe("winback");
    expect(campaignEmailDue(trialOver(pulsed(CAMPAIGN_SEND_TAGS.winback, 5)), NOW)).toBeNull();
    expect(campaignEmailDue(trialOver(pulsed(CAMPAIGN_SEND_TAGS.winback, 31)), NOW)).toBe("winback");
  });

  it("moving from one track to the other does not wait a month", () => {
    // Paid, emailed last week, then canceled: the win-back email is due now.
    expect(campaignEmailDue(person({ status: "canceled", periodEndsAt: days(-1), trialStartedAt: days(-40), ...pulsed(CAMPAIGN_SEND_TAGS.keep, 7) }), NOW)).toBe("winback");
    // Won back: the keep-subscribed email is due.
    expect(campaignEmailDue(paid(pulsed(CAMPAIGN_SEND_TAGS.winback, 3)), NOW)).toBe("keep");
  });

  it("never for someone who unsubscribed, is in the trial or just signed up", () => {
    expect(campaignEmailDue(paid({ emailOptOutAt: days(-1) }), NOW)).toBeNull();
    expect(campaignEmailDue(trialOver({ emailOptOutAt: days(-1) }), NOW)).toBeNull();
    expect(campaignEmailDue(person({ status: "trialing", periodEndsAt: days(3), trialStartedAt: days(-4) }), NOW)).toBeNull();
    expect(campaignEmailDue(person(), NOW)).toBeNull();
  });
});

describe("the tags", () => {
  it("sets one standing tag and leaves every tag that is not ours alone", () => {
    expect(standingTags(["Buyer", "Locator trial", "VIP"], "subscriber")).toEqual(["Buyer", "VIP", "Locator subscriber"]);
    expect(standingTags([], "signed_up")).toEqual(["Locator signed up"]);
    expect(standingTags(["locator SUBSCRIBER", "Locator ended"], "ended")).toEqual(["Locator ended"]);
  });

  it("an unsubscribed contact loses any send tag; anyone else keeps one until Follow Up Boss takes it off", () => {
    expect(standingTags(["Buyer", CAMPAIGN_SEND_TAGS.keep, "Locator subscriber"], "unsubscribed")).toEqual(["Buyer", "Locator unsubscribed"]);
    expect(standingTags([CAMPAIGN_SEND_TAGS.keep, "Locator trial"], "subscriber")).toEqual([CAMPAIGN_SEND_TAGS.keep, "Locator subscriber"]);
    expect(withoutSendTags(["Buyer", CAMPAIGN_SEND_TAGS.keep, CAMPAIGN_SEND_TAGS.winback])).toEqual(["Buyer"]);
  });

  it("knows its own tags, and Follow Up Boss's unsubscribed tag", () => {
    expect([...Object.values(CAMPAIGN_STANDING_TAGS), ...Object.values(CAMPAIGN_SEND_TAGS)].every(isCampaignTag)).toBe(true);
    expect(isCampaignTag("Buyer")).toBe(false);
    expect(fubSaysUnsubscribed(["Buyer", "Unsubscribed"])).toBe(true);
    expect(fubSaysUnsubscribed(["Locator unsubscribed"])).toBe(false);
  });

  it("no tag pitches joining the team or names another company", () => {
    for (const tag of [...Object.values(CAMPAIGN_STANDING_TAGS), ...Object.values(CAMPAIGN_SEND_TAGS)]) expect(tag).toMatch(/^Locator /);
  });
});

describe("the hand-off to the brokerage's own Follow Up Boss", () => {
  it("is off unless Peter turned it on", () => {
    expect([undefined, null, "", "off", "true"].map(campaignHandoffOn)).toEqual([false, false, false, false, false]);
    expect(campaignHandoffOn("on")).toBe(true);
  });

  it("a new sign-up: the contact is made with no tag, then the standing tag goes on. No email is asked for", async () => {
    const w = world(person());
    const outcome = await syncCampaignContact(w.deps, w.row);
    expect(outcome).toEqual({ result: "synced", standing: "signed_up", emailAsked: null, calls: 3 });
    expect(w.fub.calls.map((call) => `${call.method} ${call.path.split("?")[0]}`)).toEqual(["GET /people", "POST /people", "PUT /people/9000"]);
    // Made as a plain contact: name, email, mobile and where it came from. No tag with it, no event, no note, nothing about pay.
    expect(w.fub.calls[1].body).toEqual({ firstName: "Jo", lastName: "Ann Rivers", emails: [{ value: "jo@example.com" }], phones: [{ value: "+15125550142" }], source: "Lifestyle Design Locators sign-up" });
    expect(w.fub.calls[2].body).toEqual({ tags: ["Locator signed up"] });
    expect(w.row).toMatchObject({ campaignPersonId: "9000", campaignTag: "Locator signed up", campaignSyncedAt: NOW, campaignPulseAt: null });
    // Only the site's own stored key is used, and only against Follow Up Boss.
    expect(w.fub.calls.every((call) => call.auth === `Basic ${Buffer.from(`${KEY}:`).toString("base64")}`)).toBe(true);
    // Nothing to do the second time: no call at all.
    expect(await syncCampaignContact(w.deps, w.row)).toMatchObject({ result: "unchanged", calls: 0 });
  });

  it("someone already in Follow Up Boss is found by email and keeps their other tags", async () => {
    const fub = crm({ people: [{ id: 41, email: "jo@example.com", tags: ["Past client"] }] });
    const w = world(person({ status: "trialing", periodEndsAt: days(5), trialStartedAt: days(-2) }), fub);
    expect(await syncCampaignContact(w.deps, w.row)).toMatchObject({ result: "synced", standing: "trial", emailAsked: null });
    expect(fub.people[0].tags).toEqual(["Past client", "Locator trial"]);
    expect(fub.calls.some((call) => call.method === "POST")).toBe(false);
    expect(w.row.campaignPersonId).toBe("41");
  });

  it("paid: the standing changes and the keep-subscribed email is asked for, as a tag added in its own call", async () => {
    const fub = crm({ people: [{ id: 41, email: "jo@example.com", tags: ["Past client", "Locator trial"] }] });
    const w = world(paid({ campaignPersonId: "41", campaignTag: "Locator trial" }), fub);
    expect(await syncCampaignContact(w.deps, w.row)).toEqual({ result: "synced", standing: "subscriber", emailAsked: "keep", calls: 3 });
    const puts = fub.calls.filter((call) => call.method === "PUT").map((call) => call.body.tags);
    expect(puts).toEqual([["Past client", "Locator subscriber"], ["Past client", "Locator subscriber", CAMPAIGN_SEND_TAGS.keep]]);
    expect(w.row).toMatchObject({ campaignTag: "Locator subscriber", campaignPulseAt: NOW, campaignPulseTag: CAMPAIGN_SEND_TAGS.keep });
    // Not again for a month.
    expect(campaignNeedsSync(w.row, days(29))).toBe(false);
    expect(campaignNeedsSync(w.row, days(30))).toBe(true);
  });

  it("a send tag the plan has not taken off yet is taken off first, so adding it counts as new", async () => {
    const fub = crm({ people: [{ id: 41, email: "jo@example.com", tags: ["Locator ended", CAMPAIGN_SEND_TAGS.winback] }] });
    const w = world(trialOver({ campaignPersonId: "41", campaignTag: "Locator ended", campaignPulseAt: days(-31), campaignPulseTag: CAMPAIGN_SEND_TAGS.winback }), fub);
    expect(await syncCampaignContact(w.deps, w.row)).toMatchObject({ result: "synced", emailAsked: "winback" });
    expect(fub.calls.filter((call) => call.method === "PUT").map((call) => call.body.tags)).toEqual([["Locator ended"], ["Locator ended", CAMPAIGN_SEND_TAGS.winback]]);
  });

  it("someone who unsubscribed in Follow Up Boss stops for good here too, and is never asked for again", async () => {
    const fub = crm({ people: [{ id: 41, email: "jo@example.com", tags: ["unsubscribed", "Locator subscriber"] }] });
    const w = world(paid({ campaignPersonId: "41", campaignTag: "Locator subscriber", campaignPulseAt: days(-31), campaignPulseTag: CAMPAIGN_SEND_TAGS.keep }), fub);
    expect(await syncCampaignContact(w.deps, w.row)).toMatchObject({ result: "synced", standing: "unsubscribed", emailAsked: null });
    expect(w.row.emailOptOutAt).toEqual(NOW);
    expect(fub.people[0].tags).toEqual(["unsubscribed", "Locator unsubscribed"]);
    expect(fub.people[0].tags.some((tag) => Object.values(CAMPAIGN_SEND_TAGS).includes(tag as never))).toBe(false);
    for (const later of [days(31), days(400)]) expect(campaignEmailDue(w.row, later)).toBeNull();
  });

  it("someone who unsubscribed on our page loses the send tag and gets none again", async () => {
    const fub = crm({ people: [{ id: 41, email: "jo@example.com", tags: ["Locator ended", CAMPAIGN_SEND_TAGS.winback] }] });
    const w = world(trialOver({ emailOptOutAt: days(-1), campaignPersonId: "41", campaignTag: "Locator ended" }), fub);
    expect(await syncCampaignContact(w.deps, w.row)).toMatchObject({ result: "synced", standing: "unsubscribed", emailAsked: null });
    expect(fub.people[0].tags).toEqual(["Locator unsubscribed"]);
  });

  it("Follow Up Boss down, or no connection: our row is not touched and it is tried again", async () => {
    const down = world(person(), crm({ failOn: () => true }));
    expect(await syncCampaignContact(down.deps, down.row)).toMatchObject({ result: "failed" });
    expect(down.changes).toEqual([]);
    const noKey = world(person(), crm(), null);
    expect(await syncCampaignContact(noKey.deps, noKey.row)).toMatchObject({ result: "no_connection", calls: 0 });
    expect(noKey.fub.calls).toEqual([]);
    // The standing went through but the monthly ask failed: the standing is saved, the ask is still due.
    let puts = 0;
    const half = world(paid(), crm({ people: [{ id: 41, email: "jo@example.com", tags: [] }], failOn: (method) => method === "PUT" && (puts += 1) === 2 }));
    expect(await syncCampaignContact(half.deps, half.row)).toMatchObject({ result: "failed" });
    expect(half.row).toMatchObject({ campaignTag: "Locator subscriber", campaignPulseAt: null });
    expect(campaignEmailDue(half.row, NOW)).toBe("keep");
  });

  it("a round visits only the people who need it, a few at a time", async () => {
    const fub = crm();
    const rows = [1, 2, 3, 4].map((id) => person({ id, email: `agent${id}@example.com` }));
    rows[3] = person({ id: 4, email: "agent4@example.com", campaignPersonId: "77", campaignTag: "Locator signed up" });
    const changes: number[] = [];
    const deps: CampaignDeps = { apiKey: KEY, fetcher: fub.fetcher, now: () => NOW, update: async (id, change) => { changes.push(id); Object.assign(rows.find((row) => row.id === id)!, change); } };
    expect(await runCampaignRound(deps, rows, 2)).toEqual({ looked: 2, synced: 2, failed: 0, emailsAsked: 0 });
    expect(changes).toEqual([1, 2]);
    expect(await runCampaignRound(deps, rows, 5)).toEqual({ looked: 1, synced: 1, failed: 0, emailsAsked: 0 });
    expect(await runCampaignRound(deps, rows, 5)).toEqual({ looked: 0, synced: 0, failed: 0, emailsAsked: 0 });
  });
});

describe("unsubscribing without signing in", () => {
  const TOKEN = "abcDEF123456_-abcDEF123456_-abcd";
  function store() {
    const rows = [{ id: 3, email: "jo@example.com", emailToken: TOKEN, emailOptOutAt: null as Date | null }];
    return { rows, byEmailToken: async (token: string) => rows.find((row) => row.emailToken === token) ?? null, byEmail: async (email: string) => rows.find((row) => row.email === email) ?? null, update: async (id: number, change: { emailOptOutAt: Date }) => { Object.assign(rows.find((row) => row.id === id)!, change); } };
  }
  it("by the token in their link, or by the address typed", async () => {
    const byToken = store();
    expect(await unsubscribeFromEmail(byToken, { token: TOKEN }, NOW)).toBe(3);
    expect(byToken.rows[0].emailOptOutAt).toEqual(NOW);
    const byEmail = store();
    expect(await unsubscribeFromEmail(byEmail, { email: "  JO@Example.com " }, NOW)).toBe(3);
    expect(byEmail.rows[0].emailOptOutAt).toEqual(NOW);
  });
  it("keeps the first day they asked, and changes nothing for a wrong token or an address not on file", async () => {
    const s = store();
    await unsubscribeFromEmail(s, { token: TOKEN }, NOW);
    await unsubscribeFromEmail(s, { email: "jo@example.com" }, days(5));
    expect(s.rows[0].emailOptOutAt).toEqual(NOW);
    const other = store();
    expect(await unsubscribeFromEmail(other, { token: "x".repeat(32) }, NOW)).toBeNull();
    expect(await unsubscribeFromEmail(other, { email: "nobody@example.com" }, NOW)).toBeNull();
    expect(await unsubscribeFromEmail(other, { email: "not an email" }, NOW)).toBeNull();
    expect(await unsubscribeFromEmail(other, {}, NOW)).toBeNull();
    expect(other.rows[0].emailOptOutAt).toBeNull();
  });
  it("reads a token only in its own shape", () => {
    expect(tidyEmailToken(` ${TOKEN} `)).toBe(TOKEN);
    expect([tidyEmailToken("short"), tidyEmailToken("has spaces in the middle of it ok"), tidyEmailToken(null)]).toEqual([null, null, null]);
  });
});

describe("what is promised and where it is wired", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  it("the sign-up tick box says plainly that a monthly email comes, and that they can stop it", () => {
    expect(SUBSCRIBER_TERMS_TEXT).toMatch(/email me about once a month/);
    expect(SUBSCRIBER_TERMS_TEXT).toMatch(/unsubscribe/);
  });
  it("the unsubscribe answer is the same whether or not the address has an account", () => {
    const routes = read("./apartmentsSubscriberRouter.ts");
    const unsubscribe = routes.slice(routes.indexOf("unsubscribe: publicProcedure"), routes.indexOf("stopMonthlyEmail:"));
    expect(unsubscribe).toContain("UNSUBSCRIBE_DONE");
    expect(unsubscribe).not.toMatch(/not found|no account/i);
    expect(UNSUBSCRIBE_DONE).toMatch(/If that address was getting/);
  });
  it("this site still sends no email itself: the hand-off only talks to Follow Up Boss, and only when the owner's switch is on", () => {
    const campaign = read("./apartmentsCampaign.ts") + read("./apartmentsCampaignLive.ts");
    expect(campaign).not.toMatch(/sendEmail|nodemailer|resend|sendgrid|mailgun|smtp/i);
    expect(read("./apartmentsCampaignLive.ts")).toMatch(/if \(!db \|\| !\(await campaignHandoffIsOn\(\)\)\) return null;/);
    expect(read("./apartmentsRouter.ts")).toMatch(/setCampaign: adminProcedure/);
  });
  it("adds no scheduler job", () => {
    expect(read("./registerCron.ts")).not.toMatch(/campaign/i);
  });
});
