import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Request, Response } from "express";
import { z } from "zod";
import {
  apartmentClientLists, apartmentCommunities, apartmentFloorplans, apartmentInquiries, apartmentLeadForms, apartmentLeases, apartmentLeasingDocs, apartmentPhotos, apartmentSubscriberPay, apartmentSubscribers,
  type ApartmentFloorplan,
} from "../drizzle/schema";
import { APARTMENT_MARKETS, type PublicPhoto } from "../shared/apartments";
import { LEASING_KINDS } from "../shared/apartmentsLeasing";
import { publicProcedure, router } from "./_core/trpc";
import { searchSubscriberClients } from "./apartmentsSubscriberCrm";
import {
  OfficeError, SUBSCRIBER_TEAM_PAY_SETTING, createOfficeList, officeCatalog, officeDashboard, officeDocs, officeForms, officeLeads, officeLeases, officeLists, officeMe, officeOpen, ownPayHistory, revokeOfficeList,
  saveOfficeDoc, officeNextInvoiceNumber, saveOfficeForm, saveOwnPay, setOfficeFormActive, signOfficeLease, stepOfficeLease, fellThroughOfficeLease, updateOfficeLease, teamPayOn, type OfficeDeps, type OfficeStore,
} from "./apartmentsSubscriberOffice";
import { licenseLookedAt, subscriberFromRequest } from "./apartmentsSubscriberRouter";
import type { SubscriberRow } from "./apartmentsSubscribers";
import { getDb, getSiteSettings } from "./db";
import { dealsPublicHeaders } from "./dealsService";
import { searchFubPeopleWithKey } from "./fub";

/**
 * The outside agent's office routes (Dec 24, 2026): apartments.office.*. Each one has the same name and the
 * same shape as the team's route under apartments.locator, so the office screens work for both, but none of
 * them shares code with the team's routes: a subscriber's request never goes through the team's door, and
 * everything it reads is scoped to that subscriber in server/apartmentsSubscriberOffice.ts.
 *
 * Not here on purpose: Books, the whole-team switch, Load pay, adding or editing a community, the team's pay
 * history, Report this pay (it changes the team's pay), "Entered in QB" and the three documents that still print
 * Lifestyle Design Realty's own details. A subscriber's leases are kept on the site only: nothing here makes
 * or moves a deal in anyone's Follow Up Boss.
 */

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

function officeStore(db: Db): OfficeStore {
  const mine = <T extends { subscriberId: number | null }>(rows: T[], subscriberId: number) => rows.filter((row) => row.subscriberId === subscriberId);
  return {
    liveCommunities: () => db.select().from(apartmentCommunities).where(eq(apartmentCommunities.status, "live")).orderBy(asc(apartmentCommunities.name)),
    communityByHandle: async (handle) => (await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.handle, handle)).limit(1))[0] ?? null,
    communitiesByIds: (ids) => db.select({ id: apartmentCommunities.id, handle: apartmentCommunities.handle, name: apartmentCommunities.name }).from(apartmentCommunities).where(inArray(apartmentCommunities.id, ids)),
    extras: async (ids) => {
      const floorplans = new Map<number, ApartmentFloorplan[]>();
      const photos = new Map<number, PublicPhoto[]>();
      if (!ids.length) return { floorplans, photos };
      const [planRows, photoRows] = await Promise.all([
        db.select().from(apartmentFloorplans).where(inArray(apartmentFloorplans.communityId, ids)).orderBy(asc(apartmentFloorplans.beds), asc(apartmentFloorplans.rentMin)),
        db.select({ id: apartmentPhotos.id, communityId: apartmentPhotos.communityId, caption: apartmentPhotos.caption, kind: apartmentPhotos.kind }).from(apartmentPhotos).where(and(inArray(apartmentPhotos.communityId, ids), eq(apartmentPhotos.active, true))).orderBy(asc(apartmentPhotos.sortOrder), asc(apartmentPhotos.id)),
      ]);
      for (const row of planRows) floorplans.set(row.communityId, [...(floorplans.get(row.communityId) ?? []), row]);
      // The same address the team's and the renters' pages use for a photo.
      for (const row of photoRows) photos.set(row.communityId, [...(photos.get(row.communityId) ?? []), { url: `/api/apartments/photo/${row.id}`, caption: row.caption ?? null, kind: row.kind }]);
      return { floorplans, photos };
    },
    payFor: (subscriberId) => db.select().from(apartmentSubscriberPay).where(eq(apartmentSubscriberPay.subscriberId, subscriberId)),
    savePay: async (subscriberId, communityId, values) => { await db.insert(apartmentSubscriberPay).values({ subscriberId, communityId, ...values }).onDuplicateKeyUpdate({ set: values }); },
    clearPay: async (subscriberId, communityId) => { await db.delete(apartmentSubscriberPay).where(and(eq(apartmentSubscriberPay.subscriberId, subscriberId), eq(apartmentSubscriberPay.communityId, communityId))); },
    insertList: async (values) => (await db.insert(apartmentClientLists).values(values).$returningId())[0].id,
    lists: async (subscriberId) => mine(await db.select().from(apartmentClientLists).where(eq(apartmentClientLists.subscriberId, subscriberId)).orderBy(desc(apartmentClientLists.createdAt)).limit(500), subscriberId),
    list: async (id) => (await db.select().from(apartmentClientLists).where(eq(apartmentClientLists.id, id)).limit(1))[0] ?? null,
    revokeList: async (id, at) => { await db.update(apartmentClientLists).set({ revokedAt: at }).where(eq(apartmentClientLists.id, id)); },
    leads: async (subscriberId) => mine(await db.select().from(apartmentInquiries).where(eq(apartmentInquiries.subscriberId, subscriberId)).orderBy(desc(apartmentInquiries.createdAt)).limit(500), subscriberId),
    forms: async (subscriberId) => mine(await db.select().from(apartmentLeadForms).where(eq(apartmentLeadForms.subscriberId, subscriberId)).orderBy(desc(apartmentLeadForms.createdAt)).limit(100), subscriberId),
    form: async (id) => (await db.select().from(apartmentLeadForms).where(eq(apartmentLeadForms.id, id)).limit(1))[0] ?? null,
    insertForm: async (values) => (await db.insert(apartmentLeadForms).values(values).$returningId())[0].id,
    updateForm: async (id, change) => { await db.update(apartmentLeadForms).set(change).where(eq(apartmentLeadForms.id, id)); },
    docs: async (subscriberId) => mine(await db.select().from(apartmentLeasingDocs).where(eq(apartmentLeasingDocs.subscriberId, subscriberId)).orderBy(desc(apartmentLeasingDocs.createdAt)).limit(200), subscriberId),
    doc: async (id) => (await db.select().from(apartmentLeasingDocs).where(eq(apartmentLeasingDocs.id, id)).limit(1))[0] ?? null,
    insertDoc: async (values) => (await db.insert(apartmentLeasingDocs).values(values).$returningId())[0].id,
    updateDoc: async (id, change) => { await db.update(apartmentLeasingDocs).set(change).where(eq(apartmentLeasingDocs.id, id)); },
    leases: async (subscriberId) => mine(await db.select().from(apartmentLeases).where(eq(apartmentLeases.subscriberId, subscriberId)).orderBy(desc(apartmentLeases.id)).limit(500), subscriberId),
    lease: async (id) => (await db.select().from(apartmentLeases).where(eq(apartmentLeases.id, id)).limit(1))[0] ?? null,
    insertLease: async (values) => (await db.insert(apartmentLeases).values(values).$returningId())[0].id,
    updateLease: async (id, change) => { await db.update(apartmentLeases).set(change).where(eq(apartmentLeases.id, id)); },
  };
}

/** The owner's switch, read from the site's settings each time: on unless it says "off". Who it lets through is decided by seesTeamPay. */
export async function subscriberTeamPay(): Promise<boolean> {
  const [row] = await getSiteSettings([SUBSCRIBER_TEAM_PAY_SETTING]);
  return teamPayOn(row?.value);
}

/** A subscriber by id, only while their office is open. For a renter who came through that subscriber's list or form. */
export async function openSubscriberById(db: Db, id: number): Promise<SubscriberRow | null> {
  const [row] = await db.select().from(apartmentSubscribers).where(eq(apartmentSubscribers.id, id)).limit(1);
  return row && officeOpen(row) ? row : null;
}

/** The signed-in subscriber and their office. Refuses anyone who is not signed in as one; whether the office is open is checked by every office function. */
async function office(req: Request, res: Response): Promise<{ sub: SubscriberRow; deps: OfficeDeps; db: Db }> {
  dealsPublicHeaders(res);
  const sub = await subscriberFromRequest(req);
  if (!sub) throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in to open your office." });
  // Their license is looked up again when it is due (monthly, and when a trial turns into a paid month). It runs behind this request.
  void licenseLookedAt(sub);
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Your office is unavailable right now." });
  return { sub, db, deps: { store: officeStore(db), teamPay: subscriberTeamPay } };
}

const CODES = { closed: "FORBIDDEN", not_found: "NOT_FOUND", bad_request: "BAD_REQUEST" } as const;
/** Runs one office function and turns its plain refusals into the page's errors. */
async function run<T>(work: () => Promise<T> | T): Promise<T> {
  try { return await work(); } catch (error) {
    if (error instanceof OfficeError) throw new TRPCError({ code: CODES[error.kind], message: error.message });
    throw error;
  }
}

const handleInput = z.string().regex(/^[a-f0-9]{16}$/);
const moneyInput = z.union([z.string().trim().max(20), z.number()]).nullish();
const dayInput = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish();
const filtersInput = z.object({
  market: z.enum(APARTMENT_MARKETS).nullish(), city: z.string().trim().max(120).nullish(), beds: z.number().int().min(0).max(6).nullish(), maxRent: z.number().int().min(200).max(20000).nullish(),
  brokenLease: z.boolean().optional(), eviction: z.boolean().optional(), felony: z.boolean().optional(), misdemeanor: z.boolean().optional(), foreclosure: z.boolean().optional(), bankruptcy: z.boolean().optional(),
  lowCredit: z.boolean().optional(), incomeRestricted: z.boolean().optional(), perk: z.boolean().optional(), special: z.boolean().optional(),
});

export const apartmentsOfficeRouter = router({
  me: publicProcedure.query(async ({ ctx }) => { const { sub } = await office(ctx.req, ctx.res); return run(() => officeMe(sub)); }),

  catalog: publicProcedure.input(z.object({ filters: filtersInput.optional(), include: z.enum(["paying", "all"]).default("paying"), sort: z.enum(["pay", "name"]).default("pay") }).optional()).query(async ({ input, ctx }) => {
    const { sub, deps } = await office(ctx.req, ctx.res);
    return run(() => officeCatalog(deps, sub, input ?? {}));
  }),

  /** What a community pays THEM, typed in by them. It never changes the pay the team has on file. */
  setCommission: publicProcedure.input(z.object({
    handle: handleInput, percent: z.number().int().min(1).max(300).nullable(), escortPercent: z.number().int().min(1).max(300).nullable().default(null), flat: z.number().int().min(1).max(50000).nullable(),
    bonus: z.number().int().min(1).max(50000).nullable(), basis: z.enum(["market_rent", "net_effective", "flat", "unknown"]).default("unknown"), notes: z.string().trim().max(2000).nullable(), confirmed: z.boolean().default(false),
  })).mutation(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => saveOwnPay(deps, sub, input)); }),

  history: publicProcedure.input(z.object({ handle: handleInput })).query(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => ownPayHistory(deps, sub, input.handle)); }),

  /** Their own clients, from their own Follow Up Boss with their own key. Never the brokerage's. */
  searchClients: publicProcedure.input(z.object({ query: z.string().trim().max(80) })).query(async ({ input, ctx }) => {
    const { sub } = await office(ctx.req, ctx.res);
    const found = await searchSubscriberClients({ searchPeople: (key, query) => searchFubPeopleWithKey(key, { query, everyone: true }) }, sub, input.query);
    if (!found.ok) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: `${found.message} Type the client's details in.` });
    return found.connected ? { people: found.people, scope: "mine" as const, note: null } : { people: [], scope: "none" as const, note: "Connect your Follow Up Boss on your account page to search your clients here. Until then, type the client's details in." };
  }),

  createList: publicProcedure.input(z.object({
    clientName: z.string().trim().min(2).max(190), clientPhone: z.string().trim().max(60).optional(), clientEmail: z.string().trim().email().max(320).optional(), fubPersonId: z.string().regex(/^\d{1,20}$/).optional(),
    note: z.string().trim().max(500).optional(), picks: z.array(handleInput).min(1).max(30),
  })).mutation(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => createOfficeList(deps, sub, input)); }),

  /** The dashboard numbers. `everyone` is accepted and ignored: a subscriber has no team. */
  office: publicProcedure.input(z.object({ everyone: z.boolean().default(false) }).optional()).query(async ({ ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => officeDashboard(deps, sub)); }),

  lists: publicProcedure.query(async ({ ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => officeLists(deps, sub)); }),
  revokeList: publicProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => revokeOfficeList(deps, sub, input.id)); }),
  inquiries: publicProcedure.query(async ({ ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => officeLeads(deps, sub)); }),

  forms: publicProcedure.query(async ({ ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => officeForms(deps, sub)); }),
  saveForm: publicProcedure.input(z.object({ id: z.number().int().positive().nullish(), title: z.string().trim().min(2).max(190), intro: z.string().trim().max(500).nullish(), fields: z.array(z.unknown()).max(40) }))
    .mutation(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => saveOfficeForm(deps, sub, input)); }),
  setFormActive: publicProcedure.input(z.object({ id: z.number().int().positive(), active: z.boolean() })).mutation(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => setOfficeFormActive(deps, sub, input)); }),

  docs: publicProcedure.query(async ({ ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => officeDocs(deps, sub)); }),
  nextInvoiceNumber: publicProcedure.query(async ({ ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => officeNextInvoiceNumber(deps, sub)); }),
  saveDoc: publicProcedure.input(z.object({
    id: z.number().int().positive().nullish(), kind: z.enum(LEASING_KINDS), communityHandle: handleInput.nullish(), payload: z.record(z.string(), z.unknown()), sentTo: z.string().trim().max(320).nullish(), markSent: z.boolean().default(false),
  })).mutation(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => saveOfficeDoc(deps, sub, input)); }),

  /** Their own leases, kept here only. Same steps and money board as the team's, with no Follow Up Boss deal behind them. */
  leases: publicProcedure.query(async ({ ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => officeLeases(deps, sub)); }),
  leaseSigned: publicProcedure.input(z.object({
    clientName: z.string().trim().min(2).max(190), clientPhone: z.string().trim().max(40).nullish(), clientEmail: z.string().trim().email().max(320).nullish(), fubPersonId: z.string().regex(/^\d{1,20}$/).nullish(),
    communityHandle: handleInput.nullish(), communityName: z.string().trim().min(2).max(190), unit: z.string().trim().max(40).nullish(), moveInDate: dayInput, rent: moneyInput, commission: moneyInput,
  })).mutation(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => signOfficeLease(deps, sub, input)); }),
  updateLease: publicProcedure.input(z.object({ id: z.number().int().positive(), unit: z.string().trim().max(40).nullish(), moveInDate: dayInput, rent: moneyInput, commission: moneyInput }))
    .mutation(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => updateOfficeLease(deps, sub, input)); }),
  leaseStep: publicProcedure.input(z.object({ id: z.number().int().positive(), step: z.enum(["confirmation_sent", "invoice_sent", "paid"]), done: z.boolean().default(true), paid: moneyInput }))
    .mutation(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => stepOfficeLease(deps, sub, input)); }),
  /** "This lease fell through", and putting it back. Their own lease only; nothing leaves the site. */
  leaseFellThrough: publicProcedure.input(z.object({ id: z.number().int().positive(), back: z.boolean().default(false) }))
    .mutation(async ({ input, ctx }) => { const { sub, deps } = await office(ctx.req, ctx.res); return run(() => fellThroughOfficeLease(deps, sub, input)); }),
});
