import { TRPCError } from "@trpc/server";
import { parse as parseCookie } from "cookie";
import { eq } from "drizzle-orm";
import type { Request, Response } from "express";
import { z } from "zod";
import { apartmentSubscriberSessions, apartmentSubscribers } from "../drizzle/schema";
import { SUBSCRIBER_COOKIE, SUBSCRIBER_TERMS_TEXT, SUBSCRIPTION_PLAN, SUBSCRIPTION_STATE, SUBSCRIPTION_TRIAL_DAYS } from "../shared/apartmentsSubscription";
import { publicProcedure, router } from "./_core/trpc";
import {
  finishSubscriberCode,
  presentSubscriber,
  saveBrokerProfile,
  signOutSubscriber,
  startSubscriberCode,
  subscriberForToken,
  type SubscriberDeps,
  type SubscriberRow,
  type SubscriberStore,
} from "./apartmentsSubscribers";
import { connectSubscriberCrm, disconnectSubscriberCrm, liveCrmDeps, searchSubscriberClients } from "./apartmentsSubscriberCrm";
import { loadBillingKeys, openBillingPortal, openCheckout, paymentsOpen } from "./apartmentsBillingDoor";
import { billingSettingsStore } from "./apartmentsRoutes";
import { getDb } from "./db";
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

function storeFor(db: Db): SubscriberStore {
  const one = async (where: ReturnType<typeof eq>) => (await db.select().from(apartmentSubscribers).where(where).limit(1))[0] ?? null;
  return {
    byId: (id) => one(eq(apartmentSubscribers.id, id)),
    byPhone: (phone) => one(eq(apartmentSubscribers.phoneE164, phone)),
    byEmail: (email) => one(eq(apartmentSubscribers.email, email)),
    insert: async (values) => (await db.insert(apartmentSubscribers).values(values).$returningId())[0].id,
    update: async (id, change) => { await db.update(apartmentSubscribers).set(change).where(eq(apartmentSubscribers.id, id)); },
    insertSession: async (values) => { await db.insert(apartmentSubscriberSessions).values(values); },
    sessionByHash: async (tokenHash) => (await db.select({ subscriberId: apartmentSubscriberSessions.subscriberId, expiresAt: apartmentSubscriberSessions.expiresAt, revokedAt: apartmentSubscriberSessions.revokedAt }).from(apartmentSubscriberSessions).where(eq(apartmentSubscriberSessions.tokenHash, tokenHash)).limit(1))[0] ?? null,
    revokeSession: async (tokenHash) => { await db.update(apartmentSubscriberSessions).set({ revokedAt: new Date() }).where(eq(apartmentSubscriberSessions.tokenHash, tokenHash)); },
  };
}

async function requireStore(): Promise<SubscriberStore> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Accounts are unavailable right now." });
  return storeFor(db);
}

/** The live pieces: the site's own code texts (the same service the team signs in with) and its send limits. */
function liveDeps(store: SubscriberStore): SubscriberDeps {
  return {
    store,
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
  plan: publicProcedure.query(({ ctx }) => {
    dealsPublicHeaders(ctx.res);
    return { name: SUBSCRIPTION_PLAN.name, priceLabel: SUBSCRIPTION_PLAN.priceLabel, every: SUBSCRIPTION_PLAN.every, trialDays: SUBSCRIPTION_TRIAL_DAYS, state: SUBSCRIPTION_STATE, termsText: SUBSCRIBER_TERMS_TEXT };
  }),

  /** Who is signed in on this browser, if anyone. */
  me: publicProcedure.query(async ({ ctx }) => {
    dealsPublicHeaders(ctx.res);
    const row = await subscriberFromRequest(ctx.req);
    if (!row) return { signedIn: false as const, account: null, paymentsOpen: false, hasBilling: false };
    return { signedIn: true as const, account: presentSubscriber(row), paymentsOpen: paymentsOpen(await loadBillingKeys(billingSettingsStore)), hasBilling: Boolean(row.billingCustomerId) };
  }),

  /** "Start my free trial" / "Subscribe": opens the payment company's own checkout page. The card is typed there, never here. */
  startCheckout: publicProcedure.mutation(async ({ ctx }) => {
    const { row } = await requireSubscriber(ctx.req, ctx.res);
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
    const result = await startSubscriberCode(liveDeps(await requireStore()), input, { ip: realClientIp(ctx.req), deviceHash });
    return result.ok ? { ok: true as const, displayPhone: result.displayPhone } : refuse(result);
  }),

  /** Step two: the code. Signs this browser in. */
  checkCode: publicProcedure.input(startInput.extend({ code: z.string().trim().min(4).max(12) })).mutation(async ({ ctx, input }) => {
    dealsPublicHeaders(ctx.res);
    const { deviceHash } = ensureDealsCookies(ctx.req, ctx.res);
    const store = await requireStore();
    const result = await finishSubscriberCode(liveDeps(store), input, { ip: realClientIp(ctx.req), deviceHash });
    if (!result.ok) return refuse(result);
    ctx.res.cookie(SUBSCRIBER_COOKIE, result.sessionToken, cookieOptions(result.expiresAt.getTime() - Date.now()));
    const row = await store.byId(result.subscriberId);
    return { ok: true as const, created: result.created, account: row ? presentSubscriber(row) : null };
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
