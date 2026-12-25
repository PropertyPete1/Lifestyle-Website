import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApartmentLease } from "../drizzle/schema";
import {
  LEASE_PIPELINE_NAME, LEASE_STAGES, LEASE_STAGE_FUB_NAMES, centsLabel, findLeasePipeline, fubStageId, isBrokerEmail, leaseDealDescription, leaseDealMarker, leaseDealName, leaseMissing, leaseStage, matchLease, toCents,
  type FubPipelineRef, type LeaseFacts,
} from "../shared/apartmentsLeaseFlow";
import {
  changeLease, leaseFromDoc, leasesToRetry, liveLeaseFubApi, openLease, readPipeline, resetLeasePipelineCache, syncLease, syncLeaseDeal, LEASE_RETRY_BATCH,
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
    moveInDate: null, rentCents: null, commissionCents: null, signedAt: NOW, confirmationSentAt: null, invoiceSentAt: null, invoiceNumber: null, paidAt: null, paidCents: null, enteredInQbAt: null, enteredInQbByName: null,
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
