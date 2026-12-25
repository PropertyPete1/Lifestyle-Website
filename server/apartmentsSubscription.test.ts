import { describe, expect, it } from "vitest";
import { LDR_GUEST_CARD, blankGuestCard, guestCardText } from "../shared/apartmentsLeasing";
import { crmKeyLast4, openCrmKey, sealCrmKey } from "./apartmentsSecrets";
import { applySubscriptionEvent, subscriptionStatusFrom, SUBSCRIPTION_GRACE_DAYS, SUBSCRIPTION_PLAN, blankBrokerProfile, brokerProfileProblems, cleanBrokerProfile, guestCardBrokerage, subscriptionAccess, tidyLicense, tidyPhone, type BrokerProfile } from "../shared/apartmentsSubscription";

const NOW = new Date("2026-12-24T18:00:00Z");
const inDays = (days: number) => new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000);
const profile: BrokerProfile = { brokerageName: "Hill Country  Homes", brokerageLicense: "# 9001234", brokerName: "Dana Cole", brokerPhone: "(512) 555-0100", brokerEmail: "Dana@HillCountryHomes.com ", addressLine: "100 Main St, Suite 4", cityLine: "Austin, TX 78701" };

describe("the plan", () => {
  it("is $19.99 a month", () => {
    expect(SUBSCRIPTION_PLAN).toMatchObject({ priceCents: 1999, priceLabel: "$19.99", every: "month" });
  });
});

describe("who has access", () => {
  it("opens the office for an active subscriber", () => {
    expect(subscriptionAccess({ status: "active", periodEndsAt: inDays(10) }, NOW)).toMatchObject({ open: true, reason: "active" });
    // The payment company says it is active: a late period date on our side never locks a paying subscriber out.
    expect(subscriptionAccess({ status: "active", periodEndsAt: inDays(-1) }, NOW).open).toBe(true);
  });

  it("keeps it shut for someone who never subscribed", () => {
    const access = subscriptionAccess({ status: "none", periodEndsAt: null }, NOW);
    expect(access).toMatchObject({ open: false, reason: "not_subscribed" });
    expect(access.line).toBe("Subscribe for $19.99 a month to open your office.");
  });

  it("runs a trial to its last day and no further", () => {
    expect(subscriptionAccess({ status: "trialing", periodEndsAt: inDays(2.5) }, NOW)).toMatchObject({ open: true, reason: "trial", daysLeft: 3, line: "Free trial: 3 days left." });
    expect(subscriptionAccess({ status: "trialing", periodEndsAt: inDays(0.5) }, NOW).line).toBe("Free trial: 1 day left.");
    expect(subscriptionAccess({ status: "trialing", periodEndsAt: inDays(-0.01) }, NOW)).toMatchObject({ open: false, reason: "trial_over" });
    expect(subscriptionAccess({ status: "trialing", periodEndsAt: null }, NOW).open).toBe(false);
  });

  it("gives a failed payment a week to be fixed, then shuts", () => {
    expect(SUBSCRIPTION_GRACE_DAYS).toBe(7);
    expect(subscriptionAccess({ status: "past_due", periodEndsAt: inDays(-2), pastDueSince: inDays(-2) }, NOW)).toMatchObject({ open: true, reason: "grace", daysLeft: 5 });
    expect(subscriptionAccess({ status: "past_due", periodEndsAt: inDays(-8), pastDueSince: inDays(-7.01) }, NOW)).toMatchObject({ open: false, reason: "payment_failed" });
    // No date for the failure: the grace days run from the end of the paid period.
    expect(subscriptionAccess({ status: "past_due", periodEndsAt: inDays(-6) }, NOW).open).toBe(true);
    expect(subscriptionAccess({ status: "past_due", periodEndsAt: inDays(-8) }, NOW).open).toBe(false);
  });

  it("lets a canceled subscriber keep what they paid for, and not a day more", () => {
    expect(subscriptionAccess({ status: "canceled", periodEndsAt: inDays(12) }, NOW)).toMatchObject({ open: true, reason: "paid_through", daysLeft: 12 });
    expect(subscriptionAccess({ status: "canceled", periodEndsAt: inDays(-1) }, NOW)).toMatchObject({ open: false, reason: "ended" });
    expect(subscriptionAccess({ status: "canceled", periodEndsAt: "not a date" }, NOW).open).toBe(false);
  });
});

describe("a subscriber's own broker details", () => {
  it("tidies what was typed", () => {
    expect(cleanBrokerProfile(profile)).toEqual({ brokerageName: "Hill Country Homes", brokerageLicense: "9001234", brokerName: "Dana Cole", brokerPhone: "512-555-0100", brokerEmail: "dana@hillcountryhomes.com", addressLine: "100 Main St, Suite 4", cityLine: "Austin, TX 78701" });
    expect(tidyPhone("+1 512 555 0100")).toBe("512-555-0100");
    expect(tidyPhone("555-0100")).toBe("555-0100");
    expect(tidyLicense("0456789")).toBe("0456789");
    expect(tidyLicense("TX-ABC")).toBe("");
    expect(tidyLicense("12")).toBe("");
  });

  it("says what is missing, and nothing when it is complete", () => {
    expect(brokerProfileProblems(profile)).toEqual([]);
    expect(brokerProfileProblems(blankBrokerProfile)).toHaveLength(6);
    expect(brokerProfileProblems({ ...profile, brokerageLicense: "pending" })).toEqual(["Add your brokerage's Texas license number (digits only)."]);
    expect(brokerProfileProblems({ ...profile, brokerPhone: "555-0100" })).toEqual(["Add your broker's phone, with the area code."]);
    expect(brokerProfileProblems({ ...profile, brokerEmail: "dana at example" })).toEqual(["Add your broker's email."]);
    expect(brokerProfileProblems({ ...profile, cityLine: "" })).toEqual(["Add your brokerage's mailing address."]);
  });
});

describe("the guest card for an outside agent", () => {
  const agent = { name: "Riley Park", email: "riley@hillcountryhomes.com", phone: "512-555-0199" };
  const client = { id: null, name: "Jane Doe", email: "jane@example.com", phone: "210-555-0101" };
  const guest = { ...blankGuestCard, community: "The Standard at Stone Oak", leasingContact: "Kim", moveIn: "2027-01-15", budget: "1800", unitType: "1 Bedroom" };

  it("carries their broker everywhere and never names Lifestyle Design Realty", () => {
    const text = guestCardText(agent, client, guest, "2026-12-24", guestCardBrokerage(profile));
    expect(text.startsWith("HILL COUNTRY HOMES\n100 Main St, Suite 4 • Austin, TX 78701\n512-555-0100 • dana@hillcountryhomes.com")).toBe(true);
    expect(text).toContain("registers the prospect below as a client of Hill Country Homes.");
    expect(text).toContain("Hill Country Homes • TX Licensed Brokerage #9001234");
    expect(text).toContain("Registered By: Hill Country Homes");
    expect(text).toContain("Hill Country Homes has registered this prospect and is entitled to the agreed referral commission");
    expect(text.trimEnd().endsWith("Hill Country Homes • Broker: Dana Cole • Riley Park")).toBe(true);
    expect(text).not.toMatch(/lifestyle design|LDR|steven@|99-1495874|26031/i);
    // The client and the community are the same as on ours.
    expect(text).toContain("Jane Doe");
    expect(text).toContain("Community: The Standard at Stone Oak");
    expect(text).toContain("Monthly Budget: $1,800");
  });

  it("leaves our own guest card exactly as it was", () => {
    const ours = guestCardText(agent, client, guest, "2026-12-24");
    expect(ours).toBe(guestCardText(agent, client, guest, "2026-12-24", LDR_GUEST_CARD));
    expect(ours.startsWith("LIFESTYLE DESIGN REALTY\nP.O. Box 26031 • Austin, TX 78755")).toBe(true);
    expect(ours).toContain("Registered By: LDR");
    expect(ours).toContain("Lifestyle Design Realty • TX Licensed Brokerage");
    expect(ours.trimEnd().endsWith("Lifestyle Design Realty, LLC • EIN 99-1495874 • Riley Park")).toBe(true);
  });
});

describe("the payment company's words", () => {
  it("maps onto ours, and an unknown word lets nobody in", () => {
    expect(subscriptionStatusFrom("active")).toBe("active");
    expect(subscriptionStatusFrom(" Trialing ")).toBe("trialing");
    expect(subscriptionStatusFrom("past_due")).toBe("past_due");
    expect(subscriptionStatusFrom("unpaid")).toBe("past_due");
    expect(subscriptionStatusFrom("canceled")).toBe("canceled");
    expect(subscriptionStatusFrom("incomplete_expired")).toBe("canceled");
    for (const word of ["incomplete", "paused", "", "something_new", null, undefined]) expect(subscriptionStatusFrom(word)).toBe("none");
    expect(subscriptionAccess({ status: subscriptionStatusFrom("something_new"), periodEndsAt: inDays(30) }, NOW).open).toBe(false);
  });

  it("starts the grace clock at the first failed payment and clears it when one goes through", () => {
    const paid = { status: "active" as const, periodEndsAt: inDays(-1), pastDueSince: null };
    const failed = applySubscriptionEvent(paid, { providerStatus: "past_due", periodEndsAt: null, at: NOW });
    expect(failed).toEqual({ status: "past_due", periodEndsAt: inDays(-1), pastDueSince: NOW });
    // A second failure three days later does not restart the week.
    const again = applySubscriptionEvent(failed, { providerStatus: "past_due", periodEndsAt: null, at: inDays(3) });
    expect(again.pastDueSince).toEqual(NOW);
    expect(subscriptionAccess(again, inDays(6)).open).toBe(true);
    expect(subscriptionAccess(again, inDays(7.1)).open).toBe(false);
    const fixed = applySubscriptionEvent(again, { providerStatus: "active", periodEndsAt: inDays(30), at: inDays(4) });
    expect(fixed).toEqual({ status: "active", periodEndsAt: inDays(30), pastDueSince: null });
  });

  it("keeps the paid-through date when a subscription is canceled", () => {
    const canceled = applySubscriptionEvent({ status: "active", periodEndsAt: inDays(12), pastDueSince: null }, { providerStatus: "canceled", periodEndsAt: null, at: NOW });
    expect(canceled).toEqual({ status: "canceled", periodEndsAt: inDays(12), pastDueSince: null });
    expect(subscriptionAccess(canceled, NOW)).toMatchObject({ open: true, reason: "paid_through" });
  });
});

describe("a subscriber's CRM key at rest", () => {
  const SECRET = "test-secret-for-sealing-0123456789";
  const KEY = "made_up_key_for_tests_ab12";

  it("seals and opens, and never stores the key itself", () => {
    const sealed = sealCrmKey(`  ${KEY} `, SECRET);
    expect(sealed).not.toContain(KEY);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(openCrmKey(sealed, SECRET)).toBe(KEY);
    // The same key sealed twice looks different each time.
    expect(sealCrmKey(KEY, SECRET)).not.toBe(sealed);
  });

  it("opens nothing that was changed, cut short or sealed under another secret", () => {
    const sealed = sealCrmKey(KEY, SECRET);
    const parts = sealed.split(".");
    expect(openCrmKey(sealed, "another-secret-0123456789abcdef")).toBeNull();
    expect(openCrmKey([parts[0], parts[1], parts[2], `${parts[3].slice(0, -2)}AA`].join("."), SECRET)).toBeNull();
    expect(openCrmKey(parts.slice(0, 3).join("."), SECRET)).toBeNull();
    expect(openCrmKey(`v2.${parts.slice(1).join(".")}`, SECRET)).toBeNull();
    expect(openCrmKey(null, SECRET)).toBeNull();
    expect(openCrmKey("", SECRET)).toBeNull();
  });

  it("refuses to seal without a server secret or without a key", () => {
    expect(() => sealCrmKey(KEY, "")).toThrow(/server secret/);
    expect(() => sealCrmKey("   ", SECRET)).toThrow(/no key/);
    expect(openCrmKey(sealCrmKey(KEY, SECRET), "")).toBeNull();
  });

  it("shows only the last four characters, and nothing of a key too short to hide", () => {
    expect(crmKeyLast4(KEY)).toBe("ab12");
    expect(crmKeyLast4("short")).toBeNull();
  });
});
