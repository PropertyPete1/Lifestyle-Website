import { OUTSIDE_PAY_METHODS, holdsAccountNumber, type DocumentBrokerage, type GuestCardBrokerage, type OutsidePayMethod } from "./apartmentsLeasing";

/**
 * The subscription for agents outside the brokerage (started Dec 24, 2026). Peter, Dec 23: "Subscription based"
 * for outside agents, $19.99 a month, with "their own broker details on the guest card".
 *
 * This file holds the parts that do not depend on which payment company is used: the plan, who has access and
 * when, and the subscriber's own broker details as they print on a guest card. Pure functions, tested in
 * server/apartmentsSubscription.test.ts. Nothing here takes a payment or talks to anyone.
 */

export const SUBSCRIPTION_PLAN = { name: "Lifestyle Design Locators", priceCents: 1999, priceLabel: "$19.99", every: "month" } as const;

/** How a subscription stands. The payment company's own words are mapped onto these when it is wired in. */
export const SUBSCRIPTION_STATUSES = ["none", "trialing", "active", "past_due", "canceled"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** A payment that failed keeps the office open this many days while the card is fixed. */
export const SUBSCRIPTION_GRACE_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

export type SubscriptionFacts = {
  status: SubscriptionStatus;
  /** The end of what has been paid for (or of the trial). */
  periodEndsAt: Date | string | null;
  /** When a payment first failed, for the grace days. */
  pastDueSince?: Date | string | null;
};
export type SubscriptionAccess = { open: boolean; reason: "active" | "trial" | "paid_through" | "grace" | "not_subscribed" | "trial_over" | "payment_failed" | "ended"; /** One plain line for the subscriber. */ line: string; /** Days left, where a clock is running. */ daysLeft: number | null };

const at = (value: Date | string | null | undefined): number | null => { if (!value) return null; const time = new Date(value).getTime(); return Number.isNaN(time) ? null : time; };
const daysLeft = (until: number, now: number) => Math.max(0, Math.ceil((until - now) / DAY));
const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

/**
 * Whether the office is open for a subscriber right now. Someone who cancels keeps what they paid for until the
 * period ends; a failed payment gets a week to be fixed; nobody is ever let in on a status alone that has run out.
 */
export function subscriptionAccess(facts: SubscriptionFacts, now: Date = new Date()): SubscriptionAccess {
  const time = now.getTime();
  const end = at(facts.periodEndsAt);
  const paidUp = end !== null && end > time;
  switch (facts.status) {
    case "active": return { open: true, reason: "active", line: `Your subscription is on: ${SUBSCRIPTION_PLAN.priceLabel} a ${SUBSCRIPTION_PLAN.every}.`, daysLeft: null };
    case "trialing":
      return paidUp ? { open: true, reason: "trial", line: `Free trial: ${days(daysLeft(end, time))} left.`, daysLeft: daysLeft(end, time) }
        : { open: false, reason: "trial_over", line: "Your free trial is over. Subscribe to keep your office.", daysLeft: 0 };
    case "past_due": {
      const since = at(facts.pastDueSince) ?? end ?? time;
      const graceEnd = since + SUBSCRIPTION_GRACE_DAYS * DAY;
      return graceEnd > time ? { open: true, reason: "grace", line: `Your last payment did not go through. Fix your card within ${days(daysLeft(graceEnd, time))} to keep your office.`, daysLeft: daysLeft(graceEnd, time) }
        : { open: false, reason: "payment_failed", line: "Your payment did not go through. Update your card to open your office again.", daysLeft: 0 };
    }
    case "canceled":
      return paidUp ? { open: true, reason: "paid_through", line: `Your subscription is canceled. Your office stays open ${days(daysLeft(end, time))} more.`, daysLeft: daysLeft(end, time) }
        : { open: false, reason: "ended", line: "Your subscription has ended. Subscribe again to open your office.", daysLeft: 0 };
    case "none": return { open: false, reason: "not_subscribed", line: `Subscribe for ${SUBSCRIPTION_PLAN.priceLabel} a ${SUBSCRIPTION_PLAN.every} to open your office.`, daysLeft: null };
  }
}

/**
 * The payment company's word for a subscription, as ours. These are the words Stripe uses; they are mapped here
 * so the rest of the site never depends on them. An unknown word is "none": nobody is let in on a word we do
 * not understand.
 */
export function subscriptionStatusFrom(providerStatus: string | null | undefined): SubscriptionStatus {
  switch ((providerStatus ?? "").trim().toLowerCase()) {
    case "trialing": return "trialing";
    case "active": return "active";
    case "past_due": case "unpaid": return "past_due";
    case "canceled": case "incomplete_expired": return "canceled";
    // "incomplete" (the first payment has not gone through) and "paused" are not access.
    default: return "none";
  }
}

/** What a payment event changes on a subscriber's row. `pastDueSince` is set the first time a payment fails and cleared when one goes through. */
export function applySubscriptionEvent(row: { status: SubscriptionStatus; periodEndsAt: Date | null; pastDueSince: Date | null }, event: { providerStatus: string; periodEndsAt: Date | null; at: Date }): { status: SubscriptionStatus; periodEndsAt: Date | null; pastDueSince: Date | null } {
  const status = subscriptionStatusFrom(event.providerStatus);
  return {
    status,
    // A canceled or failed subscription keeps the paid-through date it already had when the event carries none.
    periodEndsAt: event.periodEndsAt ?? row.periodEndsAt,
    pastDueSince: status === "past_due" ? row.pastDueSince ?? event.at : null,
  };
}

/* ── the subscriber's own broker, as it prints on a guest card ─────── */

export type BrokerProfile = {
  /** The brokerage's name as the public knows it. */
  brokerageName: string;
  /** The Texas (TREC) license number of the brokerage. */
  brokerageLicense: string;
  /** The broker a community should call about the commission. */
  brokerName: string;
  brokerPhone: string;
  brokerEmail: string;
  /** Street or P.O. box, then city, state and ZIP. */
  addressLine: string;
  cityLine: string;
};
export const blankBrokerProfile: BrokerProfile = { brokerageName: "", brokerageLicense: "", brokerName: "", brokerPhone: "", brokerEmail: "", addressLine: "", cityLine: "" };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
/** Ten digits as 512-555-0100; anything else is left as typed. */
export function tidyPhone(value: string): string {
  const digits = value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return digits.length === 10 ? `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}` : clean(value);
}
/** A TREC license number is digits, sometimes typed with spaces or a "#". Returns the digits, or "" when it cannot be one. */
export function tidyLicense(value: string): string {
  const digits = value.replace(/[\s#-]/g, "");
  return /^\d{4,10}$/.test(digits) ? digits : "";
}

export function cleanBrokerProfile(profile: BrokerProfile): BrokerProfile {
  return {
    brokerageName: clean(profile.brokerageName).slice(0, 120), brokerageLicense: tidyLicense(profile.brokerageLicense), brokerName: clean(profile.brokerName).slice(0, 120),
    brokerPhone: tidyPhone(profile.brokerPhone), brokerEmail: clean(profile.brokerEmail).toLowerCase().slice(0, 320), addressLine: clean(profile.addressLine).slice(0, 160), cityLine: clean(profile.cityLine).slice(0, 120),
  };
}

/** What is missing before a subscriber's guest card can go out, in plain words. Empty when the profile is complete. */
export function brokerProfileProblems(input: BrokerProfile): string[] {
  const profile = cleanBrokerProfile(input);
  return [
    profile.brokerageName.length >= 2 ? null : "Add your brokerage's name.",
    profile.brokerageLicense ? null : "Add your brokerage's Texas license number (digits only).",
    profile.brokerName.length >= 2 ? null : "Add your broker's name.",
    /^\d{3}-\d{3}-\d{4}$/.test(profile.brokerPhone) ? null : "Add your broker's phone, with the area code.",
    EMAIL.test(profile.brokerEmail) ? null : "Add your broker's email.",
    profile.addressLine.length >= 3 && profile.cityLine.length >= 3 ? null : "Add your brokerage's mailing address.",
  ].filter((line): line is string => line !== null);
}

/**
 * The guest card wording for a subscriber's own brokerage. Same layout as ours, with their broker everywhere ours
 * would be: Lifestyle Design Realty is not named anywhere on it, so the community registers the client to the
 * right brokerage. Call brokerProfileProblems first; a card is never sent on an incomplete profile.
 */
export function guestCardBrokerage(input: BrokerProfile): GuestCardBrokerage {
  const profile = cleanBrokerProfile(input);
  const name = profile.brokerageName;
  return {
    letterhead: `${name.toUpperCase()}\n${profile.addressLine} • ${profile.cityLine}\n${profile.brokerPhone} • ${profile.brokerEmail}`,
    intro: `This guest card registers the prospect below as a client of ${name}. All leasing activity for this prospect must be coordinated with the referring agent. Commission protections apply per the community’s referral agreement.`,
    noticeTitle: "Commission Protection Notice",
    notice: `${name} has registered this prospect and is entitled to the agreed referral commission upon lease execution. Please confirm receipt by contacting the agent above.`,
    agentLine: `${name} • TX Licensed Brokerage #${profile.brokerageLicense}`,
    registeredBy: name,
    footerName: `${name} • Broker: ${profile.brokerName}`,
  };
}

/* ── how their brokerage is paid, for the lease confirmation and the two invoices ── */

/**
 * What the lease confirmation and the invoices need beyond the guest card's details (Dec 24, 2026): the name a
 * check is made out to, an optional tax number, and how the brokerage is paid. Three ways only: a check to the
 * brokerage's mailing address, the community's vendor portal, or "contact my broker". No bank account, routing
 * number or Zelle address is ever asked for, stored or printed.
 */
export type BrokerBilling = {
  /** The brokerage's legal name when it differs from the name the public knows ("Smith Realty Group, LLC"). Blank means the same. */
  legalName: string;
  /** The brokerage's EIN, optional. Printed at the foot of the documents only when given. Never a Social Security number. */
  taxId: string;
  payBy: OutsidePayMethod | "";
  /** One optional line added under "Remit To" ("Reference the invoice number in the memo."). */
  payNote: string;
};
export const blankBrokerBilling: BrokerBilling = { legalName: "", taxId: "", payBy: "", payNote: "" };
export const BROKER_PAY_BY_LABELS: Record<OutsidePayMethod, string> = {
  check: "A check, made out to my brokerage and mailed to its address",
  portal: "Through the community's vendor portal",
  broker: "They contact my broker for how to pay",
};

/** An EIN as 12-3456789. "" for anything else, a number typed in the shape of a Social Security number included. */
export function tidyTaxId(value: string | null | undefined): string {
  const text = (value ?? "").trim().replace(/^EIN[\s:#]*/i, "");
  const m = /^(\d{2})-?(\d{7})$/.exec(text);
  return m ? `${m[1]}-${m[2]}` : "";
}

export function cleanBrokerBilling(billing: BrokerBilling): BrokerBilling {
  return {
    legalName: clean(billing.legalName).slice(0, 160), taxId: tidyTaxId(billing.taxId),
    payBy: (OUTSIDE_PAY_METHODS as readonly string[]).includes(billing.payBy) ? billing.payBy : "", payNote: clean(billing.payNote).slice(0, 200),
  };
}

/** Why what was typed cannot be saved at all. These are never stored: a number that is not an EIN, or a line holding an account number. */
export function brokerBillingRefusals(input: BrokerBilling): string[] {
  return [
    input.taxId.trim() && !tidyTaxId(input.taxId) ? "That does not look like an EIN (12-3456789). Leave the box empty if you are not sure. Never enter a Social Security number." : null,
    holdsAccountNumber(input.payNote) || holdsAccountNumber(input.legalName) ? "Take the long number out. Account, routing and phone numbers do not go in these boxes; your broker's phone already prints." : null,
  ].filter((line): line is string => line !== null);
}

/** What is still missing before the lease confirmation and the invoices can print their brokerage. Empty when they can. */
export function brokerBillingProblems(input: BrokerBilling): string[] {
  return [...brokerBillingRefusals(input), cleanBrokerBilling(input).payBy ? null : "Pick how your brokerage is paid."].filter((line): line is string => line !== null);
}

export function brokerBillingFromRow(row: { brokerLegalName: string | null; brokerTaxId: string | null; brokerPayBy: string | null; brokerPayNote: string | null }): BrokerBilling {
  return cleanBrokerBilling({ legalName: row.brokerLegalName ?? "", taxId: row.brokerTaxId ?? "", payBy: (row.brokerPayBy ?? "") as BrokerBilling["payBy"], payNote: row.brokerPayNote ?? "" });
}

/**
 * All four documents for a subscriber's own brokerage. Same layout as ours with their brokerage everywhere ours
 * would be. Lifestyle Design Realty, its P.O. box, tax number, Zelle and ACH lines and Steven's steps are not
 * on any of them (server/apartmentsDocBrokerage.test.ts holds that). Call brokerProfileProblems and
 * brokerBillingProblems first; nothing goes out on an incomplete profile.
 */
export function documentBrokerage(profileInput: BrokerProfile, billingInput: BrokerBilling): DocumentBrokerage {
  const profile = cleanBrokerProfile(profileInput);
  const billing = brokerBillingRefusals(billingInput).length ? { ...cleanBrokerBilling(billingInput), payNote: "", legalName: "" } : cleanBrokerBilling(billingInput);
  const name = profile.brokerageName;
  const legal = billing.legalName || name;
  const address = `${profile.addressLine}, ${profile.cityLine}`;
  const withTax = `${legal}${billing.taxId ? ` • EIN ${billing.taxId}` : ""}`;
  const extra = billing.payNote ? [billing.payNote] : [];
  const methods: DocumentBrokerage["payMethods"] = [
    { key: "check", label: `Check (${address})`, remit: [`Checks payable to ${legal}`, address, ...extra] },
    { key: "portal", label: "Via vendor portal (community system)", remit: ["Payment to be processed through the community vendor portal.", ...extra] },
    { key: "broker", label: `Contact my broker (${profile.brokerName})`, remit: [`For payment instructions, contact ${profile.brokerName} at ${profile.brokerPhone} or ${profile.brokerEmail}.`, ...extra] },
  ];
  return {
    ...guestCardBrokerage(profile),
    name, legalName: legal, ours: false, payTerms: "Due on Receipt",
    confirmationSignature: `By signing below, the leasing representative confirms the lease details above are accurate and acknowledges the referral commission agreement with ${name}.`,
    docFooter: `${withTax} • TX Brokerage License #${profile.brokerageLicense}`,
    invoiceLead: "",
    // The way they said they are paid comes first, so it is the one a new invoice starts with.
    payMethods: [...methods.filter((entry) => entry.key === billing.payBy), ...methods.filter((entry) => entry.key !== billing.payBy)],
    vendorNoteTitle: "Vendor Credentialing Note",
    vendorAction: `The GM or AM at the property must invite or approve ${name} as a vendor, not leasing staff. Ask your broker to contact them.`,
    vendorNote: `${name} needs to be approved as a vendor. The GM or AM at this community can invite or approve ${name} in {portal}. Contact ${profile.brokerName} at ${profile.brokerPhone}.`,
    listingHeader: [legal, profile.addressLine, profile.cityLine, profile.brokerEmail, profile.brokerPhone],
    listingMark: null,
    listingPay: [
      { key: "poBox", label: `Include the check option (${address})`, line: `Checks payable to ${legal} • ${address}` },
      { key: "ach", label: "Include \"contact my broker for other ways to pay\"", line: `For other ways to pay, contact ${profile.brokerName} at ${profile.brokerPhone} or ${profile.brokerEmail}` },
    ],
    listingNote: "We greatly appreciate your partnership and look forward to continuing to work together.",
    listingFooter: `${withTax} • ${address}`,
  };
}

/* ── their broker's notices on the pages their clients see ─────────── */

/**
 * A link a subscriber gives to their own brokerage's Information About Brokerage Services form. Only a plain
 * https address is kept (no sign-in parts, no odd ports), because it is shown to their clients as a link.
 * Returns "" when it cannot be one.
 */
export function tidyNoticeUrl(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  if (!text || text.length > 500) return "";
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`); } catch { return ""; }
  if (url.protocol !== "https:" || url.username || url.password || url.port || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url.hostname)) return "";
  return url.toString().slice(0, 500);
}

/** What the page a subscriber's client sees says about who is serving them: that agent and their brokerage. Never Lifestyle Design Realty. */
export type RenterNotices = { agent: string; brokerage: string | null; license: string | null; iabsUrl: string | null };
/** The Texas Real Estate Commission's own Consumer Protection Notice: the same form for every brokerage. */
export const TREC_CONSUMER_NOTICE_URL = "https://www.trec.texas.gov/forms/consumer-protection-notice";
/** The line at the foot of a subscriber's client page. */
export function renterNoticeLine(notices: RenterNotices): string {
  const who = notices.brokerage ? `${notices.agent} of ${notices.brokerage}` : notices.agent;
  const license = notices.brokerage && notices.license ? `, Texas brokerage license #${notices.license}` : "";
  return `Rents, specials and availability change often and are set by each community. Apartment locating is free to renters. You are working with ${who}${license}. Equal housing opportunity.`;
}

/* ── signing up and signing in (an outside agent's own account) ────── */

/** Card taken at sign-up, then this many days free. One trial per person (their phone and their email each open one account). */
export const SUBSCRIPTION_TRIAL_DAYS = 7;
/** Texas only for now: sign-up asks for a Texas license number. */
export const SUBSCRIPTION_STATE = "Texas";
/** A subscriber stays signed in on a browser this long. */
export const SUBSCRIBER_SESSION_DAYS = 30;
export const SUBSCRIBER_COOKIE = "ldr_apt_office";
/** What a subscriber ticks at sign-up. The code is the only text the site sends them; the monthly email is said plainly here (Peter, Dec 24 2026). */
export const SUBSCRIBER_TERMS_TEXT =
  "I hold an active Texas real estate license and I am signing up for my own use. I agree that Lifestyle Design Realty may check my license number against the Texas Real Estate Commission's public records, may text a sign-in code to the mobile number I entered, and may email me about once a month about this tool. I can unsubscribe from that email at any time. Message and data rates may apply.";

export type SignUpInput = { name: string; email: string; phone: string; license: string; agreed: boolean };

/** A sign-up as typed, tidied: name with single spaces, email in lower case, the license as digits. */
export function cleanSignUp(input: SignUpInput): { name: string; email: string; license: string } {
  return { name: clean(input.name).slice(0, 190), email: clean(input.email).toLowerCase().slice(0, 320), license: tidyLicense(input.license) };
}

/** What is wrong with a sign-up, in plain words. Empty when it can go ahead. `phoneOk` is the server's (or the page's) check of the number. */
export function signUpProblems(input: SignUpInput, phoneOk: boolean): string[] {
  const tidy = cleanSignUp(input);
  return [
    tidy.name.length >= 2 && /[A-Za-z\u00C0-\u024F]/.test(tidy.name) ? null : "Add your name.",
    EMAIL.test(tidy.email) ? null : "Add your email.",
    phoneOk ? null : "Add your mobile number, with the area code. It has to be a US number that can get a text.",
    tidy.license ? null : `Add your ${SUBSCRIPTION_STATE} license number (digits only).`,
    input.agreed ? null : "Tick the box to agree before you sign up.",
  ].filter((line): line is string => line !== null);
}

/** A six-digit code as typed, spaces and dashes dropped. Null when it cannot be one. */
export function tidyCode(value: string): string | null {
  const digits = value.replace(/[\s-]/g, "");
  return /^\d{4,8}$/.test(digits) ? digits : null;
}

/** A subscriber's saved broker columns as a profile (blank strings where nothing is saved yet). */
export function brokerProfileFromRow(row: { brokerageName: string | null; brokerageLicense: string | null; brokerName: string | null; brokerPhone: string | null; brokerEmail: string | null; brokerAddressLine: string | null; brokerCityLine: string | null }): BrokerProfile {
  return {
    brokerageName: row.brokerageName ?? "", brokerageLicense: row.brokerageLicense ?? "", brokerName: row.brokerName ?? "", brokerPhone: row.brokerPhone ?? "",
    brokerEmail: row.brokerEmail ?? "", addressLine: row.brokerAddressLine ?? "", cityLine: row.brokerCityLine ?? "",
  };
}
