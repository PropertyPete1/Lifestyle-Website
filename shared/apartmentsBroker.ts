import { LEASE_CANCELLED_LABEL, LEASE_PIPELINE_NAME, LEASE_STAGES, LEASE_STAGE_FUB_NAMES, LEASE_STAGE_LABELS, findLeasePipeline, fubStageId, leaseStage, type FubPipelineRef, type LeaseStage } from "./apartmentsLeaseFlow";
import { centralMonth, invoiceDaysOut, invoiceOverdue, moneyBoard, type MoneyBoard, type MoneyLease } from "./apartmentsMoney";

/**
 * The broker's screen (Dec 24, 2026). Peter, Dec 23: "Steven should have his own... apartment view, and he can
 * see all the invoices and everything. And everything's nice and organized on Steven's screen."
 *
 * One table of every agent's leases and invoices, totals per agent and for the brokerage, and the Follow Up
 * Boss pipeline the sync found. Counted from the leases alone with the same rules as the agents' money board,
 * so the two can never disagree. Pure functions; only a team lead or the broker is ever sent the rows.
 */

export type BrokerLease = MoneyLease & {
  id: number;
  locatorId: number;
  locatorName: string | null;
  clientName: string;
  communityName: string;
  unit: string | null;
  invoiceNumber: string | null;
  signedAt: Date | string;
};

export type BrokerAgentRow = {
  locatorId: number;
  name: string;
  leases: number;
  /** Not paid yet. */
  open: number;
  board: MoneyBoard;
  paidThisYear: number;
  paidThisYearCents: number;
  /** Paid and not yet entered in QuickBooks. */
  notInQb: number;
  notInQbCents: number;
};
export type BrokerSummary = { agents: BrokerAgentRow[]; total: Omit<BrokerAgentRow, "locatorId" | "name"> };

const at = (value: Date | string | null): number | null => { if (!value) return null; const time = new Date(value).getTime(); return Number.isNaN(time) ? null : time; };
const paidCents = (lease: MoneyLease) => lease.paidCents ?? lease.commissionCents ?? 0;

function tally(every: readonly BrokerLease[], now: Date): Omit<BrokerAgentRow, "locatorId" | "name"> {
  // A lease that fell through is in no total.
  const leases = every.filter((lease) => !lease.cancelledAt);
  const year = centralMonth(now).slice(0, 4);
  const paid = leases.filter((lease) => at(lease.paidAt) !== null);
  const thisYear = paid.filter((lease) => centralMonth(new Date(at(lease.paidAt) as number)).slice(0, 4) === year);
  const notInQb = paid.filter((lease) => !lease.enteredInQbAt);
  return {
    leases: leases.length,
    open: leases.length - paid.length,
    board: moneyBoard(leases, now),
    paidThisYear: thisYear.length,
    paidThisYearCents: thisYear.reduce((sum, lease) => sum + paidCents(lease), 0),
    notInQb: notInQb.length,
    notInQbCents: notInQb.reduce((sum, lease) => sum + paidCents(lease), 0),
  };
}

/** Totals per agent (most owed first, then by name) and for the brokerage. Two agents with the same name stay two rows. */
export function brokerSummary(leases: readonly BrokerLease[], now: Date = new Date()): BrokerSummary {
  const byAgent = new Map<number, BrokerLease[]>();
  for (const lease of leases) byAgent.set(lease.locatorId, [...(byAgent.get(lease.locatorId) ?? []), lease]);
  const agents = Array.from(byAgent.entries()).map(([locatorId, rows]) => ({ locatorId, name: rows.find((row) => row.locatorName)?.locatorName ?? "Unknown agent", ...tally(rows, now) }))
    .sort((a, b) => b.board.owedCents - a.board.owedCents || a.name.localeCompare(b.name) || a.locatorId - b.locatorId);
  return { agents, total: tally(leases, now) };
}

export const BROKER_FILTERS = ["all", "ready", "owed", "overdue", "paid", "not_in_qb", "fell_through"] as const;
export type BrokerFilter = (typeof BROKER_FILTERS)[number];
export const BROKER_FILTER_LABELS: Record<BrokerFilter, string> = { all: "All", ready: "Ready to invoice", owed: "Owed", overdue: "Overdue", paid: "Paid", not_in_qb: "Not in QuickBooks", fell_through: "Fell through" };

export function brokerMatches(lease: BrokerLease, filter: BrokerFilter, now: Date = new Date()): boolean {
  // A lease that fell through shows only under its own filter.
  if (filter === "fell_through") return Boolean(lease.cancelledAt);
  if (lease.cancelledAt) return false;
  const stage = leaseStage(lease);
  switch (filter) {
    case "all": return true;
    case "ready": return stage === "ready_to_invoice";
    case "owed": return stage === "invoice_out";
    case "overdue": return invoiceOverdue(lease, now);
    case "paid": return stage === "paid" || stage === "entered_qb";
    case "not_in_qb": return stage === "paid";
  }
}

/** What needs the broker first: overdue invoices (longest out first), other invoices out, ready to invoice, the rest of the open ones, then paid (newest first), then the ones already in QuickBooks. */
const STAGE_RANK: Record<LeaseStage, number> = { invoice_out: 1, ready_to_invoice: 2, moved_in: 3, approved: 4, paid: 5, entered_qb: 6 };
export function brokerOrder<T extends BrokerLease>(leases: readonly T[], now: Date = new Date()): T[] {
  return leases.map((lease) => {
    const stage = leaseStage(lease);
    const daysOut = invoiceDaysOut(lease, now) ?? 0;
    return { lease, rank: stage === "invoice_out" && invoiceOverdue(lease, now) ? 0 : STAGE_RANK[stage], daysOut, paid: at(lease.paidAt) ?? 0 };
  }).sort((a, b) => a.rank - b.rank || (a.rank <= 1 ? b.daysOut - a.daysOut : 0) || (a.rank >= 5 ? b.paid - a.paid : 0) || b.lease.id - a.lease.id).map((entry) => entry.lease);
}

export function brokerRows<T extends BrokerLease>(leases: readonly T[], pick: { filter: BrokerFilter; locatorId: number | null }, now: Date = new Date()): T[] {
  return brokerOrder(leases.filter((lease) => (pick.locatorId === null || lease.locatorId === pick.locatorId) && brokerMatches(lease, pick.filter, now)), now);
}

/* ── the sheet the broker can download ─────────────────────────────── */

const centralDay = (value: Date | string | null) => { const time = at(value); return time === null ? "" : new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(time)); };
const dollars = (cents: number | null | undefined) => (cents === null || cents === undefined ? "" : (cents / 100).toFixed(2));
/** One CSV cell. A cell that a spreadsheet would run as a formula (starts with = + - @) is opened with a quote mark so it stays text. */
export function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const text = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const BROKER_CSV_HEADER = ["Agent", "Client", "Community", "Unit", "Stage", "Move-in", "Monthly rent", "Commission", "Invoice", "Invoice sent", "Days out", "Paid on", "Amount paid", "In QuickBooks"] as const;

/** The rows on screen as a CSV file for the broker's own books. Dates are Central time; money is plain dollars. */
export function brokerCsv(leases: readonly BrokerLease[], now: Date = new Date()): string {
  const lines = leases.map((lease) => {
    const stage = leaseStage(lease);
    return [
      lease.locatorName ?? "", lease.clientName, lease.communityName, lease.unit ?? "", lease.cancelledAt ? LEASE_CANCELLED_LABEL : LEASE_STAGE_LABELS[stage], lease.moveInDate ?? "", dollars(lease.rentCents), dollars(lease.commissionCents),
      lease.invoiceNumber ?? "", centralDay(lease.invoiceSentAt), invoiceDaysOut(lease, now) ?? "", centralDay(lease.paidAt), lease.paidAt ? dollars(paidCents(lease)) : "", lease.paidAt ? (lease.enteredInQbAt ? "Yes" : "No") : "",
    ].map(csvCell).join(",");
  });
  return [BROKER_CSV_HEADER.join(","), ...lines].join("\r\n") + "\r\n";
}

/* ── which Follow Up Boss pipeline is in use ───────────────────────── */

export type PipelineReport = {
  /** The pipeline the sync uses, by the name Follow Up Boss gave back. Null when there is none by that name. */
  name: string | null;
  wanted: string;
  stages: Array<{ stage: LeaseStage; name: string; found: boolean }>;
  /** Everything is in place: the pipeline and all six stages. */
  ok: boolean;
  /** One plain line for the broker. */
  line: string;
};

/** What the sync found in Follow Up Boss: the pipeline by name and each stage by name. It only looks; nothing is created. */
export function pipelineReport(pipelines: readonly FubPipelineRef[]): PipelineReport {
  const pipeline = findLeasePipeline(pipelines);
  const stages = LEASE_STAGES.map((stage) => ({ stage, name: LEASE_STAGE_FUB_NAMES[stage], found: pipeline ? fubStageId(pipeline, stage) !== null : false }));
  const missing = stages.filter((entry) => !entry.found);
  const ok = Boolean(pipeline) && missing.length === 0;
  const line = !pipeline ? `No pipeline named "${LEASE_PIPELINE_NAME}" was found in Follow Up Boss. Leases are saved here and will go in once it is there.`
    : missing.length ? `Using "${pipeline.name}", but ${missing.length === 1 ? "this stage is" : "these stages are"} missing there: ${missing.map((entry) => entry.name).join("; ")}.`
    : `Using the "${pipeline.name}" pipeline in Follow Up Boss. All ${stages.length} stages found.`;
  return { name: pipeline?.name ?? null, wanted: LEASE_PIPELINE_NAME, stages, ok, line };
}
