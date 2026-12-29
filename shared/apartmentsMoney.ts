import { leaseStage, type LeaseFacts } from "./apartmentsLeaseFlow";

/**
 * The money board (Dec 24, 2026). Peter, Dec 23: "money board per agent: invoices sent, owed, overdue, paid this
 * month". Counted from the leases alone, so it can never disagree with the lease list. Money is whole cents.
 */

/** Invoices are "Due on Receipt"; one still unpaid after this many days is shown as overdue. */
export const INVOICE_OVERDUE_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

export type MoneyLease = LeaseFacts & { commissionCents: number | null; paidCents: number | null };
export type MoneyBoard = {
  /** Moved in with everything on file: money that can be invoiced today. */
  ready: number; readyCents: number;
  /** Invoices out and not paid, the overdue ones included. */
  owed: number; owedCents: number;
  overdue: number; overdueCents: number;
  paidThisMonth: number; paidThisMonthCents: number;
};

const at = (value: Date | string | null): number | null => { if (!value) return null; const time = new Date(value).getTime(); return Number.isNaN(time) ? null : time; };
/** "2026-12" in Central time. */
export function centralMonth(value: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit" }).format(value).slice(0, 7);
}

/** Days an invoice has been out, or null when it is not out (never sent, or paid). */
export function invoiceDaysOut(lease: MoneyLease, now: Date = new Date()): number | null {
  const sent = at(lease.invoiceSentAt);
  if (lease.cancelledAt || leaseStage(lease) !== "invoice_out" || sent === null) return null;
  return Math.max(0, Math.floor((now.getTime() - sent) / DAY));
}
export const invoiceOverdue = (lease: MoneyLease, now: Date = new Date()): boolean => (invoiceDaysOut(lease, now) ?? 0) >= INVOICE_OVERDUE_DAYS;

export function moneyBoard(leases: readonly MoneyLease[], now: Date = new Date()): MoneyBoard {
  const board: MoneyBoard = { ready: 0, readyCents: 0, owed: 0, owedCents: 0, overdue: 0, overdueCents: 0, paidThisMonth: 0, paidThisMonthCents: 0 };
  const month = centralMonth(now);
  for (const lease of leases) {
    // A lease that fell through is nobody's money.
    if (lease.cancelledAt) continue;
    const stage = leaseStage(lease);
    const commission = lease.commissionCents ?? 0;
    if (stage === "ready_to_invoice") { board.ready += 1; board.readyCents += commission; }
    if (stage === "invoice_out") {
      board.owed += 1; board.owedCents += commission;
      if (invoiceOverdue(lease, now)) { board.overdue += 1; board.overdueCents += commission; }
    }
    const paid = at(lease.paidAt);
    if (paid !== null && centralMonth(new Date(paid)) === month) { board.paidThisMonth += 1; board.paidThisMonthCents += lease.paidCents ?? commission; }
  }
  return board;
}
