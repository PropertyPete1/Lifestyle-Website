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
