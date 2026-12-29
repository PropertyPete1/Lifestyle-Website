/**
 * Lease flow into Follow Up Boss (Dec 24, 2026). Peter, Dec 23: "As soon as a
 * client signs the lease, it should go automatically in Follow Up Boss's deals
 * section... It should automatically update Follow Up Boss's deal section of
 * where they are." Agents work here and never open Follow Up Boss.
 *
 * One lease is one deal in the EXISTING "Lease Applications" pipeline. The
 * stage is worked out from what has happened to the lease, never typed in.
 * Pipeline and stages are found by name through the site's own connection;
 * nothing here creates a pipeline or a stage.
 *
 * Everything in this file is pure so the rules can be tested.
 */

export const LEASE_PIPELINE_NAME = "Lease Applications";

export const LEASE_STAGES = ["approved", "moved_in", "ready_to_invoice", "invoice_out", "paid", "entered_qb"] as const;
export type LeaseStage = (typeof LEASE_STAGES)[number];

/** The stage names as they are in Peter's Follow Up Boss (seen Dec 23, 2026). */
export const LEASE_STAGE_FUB_NAMES: Record<LeaseStage, string> = {
  approved: "Application Approved - Not moved in yet",
  moved_in: "Lease Complete - Tenant Moved In",
  ready_to_invoice: "Ready To Invoice - All Info Confirmed",
  invoice_out: "Invoice outstanding - Tenant Moved - In",
  paid: "Invoice Paid",
  entered_qb: "Entered in QB",
};

/** What the agent sees on the lease, in plain words. */
export const LEASE_STAGE_LABELS: Record<LeaseStage, string> = {
  approved: "Lease signed, not moved in",
  moved_in: "Moved in",
  ready_to_invoice: "Ready to invoice",
  invoice_out: "Invoice sent, waiting on pay",
  paid: "Paid",
  entered_qb: "Paid and in QuickBooks",
};

/** The one thing to do next on a lease. Null when nothing is left for the agent. */
export const LEASE_NEXT_STEP: Record<LeaseStage, string | null> = {
  approved: "Send the lease confirmation once they have moved in.",
  moved_in: "Fill in the rent, the commission and the move-in date.",
  ready_to_invoice: "Send the invoice to the community.",
  invoice_out: "Chase the invoice. Record the payment when it comes in.",
  paid: null,
  entered_qb: null,
};

export const BROKER_EMAIL = "steven@lifestyledesignrealty.com";
/** "Entered in QB" is Steven's button only. */
export function isBrokerEmail(email: string | null | undefined): boolean {
  return (email ?? "").trim().toLowerCase() === BROKER_EMAIL;
}

/** The facts about a lease that decide its stage. Money is whole cents. */
export type LeaseFacts = {
  moveInDate: string | null;
  rentCents: number | null;
  commissionCents: number | null;
  confirmationSentAt: Date | string | null;
  invoiceSentAt: Date | string | null;
  paidAt: Date | string | null;
  enteredInQbAt: Date | string | null;
  /** Set when the lease fell through. Left out by callers that never carry cancelled leases. */
  cancelledAt?: Date | string | null;
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDay = (value: string | null | undefined): value is string => Boolean(value && ISO_DAY.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)));

/** Rent, commission and move-in date are all on file. */
export function leaseInfoComplete(lease: Pick<LeaseFacts, "moveInDate" | "rentCents" | "commissionCents">): boolean {
  return isIsoDay(lease.moveInDate) && (lease.rentCents ?? 0) > 0 && (lease.commissionCents ?? 0) > 0;
}

/** What is still missing before a moved-in lease is ready to invoice. */
export function leaseMissing(lease: Pick<LeaseFacts, "moveInDate" | "rentCents" | "commissionCents">): string[] {
  return [
    (lease.rentCents ?? 0) > 0 ? null : "rent",
    (lease.commissionCents ?? 0) > 0 ? null : "commission",
    isIsoDay(lease.moveInDate) ? null : "move-in date",
  ].filter((item): item is string => item !== null);
}

/**
 * The stage a lease is in. Later events win: a recorded payment is "paid" even
 * if an earlier step was skipped, so a lease can never sit behind the truth.
 */
export function leaseStage(lease: LeaseFacts): LeaseStage {
  if (lease.paidAt) return lease.enteredInQbAt ? "entered_qb" : "paid";
  if (lease.invoiceSentAt) return "invoice_out";
  if (lease.confirmationSentAt) return leaseInfoComplete(lease) ? "ready_to_invoice" : "moved_in";
  return "approved";
}

/* ── a lease that fell through ─────────────────────────────────────── */

/**
 * "This lease fell through" (Dec 28, 2026). The lease is kept here under its own heading, out of the money
 * board and the move reminders, and its Follow Up Boss deal is taken out: deleted, or, when Follow Up Boss
 * will not delete it, moved to a stage of the same pipeline that is plainly for lost deals, found by name.
 * Nothing is created there and nothing else on the person is touched.
 */
export const leaseCancelled = (lease: { cancelledAt?: Date | string | null }): boolean => Boolean(lease.cancelledAt);
export const LEASE_CANCELLED_LABEL = "Fell through";

/** A lease that was paid did not fall through: the payment has to be taken back first. */
export function cancelRefusal(lease: LeaseFacts): string | null {
  if (leaseCancelled(lease)) return "This lease is already marked as fell through.";
  if (lease.paidAt) return "This lease is paid, so it did not fall through. Undo the payment first if that was a mistake.";
  return null;
}
/** Nothing on a cancelled lease changes until it is put back. */
export const CANCELLED_LOCKED = "This lease fell through. Put it back first to change it.";

/** How the deal left Follow Up Boss, kept where the stage was. */
export const CANCEL_MARKS = ["cancelled_deleted", "cancelled_moved", "cancelled_none"] as const;
export type CancelMark = (typeof CANCEL_MARKS)[number];
export const isCancelMark = (value: string | null | undefined): value is CancelMark => (CANCEL_MARKS as readonly string[]).includes(value ?? "");
export const CANCEL_MARK_LINES: Record<CancelMark, string> = {
  cancelled_deleted: "Taken out of Follow Up Boss",
  cancelled_moved: "Moved to the lost stage in Follow Up Boss",
  cancelled_none: "Nothing was in Follow Up Boss",
};

/**
 * The stage of the lease pipeline that is for deals that fell through, by name, or null. Only a stage whose
 * name says so in plain words, and never one of our own six. With two such stages nothing is picked.
 */
const LOST_WORDS = /\b(lost|fell through|fallen through|cancell?ed|dead|did not lease|didn'?t lease|not leasing|closed lost|withdrawn|denied)\b/i;
export function fellThroughStageId(pipeline: FubPipelineRef): number | null {
  const ours = new Set(LEASE_STAGES.map((stage) => nameKey(LEASE_STAGE_FUB_NAMES[stage])));
  const found = pipeline.stages.filter((stage) => !ours.has(nameKey(stage.name)) && LOST_WORDS.test(stage.name));
  return found.length === 1 ? found[0].id : null;
}

/* ── finding the pipeline and its stages by name ───────────────────── */

export type FubStageRef = { id: number; name: string };
export type FubPipelineRef = { id: number; name: string; stages: FubStageRef[] };

/** Names are compared on letters and digits only, so "Tenant Moved - In" and "Tenant Moved-In" are the same stage. */
export function nameKey(value: string | null | undefined): string {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function findLeasePipeline(pipelines: readonly FubPipelineRef[]): FubPipelineRef | null {
  const wanted = nameKey(LEASE_PIPELINE_NAME);
  return pipelines.find((pipeline) => nameKey(pipeline.name) === wanted) ?? null;
}

/** The Follow Up Boss stage id for one of our stages, or null when the pipeline has no stage by that name. An exact name only: never a near match. */
export function fubStageId(pipeline: FubPipelineRef, stage: LeaseStage): number | null {
  const wanted = nameKey(LEASE_STAGE_FUB_NAMES[stage]);
  return pipeline.stages.find((entry) => nameKey(entry.name) === wanted)?.id ?? null;
}

/* ── money ─────────────────────────────────────────────────────────── */

/** "$1,800.50" → 180050. Null for blank, zero, negative or unreadable. */
export function toCents(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value : Number(String(value).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || n <= 0 || String(value).trim() === "") return null;
  const cents = Math.round(n * 100);
  return cents > 0 && cents <= 100_000_000 ? cents : null;
}
export function centsLabel(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "—";
  const dollars = cents / 100;
  return `$${dollars.toLocaleString("en-US", { minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
}
/** Follow Up Boss takes whole dollars. */
export const wholeDollars = (cents: number | null | undefined): number | null => (cents && cents > 0 ? Math.round(cents / 100) : null);

/* ── the deal as Follow Up Boss gets it ────────────────────────────── */

export type LeaseDealInput = LeaseFacts & {
  id: number;
  clientName: string;
  communityName: string;
  unit: string | null;
  invoiceNumber: string | null;
  locatorName: string | null;
};

/** A line only our deals carry, so a deal made by a call that timed out is found again instead of made twice. */
export function leaseDealMarker(leaseId: number): string {
  return `[LDR Locators lease #${leaseId}]`;
}

export function leaseDealName(lease: Pick<LeaseDealInput, "clientName" | "communityName" | "unit">): string {
  const unit = lease.unit?.trim();
  return `${lease.clientName.trim()} - ${lease.communityName.trim()}${unit ? ` #${unit}` : ""}`.slice(0, 190);
}

export function leaseDealDescription(lease: LeaseDealInput): string {
  return [
    `Apartment lease: ${lease.communityName.trim()}${lease.unit?.trim() ? `, unit ${lease.unit.trim()}` : ""}`,
    lease.locatorName ? `Locator: ${lease.locatorName}` : null,
    isIsoDay(lease.moveInDate) ? `Move-in: ${lease.moveInDate}` : null,
    lease.rentCents ? `Monthly rent: ${centsLabel(lease.rentCents)}` : null,
    lease.commissionCents ? `Commission: ${centsLabel(lease.commissionCents)}` : null,
    lease.invoiceNumber ? `Invoice: ${lease.invoiceNumber}` : null,
    "Kept up to date by Lifestyle Design Locators.",
    leaseDealMarker(lease.id),
  ].filter((line): line is string => Boolean(line)).join("\n");
}

/* ── matching a leasing document to its lease ──────────────────────── */

export type LeaseMatchRow = { id: number; fubPersonId: string | null; clientName: string; communityId: number | null; communityName: string; paidAt: Date | string | null; cancelledAt?: Date | string | null };
export type LeaseMatchDoc = { fubPersonId: string | null; clientName: string; communityId: number | null; communityName: string };

/**
 * The lease a lease confirmation or invoice belongs to: the same client (the
 * same Follow Up Boss person when both have one, the same name otherwise) at
 * the same community, newest first, and never one that is already paid or that fell through.
 */
export function matchLease<T extends LeaseMatchRow>(leases: readonly T[], doc: LeaseMatchDoc): T | null {
  const name = nameKey(doc.clientName);
  const community = nameKey(doc.communityName);
  if (!name || !community) return null;
  const sameClient = (lease: T) => (lease.fubPersonId && doc.fubPersonId ? lease.fubPersonId === doc.fubPersonId : nameKey(lease.clientName) === name);
  const sameCommunity = (lease: T) => (lease.communityId !== null && doc.communityId !== null ? lease.communityId === doc.communityId : nameKey(lease.communityName) === community);
  // A lease that fell through is never picked up again by a later document: that client signing there again is a new lease.
  const open = leases.filter((lease) => !lease.paidAt && !lease.cancelledAt && sameClient(lease) && sameCommunity(lease));
  return [...open].sort((a, b) => b.id - a.id)[0] ?? null;
}
