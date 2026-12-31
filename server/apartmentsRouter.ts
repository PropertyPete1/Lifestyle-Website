import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { licenseDecision, presentLicenseCase } from "./apartmentsSubscribers";
import { TREC_SOURCE_NAME } from "./apartmentsLicense";
import { CAMPAIGN_SEND_TAGS, CAMPAIGN_STANDING_TAGS, UNSUBSCRIBE_PATH, campaignStanding } from "../shared/apartmentsCampaign";
import { CAMPAIGN_HANDOFF_SETTING } from "./apartmentsCampaign";
import { campaignHandoffIsOn } from "./apartmentsCampaignLive";
import { z } from "zod";
import {
  apartmentClientLists,
  apartmentCommissionHistory,
  apartmentCommunities,
  apartmentFloorplans,
  apartmentImportKeys,
  apartmentInquiries,
  apartmentLeadForms,
  apartmentLeases,
  apartmentLeasingDocs,
  apartmentPhotos,
  apartmentTeamLeads,
  type ApartmentCommunity,
  type ApartmentFloorplan,
  type ApartmentLease,
  apartmentSubscribers,
} from "../drizzle/schema";
import {
  APARTMENT_MARKETS,
  APARTMENTS_CONSENT_TEXT,
  APARTMENTS_REVEAL_SETTING,
  matchesFilters,
  toLocatorApartment,
  toPublicApartment,
  type PublicPhoto,
  type RevealMode,
  renterOrder,
  forRenter,
} from "../shared/apartments";
import { cleanFields, formPath, labeledAnswers, parseAnswers, parseFields, validateAnswers, STARTER_FIELDS } from "../shared/apartmentsForms";
import { officeSummary } from "../shared/apartmentsOffice";
import { AGENT_PAGE_CLOSED } from "../shared/apartmentsAgentPage";
import { pipelineReport } from "../shared/apartmentsBroker";
import { centralToday, payReportProblems, planPayReport } from "../shared/apartmentsPayReport";
import { CANCELLED_LOCKED, CANCEL_MARK_LINES, LEASE_NEXT_STEP, LEASE_STAGE_FUB_NAMES, LEASE_STAGE_LABELS, isBrokerEmail, isCancelMark, isIsoDay, leaseCancelled, leaseMissing, leaseStage, toCents } from "../shared/apartmentsLeaseFlow";
import { LEASING_KINDS, LEASING_PAYLOAD_MAX, leasingSummary, nextInvoiceNumber, parseLeasingPayload, type LeasingPayload } from "../shared/apartmentsLeasing";
import { normalizeUsPhone, sanitizeSourceCode } from "../shared/deals";
import { isAdminEmail } from "../shared/site";
import { ENV } from "./_core/env";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { commitBulkCommissions, planBulk } from "./apartmentsBulk";
import { cancelLease, changeLease, restoreLease, leaseFromDoc, leasesToRetry, liveLeaseFubApi, openLease, syncLease, type LeaseDeps, type LeaseStore } from "./apartmentsLeases";
import { billingKeyStatus, checkBilling, loadBillingKeys, saveBillingKeys } from "./apartmentsBillingDoor";
import { billingSettingsStore, newImportKey } from "./apartmentsRoutes";

/** The public address of this site, the same one the checkout and the robot use. */
const siteOrigin = () => (process.env.DEALS_SITE_ORIGIN?.trim() || "https://lifestyledesignrealty.com").replace(/\/+$/, "");
import { apartmentsSubscriberRouter } from "./apartmentsSubscriberRouter";
import { SUBSCRIBER_TEAM_PAY_SETTING, forSubscriberClient, subscriberConsentText, subscriberNotices, subscriberOwner } from "./apartmentsSubscriberOffice";
import { apartmentsOfficeRouter, openSubscriberById, subscriberTeamPay } from "./apartmentsSubscriberOfficeRouter";
import { sendSubscriberLead, sendSubscriberNote } from "./apartmentsSubscriberLeads";
import { subscriberForPage } from "./apartmentsAgentPage";
import { agentPageStore } from "./apartmentsSubscriberRouter";
import { ROBOT_LIVE_BUILT, ROBOT_MODES, ROBOT_SETTING, seesRobotDesk } from "../shared/apartmentsRobotDesk";
import { ROBOT_SEND_SETTING, SEND_MODES } from "../shared/apartmentsRobotSend";
import { CARD_MODES, ROBOT_CARDS_READY, ROBOT_CARDS_SETTING } from "../shared/apartmentsRobotCards";
import { currentCardMode, leasingEmailCounts } from "./apartmentsRobotCardsLive";
import { gmailSenderStatus, pairGmailSender, unpairGmailSender } from "./apartmentsRobotGmailLive";
import { switchRobot } from "./apartmentsRobotSend";
import { currentSendMode } from "./apartmentsRobotSendLive";
import { currentRobotMode, openRobotThreadFor, robotHeartFor } from "./apartmentsRobotLive";
import { makeRobotRouter } from "./apartmentsRobotRouter";
import { robotNoticeFor } from "./apartmentsRobotWatchLive";
import { ROBOT_OPEN_HOURS_SETTING, TOUR_HOURS, WEEK_DAYS, openTimesFrom, readOpenWeek } from "../shared/apartmentsRobotTimes";
import { macKeyStatus, makeMacKey, removeMacKey, wipeRealPractice } from "./apartmentsRobotMacLive";
import { photoGapStatus, refreshPayingCommunities, refreshState, startRefresh } from "./apartmentsSiteImport";
import { SHEET_SYNC_SETTING } from "../shared/apartmentsSheetSync";
import { sheetLookNow, sheetNoticeFor, sheetSyncStatus } from "./apartmentsSheetSyncLive";
import { mapPinStatus, placeMapPinsNow } from "./apartmentsMapPins";
import { HAND_PHOTO_KINDS, HAND_PHOTO_LIMIT, HAND_PHOTO_MESSAGES, addPhotoByHand } from "./apartmentsPhotoUpload";
import { BULK_MAX_ROWS, buildInquiryNote, isMarket, listPath, listTextMessage, marketForCity, newHandle, newToken, parseBulkCommissions, parseHandles, shownToRenters, sortByPay, toggleLoved } from "./apartmentsService";
import { getDb, getSiteSettings, setSiteSetting } from "./db";
import { agentForLead, agentForTeamId, type DealsAgent } from "./dealsClientLinks";
import { dealsPublicHeaders, isLiveDealSession } from "./dealsService";
import { photoOkForRenters } from "../shared/apartmentsPhotoSigns";
import { searchFubPeople, sendFubNote, sendToFub } from "./fub";

/**
 * Apartments (Dec 21, 2026).
 *
 * Renter procedures return PublicApartment only, built by toPublicApartment.
 * Locator procedures sit under `locator` and all start with requireLocator:
 * the same team session as Builder Deals' agent tools (phone on the team
 * list, one code). Nothing a community pays is selected, logged or returned
 * outside `locator` and `admin`.
 */

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const adminProcedure = protectedProcedure.use(({ ctx, next }) => {
  const allowlisted = isAdminEmail(ctx.user.email) || ctx.user.openId === ENV.ownerOpenId;
  if (ctx.user.role !== "admin" || !allowlisted) throw new TRPCError({ code: "FORBIDDEN" });
  return next();
});

async function requireDb(): Promise<Db> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Apartments are unavailable right now." });
  return db;
}

async function revealMode(): Promise<RevealMode> {
  const [row] = await getSiteSettings([APARTMENTS_REVEAL_SETTING]);
  return row?.value === "named" ? "named" : "hidden";
}

async function requireLocator(req: Parameters<typeof isLiveDealSession>[0]): Promise<{ agent: DealsAgent; teamLead: boolean }> {
  const session = await isLiveDealSession(req);
  if (!session) throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in with your team number to open the locator tools." });
  if (session.lead.status !== "team") throw new TRPCError({ code: "FORBIDDEN", message: "Locator tools are for the Lifestyle Design Realty team." });
  const agent = await agentForLead(session.lead);
  if (!agent || !agent.active) throw new TRPCError({ code: "FORBIDDEN", message: "Your number is not on the team list yet. Ask Peter to add it in Admin, Builder Deals." });
  return { agent, teamLead: await isTeamLead(agent) };
}

export async function isTeamLead(agent: Pick<DealsAgent, "fubUserId" | "email" | "phoneE164">): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const keys = [
    agent.fubUserId?.trim() ? eq(apartmentTeamLeads.fubUserId, agent.fubUserId.trim()) : null,
    agent.email?.trim() ? eq(apartmentTeamLeads.email, agent.email.trim().toLowerCase()) : null,
    agent.phoneE164?.trim() ? eq(apartmentTeamLeads.phoneE164, agent.phoneE164.trim()) : null,
  ].filter((clause): clause is NonNullable<typeof clause> => clause !== null);
  if (!keys.length) return false;
  const rows = await db.select({ id: apartmentTeamLeads.id }).from(apartmentTeamLeads).where(and(eq(apartmentTeamLeads.active, true), or(...keys))).limit(1);
  return rows.length > 0;
}

/**
 * The team's rows only (Dec 24, 2026). A row with a subscriber id belongs to an outside agent on the
 * subscription and is never the team's, whoever asks: not a team lead's "whole team" view, not the broker's
 * books. Every read of these five tables on the team's side carries its clause from here.
 */
const teamRows = {
  lists: isNull(apartmentClientLists.subscriberId),
  leads: isNull(apartmentInquiries.subscriberId),
  forms: isNull(apartmentLeadForms.subscriberId),
  docs: isNull(apartmentLeasingDocs.subscriberId),
  leases: isNull(apartmentLeases.subscriberId),
};

export function photoPath(photoId: number): string {
  return `/api/apartments/photo/${photoId}`;
}

/**
 * Floor plans and photos for a set of communities. `renters` is given on the two renter routes: while the site hides
 * names, a renter gets a photo only once the sign check has read it and found nothing that gives the community away
 * (shared/apartmentsPhotoSigns.ts). The office routes leave it out: an agent sees every photo.
 */
async function extrasFor(db: Db, communityIds: readonly number[], renters?: { namesHidden: boolean; communities: readonly Pick<ApartmentCommunity, "id" | "name" | "address">[] }) {
  const floorplans = new Map<number, ApartmentFloorplan[]>();
  const photos = new Map<number, PublicPhoto[]>();
  if (!communityIds.length) return { floorplans, photos };
  const ids = [...communityIds];
  const [planRows, photoRows] = await Promise.all([
    db.select().from(apartmentFloorplans).where(inArray(apartmentFloorplans.communityId, ids)).orderBy(asc(apartmentFloorplans.beds), asc(apartmentFloorplans.rentMin)),
    db.select({ id: apartmentPhotos.id, communityId: apartmentPhotos.communityId, caption: apartmentPhotos.caption, kind: apartmentPhotos.kind, signWords: apartmentPhotos.signWords, signReadAt: apartmentPhotos.signReadAt })
      .from(apartmentPhotos).where(and(inArray(apartmentPhotos.communityId, ids), eq(apartmentPhotos.active, true))).orderBy(asc(apartmentPhotos.sortOrder), asc(apartmentPhotos.id)),
  ]);
  const named = renters?.namesHidden ? new Map(renters.communities.map((row) => [row.id, row])) : null;
  for (const row of planRows) floorplans.set(row.communityId, [...(floorplans.get(row.communityId) ?? []), row]);
  for (const row of photoRows) {
    if (named && !photoOkForRenters(true, row, named.get(row.communityId) ?? { name: null })) continue;
    photos.set(row.communityId, [...(photos.get(row.communityId) ?? []), { url: photoPath(row.id), caption: row.caption ?? null, kind: row.kind }]);
  }
  return { floorplans, photos };
}

const filtersInput = z.object({
  market: z.enum(APARTMENT_MARKETS).nullish(),
  city: z.string().trim().max(120).nullish(),
  beds: z.number().int().min(0).max(6).nullish(),
  maxRent: z.number().int().min(200).max(20000).nullish(),
  brokenLease: z.boolean().optional(),
  eviction: z.boolean().optional(),
  felony: z.boolean().optional(),
  misdemeanor: z.boolean().optional(),
  foreclosure: z.boolean().optional(),
  bankruptcy: z.boolean().optional(),
  lowCredit: z.boolean().optional(),
  incomeRestricted: z.boolean().optional(),
  perk: z.boolean().optional(),
  special: z.boolean().optional(),
});

const slugInput = z.string().trim().max(80).optional();
const tokenInput = z.string().trim().regex(/^[a-f0-9]{48}$/).optional();
/** An outside agent's own search page (`?p=`). Taken as typed: a name nobody has reads as a closed page, never as our own page. */
const pageInput = z.string().max(120).optional();
const handleInput = z.string().regex(/^[a-f0-9]{16}$/);

/**
 * Who an inquiry belongs to: a sent list's locator, then a lead form's owner, then the locator link the browser came through.
 * A list or form made by an outside agent on the subscription belongs to that agent (`subscriber`), never to anyone on the
 * team, and only while their office is open; after that its link is closed.
 */
async function attribution(db: Db, req: Parameters<typeof isLiveDealSession>[0], input: { a?: string; form?: string; list?: string; p?: string }) {
  if (input.list) {
    const [list] = await db.select().from(apartmentClientLists).where(eq(apartmentClientLists.token, input.list)).limit(1);
    if (list && !list.revokedAt && (!list.expiresAt || list.expiresAt.getTime() > Date.now())) {
      if (list.subscriberId !== null) {
        const subscriber = await openSubscriberById(db, list.subscriberId);
        if (subscriber) return { agent: null, subscriber, via: "client-list" as const, leadFormId: null, clientListId: list.id, list };
      } else {
        const agent = await agentForTeamId(list.locatorTeamId);
        if (agent?.active) return { agent, subscriber: null, via: "client-list" as const, leadFormId: null, clientListId: list.id, list };
      }
    }
  }
  if (input.form) {
    const [form] = await db.select().from(apartmentLeadForms).where(and(eq(apartmentLeadForms.token, input.form), eq(apartmentLeadForms.active, true))).limit(1);
    if (form && form.subscriberId !== null) {
      const subscriber = await openSubscriberById(db, form.subscriberId);
      // A subscriber's form never falls through to a team member's link: it is theirs or it is closed.
      return { agent: null, subscriber, via: "lead-form" as const, leadFormId: subscriber ? form.id : null, clientListId: null, list: null };
    }
    if (form) {
      const agent = await agentForTeamId(form.ownerTeamId);
      if (agent?.active) return { agent, subscriber: null, via: "lead-form" as const, leadFormId: form.id, clientListId: null, list: null };
    }
  }
  if (input.p !== undefined) {
    // An outside agent's own search page: the renter is theirs, or the page is closed. It never falls through to a team
    // member's link or to the link this browser remembers, so their renter is never taken as ours.
    const subscriber = await subscriberForPage(agentPageStore(db), input.p);
    return { agent: null, subscriber, via: "agent-page" as const, leadFormId: null, clientListId: null, list: null };
  }
  const { agentForPageSlug, agentPageSlugFromRequest } = await import("./dealsAgentPages");
  const slug = agentPageSlugFromRequest(req, input.a);
  const agent = slug ? await agentForPageSlug(slug) : null;
  if (agent) return { agent, subscriber: null, via: "locator-link" as const, leadFormId: null, clientListId: null, list: null };
  return { agent: null, subscriber: null, via: "page" as const, leadFormId: null, clientListId: null, list: null };
}

/** Leases live in apartment_leases; every change goes through server/apartmentsLeases.ts so the Follow Up Boss deal follows. */
function leaseDeps(db: Db): LeaseDeps {
  const store: LeaseStore = {
    get: async (id) => (await db.select().from(apartmentLeases).where(and(teamRows.leases, eq(apartmentLeases.id, id))).limit(1))[0] ?? null,
    forLocator: (teamId) => db.select().from(apartmentLeases).where(and(teamRows.leases, eq(apartmentLeases.locatorTeamId, teamId))).orderBy(desc(apartmentLeases.id)).limit(500),
    insert: async (values) => (await db.insert(apartmentLeases).values(values).$returningId())[0].id,
    update: async (id, change) => { await db.update(apartmentLeases).set(change).where(eq(apartmentLeases.id, id)); },
  };
  return { store, api: liveLeaseFubApi, agentFor: async (teamId) => { const agent = await agentForTeamId(teamId); return { name: agent?.name ?? null, fubUserId: agent?.fubUserId ?? null }; } };
}

/** A lease as the agent office shows it. Locator-only: it carries the commission. */
function presentLease(row: ApartmentLease, extra: { mine: boolean; locatorName: string | null; communityHandle?: string | null }) {
  const stage = leaseStage(row);
  const cancelled = leaseCancelled(row);
  return {
    id: row.id, clientName: row.clientName, clientPhone: row.clientPhone, clientEmail: row.clientEmail, clientId: row.fubPersonId, communityName: row.communityName, communityHandle: extra.communityHandle ?? null, unit: row.unit, moveInDate: row.moveInDate,
    rentCents: row.rentCents, commissionCents: row.commissionCents, invoiceNumber: row.invoiceNumber, paidCents: row.paidCents,
    stage, stageLabel: LEASE_STAGE_LABELS[stage], nextStep: cancelled ? null : LEASE_NEXT_STEP[stage], missing: !cancelled && stage === "moved_in" ? leaseMissing(row) : [],
    /** "This lease fell through": when, and who said so. A cancelled lease keeps the stage it was in for when it is put back. */
    cancelledAt: row.cancelledAt?.toISOString() ?? null, cancelledByName: row.cancelledByName,
    signedAt: row.signedAt.toISOString(), confirmationSentAt: row.confirmationSentAt?.toISOString() ?? null, invoiceSentAt: row.invoiceSentAt?.toISOString() ?? null,
    paidAt: row.paidAt?.toISOString() ?? null, enteredInQbAt: row.enteredInQbAt?.toISOString() ?? null,
    /** Where the Follow Up Boss deal stands: in step, or why not. The deal id itself stays on the server. */
    followUpBoss: cancelled
      ? { inStep: row.fubStatus === "synced" && isCancelMark(row.fubStage), stageName: isCancelMark(row.fubStage) ? CANCEL_MARK_LINES[row.fubStage] : null, problem: row.fubStatus === "failed" ? row.fubError : null }
      : { inStep: row.fubStatus === "synced" && row.fubStage === stage, stageName: row.fubStage && row.fubStage in LEASE_STAGE_FUB_NAMES ? LEASE_STAGE_FUB_NAMES[row.fubStage as keyof typeof LEASE_STAGE_FUB_NAMES] : null, problem: row.fubStatus === "failed" ? row.fubError : null },
    mine: extra.mine, locatorName: extra.locatorName,
  };
}

/** The lease, for someone allowed to change it: its own locator, a team lead or the broker. */
async function leaseForChange(db: Db, req: Parameters<typeof isLiveDealSession>[0], id: number) {
  const who = await requireLocator(req);
  const [row] = await db.select().from(apartmentLeases).where(and(teamRows.leases, eq(apartmentLeases.id, id))).limit(1);
  const broker = isBrokerEmail(who.agent.email);
  if (!row || row.subscriberId !== null || (row.locatorTeamId !== who.agent.teamId && !who.teamLead && !broker)) throw new TRPCError({ code: "NOT_FOUND", message: "That lease is not one of yours." });
  return { ...who, broker, row };
}
/** Nothing on a lease that fell through changes until it is put back. */
function mustNotBeCancelled(row: ApartmentLease) {
  if (leaseCancelled(row)) throw new TRPCError({ code: "BAD_REQUEST", message: CANCELLED_LOCKED });
}

const moneyInput = z.union([z.string().trim().max(20), z.number()]).nullish();
const dayInput = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish();

const SECOND_CHANCE_LABELS = { brokenLease: "broken lease", eviction: "eviction", felony: "felony", misdemeanor: "misdemeanor", foreclosure: "foreclosure", bankruptcy: "bankruptcy", lowCredit: "low credit", incomeRestricted: "income-restricted housing" } as const;

const commissionInput = z.object({
  handle: handleInput,
  percent: z.number().int().min(1).max(300).nullable(),
  escortPercent: z.number().int().min(1).max(300).nullable().default(null),
  flat: z.number().int().min(1).max(50000).nullable(),
  bonus: z.number().int().min(1).max(50000).nullable(),
  basis: z.enum(["market_rent", "net_effective", "flat", "unknown"]).default("unknown"),
  notes: z.string().trim().max(2000).nullable(),
  confirmed: z.boolean().default(false),
});

const communityInput = z.object({
  handle: handleInput.optional(),
  name: z.string().trim().min(2).max(190),
  managementCompany: z.string().trim().max(190).nullish(),
  address: z.string().trim().min(3).max(255),
  city: z.string().trim().min(2).max(120),
  zip: z.string().trim().regex(/^\d{5}(-\d{4})?$/).nullish(),
  market: z.enum(APARTMENT_MARKETS),
  areaLabel: z.string().trim().max(120).nullish(),
  websiteUrl: z.string().trim().url().max(500).nullish(),
  phone: z.string().trim().max(40).nullish(),
  specials: z.string().trim().max(500).nullish(),
  acceptsBrokenLease: z.boolean().default(false),
  acceptsEviction: z.boolean().default(false),
  acceptsLowCredit: z.boolean().default(false),
  incomeRestricted: z.boolean().default(false),
  acceptsFelony: z.boolean().default(false),
  acceptsMisdemeanor: z.boolean().default(false),
  acceptsForeclosure: z.boolean().default(false),
  acceptsBankruptcy: z.boolean().default(false),
  secondChanceNotes: z.string().trim().max(2000).nullish(),
  leasingContactName: z.string().trim().max(190).nullish(),
  leasingContactEmail: z.string().trim().email().max(320).nullish(),
  leasingContactPhone: z.string().trim().max(40).nullish(),
  status: z.enum(["draft", "live", "paused"]).default("draft"),
});

export const apartmentsRouter = router({
  /** The renter's list: every live community, paying or not (Trey, Dec 21 2026). Names hidden unless the site setting says otherwise or the renter came through a locator's sent list. */
  catalog: publicProcedure.input(z.object({ filters: filtersInput.optional(), a: slugInput, list: tokenInput, p: pageInput }).optional()).query(async ({ input, ctx }) => {
    dealsPublicHeaders(ctx.res);
    const db = await requireDb();
    const who = await attribution(db, ctx.req, { a: input?.a, list: input?.list, p: input?.p });
    // An outside agent's page that is not open: nothing is listed and nobody is named, ours included.
    if (who.via === "agent-page" && !who.subscriber) return { closed: true as const, apartments: [], reveal: "hidden" as RevealMode, locator: null, list: null, consentText: "", notices: null };
    if (who.via === "locator-link" && input?.a) {
      const { rememberAgentPage, validAgentPageSlug } = await import("./dealsAgentPages");
      const slug = validAgentPageSlug(input.a);
      if (slug) rememberAgentPage(ctx.res, slug);
    }
    const picks = who.list ? parseHandles(who.list.picks) : null;
    const reveal: RevealMode = who.list ? "named" : await revealMode();
    const rows = (await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.status, "live"))).filter(shownToRenters);
    const chosen = picks ? picks.map((handle) => rows.find((row) => row.handle === handle)).filter((row): row is ApartmentCommunity => Boolean(row)) : rows;
    // A sent list names its communities, but the photos follow the site's own switch: one rule for every renter page.
    const extras = await extrasFor(db, chosen.map((row) => row.id), { namesHidden: who.list ? (await revealMode()) === "hidden" : reveal === "hidden", communities: chosen });
    const apartments = chosen
      // The list carries three photos a card and no floor plans, only their summary: a price per bedroom count, how many are open and the day they
      // were checked (the detail query has the plans themselves); a sent list is short, so it carries everything.
      .map((row) => toPublicApartment(row, reveal, picks ? { floorplans: extras.floorplans.get(row.id), photos: extras.photos.get(row.id) } : { photos: (extras.photos.get(row.id) ?? []).slice(0, 3), summaryFloorplans: extras.floorplans.get(row.id) }))
      // The free movers offer is this brokerage's own: an outside agent's client is never promised it.
      .map((apartment) => forRenter(who.subscriber ? forSubscriberClient(apartment) : apartment))
      .filter((apartment) => picks ? true : matchesFilters(apartment, input?.filters ?? {}));
    if (who.list) {
      await db.update(apartmentClientLists).set({ openedAt: who.list.openedAt ?? new Date(), openCount: sql`${apartmentClientLists.openCount} + 1` }).where(eq(apartmentClientLists.id, who.list.id));
    }
    return {
      closed: false as const,
      // A sent list keeps the order the locator chose; the open catalog leads with the free movers offer, then photos.
      apartments: picks ? apartments : renterOrder(apartments),
      reveal,
      /** The locator whose link or list this is: first name and a way to reach them, nothing else. */
      locator: who.subscriber ? subscriberOwner(who.subscriber) : who.agent ? { name: who.agent.name, firstName: who.agent.firstName ?? who.agent.name, brokerage: null } : null,
      list: who.list ? { clientName: who.list.clientName, note: who.list.note ?? null, loved: parseHandles(who.list.loved) } : null,
      consentText: who.subscriber ? subscriberConsentText(who.subscriber) : APARTMENTS_CONSENT_TEXT,
      /** Set on an outside agent's list: the page then carries THEIR brokerage's name and notices, not ours. */
      notices: who.subscriber ? subscriberNotices(who.subscriber) : null,
    };
  }),

  community: publicProcedure.input(z.object({ handle: handleInput, list: tokenInput, p: pageInput })).query(async ({ input, ctx }) => {
    dealsPublicHeaders(ctx.res);
    const db = await requireDb();
    const [row] = await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
    if (!row || !shownToRenters(row)) throw new TRPCError({ code: "NOT_FOUND", message: "That apartment is no longer listed." });
    const who = input.list || input.p !== undefined ? await attribution(db, ctx.req, { list: input.list, p: input.p }) : null;
    if (who?.via === "agent-page" && !who.subscriber) throw new TRPCError({ code: "NOT_FOUND", message: AGENT_PAGE_CLOSED.sub });
    const reveal: RevealMode = who?.list ? "named" : await revealMode();
    const extras = await extrasFor(db, [row.id], { namesHidden: who?.list ? (await revealMode()) === "hidden" : reveal === "hidden", communities: [row] });
    const apartment = toPublicApartment(row, reveal, { floorplans: extras.floorplans.get(row.id), photos: extras.photos.get(row.id) });
    return forRenter(who?.subscriber ? forSubscriberClient(apartment) : apartment);
  }),

  /** A locator's lead form, as the renter sees it: the questions and whose form it is. Nothing else about the locator. */
  form: publicProcedure.input(z.object({ token: z.string().regex(/^[a-f0-9]{48}$/) })).query(async ({ input, ctx }) => {
    dealsPublicHeaders(ctx.res);
    const db = await requireDb();
    const [form] = await db.select().from(apartmentLeadForms).where(eq(apartmentLeadForms.token, input.token)).limit(1);
    // An outside agent's form is theirs: open only while their office is, and the renter's consent is to them.
    const subscriber = form && form.subscriberId !== null ? await openSubscriberById(db, form.subscriberId) : null;
    const agent = form && form.subscriberId === null ? await agentForTeamId(form.ownerTeamId) : null;
    if (!form || !form.active || (!agent?.active && !subscriber)) return { open: false as const };
    await db.update(apartmentLeadForms).set({ openCount: sql`${apartmentLeadForms.openCount} + 1` }).where(eq(apartmentLeadForms.id, form.id));
    const first = subscriber ? subscriberOwner(subscriber).firstName : agent!.firstName ?? agent!.name;
    return { open: true as const, title: form.title, intro: form.intro ?? null, fields: parseFields(form.fields), locatorFirstName: first, consentText: subscriber ? subscriberConsentText(subscriber) : APARTMENTS_CONSENT_TEXT, notices: subscriber ? subscriberNotices(subscriber) : null };
  }),

  /** The heart on a sent list: the client marks the ones they like and their locator sees it. */
  love: publicProcedure.input(z.object({ list: z.string().regex(/^[a-f0-9]{48}$/), handle: handleInput, loved: z.boolean() })).mutation(async ({ input, ctx }) => {
    dealsPublicHeaders(ctx.res);
    const db = await requireDb();
    const [list] = await db.select().from(apartmentClientLists).where(eq(apartmentClientLists.token, input.list)).limit(1);
    if (!list || list.revokedAt || (list.expiresAt && list.expiresAt.getTime() <= Date.now())) throw new TRPCError({ code: "NOT_FOUND", message: "This list is no longer open. Ask your locator for a new one." });
    if (list.subscriberId !== null && !(await openSubscriberById(db, list.subscriberId))) throw new TRPCError({ code: "NOT_FOUND", message: "This list is no longer open. Ask your locator for a new one." });
    const next = toggleLoved(list.loved, list.picks, input.handle, input.loved);
    if (!next.changed) return { loved: next.loved };
    await db.update(apartmentClientLists).set({ loved: JSON.stringify(next.loved), lastLovedAt: new Date() }).where(eq(apartmentClientLists.id, list.id));
    // A list the texting robot sent (live only; nothing happens otherwise): the heart tells the robot which community they want to see.
    if (input.loved && list.subscriberId === null) await robotHeartFor(list.token, input.handle);
    // The locator's Follow Up Boss contact gets a line when the client loves one (never when they take it back).
    if (input.loved && list.fubPersonId) {
      const [community] = await db.select({ name: apartmentCommunities.name, city: apartmentCommunities.city }).from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
      const line = community ? `${list.clientName} tapped Love it on ${community.name}, ${community.city} (apartment list).` : null;
      // An outside agent's list: the contact id is one in THEIR Follow Up Boss, so the line goes there with their key, never into ours.
      const subscriber = list.subscriberId !== null ? await openSubscriberById(db, list.subscriberId) : null;
      if (line && list.subscriberId !== null) { if (subscriber) await sendSubscriberNote(subscriber, { personId: list.fubPersonId, subject: "Loved an apartment", body: line }).catch(() => undefined); }
      else if (line) await sendFubNote(list.fubPersonId, "Loved an apartment", line).catch(() => undefined);
    }
    return { loved: next.loved };
  }),

  /** A renter asks about one apartment, or for help in general. Lands in Follow Up Boss under the locator whose link, form or list it came through. */
  inquire: publicProcedure.input(z.object({
    handle: handleInput.optional(),
    name: z.string().trim().min(2).max(190),
    phone: z.string().trim().min(7).max(60),
    email: z.string().trim().email().max(320).optional(),
    moveInDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    budget: z.number().int().min(200).max(20000).optional(),
    beds: z.string().trim().max(20).optional(),
    areas: z.string().trim().max(255).optional(),
    message: z.string().trim().max(2000).optional(),
    needs: z.array(z.enum(["brokenLease", "eviction", "felony", "misdemeanor", "foreclosure", "bankruptcy", "lowCredit", "incomeRestricted"])).max(8).default([]),
    answers: z.record(z.string().max(60), z.string().max(500)).optional(),
    consent: z.literal(true),
    /** Left empty by people; filled by bots. */
    website: z.string().max(200).optional(),
    a: slugInput,
    form: tokenInput,
    list: tokenInput,
    p: pageInput,
    src: z.string().max(120).optional(),
  })).mutation(async ({ input, ctx }) => {
    dealsPublicHeaders(ctx.res);
    if (input.website) return { ok: true as const };
    const phone = normalizeUsPhone(input.phone);
    if (!phone.ok) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid US mobile number." });
    const db = await requireDb();
    const community = input.handle ? (await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1))[0] : undefined;
    if (input.handle && (!community || !shownToRenters(community))) throw new TRPCError({ code: "NOT_FOUND", message: "That apartment is no longer listed." });
    const who = await attribution(db, ctx.req, input);
    if (input.form && who.via === "lead-form" && !who.leadFormId) throw new TRPCError({ code: "NOT_FOUND", message: "This form is closed. Ask your locator for a new link." });
    // An outside agent's page that has closed takes nothing: the renter is not saved and is never handed to us instead.
    if (who.via === "agent-page" && !who.subscriber) throw new TRPCError({ code: "NOT_FOUND", message: AGENT_PAGE_CLOSED.sub });
    // A lead form: the answers are checked against the form's own questions, and a paused form takes nothing.
    let formTitle: string | null = null;
    let formAnswers: Array<{ label: string; answer: string }> = [];
    let answers: Record<string, string> = input.form ? {} : input.answers ?? {};
    if (input.form) {
      const [form] = who.leadFormId ? await db.select().from(apartmentLeadForms).where(eq(apartmentLeadForms.id, who.leadFormId)).limit(1) : [];
      if (!form) throw new TRPCError({ code: "NOT_FOUND", message: "This form is closed. Ask your locator for a new link." });
      const fields = parseFields(form.fields);
      const checked = validateAnswers(fields, input.answers ?? {});
      if (!checked.ok) throw new TRPCError({ code: "BAD_REQUEST", message: checked.error });
      answers = checked.answers;
      formTitle = form.title;
      formAnswers = labeledAnswers(fields, answers);
    }
    const [inserted] = await db.insert(apartmentInquiries).values({
      communityId: community?.id ?? null,
      locatorTeamId: who.agent?.teamId ?? null,
      subscriberId: who.subscriber?.id ?? null,
      leadFormId: who.leadFormId,
      clientListId: who.clientListId,
      name: input.name,
      phoneE164: phone.e164,
      email: input.email?.toLowerCase() ?? null,
      moveInDate: input.moveInDate ?? null,
      budget: input.budget ?? null,
      beds: input.beds ?? null,
      areas: input.areas ?? null,
      message: input.message ?? null,
      answers: JSON.stringify({ ...answers, needs: input.needs }),
      consentText: who.subscriber ? subscriberConsentText(who.subscriber) : APARTMENTS_CONSENT_TEXT,
      sourceCode: sanitizeSourceCode(input.src),
    }).$returningId();
    if (who.leadFormId) await db.update(apartmentLeadForms).set({ submitCount: sql`${apartmentLeadForms.submitCount} + 1` }).where(eq(apartmentLeadForms.id, who.leadFormId));
    const note = buildInquiryNote({
      communityName: community ? `${community.name}, ${community.city}` : null,
      moveInDate: input.moveInDate ?? null,
      budget: input.budget ?? null,
      beds: input.beds ?? null,
      areas: input.areas ?? null,
      message: input.message ?? null,
      secondChance: input.needs.map((need) => SECOND_CHANCE_LABELS[need]),
      locatorName: who.subscriber?.name ?? who.agent?.name ?? null,
      via: who.via,
      formTitle,
      formAnswers,
    });
    if (who.subscriber) {
      // An outside agent's lead: it goes into THEIR Follow Up Boss with their own key, or nowhere. Never into ours.
      const sent = await sendSubscriberLead(who.subscriber, { name: input.name, phone: phone.e164, email: input.email ?? null, note });
      await db.update(apartmentInquiries).set({
        fubStatus: sent.status, fubPersonId: sent.status === "synced" ? sent.personId : null, fubAttempts: sent.status === "skipped" ? 0 : 1, fubError: sent.status === "failed" ? sent.error.slice(0, 500) : null,
      }).where(eq(apartmentInquiries.id, inserted.id));
      return { ok: true as const, locatorFirstName: subscriberOwner(who.subscriber).firstName };
    }
    // Follow Up Boss: the note names the community (the locator's eyes only), the renter's reply does not.
    const result = await sendToFub({
      name: input.name,
      phone: phone.e164,
      email: input.email,
      sourceTag: "Apartment Search",
      intent: "Unknown",
      answers: { interest: "Apartment search" },
      message: note,
      assignedUserId: who.agent?.fubUserId ?? null,
    }).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : "Unknown FUB error", personId: undefined }));
    await db.update(apartmentInquiries).set({
      fubStatus: result.ok ? "synced" : "failed",
      fubPersonId: result.ok ? result.personId ?? null : null,
      fubAttempts: 1,
      fubError: result.ok ? null : (result.error ?? "").slice(0, 500),
    }).where(eq(apartmentInquiries.id, inserted.id));
    // The texting robot (practice only; it cannot send): one of the team's own form leads opens a conversation. Nothing happens while it is off.
    await openRobotThreadFor({ inquiryId: inserted.id, subscriberId: null, locatorTeamId: who.agent?.teamId ?? null, locatorEmail: who.agent?.email ?? null, hasLocator: Boolean(who.agent), name: input.name, phoneE164: phone.e164 });
    return { ok: true as const, locatorFirstName: who.agent ? who.agent.firstName ?? who.agent.name : null };
  }),

  /** Team only: everything below reads or writes what communities pay. */
  locator: router({
    me: publicProcedure.query(async ({ ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const { agentPageForLead } = await import("./dealsAgentPages");
      const session = await isLiveDealSession(ctx.req);
      const page = session ? await agentPageForLead(session.lead).catch(() => null) : null;
      return {
        name: agent.name,
        firstName: agent.firstName ?? agent.name,
        email: agent.email,
        phoneE164: agent.phoneE164,
        fubLinked: Boolean(agent.fubUserId),
        teamLead,
        /** Steven: the only one with the "Entered in QB" button. */
        broker: isBrokerEmail(agent.email),
        /** Who gets the Books tab (every agent's invoices in one table): the broker and team leads. */
        books: teamLead || isBrokerEmail(agent.email),
        /** Who gets the Robot tab (the texting robot's practice conversations): Peter and team leads. */
        robot: seesRobotDesk({ email: agent.email, teamLead }),
        /** The locator's own apartment link for their socials: /apartments/u/<name>. */
        linkPath: page ? `/apartments/u/${page.slug}` : null,
      };
    }),

    catalog: publicProcedure.input(z.object({ filters: filtersInput.optional(), include: z.enum(["paying", "all"]).default("paying"), sort: z.enum(["pay", "name"]).default("pay") }).optional()).query(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const all = await db.select().from(apartmentCommunities).orderBy(asc(apartmentCommunities.name));
      const hasPay = (row: ApartmentCommunity) => row.commissionPercent !== null || row.commissionEscortPercent !== null || row.commissionFlat !== null;
      const rows = (input?.include ?? "paying") === "all" ? all : all.filter((row) => row.status !== "paused" && hasPay(row));
      const extras = await extrasFor(db, rows.map((row) => row.id));
      const apartments = rows
        .map((row) => toLocatorApartment(row, { floorplans: extras.floorplans.get(row.id), photos: extras.photos.get(row.id) }))
        .filter((apartment) => matchesFilters(apartment, input?.filters ?? {}));
      return { apartments: (input?.sort ?? "pay") === "pay" ? sortByPay(apartments) : apartments, total: all.length, withoutPay: all.filter((row) => !hasPay(row)).length };
    }),

    /** One community's pay, changed by a locator. Every change is kept in the history with who made it. */
    setCommission: publicProcedure.input(commissionInput).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent } = await requireLocator(ctx.req);
      const db = await requireDb();
      const [row] = await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      const now = new Date();
      await db.transaction(async (tx) => {
        await tx.update(apartmentCommunities).set({
          commissionPercent: input.percent, commissionEscortPercent: input.escortPercent, commissionFlat: input.flat, commissionBonus: input.bonus, commissionBasis: input.basis,
          commissionNotes: input.notes, commissionConfirmed: input.confirmed, commissionConfirmedOn: input.confirmed ? now.toISOString().slice(0, 10) : null, commissionSetByTeamId: agent.teamId, commissionSetByName: agent.name, commissionSetAt: now,
        }).where(eq(apartmentCommunities.id, row.id));
        await tx.insert(apartmentCommissionHistory).values({
          communityId: row.id, commissionPercent: input.percent, commissionEscortPercent: input.escortPercent, commissionFlat: input.flat, commissionBonus: input.bonus, commissionBasis: input.basis,
          commissionNotes: input.notes, confirmed: input.confirmed, setByTeamId: agent.teamId, setByName: agent.name, via: "edit",
        });
      });
      const [fresh] = await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.id, row.id)).limit(1);
      return toLocatorApartment(fresh);
    }),

    history: publicProcedure.input(z.object({ handle: handleInput })).query(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const [row] = await db.select({ id: apartmentCommunities.id }).from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      const rows = await db.select().from(apartmentCommissionHistory).where(eq(apartmentCommissionHistory.communityId, row.id)).orderBy(desc(apartmentCommissionHistory.createdAt)).limit(50);
      return rows.map((entry) => ({ percent: entry.commissionPercent, escortPercent: entry.commissionEscortPercent, flat: entry.commissionFlat, bonus: entry.commissionBonus, basis: entry.commissionBasis, notes: entry.commissionNotes, confirmed: entry.confirmed, setByName: entry.setByName, via: entry.via, asOf: entry.asOf, applied: entry.applied, at: entry.createdAt.toISOString() }));
    }),

    /**
     * "Report this pay": an agent learned what a community really pays and says so, with the day they learned it.
     * A report dated on or after the day the pay on file was confirmed becomes the pay on file; an older one is
     * kept in the history and changes nothing. Either way the history gets a line with who reported it.
     */
    reportPay: publicProcedure.input(z.object({
      handle: handleInput,
      percent: z.number().int().min(1).max(300).nullable().default(null),
      escortPercent: z.number().int().min(1).max(300).nullable().default(null),
      flat: z.number().int().min(1).max(50000).nullable().default(null),
      bonus: z.number().int().min(1).max(50000).nullable().default(null),
      stopped: z.boolean().default(false),
      asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      note: z.string().trim().max(500).nullish(),
    })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent } = await requireLocator(ctx.req);
      const db = await requireDb();
      const [row] = await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      const report = { percent: input.percent, escortPercent: input.escortPercent, flat: input.flat, bonus: input.bonus, stopped: input.stopped, asOf: input.asOf, note: input.note || null };
      const problems = payReportProblems(report, centralToday());
      if (problems.length) throw new TRPCError({ code: "BAD_REQUEST", message: problems[0] });
      const plan = planPayReport({ percent: row.commissionPercent, escortPercent: row.commissionEscortPercent, flat: row.commissionFlat, bonus: row.commissionBonus, basis: row.commissionBasis, paysLocators: row.paysLocators ?? null, confirmedOn: row.commissionConfirmedOn ?? null }, report);
      const now = new Date();
      await db.transaction(async (tx) => {
        if (plan.applies) await tx.update(apartmentCommunities).set({
          commissionPercent: plan.pay.percent, commissionEscortPercent: plan.pay.escortPercent, commissionFlat: plan.pay.flat, commissionBonus: plan.pay.bonus, commissionBasis: plan.pay.basis,
          paysLocators: plan.pay.paysLocators, commissionConfirmed: true, commissionConfirmedOn: plan.pay.confirmedOn, commissionSetByTeamId: agent.teamId, commissionSetByName: agent.name, commissionSetAt: now,
        }).where(eq(apartmentCommunities.id, row.id));
        await tx.insert(apartmentCommissionHistory).values({
          communityId: row.id, commissionPercent: plan.pay.percent, commissionEscortPercent: plan.pay.escortPercent, commissionFlat: plan.pay.flat, commissionBonus: plan.pay.bonus, commissionBasis: plan.pay.basis,
          commissionNotes: [input.stopped ? "Stopped paying locators." : null, report.note].filter(Boolean).join(" ") || null, confirmed: true, setByTeamId: agent.teamId, setByName: agent.name, via: "report", asOf: input.asOf, applied: plan.applies,
        });
      });
      const [fresh] = await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.id, row.id)).limit(1);
      return { applied: plan.applies, changes: plan.changes, onFileConfirmedOn: row.commissionConfirmedOn ?? null, apartment: toLocatorApartment(fresh) };
    }),

    /** Step one of the bulk load: read the pasted sheet and show what would happen. Changes nothing. */
    bulkPreview: publicProcedure.input(z.object({ text: z.string().min(1).max(2_000_000), defaultMarket: z.enum(APARTMENT_MARKETS).nullish() })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const parsed = parseBulkCommissions(input.text, { defaultMarket: input.defaultMarket ?? null });
      const existing = await db.select({ handle: apartmentCommunities.handle, name: apartmentCommunities.name, city: apartmentCommunities.city }).from(apartmentCommunities);
      const rows = planBulk(parsed.rows, existing);
      return { rows, errors: parsed.errors, columns: parsed.columns, counts: { update: rows.filter((row) => row.action === "update").length, create: rows.filter((row) => row.action === "create").length, skip: rows.filter((row) => row.action === "skip").length } };
    }),

    /** Step two: the same text again, loaded. New communities come in as drafts unless makeLive is set. */
    bulkCommit: publicProcedure.input(z.object({ text: z.string().min(1).max(2_000_000), defaultMarket: z.enum(APARTMENT_MARKETS).nullish(), confirmed: z.boolean().default(true), makeLive: z.boolean().default(false) })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent } = await requireLocator(ctx.req);
      const db = await requireDb();
      try {
        return await commitBulkCommissions(db, { text: input.text, defaultMarket: input.defaultMarket ?? null, confirmed: input.confirmed, makeLive: input.makeLive, setBy: { teamId: agent.teamId, name: agent.name }, via: "bulk" });
      } catch (error) {
        if (error instanceof Error && error.message === "too_many_rows") throw new TRPCError({ code: "BAD_REQUEST", message: `Load at most ${BULK_MAX_ROWS.toLocaleString("en-US")} rows at a time.` });
        throw error;
      }
    }),

    /** Add a community by hand, or correct one. Pay is changed with setCommission, never here. */
    saveCommunity: publicProcedure.input(communityInput).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const values = {
        name: input.name, managementCompany: input.managementCompany ?? null, address: input.address, city: input.city, zip: input.zip ?? null,
        market: isMarket(input.market) ? input.market : marketForCity(input.city) ?? input.market, areaLabel: input.areaLabel ?? null, websiteUrl: input.websiteUrl ?? null, phone: input.phone ?? null,
        specials: input.specials ?? null, acceptsBrokenLease: input.acceptsBrokenLease, acceptsEviction: input.acceptsEviction, acceptsLowCredit: input.acceptsLowCredit, incomeRestricted: input.incomeRestricted,
        acceptsFelony: input.acceptsFelony, acceptsMisdemeanor: input.acceptsMisdemeanor, acceptsForeclosure: input.acceptsForeclosure, acceptsBankruptcy: input.acceptsBankruptcy,
        secondChanceNotes: input.secondChanceNotes ?? null, leasingContactName: input.leasingContactName ?? null, leasingContactEmail: input.leasingContactEmail?.toLowerCase() ?? null, leasingContactPhone: input.leasingContactPhone ?? null,
        status: input.status,
      };
      if (input.handle) {
        const [row] = await db.select({ id: apartmentCommunities.id, specials: apartmentCommunities.specials }).from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
        if (!row) throw new TRPCError({ code: "NOT_FOUND" });
        await db.update(apartmentCommunities).set({ ...values, ...(values.specials !== row.specials ? { specialsUpdatedAt: new Date() } : {}) }).where(eq(apartmentCommunities.id, row.id));
        const [fresh] = await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.id, row.id)).limit(1);
        return toLocatorApartment(fresh);
      }
      const [inserted] = await db.insert(apartmentCommunities).values({ ...values, handle: newHandle(), source: "manual", specialsUpdatedAt: values.specials ? new Date() : null }).$returningId();
      const [fresh] = await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.id, inserted.id)).limit(1);
      return toLocatorApartment(fresh);
    }),

    /**
     * "Refresh from website": reads the community's own public site for its floor plans, photos and current special.
     * It runs in the background (it takes a minute); refreshStatus says how it went. Pay and contacts are never touched.
     */
    refreshFromWebsite: publicProcedure.input(z.object({ handle: handleInput })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const [row] = await db.select({ id: apartmentCommunities.id, websiteUrl: apartmentCommunities.websiteUrl }).from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      if (!row.websiteUrl) throw new TRPCError({ code: "BAD_REQUEST", message: "Add the community's website and save first." });
      const started = startRefresh(row.id);
      if (!started.started && started.reason === "busy") throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Two other communities are being read right now. Try again in a minute." });
      return { started: true as const };
    }),

    refreshStatus: publicProcedure.input(z.object({ handle: handleInput })).query(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const [row] = await db.select({ id: apartmentCommunities.id, lastSyncAt: apartmentCommunities.lastSyncAt }).from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      return { ...refreshState(row.id), lastReadAt: row.lastSyncAt?.toISOString() ?? null };
    }),

    /**
     * The photos on one community, for the edit sheet: the ones read from the community's own page and the ones
     * added by hand, shown and hidden. Team only. The address of each is our own copy, never the community's site.
     */
    communityPhotos: publicProcedure.input(z.object({ handle: handleInput })).query(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const [row] = await db.select({ id: apartmentCommunities.id }).from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      const { storageGet } = await import("./storage");
      const rows = await db.select({ id: apartmentPhotos.id, storageKey: apartmentPhotos.storageKey, sourceUrl: apartmentPhotos.sourceUrl, caption: apartmentPhotos.caption, kind: apartmentPhotos.kind, active: apartmentPhotos.active })
        .from(apartmentPhotos).where(eq(apartmentPhotos.communityId, row.id)).orderBy(asc(apartmentPhotos.sortOrder), asc(apartmentPhotos.id)).limit(200);
      const photos = await Promise.all(rows.filter((photo) => photo.storageKey).map(async (photo) => ({ id: photo.id, url: (await storageGet(photo.storageKey as string)).url, caption: photo.caption ?? null, kind: photo.kind, shown: photo.active, byHand: !photo.sourceUrl })));
      return { photos, shown: photos.filter((photo) => photo.shown).length, limit: HAND_PHOTO_LIMIT };
    }),

    /**
     * Adds one photo by hand: for a community whose own page a program may not read (it checks its visitors are
     * people, or asks programs to stay out; that is never worked around). The picture is checked on the server
     * by its own bytes, kept whole, and saved as our own copy. Pay, contacts and everything else are untouched.
     */
    addPhoto: publicProcedure.input(z.object({ handle: handleInput, data: z.string().min(40).max(17_000_000), caption: z.string().max(300).nullish(), kind: z.enum(HAND_PHOTO_KINDS).default("other") })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const [row] = await db.select({ id: apartmentCommunities.id }).from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      const { storagePut } = await import("./storage");
      const { preparePhoto } = await import("./apartmentsSiteImport");
      const result = await addPhotoByHand({
        existing: async (communityId) => {
          const have = await db.select({ storageKey: apartmentPhotos.storageKey, active: apartmentPhotos.active, sortOrder: apartmentPhotos.sortOrder }).from(apartmentPhotos).where(eq(apartmentPhotos.communityId, communityId));
          return { keys: have.map((photo) => photo.storageKey).filter((key): key is string => Boolean(key)), shown: have.filter((photo) => photo.active).length, lastOrder: have.reduce((highest, photo) => Math.max(highest, photo.sortOrder), -1) };
        },
        prepare: preparePhoto,
        store: (key, data) => storagePut(key, data, "image/webp", { unique: false }),
        insert: async (photo) => (await db.insert(apartmentPhotos).values({ ...photo, sourceUrl: null }).$returningId())[0].id,
      }, { communityId: row.id, data: input.data, caption: input.caption, kind: input.kind });
      if (!result.ok) throw new TRPCError({ code: result.problem === "not_saved" ? "INTERNAL_SERVER_ERROR" : "BAD_REQUEST", message: result.message });
      return { ok: true as const, id: result.id };
    }),

    /** Hides a photo from renters, or shows it again. Nothing is deleted, and a hidden photo is not read in again from the community's page. */
    showPhoto: publicProcedure.input(z.object({ handle: handleInput, photoId: z.number().int().positive(), shown: z.boolean() })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const [row] = await db.select({ id: apartmentCommunities.id }).from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      const [photo] = await db.select({ id: apartmentPhotos.id }).from(apartmentPhotos).where(and(eq(apartmentPhotos.id, input.photoId), eq(apartmentPhotos.communityId, row.id))).limit(1);
      if (!photo) throw new TRPCError({ code: "NOT_FOUND" });
      if (input.shown) {
        const shownNow = await db.select({ id: apartmentPhotos.id }).from(apartmentPhotos).where(and(eq(apartmentPhotos.communityId, row.id), eq(apartmentPhotos.active, true)));
        if (shownNow.length >= HAND_PHOTO_LIMIT) throw new TRPCError({ code: "BAD_REQUEST", message: HAND_PHOTO_MESSAGES.full });
      }
      await db.update(apartmentPhotos).set({ active: input.shown }).where(eq(apartmentPhotos.id, photo.id));
      return { ok: true as const, shown: input.shown };
    }),

    /** The client type-ahead in the leasing tools. A locator finds their own Follow Up Boss contacts; a team lead finds anyone's. */
    searchClients: publicProcedure.input(z.object({ query: z.string().trim().max(80) })).query(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      if (!teamLead && !agent.fubUserId) return { people: [], scope: "none" as const, note: "Your team row is not linked to Follow Up Boss yet, so there are no clients to search. Type the client's details in." };
      const result = await searchFubPeople({ query: input.query, assignedUserId: agent.fubUserId, everyone: teamLead });
      if (!result.ok) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Client search is unavailable. Type the client's details in." });
      return { people: result.people, scope: teamLead ? "everyone" as const : "mine" as const, note: null };
    }),

    /** A list of apartments for one client: its own link, named, with a heart on each. */
    createList: publicProcedure.input(z.object({
      clientName: z.string().trim().min(2).max(190),
      clientPhone: z.string().trim().max(60).optional(),
      clientEmail: z.string().trim().email().max(320).optional(),
      fubPersonId: z.string().regex(/^\d{1,20}$/).optional(),
      note: z.string().trim().max(500).optional(),
      picks: z.array(handleInput).min(1).max(30),
    })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent } = await requireLocator(ctx.req);
      const db = await requireDb();
      const phone = input.clientPhone ? normalizeUsPhone(input.clientPhone) : null;
      if (phone && !phone.ok) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid US mobile number, or leave the phone blank." });
      const picks = Array.from(new Set(input.picks));
      const found = await db.select({ handle: apartmentCommunities.handle, status: apartmentCommunities.status }).from(apartmentCommunities).where(inArray(apartmentCommunities.handle, picks));
      const live = picks.filter((handle) => found.some((row) => row.handle === handle && row.status === "live"));
      if (!live.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Pick at least one community that is live. Drafts can't be sent to a client." });
      const token = newToken();
      await db.insert(apartmentClientLists).values({ token, locatorTeamId: agent.teamId, clientName: input.clientName, clientPhoneE164: phone?.ok ? phone.e164 : null, clientEmail: input.clientEmail?.toLowerCase() ?? null, fubPersonId: input.fubPersonId ?? null, note: input.note ?? null, picks: JSON.stringify(live) });
      const path = listPath(token);
      return { path, count: live.length, dropped: picks.length - live.length, clientName: input.clientName, clientPhoneDigits: phone?.ok ? phone.e164.replace(/^\+1/, "") : null, message: listTextMessage({ clientName: input.clientName, locatorFirstName: agent.firstName ?? agent.name, url: `{link}`, count: live.length }) };
    }),

    /**
     * The numbers on the office dashboard: this locator's clients, new leads and lists, and what needs them first.
     * A locator's own only; a team lead may ask for everyone's with `everyone`. Counted by officeSummary, nothing else.
     */
    office: publicProcedure.input(z.object({ everyone: z.boolean().default(false) }).optional()).query(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const db = await requireDb();
      const everyone = teamLead && Boolean(input?.everyone);
      const listBase = db.select({
        id: apartmentClientLists.id, clientName: apartmentClientLists.clientName, clientPhoneE164: apartmentClientLists.clientPhoneE164, picks: apartmentClientLists.picks, loved: apartmentClientLists.loved,
        openCount: apartmentClientLists.openCount, lastLovedAt: apartmentClientLists.lastLovedAt, revokedAt: apartmentClientLists.revokedAt, createdAt: apartmentClientLists.createdAt,
      }).from(apartmentClientLists);
      const leadBase = db.select({ id: apartmentInquiries.id, name: apartmentInquiries.name, phoneE164: apartmentInquiries.phoneE164, createdAt: apartmentInquiries.createdAt, moveInDate: apartmentInquiries.moveInDate }).from(apartmentInquiries);
      // Move-date reminders read the leases; nothing about pay is selected.
      const leaseBase = db.select({
        id: apartmentLeases.id, clientName: apartmentLeases.clientName, clientPhone: apartmentLeases.clientPhone, communityName: apartmentLeases.communityName, moveInDate: apartmentLeases.moveInDate,
        confirmationSentAt: apartmentLeases.confirmationSentAt, invoiceSentAt: apartmentLeases.invoiceSentAt, paidAt: apartmentLeases.paidAt, cancelledAt: apartmentLeases.cancelledAt,
      }).from(apartmentLeases);
      const [lists, leads, leases] = await Promise.all([
        listBase.where(and(teamRows.lists, everyone ? undefined : eq(apartmentClientLists.locatorTeamId, agent.teamId))).orderBy(desc(apartmentClientLists.createdAt)).limit(2000),
        leadBase.where(and(teamRows.leads, everyone ? undefined : eq(apartmentInquiries.locatorTeamId, agent.teamId))).orderBy(desc(apartmentInquiries.createdAt)).limit(2000),
        leaseBase.where(and(teamRows.leases, everyone ? undefined : eq(apartmentLeases.locatorTeamId, agent.teamId))).orderBy(desc(apartmentLeases.id)).limit(500),
      ]);
      return {
        scope: everyone ? "everyone" as const : "mine" as const,
        ...officeSummary({ lists: lists.map((row) => ({ ...row, picks: parseHandles(row.picks).length, loved: parseHandles(row.loved).length })), leads, leases }),
        /** For the owner only: the daily read of his commission sheet was held or keeps failing. No figure, no name. */
        sheetNotice: await sheetNoticeFor(agent.email),
        /** For Peter and team leads only: the robot is live and the Mac that sends its texts has gone quiet. No name, no number. */
        robotNotice: await robotNoticeFor({ email: agent.email, teamLead }),
      };
    }),

    /** The lists this locator sent, with what the client opened and loved; a team lead sees everyone's. */
    lists: publicProcedure.query(async ({ ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const db = await requireDb();
      const rows = await db.select().from(apartmentClientLists).where(and(teamRows.lists, teamLead ? undefined : eq(apartmentClientLists.locatorTeamId, agent.teamId))).orderBy(desc(apartmentClientLists.createdAt)).limit(200);
      const handles = Array.from(new Set(rows.flatMap((row) => parseHandles(row.picks))));
      const names = handles.length ? await db.select({ handle: apartmentCommunities.handle, name: apartmentCommunities.name }).from(apartmentCommunities).where(inArray(apartmentCommunities.handle, handles)) : [];
      const nameOf = (handle: string) => names.find((entry) => entry.handle === handle)?.name ?? "Removed community";
      const owners = teamLead ? new Map(await Promise.all(Array.from(new Set(rows.map((row) => row.locatorTeamId))).map(async (teamId) => [teamId, (await agentForTeamId(teamId))?.name ?? null] as const))) : null;
      return rows.map((row) => ({
        id: row.id, path: listPath(row.token), clientName: row.clientName, clientPhoneDigits: row.clientPhoneE164?.replace(/^\+1/, "") ?? null, note: row.note,
        picks: parseHandles(row.picks).map((handle) => ({ handle, name: nameOf(handle) })), loved: parseHandles(row.loved).map((handle) => ({ handle, name: nameOf(handle) })),
        opened: row.openCount, openedAt: row.openedAt?.toISOString() ?? null, lastLovedAt: row.lastLovedAt?.toISOString() ?? null, revoked: Boolean(row.revokedAt), createdAt: row.createdAt.toISOString(),
        locatorName: owners ? owners.get(row.locatorTeamId) ?? null : null, mine: row.locatorTeamId === agent.teamId,
      }));
    }),

    /** Lead forms: a locator's own questions and link. A locator sees their own forms; a team lead sees everyone's and can pause any. */
    forms: publicProcedure.query(async ({ ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const db = await requireDb();
      const rows = await db.select().from(apartmentLeadForms).where(and(teamRows.forms, teamLead ? undefined : eq(apartmentLeadForms.ownerTeamId, agent.teamId))).orderBy(desc(apartmentLeadForms.createdAt)).limit(100);
      const owners = teamLead ? new Map(await Promise.all(Array.from(new Set(rows.map((row) => row.ownerTeamId))).map(async (teamId) => [teamId, (await agentForTeamId(teamId))?.name ?? null] as const))) : null;
      return {
        starter: STARTER_FIELDS,
        forms: rows.map((row) => ({
          id: row.id, path: formPath(row.token), title: row.title, intro: row.intro, fields: parseFields(row.fields), active: row.active, opened: row.openCount, submitted: row.submitCount,
          createdAt: row.createdAt.toISOString(), ownerName: owners ? owners.get(row.ownerTeamId) ?? null : null, mine: row.ownerTeamId === agent.teamId,
        })),
      };
    }),

    saveForm: publicProcedure.input(z.object({
      id: z.number().int().positive().nullish(),
      title: z.string().trim().min(2).max(190),
      intro: z.string().trim().max(500).nullish(),
      fields: z.array(z.unknown()).max(40),
    })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent } = await requireLocator(ctx.req);
      const cleaned = cleanFields(input.fields);
      if (!cleaned.ok) throw new TRPCError({ code: "BAD_REQUEST", message: cleaned.error });
      const db = await requireDb();
      const values = { title: input.title, intro: input.intro || null, fields: JSON.stringify(cleaned.fields) };
      if (input.id) {
        const [existing] = await db.select({ id: apartmentLeadForms.id, ownerTeamId: apartmentLeadForms.ownerTeamId, token: apartmentLeadForms.token }).from(apartmentLeadForms).where(and(teamRows.forms, eq(apartmentLeadForms.id, input.id))).limit(1);
        if (!existing || existing.ownerTeamId !== agent.teamId) throw new TRPCError({ code: "NOT_FOUND", message: "That form was not found." });
        await db.update(apartmentLeadForms).set(values).where(eq(apartmentLeadForms.id, input.id));
        return { id: input.id, path: formPath(existing.token) };
      }
      const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(apartmentLeadForms).where(and(teamRows.forms, eq(apartmentLeadForms.ownerTeamId, agent.teamId)));
      if (Number(count) >= 25) throw new TRPCError({ code: "BAD_REQUEST", message: "You have 25 forms. Reuse or pause one first." });
      const token = newToken();
      const [inserted] = await db.insert(apartmentLeadForms).values({ ...values, token, ownerTeamId: agent.teamId }).$returningId();
      return { id: inserted.id, path: formPath(token) };
    }),

    setFormActive: publicProcedure.input(z.object({ id: z.number().int().positive(), active: z.boolean() })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const db = await requireDb();
      const [existing] = await db.select({ id: apartmentLeadForms.id, ownerTeamId: apartmentLeadForms.ownerTeamId }).from(apartmentLeadForms).where(and(teamRows.forms, eq(apartmentLeadForms.id, input.id))).limit(1);
      if (!existing || (existing.ownerTeamId !== agent.teamId && !teamLead)) throw new TRPCError({ code: "NOT_FOUND", message: "That form was not found." });
      await db.update(apartmentLeadForms).set({ active: input.active }).where(eq(apartmentLeadForms.id, input.id));
      return { ok: true as const, active: input.active };
    }),

    /**
     * Leasing tools (guest card, lease confirmation, the two invoices). A
     * document is saved with every field as filled in, so it opens again as
     * it was. A locator sees their own; a team lead sees everyone's.
     */
    nextInvoiceNumber: publicProcedure.query(async ({ ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent } = await requireLocator(ctx.req);
      const db = await requireDb();
      const used = await db.select({ number: apartmentLeasingDocs.invoiceNumber }).from(apartmentLeasingDocs).where(and(teamRows.docs, eq(apartmentLeasingDocs.locatorTeamId, agent.teamId), eq(apartmentLeasingDocs.kind, "apartment_invoice")));
      return { number: nextInvoiceNumber(agent.name, used.map((row) => row.number)) };
    }),

    saveDoc: publicProcedure.input(z.object({
      id: z.number().int().positive().nullish(),
      kind: z.enum(LEASING_KINDS),
      communityHandle: z.string().regex(/^[a-f0-9]{16}$/).nullish(),
      payload: z.record(z.string(), z.unknown()),
      sentTo: z.string().trim().max(320).nullish(),
      markSent: z.boolean().default(false),
    })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent } = await requireLocator(ctx.req);
      const raw = JSON.stringify(input.payload);
      if (raw.length > LEASING_PAYLOAD_MAX) throw new TRPCError({ code: "BAD_REQUEST", message: "That document is too long to save. Shorten the notes." });
      const payload = parseLeasingPayload(raw);
      if (!payload) throw new TRPCError({ code: "BAD_REQUEST", message: "That document could not be read." });
      const db = await requireDb();
      const [community] = input.communityHandle ? await db.select({ id: apartmentCommunities.id }).from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.communityHandle)).limit(1) : [];
      const isListing = input.kind === "listing_invoice";
      const invoiceNumber = (input.kind === "apartment_invoice" ? payload.invoice?.number : isListing ? payload.listing?.number : null)?.trim().slice(0, 40) || null;
      const values = {
        kind: input.kind,
        communityId: community?.id ?? null,
        clientName: (isListing ? payload.listing?.ownerName : payload.client.name)?.trim().slice(0, 190) || null,
        clientEmail: (isListing ? payload.listing?.ownerEmail : payload.client.email)?.trim().toLowerCase().slice(0, 320) || null,
        clientPhone: isListing ? null : payload.client.phone?.trim().slice(0, 40) || null,
        fubPersonId: isListing ? null : payload.client.id?.slice(0, 80) || null,
        invoiceNumber,
        payload: raw,
        ...(input.markSent ? { sentTo: input.sentTo || null, sentAt: new Date() } : {}),
      };
      /**
       * Lease flow (Dec 24, 2026): an emailed lease confirmation means the client moved in, an emailed invoice means we are waiting
       * on pay. The lease and its Follow Up Boss deal move on from here. A problem there never stops the document from saving.
       */
      const docLease = async () => {
        if (input.kind !== "lease_confirmation" && input.kind !== "apartment_invoice") return null;
        const lease = payload.confirmation;
        if (!lease) return null;
        try {
          const row = await leaseFromDoc(leaseDeps(db), {
            kind: input.kind, locatorTeamId: agent.teamId, sent: input.markSent, client: payload.client, communityId: community?.id ?? null, communityName: lease.community ?? "",
            unit: lease.unit ?? "", moveInDate: lease.moveIn ?? "", rentCents: toCents(lease.rent), commissionCents: toCents(lease.amount), invoiceNumber: input.kind === "apartment_invoice" ? invoiceNumber : null,
          });
          return row ? { id: row.id, stageLabel: LEASE_STAGE_LABELS[leaseStage(row)], inFollowUpBoss: row.fubStatus === "synced" } : null;
        } catch { return null; }
      };
      if (input.id) {
        const [existing] = await db.select({ id: apartmentLeasingDocs.id, locatorTeamId: apartmentLeasingDocs.locatorTeamId, kind: apartmentLeasingDocs.kind }).from(apartmentLeasingDocs).where(and(teamRows.docs, eq(apartmentLeasingDocs.id, input.id))).limit(1);
        if (!existing || existing.locatorTeamId !== agent.teamId || existing.kind !== input.kind) throw new TRPCError({ code: "NOT_FOUND", message: "That document was not found." });
        await db.update(apartmentLeasingDocs).set(values).where(eq(apartmentLeasingDocs.id, input.id));
        return { id: input.id, lease: await docLease() };
      }
      if (input.kind === "apartment_invoice" && invoiceNumber) {
        const [taken] = await db.select({ id: apartmentLeasingDocs.id }).from(apartmentLeasingDocs).where(and(teamRows.docs, eq(apartmentLeasingDocs.kind, "apartment_invoice"), eq(apartmentLeasingDocs.invoiceNumber, invoiceNumber))).limit(1);
        if (taken) throw new TRPCError({ code: "CONFLICT", message: `Invoice ${invoiceNumber} is already used. Pick the next number.` });
      }
      const [inserted] = await db.insert(apartmentLeasingDocs).values({ ...values, locatorTeamId: agent.teamId }).$returningId();
      return { id: inserted.id, lease: await docLease() };
    }),

    docs: publicProcedure.query(async ({ ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const db = await requireDb();
      const rows = await db.select().from(apartmentLeasingDocs).where(and(teamRows.docs, teamLead ? undefined : eq(apartmentLeasingDocs.locatorTeamId, agent.teamId))).orderBy(desc(apartmentLeasingDocs.createdAt)).limit(200);
      const owners = teamLead ? new Map(await Promise.all(Array.from(new Set(rows.map((row) => row.locatorTeamId))).map(async (teamId) => [teamId, (await agentForTeamId(teamId))?.name ?? null] as const))) : null;
      const communityIds = Array.from(new Set(rows.map((row) => row.communityId).filter((id): id is number => id !== null)));
      const handles = communityIds.length ? await db.select({ id: apartmentCommunities.id, handle: apartmentCommunities.handle }).from(apartmentCommunities).where(inArray(apartmentCommunities.id, communityIds)) : [];
      return rows.flatMap((row) => {
        const payload = parseLeasingPayload(row.payload);
        if (!payload) return [];
        return [{
          id: row.id, kind: row.kind, summary: leasingSummary(row.kind, payload), payload: payload as LeasingPayload,
          communityHandle: handles.find((entry) => entry.id === row.communityId)?.handle ?? null,
          sentTo: row.sentTo, sentAt: row.sentAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(),
          locatorName: owners ? owners.get(row.locatorTeamId) ?? null : null, mine: row.locatorTeamId === agent.teamId,
        }];
      });
    }),

    /**
     * Leases (Dec 24, 2026). One row per signed lease; its deal in Follow Up Boss's "Lease Applications" pipeline follows it on its own.
     * A locator sees their own; a team lead and the broker see everyone's. Opening the list also retries a few deals that did not go through.
     */
    leases: publicProcedure.query(async ({ ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const db = await requireDb();
      const everyone = teamLead || isBrokerEmail(agent.email);
      const load = () => db.select().from(apartmentLeases).where(and(teamRows.leases, everyone ? undefined : eq(apartmentLeases.locatorTeamId, agent.teamId))).orderBy(desc(apartmentLeases.id)).limit(500);
      let rows = await load();
      const retry = leasesToRetry(rows);
      if (retry.length) { const deps = leaseDeps(db); for (const id of retry) await syncLease(deps, id); rows = await load(); }
      const owners = everyone ? new Map(await Promise.all(Array.from(new Set(rows.map((row) => row.locatorTeamId))).map(async (teamId) => [teamId, (await agentForTeamId(teamId))?.name ?? null] as const))) : null;
      const communityIds = Array.from(new Set(rows.map((row) => row.communityId).filter((id): id is number => id !== null)));
      const handles = communityIds.length ? await db.select({ id: apartmentCommunities.id, handle: apartmentCommunities.handle }).from(apartmentCommunities).where(inArray(apartmentCommunities.id, communityIds)) : [];
      return rows.map((row) => presentLease(row, { mine: row.locatorTeamId === agent.teamId, locatorName: owners ? owners.get(row.locatorTeamId) ?? null : null, communityHandle: handles.find((entry) => entry.id === row.communityId)?.handle ?? null }));
    }),

    /** "Client signed a lease": the lease is saved and its deal is made in "Application Approved - Not moved in yet". */
    leaseSigned: publicProcedure.input(z.object({
      clientName: z.string().trim().min(2).max(190),
      clientPhone: z.string().trim().max(40).nullish(),
      clientEmail: z.string().trim().email().max(320).nullish(),
      fubPersonId: z.string().regex(/^\d{1,20}$/).nullish(),
      communityHandle: handleInput.nullish(),
      communityName: z.string().trim().min(2).max(190),
      unit: z.string().trim().max(40).nullish(),
      moveInDate: dayInput,
      rent: moneyInput,
      commission: moneyInput,
    })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent } = await requireLocator(ctx.req);
      const db = await requireDb();
      if (!input.fubPersonId && !input.clientPhone && !input.clientEmail) throw new TRPCError({ code: "BAD_REQUEST", message: "Pick the client from the list, or add their phone or email." });
      const [community] = input.communityHandle ? await db.select({ id: apartmentCommunities.id }).from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.communityHandle)).limit(1) : [];
      const lease = await openLease(leaseDeps(db), {
        locatorTeamId: agent.teamId, communityId: community?.id ?? null, communityName: input.communityName, clientName: input.clientName, clientEmail: input.clientEmail?.toLowerCase() ?? null,
        clientPhone: input.clientPhone || null, fubPersonId: input.fubPersonId ?? null, unit: input.unit || null, moveInDate: isIsoDay(input.moveInDate) ? input.moveInDate : null,
        rentCents: toCents(input.rent), commissionCents: toCents(input.commission),
      });
      return presentLease(lease, { mine: true, locatorName: null });
    }),

    /** The details on a lease. Rent, commission and move-in date all filled on a moved-in lease makes it "Ready To Invoice". */
    updateLease: publicProcedure.input(z.object({ id: z.number().int().positive(), unit: z.string().trim().max(40).nullish(), moveInDate: dayInput, rent: moneyInput, commission: moneyInput })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const db = await requireDb();
      const { row, agent } = await leaseForChange(db, ctx.req, input.id);
      mustNotBeCancelled(row);
      const lease = await changeLease(leaseDeps(db), row.id, { unit: input.unit || null, moveInDate: isIsoDay(input.moveInDate) ? input.moveInDate : null, rentCents: toCents(input.rent), commissionCents: toCents(input.commission) });
      return presentLease(lease ?? row, { mine: row.locatorTeamId === agent.teamId, locatorName: null });
    }),

    /**
     * One step of a lease, by hand: the lease confirmation went out (moved in), the invoice went out, or the payment came in.
     * `done: false` takes a step back when it was tapped by mistake. Emailing the document from Tools does the first two on its own.
     */
    leaseStep: publicProcedure.input(z.object({ id: z.number().int().positive(), step: z.enum(["confirmation_sent", "invoice_sent", "paid"]), done: z.boolean().default(true), paid: moneyInput })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const db = await requireDb();
      const { row, agent } = await leaseForChange(db, ctx.req, input.id);
      mustNotBeCancelled(row);
      const now = new Date();
      const change = input.step === "confirmation_sent" ? { confirmationSentAt: input.done ? row.confirmationSentAt ?? now : null }
        : input.step === "invoice_sent" ? { invoiceSentAt: input.done ? row.invoiceSentAt ?? now : null }
        : input.done ? { paidAt: row.paidAt ?? now, paidCents: toCents(input.paid) ?? row.paidCents ?? row.commissionCents }
        // Taking a payment back also takes back "Entered in QB": it cannot be in the books unpaid.
        : { paidAt: null, paidCents: null, enteredInQbAt: null, enteredInQbByName: null };
      const lease = await changeLease(leaseDeps(db), row.id, change);
      return presentLease(lease ?? row, { mine: row.locatorTeamId === agent.teamId, locatorName: null });
    }),

    /** "Entered in QB": Steven's button only, and only on a lease that is paid. */
    leaseEnteredInQb: publicProcedure.input(z.object({ id: z.number().int().positive(), done: z.boolean().default(true) })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const db = await requireDb();
      const { row, agent, broker } = await leaseForChange(db, ctx.req, input.id);
      if (!broker) throw new TRPCError({ code: "FORBIDDEN", message: "Only the broker marks a lease as entered in QuickBooks." });
      mustNotBeCancelled(row);
      if (!row.paidAt) throw new TRPCError({ code: "BAD_REQUEST", message: "Record the payment first." });
      const lease = await changeLease(leaseDeps(db), row.id, input.done ? { enteredInQbAt: row.enteredInQbAt ?? new Date(), enteredInQbByName: agent.name } : { enteredInQbAt: null, enteredInQbByName: null });
      return presentLease(lease ?? row, { mine: row.locatorTeamId === agent.teamId, locatorName: null });
    }),

    /**
     * The Books tab: every agent's leases and invoices in one table, for the broker and team leads only.
     * An agent who is neither is refused here, so they only ever see their own on the Leases tab.
     */
    books: publicProcedure.query(async ({ ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const broker = isBrokerEmail(agent.email);
      if (!teamLead && !broker) throw new TRPCError({ code: "FORBIDDEN", message: "The books are for the broker and team leads. Your own leases are on the Leases tab." });
      const db = await requireDb();
      const rows = await db.select().from(apartmentLeases).where(teamRows.leases).orderBy(desc(apartmentLeases.id)).limit(2000);
      const owners = new Map(await Promise.all(Array.from(new Set(rows.map((row) => row.locatorTeamId))).map(async (teamId) => [teamId, (await agentForTeamId(teamId))?.name ?? null] as const)));
      return { canEnterQb: broker, leases: rows.map((row) => ({ ...presentLease(row, { mine: row.locatorTeamId === agent.teamId, locatorName: owners.get(row.locatorTeamId) ?? null }), locatorId: row.locatorTeamId, enteredInQbByName: row.enteredInQbByName })) };
    }),

    /** Which Follow Up Boss pipeline the lease sync is using, looked up by name through the site's own connection. It only looks; nothing is created. */
    leasePipeline: publicProcedure.query(async ({ ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      if (!teamLead && !isBrokerEmail(agent.email)) throw new TRPCError({ code: "FORBIDDEN" });
      try {
        return { reached: true as const, ...pipelineReport(await liveLeaseFubApi.pipelines()) };
      } catch (error) {
        const reason = error instanceof Error && /not connected|answered \d{3}/.test(error.message) ? error.message : "Follow Up Boss did not answer.";
        return { reached: false as const, ...pipelineReport([]), ok: false, line: `Could not check Follow Up Boss just now (${reason.replace(/\.$/, "")}). Leases are still saved here and go in when it is back.` };
      }
    }),

    /**
     * "This lease fell through" (Dec 28, 2026). The agent's own lease; a team lead or the broker, anyone's. The lease is kept
     * under its own heading, out of the money and the reminders, and the deal this site made for it is taken out of Follow Up
     * Boss (deleted, or moved to the pipeline's own lost stage found by name). `back: true` puts it back where it was.
     */
    leaseFellThrough: publicProcedure.input(z.object({ id: z.number().int().positive(), back: z.boolean().default(false) })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const db = await requireDb();
      const { row, agent } = await leaseForChange(db, ctx.req, input.id);
      const deps = leaseDeps(db);
      if (input.back) return presentLease(await restoreLease(deps, row.id) ?? row, { mine: row.locatorTeamId === agent.teamId, locatorName: null });
      const result = await cancelLease(deps, row.id, agent.name);
      if (result.refused) throw new TRPCError({ code: "BAD_REQUEST", message: result.refused });
      return presentLease(result.lease ?? row, { mine: row.locatorTeamId === agent.teamId, locatorName: null });
    }),

    /** "Try again" on a lease whose Follow Up Boss deal did not go through. */
    retryLease: publicProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const db = await requireDb();
      const { row, agent } = await leaseForChange(db, ctx.req, input.id);
      const lease = await syncLease(leaseDeps(db), row.id);
      return presentLease(lease ?? row, { mine: row.locatorTeamId === agent.teamId, locatorName: null });
    }),

    revokeList: publicProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const db = await requireDb();
      const [row] = await db.select({ id: apartmentClientLists.id, locatorTeamId: apartmentClientLists.locatorTeamId }).from(apartmentClientLists).where(and(teamRows.lists, eq(apartmentClientLists.id, input.id))).limit(1);
      if (!row || (!teamLead && row.locatorTeamId !== agent.teamId)) throw new TRPCError({ code: "NOT_FOUND", message: "That list is not one of yours." });
      await db.update(apartmentClientLists).set({ revokedAt: new Date() }).where(eq(apartmentClientLists.id, row.id));
      return { ok: true as const };
    }),

    /** Inquiries that came through this locator's link, forms and lists; a team lead sees all of them. */
    inquiries: publicProcedure.query(async ({ ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const db = await requireDb();
      const rows = await db.select().from(apartmentInquiries).where(and(teamRows.leads, teamLead ? undefined : eq(apartmentInquiries.locatorTeamId, agent.teamId))).orderBy(desc(apartmentInquiries.createdAt)).limit(200);
      const communityIds = Array.from(new Set(rows.map((row) => row.communityId).filter((id): id is number => id !== null)));
      const names = communityIds.length ? await db.select({ id: apartmentCommunities.id, name: apartmentCommunities.name, handle: apartmentCommunities.handle }).from(apartmentCommunities).where(inArray(apartmentCommunities.id, communityIds)) : [];
      const formIds = Array.from(new Set(rows.map((row) => row.leadFormId).filter((id): id is number => id !== null)));
      const forms = formIds.length ? await db.select({ id: apartmentLeadForms.id, title: apartmentLeadForms.title, fields: apartmentLeadForms.fields }).from(apartmentLeadForms).where(and(teamRows.forms, inArray(apartmentLeadForms.id, formIds))) : [];
      const formOf = (id: number | null) => forms.find((entry) => entry.id === id) ?? null;
      return rows.map((row) => ({
        form: formOf(row.leadFormId) ? { title: formOf(row.leadFormId)!.title, answers: labeledAnswers(parseFields(formOf(row.leadFormId)!.fields), parseAnswers(row.answers)) } : null,
        id: row.id, name: row.name, phoneE164: row.phoneE164, email: row.email, moveInDate: row.moveInDate, budget: row.budget, beds: row.beds, areas: row.areas, message: row.message,
        community: names.find((entry) => entry.id === row.communityId) ? { name: names.find((entry) => entry.id === row.communityId)!.name, handle: names.find((entry) => entry.id === row.communityId)!.handle } : null,
        inFollowUpBoss: row.fubStatus === "synced", at: row.createdAt.toISOString(),
      }));
    }),
  }),

  admin: router({
    /** Reads the websites of communities that pay locators, least recently read first. Small batches: it is one site at a time. */
    refreshWebsites: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(25).default(5) })).mutation(async ({ input }) => refreshPayingCommunities(input.limit)),

    settings: adminProcedure.query(async () => {
      const db = await requireDb();
      const leads = await db.select().from(apartmentTeamLeads).orderBy(asc(apartmentTeamLeads.name));
      return { reveal: await revealMode(), teamLeads: leads.map((lead) => ({ id: lead.id, name: lead.name, email: lead.email, phoneE164: lead.phoneE164, fubUserId: lead.fubUserId, active: lead.active })) };
    }),
    /** The texting robot: off, or practice (it writes what it would say and nothing leaves the site). There is no live setting here. */
    robot: adminProcedure.query(async () => ({ mode: await currentRobotMode(), modes: ROBOT_MODES, liveBuilt: ROBOT_LIVE_BUILT, send: await currentSendMode(), sendModes: SEND_MODES })),
    /**
     * Guest cards that go out by themselves (queue item 16): off, each waits for Peter's tap, or on their own. The site
     * sends no email; a card leaves only from a script in his own Gmail that asks for approved cards (queue item 22).
     */
    robotCards: adminProcedure.query(async () => ({ mode: await currentCardMode(), modes: CARD_MODES, ready: ROBOT_CARDS_READY, ...(await leasingEmailCounts(await requireDb())) })),
    setRobotCards: adminProcedure.input(z.object({ mode: z.enum(CARD_MODES) })).mutation(async ({ input }) => {
      if (input.mode !== "off" && !ROBOT_CARDS_READY) throw new TRPCError({ code: "BAD_REQUEST", message: "Guest cards cannot go out by themselves yet. This waits for Peter's go." });
      await setSiteSetting(ROBOT_CARDS_SETTING, input.mode);
      return { mode: await currentCardMode() };
    }),
    /**
     * The Gmail sender for guest cards (queue item 22). The script in Peter's Google account makes its own key and
     * prints a one-way print of it; that line is pasted here. The key itself is never on the site and is refused.
     */
    robotGmail: adminProcedure.query(async () => gmailSenderStatus()),
    pairRobotGmail: adminProcedure.input(z.object({ line: z.string().max(200) })).mutation(async ({ input }) => {
      const result = await pairGmailSender(input.line);
      if (!result.ok) throw new TRPCError({ code: "BAD_REQUEST", message: result.problem });
      return gmailSenderStatus();
    }),
    unpairRobotGmail: adminProcedure.mutation(async () => { await unpairGmailSender(); return gmailSenderStatus(); }),
    /** How texts go once the robot is live: nothing goes, each waits for Peter's tap, or on their own. Changes nothing while the robot is off or practising. */
    setRobotSend: adminProcedure.input(z.object({ send: z.enum(SEND_MODES) })).mutation(async ({ input }) => { await setSiteSetting(ROBOT_SEND_SETTING, input.send); return { send: await currentSendMode() }; }),
    /** Live: refused until it is all built, then only with the word typed in. Turning it on clears the practice lines written to real renters first. Sends nothing. */
    setRobotLive: adminProcedure.input(z.object({ word: z.string().max(20) })).mutation(async ({ input }) => {
      const result = await switchRobot({ built: ROBOT_LIVE_BUILT, set: (mode) => setSiteSetting(ROBOT_SETTING, mode), wipePractice: async (now) => (await wipeRealPractice(now)).conversations }, { mode: "live", word: input.word }, new Date());
      if (!result.ok) throw new TRPCError({ code: "BAD_REQUEST", message: result.problem });
      return { mode: await currentRobotMode(), wiped: result.wiped };
    }),
    setRobot: adminProcedure.input(z.object({ mode: z.enum(ROBOT_MODES) })).mutation(async ({ input }) => {
      await setSiteSetting(ROBOT_SETTING, input.mode);
      return { mode: await currentRobotMode() };
    }),
    /** Peter's usual open hours for tours he takes himself. The robot offers up to three of them for an escort-only complex; none typed = none offered. */
    robotHours: adminProcedure.query(async () => { const [row] = await getSiteSettings([ROBOT_OPEN_HOURS_SETTING]); const week = readOpenWeek(row?.value); return { week, limits: TOUR_HOURS, example: openTimesFrom(week, new Date()) }; }),
    setRobotHours: adminProcedure.input(z.object({ week: z.object(Object.fromEntries(WEEK_DAYS.map((day) => [day, z.object({ from: z.number().int(), until: z.number().int() }).nullable()])) as Record<(typeof WEEK_DAYS)[number], z.ZodNullable<z.ZodObject<{ from: z.ZodNumber; until: z.ZodNumber }>>>) })).mutation(async ({ input }) => {
      for (const day of WEEK_DAYS) { const hours = input.week[day]; if (hours && !(hours.from >= TOUR_HOURS.from && hours.until <= TOUR_HOURS.until && hours.from < hours.until)) throw new TRPCError({ code: "BAD_REQUEST", message: "Each open day needs a start before its end, between 8 AM and 8 PM." }); }
      await setSiteSetting(ROBOT_OPEN_HOURS_SETTING, JSON.stringify(input.week));
      const week = readOpenWeek(JSON.stringify(input.week));
      return { week, limits: TOUR_HOURS, example: openTimesFrom(week, new Date()) };
    }),
    /**
     * The key for the helper on Peter's Mac (practice only: the door hands out made-up renters' approved texts and
     * nothing else). The plain key is shown once, here, and only its hash is kept. A new key ends the old one.
     */
    robotMac: adminProcedure.query(async () => macKeyStatus()),
    /** What the Mac's page reader has covered (floor plans from pages a real browser has to open). Counts only. */
    reader: adminProcedure.query(async () => (await import("./apartmentsReaderLive")).readerStatus()),
    makeRobotMacKey: adminProcedure.mutation(async () => makeMacKey()),
    removeRobotMacKey: adminProcedure.mutation(async () => { await removeMacKey(); return macKeyStatus(); }),
    /** Clears what the robot wrote to real renters while practising and sets those conversations back to new. Practice renters and anyone who said stop are left alone. */
    wipeRobotPractice: adminProcedure.mutation(async () => wipeRealPractice()),
    /** The owner's switch: may outside agents on the subscription see the pay numbers the team gathered? Off until Peter turns it on. */
    subscriberPay: adminProcedure.query(async () => ({ teamPay: await subscriberTeamPay() })),
    setSubscriberPay: adminProcedure.input(z.object({ teamPay: z.boolean() })).mutation(async ({ input }) => {
      await setSiteSetting(SUBSCRIBER_TEAM_PAY_SETTING, input.teamPay ? "on" : "off");
      return { teamPay: await subscriberTeamPay() };
    }),
    /**
     * "Needs your OK": outside agents whose license a machine could not settle (the state's records were down,
     * the name is close but not the same), or whose license has gone inactive since. Their trial button stays off
     * and they never see the team's pay until Peter approves.
     */
    licenseQueue: adminProcedure.query(async () => {
      const db = await requireDb();
      const rows = await db.select().from(apartmentSubscribers).where(inArray(apartmentSubscribers.licenseState, ["review", "inactive", "unchecked"])).orderBy(desc(apartmentSubscribers.createdAt)).limit(200);
      return { source: TREC_SOURCE_NAME, waiting: rows.map(presentLicenseCase) };
    }),
    /** Peter's answer for one account. Approve opens their trial button and, with the switch on, the pay numbers; decline keeps both shut. */
    decideLicense: adminProcedure.input(z.object({ id: z.number().int().positive(), approve: z.boolean() })).mutation(async ({ input }) => {
      const db = await requireDb();
      const [row] = await db.select().from(apartmentSubscribers).where(eq(apartmentSubscribers.id, input.id)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "That account was not found." });
      await db.update(apartmentSubscribers).set(licenseDecision(input.approve, new Date())).where(eq(apartmentSubscribers.id, input.id));
      return { ok: true as const, state: input.approve ? "approved" as const : "declined" as const };
    }),
    /**
     * The monthly email hand-off to the brokerage's own Follow Up Boss. Off until Peter turns it on, which he does
     * once he has approved the wording and set up the automation there. With it off the site makes no contact and
     * sets no tag.
     */
    campaign: adminProcedure.query(async () => {
      const db = await requireDb();
      const rows = await db.select().from(apartmentSubscribers).limit(2000);
      const now = new Date();
      const counts: Record<string, number> = {};
      for (const row of rows) { const standing = campaignStanding(row, now); counts[standing] = (counts[standing] ?? 0) + 1; }
      return { on: await campaignHandoffIsOn(), connected: Boolean(process.env.FUB_API_KEY?.trim()), counts, standingTags: CAMPAIGN_STANDING_TAGS, sendTags: CAMPAIGN_SEND_TAGS, unsubscribePath: UNSUBSCRIBE_PATH };
    }),
    setCampaign: adminProcedure.input(z.object({ on: z.boolean() })).mutation(async ({ input }) => {
      await setSiteSetting(CAMPAIGN_HANDOFF_SETTING, input.on ? "on" : "off");
      return { on: await campaignHandoffIsOn() };
    }),
    /**
     * The daily read of the commission sheet (queue item 8). Off until Peter turns it on. "check" downloads the
     * Commissions tab and says what would change, writing nothing; "load" loads it now. A load the brake holds
     * changes nothing unless he sends force after reading why. Counts and row notes only: no pay figure is returned.
     */
    sheetSync: adminProcedure.query(async () => sheetSyncStatus()),
    setSheetSync: adminProcedure.input(z.object({ on: z.boolean() })).mutation(async ({ input }) => {
      await setSiteSetting(SHEET_SYNC_SETTING, input.on ? "on" : "off");
      return sheetSyncStatus();
    }),
    checkSheet: adminProcedure.mutation(async () => sheetLookNow("check")),
    loadSheet: adminProcedure.input(z.object({ force: z.boolean().default(false) })).mutation(async ({ input }) => ({ look: await sheetLookNow("load", input.force), status: await sheetSyncStatus() })),
    /**
     * Map pins (queue item 10). Paying communities with a street address and no coordinates are looked up through the
     * site's own map connection, 25 a press at most, only when the owner presses. Counts only come back.
     */
    /** Paying communities with no photo, and why (names and counts only). */
    photoGaps: adminProcedure.query(async () => photoGapStatus()),
    /** The sign check (queue item 23): how many photos have been read for words and how many are kept from renters. Counts and one sentence only. */
    photoSigns: adminProcedure.query(async () => (await import("./apartmentsPhotoSigns")).signStatus((await revealMode()) === "hidden")),
    /** Reads a few more photos now instead of waiting for the next round. Reads our own copies only; opens no website. */
    readPhotoSigns: adminProcedure.mutation(async () => {
      const signs = await import("./apartmentsPhotoSigns");
      const round = await signs.runDueSignPass({ budgetMs: signs.SIGN_PRESS_BUDGET_MS, limit: signs.SIGN_PRESS_LIMIT });
      return { round: "skipped" in round ? { read: 0, failed: 0, left: true, busy: true } : { read: round.read, failed: round.failed, left: round.left, busy: false }, status: await signs.signStatus((await revealMode()) === "hidden") };
    }),
    mapPins: adminProcedure.query(async () => mapPinStatus()),
    placeMapPins: adminProcedure.mutation(async () => placeMapPinsNow()),
    /** The two payment keys: whether each is saved and how it ends. Never a key. */
    billingKeys: adminProcedure.query(async () => billingKeyStatus(await loadBillingKeys(billingSettingsStore))),
    /** Peter pastes his own keys here. They are sealed before they are saved and are never sent back. */
    saveBillingKeys: adminProcedure.input(z.object({ secretKey: z.string().max(400).nullish(), webhookSecret: z.string().max(400).nullish() })).mutation(async ({ input }) => {
      const saved = await saveBillingKeys(billingSettingsStore, input);
      return saved.ok ? { ok: true as const, status: billingKeyStatus(await loadBillingKeys(billingSettingsStore)) } : { ok: false as const, message: saved.message };
    }),
    /** "Check Stripe": asks Stripe everything that can be known without a card. Charges nobody; never returns a key. */
    checkBilling: adminProcedure.mutation(async () => checkBilling(await loadBillingKeys(billingSettingsStore), { origin: siteOrigin() })),
    /** A key for the daily sheet task. The key is returned once and never stored; only its SHA-256 is. */
    createImportKey: adminProcedure.input(z.object({ label: z.string().trim().min(2).max(120) })).mutation(async ({ input }) => {
      const db = await requireDb();
      const { key, keyHash } = newImportKey();
      await db.insert(apartmentImportKeys).values({ label: input.label, keyHash });
      return { key, label: input.label };
    }),
    importKeys: adminProcedure.query(async () => {
      const db = await requireDb();
      const rows = await db.select().from(apartmentImportKeys).orderBy(desc(apartmentImportKeys.createdAt));
      return rows.map((row) => ({ id: row.id, label: row.label, lastUsedAt: row.lastUsedAt?.toISOString() ?? null, revokedAt: row.revokedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString() }));
    }),
    revokeImportKey: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input }) => {
      const db = await requireDb();
      await db.update(apartmentImportKeys).set({ revokedAt: new Date() }).where(eq(apartmentImportKeys.id, input.id));
      return { ok: true as const };
    }),
    setReveal: adminProcedure.input(z.object({ reveal: z.enum(["hidden", "named"]) })).mutation(async ({ input }) => {
      await setSiteSetting(APARTMENTS_REVEAL_SETTING, input.reveal);
      return { reveal: input.reveal };
    }),
    saveTeamLead: adminProcedure.input(z.object({ id: z.number().int().positive().optional(), name: z.string().trim().min(2).max(190), email: z.string().trim().email().max(320).nullish(), phone: z.string().trim().max(60).nullish(), fubUserId: z.string().trim().regex(/^\d+$/).max(80).nullish(), active: z.boolean().default(true) })).mutation(async ({ input }) => {
      const db = await requireDb();
      const phone = input.phone ? normalizeUsPhone(input.phone) : null;
      if (phone && !phone.ok) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid US mobile number, or leave it blank." });
      if (!input.email && !phone && !input.fubUserId) throw new TRPCError({ code: "BAD_REQUEST", message: "A team lead needs an email, a mobile number or a Follow Up Boss user." });
      const values = { name: input.name, email: input.email?.toLowerCase() ?? null, phoneE164: phone?.ok ? phone.e164 : null, fubUserId: input.fubUserId ?? null, active: input.active };
      if (input.id) await db.update(apartmentTeamLeads).set(values).where(eq(apartmentTeamLeads.id, input.id));
      else await db.insert(apartmentTeamLeads).values(values);
      return { ok: true as const };
    }),
  }),

  /** The texting robot's desk: Peter and team leads only. Practice conversations; nothing here can send. */
  robot: makeRobotRouter(async (req) => {
    const who = await requireLocator(req);
    if (!seesRobotDesk({ email: who.agent.email, teamLead: who.teamLead })) throw new TRPCError({ code: "FORBIDDEN", message: "The Robot tab is for Peter and team leads." });
    return who;
  }),
  /** An outside agent's own account (sign up, sign in, their brokerage). Opens nothing behind the team's door. */
  subscriber: apartmentsSubscriberRouter,
  /** An outside agent's office, while their subscription is open: their own lists, leads, forms and guest cards. Never the team's. */
  office: apartmentsOfficeRouter,
});
