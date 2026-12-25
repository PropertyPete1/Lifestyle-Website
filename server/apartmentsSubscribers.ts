import { createHash, randomBytes } from "node:crypto";
import type { ApartmentSubscriber, InsertApartmentSubscriber } from "../drizzle/schema";
import { normalizeUsPhone } from "../shared/deals";
import { licenseLine, licenseRefusal, licenseRowFrom, licenseVerified, type LicenseVerdict } from "../shared/apartmentsLicense";
import {
  SUBSCRIBER_SESSION_DAYS,
  SUBSCRIPTION_PLAN,
  SUBSCRIPTION_TRIAL_DAYS,
  brokerProfileFromRow,
  brokerBillingFromRow, brokerBillingProblems, brokerBillingRefusals, cleanBrokerBilling, type BrokerBilling,
  brokerProfileProblems,
  cleanBrokerProfile,
  cleanSignUp,
  signUpProblems,
  subscriptionAccess,
  tidyCode,
  tidyNoticeUrl,
  type BrokerProfile,
  type SignUpInput,
} from "../shared/apartmentsSubscription";

/**
 * An outside agent's own account (Dec 24, 2026): sign up, sign in with a texted code, stay signed in, and keep
 * their brokerage's details. Queue item 6, step 2.
 *
 * A subscriber is never a team member. They have their own table (apartment_subscribers), their own cookie and
 * their own session table; the team's session is not touched and a subscriber's session opens nothing that is
 * behind the team's door (requireLocator in apartmentsRouter.ts). Each screen is opened to them one at a time.
 *
 * Everything that reaches outside (the code text, the database) comes in through `SubscriberDeps`, so the tests
 * run the whole flow without sending anything.
 */

export type SubscriberRow = ApartmentSubscriber;

export type SubscriberStore = {
  byId: (id: number) => Promise<SubscriberRow | null>;
  byPhone: (phoneE164: string) => Promise<SubscriberRow | null>;
  byEmail: (email: string) => Promise<SubscriberRow | null>;
  /** One account, and so one free trial, per license number. */
  byLicense: (license: string) => Promise<SubscriberRow | null>;
  /** Returns the new id. Throws when the phone or the email is already taken (both are unique). */
  insert: (values: InsertApartmentSubscriber) => Promise<number>;
  update: (id: number, change: Partial<InsertApartmentSubscriber>) => Promise<void>;
  insertSession: (values: { subscriberId: number; tokenHash: string; expiresAt: Date }) => Promise<void>;
  sessionByHash: (tokenHash: string) => Promise<{ subscriberId: number; expiresAt: Date; revokedAt: Date | null } | null>;
  revokeSession: (tokenHash: string) => Promise<void>;
};

export type CodeSendFailure = "unavailable" | "cannot_receive" | "rate_limited" | "twilio";
export type SubscriberDeps = {
  store: SubscriberStore;
  /** A number on Peter's team list signs in at the team's door, never here. */
  isTeamPhone: (phoneE164: string) => Promise<boolean>;
  /** Counts this send against the site's hourly and daily limits before anything is texted. */
  reserveSend: (input: { phone: string; ip: string; deviceHash: string }) => Promise<{ ok: true } | { ok: false; kind: "rate_limited" | "daily_cap" }>;
  sendCode: (phoneE164: string) => Promise<{ ok: true } | { ok: false; reason: CodeSendFailure }>;
  /** Counts a try at the code. False when this number or this address has tried too often. */
  reserveCheck: (input: { phone: string; ip: string }) => Promise<boolean>;
  checkCode: (phoneE164: string, code: string) => Promise<boolean>;
  /** What the Texas Real Estate Commission's public records say about a license number and the name typed with it. */
  checkLicense: (license: string, name: string) => Promise<LicenseVerdict>;
  /** Told about a new account once it is made (the monthly email hand-off). Never stops a sign-up. */
  onCreated?: (subscriberId: number) => Promise<void> | void;
  now?: () => Date;
  newToken?: () => string;
};

export type Caller = { ip: string; deviceHash: string };
export type CodeMode = "signup" | "signin";
export type StartInput = { mode: CodeMode; phone: string; signUp?: Omit<SignUpInput, "phone"> };
export type FinishInput = StartInput & { code: string };

type Refusal = { ok: false; message: string; problems?: string[]; /** Where the page should send them instead. */ goTo?: CodeMode | "team" };
export type StartResult = { ok: true; displayPhone: string } | Refusal;
export type FinishResult = { ok: true; subscriberId: number; sessionToken: string; expiresAt: Date; created: boolean } | Refusal;

const DAY = 24 * 60 * 60 * 1000;
export const hashSessionToken = (token: string) => createHash("sha256").update(token).digest("hex");
const TEAM_MESSAGE = "That number is on the Lifestyle Design Realty team. Sign in at the agent office with your team number.";
const SEND_MESSAGES: Record<CodeSendFailure, string> = {
  unavailable: "Codes cannot be texted right now. Try again in a little while.",
  cannot_receive: "That number cannot get a text. Use a mobile number.",
  rate_limited: "Too many codes were sent to that number. Wait an hour and try again.",
  twilio: "The code did not send. Try again in a minute.",
};

/** The checks a sign-up or a sign-in has to pass before a code is texted, and again before the code is accepted. */
async function gate(deps: SubscriberDeps, input: StartInput): Promise<{ ok: true; phone: string; displayPhone: string; existing: SubscriberRow | null; signUp: ReturnType<typeof cleanSignUp> | null; license: LicenseVerdict | null } | Refusal> {
  const phone = normalizeUsPhone(input.phone);
  if (input.mode === "signup") {
    const typed: SignUpInput = { name: input.signUp?.name ?? "", email: input.signUp?.email ?? "", license: input.signUp?.license ?? "", agreed: input.signUp?.agreed === true, phone: input.phone };
    const problems = signUpProblems(typed, phone.ok);
    if (problems.length || !phone.ok) return { ok: false, message: problems[0] ?? "Check the form and try again.", problems };
    if (await deps.isTeamPhone(phone.e164)) return { ok: false, message: TEAM_MESSAGE, goTo: "team" };
    const signUp = cleanSignUp(typed);
    const existing = await deps.store.byPhone(phone.e164);
    // One account per person: an email already on another number's account cannot open a second one (and a second free trial).
    const sameEmail = await deps.store.byEmail(signUp.email);
    if (sameEmail && sameEmail.phoneE164 !== phone.e164) return { ok: false, message: "That email is already on an account. Sign in with the mobile number you used for it." };
    if (existing) return { ok: true, phone: phone.e164, displayPhone: phone.display, existing, signUp, license: null };
    // One free trial per license number too.
    const sameLicense = await deps.store.byLicense(signUp.license);
    if (sameLicense) return { ok: false, message: "That license number is already on an account. Sign in with the mobile number you used for it.", goTo: "signin" };
    // An active Texas license is needed before anything else happens: no code is texted and no account is made for a license that is not active, not on file, or a company's.
    const license = await deps.checkLicense(signUp.license, signUp.name);
    const refusal = licenseRefusal(signUp.license, license);
    if (refusal) return { ok: false, message: refusal };
    return { ok: true, phone: phone.e164, displayPhone: phone.display, existing, signUp, license };
  }
  if (!phone.ok) return { ok: false, message: "Type your mobile number, with the area code." };
  if (await deps.isTeamPhone(phone.e164)) return { ok: false, message: TEAM_MESSAGE, goTo: "team" };
  const existing = await deps.store.byPhone(phone.e164);
  if (!existing) return { ok: false, message: "No account uses that number yet. Sign up first.", goTo: "signup" };
  return { ok: true, phone: phone.e164, displayPhone: phone.display, existing, signUp: null, license: null };
}

/** Step one: check what was typed and text a code. Nothing is saved. */
export async function startSubscriberCode(deps: SubscriberDeps, input: StartInput, caller: Caller): Promise<StartResult> {
  const checked = await gate(deps, input);
  if (!checked.ok) return checked;
  if (input.mode === "signup" && checked.existing) return { ok: false, message: "You already have an account with that number. Sign in instead.", goTo: "signin" };
  const reserved = await deps.reserveSend({ phone: checked.phone, ip: caller.ip, deviceHash: caller.deviceHash });
  if (!reserved.ok) return { ok: false, message: reserved.kind === "rate_limited" ? SEND_MESSAGES.rate_limited : SEND_MESSAGES.unavailable };
  const sent = await deps.sendCode(checked.phone);
  if (!sent.ok) return { ok: false, message: SEND_MESSAGES[sent.reason] };
  return { ok: true, displayPhone: checked.displayPhone };
}

/**
 * Step two: the code. A right code on a sign-up makes the account (not subscribed yet: the trial starts at
 * checkout, where the card is taken); on a sign-in it finds it. Either way this browser gets a session.
 */
export async function finishSubscriberCode(deps: SubscriberDeps, input: FinishInput, caller: Caller): Promise<FinishResult> {
  const code = tidyCode(input.code);
  if (!code) return { ok: false, message: "Type the code from the text." };
  const checked = await gate(deps, input);
  if (!checked.ok) return checked;
  if (!(await deps.reserveCheck({ phone: checked.phone, ip: caller.ip }))) return { ok: false, message: "Too many tries. Wait an hour, then ask for a new code." };
  if (!(await deps.checkCode(checked.phone, code))) return { ok: false, message: "That code is not right, or it ran out. Check it, or ask for a new one." };
  const now = deps.now?.() ?? new Date();
  let subscriberId = checked.existing?.id ?? null;
  let created = false;
  if (subscriberId === null) {
    // Only a sign-up gets here: gate() refuses a sign-in for a number with no account.
    const signUp = checked.signUp!;
    try {
      // The license was looked up in gate(). What the records said goes on the row; an answer a machine could not settle waits for the owner's OK.
      const license = licenseRowFrom(checked.license ?? { kind: "review", why: "source_down", holderName: null, expiresOn: null, statusWords: null }, now);
      subscriberId = await deps.store.insert({ name: signUp.name, email: signUp.email, phoneE164: checked.phone, licenseNumber: signUp.license, termsAgreedAt: now, status: "none", emailToken: randomBytes(24).toString("base64url"), ...license });
      created = true;
    } catch {
      // Two taps at once, or the email was taken in between: whoever owns this number now is signed in; anything else is refused.
      const row = await deps.store.byPhone(checked.phone);
      if (!row) return { ok: false, message: "That email or license number is already on an account. Sign in with the mobile number you used for it." };
      subscriberId = row.id;
    }
  }
  const sessionToken = deps.newToken?.() ?? randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SUBSCRIBER_SESSION_DAYS * DAY);
  await deps.store.insertSession({ subscriberId, tokenHash: hashSessionToken(sessionToken), expiresAt });
  if (created) { try { await deps.onCreated?.(subscriberId); } catch { /* the hand-off is tried again later */ } }
  return { ok: true, subscriberId, sessionToken, expiresAt, created };
}

/** Who a session cookie belongs to. Null for no cookie, a wrong one, one that ran out or one that was signed out. */
export async function subscriberForToken(store: SubscriberStore, token: string | null | undefined, now: Date = new Date()): Promise<SubscriberRow | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const session = await store.sessionByHash(hashSessionToken(token));
  if (!session || session.revokedAt || session.expiresAt.getTime() <= now.getTime()) return null;
  return store.byId(session.subscriberId);
}

export async function signOutSubscriber(store: SubscriberStore, token: string | null | undefined): Promise<void> {
  if (token) await store.revokeSession(hashSessionToken(token));
}

/** Saves the brokerage details, tidied. Returns what is still missing before a guest card can go out. */
export async function saveBrokerProfile(store: SubscriberStore, subscriberId: number, input: BrokerProfile): Promise<{ profile: BrokerProfile; problems: string[] }> {
  const profile = cleanBrokerProfile(input);
  const orNull = (value: string) => value || null;
  await store.update(subscriberId, {
    brokerageName: orNull(profile.brokerageName), brokerageLicense: orNull(profile.brokerageLicense), brokerName: orNull(profile.brokerName), brokerPhone: orNull(profile.brokerPhone.slice(0, 20)),
    brokerEmail: orNull(profile.brokerEmail), brokerAddressLine: orNull(profile.addressLine), brokerCityLine: orNull(profile.cityLine),
  });
  return { profile, problems: brokerProfileProblems(profile) };
}

/**
 * Saves how their brokerage is paid, for the lease confirmation and the invoices. A number that is not an EIN,
 * or a line holding an account number, is refused and nothing is stored. Returns what is still missing.
 */
export async function saveBrokerBilling(store: SubscriberStore, subscriberId: number, input: BrokerBilling): Promise<{ ok: true; billing: BrokerBilling; problems: string[] } | { ok: false; message: string }> {
  const refused = brokerBillingRefusals(input);
  if (refused.length) return { ok: false, message: refused[0] };
  const billing = cleanBrokerBilling(input);
  const orNull = (value: string) => value || null;
  await store.update(subscriberId, { brokerLegalName: orNull(billing.legalName), brokerTaxId: orNull(billing.taxId), brokerPayBy: orNull(billing.payBy), brokerPayNote: orNull(billing.payNote) });
  return { ok: true, billing, problems: brokerBillingProblems(billing) };
}

/** Saves their brokerage's IABS link. Blank takes it away; anything that is not a plain https address is refused. */
export async function saveNoticeLink(store: SubscriberStore, subscriberId: number, typed: string): Promise<{ ok: true; iabsUrl: string | null } | { ok: false; message: string }> {
  const text = typed.trim();
  const url = tidyNoticeUrl(text);
  if (text && !url) return { ok: false, message: "That does not look like a web address. Paste the full link to your brokerage's IABS form, starting with https://" };
  await store.update(subscriberId, { brokerIabsUrl: url || null });
  return { ok: true, iabsUrl: url || null };
}

/**
 * A subscriber as their own browser may see them. Built field by field: the sealed CRM key, the payment
 * company's ids and the row's id never leave the server.
 */
export function presentSubscriber(row: SubscriberRow, now: Date = new Date()) {
  const broker = brokerProfileFromRow(row);
  const phone = normalizeUsPhone(row.phoneE164);
  const access = subscriptionAccess({ status: row.status, periodEndsAt: row.periodEndsAt, pastDueSince: row.pastDueSince }, now);
  return {
    name: row.name,
    firstName: row.name.split(" ")[0] ?? row.name,
    email: row.email,
    phoneDisplay: phone.ok ? phone.display : row.phoneE164,
    licenseNumber: row.licenseNumber,
    /** Their own license, as the state's public records have it. `verified` is what opens the trial and the pay numbers. */
    license: { state: row.licenseState, verified: licenseVerified(row), line: licenseLine(row) },
    /** Whether they still get the monthly email. */
    monthlyEmail: row.emailOptOutAt === null,
    broker,
    brokerProblems: brokerProfileProblems(broker),
    /** How their brokerage is paid, for the lease confirmation and the invoices, and what is still missing there. */
    billing: brokerBillingFromRow(row),
    billingProblems: brokerBillingProblems(brokerBillingFromRow(row)),
    /** Their own brokerage's IABS link, shown on the pages their clients see. */
    iabsUrl: tidyNoticeUrl(row.brokerIabsUrl) || null,
    status: row.status,
    access,
    plan: { priceLabel: SUBSCRIPTION_PLAN.priceLabel, every: SUBSCRIPTION_PLAN.every, trialDays: SUBSCRIPTION_TRIAL_DAYS },
    /** A free trial is offered once. */
    trialAvailable: row.trialStartedAt === null && row.status === "none",
    crm: { kind: row.crmKind, connected: row.crmKind !== "none" && Boolean(row.crmKeyCipher), last4: row.crmKeyLast4 },
    memberSince: row.createdAt.toISOString(),
  };
}
export type PresentedSubscriber = ReturnType<typeof presentSubscriber>;

/* ── the owner's "Needs your OK" list ──────────────────────────────── */

/** One waiting account as Peter sees it: who signed up, the license they typed, and what the state's records said. Nothing about their clients or their CRM. */
export function presentLicenseCase(row: SubscriberRow) {
  const phone = normalizeUsPhone(row.phoneE164);
  return {
    id: row.id, name: row.name, email: row.email, phoneDisplay: phone.ok ? phone.display : row.phoneE164, licenseNumber: row.licenseNumber, state: row.licenseState,
    note: row.licenseNote, holderName: row.licenseHolderName, expiresOn: row.licenseExpiresOn, checkedAt: row.licenseCheckedAt?.toISOString() ?? null, signedUpAt: row.createdAt.toISOString(),
    subscription: row.status,
  };
}

/** What Peter's answer puts on the row. The day he answered is kept as the day it was last looked at, so the monthly look comes a month later. */
export function licenseDecision(approve: boolean, at: Date): { licenseState: "approved" | "declined"; licenseCheckedAt: Date } {
  return { licenseState: approve ? "approved" : "declined", licenseCheckedAt: at };
}
