import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  BILLING_SETTING, billingKeyStatus, checkoutParams, handleBillingMessage, loadBillingKeys, openBillingPortal, openCheckout, paymentsOpen, saveBillingKeys, tidyBillingSecret, tidyWebhookSecret,
  type BillingRowStore, type BillingRowWithClock, type SettingsStore,
} from "./apartmentsBillingDoor";

/* Made-up keys, ids and people. No call leaves the test. */
const NOW = new Date("2026-12-24T18:00:00Z");
const T = Math.floor(NOW.getTime() / 1000);
const SEAL = "a-test-server-secret-of-good-length";
// Put together from pieces so no key-shaped text sits in the repo; it is not a real key.
const SK = ["sk", "test", "madeUpSecretKeyForTests0000abcd"].join("_");
const WH = "whsec_madeUpSigningSecretForTests0wxyz";
const ORIGIN = "https://site.example";

function settings() {
  const saved = new Map<string, string>();
  const store: SettingsStore = { get: async (keys) => keys.filter((key) => saved.has(key)).map((key) => ({ key, value: saved.get(key)! })), set: async (key, value) => { saved.set(key, value); } };
  return { saved, store };
}
function rows(initial: Partial<BillingRowWithClock>[] = [{}]) {
  const list = initial.map((over, index): BillingRowWithClock => ({ id: 12 + index, status: "none", periodEndsAt: null, pastDueSince: null, billingCustomerId: null, billingSubscriptionId: null, trialStartedAt: null, billingEventAt: null, ...over }));
  const store: BillingRowStore = { byId: async (id) => list.find((row) => row.id === id) ?? null, byCustomer: async (customerId) => list.find((row) => row.billingCustomerId === customerId) ?? null, update: async (id, change) => { Object.assign(list.find((row) => row.id === id)!, change); } };
  return { list, store };
}
const signed = (event: unknown, secret = WH, t = T) => { const body = JSON.stringify(event); return { body: Buffer.from(body), header: `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}` }; };
const send = (store: BillingRowStore, event: unknown, secret = WH) => { const message = signed(event, secret); return handleBillingMessage({ webhookSecret: WH, rows: store, now: () => NOW }, message.body, message.header); };
const subEvent = (type: string, object: Record<string, unknown>, created = T) => ({ type, created, data: { object: { id: "sub_A", customer: "cus_A", ...object } } });

describe("Peter's two payment keys", () => {
  it("are sealed before they are saved and never come back out to a screen", async () => {
    const s = settings();
    expect(await saveBillingKeys(s.store, { secretKey: ` ${SK} `, webhookSecret: WH }, SEAL)).toEqual({ ok: true });
    const stored = JSON.stringify([...s.saved.entries()]);
    expect(stored).not.toContain(SK);
    expect(stored).not.toContain(WH);
    const keys = await loadBillingKeys(s.store, SEAL);
    expect(keys).toMatchObject({ secretKey: SK, webhookSecret: WH });
    const shown = billingKeyStatus(keys);
    expect(shown).toEqual({ secretKey: "test ends abcd", webhookSecret: "ends wxyz", open: true, webhookPath: "/api/apartments/billing/webhook" });
    expect(JSON.stringify(shown)).not.toContain(SK.slice(0, 20));
  });

  it("payments stay shut until both keys are saved", async () => {
    const s = settings();
    expect(paymentsOpen(await loadBillingKeys(s.store, SEAL))).toBe(false);
    await saveBillingKeys(s.store, { secretKey: SK }, SEAL);
    expect(billingKeyStatus(await loadBillingKeys(s.store, SEAL))).toMatchObject({ secretKey: "test ends abcd", webhookSecret: null, open: false });
    await saveBillingKeys(s.store, { webhookSecret: WH }, SEAL);
    expect(paymentsOpen(await loadBillingKeys(s.store, SEAL))).toBe(true);
    // The server secret changed: the keys no longer open, so payments shut instead of half working.
    expect(paymentsOpen(await loadBillingKeys(s.store, "another-server-secret-entirely"))).toBe(false);
  });

  it("refuses anything that is not in Stripe's shape, and saves nothing then", async () => {
    const s = settings();
    expect(tidyBillingSecret("pk_test_publishableKeysCannotOpenACheckout")).toBeNull();
    expect(tidyBillingSecret(["sk", "live", "madeUpLiveKeyForTests000000"].join("_"))?.mode).toBe("live");
    expect(tidyWebhookSecret("sk_test_notASigningSecret00000")).toBeNull();
    expect(await saveBillingKeys(s.store, { secretKey: "hello", webhookSecret: WH }, SEAL)).toMatchObject({ ok: false });
    expect(await saveBillingKeys(s.store, { secretKey: SK, webhookSecret: "nope" }, SEAL)).toMatchObject({ ok: false });
    expect(await saveBillingKeys(s.store, {}, SEAL)).toEqual({ ok: false, message: "Paste a key first." });
    expect(s.saved.size).toBe(0);
    expect(Object.values(BILLING_SETTING).every((key) => key.startsWith("apartments_billing_"))).toBe(true);
  });
});

describe("the checkout page", () => {
  const input = { subscriberId: 12, email: "jo@example.com", customerId: null, trial: true, origin: ORIGIN };

  it("asks for $19.99 a month with a 7-day trial, tied to our subscriber", () => {
    const params = Object.fromEntries(checkoutParams(input));
    expect(params).toMatchObject({
      mode: "subscription", client_reference_id: "12", customer_email: "jo@example.com", "line_items[0][price_data][unit_amount]": "1999", "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][recurring][interval]": "month", "subscription_data[trial_period_days]": "7", "subscription_data[metadata][subscriber_id]": "12",
      success_url: "https://site.example/apartments/agents?paid=1", cancel_url: "https://site.example/apartments/agents",
    });
    expect(params).not.toHaveProperty("customer");
  });

  it("gives no second trial, and keeps a returning subscriber's customer", () => {
    const params = Object.fromEntries(checkoutParams({ ...input, trial: false, customerId: "cus_A" }));
    expect(params).not.toHaveProperty("subscription_data[trial_period_days]");
    expect(params).toMatchObject({ customer: "cus_A" });
    expect(params).not.toHaveProperty("customer_email");
  });

  it("calls nobody while payments are not open", async () => {
    let calls = 0;
    const fetcher = (async () => { calls += 1; return new Response("{}"); }) as typeof fetch;
    expect(await openCheckout({ secretKey: null, webhookSecret: null }, input, fetcher)).toEqual({ ok: false, message: "Payments are not open yet." });
    expect(await openCheckout({ secretKey: SK, webhookSecret: null }, input, fetcher)).toEqual({ ok: false, message: "Payments are not open yet." });
    expect(await openBillingPortal({ secretKey: SK }, { customerId: null, origin: ORIGIN }, fetcher)).toMatchObject({ ok: false });
    expect(calls).toBe(0);
  });

  it("hands the browser only a page on the payment company's own site", async () => {
    const seen: { url: string; auth: string; body: string }[] = [];
    const answer = (url: unknown, status = 200) => (async (target: RequestInfo | URL, init?: RequestInit) => { seen.push({ url: String(target), auth: (init?.headers as Record<string, string>).Authorization, body: String(init?.body) }); return new Response(JSON.stringify({ url }), { status }); }) as typeof fetch;
    const keys = { secretKey: SK, webhookSecret: WH };
    expect(await openCheckout(keys, input, answer("https://checkout.stripe.com/c/pay/cs_test_madeUp"))).toEqual({ ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_madeUp" });
    expect(seen[0]).toMatchObject({ url: "https://api.stripe.com/v1/checkout/sessions", auth: `Bearer ${SK}` });
    expect(seen[0].body).toContain("client_reference_id=12");
    for (const bad of ["https://evil.example/pay", "http://checkout.stripe.com/x", "https://stripe.com.evil.example/x", null, 5]) expect((await openCheckout(keys, input, answer(bad))).ok).toBe(false);
    const failed = await openCheckout(keys, input, answer("https://checkout.stripe.com/c/x", 402));
    expect(failed).toEqual({ ok: false, message: "The payment page did not open. Try again in a minute." });
    expect(await openBillingPortal(keys, { customerId: "cus_A", origin: ORIGIN }, answer("https://billing.stripe.com/p/session/test_madeUp"))).toMatchObject({ ok: true });
    expect(seen.at(-1)).toMatchObject({ url: "https://api.stripe.com/v1/billing_portal/sessions" });
    expect(await openCheckout(keys, input, (async () => { throw new Error("offline"); }) as typeof fetch)).toMatchObject({ ok: false });
  });
});

describe("the door the payment messages come in through", () => {
  it("a full sign-up: checkout ties the account, the trial opens it, a payment keeps it open", async () => {
    const r = rows();
    expect(await send(r.store, { type: "checkout.session.completed", created: T, data: { object: { mode: "subscription", client_reference_id: "12", customer: "cus_A", subscription: "sub_A" } } })).toEqual({ status: 200, result: "applied" });
    expect(r.list[0]).toMatchObject({ billingCustomerId: "cus_A", billingSubscriptionId: "sub_A", status: "none" });
    expect(await send(r.store, subEvent("customer.subscription.created", { status: "trialing", trial_end: T + 7 * 86400 }))).toEqual({ status: 200, result: "applied" });
    expect(r.list[0]).toMatchObject({ status: "trialing", periodEndsAt: new Date((T + 7 * 86400) * 1000), trialStartedAt: NOW, billingEventAt: NOW });
    expect(await send(r.store, subEvent("customer.subscription.updated", { status: "active", current_period_end: T + 37 * 86400 }, T + 60))).toMatchObject({ result: "applied" });
    expect(r.list[0]).toMatchObject({ status: "active", trialStartedAt: NOW });
  });

  it("changes nothing on a message that is not signed with the signing secret", async () => {
    const r = rows([{ billingCustomerId: "cus_A" }]);
    expect(await send(r.store, subEvent("customer.subscription.updated", { status: "active", current_period_end: T + 86400 }), "whsec_someoneElsesSecret000000")).toEqual({ status: 400, result: "bad_signature" });
    const message = signed(subEvent("customer.subscription.updated", { status: "active" }));
    expect(await handleBillingMessage({ webhookSecret: WH, rows: r.store, now: () => NOW }, Buffer.from(`${message.body.toString()} `), message.header)).toMatchObject({ status: 400 });
    expect(await handleBillingMessage({ webhookSecret: WH, rows: r.store, now: () => NOW }, message.body, "")).toMatchObject({ status: 400 });
    expect(await handleBillingMessage({ webhookSecret: null, rows: r.store, now: () => NOW }, message.body, message.header)).toEqual({ status: 503, result: "not_open" });
    expect(r.list[0].status).toBe("none");
  });

  it("an older message arriving late never overwrites a newer one", async () => {
    const r = rows([{ billingCustomerId: "cus_A", billingSubscriptionId: "sub_A" }]);
    await send(r.store, subEvent("customer.subscription.updated", { status: "active", current_period_end: T + 30 * 86400 }, T));
    expect(await send(r.store, subEvent("customer.subscription.updated", { status: "past_due", current_period_end: T }, T - 120))).toEqual({ status: 200, result: "older" });
    expect(r.list[0].status).toBe("active");
  });

  it("finds the account by our id or by the customer id, and never touches anyone else", async () => {
    const r = rows([{ billingCustomerId: "cus_A", billingSubscriptionId: "sub_A" }, { billingCustomerId: "cus_B", billingSubscriptionId: "sub_B", status: "active" }]);
    await send(r.store, subEvent("customer.subscription.deleted", {}));
    expect(r.list.map((row) => row.status)).toEqual(["canceled", "active"]);
    // Our id says subscriber 13, the customer on the message is someone else's: nothing changes.
    expect(await send(r.store, subEvent("customer.subscription.updated", { status: "canceled", metadata: { subscriber_id: "13" } }, T + 5))).toEqual({ status: 200, result: "ignored" });
    expect(r.list[1].status).toBe("active");
    expect(await send(r.store, subEvent("customer.subscription.updated", { customer: "cus_NOBODY", status: "active" }))).toEqual({ status: 200, result: "no_account" });
    expect(await send(r.store, { type: "invoice.paid", data: { object: {} } })).toEqual({ status: 200, result: "ignored" });
  });
});
