import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { subscriptionAccess } from "../shared/apartmentsSubscription";
import { BILLING_SIGNATURE_TOLERANCE_SECONDS, billingChangeFor, planBillingEvent, verifyStripeSignature, type BillingRow } from "./apartmentsBilling";

/* Made-up ids and a made-up signing secret. Nothing here talks to a payment company. */
const NOW = new Date("2026-12-24T18:00:00Z");
const T = Math.floor(NOW.getTime() / 1000);
const SECRET = "whsec_madeUpSigningSecretForTests";
const sign = (body: string, t = T, secret = SECRET) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
const row = (over: Partial<BillingRow> = {}): BillingRow => ({ id: 12, status: "none", periodEndsAt: null, pastDueSince: null, billingCustomerId: null, billingSubscriptionId: null, trialStartedAt: null, ...over });
const subscription = (type: string, object: Record<string, unknown>, created = T) => ({ type, created, data: { object: { id: "sub_A", customer: "cus_A", ...object } } });

describe("is the message really from the payment company", () => {
  const body = JSON.stringify({ id: "evt_1", type: "customer.subscription.updated" });

  it("accepts a message signed with the signing secret", () => {
    expect(verifyStripeSignature(body, sign(body), SECRET, NOW)).toEqual({ ok: true });
    expect(verifyStripeSignature(Buffer.from(body), sign(body), SECRET, NOW)).toEqual({ ok: true });
    // The secret was rolled: the header carries the old and the new signature; one match is enough.
    expect(verifyStripeSignature(body, `${sign(body, T, "whsec_someOlderSecret00")},v1=${sign(body).split("v1=")[1]}`, SECRET, NOW)).toEqual({ ok: true });
  });

  it("refuses a changed body, a wrong secret, a missing header and a missing secret", () => {
    expect(verifyStripeSignature(`${body} `, sign(body), SECRET, NOW)).toEqual({ ok: false, reason: "no_match" });
    expect(verifyStripeSignature(body, sign(body, T, "whsec_notTheRightSecret0"), SECRET, NOW)).toEqual({ ok: false, reason: "no_match" });
    for (const header of [null, "", "v1=abc", `t=${T}`, `t=${T},v1=zz`, "garbage"]) expect(verifyStripeSignature(body, header, SECRET, NOW)).toEqual({ ok: false, reason: "bad_header" });
    for (const secret of [null, "", "short"]) expect(verifyStripeSignature(body, sign(body), secret, NOW)).toEqual({ ok: false, reason: "no_secret" });
  });

  it("refuses a real message played back later", () => {
    const old = T - BILLING_SIGNATURE_TOLERANCE_SECONDS - 1;
    expect(verifyStripeSignature(body, sign(body, old), SECRET, NOW)).toEqual({ ok: false, reason: "too_old" });
    expect(verifyStripeSignature(body, sign(body, T - BILLING_SIGNATURE_TOLERANCE_SECONDS + 5), SECRET, NOW)).toEqual({ ok: true });
  });
});

describe("what a message changes", () => {
  it("checkout finished: ties our subscriber to their customer, and opens nothing by itself", () => {
    const plan = planBillingEvent({ type: "checkout.session.completed", created: T, data: { object: { mode: "subscription", client_reference_id: "12", customer: "cus_A", subscription: "sub_A" } } });
    expect(plan).toEqual({ kind: "link", target: { subscriberId: 12, customerId: "cus_A" }, customerId: "cus_A", subscriptionId: "sub_A" });
    if (plan.kind !== "link") throw new Error("expected a link");
    expect(billingChangeFor(row(), plan)).toEqual({ billingCustomerId: "cus_A", billingSubscriptionId: "sub_A" });
    expect(planBillingEvent({ type: "checkout.session.completed", data: { object: { mode: "payment", customer: "cus_A" } } }).kind).toBe("ignore");
  });

  it("a trial starts: the office opens until the trial's last day, and the trial is marked used", () => {
    const trialEnd = T + 7 * 86400;
    const plan = planBillingEvent(subscription("customer.subscription.created", { status: "trialing", trial_end: trialEnd, current_period_end: trialEnd, metadata: { subscriber_id: "12" } }));
    if (plan.kind !== "status") throw new Error("expected a status");
    expect(plan.target).toEqual({ subscriberId: 12, customerId: "cus_A" });
    const change = billingChangeFor(row(), plan)!;
    expect(change).toMatchObject({ status: "trialing", periodEndsAt: new Date(trialEnd * 1000), pastDueSince: null, billingCustomerId: "cus_A", billingSubscriptionId: "sub_A", trialStartedAt: NOW });
    expect(subscriptionAccess({ status: change.status!, periodEndsAt: change.periodEndsAt! }, NOW)).toMatchObject({ open: true, reason: "trial", daysLeft: 7 });
    // A later message never moves the day the first trial started.
    const firstTrial = new Date("2026-11-01T00:00:00Z");
    expect(billingChangeFor(row({ trialStartedAt: firstTrial }), plan)).not.toHaveProperty("trialStartedAt");
  });

  it("reads the paid-through date from the newer shape too", () => {
    const end = T + 30 * 86400;
    const plan = planBillingEvent(subscription("customer.subscription.updated", { status: "active", items: { data: [{ current_period_end: end }] } }));
    expect(plan).toMatchObject({ kind: "status", providerStatus: "active", periodEndsAt: new Date(end * 1000) });
  });

  it("a failed payment starts the grace days once; a payment that goes through clears them", () => {
    const failed = planBillingEvent(subscription("customer.subscription.updated", { status: "past_due", current_period_end: T - 86400 }));
    if (failed.kind !== "status") throw new Error("expected a status");
    const first = billingChangeFor(row({ status: "active", billingCustomerId: "cus_A", billingSubscriptionId: "sub_A" }), failed)!;
    expect(first).toMatchObject({ status: "past_due", pastDueSince: NOW });
    const earlier = new Date(NOW.getTime() - 3 * 86400_000);
    expect(billingChangeFor(row({ status: "past_due", pastDueSince: earlier, billingCustomerId: "cus_A", billingSubscriptionId: "sub_A" }), failed)!.pastDueSince).toEqual(earlier);
    const paid = planBillingEvent(subscription("customer.subscription.updated", { status: "active", current_period_end: T + 30 * 86400 }));
    if (paid.kind !== "status") throw new Error("expected a status");
    expect(billingChangeFor(row({ status: "past_due", pastDueSince: earlier, billingCustomerId: "cus_A", billingSubscriptionId: "sub_A" }), paid)).toMatchObject({ status: "active", pastDueSince: null });
  });

  it("canceled: they keep what they paid for, then it shuts", () => {
    const paidThrough = new Date(NOW.getTime() + 10 * 86400_000);
    const plan = planBillingEvent(subscription("customer.subscription.deleted", { status: "active" }));
    if (plan.kind !== "status") throw new Error("expected a status");
    const change = billingChangeFor(row({ status: "active", periodEndsAt: paidThrough, billingCustomerId: "cus_A", billingSubscriptionId: "sub_A" }), plan)!;
    expect(change).toMatchObject({ status: "canceled", periodEndsAt: paidThrough });
    expect(subscriptionAccess({ status: "canceled", periodEndsAt: paidThrough }, NOW).open).toBe(true);
    expect(subscriptionAccess({ status: "canceled", periodEndsAt: paidThrough }, new Date(paidThrough.getTime() + 1)).open).toBe(false);
  });

  it("never changes someone else's row, and an old subscription ending never shuts a new one", () => {
    const plan = planBillingEvent(subscription("customer.subscription.updated", { status: "active", current_period_end: T + 86400 }));
    if (plan.kind !== "status") throw new Error("expected a status");
    expect(billingChangeFor(row({ billingCustomerId: "cus_SOMEONE_ELSE" }), plan)).toBeNull();
    const oldEnded = planBillingEvent(subscription("customer.subscription.deleted", { id: "sub_OLD" }));
    if (oldEnded.kind !== "status") throw new Error("expected a status");
    expect(billingChangeFor(row({ status: "active", billingCustomerId: "cus_A", billingSubscriptionId: "sub_A" }), oldEnded)).toBeNull();
  });

  it("a status word we do not know lets nobody in", () => {
    const plan = planBillingEvent(subscription("customer.subscription.updated", { status: "some_new_word", current_period_end: T + 86400 }));
    if (plan.kind !== "status") throw new Error("expected a status");
    expect(billingChangeFor(row({ billingCustomerId: "cus_A" }), plan)).toMatchObject({ status: "none" });
  });

  it("ignores every other message and anything in an odd shape", () => {
    for (const event of [null, undefined, "text", 5, {}, { type: "invoice.paid", data: { object: {} } }, { type: "customer.subscription.updated" }, { type: "customer.subscription.updated", data: { object: { id: "sub_A" } } }, { type: "customer.subscription.updated", data: { object: { customer: "cus_A", status: "active" } } }])
      expect(planBillingEvent(event).kind).toBe("ignore");
    // Our id is only ever a whole positive number.
    const odd = planBillingEvent({ type: "checkout.session.completed", data: { object: { mode: "subscription", customer: "cus_A", client_reference_id: "12; drop" } } });
    expect(odd).toMatchObject({ kind: "link", target: { subscriberId: null, customerId: "cus_A" } });
  });
});
