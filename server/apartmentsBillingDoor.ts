import express, { type Express, type Request, type Response } from "express";
import { openCrmKey, sealCrmKey } from "./apartmentsSecrets";
import { billingChangeFor, planBillingEvent, verifyStripeSignature, type BillingChange, type BillingRow } from "./apartmentsBilling";
import { SUBSCRIPTION_PLAN, SUBSCRIPTION_TRIAL_DAYS } from "../shared/apartmentsSubscription";

/**
 * The payment company's side of the subscription (Dec 24, 2026; queue item 6, step 6). Stripe.
 *
 * Three pieces: where Peter's two Stripe keys are kept (he pastes them himself in /apartments/admin; they are
 * sealed before they are saved and never sent back), the calls that open Stripe's own checkout and billing pages
 * for a subscriber, and the door Stripe's messages come in through. No card detail ever touches this site: the
 * card is typed on Stripe's page.
 *
 * Until both keys are saved every piece here answers "payments are not open" and calls nobody.
 */

export const BILLING_WEBHOOK_PATH = "/api/apartments/billing/webhook";
export const BILLING_WEBHOOK_MAX_BYTES = 512 * 1024;
export const BILLING_SETTING = { secret: "apartments_billing_secret_cipher", secretHint: "apartments_billing_secret_hint", webhook: "apartments_billing_webhook_cipher", webhookHint: "apartments_billing_webhook_hint" } as const;
const STRIPE_API = "https://api.stripe.com/v1";

/* ── the two keys ──────────────────────────────────────────────────── */

export type SettingsStore = { get: (keys: string[]) => Promise<{ key: string; value: string }[]>; set: (key: string, value: string) => Promise<void> };

/** A Stripe secret (or restricted) key, test or live. Null when it cannot be one. A publishable key (pk_) is not accepted: it cannot open a checkout. */
export function tidyBillingSecret(value: string): { key: string; mode: "test" | "live" } | null {
  const key = value.trim();
  const match = key.match(/^(?:sk|rk)_(test|live)_[A-Za-z0-9]{16,240}$/);
  return match ? { key, mode: match[1] as "test" | "live" } : null;
}
/** A webhook signing secret. */
export function tidyWebhookSecret(value: string): string | null {
  const key = value.trim();
  return /^whsec_[A-Za-z0-9+/=_-]{16,240}$/.test(key) ? key : null;
}
const hint = (key: string, mode?: string) => `${mode ? `${mode} ` : ""}ends ${key.slice(-4)}`;

export type SaveKeysResult = { ok: true } | { ok: false; message: string };
/** Saves whichever of the two keys was pasted, sealed. Nothing is saved when either one pasted is not in Stripe's shape. */
export async function saveBillingKeys(store: SettingsStore, input: { secretKey?: string | null; webhookSecret?: string | null }, secret?: string): Promise<SaveKeysResult> {
  const typedSecret = input.secretKey?.trim() || null;
  const typedWebhook = input.webhookSecret?.trim() || null;
  if (!typedSecret && !typedWebhook) return { ok: false, message: "Paste a key first." };
  const secretKey = typedSecret ? tidyBillingSecret(typedSecret) : null;
  const webhook = typedWebhook ? tidyWebhookSecret(typedWebhook) : null;
  if (typedSecret && !secretKey) return { ok: false, message: "The secret key should start with sk_test_ or sk_live_. Copy it again from Stripe (Developers, API keys)." };
  if (typedWebhook && !webhook) return { ok: false, message: "The signing secret should start with whsec_. Copy it again from Stripe (Developers, Webhooks, your endpoint)." };
  const seal = (value: string) => (secret === undefined ? sealCrmKey(value) : sealCrmKey(value, secret));
  try {
    if (secretKey) { await store.set(BILLING_SETTING.secret, seal(secretKey.key)); await store.set(BILLING_SETTING.secretHint, hint(secretKey.key, secretKey.mode)); }
    if (webhook) { await store.set(BILLING_SETTING.webhook, seal(webhook)); await store.set(BILLING_SETTING.webhookHint, hint(webhook)); }
  } catch { return { ok: false, message: "Keys cannot be stored right now. Nothing was saved." }; }
  return { ok: true };
}

export type BillingKeys = { secretKey: string | null; webhookSecret: string | null; secretHint: string | null; webhookHint: string | null };
/** Opens the saved keys, for the server's own use. */
export async function loadBillingKeys(store: SettingsStore, secret?: string): Promise<BillingKeys> {
  const rows = new Map((await store.get(Object.values(BILLING_SETTING))).map((row) => [row.key, row.value]));
  const open = (value: string | undefined) => (secret === undefined ? openCrmKey(value) : openCrmKey(value, secret));
  const secretKey = open(rows.get(BILLING_SETTING.secret));
  const webhookSecret = open(rows.get(BILLING_SETTING.webhook));
  return { secretKey, webhookSecret, secretHint: secretKey ? rows.get(BILLING_SETTING.secretHint) ?? "saved" : null, webhookHint: webhookSecret ? rows.get(BILLING_SETTING.webhookHint) ?? "saved" : null };
}
/** Payments are open only when both keys are saved and open: a checkout with no webhook would take a card and never open the office. */
export const paymentsOpen = (keys: Pick<BillingKeys, "secretKey" | "webhookSecret">) => Boolean(keys.secretKey && keys.webhookSecret);
/** What the admin screen may show: whether each key is saved and its last four. Never a key. */
export const billingKeyStatus = (keys: BillingKeys) => ({ secretKey: keys.secretHint, webhookSecret: keys.webhookHint, open: paymentsOpen(keys), webhookPath: BILLING_WEBHOOK_PATH });

/* ── Stripe's own pages ────────────────────────────────────────────── */

export type CheckoutInput = { subscriberId: number; email: string; customerId: string | null; trial: boolean; origin: string };
const ACCOUNT_PATH = "/apartments/agents";

/** The checkout session as Stripe's form fields. The price is written here, so there is nothing to set up in Stripe but the account. */
export function checkoutParams(input: CheckoutInput): URLSearchParams {
  const params = new URLSearchParams({
    mode: "subscription",
    client_reference_id: String(input.subscriberId),
    success_url: `${input.origin}${ACCOUNT_PATH}?paid=1`,
    cancel_url: `${input.origin}${ACCOUNT_PATH}`,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(SUBSCRIPTION_PLAN.priceCents),
    "line_items[0][price_data][recurring][interval]": SUBSCRIPTION_PLAN.every,
    "line_items[0][price_data][product_data][name]": SUBSCRIPTION_PLAN.name,
    "subscription_data[metadata][subscriber_id]": String(input.subscriberId),
    "metadata[subscriber_id]": String(input.subscriberId),
  });
  // Someone who has paid before keeps their Stripe customer; a new one is made from their email.
  if (input.customerId) params.set("customer", input.customerId); else params.set("customer_email", input.email);
  // One free trial per person; the card is taken at the start either way.
  if (input.trial) { params.set("subscription_data[trial_period_days]", String(SUBSCRIPTION_TRIAL_DAYS)); params.set("payment_method_collection", "always"); }
  return params;
}

export type PageResult = { ok: true; url: string } | { ok: false; message: string };
const NOT_OPEN = "Payments are not open yet.";

async function stripePage(secretKey: string | null, path: string, params: URLSearchParams, fetcher: typeof fetch): Promise<PageResult> {
  if (!secretKey) return { ok: false, message: NOT_OPEN };
  try {
    const res = await fetcher(`${STRIPE_API}${path}`, { method: "POST", headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/x-www-form-urlencoded" }, body: params.toString(), signal: AbortSignal.timeout(15_000) });
    const data = (await res.json().catch(() => ({}))) as { url?: unknown };
    // Only a page on Stripe's own site is ever handed to the browser.
    if (res.ok && typeof data.url === "string" && /^https:\/\/[a-z0-9.-]+\.stripe\.com\//.test(data.url)) return { ok: true, url: data.url };
    return { ok: false, message: "The payment page did not open. Try again in a minute." };
  } catch { return { ok: false, message: "The payment page did not open. Try again in a minute." }; }
}

/** Opens Stripe's checkout for a subscriber. Closed until both keys are saved. */
export async function openCheckout(keys: Pick<BillingKeys, "secretKey" | "webhookSecret">, input: CheckoutInput, fetcher: typeof fetch = fetch): Promise<PageResult> {
  if (!paymentsOpen(keys)) return { ok: false, message: NOT_OPEN };
  return stripePage(keys.secretKey, "/checkout/sessions", checkoutParams(input), fetcher);
}

/** Opens Stripe's own page where a subscriber changes their card or cancels. */
export async function openBillingPortal(keys: Pick<BillingKeys, "secretKey">, input: { customerId: string | null; origin: string }, fetcher: typeof fetch = fetch): Promise<PageResult> {
  if (!input.customerId) return { ok: false, message: "There is no subscription on this account yet." };
  return stripePage(keys.secretKey, "/billing_portal/sessions", new URLSearchParams({ customer: input.customerId, return_url: `${input.origin}${ACCOUNT_PATH}` }), fetcher);
}

/* ── "Check Stripe": everything that can be proved without a card ──── */

export type BillingCheckLine = { ok: boolean | null; what: string; detail: string };
export type BillingCheck = { ran: boolean; allOk: boolean; lines: BillingCheckLine[] };
export const BILLING_EVENTS = ["checkout.session.completed", "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"] as const;

/** Nothing that looks like a key ever leaves in a message. */
const noKeys = (text: string) => text.replace(/\b(sk|rk|pk|whsec)_[A-Za-z0-9_]+/g, "[key]").slice(0, 220);
const sameAddress = (a: string, b: string) => {
  try { const x = new URL(a), y = new URL(b); return x.protocol === y.protocol && x.host.replace(/^www\./, "") === y.host.replace(/^www\./, "") && x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, ""); } catch { return false; }
};

/**
 * Peter, Dec 28 2026: he does no manual testing. This asks Stripe, with his own saved key, everything that can be
 * known without a card or a texted code: which account the key belongs to, whether it can take payments and pay
 * out, whether Stripe is set to send its messages to this site, whether a checkout page really opens (it is opened
 * and closed again at once: nobody is charged and nothing is kept), and whether agents can cancel on their own.
 * It never returns a key, and the only thing it writes in Stripe is that one checkout page it closes itself.
 */
export async function checkBilling(keys: BillingKeys, input: { origin: string }, fetcher: typeof fetch = fetch): Promise<BillingCheck> {
  const lines: BillingCheckLine[] = [];
  const add = (ok: boolean | null, what: string, detail: string) => { lines.push({ ok, what, detail: noKeys(detail) }); };
  if (!keys.secretKey) return { ran: false, allOk: false, lines: [{ ok: false, what: "Stripe secret key", detail: "Not saved yet." }] };
  const call = async (method: "GET" | "POST", path: string, params?: URLSearchParams): Promise<{ status: number; data: Record<string, unknown> }> => {
    try {
      const res = await fetcher(`${STRIPE_API}${path}${method === "GET" && params ? `?${params}` : ""}`, { method, headers: { Authorization: `Bearer ${keys.secretKey}`, ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, ...(method === "POST" ? { body: (params ?? new URLSearchParams()).toString() } : {}), signal: AbortSignal.timeout(15_000) });
      return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    } catch { return { status: 0, data: {} }; }
  };
  const why = (res: { status: number; data: Record<string, unknown> }) => {
    const error = res.data.error as { message?: unknown } | undefined;
    return res.status === 0 ? "Stripe did not answer. Try again in a minute." : typeof error?.message === "string" ? error.message : `Stripe answered ${res.status}.`;
  };

  // 1. Whose account is this, and is it switched on?
  const account = await call("GET", "/account");
  if (account.status !== 200) {
    add(false, "Stripe accepts the saved key", account.status === 401 ? "Stripe refused the key. Paste the secret key again." : why(account));
    return { ran: true, allOk: false, lines };
  }
  const dashboard = ((account.data.settings as Record<string, unknown> | undefined)?.dashboard ?? {}) as { display_name?: unknown };
  const profile = (account.data.business_profile ?? {}) as { name?: unknown };
  const name = [dashboard.display_name, profile.name].find((value): value is string => typeof value === "string" && value.trim() !== "")?.trim() ?? "";
  add(true, "Stripe accepts the saved key", keys.secretHint ? `Saved · ${keys.secretHint}` : "Saved.");
  if (/grapefruit/i.test(name)) add(false, "The money goes to the right account", `This key belongs to "${name}". Apartment money must go to the Lifestyle Design Realty account, never Grapefruit's.`);
  else add(name ? true : null, "The money goes to the right account", name ? `Account name in Stripe: "${name}".` : "Stripe gave no account name; open Stripe and make sure it is the Lifestyle Design Realty account.");
  add(account.data.charges_enabled === true, "Stripe lets this account take card payments", account.data.charges_enabled === true ? "Yes." : "Not yet. Stripe is still waiting on business details for this account; a sign-up cannot be charged until it says yes.");
  add(account.data.payouts_enabled === true, "Stripe can pay out to the bank", account.data.payouts_enabled === true ? "Yes." : "Not yet. Stripe has no confirmed bank account for this account, so money would wait inside Stripe.");

  // 2. Is Stripe told to send its messages here?
  const address = `${input.origin}${BILLING_WEBHOOK_PATH}`;
  const hooks = await call("GET", "/webhook_endpoints", new URLSearchParams({ limit: "100" }));
  const list = Array.isArray(hooks.data.data) ? (hooks.data.data as Array<{ url?: unknown; status?: unknown; enabled_events?: unknown }>) : [];
  const hook = list.find((item) => typeof item.url === "string" && sameAddress(item.url, address));
  if (hooks.status !== 200) add(false, "Stripe sends its messages to this site", why(hooks));
  else if (!hook) add(false, "Stripe sends its messages to this site", `No destination in Stripe points at ${address}. Without it a paid agent's office never opens.`);
  else {
    const events = Array.isArray(hook.enabled_events) ? (hook.enabled_events as unknown[]).map(String) : [];
    const missing = events.includes("*") ? [] : BILLING_EVENTS.filter((event) => !events.includes(event));
    add(hook.status === "enabled", "Stripe sends its messages to this site", hook.status === "enabled" ? `Yes, to ${address}.` : "The destination is there but switched off in Stripe.");
    add(missing.length === 0, "All four kinds of message are picked", missing.length === 0 ? "Yes." : `Missing: ${missing.join(", ")}.`);
  }
  add(keys.webhookSecret ? null : false, "Signing secret", keys.webhookSecret ? `Saved${keys.webhookHint ? ` · ${keys.webhookHint}` : ""}. Stripe never shows it again, so it can only be proved by the first real message; if that message is refused, paste the signing secret again.` : "Not saved yet.");

  // 3. Does a checkout page really open? It is closed again at once: nobody is charged, nothing is kept.
  const session = await call("POST", "/checkout/sessions", checkoutParams({ subscriberId: 0, email: "stripe-check@lifestyledesignrealty.com", customerId: null, trial: true, origin: input.origin }));
  const sessionId = typeof session.data.id === "string" ? session.data.id : "";
  const opened = session.status === 200 && sessionId !== "" && typeof session.data.url === "string" && /^https:\/\/[a-z0-9.-]+\.stripe\.com\//.test(session.data.url);
  if (opened) {
    const closed = await call("POST", `/checkout/sessions/${encodeURIComponent(sessionId)}/expire`);
    add(true, "A checkout page opens for the 7-day trial", closed.status === 200 ? "Yes. It was opened and closed again; nobody was charged." : "Yes. It was opened; Stripe closes it by itself within a day. Nobody was charged.");
  } else add(false, "A checkout page opens for the 7-day trial", why(session));

  // 4. Can an agent change their card or cancel without calling anyone?
  const portal = await call("GET", "/billing_portal/configurations", new URLSearchParams({ active: "true", limit: "5" }));
  const configs = Array.isArray(portal.data.data) ? (portal.data.data as Array<{ features?: { subscription_cancel?: { enabled?: unknown } } }>) : [];
  if (portal.status !== 200) add(false, "Agents can change their card or cancel", why(portal));
  else if (configs.length === 0) add(false, "Agents can change their card or cancel", "The customer portal is not switched on in Stripe (Settings, Billing, Customer portal).");
  else add(configs.some((item) => item.features?.subscription_cancel?.enabled === true), "Agents can change their card or cancel", configs.some((item) => item.features?.subscription_cancel?.enabled === true) ? "Yes, on Stripe's own page." : "The portal is on, but cancelling is switched off in it.");

  return { ran: true, allOk: lines.every((line) => line.ok !== false), lines };
}

/* ── the door Stripe's messages come in through ────────────────────── */

export type BillingRowWithClock = BillingRow & { billingEventAt: Date | null };
export type BillingRowStore = {
  byId: (id: number) => Promise<BillingRowWithClock | null>;
  byCustomer: (customerId: string) => Promise<BillingRowWithClock | null>;
  update: (id: number, change: BillingChange & { billingEventAt?: Date }) => Promise<void>;
};
export type MessageOutcome = { status: 200 | 400 | 503; result: "applied" | "ignored" | "no_account" | "older" | "bad_signature" | "not_open" | "unreadable" };

/**
 * One message from Stripe. Refused unless its signature checks out. A message that changes nothing still gets a
 * 200, so Stripe does not keep sending it; only a bad signature or a site that is not ready gets an error.
 */
export async function handleBillingMessage(deps: { webhookSecret: string | null; rows: BillingRowStore; now?: () => Date }, rawBody: Buffer, signatureHeader: string | null | undefined): Promise<MessageOutcome> {
  if (!deps.webhookSecret) return { status: 503, result: "not_open" };
  const now = deps.now?.() ?? new Date();
  if (!verifyStripeSignature(rawBody, signatureHeader, deps.webhookSecret, now).ok) return { status: 400, result: "bad_signature" };
  let event: unknown;
  try { event = JSON.parse(rawBody.toString("utf8")); } catch { return { status: 400, result: "unreadable" }; }
  const plan = planBillingEvent(event);
  if (plan.kind === "ignore") return { status: 200, result: "ignored" };
  // Our own id first (we set it at checkout), then the customer id Stripe gave them.
  const row = (plan.target.subscriberId !== null ? await deps.rows.byId(plan.target.subscriberId) : null) ?? (plan.target.customerId ? await deps.rows.byCustomer(plan.target.customerId) : null);
  if (!row) return { status: 200, result: "no_account" };
  // Messages can arrive out of order: one made before the newest already applied changes nothing.
  if (plan.kind === "status" && row.billingEventAt && plan.at.getTime() < row.billingEventAt.getTime()) return { status: 200, result: "older" };
  const change = billingChangeFor(row, plan);
  if (!change) return { status: 200, result: "ignored" };
  await deps.rows.update(row.id, plan.kind === "status" ? { ...change, billingEventAt: plan.at } : change);
  return { status: 200, result: "applied" };
}

/** Reads the raw bytes for this path only, ahead of the app-wide JSON parser: the signature is over the exact bytes. */
export function registerBillingBodyLimit(app: Express) {
  const raw = express.raw({ type: () => true, limit: BILLING_WEBHOOK_MAX_BYTES });
  app.use(BILLING_WEBHOOK_PATH, (req, res, next) => (req.method === "POST" ? raw(req, res, (error?: unknown) => (error ? res.status(400).json({ ok: false }) : next())) : next()));
}

export function billingWebhookHandler(load: () => Promise<{ webhookSecret: string | null; rows: BillingRowStore } | null>) {
  return async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const deps = await load();
      if (!deps || !Buffer.isBuffer(req.body)) return res.status(503).json({ ok: false });
      const outcome = await handleBillingMessage(deps, req.body, String(req.headers["stripe-signature"] ?? ""));
      // The answer says only whether it was taken; nothing about any account.
      return res.status(outcome.status).json({ ok: outcome.status === 200 });
    } catch { return res.status(500).json({ ok: false }); }
  };
}
