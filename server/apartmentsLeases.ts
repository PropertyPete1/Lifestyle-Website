import type { ApartmentLease } from "../drizzle/schema";
import {
  LEASE_PIPELINE_NAME, LEASE_STAGE_FUB_NAMES, findLeasePipeline, fubStageId, isIsoDay, leaseDealDescription, leaseDealMarker, leaseDealName, leaseStage, matchLease, wholeDollars,
  type FubPipelineRef, type LeaseStage,
} from "../shared/apartmentsLeaseFlow";
import { fubHeaders } from "./fub";

/**
 * Lease flow into Follow Up Boss (Dec 24, 2026): the server side.
 *
 * A lease row is the truth; its Follow Up Boss deal follows it. Every change
 * to a lease ends in syncLease, which puts the deal in the stage the lease is
 * in. Follow Up Boss being down never loses a change: the lease is saved
 * first, the sync result is written beside it, and a failed one is tried again.
 *
 * Rules kept here: the EXISTING "Lease Applications" pipeline only, found by
 * name; stages found by name; no pipeline or stage is ever created; a client
 * who is not in Follow Up Boss yet is added with POST /people, which runs no
 * action plan and sends nothing to anyone. The API key is read from the
 * site's own environment and never logged or returned.
 */

const FUB_API_URL = "https://api.followupboss.com/v1";
const FUB_TIMEOUT_MS = 15_000;
const PIPELINE_CACHE_MS = 5 * 60_000;
export const LEASE_CLIENT_TAG = "Apartment Lease";
export const LEASE_CLIENT_SOURCE = "Lifestyle Design Locators";

/* ── the Follow Up Boss calls ──────────────────────────────────────── */

export type DealBody = { name: string; description: string; stageId?: number; peopleIds?: number[]; userIds?: number[]; price?: number; commissionValue?: number; projectedCloseDate?: string };
export type FubDealRow = { id: number; description: string };
export type LeasePersonInput = { name: string; email: string | null; phone: string | null; assignedUserId: string | null };

export interface LeaseFubApi {
  pipelines(): Promise<FubPipelineRef[]>;
  findOrCreatePerson(input: LeasePersonInput): Promise<string>;
  dealsForPerson(pipelineId: number, personId: string): Promise<FubDealRow[]>;
  createDeal(body: DealBody): Promise<string>;
  updateDeal(dealId: string, body: DealBody): Promise<void>;
}

async function fub(path: string, init: RequestInit = {}): Promise<unknown> {
  const apiKey = process.env.FUB_API_KEY;
  if (!apiKey) throw new Error("Follow Up Boss is not connected on this site.");
  const res = await fetch(`${FUB_API_URL}${path}`, { ...init, headers: { ...fubHeaders(apiKey), ...(init.headers ?? {}) }, signal: AbortSignal.timeout(FUB_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Follow Up Boss answered ${res.status}`);
  return res.json().catch(() => ({}));
}

const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? value as Record<string, unknown> : {});
const asId = (value: unknown): number | null => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : null; };

/** Reads a pipeline as Follow Up Boss returns it; rows without an id or a name are dropped. Exported for tests. */
export function readPipeline(raw: unknown): FubPipelineRef | null {
  const row = asRecord(raw);
  const id = asId(row.id);
  const name = typeof row.name === "string" ? row.name : "";
  if (id === null || !name) return null;
  const stages = (Array.isArray(row.stages) ? row.stages : []).flatMap((entry) => {
    const stage = asRecord(entry);
    const stageId = asId(stage.id);
    return stageId !== null && typeof stage.name === "string" && stage.name ? [{ id: stageId, name: stage.name }] : [];
  });
  return { id, name, stages };
}

let pipelineCache: { at: number; rows: FubPipelineRef[] } | null = null;
/** Test seam. */
export function resetLeasePipelineCache() { pipelineCache = null; }

export const liveLeaseFubApi: LeaseFubApi = {
  async pipelines() {
    if (pipelineCache && Date.now() - pipelineCache.at < PIPELINE_CACHE_MS) return pipelineCache.rows;
    const body = asRecord(await fub("/pipelines?limit=100"));
    const rows = (Array.isArray(body.pipelines) ? body.pipelines : []).map(readPipeline).filter((row): row is FubPipelineRef => row !== null);
    // Some accounts list pipelines without their stages; the lease pipeline's own record has them.
    const lease = findLeasePipeline(rows);
    if (lease && lease.stages.length === 0) {
      const full = readPipeline(await fub(`/pipelines/${lease.id}`));
      if (full) lease.stages = full.stages;
    }
    pipelineCache = { at: Date.now(), rows };
    return rows;
  },
  async findOrCreatePerson(input) {
    const [firstName, ...rest] = input.name.trim().split(/\s+/);
    // deduplicate=true: someone already in Follow Up Boss with this phone or email is returned as they are, unchanged.
    const person = asRecord(await fub("/people?deduplicate=true", {
      method: "POST",
      body: JSON.stringify({
        firstName, lastName: rest.join(" ") || undefined,
        emails: input.email ? [{ value: input.email }] : undefined,
        phones: input.phone ? [{ value: input.phone }] : undefined,
        tags: [LEASE_CLIENT_TAG], source: LEASE_CLIENT_SOURCE,
        ...(input.assignedUserId && /^\d+$/.test(input.assignedUserId) ? { assignedUserId: Number(input.assignedUserId) } : {}),
      }),
    }));
    const id = asId(person.id);
    if (id === null) throw new Error("Follow Up Boss did not return the client.");
    return String(id);
  },
  async dealsForPerson(pipelineId, personId) {
    const body = asRecord(await fub(`/deals?${new URLSearchParams({ pipelineId: String(pipelineId), personId, limit: "100" }).toString()}`));
    return (Array.isArray(body.deals) ? body.deals : []).flatMap((entry) => {
      const deal = asRecord(entry);
      const id = asId(deal.id);
      return id === null ? [] : [{ id, description: typeof deal.description === "string" ? deal.description : "" }];
    });
  },
  async createDeal(body) {
    const deal = asRecord(await fub("/deals", { method: "POST", body: JSON.stringify(body) }));
    const id = asId(deal.id);
    if (id === null) throw new Error("Follow Up Boss did not return the deal.");
    return String(id);
  },
  async updateDeal(dealId, body) {
    await fub(`/deals/${encodeURIComponent(dealId)}`, { method: "PUT", body: JSON.stringify(body) });
  },
};

/* ── putting one lease's deal where the lease is ───────────────────── */

export type LeaseSyncPatch = Pick<ApartmentLease, "fubStatus" | "fubError" | "fubDealId" | "fubPersonId" | "fubStage"> & { fubSyncedAt: Date | null };
export type LeaseSyncAgent = { name: string | null; fubUserId: string | null };

function dealBody(lease: ApartmentLease, agent: LeaseSyncAgent): DealBody {
  const price = wholeDollars(lease.rentCents);
  const commissionValue = wholeDollars(lease.commissionCents);
  return {
    name: leaseDealName(lease),
    description: leaseDealDescription({ ...lease, locatorName: agent.name }),
    ...(price !== null ? { price } : {}),
    ...(commissionValue !== null ? { commissionValue } : {}),
    ...(isIsoDay(lease.moveInDate) ? { projectedCloseDate: lease.moveInDate } : {}),
  };
}

/**
 * Works out what the lease's deal should be and makes it so. Returns what to
 * write back on the lease; it never throws. A failure keeps whatever was
 * already known (the person, the deal) so the next try picks up from there.
 */
export async function syncLeaseDeal(lease: ApartmentLease, agent: LeaseSyncAgent, api: LeaseFubApi, now: Date = new Date()): Promise<LeaseSyncPatch> {
  const stage: LeaseStage = leaseStage(lease);
  let personId = lease.fubPersonId?.trim() || null;
  let dealId = lease.fubDealId?.trim() || null;
  const failed = (message: string): LeaseSyncPatch => ({ fubStatus: "failed", fubError: message.slice(0, 500), fubDealId: dealId, fubPersonId: personId, fubStage: lease.fubStage, fubSyncedAt: lease.fubSyncedAt });
  try {
    const pipeline = findLeasePipeline(await api.pipelines());
    if (!pipeline) return failed(`Follow Up Boss has no "${LEASE_PIPELINE_NAME}" pipeline. Nothing was created; tell Peter.`);
    const stageId = fubStageId(pipeline, stage);
    if (stageId === null) return failed(`The "${LEASE_PIPELINE_NAME}" pipeline has no stage named "${LEASE_STAGE_FUB_NAMES[stage]}". Nothing was created; tell Peter.`);
    if (!personId) {
      if (!lease.clientPhone?.trim() && !lease.clientEmail?.trim()) return failed("Add the client's phone or email, or pick them from the list, so they can be found in Follow Up Boss.");
      personId = await api.findOrCreatePerson({ name: lease.clientName, email: lease.clientEmail?.trim() || null, phone: lease.clientPhone?.trim() || null, assignedUserId: agent.fubUserId });
    }
    const body = dealBody(lease, agent);
    if (!dealId && lease.fubAttempts > 0) {
      // An earlier try may have made the deal and then lost the answer: adopt it instead of making a second one.
      const marker = leaseDealMarker(lease.id);
      const existing = (await api.dealsForPerson(pipeline.id, personId)).find((deal) => deal.description.includes(marker));
      if (existing) dealId = String(existing.id);
    }
    if (!dealId) {
      const userId = agent.fubUserId && /^\d+$/.test(agent.fubUserId) ? Number(agent.fubUserId) : null;
      dealId = await api.createDeal({ ...body, stageId, peopleIds: [Number(personId)], userIds: userId !== null ? [userId] : [] });
    } else {
      // The stage is sent only when ours changed, so a deal Steven moved by hand in Follow Up Boss is not pulled back by an unrelated edit.
      await api.updateDeal(dealId, lease.fubStage === stage ? body : { ...body, stageId });
    }
    return { fubStatus: "synced", fubError: null, fubDealId: dealId, fubPersonId: personId, fubStage: stage, fubSyncedAt: now };
  } catch (error) {
    return failed(error instanceof Error ? error.message : "Follow Up Boss could not be reached.");
  }
}

/* ── the lease book: every change goes through here ────────────────── */

export type LeaseInsert = Pick<ApartmentLease, "locatorTeamId" | "communityId" | "communityName" | "clientName" | "clientEmail" | "clientPhone" | "fubPersonId" | "unit" | "moveInDate" | "rentCents" | "commissionCents">;
export type LeaseChange = Partial<Omit<ApartmentLease, "id" | "locatorTeamId" | "createdAt" | "updatedAt">>;

/** Where leases are kept. The router gives the database; tests give a list in memory. */
export interface LeaseStore {
  get(id: number): Promise<ApartmentLease | null>;
  /** A locator's leases, newest first. */
  forLocator(teamId: number): Promise<ApartmentLease[]>;
  insert(values: LeaseInsert): Promise<number>;
  update(id: number, change: LeaseChange): Promise<void>;
}

export type LeaseDeps = { store: LeaseStore; api: LeaseFubApi; agentFor(teamId: number): Promise<LeaseSyncAgent>; now?: () => Date };

/** Pushes the lease to Follow Up Boss and writes the result on the lease. Never throws. */
export async function syncLease(deps: LeaseDeps, id: number): Promise<ApartmentLease | null> {
  const lease = await deps.store.get(id);
  if (!lease) return null;
  const agent = await deps.agentFor(lease.locatorTeamId).catch(() => ({ name: null, fubUserId: null }));
  const patch = await syncLeaseDeal(lease, agent, deps.api, deps.now?.() ?? new Date());
  await deps.store.update(id, { ...patch, fubAttempts: lease.fubAttempts + 1 });
  return deps.store.get(id);
}

/** "Client signed a lease": the lease is written, then its deal is made in the first stage. */
export async function openLease(deps: LeaseDeps, values: LeaseInsert): Promise<ApartmentLease> {
  const id = await deps.store.insert(values);
  const lease = await syncLease(deps, id);
  if (!lease) throw new Error("The lease did not save.");
  return lease;
}

/** Changes a lease and moves its deal. Only the fields given change. */
export async function changeLease(deps: LeaseDeps, id: number, change: LeaseChange): Promise<ApartmentLease | null> {
  if (Object.keys(change).length) await deps.store.update(id, change);
  return syncLease(deps, id);
}

export type LeaseDocEvent = {
  kind: "lease_confirmation" | "apartment_invoice";
  locatorTeamId: number;
  /** True when the document was emailed (not just saved, printed or copied). */
  sent: boolean;
  client: { id: string | null; name: string; email: string; phone: string };
  communityId: number | null;
  communityName: string;
  unit: string;
  moveInDate: string;
  rentCents: number | null;
  commissionCents: number | null;
  invoiceNumber: string | null;
};

/**
 * A lease confirmation or an apartment invoice was saved in the leasing tools.
 * Sent: the lease moves on (confirmation sent means moved in; invoice sent
 * means waiting on pay), and a lease that was never opened by hand is opened
 * here, so the agent never has to enter it twice. Saved without sending: only
 * the details on an existing lease are filled in. A typed value never blanks
 * one already on the lease.
 */
export async function leaseFromDoc(deps: LeaseDeps, event: LeaseDocEvent): Promise<ApartmentLease | null> {
  const clientName = event.client.name.trim();
  const communityName = event.communityName.trim();
  if (!clientName || !communityName) return null;
  const now = deps.now?.() ?? new Date();
  const fubPersonId = event.client.id && /^\d{1,20}$/.test(event.client.id) ? event.client.id : null;
  const found = matchLease(await deps.store.forLocator(event.locatorTeamId), { fubPersonId, clientName, communityId: event.communityId, communityName });
  if (!found && !event.sent) return null;
  const details = {
    unit: event.unit.trim().slice(0, 40) || null,
    moveInDate: isIsoDay(event.moveInDate) ? event.moveInDate : null,
    rentCents: event.rentCents,
    commissionCents: event.commissionCents,
  };
  const leaseId = found?.id ?? await deps.store.insert({
    locatorTeamId: event.locatorTeamId, communityId: event.communityId, communityName: communityName.slice(0, 190), clientName: clientName.slice(0, 190),
    clientEmail: event.client.email.trim().toLowerCase().slice(0, 320) || null, clientPhone: event.client.phone.trim().slice(0, 40) || null, fubPersonId, ...details,
  });
  const change: LeaseChange = {};
  if (found) {
    for (const [key, value] of Object.entries(details) as Array<[keyof typeof details, string | number | null]>) if (value !== null && value !== found[key]) Object.assign(change, { [key]: value });
    if (!found.fubPersonId && fubPersonId) change.fubPersonId = fubPersonId;
  }
  if (event.sent && event.kind === "lease_confirmation" && !found?.confirmationSentAt) change.confirmationSentAt = now;
  if (event.sent && event.kind === "apartment_invoice") {
    if (!found?.invoiceSentAt) change.invoiceSentAt = now;
    if (event.invoiceNumber && event.invoiceNumber !== found?.invoiceNumber) change.invoiceNumber = event.invoiceNumber.slice(0, 40);
  }
  if (found && Object.keys(change).length === 0) return found;
  return changeLease(deps, leaseId, change);
}

/** Leases whose last push to Follow Up Boss failed are tried again, a few at a time, when the lease list is opened. No timer runs for this. */
export const LEASE_RETRY_BATCH = 3;
export const LEASE_RETRY_MAX_ATTEMPTS = 12;
export function leasesToRetry(leases: readonly ApartmentLease[], now: Date = new Date()): number[] {
  return leases
    .filter((lease) => lease.fubStatus !== "synced" && lease.fubAttempts < LEASE_RETRY_MAX_ATTEMPTS && now.getTime() - lease.updatedAt.getTime() > 60_000)
    .slice(0, LEASE_RETRY_BATCH)
    .map((lease) => lease.id);
}
