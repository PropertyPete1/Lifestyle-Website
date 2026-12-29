import type { ApartmentLease } from "../drizzle/schema";
import {
  LEASE_PIPELINE_NAME, LEASE_STAGE_FUB_NAMES, cancelRefusal, fellThroughStageId, findLeasePipeline, fubStageId, isCancelMark, isIsoDay, leaseCancelled, leaseDealDescription, leaseDealMarker, leaseDealName, leaseStage, matchLease, wholeDollars,
  type CancelMark, type FubPipelineRef, type LeaseStage,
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
  /**
   * Takes one deal out. "deleted": it is gone (or was already). "refused": Follow Up Boss answered that it will
   * not delete it. Anything else (no answer, a server error) throws, so it is tried again later.
   */
  deleteDeal(dealId: string): Promise<"deleted" | "refused">;
}

async function fubCall(path: string, init: RequestInit = {}): Promise<Response> {
  const apiKey = process.env.FUB_API_KEY;
  if (!apiKey) throw new Error("Follow Up Boss is not connected on this site.");
  return fetch(`${FUB_API_URL}${path}`, { ...init, headers: { ...fubHeaders(apiKey), ...(init.headers ?? {}) }, signal: AbortSignal.timeout(FUB_TIMEOUT_MS) });
}
async function fub(path: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fubCall(path, init);
  if (!res.ok) throw new Error(`Follow Up Boss answered ${res.status}`);
  return res.json().catch(() => ({}));
}

/**
 * What an answer to "delete this deal" means. Gone already (404, 410) is as good as deleted. A plain "no"
 * (400, 403, 405, 409, 422) is a refusal: the deal is then moved to the pipeline's lost stage instead. A
 * sign-in problem, a busy server or anything else is not a refusal and is tried again. Exported for tests.
 */
export function deleteAnswer(status: number): "deleted" | "refused" | "retry" {
  if ((status >= 200 && status < 300) || status === 404 || status === 410) return "deleted";
  if ([400, 403, 405, 409, 422].includes(status)) return "refused";
  return "retry";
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
  async deleteDeal(dealId) {
    // Only ever a deal this site made for a lease: the id comes from the lease row, never from a browser.
    if (!/^\d{1,20}$/.test(dealId)) throw new Error("That is not a Follow Up Boss deal.");
    const res = await fubCall(`/deals/${dealId}`, { method: "DELETE" });
    const answer = deleteAnswer(res.status);
    if (answer === "retry") throw new Error(`Follow Up Boss answered ${res.status}`);
    return answer;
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
  if (leaseCancelled(lease)) return removeLeaseDeal(lease, agent, api, now);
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
    // After "fell through" deleted the deal, a lease that is put back gets a new deal; the deleted one is never looked for.
    if (!dealId && lease.fubAttempts > 0 && lease.fubStage !== "cancelled_deleted") {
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

/**
 * A lease that fell through: its deal is taken out of Follow Up Boss. Delete first. When Follow Up Boss says
 * no to the delete, the deal is moved to the one stage of the same pipeline that is named for lost deals, if
 * there is one; no stage and no pipeline is ever created. Only a deal this site made is touched (the id on the
 * lease row, or the one carrying this lease's marker line); the client's record is left exactly as it is.
 * Never throws; a failure is written on the lease and tried again.
 */
async function removeLeaseDeal(lease: ApartmentLease, agent: LeaseSyncAgent, api: LeaseFubApi, now: Date): Promise<LeaseSyncPatch> {
  const personId = lease.fubPersonId?.trim() || null;
  let dealId = lease.fubDealId?.trim() || null;
  const done = (mark: CancelMark, keptDealId: string | null): LeaseSyncPatch => ({ fubStatus: "synced", fubError: null, fubDealId: keptDealId, fubPersonId: personId, fubStage: mark, fubSyncedAt: now });
  const failed = (message: string): LeaseSyncPatch => ({ fubStatus: "failed", fubError: message.slice(0, 500), fubDealId: dealId, fubPersonId: personId, fubStage: lease.fubStage, fubSyncedAt: lease.fubSyncedAt });
  // Already out: asking again would do nothing, or worse, touch a deal someone made since.
  if (lease.fubStatus === "synced" && isCancelMark(lease.fubStage)) return done(lease.fubStage, lease.fubStage === "cancelled_moved" ? dealId : null);
  try {
    let pipeline: FubPipelineRef | null | undefined;
    const leasePipeline = async () => (pipeline === undefined ? (pipeline = findLeasePipeline(await api.pipelines())) : pipeline);
    if (!dealId && personId && lease.fubAttempts > 0) {
      // An earlier try may have made the deal and lost the answer: find it by this lease's own marker line.
      const found = await leasePipeline();
      const marker = leaseDealMarker(lease.id);
      const existing = found ? (await api.dealsForPerson(found.id, personId)).find((deal) => deal.description.includes(marker)) : undefined;
      if (existing) dealId = String(existing.id);
    }
    if (!dealId) return done("cancelled_none", null);
    if (await api.deleteDeal(dealId) === "deleted") { dealId = null; return done("cancelled_deleted", null); }
    const found = await leasePipeline();
    const lostStageId = found ? fellThroughStageId(found) : null;
    if (lostStageId === null) return failed("Follow Up Boss would not delete this lease's deal, and the pipeline has no stage for lost deals. Nothing was created there. It will be tried again.");
    await api.updateDeal(dealId, { ...dealBody(lease, agent), stageId: lostStageId });
    return done("cancelled_moved", dealId);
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

/**
 * "This lease fell through": marked here, then its deal is taken out of Follow Up Boss. Refused, with the
 * reason in plain words, on a lease that is paid or already marked. The lease itself is never deleted.
 */
export async function cancelLease(deps: LeaseDeps, id: number, byName: string | null): Promise<{ lease: ApartmentLease | null; refused: string | null }> {
  const row = await deps.store.get(id);
  if (!row) return { lease: null, refused: "That lease was not found." };
  const refused = cancelRefusal(row);
  if (refused) return { lease: row, refused };
  return { lease: await changeLease(deps, id, { cancelledAt: deps.now?.() ?? new Date(), cancelledByName: byName?.slice(0, 190) ?? null }), refused: null };
}

/** Takes "fell through" back. The lease is where it was; a deleted deal is made again, a moved one goes back to its stage. */
export async function restoreLease(deps: LeaseDeps, id: number): Promise<ApartmentLease | null> {
  const row = await deps.store.get(id);
  if (!row) return null;
  if (!leaseCancelled(row)) return row;
  return changeLease(deps, id, { cancelledAt: null, cancelledByName: null });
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
