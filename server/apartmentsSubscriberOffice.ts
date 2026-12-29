import type { ApartmentClientList, ApartmentCommunity, ApartmentFloorplan, ApartmentInquiry, ApartmentLeadForm, ApartmentLease, ApartmentLeasingDoc, ApartmentSubscriberPay } from "../drizzle/schema";
import { matchesFilters, toPublicApartment, type ApartmentCommission, type ApartmentFilters, type LocatorApartment, type PublicApartment, type PublicPhoto } from "../shared/apartments";
import { cleanFields, formPath, labeledAnswers, parseAnswers, parseFields, STARTER_FIELDS } from "../shared/apartmentsForms";
import { CANCELLED_LOCKED, LEASE_NEXT_STEP, LEASE_STAGE_LABELS, cancelRefusal, isIsoDay, leaseCancelled, leaseMissing, leaseStage, toCents } from "../shared/apartmentsLeaseFlow";
import { ACCOUNT_NUMBER_MESSAGE, LEASING_KINDS, LEASING_PAYLOAD_MAX, holdsAccountNumber, leasingSummary, nextInvoiceNumber, parseLeasingPayload, type DocumentBrokerage, type LeasingKind, type LeasingPayload } from "../shared/apartmentsLeasing";
import { officeSummary } from "../shared/apartmentsOffice";
import { licenseVerified } from "../shared/apartmentsLicense";
import { brokerBillingFromRow, brokerBillingProblems, brokerProfileFromRow, brokerProfileProblems, documentBrokerage, guestCardBrokerage, subscriptionAccess, tidyNoticeUrl, type RenterNotices } from "../shared/apartmentsSubscription";
import { normalizeUsPhone } from "../shared/deals";
import { listPath, newToken, parseHandles, sortByPay } from "./apartmentsService";
import type { SubscriberRow } from "./apartmentsSubscribers";

/**
 * An outside agent's own office (Dec 24, 2026; queue item 6, step 3): what a subscriber may see and do.
 *
 * Three rules hold everywhere in this file:
 *  1. Every function takes the signed-in subscriber and stops when their office is shut (`mustBeOpen`).
 *  2. Every row a subscriber makes carries their id (`subscriberId`) and the team id 0, which no team member
 *     has. Every row they read or change is checked against their id. The team's side leaves those rows out.
 *  3. What a community pays the team never reaches a subscriber unless the owner's switch is on
 *     (`teamPay`). With it off they get only the pay they typed in themselves. `toSubscriberApartment` is the
 *     one place a community becomes something a subscriber receives.
 *
 * The database comes in through `OfficeStore`, so the tests run all of it with made-up rows.
 */

/** `locator_team_id` on a row that belongs to a subscriber. No team member has this id. */
export const SUBSCRIBER_TEAM_ID = 0;
/** The owner's switch (site setting): "on" lets subscribers see the pay numbers the team gathered. Anything else is off. */
export const SUBSCRIBER_TEAM_PAY_SETTING = "apartments.subscriberTeamPay";
/**
 * Peter, Dec 24 2026: the team's numbers go to "Lifestyle Design Realty agents" and to an outside agent who
 * signed up with a verified active license and whose office is open, the free trial included. So the switch is
 * ON unless he turns it off ("off" is the only word that shuts it).
 */
export const teamPayOn = (value: string | null | undefined) => value !== "off";
/**
 * The one rule for who gets the team's pay numbers: the owner's switch is on, the office is open, AND this
 * account's own license is verified as active (by the state's records or by the owner). An account without a
 * verified license never gets them, whatever the switch says.
 */
export function seesTeamPay(sub: Pick<SubscriberRow, "status" | "periodEndsAt" | "pastDueSince" | "licenseState">, switchOn: boolean, now: Date = new Date()): boolean {
  return switchOn && licenseVerified(sub) && officeOpen(sub, now);
}
export const OFFICE_MAX_FORMS = 25;

export class OfficeError extends Error {
  constructor(public kind: "closed" | "not_found" | "bad_request", message: string) { super(message); }
}

export function officeOpen(sub: Pick<SubscriberRow, "status" | "periodEndsAt" | "pastDueSince">, now: Date = new Date()): boolean {
  return subscriptionAccess({ status: sub.status, periodEndsAt: sub.periodEndsAt, pastDueSince: sub.pastDueSince }, now).open;
}
function mustBeOpen(sub: SubscriberRow, now: Date): void {
  if (!officeOpen(sub, now)) throw new OfficeError("closed", "Your office is not open. Check your subscription on your account page.");
}

/* ── who they are, as the office and their clients see them ────────── */

const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] || name;

/** The agent a renter sees on a subscriber's list or form: their name and their brokerage. Never ours. */
export function subscriberOwner(sub: SubscriberRow): { name: string; firstName: string; brokerage: string | null } {
  return { name: sub.name, firstName: firstNameOf(sub.name), brokerage: sub.brokerageName?.trim() || null };
}

/**
 * The notices on a page a subscriber's client sees: the agent, their brokerage, its license number and their own
 * IABS link. The page shows these in place of Lifestyle Design Realty's header, menu and notices.
 */
export function subscriberNotices(sub: SubscriberRow): RenterNotices {
  return { agent: sub.name, brokerage: sub.brokerageName?.trim() || null, license: sub.brokerageLicense?.trim() || null, iabsUrl: tidyNoticeUrl(sub.brokerIabsUrl) || null };
}

/** The consent a renter gives on a subscriber's list or form: to that agent and their brokerage, not to Lifestyle Design Realty. */
export function subscriberConsentText(sub: SubscriberRow): string {
  const who = sub.brokerageName?.trim() ? `${sub.name} of ${sub.brokerageName.trim()}` : sub.name;
  return `I agree that ${who} may call and text me about apartments at the number I entered, including automated texts, and may share my name and contact details with the communities I'm matched with so they know who sent me. Message frequency varies. Message and data rates may apply. Reply STOP to stop texts or HELP for help. Consent is not a condition of leasing.`;
}

/** The text a subscriber sends with a list. Their own name and brokerage; never what anything pays. */
export function subscriberListMessage(input: { clientName: string; sub: SubscriberRow; url: string; count: number }): string {
  const first = firstNameOf(input.clientName) || "there";
  const places = input.count === 1 ? "an apartment" : `${input.count} apartments`;
  const from = input.sub.brokerageName?.trim() ? `${firstNameOf(input.sub.name)} with ${input.sub.brokerageName.trim()}` : firstNameOf(input.sub.name);
  return `Hi ${first}, it's ${from}. I picked ${places} for you. Tap the heart on the ones you like and I'll set up tours: ${input.url}`;
}

/**
 * A subscriber's own brokerage for all four documents, or null while "My brokerage" or "How my brokerage is
 * paid" is not complete. The lease confirmation and the invoices open only when this is not null.
 */
export function officeDocuments(sub: SubscriberRow): DocumentBrokerage | null {
  const broker = brokerProfileFromRow(sub);
  const billing = brokerBillingFromRow(sub);
  return brokerProfileProblems(broker).length || brokerBillingProblems(billing).length ? null : documentBrokerage(broker, billing);
}

/** What the office page needs to know about the person signed in. Same shape as the team's `me`, with nothing of the team's turned on. */
export function officeMe(sub: SubscriberRow, now: Date = new Date()) {
  mustBeOpen(sub, now);
  const broker = brokerProfileFromRow(sub);
  const problems = brokerProfileProblems(broker);
  return {
    name: sub.name, firstName: firstNameOf(sub.name), email: sub.email as string | null, phoneE164: sub.phoneE164 as string | null,
    fubLinked: sub.crmKind !== "none" && Boolean(sub.crmKeyCipher), teamLead: false, broker: false, books: false, linkPath: null as string | null,
    subscriber: true as const,
    /** Their brokerage as it prints on a guest card; null until "My brokerage" is complete. */
    guestCard: problems.length ? null : guestCardBrokerage(broker),
    /** Their brokerage as it prints on the lease confirmation and the two invoices; null until "How my brokerage is paid" is filled in too. */
    documents: officeDocuments(sub),
    brokerProblems: problems,
  };
}

/* ── communities and pay ───────────────────────────────────────────── */

export type OwnPay = Pick<ApartmentSubscriberPay, "communityId" | "commissionPercent" | "commissionEscortPercent" | "commissionFlat" | "commissionBonus" | "commissionBasis" | "commissionNotes" | "confirmedOn" | "updatedAt">;
export type SubscriberApartment = LocatorApartment & { /** Whose pay this is: the subscriber's own, the team's (switch on), or nobody's. */ payFrom: "mine" | "team" | null };
type Extras = { floorplans?: readonly ApartmentFloorplan[]; photos?: readonly PublicPhoto[]; summaryFloorplans?: readonly ApartmentFloorplan[] };

const NO_PAY: ApartmentCommission = { percent: null, escortPercent: null, flat: null, bonus: null, basis: "unknown", notes: null, confirmed: false, setByName: null, setAt: null, freeMovers: false, paysLocators: null, confirmedOn: null };
const hasNumbers = (pay: Pick<ApartmentCommission, "percent" | "escortPercent" | "flat" | "bonus">) => pay.percent !== null || pay.escortPercent !== null || pay.flat !== null || pay.bonus !== null;

/**
 * The pay a subscriber sees for one community. Their own numbers when they typed some in. Otherwise the
 * team's, and only when the owner's switch is on; with it off, nothing. The free movers offer is the
 * brokerage's own and is never shown as theirs; who on the team set the pay is never passed on.
 */
export function subscriberCommission(row: ApartmentCommunity, own: OwnPay | null, teamPay: boolean): { commission: ApartmentCommission; payFrom: SubscriberApartment["payFrom"] } {
  if (own) {
    const mine: ApartmentCommission = {
      ...NO_PAY, percent: own.commissionPercent ?? null, escortPercent: own.commissionEscortPercent ?? null, flat: own.commissionFlat ?? null, bonus: own.commissionBonus ?? null, basis: own.commissionBasis,
      notes: own.commissionNotes ?? null, confirmed: Boolean(own.confirmedOn), setByName: "You", setAt: own.updatedAt.toISOString(), confirmedOn: own.confirmedOn ?? null, paysLocators: null,
    };
    if (hasNumbers(mine) || mine.notes) return { commission: mine, payFrom: "mine" };
  }
  if (!teamPay) return { commission: NO_PAY, payFrom: null };
  const team: ApartmentCommission = {
    ...NO_PAY, percent: row.commissionPercent ?? null, escortPercent: row.commissionEscortPercent ?? null, flat: row.commissionFlat ?? null, bonus: row.commissionBonus ?? null, basis: row.commissionBasis,
    notes: row.commissionNotes ?? null, confirmed: row.commissionConfirmed, setAt: row.commissionSetAt ? row.commissionSetAt.toISOString() : null, paysLocators: row.paysLocators ?? null, confirmedOn: row.commissionConfirmedOn ?? null,
  };
  return hasNumbers(team) || team.paysLocators ? { commission: team, payFrom: "team" } : { commission: NO_PAY, payFrom: null };
}

/** What a renter on a subscriber's list receives: the renter's view without the brokerage's own free movers offer. */
export function forSubscriberClient<T extends Pick<PublicApartment, "moveInPerk">>(apartment: T): T {
  return { ...apartment, moveInPerk: false };
}

/** The only way a community becomes something a subscriber receives. */
export function toSubscriberApartment(row: ApartmentCommunity, extras: Extras, pay: { own: OwnPay | null; teamPay: boolean }): SubscriberApartment {
  const base = forSubscriberClient(toPublicApartment(row, "named", extras));
  const { commission, payFrom } = subscriberCommission(row, pay.own, pay.teamPay);
  return {
    ...base, named: base.named!, status: row.status, commission, payFrom,
    leasingContact: { name: row.leasingContactName ?? null, email: row.leasingContactEmail ?? null, phone: row.leasingContactPhone ?? null },
    secondChanceNotes: row.secondChanceNotes ?? null, sourceUrl: null,
    // When the row last changed could be the day the team changed its pay, so a subscriber gets the day of their own pay or nothing.
    updatedAt: pay.own ? pay.own.updatedAt.toISOString() : "",
  };
}

/* ── the store ─────────────────────────────────────────────────────── */

export type ListInsert = Pick<ApartmentClientList, "token" | "locatorTeamId" | "subscriberId" | "clientName" | "clientPhoneE164" | "clientEmail" | "fubPersonId" | "note" | "picks">;
export type FormInsert = Pick<ApartmentLeadForm, "token" | "ownerTeamId" | "subscriberId" | "title" | "intro" | "fields">;
export type DocInsert = Pick<ApartmentLeasingDoc, "kind" | "locatorTeamId" | "subscriberId" | "communityId" | "clientName" | "clientEmail" | "clientPhone" | "fubPersonId" | "invoiceNumber" | "payload"> & { sentTo?: string | null; sentAt?: Date | null };
export type LeaseValues = Pick<ApartmentLease, "locatorTeamId" | "subscriberId" | "communityId" | "communityName" | "clientName" | "clientEmail" | "clientPhone" | "fubPersonId" | "unit" | "moveInDate" | "rentCents" | "commissionCents">;
export type LeaseEdit = Partial<Pick<ApartmentLease, "unit" | "moveInDate" | "rentCents" | "commissionCents" | "confirmationSentAt" | "invoiceSentAt" | "paidAt" | "paidCents" | "cancelledAt" | "cancelledByName">>;
export type PayValues = Pick<ApartmentSubscriberPay, "commissionPercent" | "commissionEscortPercent" | "commissionFlat" | "commissionBonus" | "commissionBasis" | "commissionNotes" | "confirmedOn">;

/** Every read that takes a subscriber id returns that subscriber's rows and nobody else's. */
export interface OfficeStore {
  /** Live communities only: a subscriber never gets the team's drafts or paused ones. */
  liveCommunities(): Promise<ApartmentCommunity[]>;
  communityByHandle(handle: string): Promise<ApartmentCommunity | null>;
  communitiesByIds(ids: number[]): Promise<Array<Pick<ApartmentCommunity, "id" | "handle" | "name">>>;
  extras(ids: number[]): Promise<{ floorplans: Map<number, ApartmentFloorplan[]>; photos: Map<number, PublicPhoto[]> }>;
  payFor(subscriberId: number): Promise<OwnPay[]>;
  savePay(subscriberId: number, communityId: number, values: PayValues): Promise<void>;
  clearPay(subscriberId: number, communityId: number): Promise<void>;
  insertList(values: ListInsert): Promise<number>;
  lists(subscriberId: number): Promise<ApartmentClientList[]>;
  list(id: number): Promise<ApartmentClientList | null>;
  revokeList(id: number, at: Date): Promise<void>;
  leads(subscriberId: number): Promise<ApartmentInquiry[]>;
  forms(subscriberId: number): Promise<ApartmentLeadForm[]>;
  form(id: number): Promise<ApartmentLeadForm | null>;
  insertForm(values: FormInsert): Promise<number>;
  updateForm(id: number, change: Partial<Pick<ApartmentLeadForm, "title" | "intro" | "fields" | "active">>): Promise<void>;
  docs(subscriberId: number): Promise<ApartmentLeasingDoc[]>;
  doc(id: number): Promise<ApartmentLeasingDoc | null>;
  insertDoc(values: DocInsert): Promise<number>;
  updateDoc(id: number, change: Partial<DocInsert>): Promise<void>;
  leases(subscriberId: number): Promise<ApartmentLease[]>;
  lease(id: number): Promise<ApartmentLease | null>;
  insertLease(values: LeaseValues): Promise<number>;
  updateLease(id: number, change: LeaseEdit): Promise<void>;
}

export type OfficeDeps = { store: OfficeStore; /** The owner's switch, read fresh on each call. */ teamPay: () => Promise<boolean>; now?: () => Date; newToken?: () => string };
const nowOf = (deps: OfficeDeps) => deps.now?.() ?? new Date();

/* ── Communities ───────────────────────────────────────────────────── */

/**
 * The subscriber's list of communities. "paying" is the ones with pay THEY can see (their own, plus the
 * team's when the switch is on); "all" is every live community. The count of those without pay is only of
 * what they can see too, so it says nothing about the team's numbers.
 */
export async function officeCatalog(deps: OfficeDeps, sub: SubscriberRow, input: { filters?: ApartmentFilters; include?: "paying" | "all"; sort?: "pay" | "name" } = {}) {
  mustBeOpen(sub, nowOf(deps));
  const [rows, pays, switchOn] = await Promise.all([deps.store.liveCommunities(), deps.store.payFor(sub.id), deps.teamPay()]);
  const teamPay = seesTeamPay(sub, switchOn, nowOf(deps));
  const live = rows.filter((row) => row.status === "live");
  const ownBy = new Map(pays.map((pay) => [pay.communityId, pay]));
  const payOf = (row: ApartmentCommunity) => ({ own: ownBy.get(row.id) ?? null, teamPay });
  const withPay = live.filter((row) => subscriberCommission(row, ownBy.get(row.id) ?? null, teamPay).payFrom !== null);
  const all = (input.include ?? "paying") === "all";
  const base = all ? live : withPay;
  const extras = await deps.store.extras(base.map((row) => row.id));
  // The whole catalog is thousands of rows, so it carries three photos a card and the floor plans' summary; the short list carries everything.
  const chosen = base
    .map((row) => toSubscriberApartment(row, all ? { photos: (extras.photos.get(row.id) ?? []).slice(0, 3), summaryFloorplans: extras.floorplans.get(row.id) } : { floorplans: extras.floorplans.get(row.id), photos: extras.photos.get(row.id) }, payOf(row)))
    .filter((apartment) => matchesFilters(apartment, input.filters ?? {}));
  const byName = [...chosen].sort((a, b) => a.named.name.localeCompare(b.named.name));
  return { apartments: (input.sort ?? "pay") === "pay" ? sortByPay(byName) : byName, total: live.length, withoutPay: live.length - withPay.length, teamPay };
}

export type OwnPayInput = { handle: string; percent: number | null; escortPercent: number | null; flat: number | null; bonus: number | null; basis: ApartmentSubscriberPay["commissionBasis"]; notes: string | null; confirmed: boolean };

/** A subscriber types in what a community pays THEM. It is saved on their own row and never touches the team's pay. All blank takes their row away. */
export async function saveOwnPay(deps: OfficeDeps, sub: SubscriberRow, input: OwnPayInput): Promise<SubscriberApartment> {
  const now = nowOf(deps);
  mustBeOpen(sub, now);
  const row = await deps.store.communityByHandle(input.handle);
  if (!row || row.status !== "live") throw new OfficeError("not_found", "That community was not found.");
  const notes = input.notes?.trim() || null;
  const blank = input.percent === null && input.escortPercent === null && input.flat === null && input.bonus === null && !notes;
  if (blank) await deps.store.clearPay(sub.id, row.id);
  else await deps.store.savePay(sub.id, row.id, {
    commissionPercent: input.percent, commissionEscortPercent: input.escortPercent, commissionFlat: input.flat, commissionBonus: input.bonus, commissionBasis: input.basis, commissionNotes: notes,
    confirmedOn: input.confirmed ? now.toLocaleDateString("en-CA", { timeZone: "America/Chicago" }) : null,
  });
  const own = (await deps.store.payFor(sub.id)).find((pay) => pay.communityId === row.id) ?? null;
  return toSubscriberApartment(row, {}, { own, teamPay: seesTeamPay(sub, await deps.teamPay(), now) });
}

/** The pay history a subscriber sees for a community: their own current numbers, nothing of the team's. */
export async function ownPayHistory(deps: OfficeDeps, sub: SubscriberRow, handle: string) {
  mustBeOpen(sub, nowOf(deps));
  const row = await deps.store.communityByHandle(handle);
  if (!row || row.status !== "live") throw new OfficeError("not_found", "That community was not found.");
  const own = (await deps.store.payFor(sub.id)).find((pay) => pay.communityId === row.id);
  if (!own) return [];
  return [{ percent: own.commissionPercent, escortPercent: own.commissionEscortPercent, flat: own.commissionFlat, bonus: own.commissionBonus, basis: own.commissionBasis, notes: own.commissionNotes, confirmed: Boolean(own.confirmedOn), setByName: "You" as string | null, via: "edit" as const, asOf: null as string | null, applied: true, at: own.updatedAt.toISOString() }];
}

/* ── Lists ─────────────────────────────────────────────────────────── */

export type ListInput = { clientName: string; clientPhone?: string; clientEmail?: string; fubPersonId?: string; note?: string; picks: string[] };

export async function createOfficeList(deps: OfficeDeps, sub: SubscriberRow, input: ListInput) {
  mustBeOpen(sub, nowOf(deps));
  const phone = input.clientPhone ? normalizeUsPhone(input.clientPhone) : null;
  if (phone && !phone.ok) throw new OfficeError("bad_request", "Enter a valid US mobile number, or leave the phone blank.");
  const picks = Array.from(new Set(input.picks));
  const live = new Set((await deps.store.liveCommunities()).filter((row) => row.status === "live").map((row) => row.handle));
  const kept = picks.filter((handle) => live.has(handle));
  if (!kept.length) throw new OfficeError("bad_request", "Pick at least one community that is live.");
  const token = deps.newToken?.() ?? newToken();
  await deps.store.insertList({
    token, locatorTeamId: SUBSCRIBER_TEAM_ID, subscriberId: sub.id, clientName: input.clientName, clientPhoneE164: phone?.ok ? phone.e164 : null, clientEmail: input.clientEmail?.toLowerCase() ?? null,
    fubPersonId: input.fubPersonId ?? null, note: input.note ?? null, picks: JSON.stringify(kept),
  });
  return { path: listPath(token), count: kept.length, dropped: picks.length - kept.length, clientName: input.clientName, clientPhoneDigits: phone?.ok ? phone.e164.replace(/^\+1/, "") : null, message: subscriberListMessage({ clientName: input.clientName, sub, url: "{link}", count: kept.length }) };
}

export async function officeLists(deps: OfficeDeps, sub: SubscriberRow) {
  mustBeOpen(sub, nowOf(deps));
  const rows = (await deps.store.lists(sub.id)).filter((row) => row.subscriberId === sub.id);
  const names = new Map((await deps.store.liveCommunities()).map((row) => [row.handle, row.name]));
  const nameOf = (handle: string) => names.get(handle) ?? "Removed community";
  return rows.map((row) => ({
    id: row.id, path: listPath(row.token), clientName: row.clientName, clientPhoneDigits: row.clientPhoneE164?.replace(/^\+1/, "") ?? null, note: row.note,
    picks: parseHandles(row.picks).map((handle) => ({ handle, name: nameOf(handle) })), loved: parseHandles(row.loved).map((handle) => ({ handle, name: nameOf(handle) })),
    opened: row.openCount, openedAt: row.openedAt?.toISOString() ?? null, lastLovedAt: row.lastLovedAt?.toISOString() ?? null, revoked: Boolean(row.revokedAt), createdAt: row.createdAt.toISOString(),
    locatorName: null as string | null, mine: true,
  }));
}

export async function revokeOfficeList(deps: OfficeDeps, sub: SubscriberRow, id: number) {
  const now = nowOf(deps);
  mustBeOpen(sub, now);
  const row = await deps.store.list(id);
  if (!row || row.subscriberId !== sub.id) throw new OfficeError("not_found", "That list is not one of yours.");
  await deps.store.revokeList(row.id, now);
  return { ok: true as const };
}

/* ── the dashboard and leads ───────────────────────────────────────── */

/** The numbers at the top of the office: their own clients, leads and lists. There is no "whole team" for a subscriber. */
export async function officeDashboard(deps: OfficeDeps, sub: SubscriberRow) {
  const now = nowOf(deps);
  mustBeOpen(sub, now);
  const [lists, leads, leases] = await Promise.all([deps.store.lists(sub.id), deps.store.leads(sub.id), deps.store.leases(sub.id)]);
  return {
    scope: "mine" as const,
    ...officeSummary({
      lists: lists.filter((row) => row.subscriberId === sub.id).map((row) => ({ id: row.id, clientName: row.clientName, clientPhoneE164: row.clientPhoneE164, picks: parseHandles(row.picks).length, loved: parseHandles(row.loved).length, openCount: row.openCount, lastLovedAt: row.lastLovedAt, revokedAt: row.revokedAt, createdAt: row.createdAt })),
      leads: leads.filter((row) => row.subscriberId === sub.id).map((row) => ({ id: row.id, name: row.name, phoneE164: row.phoneE164, createdAt: row.createdAt, moveInDate: row.moveInDate })),
      // Move-date reminders from their own leases; nothing about pay goes in.
      leases: leases.filter((row) => row.subscriberId === sub.id).map((row) => ({ id: row.id, clientName: row.clientName, clientPhone: row.clientPhone, communityName: row.communityName, moveInDate: row.moveInDate, confirmationSentAt: row.confirmationSentAt, invoiceSentAt: row.invoiceSentAt, paidAt: row.paidAt, cancelledAt: row.cancelledAt })),
      now,
    }),
  };
}

export async function officeLeads(deps: OfficeDeps, sub: SubscriberRow) {
  mustBeOpen(sub, nowOf(deps));
  const rows = (await deps.store.leads(sub.id)).filter((row) => row.subscriberId === sub.id);
  const communityIds = Array.from(new Set(rows.map((row) => row.communityId).filter((id): id is number => id !== null)));
  const names = communityIds.length ? await deps.store.communitiesByIds(communityIds) : [];
  const forms = new Map((await deps.store.forms(sub.id)).filter((form) => form.subscriberId === sub.id).map((form) => [form.id, form]));
  return rows.map((row) => {
    const form = row.leadFormId !== null ? forms.get(row.leadFormId) ?? null : null;
    const community = names.find((entry) => entry.id === row.communityId) ?? null;
    return {
      form: form ? { title: form.title, answers: labeledAnswers(parseFields(form.fields), parseAnswers(row.answers)) } : null,
      id: row.id, name: row.name, phoneE164: row.phoneE164, email: row.email, moveInDate: row.moveInDate, budget: row.budget, beds: row.beds, areas: row.areas, message: row.message,
      community: community ? { name: community.name, handle: community.handle } : null,
      /** "In Follow Up Boss" here means THEIR Follow Up Boss: the lead went in with their own key. */
      inFollowUpBoss: row.fubStatus === "synced", at: row.createdAt.toISOString(),
    };
  });
}

/* ── lead forms ────────────────────────────────────────────────────── */

export async function officeForms(deps: OfficeDeps, sub: SubscriberRow) {
  mustBeOpen(sub, nowOf(deps));
  const rows = (await deps.store.forms(sub.id)).filter((row) => row.subscriberId === sub.id);
  return {
    starter: STARTER_FIELDS,
    forms: rows.map((row) => ({ id: row.id, path: formPath(row.token), title: row.title, intro: row.intro, fields: parseFields(row.fields), active: row.active, opened: row.openCount, submitted: row.submitCount, createdAt: row.createdAt.toISOString(), ownerName: null as string | null, mine: true })),
  };
}

export async function saveOfficeForm(deps: OfficeDeps, sub: SubscriberRow, input: { id?: number | null; title: string; intro?: string | null; fields: unknown[] }) {
  mustBeOpen(sub, nowOf(deps));
  const cleaned = cleanFields(input.fields);
  if (!cleaned.ok) throw new OfficeError("bad_request", cleaned.error);
  const values = { title: input.title, intro: input.intro || null, fields: JSON.stringify(cleaned.fields) };
  if (input.id) {
    const existing = await deps.store.form(input.id);
    if (!existing || existing.subscriberId !== sub.id) throw new OfficeError("not_found", "That form was not found.");
    await deps.store.updateForm(existing.id, values);
    return { id: existing.id, path: formPath(existing.token) };
  }
  if ((await deps.store.forms(sub.id)).length >= OFFICE_MAX_FORMS) throw new OfficeError("bad_request", `You have ${OFFICE_MAX_FORMS} forms. Reuse or pause one first.`);
  const token = deps.newToken?.() ?? newToken();
  const id = await deps.store.insertForm({ ...values, token, ownerTeamId: SUBSCRIBER_TEAM_ID, subscriberId: sub.id });
  return { id, path: formPath(token) };
}

export async function setOfficeFormActive(deps: OfficeDeps, sub: SubscriberRow, input: { id: number; active: boolean }) {
  mustBeOpen(sub, nowOf(deps));
  const existing = await deps.store.form(input.id);
  if (!existing || existing.subscriberId !== sub.id) throw new OfficeError("not_found", "That form was not found.");
  await deps.store.updateForm(existing.id, { active: input.active });
  return { ok: true as const, active: input.active };
}

/* ── documents ─────────────────────────────────────────────────────── */

/**
 * The documents a subscriber can make. The guest card needs "My brokerage". The lease confirmation and the
 * two invoices need "How my brokerage is paid" as well: all three print the subscriber's own brokerage, and
 * until that is complete they stay shut rather than print anyone else's.
 */
export function officeDocKinds(sub: SubscriberRow): readonly LeasingKind[] {
  return officeDocuments(sub) ? LEASING_KINDS : ["guest_card"];
}

/** Their next apartment invoice number: their own initials and a count ("JD-0003"). Never the brokerage's "LDR-" run. */
export async function officeNextInvoiceNumber(deps: OfficeDeps, sub: SubscriberRow) {
  mustBeOpen(sub, nowOf(deps));
  const used = (await deps.store.docs(sub.id)).filter((row) => row.subscriberId === sub.id && row.kind === "apartment_invoice").map((row) => row.invoiceNumber);
  return { number: nextInvoiceNumber(sub.name, used, "") };
}

export async function officeDocs(deps: OfficeDeps, sub: SubscriberRow) {
  mustBeOpen(sub, nowOf(deps));
  const rows = (await deps.store.docs(sub.id)).filter((row) => row.subscriberId === sub.id);
  const communityIds = Array.from(new Set(rows.map((row) => row.communityId).filter((id): id is number => id !== null)));
  const handles = communityIds.length ? await deps.store.communitiesByIds(communityIds) : [];
  return rows.flatMap((row) => {
    const payload = parseLeasingPayload(row.payload);
    if (!payload) return [];
    return [{
      id: row.id, kind: row.kind, summary: leasingSummary(row.kind, payload), payload: payload as LeasingPayload, communityHandle: handles.find((entry) => entry.id === row.communityId)?.handle ?? null,
      sentTo: row.sentTo, sentAt: row.sentAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(), locatorName: null as string | null, mine: true,
    }];
  });
}

export async function saveOfficeDoc(deps: OfficeDeps, sub: SubscriberRow, input: { id?: number | null; kind: LeasingKind; communityHandle?: string | null; payload: Record<string, unknown>; sentTo?: string | null; markSent?: boolean }) {
  const now = nowOf(deps);
  mustBeOpen(sub, now);
  // Nothing goes out in a brokerage's name until that brokerage's details are complete.
  if (brokerProfileProblems(brokerProfileFromRow(sub)).length) throw new OfficeError("bad_request", "Finish My brokerage on your account page first. Your documents print your brokerage's details.");
  if (!officeDocKinds(sub).includes(input.kind)) throw new OfficeError("bad_request", "Fill in \"How my brokerage is paid\" on your account page first. The lease confirmation and the invoices print it.");
  const raw = JSON.stringify(input.payload);
  if (raw.length > LEASING_PAYLOAD_MAX) throw new OfficeError("bad_request", "That document is too long to save. Shorten the notes.");
  const payload = parseLeasingPayload(raw);
  if (!payload) throw new OfficeError("bad_request", "That document could not be read.");
  // An account or routing number is never kept, wherever it was typed.
  if (holdsAccountNumber(payload.invoice?.remitNote) || holdsAccountNumber(payload.listing?.note)) throw new OfficeError("bad_request", ACCOUNT_NUMBER_MESSAGE);
  const community = input.communityHandle ? await deps.store.communityByHandle(input.communityHandle) : null;
  const isListing = input.kind === "listing_invoice";
  const invoiceNumber = (input.kind === "apartment_invoice" ? payload.invoice?.number : isListing ? payload.listing?.number : null)?.trim().slice(0, 40) || null;
  const values = {
    kind: input.kind, communityId: !isListing && community && community.status === "live" ? community.id : null,
    clientName: (isListing ? payload.listing?.ownerName : payload.client.name)?.trim().slice(0, 190) || null, clientEmail: (isListing ? payload.listing?.ownerEmail : payload.client.email)?.trim().toLowerCase().slice(0, 320) || null,
    clientPhone: isListing ? null : payload.client.phone?.trim().slice(0, 40) || null,
    fubPersonId: isListing ? null : payload.client.id?.slice(0, 80) || null, invoiceNumber, payload: raw, ...(input.markSent ? { sentTo: input.sentTo || null, sentAt: now } : {}),
  };
  if (input.id) {
    const existing = await deps.store.doc(input.id);
    if (!existing || existing.subscriberId !== sub.id || existing.kind !== input.kind) throw new OfficeError("not_found", "That document was not found.");
    await deps.store.updateDoc(existing.id, values);
    return { id: existing.id, lease: null };
  }
  // Their own invoice numbers never repeat. Only their own rows are looked at: another office's numbers are not theirs to see.
  if (input.kind === "apartment_invoice" && invoiceNumber) {
    const taken = (await deps.store.docs(sub.id)).some((row) => row.subscriberId === sub.id && row.kind === "apartment_invoice" && row.invoiceNumber?.toUpperCase() === invoiceNumber.toUpperCase());
    if (taken) throw new OfficeError("bad_request", `Invoice ${invoiceNumber} is already used. Pick the next number.`);
  }
  const id = await deps.store.insertDoc({ ...values, locatorTeamId: SUBSCRIBER_TEAM_ID, subscriberId: sub.id });
  return { id, lease: null };
}

/* ── leases ────────────────────────────────────────────────────────── */

/**
 * A subscriber's leases are kept on the site only. The team's leases follow a deal in the brokerage's own
 * Follow Up Boss pipeline; a subscriber's never go there, and nothing here calls Follow Up Boss at all. The
 * steps and the money board are the same: signed, moved in, ready to invoice, invoice out, paid.
 */
export function presentOfficeLease(row: ApartmentLease, communityHandle: string | null = null) {
  const stage = leaseStage(row);
  const cancelled = leaseCancelled(row);
  return {
    id: row.id, clientName: row.clientName, clientPhone: row.clientPhone, clientEmail: row.clientEmail, clientId: row.fubPersonId, communityName: row.communityName, communityHandle, unit: row.unit, moveInDate: row.moveInDate,
    rentCents: row.rentCents, commissionCents: row.commissionCents, invoiceNumber: row.invoiceNumber, paidCents: row.paidCents,
    stage, stageLabel: LEASE_STAGE_LABELS[stage], nextStep: cancelled ? null : LEASE_NEXT_STEP[stage], missing: !cancelled && stage === "moved_in" ? leaseMissing(row) : [],
    cancelledAt: row.cancelledAt?.toISOString() ?? null, cancelledByName: row.cancelledByName,
    signedAt: row.signedAt.toISOString(), confirmationSentAt: row.confirmationSentAt?.toISOString() ?? null, invoiceSentAt: row.invoiceSentAt?.toISOString() ?? null, paidAt: row.paidAt?.toISOString() ?? null, enteredInQbAt: null as string | null,
    /** Nothing to keep in step: a subscriber's lease lives here only. */
    followUpBoss: { inStep: true, stageName: null as string | null, problem: null as string | null },
    mine: true, locatorName: null as string | null,
  };
}

async function ownLease(deps: OfficeDeps, sub: SubscriberRow, id: number): Promise<ApartmentLease> {
  const row = await deps.store.lease(id);
  if (!row || row.subscriberId !== sub.id) throw new OfficeError("not_found", "That lease is not one of yours.");
  return row;
}
async function presentAfter(deps: OfficeDeps, sub: SubscriberRow, id: number) {
  const row = await ownLease(deps, sub, id);
  const [community] = row.communityId !== null ? await deps.store.communitiesByIds([row.communityId]) : [];
  return presentOfficeLease(row, community?.handle ?? null);
}

export async function officeLeases(deps: OfficeDeps, sub: SubscriberRow) {
  mustBeOpen(sub, nowOf(deps));
  const rows = (await deps.store.leases(sub.id)).filter((row) => row.subscriberId === sub.id);
  const ids = Array.from(new Set(rows.map((row) => row.communityId).filter((id): id is number => id !== null)));
  const handles = ids.length ? await deps.store.communitiesByIds(ids) : [];
  return rows.map((row) => presentOfficeLease(row, handles.find((entry) => entry.id === row.communityId)?.handle ?? null));
}

export type LeaseSignedInput = { clientName: string; clientPhone?: string | null; clientEmail?: string | null; fubPersonId?: string | null; communityHandle?: string | null; communityName: string; unit?: string | null; moveInDate?: string | null; rent?: string | number | null; commission?: string | number | null };

/** "Client signed a lease". Saved as theirs; no deal is made anywhere. */
export async function signOfficeLease(deps: OfficeDeps, sub: SubscriberRow, input: LeaseSignedInput) {
  mustBeOpen(sub, nowOf(deps));
  if (!input.fubPersonId && !input.clientPhone && !input.clientEmail) throw new OfficeError("bad_request", "Pick the client from the list, or add their phone or email.");
  const community = input.communityHandle ? await deps.store.communityByHandle(input.communityHandle) : null;
  const id = await deps.store.insertLease({
    locatorTeamId: SUBSCRIBER_TEAM_ID, subscriberId: sub.id, communityId: community && community.status === "live" ? community.id : null, communityName: input.communityName, clientName: input.clientName,
    clientEmail: input.clientEmail?.toLowerCase() ?? null, clientPhone: input.clientPhone || null, fubPersonId: input.fubPersonId ?? null, unit: input.unit || null, moveInDate: isIsoDay(input.moveInDate) ? input.moveInDate : null,
    rentCents: toCents(input.rent), commissionCents: toCents(input.commission),
  });
  return presentAfter(deps, sub, id);
}

export async function updateOfficeLease(deps: OfficeDeps, sub: SubscriberRow, input: { id: number; unit?: string | null; moveInDate?: string | null; rent?: string | number | null; commission?: string | number | null }) {
  mustBeOpen(sub, nowOf(deps));
  const row = await ownLease(deps, sub, input.id);
  if (leaseCancelled(row)) throw new OfficeError("bad_request", CANCELLED_LOCKED);
  await deps.store.updateLease(row.id, { unit: input.unit || null, moveInDate: isIsoDay(input.moveInDate) ? input.moveInDate : null, rentCents: toCents(input.rent), commissionCents: toCents(input.commission) });
  return presentAfter(deps, sub, row.id);
}

/** One step by hand: the lease confirmation went out (moved in), the invoice went out, or the payment came in. `done: false` takes it back. */
export async function stepOfficeLease(deps: OfficeDeps, sub: SubscriberRow, input: { id: number; step: "confirmation_sent" | "invoice_sent" | "paid"; done: boolean; paid?: string | number | null }) {
  const now = nowOf(deps);
  mustBeOpen(sub, now);
  const row = await ownLease(deps, sub, input.id);
  if (leaseCancelled(row)) throw new OfficeError("bad_request", CANCELLED_LOCKED);
  const change: LeaseEdit = input.step === "confirmation_sent" ? { confirmationSentAt: input.done ? row.confirmationSentAt ?? now : null }
    : input.step === "invoice_sent" ? { invoiceSentAt: input.done ? row.invoiceSentAt ?? now : null }
    : input.done ? { paidAt: row.paidAt ?? now, paidCents: toCents(input.paid) ?? row.paidCents ?? row.commissionCents } : { paidAt: null, paidCents: null };
  await deps.store.updateLease(row.id, change);
  return presentAfter(deps, sub, row.id);
}

/**
 * "This lease fell through", for an outside agent. Their leases are kept on the site only and no deal was ever
 * made for one anywhere, so there is nothing to take out of a CRM: the lease is marked, kept under its own
 * heading, and leaves their money board and reminders. `back` puts it back. Nothing here calls Follow Up Boss.
 */
export async function fellThroughOfficeLease(deps: OfficeDeps, sub: SubscriberRow, input: { id: number; back: boolean }) {
  const now = nowOf(deps);
  mustBeOpen(sub, now);
  const row = await ownLease(deps, sub, input.id);
  if (input.back) {
    if (leaseCancelled(row)) await deps.store.updateLease(row.id, { cancelledAt: null, cancelledByName: null });
    return presentAfter(deps, sub, row.id);
  }
  const refused = cancelRefusal(row);
  if (refused) throw new OfficeError("bad_request", refused);
  await deps.store.updateLease(row.id, { cancelledAt: now, cancelledByName: sub.name.slice(0, 190) });
  return presentAfter(deps, sub, row.id);
}
