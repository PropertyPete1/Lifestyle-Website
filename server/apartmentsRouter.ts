import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  apartmentClientLists,
  apartmentCommissionHistory,
  apartmentCommunities,
  apartmentFloorplans,
  apartmentInquiries,
  apartmentLeadForms,
  apartmentPhotos,
  apartmentTeamLeads,
  type ApartmentCommunity,
  type ApartmentFloorplan,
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
} from "../shared/apartments";
import { normalizeUsPhone, sanitizeSourceCode } from "../shared/deals";
import { isAdminEmail } from "../shared/site";
import { ENV } from "./_core/env";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { BULK_MAX_ROWS, buildInquiryNote, isMarket, marketForCity, matchKey, newHandle, parseBulkCommissions, shownToRenters, sortByPay, type BulkRow } from "./apartmentsService";
import { getDb, getSiteSettings, setSiteSetting } from "./db";
import { agentForLead, agentForTeamId, type DealsAgent } from "./dealsClientLinks";
import { dealsPublicHeaders, isLiveDealSession } from "./dealsService";
import { searchFubPeople, sendToFub } from "./fub";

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

export function photoPath(photoId: number): string {
  return `/api/apartments/photo/${photoId}`;
}

async function extrasFor(db: Db, communityIds: readonly number[]) {
  const floorplans = new Map<number, ApartmentFloorplan[]>();
  const photos = new Map<number, PublicPhoto[]>();
  if (!communityIds.length) return { floorplans, photos };
  const ids = [...communityIds];
  const [planRows, photoRows] = await Promise.all([
    db.select().from(apartmentFloorplans).where(inArray(apartmentFloorplans.communityId, ids)).orderBy(asc(apartmentFloorplans.beds), asc(apartmentFloorplans.rentMin)),
    db.select({ id: apartmentPhotos.id, communityId: apartmentPhotos.communityId, caption: apartmentPhotos.caption, kind: apartmentPhotos.kind })
      .from(apartmentPhotos).where(and(inArray(apartmentPhotos.communityId, ids), eq(apartmentPhotos.active, true))).orderBy(asc(apartmentPhotos.sortOrder), asc(apartmentPhotos.id)),
  ]);
  for (const row of planRows) floorplans.set(row.communityId, [...(floorplans.get(row.communityId) ?? []), row]);
  for (const row of photoRows) photos.set(row.communityId, [...(photos.get(row.communityId) ?? []), { url: photoPath(row.id), caption: row.caption ?? null, kind: row.kind }]);
  return { floorplans, photos };
}

const filtersInput = z.object({
  market: z.enum(APARTMENT_MARKETS).nullish(),
  city: z.string().trim().max(120).nullish(),
  beds: z.number().int().min(0).max(6).nullish(),
  maxRent: z.number().int().min(200).max(20000).nullish(),
  brokenLease: z.boolean().optional(),
  eviction: z.boolean().optional(),
  lowCredit: z.boolean().optional(),
  incomeRestricted: z.boolean().optional(),
});

const slugInput = z.string().trim().max(80).optional();
const tokenInput = z.string().trim().regex(/^[a-f0-9]{48}$/).optional();
const handleInput = z.string().regex(/^[a-f0-9]{16}$/);

/** Who an inquiry belongs to: a sent list's locator, then a lead form's owner, then the locator link the browser came through. */
async function attribution(db: Db, req: Parameters<typeof isLiveDealSession>[0], input: { a?: string; form?: string; list?: string }) {
  if (input.list) {
    const [list] = await db.select().from(apartmentClientLists).where(eq(apartmentClientLists.token, input.list)).limit(1);
    if (list && !list.revokedAt && (!list.expiresAt || list.expiresAt.getTime() > Date.now())) {
      const agent = await agentForTeamId(list.locatorTeamId);
      if (agent?.active) return { agent, via: "client-list" as const, leadFormId: null, clientListId: list.id, list };
    }
  }
  if (input.form) {
    const [form] = await db.select().from(apartmentLeadForms).where(and(eq(apartmentLeadForms.token, input.form), eq(apartmentLeadForms.active, true))).limit(1);
    if (form) {
      const agent = await agentForTeamId(form.ownerTeamId);
      if (agent?.active) return { agent, via: "lead-form" as const, leadFormId: form.id, clientListId: null, list: null };
    }
  }
  const { agentForPageSlug, agentPageSlugFromRequest } = await import("./dealsAgentPages");
  const slug = agentPageSlugFromRequest(req, input.a);
  const agent = slug ? await agentForPageSlug(slug) : null;
  if (agent) return { agent, via: "locator-link" as const, leadFormId: null, clientListId: null, list: null };
  return { agent: null, via: "page" as const, leadFormId: null, clientListId: null, list: null };
}

const SECOND_CHANCE_LABELS = { brokenLease: "broken lease", eviction: "eviction", lowCredit: "low credit", incomeRestricted: "income-restricted housing" } as const;

const commissionInput = z.object({
  handle: handleInput,
  percent: z.number().int().min(1).max(300).nullable(),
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
  secondChanceNotes: z.string().trim().max(2000).nullish(),
  leasingContactName: z.string().trim().max(190).nullish(),
  leasingContactEmail: z.string().trim().email().max(320).nullish(),
  leasingContactPhone: z.string().trim().max(40).nullish(),
  status: z.enum(["draft", "live", "paused"]).default("draft"),
});

export type BulkPreviewRow = BulkRow & { action: "update" | "create" | "skip"; matchedHandle: string | null; matchedName: string | null; reason: string | null };

/** Lines up pasted rows with the communities already on file: same name and city (or same name when it is the only one). */
export function planBulk(rows: readonly BulkRow[], existing: readonly Pick<ApartmentCommunity, "handle" | "name" | "city">[]): BulkPreviewRow[] {
  const byKey = new Map(existing.map((row) => [matchKey(row.name, row.city), row]));
  const byName = new Map<string, typeof existing[number][]>();
  for (const row of existing) {
    const key = matchKey(row.name, "");
    byName.set(key, [...(byName.get(key) ?? []), row]);
  }
  return rows.map((row) => {
    const sameName = byName.get(matchKey(row.name, "")) ?? [];
    const match = (row.city ? byKey.get(matchKey(row.name, row.city)) : undefined) ?? (!row.city && sameName.length === 1 ? sameName[0] : undefined);
    if (match) return { ...row, action: "update" as const, matchedHandle: match.handle, matchedName: match.name, reason: null };
    if (!row.city && sameName.length > 1) return { ...row, action: "skip" as const, matchedHandle: null, matchedName: null, reason: `${sameName.length} communities share this name: add the city` };
    if (!row.city || !row.market) return { ...row, action: "skip" as const, matchedHandle: null, matchedName: null, reason: "New community: needs a city and a market" };
    return { ...row, action: "create" as const, matchedHandle: null, matchedName: null, reason: null };
  });
}

export const apartmentsRouter = router({
  /** The renter's list: every live community, paying or not (Trey, Dec 21 2026). Names hidden unless the site setting says otherwise or the renter came through a locator's sent list. */
  catalog: publicProcedure.input(z.object({ filters: filtersInput.optional(), a: slugInput, list: tokenInput }).optional()).query(async ({ input, ctx }) => {
    dealsPublicHeaders(ctx.res);
    const db = await requireDb();
    const who = await attribution(db, ctx.req, { a: input?.a, list: input?.list });
    if (who.via === "locator-link" && input?.a) {
      const { rememberAgentPage, validAgentPageSlug } = await import("./dealsAgentPages");
      const slug = validAgentPageSlug(input.a);
      if (slug) rememberAgentPage(ctx.res, slug);
    }
    const picks = who.list ? (() => { try { const parsed: unknown = JSON.parse(who.list!.picks); return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []; } catch { return []; } })() : null;
    const reveal: RevealMode = who.list ? "named" : await revealMode();
    const rows = (await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.status, "live"))).filter(shownToRenters);
    const chosen = picks ? picks.map((handle) => rows.find((row) => row.handle === handle)).filter((row): row is ApartmentCommunity => Boolean(row)) : rows;
    const extras = await extrasFor(db, chosen.map((row) => row.id));
    const apartments = chosen
      .map((row) => toPublicApartment(row, reveal, { floorplans: extras.floorplans.get(row.id), photos: extras.photos.get(row.id) }))
      .filter((apartment) => picks ? true : matchesFilters(apartment, input?.filters ?? {}));
    if (who.list) {
      await db.update(apartmentClientLists).set({ openedAt: who.list.openedAt ?? new Date(), openCount: sql`${apartmentClientLists.openCount} + 1` }).where(eq(apartmentClientLists.id, who.list.id));
    }
    return {
      apartments,
      reveal,
      /** The locator whose link or list this is: first name and a way to reach them, nothing else. */
      locator: who.agent ? { name: who.agent.name, firstName: who.agent.firstName ?? who.agent.name } : null,
      list: who.list ? { clientName: who.list.clientName, note: who.list.note ?? null } : null,
      consentText: APARTMENTS_CONSENT_TEXT,
    };
  }),

  community: publicProcedure.input(z.object({ handle: handleInput, list: tokenInput })).query(async ({ input, ctx }) => {
    dealsPublicHeaders(ctx.res);
    const db = await requireDb();
    const [row] = await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.handle, input.handle)).limit(1);
    if (!row || !shownToRenters(row)) throw new TRPCError({ code: "NOT_FOUND", message: "That apartment is no longer listed." });
    const who = input.list ? await attribution(db, ctx.req, { list: input.list }) : null;
    const reveal: RevealMode = who?.list ? "named" : await revealMode();
    const extras = await extrasFor(db, [row.id]);
    return toPublicApartment(row, reveal, { floorplans: extras.floorplans.get(row.id), photos: extras.photos.get(row.id) });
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
    needs: z.array(z.enum(["brokenLease", "eviction", "lowCredit", "incomeRestricted"])).max(4).default([]),
    answers: z.record(z.string().max(60), z.string().max(500)).optional(),
    consent: z.literal(true),
    /** Left empty by people; filled by bots. */
    website: z.string().max(200).optional(),
    a: slugInput,
    form: tokenInput,
    list: tokenInput,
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
    const [inserted] = await db.insert(apartmentInquiries).values({
      communityId: community?.id ?? null,
      locatorTeamId: who.agent?.teamId ?? null,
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
      answers: JSON.stringify({ ...(input.answers ?? {}), needs: input.needs }),
      consentText: APARTMENTS_CONSENT_TEXT,
      sourceCode: sanitizeSourceCode(input.src),
    }).$returningId();
    if (who.leadFormId) await db.update(apartmentLeadForms).set({ submitCount: sql`${apartmentLeadForms.submitCount} + 1` }).where(eq(apartmentLeadForms.id, who.leadFormId));
    // Follow Up Boss: the note names the community (the locator's eyes only), the renter's reply does not.
    const result = await sendToFub({
      name: input.name,
      phone: phone.e164,
      email: input.email,
      sourceTag: "Apartment Search",
      intent: "Unknown",
      answers: { interest: "Apartment search" },
      message: buildInquiryNote({
        communityName: community ? `${community.name}, ${community.city}` : null,
        moveInDate: input.moveInDate ?? null,
        budget: input.budget ?? null,
        beds: input.beds ?? null,
        areas: input.areas ?? null,
        message: input.message ?? null,
        secondChance: input.needs.map((need) => SECOND_CHANCE_LABELS[need]),
        locatorName: who.agent?.name ?? null,
        via: who.via,
      }),
      assignedUserId: who.agent?.fubUserId ?? null,
    }).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : "Unknown FUB error", personId: undefined }));
    await db.update(apartmentInquiries).set({
      fubStatus: result.ok ? "synced" : "failed",
      fubPersonId: result.ok ? result.personId ?? null : null,
      fubAttempts: 1,
      fubError: result.ok ? null : (result.error ?? "").slice(0, 500),
    }).where(eq(apartmentInquiries.id, inserted.id));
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
        /** The locator's own apartment link for their socials: /apartments/u/<name>. */
        linkPath: page ? `/apartments/u/${page.slug}` : null,
      };
    }),

    catalog: publicProcedure.input(z.object({ filters: filtersInput.optional(), include: z.enum(["paying", "all"]).default("paying"), sort: z.enum(["pay", "name"]).default("pay") }).optional()).query(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const all = await db.select().from(apartmentCommunities).orderBy(asc(apartmentCommunities.name));
      const rows = (input?.include ?? "paying") === "all" ? all : all.filter((row) => row.status !== "paused" && (row.commissionPercent !== null || row.commissionFlat !== null));
      const extras = await extrasFor(db, rows.map((row) => row.id));
      const apartments = rows
        .map((row) => toLocatorApartment(row, { floorplans: extras.floorplans.get(row.id), photos: extras.photos.get(row.id) }))
        .filter((apartment) => matchesFilters(apartment, input?.filters ?? {}));
      return { apartments: (input?.sort ?? "pay") === "pay" ? sortByPay(apartments) : apartments, total: all.length, withoutPay: all.filter((row) => row.commissionPercent === null && row.commissionFlat === null).length };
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
          commissionPercent: input.percent, commissionFlat: input.flat, commissionBonus: input.bonus, commissionBasis: input.basis,
          commissionNotes: input.notes, commissionConfirmed: input.confirmed, commissionSetByTeamId: agent.teamId, commissionSetByName: agent.name, commissionSetAt: now,
        }).where(eq(apartmentCommunities.id, row.id));
        await tx.insert(apartmentCommissionHistory).values({
          communityId: row.id, commissionPercent: input.percent, commissionFlat: input.flat, commissionBonus: input.bonus, commissionBasis: input.basis,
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
      return rows.map((entry) => ({ percent: entry.commissionPercent, flat: entry.commissionFlat, bonus: entry.commissionBonus, basis: entry.commissionBasis, notes: entry.commissionNotes, confirmed: entry.confirmed, setByName: entry.setByName, via: entry.via, at: entry.createdAt.toISOString() }));
    }),

    /** Step one of the bulk load: read the pasted sheet and show what would happen. Changes nothing. */
    bulkPreview: publicProcedure.input(z.object({ text: z.string().min(1).max(600_000), defaultMarket: z.enum(APARTMENT_MARKETS).nullish() })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      await requireLocator(ctx.req);
      const db = await requireDb();
      const parsed = parseBulkCommissions(input.text, { defaultMarket: input.defaultMarket ?? null });
      const existing = await db.select({ handle: apartmentCommunities.handle, name: apartmentCommunities.name, city: apartmentCommunities.city }).from(apartmentCommunities);
      const rows = planBulk(parsed.rows, existing);
      return { rows, errors: parsed.errors, columns: parsed.columns, counts: { update: rows.filter((row) => row.action === "update").length, create: rows.filter((row) => row.action === "create").length, skip: rows.filter((row) => row.action === "skip").length } };
    }),

    /** Step two: the same text again, loaded. New communities come in as drafts until someone turns them live. */
    bulkCommit: publicProcedure.input(z.object({ text: z.string().min(1).max(600_000), defaultMarket: z.enum(APARTMENT_MARKETS).nullish(), confirmed: z.boolean().default(true), makeLive: z.boolean().default(false) })).mutation(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent } = await requireLocator(ctx.req);
      const db = await requireDb();
      const parsed = parseBulkCommissions(input.text, { defaultMarket: input.defaultMarket ?? null });
      if (parsed.rows.length > BULK_MAX_ROWS) throw new TRPCError({ code: "BAD_REQUEST", message: `Load at most ${BULK_MAX_ROWS} rows at a time.` });
      const existing = await db.select().from(apartmentCommunities);
      const plan = planBulk(parsed.rows, existing);
      const now = new Date();
      let updated = 0;
      let created = 0;
      await db.transaction(async (tx) => {
        for (const row of plan) {
          if (row.action === "skip") continue;
          const hasPay = row.percent !== null || row.flat !== null;
          const pay = hasPay ? {
            commissionPercent: row.percent, commissionFlat: row.flat, commissionBonus: row.bonus,
            commissionBasis: (row.flat !== null && row.percent === null ? "flat" : "unknown") as ApartmentCommunity["commissionBasis"],
            commissionConfirmed: input.confirmed, commissionSetByTeamId: agent.teamId, commissionSetByName: agent.name, commissionSetAt: now,
          } : {};
          const contact = {
            ...(row.notes ? { commissionNotes: row.notes } : {}),
            ...(row.contactName ? { leasingContactName: row.contactName } : {}),
            ...(row.contactEmail ? { leasingContactEmail: row.contactEmail } : {}),
            ...(row.contactPhone ? { leasingContactPhone: row.contactPhone } : {}),
            ...(row.websiteUrl ? { websiteUrl: row.websiteUrl } : {}),
          };
          let communityId: number;
          if (row.action === "update") {
            const match = existing.find((entry) => entry.handle === row.matchedHandle)!;
            communityId = match.id;
            await tx.update(apartmentCommunities).set({ ...pay, ...contact, ...(row.address && !match.address ? { address: row.address } : {}), ...(row.zip && !match.zip ? { zip: row.zip } : {}) }).where(eq(apartmentCommunities.id, match.id));
            updated += 1;
          } else {
            const [inserted] = await tx.insert(apartmentCommunities).values({
              handle: newHandle(), name: row.name, address: row.address ?? "", city: row.city!, zip: row.zip, market: row.market!,
              source: "bulk", status: input.makeLive && Boolean(row.address) ? "live" : "draft", ...pay, ...contact,
            }).$returningId();
            communityId = inserted.id;
            created += 1;
          }
          if (hasPay) {
            await tx.insert(apartmentCommissionHistory).values({
              communityId, commissionPercent: row.percent, commissionFlat: row.flat, commissionBonus: row.bonus,
              commissionBasis: row.flat !== null && row.percent === null ? "flat" : "unknown", commissionNotes: row.notes, confirmed: input.confirmed, setByTeamId: agent.teamId, setByName: agent.name, via: "bulk",
            });
          }
        }
      });
      return { updated, created, skipped: plan.filter((row) => row.action === "skip").map((row) => ({ line: row.line, name: row.name, reason: row.reason })), errors: parsed.errors };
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

    /** The client type-ahead in the leasing tools. A locator finds their own Follow Up Boss contacts; a team lead finds anyone's. */
    searchClients: publicProcedure.input(z.object({ query: z.string().trim().max(80) })).query(async ({ input, ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      if (!teamLead && !agent.fubUserId) return { people: [], scope: "none" as const, note: "Your team row is not linked to Follow Up Boss yet, so there are no clients to search. Type the client's details in." };
      const result = await searchFubPeople({ query: input.query, assignedUserId: agent.fubUserId, everyone: teamLead });
      if (!result.ok) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Client search is unavailable. Type the client's details in." });
      return { people: result.people, scope: teamLead ? "everyone" as const : "mine" as const, note: null };
    }),

    /** Inquiries that came through this locator's link, forms and lists; a team lead sees all of them. */
    inquiries: publicProcedure.query(async ({ ctx }) => {
      dealsPublicHeaders(ctx.res);
      const { agent, teamLead } = await requireLocator(ctx.req);
      const db = await requireDb();
      const base = db.select().from(apartmentInquiries);
      const rows = await (teamLead ? base : base.where(eq(apartmentInquiries.locatorTeamId, agent.teamId))).orderBy(desc(apartmentInquiries.createdAt)).limit(200);
      const communityIds = Array.from(new Set(rows.map((row) => row.communityId).filter((id): id is number => id !== null)));
      const names = communityIds.length ? await db.select({ id: apartmentCommunities.id, name: apartmentCommunities.name, handle: apartmentCommunities.handle }).from(apartmentCommunities).where(inArray(apartmentCommunities.id, communityIds)) : [];
      return rows.map((row) => ({
        id: row.id, name: row.name, phoneE164: row.phoneE164, email: row.email, moveInDate: row.moveInDate, budget: row.budget, beds: row.beds, areas: row.areas, message: row.message,
        community: names.find((entry) => entry.id === row.communityId) ? { name: names.find((entry) => entry.id === row.communityId)!.name, handle: names.find((entry) => entry.id === row.communityId)!.handle } : null,
        inFollowUpBoss: row.fubStatus === "synced", at: row.createdAt.toISOString(),
      }));
    }),
  }),

  admin: router({
    settings: adminProcedure.query(async () => {
      const db = await requireDb();
      const leads = await db.select().from(apartmentTeamLeads).orderBy(asc(apartmentTeamLeads.name));
      return { reveal: await revealMode(), teamLeads: leads.map((lead) => ({ id: lead.id, name: lead.name, email: lead.email, phoneE164: lead.phoneE164, fubUserId: lead.fubUserId, active: lead.active })) };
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
});
