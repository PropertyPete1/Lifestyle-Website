import { TRPCError } from "@trpc/server";
import { parse as parseCookie } from "cookie";
import { and, eq, isNull } from "drizzle-orm";
import type { Request, Response } from "express";
import { z } from "zod";
import { apartmentSubscriberSessions, apartmentSubscribers } from "../drizzle/schema";
import { SUBSCRIBER_COOKIE, SUBSCRIBER_TERMS_TEXT, SUBSCRIPTION_PLAN, SUBSCRIPTION_STATE, SUBSCRIPTION_TRIAL_DAYS } from "../shared/apartmentsSubscription";
import { licenseLine, licenseRecheckDue, licenseVerified } from "../shared/apartmentsLicense";
import { checkTrecLicense, recheckLicense } from "./apartmentsLicense";
import { UNSUBSCRIBE_DONE } from "../shared/apartmentsCampaign";
import { syncCampaignFor, unsubscribeLive } from "./apartmentsCampaignLive";
import { publicProcedure, router } from "./_core/trpc";
import {
  finishSubscriberCode,
  presentSubscriber,
  saveBrokerProfile, saveBrokerBilling,
  saveNoticeLink,
  signOutSubscriber,
  startSubscriberCode,
  subscriberForToken,
  type SubscriberDeps,
  type SubscriberRow,
  type SubscriberStore,
} from "./apartmentsSubscribers";
import { ensurePageSlug, presentAgentPage, type PageStore } from "./apartmentsAgentPage";
import { connectSubscriberCrm, disconnectSubscriberCrm, liveCrmDeps, searchSubscriberClients } from "./apartmentsSubscriberCrm";
import { loadBillingKeys, openBillingPortal, openCheckout, paymentsOpen } from "./apartmentsBillingDoor";
import { billingSettingsStore } from "./apartmentsRoutes";
import { getDb, getSiteSettings } from "./db";
import { SUBSCRIBER_TEAM_PAY_SETTING, teamPayOn } from "./apartmentsSubscriberOffice";
import { checkTwilioVerify, sendTwilioVerify } from "./dealsVerification";
import { dealsPublicHeaders, ensureDealsCookies, isTeamPhone, logDealEvent, rateLimitCount, realClientIp, reserveVerificationAttempt } from "./dealsService";

/**
 * The outside agent's account routes (Dec 24, 2026): apartments.subscriber.*. Sign up, sign in with a texted
 * code, see their own account, keep their brokerage's details, sign out.
 *
 * Nothing here returns a community, a client or anything a community pays. Those stay behind the team's door
 * until each screen is opened to subscribers with its own scoping (queue item 6, step 3).
 */

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
const SOURCE = "apartments-office";
/** Tries at a code: per number and per address, each hour. */
const CHECKS_PER_PHONE_HOUR = 10;
const CHECKS_PER_IP_HOUR = 30;
const CRM_CONNECTS_PER_IP_HOUR = 10;
/** License look-ups a single address may cause each hour. Past that the account waits for the owner's OK instead. */
const LICENSE_CHECKS_PER_IP_HOUR = 20;
const UNSUBSCRIBES_PER_IP_HOUR = 20;

function storeFor(db: Db): SubscriberStore {
  const one = async (where: ReturnType<typeof eq>) => (await db.select().from(apartmentSubscribers).where(where).limit(1))[0] ?? null;
  return {
    byId: (id) => one(eq(apartmentSubscribers.id, id)),
    byPhone: (phone) => one(eq(apartmentSubscribers.phoneE164, phone)),
    byEmail: (email) => one(eq(apartmentSubscribers.email, email)),
    byLicense: (license) => one(eq(apartmentSubscribers.licenseNumber, license)),
    insert: async (values) => (await db.insert(apartmentSubscribers).values(values).$returningId())[0].id,
    update: async (id, change) => { await db.update(apartmentSubscribers).set(change).where(eq(apartmentSubscribers.id, id)); },
    insertSession: async (values) => { await db.insert(apartmentSubscriberSessions).values(values); },
    sessionByHash: async (tokenHash) => (await db.select({ subscriberId: apartmentSubscriberSessions.subscriberId, expiresAt: apartmentSubscriberSessions.expiresAt, revokedAt: apartmentSubscriberSessions.revokedAt }).from(apartmentSubscriberSessions).where(eq(apartmentSubscriberSessions.tokenHash, tokenHash)).limit(1))[0] ?? null,
    revokeSession: async (tokenHash) => { await db.update(apartmentSubscriberSessions).set({ revokedAt: new Date() }).where(eq(apartmentSubscriberSessions.tokenHash, tokenHash)); },
  };
}

/** The database side of an agent's own search page: whose page a name is, and giving a page its name once. */
export function agentPageStore(db: Db): PageStore {
  const bySlug = async (slug: string) => (await db.select().from(apartmentSubscribers).where(eq(apartmentSubscribers.pageSlug, slug)).limit(1))[0] ?? null;
  return {
    bySlug,
    claimSlug: async (subscriberId, slug) => {
      // Only a row with no name yet is written, and the column is unique: two people asking for one name in the same moment cannot both get it.
      await db.update(apartmentSubscribers).set({ pageSlug: slug }).where(and(eq(apartmentSubscribers.id, subscriberId), isNull(apartmentSubscribers.pageSlug))).catch(() => undefined);
      return (await bySlug(slug))?.id === subscriberId;
    },
  };
}

/** The account as its own browser sees it, with their own search link. The link's name is made here the first time the page may open. */
async function accountFor(row: SubscriberRow) {
  const db = await getDb();
  const named = db ? await ensurePageSlug(agentPageStore(db), row).catch(() => row) : row;
  return { ...presentSubscriber(named), page: presentAgentPage(named, siteOrigin()) };
}

async function requireStore(): Promise<SubscriberStore> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Accounts are unavailable right now." });
  return storeFor(db);
}

/** The live pieces: the site's own code texts (the same service the team signs in with) and its send limits. */
function liveDeps(store: SubscriberStore, ip: string): SubscriberDeps {
  return {
    store,
    // A new sign-up is handed to the brokerage's own Follow Up Boss for the monthly email (a no-op until the owner turns that on).
    onCreated: (subscriberId) => { void syncCampaignFor(subscriberId); },
    // The state's public license records, with a limit per address so this page cannot be used to hammer them.
    checkLicense: async (license, name) => {
      if ((await rateLimitCount("apt_office_license_check", new Date(Date.now() - 60 * 60_000), { ip })) >= LICENSE_CHECKS_PER_IP_HOUR) return { kind: "review", why: "source_down", holderName: null, expiresOn: null, statusWords: null };
      await logDealEvent({ kind: "apt_office_license_check", sourceCode: SOURCE, ip });
      return checkTrecLicense(license, name);
    },
    isTeamPhone,
    reserveSend: ({ phone, ip, deviceHash }) => reserveVerificationAttempt({ phone, sourceCode: SOURCE, deviceHash, ip, channel: "sms", isTest: false }),
    sendCode: (phone) => sendTwilioVerify(phone, "sms"),
    reserveCheck: async ({ phone, ip }) => {
      const since = new Date(Date.now() - 60 * 60_000);
      const [perPhone, perIp] = await Promise.all([rateLimitCount("apt_office_code_check", since, { phone }), rateLimitCount("apt_office_code_check", since, { ip })]);
      if (perPhone >= CHECKS_PER_PHONE_HOUR || perIp >= CHECKS_PER_IP_HOUR) return false;
      await logDealEvent({ kind: "apt_office_code_check", sourceCode: SOURCE, ip, phone });
      return true;
    },
    checkCode: checkTwilioVerify,
  };
}

/** The site's own address, never taken from the request, so a payment page can only ever send people back here. */
const siteOrigin = () => (process.env.DEALS_SITE_ORIGIN?.trim() || "https://lifestyledesignrealty.com").replace(/\/+$/, "");
const cookieOptions = (maxAgeMs: number) => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: maxAgeMs });
const sessionToken = (req: Request): string | null => parseCookie(req.headers.cookie || "")[SUBSCRIBER_COOKIE] ?? null;

/** The signed-in subscriber for a request, or null. The one place a subscriber's cookie is read. */
export async function subscriberFromRequest(req: Request): Promise<SubscriberRow | null> {
  const token = sessionToken(req);
  if (!token) return null;
  const db = await getDb();
  return db ? subscriberForToken(storeFor(db), token) : null;
}

const licenseLooks = new Set<number>();
/**
 * Looks a subscriber's license up again when it is due (never checked, a month old, the trial just turned into
 * a paid month, or still waiting). `wait` holds the request for the answer; without it the look runs behind the
 * request and the next one sees the result. One look per account at a time.
 */
export async function licenseLookedAt(row: SubscriberRow, wait = false): Promise<SubscriberRow> {
  if (!licenseRecheckDue(row, new Date(), SUBSCRIPTION_TRIAL_DAYS) || licenseLooks.has(row.id)) return row;
  const db = await getDb();
  if (!db) return row;
  const store = storeFor(db);
  licenseLooks.add(row.id);
  const look = recheckLicense({ check: checkTrecLicense, store: { update: (id, change) => store.update(id, change) } }, row).catch(() => null).finally(() => licenseLooks.delete(row.id));
  if (!wait) return row;
  await look;
  return (await store.byId(row.id)) ?? row;
}

async function requireSubscriber(req: Request, res: Response): Promise<{ row: SubscriberRow; store: SubscriberStore }> {
  dealsPublicHeaders(res);
  const store = await requireStore();
  const row = await subscriberForToken(store, sessionToken(req));
  if (!row) throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in to open your account." });
  return { row, store };
}

const phoneInput = z.string().trim().min(7).max(30);
const signUpInput = z.object({ name: z.string().trim().max(190), email: z.string().trim().max(320), license: z.string().trim().max(20), agreed: z.boolean() });
const startInput = z.object({ mode: z.enum(["signup", "signin"]), phone: phoneInput, signUp: signUpInput.optional() });
const refuse = (result: { message: string; problems?: string[]; goTo?: string }) => ({ ok: false as const, message: result.message, problems: result.problems ?? [], goTo: result.goTo ?? null });

export const apartmentsSubscriberRouter = router({
  /** What the sign-up page shows before anyone is signed in. */
  plan: publicProcedure.query(async ({ ctx }) => {
    dealsPublicHeaders(ctx.res);
    /* The sign-up page lists what an agent gets. It names the pay numbers only while the owner's switch is on. */
    const teamPay = await getSiteSettings([SUBSCRIBER_TEAM_PAY_SETTING]).then(([row]) => teamPayOn(row?.value)).catch(() => true);
    return { name: SUBSCRIPTION_PLAN.name, priceLabel: SUBSCRIPTION_PLAN.priceLabel, every: SUBSCRIPTION_PLAN.every, trialDays: SUBSCRIPTION_TRIAL_DAYS, state: SUBSCRIPTION_STATE, termsText: SUBSCRIBER_TERMS_TEXT, teamPay };
  }),

  /** Who is signed in on this browser, if anyone. */
  me: publicProcedure.query(async ({ ctx }) => {
    dealsPublicHeaders(ctx.res);
    const signedIn = await subscriberFromRequest(ctx.req);
    if (!signedIn) return { signedIn: false as const, account: null, paymentsOpen: false, hasBilling: false };
    const row = await licenseLookedAt(signedIn, true);
    return { signedIn: true as const, account: await accountFor(row), paymentsOpen: paymentsOpen(await loadBillingKeys(billingSettingsStore)), hasBilling: Boolean(row.billingCustomerId) };
  }),

  /** "Start my free trial" / "Subscribe": opens the payment company's own checkout page. The card is typed there, never here. */
  startCheckout: publicProcedure.mutation(async ({ ctx }) => {
    const { row: signedIn } = await requireSubscriber(ctx.req, ctx.res);
    // An active Texas license comes first: no trial and no subscription starts on a license that is not confirmed.
    const row = await licenseLookedAt(signedIn, true);
    if (!licenseVerified(row)) return { ok: false as const, message: licenseLine(row) };
    const result = await openCheckout(await loadBillingKeys(billingSettingsStore), { subscriberId: row.id, email: row.email, customerId: row.billingCustomerId, trial: row.trialStartedAt === null, origin: siteOrigin() });
    return result.ok ? { ok: true as const, url: result.url } : { ok: false as const, message: result.message };
  }),

  /** Change the card or cancel, on the payment company's own page. */
  billingPortal: publicProcedure.mutation(async ({ ctx }) => {
    const { row } = await requireSubscriber(ctx.req, ctx.res);
    const result = await openBillingPortal(await loadBillingKeys(billingSettingsStore), { customerId: row.billingCustomerId, origin: siteOrigin() });
    return result.ok ? { ok: true as const, url: result.url } : { ok: false as const, message: result.message };
  }),

  /** Step one of sign-up and of sign-in: text a code. */
  sendCode: publicProcedure.input(startInput).mutation(async ({ ctx, input }) => {
    dealsPublicHeaders(ctx.res);
    const { deviceHash } = ensureDealsCookies(ctx.req, ctx.res);
    const ip = realClientIp(ctx.req);
    const result = await startSubscriberCode(liveDeps(await requireStore(), ip), input, { ip, deviceHash });
    return result.ok ? { ok: true as const, displayPhone: result.displayPhone } : refuse(result);
  }),

  /** Step two: the code. Signs this browser in. */
  checkCode: publicProcedure.input(startInput.extend({ code: z.string().trim().min(4).max(12) })).mutation(async ({ ctx, input }) => {
    dealsPublicHeaders(ctx.res);
    const { deviceHash } = ensureDealsCookies(ctx.req, ctx.res);
    const store = await requireStore();
    const ip = realClientIp(ctx.req);
    const result = await finishSubscriberCode(liveDeps(store, ip), input, { ip, deviceHash });
    if (!result.ok) return refuse(result);
    ctx.res.cookie(SUBSCRIBER_COOKIE, result.sessionToken, cookieOptions(result.expiresAt.getTime() - Date.now()));
    const row = await store.byId(result.subscriberId);
    return { ok: true as const, created: result.created, account: row ? await accountFor(row) : null };
  }),

  /**
   * Stops the monthly email for good. No sign-in: the token from their own link, or the address typed on the
   * page. The answer is the same whether or not an account was found.
   */
  unsubscribe: publicProcedure.input(z.object({ token: z.string().trim().max(80).nullish(), email: z.string().trim().max(320).nullish() })).mutation(async ({ ctx, input }) => {
    dealsPublicHeaders(ctx.res);
    const ip = realClientIp(ctx.req);
    if ((await rateLimitCount("apt_office_unsubscribe", new Date(Date.now() - 60 * 60_000), { ip })) >= UNSUBSCRIBES_PER_IP_HOUR) return { ok: false as const, message: "Too many tries. Wait an hour and try again, or reply to the email and we will take you off by hand." };
    await logDealEvent({ kind: "apt_office_unsubscribe", sourceCode: SOURCE, ip });
    if (!input.token?.trim() && !input.email?.trim()) return { ok: false as const, message: "Type the email address the monthly email goes to." };
    await unsubscribeLive(input);
    return { ok: true as const, message: UNSUBSCRIBE_DONE };
  }),

  /** The same, from their own account page. */
  stopMonthlyEmail: publicProcedure.mutation(async ({ ctx }) => {
    const { row } = await requireSubscriber(ctx.req, ctx.res);
    await unsubscribeLive({ email: row.email });
    return { ok: true as const };
  }),

  signOut: publicProcedure.mutation(async ({ ctx }) => {
    dealsPublicHeaders(ctx.res);
    const db = await getDb();
    if (db) await signOutSubscriber(storeFor(db), sessionToken(ctx.req));
    ctx.res.clearCookie(SUBSCRIBER_COOKIE, cookieOptions(0));
    return { ok: true as const };
  }),

  /** "My brokerage": the details that print on their guest card. Saved as typed; what is still missing comes back. */
  saveBrokerage: publicProcedure.input(z.object({
    brokerageName: z.string().max(200), brokerageLicense: z.string().max(30), brokerName: z.string().max(200), brokerPhone: z.string().max(40),
    brokerEmail: z.string().max(320), addressLine: z.string().max(300), cityLine: z.string().max(200),
  })).mutation(async ({ ctx, input }) => {
    const { row, store } = await requireSubscriber(ctx.req, ctx.res);
    const saved = await saveBrokerProfile(store, row.id, input);
    return { ok: true as const, broker: saved.profile, brokerProblems: saved.problems };
  }),

  /** How their brokerage is paid: what the lease confirmation and the invoices print. Never a bank detail. */
  saveBilling: publicProcedure.input(z.object({ legalName: z.string().max(300), taxId: z.string().max(40), payBy: z.enum(["", "check", "portal", "broker"]), payNote: z.string().max(400) })).mutation(async ({ ctx, input }) => {
    const { row, store } = await requireSubscriber(ctx.req, ctx.res);
    return saveBrokerBilling(store, row.id, input);
  }),

  /** Their brokerage's own IABS link, for the foot of the pages their clients see. */
  saveNoticeLink: publicProcedure.input(z.object({ iabsUrl: z.string().max(600) })).mutation(async ({ ctx, input }) => {
    const { row, store } = await requireSubscriber(ctx.req, ctx.res);
    return saveNoticeLink(store, row.id, input.iabsUrl);
  }),

  /**
   * Connects their own Follow Up Boss. The key is checked with one read, sealed and saved; it is never sent
   * back. Only its last four characters are.
   */
  connectCrm: publicProcedure.input(z.object({ key: z.string().max(400) })).mutation(async ({ ctx, input }) => {
    const { row, store } = await requireSubscriber(ctx.req, ctx.res);
    const ip = realClientIp(ctx.req);
    if ((await rateLimitCount("apt_office_crm_connect", new Date(Date.now() - 60 * 60_000), { ip })) >= CRM_CONNECTS_PER_IP_HOUR) return { ok: false as const, message: "Too many tries. Wait an hour and try again." };
    await logDealEvent({ kind: "apt_office_crm_connect", sourceCode: SOURCE, ip });
    const result = await connectSubscriberCrm(liveCrmDeps(store), row.id, input.key);
    return result.ok ? { ok: true as const, last4: result.last4 } : { ok: false as const, message: result.message };
  }),

  disconnectCrm: publicProcedure.mutation(async ({ ctx }) => {
    const { row, store } = await requireSubscriber(ctx.req, ctx.res);
    await disconnectSubscriberCrm(store, row.id);
    return { ok: true as const };
  }),

  /** Their own clients, from their own Follow Up Boss, while their office is open. Never the brokerage's. */
  searchClients: publicProcedure.input(z.object({ query: z.string().trim().max(80) })).query(async ({ ctx, input }) => {
    const { row, store } = await requireSubscriber(ctx.req, ctx.res);
    const found = await searchSubscriberClients(liveCrmDeps(store), row, input.query);
    return found.ok ? { ok: true as const, connected: found.connected, people: found.people } : { ok: false as const, message: found.message, connected: true, people: [] };
  }),
});
