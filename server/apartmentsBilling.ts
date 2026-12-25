import { createHmac, timingSafeEqual } from "node:crypto";
import { applySubscriptionEvent, type SubscriptionStatus } from "../shared/apartmentsSubscription";

/**
 * The payment company's messages, read safely (Dec 24, 2026; queue item 6, step 6, first part). Stripe.
 *
 * Two things live here and nothing else: proving a message really came from Stripe (its signature, checked with
 * the signing secret Peter pastes into the site's settings himself), and working out what a message changes on
 * a subscriber's row. No call is made to Stripe from this file and no key is in it. The door that receives the
 * messages and the checkout button are the next step.
 *
 * Shapes follow Stripe's published webhook format: the `Stripe-Signature` header is `t=<unix seconds>,v1=<hex>`,
 * the signed text is `<t>.<raw body>`, HMAC-SHA256 with the endpoint's signing secret.
 */

/** A message older than this is refused, so a captured one cannot be replayed later. */
export const BILLING_SIGNATURE_TOLERANCE_SECONDS = 300;

export type SignatureCheck = { ok: true } | { ok: false; reason: "no_secret" | "bad_header" | "too_old" | "no_match" };

export function verifyStripeSignature(rawBody: string | Buffer, header: string | null | undefined, signingSecret: string | null | undefined, now: Date = new Date()): SignatureCheck {
  if (!signingSecret || signingSecret.trim().length < 8) return { ok: false, reason: "no_secret" };
  const parts = (header ?? "").split(",").map((part) => part.trim().split("="));
  const stamp = parts.find(([key]) => key === "t")?.[1] ?? "";
  const given = parts.filter(([key, value]) => key === "v1" && /^[a-f0-9]{64}$/.test(value ?? "")).map(([, value]) => value!);
  if (!/^\d{9,12}$/.test(stamp) || !given.length) return { ok: false, reason: "bad_header" };
  if (Math.abs(now.getTime() / 1000 - Number(stamp)) > BILLING_SIGNATURE_TOLERANCE_SECONDS) return { ok: false, reason: "too_old" };
  const body = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody;
  const expected = createHmac("sha256", signingSecret.trim()).update(Buffer.concat([Buffer.from(`${stamp}.`, "utf8"), body])).digest();
  const match = given.some((hex) => { const candidate = Buffer.from(hex, "hex"); return candidate.length === expected.length && timingSafeEqual(candidate, expected); });
  return match ? { ok: true } : { ok: false, reason: "no_match" };
}

/* ── what a message changes ────────────────────────────────────────── */

export type BillingRow = { id: number; status: SubscriptionStatus; periodEndsAt: Date | null; pastDueSince: Date | null; billingCustomerId: string | null; billingSubscriptionId: string | null; trialStartedAt: Date | null };
export type BillingChange = { status?: SubscriptionStatus; periodEndsAt?: Date | null; pastDueSince?: Date | null; billingCustomerId?: string; billingSubscriptionId?: string; trialStartedAt?: Date };
/** Who a message is about: our own id (set by us at checkout) or the payment company's customer id. */
export type BillingTarget = { subscriberId: number | null; customerId: string | null };
export type BillingPlan =
  | { kind: "ignore"; why: string }
  | { kind: "link"; target: BillingTarget; customerId: string; subscriptionId: string | null }
  | { kind: "status"; target: BillingTarget; customerId: string; subscriptionId: string; providerStatus: string; periodEndsAt: Date | null; at: Date };

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : null);
const idOf = (value: unknown): string | null => text(value) ?? (value && typeof value === "object" ? text((value as { id?: unknown }).id) : null);
const seconds = (value: unknown): Date | null => (typeof value === "number" && Number.isFinite(value) && value > 0 ? new Date(value * 1000) : null);
const ourId = (value: unknown): number | null => { const n = Number(text(value)); return Number.isInteger(n) && n > 0 ? n : null; };

/**
 * Reads one message. Only three kinds matter: checkout finished (ties our subscriber to their customer), and a
 * subscription made, changed or ended (its status and paid-through date). Everything else is ignored, and so is
 * anything in a shape we do not expect: a message never changes a row by guesswork.
 */
export function planBillingEvent(event: unknown): BillingPlan {
  const e = (event ?? {}) as { type?: unknown; created?: unknown; data?: { object?: Record<string, unknown> } };
  const type = text(e.type);
  const object = e.data?.object;
  if (!type || !object || typeof object !== "object") return { kind: "ignore", why: "not a message we read" };
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  if (type === "checkout.session.completed") {
    const customerId = idOf(object.customer);
    if (object.mode !== "subscription" || !customerId) return { kind: "ignore", why: "not a subscription checkout" };
    return { kind: "link", target: { subscriberId: ourId(object.client_reference_id) ?? ourId(metadata.subscriber_id), customerId }, customerId, subscriptionId: idOf(object.subscription) };
  }
  if (type === "customer.subscription.created" || type === "customer.subscription.updated" || type === "customer.subscription.deleted") {
    const customerId = idOf(object.customer);
    const subscriptionId = text(object.id);
    const providerStatus = type === "customer.subscription.deleted" ? "canceled" : text(object.status);
    if (!customerId || !subscriptionId || !providerStatus) return { kind: "ignore", why: "subscription message without its ids" };
    // The paid-through date sits on the subscription in older API versions and on its first item in newer ones. A trial runs to trial_end.
    const firstItem = ((object.items as { data?: Array<Record<string, unknown>> } | undefined)?.data ?? [])[0];
    const periodEndsAt = (providerStatus === "trialing" ? seconds(object.trial_end) : null) ?? seconds(object.current_period_end) ?? seconds(firstItem?.current_period_end);
    return { kind: "status", target: { subscriberId: ourId(metadata.subscriber_id), customerId }, customerId, subscriptionId, providerStatus, periodEndsAt, at: seconds(e.created) ?? new Date() };
  }
  return { kind: "ignore", why: `${type} is not read` };
}

/**
 * What a plan changes on the row it was matched to. Null when nothing should change: a message about a
 * different customer than the one already on the row, or about an older subscription of theirs.
 */
export function billingChangeFor(row: BillingRow, plan: Exclude<BillingPlan, { kind: "ignore" }>): BillingChange | null {
  if (row.billingCustomerId && row.billingCustomerId !== plan.customerId) return null;
  if (plan.kind === "link") return { billingCustomerId: plan.customerId, ...(plan.subscriptionId ? { billingSubscriptionId: plan.subscriptionId } : {}) };
  // An old subscription ending must not shut the office of someone who has since subscribed again.
  if (plan.providerStatus === "canceled" && row.billingSubscriptionId && row.billingSubscriptionId !== plan.subscriptionId) return null;
  const next = applySubscriptionEvent(row, { providerStatus: plan.providerStatus, periodEndsAt: plan.periodEndsAt, at: plan.at });
  return {
    ...next, billingCustomerId: plan.customerId, billingSubscriptionId: plan.subscriptionId,
    // One trial per person: the day the first one started is kept for good.
    ...(next.status === "trialing" && !row.trialStartedAt ? { trialStartedAt: plan.at } : {}),
  };
}
