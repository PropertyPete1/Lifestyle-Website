import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ApartmentSubscriber, InsertApartmentSubscriber } from "../drizzle/schema";
import { SUBSCRIBER_SESSION_DAYS, signUpProblems, tidyCode } from "../shared/apartmentsSubscription";
import type { LicenseVerdict } from "../shared/apartmentsLicense";
import { sealCrmKey } from "./apartmentsSecrets";
import {
  finishSubscriberCode,
  hashSessionToken,
  licenseDecision,
  presentLicenseCase,
  presentSubscriber,
  saveBrokerProfile,
  signOutSubscriber,
  startSubscriberCode,
  subscriberForToken,
  type SubscriberDeps,
  type SubscriberStore,
} from "./apartmentsSubscribers";

/* Made-up people only. Nothing here sends a text or reaches a database. */
const NOW = new Date("2026-12-24T18:00:00Z");
const CALLER = { ip: "203.0.113.9", deviceHash: "device-1" };
const JO = { name: " Jo  Rivers ", email: "Jo@Example.com", license: "# 712345", agreed: true };
const JO_PHONE = "(512) 555-0142";
const JO_E164 = "+15125550142";
const TEAM_E164 = "+12105550111";

const ACTIVE: LicenseVerdict = { kind: "active", holderName: "JO RIVERS", expiresOn: "2028-01-31", statusWords: "Active" };
function world(options: { license?: LicenseVerdict | ((license: string) => LicenseVerdict); teamPhones?: string[]; sendFails?: "cannot_receive" | "twilio"; sendLimit?: "rate_limited" | "daily_cap"; checksAllowed?: number } = {}) {
  const rows: ApartmentSubscriber[] = [];
  const sessions: { subscriberId: number; tokenHash: string; expiresAt: Date; revokedAt: Date | null }[] = [];
  const sent: string[] = [];
  const licenseLooks: Array<[string, string]> = [];
  const made: number[] = [];
  let checks = 0;
  let tokens = 0;
  const store: SubscriberStore = {
    byId: async (id) => rows.find((row) => row.id === id) ?? null,
    byPhone: async (phone) => rows.find((row) => row.phoneE164 === phone) ?? null,
    byEmail: async (email) => rows.find((row) => row.email === email) ?? null,
    byLicense: async (license) => rows.find((row) => row.licenseNumber === license) ?? null,
    insert: async (values: InsertApartmentSubscriber) => {
      if (rows.some((row) => row.phoneE164 === values.phoneE164 || row.email === values.email || (values.licenseNumber && row.licenseNumber === values.licenseNumber))) throw new Error("Duplicate entry");
      const row = {
        id: rows.length + 1, name: values.name, email: values.email, phoneE164: values.phoneE164, brokerageName: null, brokerageLicense: null, brokerName: null, brokerPhone: null, brokerEmail: null,
        brokerAddressLine: null, brokerCityLine: null, status: values.status ?? "none", periodEndsAt: null, pastDueSince: null, billingCustomerId: null, billingSubscriptionId: null, crmKind: "none", crmKeyCipher: null,
        crmKeyLast4: null, crmConnectedAt: null, licenseNumber: values.licenseNumber ?? null, termsAgreedAt: values.termsAgreedAt ?? null, trialStartedAt: null,
        licenseState: values.licenseState ?? "unchecked", licenseCheckedAt: values.licenseCheckedAt ?? null, licenseNote: values.licenseNote ?? null, licenseHolderName: values.licenseHolderName ?? null, licenseExpiresOn: values.licenseExpiresOn ?? null,
        emailOptOutAt: null, emailToken: values.emailToken ?? null, campaignPersonId: null, campaignTag: null, campaignSyncedAt: null, createdAt: NOW, updatedAt: NOW,
      } as ApartmentSubscriber;
      rows.push(row);
      return row.id;
    },
    update: async (id, change) => { Object.assign(rows.find((row) => row.id === id)!, change); },
    insertSession: async (values) => { sessions.push({ ...values, revokedAt: null }); },
    sessionByHash: async (tokenHash) => sessions.find((session) => session.tokenHash === tokenHash) ?? null,
    revokeSession: async (tokenHash) => { const session = sessions.find((item) => item.tokenHash === tokenHash); if (session) session.revokedAt = NOW; },
  };
  const deps: SubscriberDeps = {
    store,
    checkLicense: async (license, name) => { licenseLooks.push([license, name]); return typeof options.license === "function" ? options.license(license) : options.license ?? ACTIVE; },
    onCreated: (id) => { made.push(id); },
    isTeamPhone: async (phone) => (options.teamPhones ?? [TEAM_E164]).includes(phone),
    reserveSend: async () => (options.sendLimit ? { ok: false, kind: options.sendLimit } : { ok: true }),
    sendCode: async (phone) => { if (options.sendFails) return { ok: false, reason: options.sendFails }; sent.push(phone); return { ok: true }; },
    reserveCheck: async () => { checks += 1; return checks <= (options.checksAllowed ?? 99); },
    checkCode: async (_phone, code) => code === "123456",
    now: () => NOW,
    newToken: () => `session-token-number-${(tokens += 1)}-padding`,
  };
  return { deps, store, rows, sessions, sent, licenseLooks, made };
}

const signUp = (overrides: Partial<typeof JO> = {}, phone = JO_PHONE) => ({ mode: "signup" as const, phone, signUp: { ...JO, ...overrides } });

describe("the sign-up form", () => {
  it("says what is missing in plain words, and nothing when it is complete", () => {
    expect(signUpProblems({ ...JO, phone: JO_PHONE }, true)).toEqual([]);
    expect(signUpProblems({ name: "", email: "nope", phone: "", license: "abc", agreed: false }, false)).toEqual([
      "Add your name.", "Add your email.", "Add your mobile number, with the area code. It has to be a US number that can get a text.", "Add your Texas license number (digits only).", "Tick the box to agree before you sign up.",
    ]);
  });

  it("reads a code typed with spaces or a dash, and refuses anything that is not digits", () => {
    expect(tidyCode("123 456")).toBe("123456");
    expect(tidyCode("123-456")).toBe("123456");
    expect(tidyCode("12a456")).toBeNull();
    expect(tidyCode("")).toBeNull();
  });
});

describe("signing up", () => {
  it("texts a code and saves nothing until the code is right", async () => {
    const w = world();
    expect(await startSubscriberCode(w.deps, signUp(), CALLER)).toEqual({ ok: true, displayPhone: "(512) 555-0142" });
    expect(w.sent).toEqual([JO_E164]);
    expect(w.rows).toHaveLength(0);
    const wrong = await finishSubscriberCode(w.deps, { ...signUp(), code: "000000" }, CALLER);
    expect(wrong).toMatchObject({ ok: false, message: "That code is not right, or it ran out. Check it, or ask for a new one." });
    expect(w.rows).toHaveLength(0);
    expect(w.sessions).toHaveLength(0);
  });

  it("makes the account on the right code: tidied, not subscribed, no trial started, signed in for 30 days", async () => {
    const w = world();
    const done = await finishSubscriberCode(w.deps, { ...signUp(), code: "123 456" }, CALLER);
    expect(done).toMatchObject({ ok: true, created: true, subscriberId: 1 });
    expect(w.rows[0]).toMatchObject({ name: "Jo Rivers", email: "jo@example.com", phoneE164: JO_E164, licenseNumber: "712345", status: "none", trialStartedAt: null, termsAgreedAt: NOW });
    if (!done.ok) throw new Error("expected a session");
    expect(done.expiresAt.getTime() - NOW.getTime()).toBe(SUBSCRIBER_SESSION_DAYS * 24 * 60 * 60 * 1000);
    // Only the hash of the cookie is kept.
    expect(w.sessions[0].tokenHash).toBe(hashSessionToken(done.sessionToken));
    expect(JSON.stringify(w.sessions)).not.toContain(done.sessionToken);
    expect((await subscriberForToken(w.store, done.sessionToken, NOW))?.id).toBe(1);
  });

  it("sends no code when the form is incomplete", async () => {
    const w = world();
    const result = await startSubscriberCode(w.deps, signUp({ license: "", agreed: false }), CALLER);
    expect(result).toMatchObject({ ok: false, message: "Add your Texas license number (digits only).", problems: ["Add your Texas license number (digits only).", "Tick the box to agree before you sign up."] });
    expect((await startSubscriberCode(w.deps, signUp({}, "555-0142"), CALLER)).ok).toBe(false);
    expect((await startSubscriberCode(w.deps, signUp({}, "+44 20 7946 0958"), CALLER)).ok).toBe(false);
    expect(w.sent).toEqual([]);
  });

  it("sends a team member to the team's door", async () => {
    const w = world();
    expect(await startSubscriberCode(w.deps, signUp({}, "210-555-0111"), CALLER)).toMatchObject({ ok: false, goTo: "team" });
    expect(await startSubscriberCode(w.deps, { mode: "signin", phone: "210-555-0111" }, CALLER)).toMatchObject({ ok: false, goTo: "team" });
    expect(await finishSubscriberCode(w.deps, { ...signUp({}, "210-555-0111"), code: "123456" }, CALLER)).toMatchObject({ ok: false, goTo: "team" });
    expect(w.sent).toEqual([]);
    expect(w.rows).toHaveLength(0);
  });

  it("keeps it to one account per person: the same number signs in, the same email on another number is refused", async () => {
    const w = world();
    await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER);
    expect(await startSubscriberCode(w.deps, signUp(), CALLER)).toMatchObject({ ok: false, goTo: "signin", message: "You already have an account with that number. Sign in instead." });
    const otherPhone = await startSubscriberCode(w.deps, signUp({ email: "JO@example.com" }, "512-555-0177"), CALLER);
    expect(otherPhone).toMatchObject({ ok: false, message: "That email is already on an account. Sign in with the mobile number you used for it." });
    expect((await finishSubscriberCode(w.deps, { ...signUp({}, "512-555-0177"), code: "123456" }, CALLER)).ok).toBe(false);
    expect(w.rows).toHaveLength(1);
    expect(w.sent).toEqual([]);
    // A second tap on a sign-up that already went through signs the same person in; it never makes a second account.
    expect(await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER)).toMatchObject({ ok: true, created: false, subscriberId: 1 });
    expect(w.rows).toHaveLength(1);
  });

  it("says so plainly when a code cannot be sent", async () => {
    expect(await startSubscriberCode(world({ sendFails: "cannot_receive" }).deps, signUp(), CALLER)).toMatchObject({ ok: false, message: "That number cannot get a text. Use a mobile number." });
    expect(await startSubscriberCode(world({ sendFails: "twilio" }).deps, signUp(), CALLER)).toMatchObject({ ok: false, message: "The code did not send. Try again in a minute." });
    const limited = world({ sendLimit: "rate_limited" });
    expect(await startSubscriberCode(limited.deps, signUp(), CALLER)).toMatchObject({ ok: false, message: "Too many codes were sent to that number. Wait an hour and try again." });
    expect(limited.sent).toEqual([]);
    const capped = world({ sendLimit: "daily_cap" });
    expect((await startSubscriberCode(capped.deps, signUp(), CALLER)).ok).toBe(false);
    expect(capped.sent).toEqual([]);
  });
});

describe("the license check at sign-up (an active Texas license is needed for the free trial)", () => {
  it("an active license with the same name goes ahead, and the row says the state confirmed it", async () => {
    const w = world();
    expect((await startSubscriberCode(w.deps, signUp(), CALLER)).ok).toBe(true);
    // The number is looked up as digits, with the name as typed and tidied.
    expect(w.licenseLooks[0]).toEqual(["712345", "Jo Rivers"]);
    await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER);
    expect(w.rows[0]).toMatchObject({ licenseState: "active", licenseCheckedAt: NOW, licenseHolderName: "JO RIVERS", licenseExpiresOn: "2028-01-31" });
    expect(w.rows[0].emailToken).toMatch(/^[A-Za-z0-9_-]{30,}$/);
    expect(presentSubscriber(w.rows[0], NOW).license).toEqual({ state: "active", verified: true, line: "License 712345 is active with the Texas Real Estate Commission." });
    expect(w.made).toEqual([1]);
  });

  it("not active, not on file or a company's: no code is texted, no account is made, and the message is plain", async () => {
    const cases: Array<[LicenseVerdict, RegExp]> = [
      [{ kind: "inactive", holderName: "JO RIVERS", expiresOn: "2025-01-31", statusWords: "Expired more than 6 months" }, /is not active right now \(they say "Expired more than 6 months"\)/],
      [{ kind: "not_found" }, /could not find license 712345 in the Texas Real Estate Commission's records/],
      [{ kind: "company", holderName: "RIVERS REALTY LLC" }, /belongs to a company/],
    ];
    for (const [license, message] of cases) {
      const w = world({ license });
      const start = await startSubscriberCode(w.deps, signUp(), CALLER);
      expect(start.ok).toBe(false);
      if (!start.ok) expect(start.message).toMatch(message);
      expect((await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER)).ok).toBe(false);
      expect([w.sent, w.rows, w.sessions, w.made]).toEqual([[], [], [], []]);
    }
  });

  it("when a machine cannot settle it, the account is made but waits for the owner's OK", async () => {
    for (const why of ["source_down", "name_close", "name_different", "probation", "unknown_status", "past_expiration"] as const) {
      const w = world({ license: { kind: "review", why, holderName: why === "source_down" ? null : "JOANNA RIVERS", expiresOn: null, statusWords: why === "source_down" ? null : "Active" } });
      expect((await startSubscriberCode(w.deps, signUp(), CALLER)).ok).toBe(true);
      expect((await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER)).ok).toBe(true);
      expect(w.rows[0].licenseState).toBe("review");
      const shown = presentSubscriber(w.rows[0], NOW);
      expect(shown.license).toMatchObject({ state: "review", verified: false });
      expect(shown.license.line).toMatch(/confirming license 712345 by hand/);
      expect(presentLicenseCase(w.rows[0])).toMatchObject({ id: 1, name: "Jo Rivers", licenseNumber: "712345", state: "review" });
    }
  });

  it("one account, and one free trial, per license number", async () => {
    const w = world();
    await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER);
    const again = await startSubscriberCode(w.deps, signUp({ name: "Jo Rivers", email: "second@example.com" }, "512-555-0177"), CALLER);
    expect(again).toMatchObject({ ok: false, goTo: "signin", message: "That license number is already on an account. Sign in with the mobile number you used for it." });
    expect((await finishSubscriberCode(w.deps, { ...signUp({ email: "second@example.com" }, "512-555-0177"), code: "123456" }, CALLER)).ok).toBe(false);
    expect(w.rows).toHaveLength(1);
    expect(w.sent).toEqual([]);
  });

  it("Peter's answer: approve opens it, decline keeps it shut", () => {
    expect(licenseDecision(true, NOW)).toEqual({ licenseState: "approved", licenseCheckedAt: NOW });
    expect(licenseDecision(false, NOW)).toEqual({ licenseState: "declined", licenseCheckedAt: NOW });
  });

  it("a sign-in never looks a license up", async () => {
    const w = world();
    await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER);
    const looks = w.licenseLooks.length;
    await startSubscriberCode(w.deps, { mode: "signin", phone: JO_PHONE }, CALLER);
    await finishSubscriberCode(w.deps, { mode: "signin", phone: JO_PHONE, code: "123456" }, CALLER);
    expect(w.licenseLooks.length).toBe(looks);
  });
});

describe("signing in", () => {
  it("texts a code to a number with an account and signs it in", async () => {
    const w = world();
    await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER);
    expect(await startSubscriberCode(w.deps, { mode: "signin", phone: "5125550142" }, CALLER)).toEqual({ ok: true, displayPhone: "(512) 555-0142" });
    const done = await finishSubscriberCode(w.deps, { mode: "signin", phone: "5125550142", code: "123456" }, CALLER);
    expect(done).toMatchObject({ ok: true, created: false, subscriberId: 1 });
    expect(w.rows).toHaveLength(1);
  });

  it("sends nothing to a number with no account, and never makes one from a sign-in", async () => {
    const w = world();
    expect(await startSubscriberCode(w.deps, { mode: "signin", phone: JO_PHONE }, CALLER)).toMatchObject({ ok: false, goTo: "signup", message: "No account uses that number yet. Sign up first." });
    expect((await finishSubscriberCode(w.deps, { mode: "signin", phone: JO_PHONE, code: "123456" }, CALLER)).ok).toBe(false);
    expect(w.sent).toEqual([]);
    expect(w.rows).toHaveLength(0);
    expect(w.sessions).toHaveLength(0);
  });

  it("stops after too many tries at a code, even a right one", async () => {
    const w = world({ checksAllowed: 2 });
    await finishSubscriberCode(w.deps, { ...signUp(), code: "000000" }, CALLER);
    await finishSubscriberCode(w.deps, { ...signUp(), code: "000001" }, CALLER);
    expect(await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER)).toMatchObject({ ok: false, message: "Too many tries. Wait an hour, then ask for a new code." });
    expect(w.rows).toHaveLength(0);
  });

  it("a session ends when it runs out or is signed out; a made-up cookie opens nothing", async () => {
    const w = world();
    const done = await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER);
    if (!done.ok) throw new Error("expected a session");
    const dayAfter = new Date(done.expiresAt.getTime() + 1);
    expect(await subscriberForToken(w.store, done.sessionToken, dayAfter)).toBeNull();
    expect(await subscriberForToken(w.store, "x".repeat(43), NOW)).toBeNull();
    expect(await subscriberForToken(w.store, "", NOW)).toBeNull();
    expect(await subscriberForToken(w.store, null, NOW)).toBeNull();
    await signOutSubscriber(w.store, done.sessionToken);
    expect(await subscriberForToken(w.store, done.sessionToken, NOW)).toBeNull();
  });
});

describe("what a subscriber's browser receives", () => {
  it("their own account, and never the sealed CRM key, the payment ids or the row id", async () => {
    const w = world();
    await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER);
    const secret = "a-test-server-secret-of-good-length";
    const cipher = sealCrmKey("fka_made_up_key_for_tests_9876", secret);
    Object.assign(w.rows[0], { id: 7341, crmKind: "follow_up_boss", crmKeyCipher: cipher, crmKeyLast4: "9876", billingCustomerId: "cus_madeUp123", billingSubscriptionId: "sub_madeUp456" });
    const shown = presentSubscriber(w.rows[0], NOW);
    expect(shown).toMatchObject({ name: "Jo Rivers", firstName: "Jo", email: "jo@example.com", phoneDisplay: "(512) 555-0142", licenseNumber: "712345", status: "none", trialAvailable: true, crm: { kind: "follow_up_boss", connected: true, last4: "9876" } });
    expect(shown.access).toMatchObject({ open: false, reason: "not_subscribed" });
    expect(shown.plan).toEqual({ priceLabel: "$19.99", every: "month", trialDays: 7 });
    const wire = JSON.stringify(shown);
    for (const hidden of [cipher, "fka_made_up_key_for_tests", "cus_madeUp123", "sub_madeUp456", "7341", "crmKeyCipher", "billingCustomerId", "billingSubscriptionId", w.rows[0].emailToken!, "emailToken", "licenseNote", "campaign"]) expect(wire).not.toContain(hidden);
  });

  it("offers the free trial once", async () => {
    const w = world();
    await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER);
    expect(presentSubscriber(w.rows[0], NOW).trialAvailable).toBe(true);
    Object.assign(w.rows[0], { trialStartedAt: NOW, status: "canceled", periodEndsAt: new Date(NOW.getTime() - 1000) });
    const after = presentSubscriber(w.rows[0], NOW);
    expect(after.trialAvailable).toBe(false);
    expect(after.access).toMatchObject({ open: false, reason: "ended" });
  });
});

describe("My brokerage", () => {
  it("saves what was typed, tidied, and says what is still missing", async () => {
    const w = world();
    await finishSubscriberCode(w.deps, { ...signUp(), code: "123456" }, CALLER);
    const partial = await saveBrokerProfile(w.store, 1, { brokerageName: " Hill Country  Homes ", brokerageLicense: "", brokerName: "", brokerPhone: "", brokerEmail: "", addressLine: "", cityLine: "" });
    expect(partial.problems.length).toBe(5);
    expect(w.rows[0]).toMatchObject({ brokerageName: "Hill Country Homes", brokerageLicense: null, brokerPhone: null });
    expect(presentSubscriber(w.rows[0], NOW).brokerProblems).toEqual(partial.problems);
    const full = await saveBrokerProfile(w.store, 1, { brokerageName: "Hill Country Homes", brokerageLicense: "# 9001234", brokerName: "Dana Cole", brokerPhone: "(512) 555-0100", brokerEmail: "Dana@HillCountryHomes.example ", addressLine: "100 Main St", cityLine: "Austin, TX 78701" });
    expect(full.problems).toEqual([]);
    expect(w.rows[0]).toMatchObject({ brokerageLicense: "9001234", brokerPhone: "512-555-0100", brokerEmail: "dana@hillcountryhomes.example", brokerAddressLine: "100 Main St", brokerCityLine: "Austin, TX 78701" });
    expect(presentSubscriber(w.rows[0], NOW).broker.brokerageName).toBe("Hill Country Homes");
  });
});

describe("the team's door stays the team's", () => {
  const routerSource = readFileSync(new URL("./apartmentsRouter.ts", import.meta.url), "utf8");
  const accountSource = readFileSync(new URL("./apartmentsSubscriberRouter.ts", import.meta.url), "utf8");

  it("requireLocator still asks for a team session and nothing else", () => {
    const body = routerSource.slice(routerSource.indexOf("async function requireLocator"), routerSource.indexOf("export async function isTeamLead"));
    expect(body).toContain('session.lead.status !== "team"');
    expect(body).not.toMatch(/subscriber/i);
    // The big router mounts the account routes and never reads a subscriber's session itself.
    expect(routerSource).not.toContain("subscriberFromRequest");
    expect(routerSource).not.toContain("SUBSCRIBER_COOKIE");
  });

  it("the account routes return no community, client or pay data", () => {
    for (const table of ["apartmentCommunities", "apartmentCommissionHistory", "apartmentLeases", "apartmentInquiries", "apartmentClientLists", "apartmentLeasingDocs", "toLocatorApartment", "searchFubPeople"]) expect(accountSource).not.toContain(table);
  });
});
