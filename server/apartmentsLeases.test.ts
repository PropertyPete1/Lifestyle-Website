import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moneyBoard } from "../shared/apartmentsMoney";
import { moveReminders } from "../shared/apartmentsOffice";
import { brokerCsv, brokerMatches, brokerSummary, type BrokerLease } from "../shared/apartmentsBroker";
import type { ApartmentLease } from "../drizzle/schema";
import {
  LEASE_PIPELINE_NAME, LEASE_STAGES, LEASE_STAGE_FUB_NAMES, cancelRefusal, centsLabel, fellThroughStageId, findLeasePipeline, fubStageId, isBrokerEmail, leaseDealDescription, leaseDealMarker, leaseDealName, leaseMissing, leaseStage, matchLease, toCents,
  type FubPipelineRef, type LeaseFacts,
} from "../shared/apartmentsLeaseFlow";
import {
  cancelLease, changeLease, deleteAnswer, restoreLease, leaseFromDoc, leasesToRetry, liveLeaseFubApi, openLease, readPipeline, resetLeasePipelineCache, syncLease, syncLeaseDeal, LEASE_RETRY_BATCH,
  type DealBody, type LeaseChange, type LeaseDeps, type LeaseDocEvent, type LeaseFubApi, type LeaseInsert, type LeaseStore,
} from "./apartmentsLeases";

const NOW = new Date("2026-12-24T15:00:00Z");

/** Peter's pipeline as seen in Follow Up Boss on Dec 23, 2026. */
const PIPELINE: FubPipelineRef = { id: 6, name: "Lease Applications", stages: LEASE_STAGES.map((stage, index) => ({ id: 60 + index, name: LEASE_STAGE_FUB_NAMES[stage] })) };
const OTHERS: FubPipelineRef[] = [{ id: 1, name: "Buyers", stages: [{ id: 10, name: "Invoice Paid" }] }, { id: 4, name: "Residential Lease Listings", stages: [] }];
const stageId = (stage: (typeof LEASE_STAGES)[number]) => 60 + LEASE_STAGES.indexOf(stage);

function lease(over: Partial<ApartmentLease> = {}): ApartmentLease {
  return {
    id: 7, locatorTeamId: 3, communityId: 11, communityName: "Oak Park", clientName: "Jane Doe", clientEmail: "jane@example.com", clientPhone: "+12105551234", fubPersonId: "501", unit: "214B",
    moveInDate: null, rentCents: null, commissionCents: null, signedAt: NOW, confirmationSentAt: null, invoiceSentAt: null, invoiceNumber: null, paidAt: null, paidCents: null, enteredInQbAt: null, enteredInQbByName: null, cancelledAt: null, cancelledByName: null,
    fubDealId: null, fubStage: null, fubStatus: "pending", fubError: null, fubAttempts: 0, fubSyncedAt: null, createdAt: NOW, updatedAt: NOW, ...over,
  };
}

type Call = { op: string; args: unknown[] };
function fakeApi(over: Partial<LeaseFubApi> = {}, pipelines: FubPipelineRef[] = [...OTHERS, PIPELINE]) {
  const calls: Call[] = [];
  let nextDeal = 900;
  const api: LeaseFubApi = {
    pipelines: async () => { calls.push({ op: "pipelines", args: [] }); return pipelines; },
    findOrCreatePerson: async (input) => { calls.push({ op: "person", args: [input] }); return "777"; },
    dealsForPerson: async (pipelineId, personId) => { calls.push({ op: "deals", args: [pipelineId, personId] }); return []; },
    createDeal: async (body) => { calls.push({ op: "create", args: [body] }); nextDeal += 1; return String(nextDeal); },
    updateDeal: async (dealId, body) => { calls.push({ op: "update", args: [dealId, body] }); },
    deleteDeal: async (dealId) => { calls.push({ op: "delete", args: [dealId] }); return "deleted"; },
    ...over,
  };
  const wrapped = Object.fromEntries(Object.entries(api).map(([key, fn]) => [key, fn])) as unknown as LeaseFubApi;
  return { api: wrapped, calls, ops: () => calls.map((call) => call.op) };
}

function memoryStore(seed: ApartmentLease[] = []) {
  const rows = new Map(seed.map((row) => [row.id, row]));
  let nextId = Math.max(0, ...seed.map((row) => row.id)) + 1;
  const store: LeaseStore = {
    get: async (id) => rows.get(id) ?? null,
    forLocator: async (teamId) => [...rows.values()].filter((row) => row.locatorTeamId === teamId).sort((a, b) => b.id - a.id),
    insert: async (values: LeaseInsert) => { const id = nextId++; rows.set(id, lease({ ...values, id, fubPersonId: values.fubPersonId })); return id; },
    update: async (id, change: LeaseChange) => { const row = rows.get(id); if (row) rows.set(id, { ...row, ...change }); },
  };
  return { store, rows };
}
function deps(api: LeaseFubApi, seed: ApartmentLease[] = []): LeaseDeps & { rows: Map<number, ApartmentLease> } {
  const { store, rows } = memoryStore(seed);
  return { store, api, agentFor: async () => ({ name: "Trey Guess", fubUserId: "42" }), now: () => NOW, rows };
}

const facts = (over: Partial<LeaseFacts> = {}): LeaseFacts => ({ moveInDate: null, rentCents: null, commissionCents: null, confirmationSentAt: null, invoiceSentAt: null, paidAt: null, enteredInQbAt: null, ...over });

describe("the stage a lease is in", () => {
  it("walks Peter's six stages in order", () => {
    expect(leaseStage(facts())).toBe("approved");
    expect(leaseStage(facts({ confirmationSentAt: NOW }))).toBe("moved_in");
    expect(leaseStage(facts({ confirmationSentAt: NOW, moveInDate: "2027-01-05", rentCents: 180000, commissionCents: 180000 }))).toBe("ready_to_invoice");
    expect(leaseStage(facts({ confirmationSentAt: NOW, invoiceSentAt: NOW }))).toBe("invoice_out");
    expect(leaseStage(facts({ invoiceSentAt: NOW, paidAt: NOW }))).toBe("paid");
    expect(leaseStage(facts({ paidAt: NOW, enteredInQbAt: NOW }))).toBe("entered_qb");
  });

  it("is ready to invoice only after the move-in, and only with rent, commission and move-in date all on file", () => {
    const full = { moveInDate: "2027-01-05", rentCents: 180000, commissionCents: 135000 };
    // All three filled in but no lease confirmation sent yet: still just signed.
    expect(leaseStage(facts(full))).toBe("approved");
    for (const missing of ["moveInDate", "rentCents", "commissionCents"] as const) expect(leaseStage(facts({ ...full, [missing]: null, confirmationSentAt: NOW }))).toBe("moved_in");
    expect(leaseStage(facts({ ...full, moveInDate: "soon", confirmationSentAt: NOW }))).toBe("moved_in");
    expect(leaseMissing({ moveInDate: null, rentCents: 180000, commissionCents: 0 })).toEqual(["commission", "move-in date"]);
  });

  it("never counts a lease as in QuickBooks while it is unpaid", () => {
    expect(leaseStage(facts({ invoiceSentAt: NOW, enteredInQbAt: NOW }))).toBe("invoice_out");
  });
});

describe("finding the pipeline and stages by name", () => {
  it("picks Lease Applications among the others, whatever its id", () => {
    expect(findLeasePipeline([...OTHERS, PIPELINE])?.id).toBe(6);
    expect(findLeasePipeline([{ ...PIPELINE, id: 31, name: " lease  applications " }])?.id).toBe(31);
    expect(findLeasePipeline(OTHERS)).toBeNull();
    // "Residential Lease Listings" is a different pipeline and must never be used.
    expect(findLeasePipeline([OTHERS[1]])).toBeNull();
  });

  it("matches a stage on its exact name, ignoring spaces and dashes, and never on a near match", () => {
    for (const stage of LEASE_STAGES) expect(fubStageId(PIPELINE, stage)).toBe(stageId(stage));
    const respaced: FubPipelineRef = { ...PIPELINE, stages: [{ id: 99, name: "Invoice outstanding – Tenant Moved-In" }] };
    expect(fubStageId(respaced, "invoice_out")).toBe(99);
    expect(fubStageId({ ...PIPELINE, stages: [{ id: 5, name: "Invoice Paid (old)" }] }, "paid")).toBeNull();
  });

  it("reads a pipeline as Follow Up Boss returns it and drops rows it cannot read", () => {
    expect(readPipeline({ id: "6", name: "Lease Applications", stages: [{ id: 60, name: "Invoice Paid", orderWeight: 1 }, { name: "no id" }, null] })).toEqual({ id: 6, name: "Lease Applications", stages: [{ id: 60, name: "Invoice Paid" }] });
    expect(readPipeline({ id: 6 })).toBeNull();
    expect(readPipeline({ id: 6, name: "No stages" })).toEqual({ id: 6, name: "No stages", stages: [] });
  });
});

describe("money and names", () => {
  it("reads dollars as cents", () => {
    expect(toCents("$1,800.50")).toBe(180050);
    expect(toCents(1350)).toBe(135000);
    for (const bad of ["", "  ", "0", "-5", "abc", null, undefined]) expect(toCents(bad)).toBeNull();
    expect(centsLabel(180000)).toBe("$1,800");
    expect(centsLabel(180050)).toBe("$1,800.50");
  });

  it("names the deal after the client, the community and the unit, and marks it as ours", () => {
    expect(leaseDealName({ clientName: " Jane Doe ", communityName: "Oak Park", unit: "214B" })).toBe("Jane Doe - Oak Park #214B");
    expect(leaseDealName({ clientName: "Jane Doe", communityName: "Oak Park", unit: null })).toBe("Jane Doe - Oak Park");
    const text = leaseDealDescription({ ...lease({ moveInDate: "2027-01-05", rentCents: 180000, commissionCents: 135000, invoiceNumber: "LDR-TG-0004" }), locatorName: "Trey Guess" });
    expect(text).toContain("Move-in: 2027-01-05");
    expect(text).toContain("Monthly rent: $1,800");
    expect(text).toContain("Commission: $1,350");
    expect(text).toContain("Invoice: LDR-TG-0004");
    expect(text).toContain(leaseDealMarker(7));
  });

  it("knows the broker by Steven's address only", () => {
    expect(isBrokerEmail(" Steven@LifestyleDesignRealty.com ")).toBe(true);
    expect(isBrokerEmail("peter@lifestyledesignrealty.com")).toBe(false);
    expect(isBrokerEmail(null)).toBe(false);
  });
});

describe("matching a leasing document to its lease", () => {
  const rows = [
    { id: 1, fubPersonId: "501", clientName: "Jane Doe", communityId: 11, communityName: "Oak Park", paidAt: NOW },
    { id: 2, fubPersonId: "501", clientName: "Jane Doe", communityId: 11, communityName: "Oak Park", paidAt: null },
    { id: 3, fubPersonId: "502", clientName: "Jane Doe", communityId: 11, communityName: "Oak Park", paidAt: null },
    { id: 4, fubPersonId: null, clientName: "Sam Lee", communityId: null, communityName: "The Rim", paidAt: null },
  ];
  it("finds the open lease for the same person at the same community", () => {
    expect(matchLease(rows, { fubPersonId: "501", clientName: "Jane Doe", communityId: 11, communityName: "Oak Park" })?.id).toBe(2);
  });
  it("tells two people with the same name apart by their Follow Up Boss id", () => {
    expect(matchLease(rows, { fubPersonId: "502", clientName: "Jane Doe", communityId: 11, communityName: "Oak Park" })?.id).toBe(3);
    expect(matchLease(rows, { fubPersonId: "999", clientName: "Jane Doe", communityId: 11, communityName: "Oak Park" })).toBeNull();
  });
  it("falls back to the name, and to the community's name when it was typed in", () => {
    expect(matchLease(rows, { fubPersonId: null, clientName: "sam  lee", communityId: null, communityName: "the rim" })?.id).toBe(4);
    expect(matchLease(rows, { fubPersonId: null, clientName: "Sam Lee", communityId: null, communityName: "Oak Park" })).toBeNull();
    expect(matchLease(rows, { fubPersonId: null, clientName: "", communityId: 11, communityName: "Oak Park" })).toBeNull();
  });
});

describe("putting the deal where the lease is", () => {
  it("makes the deal in 'Application Approved - Not moved in yet' with the client, the agent and the lease details", async () => {
    const { api, calls, ops } = fakeApi();
    const patch = await syncLeaseDeal(lease({ moveInDate: "2027-01-05", rentCents: 180000, commissionCents: 135049 }), { name: "Trey Guess", fubUserId: "42" }, api, NOW);
    expect(ops()).toEqual(["pipelines", "create"]);
    const body = calls[1].args[0] as DealBody;
    expect(body).toMatchObject({ name: "Jane Doe - Oak Park #214B", stageId: stageId("approved"), peopleIds: [501], userIds: [42], price: 1800, commissionValue: 1350, projectedCloseDate: "2027-01-05" });
    expect(body.description).toContain(leaseDealMarker(7));
    expect(patch).toEqual({ fubStatus: "synced", fubError: null, fubDealId: "901", fubPersonId: "501", fubStage: "approved", fubSyncedAt: NOW });
  });

  it("never creates a pipeline or a deal when Lease Applications is not there", async () => {
    const { api, ops } = fakeApi({}, OTHERS);
    const patch = await syncLeaseDeal(lease(), { name: "Trey", fubUserId: "42" }, api, NOW);
    expect(ops()).toEqual(["pipelines"]);
    expect(patch.fubStatus).toBe("failed");
    expect(patch.fubError).toContain(LEASE_PIPELINE_NAME);
    expect(patch.fubDealId).toBeNull();
  });

  it("stops, naming the stage, when the pipeline has no stage by that name", async () => {
    const { api, ops } = fakeApi({}, [{ ...PIPELINE, stages: PIPELINE.stages.filter((stage) => stage.name !== LEASE_STAGE_FUB_NAMES.moved_in) }]);
    const patch = await syncLeaseDeal(lease({ confirmationSentAt: NOW, fubDealId: "901", fubStage: "approved" }), { name: "Trey", fubUserId: "42" }, api, NOW);
    expect(ops()).toEqual(["pipelines"]);
    expect(patch).toMatchObject({ fubStatus: "failed", fubDealId: "901", fubStage: "approved" });
    expect(patch.fubError).toContain("Lease Complete - Tenant Moved In");
  });

  it("moves an existing deal to the new stage", async () => {
    const { api, calls, ops } = fakeApi();
    const patch = await syncLeaseDeal(lease({ confirmationSentAt: NOW, fubDealId: "901", fubStage: "approved", fubAttempts: 1 }), { name: "Trey", fubUserId: "42" }, api, NOW);
    expect(ops()).toEqual(["pipelines", "update"]);
    expect(calls[1].args[0]).toBe("901");
    expect((calls[1].args[1] as DealBody).stageId).toBe(stageId("moved_in"));
    expect(patch).toMatchObject({ fubStatus: "synced", fubStage: "moved_in", fubDealId: "901" });
  });

  it("leaves the stage alone when ours did not change, so a deal moved by hand in Follow Up Boss is not pulled back", async () => {
    const { api, calls } = fakeApi();
    await syncLeaseDeal(lease({ unit: "300", fubDealId: "901", fubStage: "approved", fubAttempts: 1 }), { name: "Trey", fubUserId: "42" }, api, NOW);
    const body = calls[1].args[1] as DealBody;
    expect(body.stageId).toBeUndefined();
    expect(body.name).toBe("Jane Doe - Oak Park #300");
    // An update never touches who is on the deal.
    expect(body.peopleIds).toBeUndefined();
    expect(body.userIds).toBeUndefined();
  });

  it("adds a client who is not in Follow Up Boss yet, under the agent, and keeps them if the deal then fails", async () => {
    const { api, calls, ops } = fakeApi({ createDeal: async () => { throw new Error("Follow Up Boss answered 500"); } });
    const patch = await syncLeaseDeal(lease({ fubPersonId: null }), { name: "Trey", fubUserId: "42" }, api, NOW);
    expect(ops()).toEqual(["pipelines", "person"]);
    expect(calls[1].args[0]).toEqual({ name: "Jane Doe", email: "jane@example.com", phone: "+12105551234", assignedUserId: "42" });
    expect(patch).toMatchObject({ fubStatus: "failed", fubError: "Follow Up Boss answered 500", fubPersonId: "777", fubDealId: null });
  });

  it("asks for a phone or email rather than adding a nameless contact", async () => {
    const { api, ops } = fakeApi();
    const patch = await syncLeaseDeal(lease({ fubPersonId: null, clientPhone: null, clientEmail: " " }), { name: "Trey", fubUserId: "42" }, api, NOW);
    expect(ops()).toEqual(["pipelines"]);
    expect(patch.fubStatus).toBe("failed");
    expect(patch.fubError).toMatch(/phone or email/);
  });

  it("on a retry, adopts the deal an earlier try made instead of making a second one", async () => {
    const { api, ops } = fakeApi({ dealsForPerson: async () => [{ id: 88, description: "someone else's deal" }, { id: 912, description: `Apartment lease\n${leaseDealMarker(7)}` }] });
    const patch = await syncLeaseDeal(lease({ fubAttempts: 1, fubStatus: "failed" }), { name: "Trey", fubUserId: "42" }, api, NOW);
    expect(ops()).toEqual(["pipelines", "update"]);
    expect(patch).toMatchObject({ fubStatus: "synced", fubDealId: "912" });
  });

  it("on a retry with no deal of ours there, makes it", async () => {
    const { api, ops } = fakeApi({ dealsForPerson: async () => [{ id: 88, description: leaseDealMarker(70) }] });
    const patch = await syncLeaseDeal(lease({ fubAttempts: 2, fubStatus: "failed" }), { name: "Trey", fubUserId: null }, api, NOW);
    expect(ops()).toEqual(["pipelines", "create"]);
    expect(patch.fubDealId).toBe("901");
  });

  it("makes the deal with no users rather than a wrong one when the agent is not linked", async () => {
    const { api, calls } = fakeApi();
    await syncLeaseDeal(lease(), { name: "New Agent", fubUserId: null }, api, NOW);
    expect((calls[1].args[0] as DealBody).userIds).toEqual([]);
  });

  it("reports Follow Up Boss being down without throwing", async () => {
    const { api } = fakeApi({ pipelines: async () => { throw new Error("Follow Up Boss answered 503"); } });
    await expect(syncLeaseDeal(lease(), { name: "Trey", fubUserId: "42" }, api, NOW)).resolves.toMatchObject({ fubStatus: "failed", fubError: "Follow Up Boss answered 503" });
  });
});

describe("a lease from signing to QuickBooks", () => {
  const doc = (over: Partial<LeaseDocEvent> = {}): LeaseDocEvent => ({
    kind: "lease_confirmation", locatorTeamId: 3, sent: true, client: { id: "501", name: "Jane Doe", email: "jane@example.com", phone: "(210) 555-1234" }, communityId: 11, communityName: "Oak Park",
    unit: "214B", moveInDate: "", rentCents: null, commissionCents: null, invoiceNumber: null, ...over,
  });

  it("moves the deal one stage at a time and the agent never opens Follow Up Boss", async () => {
    const { api, calls } = fakeApi();
    const d = deps(api);
    const stagesSent = () => calls.filter((call) => call.op === "create" || call.op === "update").map((call) => ((call.op === "create" ? call.args[0] : call.args[1]) as DealBody).stageId);

    const opened = await openLease(d, { locatorTeamId: 3, communityId: 11, communityName: "Oak Park", clientName: "Jane Doe", clientEmail: null, clientPhone: null, fubPersonId: "501", unit: null, moveInDate: null, rentCents: null, commissionCents: null });
    expect(opened).toMatchObject({ fubStatus: "synced", fubStage: "approved", fubDealId: "901", fubAttempts: 1 });

    // The lease confirmation is emailed with blanks for the office to fill in: the client has moved in.
    const movedIn = await leaseFromDoc(d, doc());
    expect(movedIn).toMatchObject({ id: opened.id, fubStage: "moved_in", unit: "214B" });
    expect(movedIn?.confirmationSentAt).toEqual(NOW);

    // The office sends it back and the agent completes it (saved, not sent again): ready to invoice.
    const ready = await leaseFromDoc(d, doc({ sent: false, moveInDate: "2027-01-05", rentCents: 180000, commissionCents: 135000 }));
    expect(ready).toMatchObject({ fubStage: "ready_to_invoice", rentCents: 180000, commissionCents: 135000, moveInDate: "2027-01-05" });

    const invoiced = await leaseFromDoc(d, doc({ kind: "apartment_invoice", moveInDate: "2027-01-05", rentCents: 180000, commissionCents: 135000, invoiceNumber: "LDR-TG-0004" }));
    expect(invoiced).toMatchObject({ fubStage: "invoice_out", invoiceNumber: "LDR-TG-0004" });

    const paid = await changeLease(d, opened.id, { paidAt: NOW, paidCents: 135000 });
    expect(paid?.fubStage).toBe("paid");
    const booked = await changeLease(d, opened.id, { enteredInQbAt: NOW, enteredInQbByName: "Steven Van Orden" });
    expect(booked?.fubStage).toBe("entered_qb");

    expect(stagesSent()).toEqual(["approved", "moved_in", "ready_to_invoice", "invoice_out", "paid", "entered_qb"].map((stage) => stageId(stage as (typeof LEASE_STAGES)[number])));
    // One deal the whole way, in one pipeline, and no second lease row.
    expect(calls.filter((call) => call.op === "create")).toHaveLength(1);
    expect(d.rows.size).toBe(1);
  });

  it("opens the lease itself when the first thing the agent does is email the lease confirmation", async () => {
    const { api, calls } = fakeApi();
    const d = deps(api);
    const row = await leaseFromDoc(d, doc({ client: { id: null, name: "Sam Lee", email: "", phone: "210-555-9999" }, communityId: null, communityName: "The Rim" }));
    expect(row).toMatchObject({ clientName: "Sam Lee", communityName: "The Rim", clientPhone: "210-555-9999", fubPersonId: "777", fubStage: "moved_in", fubStatus: "synced" });
    expect((calls.find((call) => call.op === "create")!.args[0] as DealBody).stageId).toBe(stageId("moved_in"));
  });

  it("does nothing for a document that was only saved and has no lease yet", async () => {
    const { api, ops } = fakeApi();
    const d = deps(api);
    expect(await leaseFromDoc(d, doc({ sent: false }))).toBeNull();
    expect(await leaseFromDoc(d, doc({ client: { id: null, name: " ", email: "", phone: "" } }))).toBeNull();
    expect(d.rows.size).toBe(0);
    expect(ops()).toEqual([]);
  });

  it("does not blank a detail the lease already has, and does not call Follow Up Boss when nothing changed", async () => {
    const { api, ops } = fakeApi();
    const d = deps(api, [lease({ confirmationSentAt: NOW, rentCents: 180000, moveInDate: "2027-01-05", fubDealId: "901", fubStage: "moved_in", fubStatus: "synced", fubAttempts: 1 })]);
    const row = await leaseFromDoc(d, doc({ sent: false, rentCents: null, moveInDate: "" }));
    expect(row).toMatchObject({ rentCents: 180000, moveInDate: "2027-01-05" });
    expect(ops()).toEqual([]);
    // Sending the same confirmation a second time keeps the first move-in time.
    const earlier = new Date("2026-12-20T15:00:00Z");
    d.rows.set(7, { ...d.rows.get(7)!, confirmationSentAt: earlier });
    await leaseFromDoc(d, doc());
    expect(d.rows.get(7)!.confirmationSentAt).toEqual(earlier);
  });

  it("keeps the lease when Follow Up Boss is down, and catches up on the next try", async () => {
    let down = true;
    const { api } = fakeApi({ pipelines: async () => { if (down) throw new Error("Follow Up Boss answered 503"); return [PIPELINE]; } });
    const d = deps(api);
    const opened = await openLease(d, { locatorTeamId: 3, communityId: null, communityName: "Oak Park", clientName: "Jane Doe", clientEmail: null, clientPhone: null, fubPersonId: "501", unit: null, moveInDate: null, rentCents: null, commissionCents: null });
    expect(opened).toMatchObject({ fubStatus: "failed", fubDealId: null, fubAttempts: 1 });
    await changeLease(d, opened.id, { confirmationSentAt: NOW });
    down = false;
    const caughtUp = await syncLease(d, opened.id);
    // Straight to where the lease is now, not where it was when Follow Up Boss went down.
    expect(caughtUp).toMatchObject({ fubStatus: "synced", fubStage: "moved_in", fubDealId: "901", fubAttempts: 3 });
    expect(await syncLease(d, 999)).toBeNull();
  });

  it("retries a few failed leases at a time, not ones just touched or tried too often", () => {
    const old = new Date(NOW.getTime() - 10 * 60_000);
    const rows = [
      lease({ id: 1, fubStatus: "synced", updatedAt: old }),
      lease({ id: 2, fubStatus: "failed", updatedAt: NOW }),
      lease({ id: 3, fubStatus: "failed", updatedAt: old, fubAttempts: 12 }),
      ...[4, 5, 6, 7].map((id) => lease({ id, fubStatus: id === 5 ? "pending" : "failed", updatedAt: old })),
    ];
    expect(leasesToRetry(rows, NOW)).toEqual([4, 5, 6]);
    expect(LEASE_RETRY_BATCH).toBe(3);
  });
});

describe("the calls the site makes to Follow Up Boss", () => {
  const requests: Array<{ url: string; method: string; body: unknown; auth: string | null }> = [];
  const answer = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
  beforeEach(() => {
    requests.length = 0;
    resetLeasePipelineCache();
    vi.stubEnv("FUB_API_KEY", "test-key-not-real");
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      requests.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null, auth: (init.headers as Record<string, string>).Authorization ?? null });
      if (url.includes("/pipelines/6")) return answer({ id: 6, name: "Lease Applications", stages: PIPELINE.stages });
      if (url.includes("/pipelines")) return answer({ pipelines: [{ id: 1, name: "Buyers", stages: [{ id: 10, name: "New" }] }, { id: 6, name: "Lease Applications" }] });
      if (url.includes("/people")) return answer({ id: 321, firstName: "Jane" });
      if (url.includes("/deals") && (init.method ?? "GET") === "GET") return answer({ deals: [{ id: 5, description: "x" }, { name: "no id" }] });
      if (url.endsWith("/deals")) return answer({ id: 444 });
      return answer({});
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("only reads pipelines, fills in the lease pipeline's stages, and asks once in five minutes", async () => {
    const rows = await liveLeaseFubApi.pipelines();
    expect(findLeasePipeline(rows)?.stages).toHaveLength(6);
    await liveLeaseFubApi.pipelines();
    expect(requests.map((request) => `${request.method} ${request.url.replace("https://api.followupboss.com/v1", "")}`)).toEqual(["GET /pipelines?limit=100", "GET /pipelines/6"]);
    expect(requests.every((request) => request.auth?.startsWith("Basic "))).toBe(true);
  });

  it("adds a client with POST /people (no action plan, no lead alert), never as a new-lead event", async () => {
    expect(await liveLeaseFubApi.findOrCreatePerson({ name: "Jane Van Doe", email: "jane@example.com", phone: null, assignedUserId: "42" })).toBe("321");
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://api.followupboss.com/v1/people?deduplicate=true");
    expect(requests[0].body).toEqual({ firstName: "Jane", lastName: "Van Doe", emails: [{ value: "jane@example.com" }], tags: ["Apartment Lease"], source: "Lifestyle Design Locators", assignedUserId: 42 });
    expect(requests.some((request) => request.url.includes("/events"))).toBe(false);
  });

  it("creates, updates and lists deals", async () => {
    expect(await liveLeaseFubApi.createDeal({ name: "Jane Doe - Oak Park", description: "d", stageId: 60 })).toBe("444");
    await liveLeaseFubApi.updateDeal("444", { name: "Jane Doe - Oak Park", description: "d", stageId: 61 });
    expect(await liveLeaseFubApi.dealsForPerson(6, "321")).toEqual([{ id: 5, description: "x" }]);
    expect(requests.map((request) => `${request.method} ${request.url.replace("https://api.followupboss.com/v1", "")}`)).toEqual(["POST /deals", "PUT /deals/444", "GET /deals?pipelineId=6&personId=321&limit=100"]);
    expect(requests[1].body).toMatchObject({ stageId: 61 });
  });

  it("says so plainly when the site has no Follow Up Boss connection, and on an error answer", async () => {
    vi.stubEnv("FUB_API_KEY", "");
    await expect(liveLeaseFubApi.createDeal({ name: "n", description: "d" })).rejects.toThrow("Follow Up Boss is not connected on this site.");
    expect(requests).toHaveLength(0);
    vi.stubEnv("FUB_API_KEY", "test-key-not-real");
    vi.stubGlobal("fetch", vi.fn(async () => answer({ errorMessage: "nope" }, 401)));
    await expect(liveLeaseFubApi.createDeal({ name: "n", description: "d" })).rejects.toThrow("Follow Up Boss answered 401");
  });
});

/* ── "This lease fell through" (queue item 17, Dec 28, 2026) ───────── */

describe("a lease that fell through", () => {
  const withLost: FubPipelineRef = { ...PIPELINE, stages: [...PIPELINE.stages, { id: 99, name: "Lost - Did Not Lease" }] };
  const synced = (over: Partial<ApartmentLease> = {}) => lease({ fubDealId: "901", fubStage: "approved", fubStatus: "synced", fubAttempts: 1, fubSyncedAt: NOW, ...over });

  it("deletes the deal this site made, keeps the lease, and touches nothing else in Follow Up Boss", async () => {
    const { api, calls, ops } = fakeApi();
    const d = deps(api, [synced()]);
    const result = await cancelLease(d, 7, "Trey Guess");
    expect(result.refused).toBeNull();
    expect(result.lease).toMatchObject({ cancelledAt: NOW, cancelledByName: "Trey Guess", fubStatus: "synced", fubStage: "cancelled_deleted", fubDealId: null, fubPersonId: "501", fubError: null });
    // One call: the delete, for the id on the lease row. No person is changed, nothing is made, no pipeline is even read.
    expect(ops()).toEqual(["delete"]);
    expect(calls[0].args).toEqual(["901"]);
    expect(d.rows.has(7)).toBe(true);
  });

  it("when Follow Up Boss refuses the delete, moves the deal to the pipeline's own lost stage, found by name", async () => {
    const { api, calls, ops } = fakeApi({ deleteDeal: async () => "refused" }, [...OTHERS, withLost]);
    const d = deps(api, [synced()]);
    const { lease: after } = await cancelLease(d, 7, "Trey Guess");
    expect(after).toMatchObject({ fubStatus: "synced", fubStage: "cancelled_moved", fubDealId: "901" });
    expect(ops()).toEqual(["pipelines", "update"]);
    expect(calls[1].args[0]).toBe("901");
    expect(calls[1].args[1]).toMatchObject({ stageId: 99 });
  });

  it("refused and no lost stage: nothing is created, the lease says why, and it is tried again", async () => {
    const { api, ops } = fakeApi({ deleteDeal: async () => "refused" });
    const d = deps(api, [synced()]);
    const { lease: after } = await cancelLease(d, 7, "Trey Guess");
    expect(after).toMatchObject({ fubStatus: "failed", fubDealId: "901", fubStage: "approved" });
    expect(after?.cancelledAt).toEqual(NOW);
    expect(after?.fubError).toMatch(/would not delete.*Nothing was created/);
    expect(ops()).not.toContain("create");
    expect(ops()).not.toContain("update");
    expect(leasesToRetry([{ ...after!, updatedAt: new Date(NOW.getTime() - 120_000) }], NOW)).toEqual([7]);
  });

  it("Follow Up Boss down: the lease is still marked here and the delete is tried again later, then is not asked twice", async () => {
    let up = false;
    const { api, ops } = fakeApi({ deleteDeal: async () => { if (!up) throw new Error("Follow Up Boss answered 503"); return "deleted"; } });
    const d = deps(api, [synced()]);
    expect((await cancelLease(d, 7, null)).lease).toMatchObject({ cancelledAt: NOW, fubStatus: "failed", fubDealId: "901", fubError: "Follow Up Boss answered 503" });
    up = true;
    expect(await syncLease(d, 7)).toMatchObject({ fubStatus: "synced", fubStage: "cancelled_deleted", fubDealId: null });
    const before = ops().length;
    await syncLease(d, 7);
    expect(ops()).toHaveLength(before);
  });

  it("a lease that never reached Follow Up Boss has nothing to take out; one whose deal was made by a lost answer is found by its marker", async () => {
    const none = fakeApi();
    expect((await cancelLease(deps(none.api, [lease({ fubPersonId: null })]), 7, null)).lease).toMatchObject({ fubStatus: "synced", fubStage: "cancelled_none" });
    expect(none.ops()).toEqual([]);
    const lost = fakeApi({ dealsForPerson: async () => [{ id: 88, description: "someone else's deal" }, { id: 912, description: leaseDealMarker(7) }] });
    const d = deps(lost.api, [lease({ fubStatus: "failed", fubAttempts: 2 })]);
    expect((await cancelLease(d, 7, null)).lease).toMatchObject({ fubStage: "cancelled_deleted", fubDealId: null });
    // Only the deal carrying this lease's own marker is deleted, never the client's other deal.
    expect(lost.calls.filter((call) => call.op === "delete").map((call) => call.args[0])).toEqual(["912"]);
  });

  it("is refused on a paid lease and on one already marked; nothing is called", async () => {
    const { api, ops } = fakeApi();
    const paid = await cancelLease(deps(api, [synced({ paidAt: NOW })]), 7, null);
    expect(paid.refused).toMatch(/paid/);
    expect(paid.lease?.cancelledAt).toBeNull();
    expect((await cancelLease(deps(api, [synced({ cancelledAt: NOW })]), 7, null)).refused).toMatch(/already/);
    expect((await cancelLease(deps(api), 7, null)).refused).toMatch(/not found/);
    expect(ops()).toEqual([]);
    expect(cancelRefusal(facts())).toBeNull();
  });

  it("put back: a deleted deal is made again (never an old one adopted), a moved deal goes back to its stage", async () => {
    const a = fakeApi({ dealsForPerson: async () => [{ id: 901, description: leaseDealMarker(7) }] });
    const d = deps(a.api, [synced({ confirmationSentAt: NOW })]);
    await cancelLease(d, 7, null);
    const back = await restoreLease(d, 7);
    expect(back).toMatchObject({ cancelledAt: null, cancelledByName: null, fubStatus: "synced", fubStage: "moved_in", fubDealId: "901" });
    expect(a.ops()).toEqual(["delete", "pipelines", "create"]);
    expect(a.calls[2].args[0]).toMatchObject({ stageId: stageId("moved_in"), peopleIds: [501] });

    const b = fakeApi({ deleteDeal: async () => "refused" }, [...OTHERS, withLost]);
    const e = deps(b.api, [synced()]);
    await cancelLease(e, 7, null);
    expect(await restoreLease(e, 7)).toMatchObject({ cancelledAt: null, fubStage: "approved", fubDealId: "901" });
    expect(b.calls[b.calls.length - 1]).toMatchObject({ op: "update", args: ["901", { stageId: stageId("approved") }] });
    // Putting back a lease that is not cancelled does nothing.
    const before = b.ops().length;
    await restoreLease(e, 7);
    expect(b.ops()).toHaveLength(before);
  });

  it("picks a lost stage only when the name says so plainly, never one of our six, never a guess between two", () => {
    const pipe = (...names: string[]): FubPipelineRef => ({ ...PIPELINE, stages: [...PIPELINE.stages, ...names.map((name, index) => ({ id: 200 + index, name }))] });
    expect(fellThroughStageId(PIPELINE)).toBeNull();
    for (const name of ["Lost", "Fell Through", "Cancelled", "Canceled - no lease", "Dead Deal", "Application Denied", "Did Not Lease"]) expect([name, fellThroughStageId(pipe(name))]).toEqual([name, 200]);
    for (const name of ["Closed", "On hold", "Archive", "Lostwood Apartments"]) expect([name, fellThroughStageId(pipe(name))]).toEqual([name, null]);
    expect(fellThroughStageId(pipe("Lost", "Cancelled"))).toBeNull();
  });

  it("reads Follow Up Boss's answer to a delete: gone is done, a plain no is a refusal, anything else is tried again", () => {
    for (const status of [200, 204, 404, 410]) expect([status, deleteAnswer(status)]).toEqual([status, "deleted"]);
    for (const status of [400, 403, 405, 409, 422]) expect([status, deleteAnswer(status)]).toEqual([status, "refused"]);
    for (const status of [401, 429, 500, 503]) expect([status, deleteAnswer(status)]).toEqual([status, "retry"]);
  });

  it("the real call is DELETE /deals/<id> for a plain number only", async () => {
    vi.stubEnv("FUB_API_KEY", "test-key-not-real");
    const seen: string[] = [];
    let status = 200;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { seen.push(`${init?.method} ${url}`); return new Response("{}", { status }); }));
    expect(await liveLeaseFubApi.deleteDeal("901")).toBe("deleted");
    status = 403; expect(await liveLeaseFubApi.deleteDeal("901")).toBe("refused");
    status = 500; await expect(liveLeaseFubApi.deleteDeal("901")).rejects.toThrow("Follow Up Boss answered 500");
    await expect(liveLeaseFubApi.deleteDeal("901/../people/5")).rejects.toThrow("not a Follow Up Boss deal");
    expect(seen).toEqual(Array(3).fill("DELETE https://api.followupboss.com/v1/deals/901"));
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
  });

  it("is out of the money board, the move reminders, the Books totals, and a later document never reopens it", () => {
    const row = { ...facts({ confirmationSentAt: NOW, invoiceSentAt: NOW, moveInDate: "2026-12-30", rentCents: 180000, commissionCents: 135000 }), paidCents: null };
    expect(moneyBoard([row], NOW).owedCents).toBe(135000);
    expect(moneyBoard([{ ...row, cancelledAt: NOW }], NOW)).toMatchObject({ ready: 0, owed: 0, overdue: 0, paidThisMonth: 0, owedCents: 0 });

    const waiting = { id: 1, clientName: "Jane Doe", clientPhone: "+12105551234", communityName: "Oak Park", moveInDate: "2026-12-30", confirmationSentAt: null, invoiceSentAt: null, paidAt: null };
    const lead = { id: 5, name: "Jane Doe", phoneE164: "+12105551234", createdAt: NOW, moveInDate: "2026-12-30" };
    expect(moveReminders({ leases: [waiting], leads: [lead], now: NOW })).toMatchObject({ leases: [{ kind: "move_soon" }], leads: [] });
    // Fell through: no lease reminder, and the person is a lead looking for a place again.
    expect(moveReminders({ leases: [{ ...waiting, cancelledAt: NOW }], leads: [lead], now: NOW })).toMatchObject({ leases: [], leads: [{ kind: "lead_move" }] });

    const book = (over: Partial<BrokerLease>): BrokerLease => ({ ...row, id: 1, locatorId: 3, locatorName: "Trey Guess", clientName: "Jane Doe", communityName: "Oak Park", unit: null, invoiceNumber: "LDR-TG-0001", signedAt: NOW, ...over });
    const fell = book({ id: 2, cancelledAt: NOW });
    expect(brokerSummary([book({}), fell], NOW).total).toMatchObject({ leases: 1, open: 1, board: { owed: 1, owedCents: 135000 } });
    expect((["all", "owed", "overdue", "ready", "paid", "not_in_qb"] as const).map((filter) => brokerMatches(fell, filter, NOW))).toEqual(Array(6).fill(false));
    expect(brokerMatches(fell, "fell_through", NOW)).toBe(true);
    expect(brokerMatches(book({}), "fell_through", NOW)).toBe(false);
    expect(brokerCsv([fell], NOW)).toContain(",Fell through,");

    const rows = [{ id: 1, fubPersonId: "501", clientName: "Jane Doe", communityId: 11, communityName: "Oak Park", paidAt: null, cancelledAt: NOW }];
    expect(matchLease(rows, { fubPersonId: "501", clientName: "Jane Doe", communityId: 11, communityName: "Oak Park" })).toBeNull();
  });

  it("the team's routes lock a cancelled lease, and the outside agent's side never calls Follow Up Boss", () => {
    const router = readFileSync(new URL("./apartmentsRouter.ts", import.meta.url), "utf8");
    expect(router.match(/mustNotBeCancelled\(row\);/g)).toHaveLength(3);
    expect(router).toMatch(/leaseFellThrough: publicProcedure[\s\S]{0,400}leaseForChange\(db, ctx\.req, input\.id\)/);
    const office = readFileSync(new URL("./apartmentsSubscriberOffice.ts", import.meta.url), "utf8");
    const own = office.slice(office.indexOf("export async function fellThroughOfficeLease"));
    expect(own).toContain("ownLease(deps, sub, input.id)");
    expect(office).not.toMatch(/followupboss\.com|deleteDeal|apartmentsLeases"/);
    // Nothing in the lease code deletes a person, and only one place deletes a deal.
    const leases = readFileSync(new URL("./apartmentsLeases.ts", import.meta.url), "utf8");
    expect(leases.match(/method: "DELETE"/g)).toHaveLength(1);
    expect(leases).not.toMatch(/\/people\/\$\{|DELETE.*people/);
  });
});
