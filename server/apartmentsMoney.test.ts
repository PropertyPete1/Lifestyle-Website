import { describe, expect, it } from "vitest";
import { INVOICE_OVERDUE_DAYS, centralMonth, invoiceDaysOut, invoiceOverdue, moneyBoard, type MoneyLease } from "../shared/apartmentsMoney";

const NOW = new Date("2026-12-24T15:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const lease = (over: Partial<MoneyLease> = {}): MoneyLease => ({ moveInDate: "2026-12-01", rentCents: 180000, commissionCents: 135000, paidCents: null, confirmationSentAt: daysAgo(40), invoiceSentAt: null, paidAt: null, enteredInQbAt: null, ...over });

describe("the money board", () => {
  it("adds up ready, owed, overdue and paid this month", () => {
    const board = moneyBoard([
      lease(), // ready to invoice
      lease({ commissionCents: null }), // moved in, commission missing: not money yet
      lease({ invoiceSentAt: daysAgo(3) }),
      lease({ invoiceSentAt: daysAgo(45), commissionCents: 200000 }),
      lease({ invoiceSentAt: daysAgo(20), paidAt: daysAgo(2), paidCents: 130000 }), // paid short of the invoice: what came in counts
      lease({ invoiceSentAt: daysAgo(50), paidAt: daysAgo(1), enteredInQbAt: NOW }), // in QuickBooks still counts as paid this month
      lease({ invoiceSentAt: daysAgo(90), paidAt: daysAgo(40) }), // paid in November
      lease({ confirmationSentAt: null }), // just signed
    ], NOW);
    expect(board).toEqual({ ready: 1, readyCents: 135000, owed: 2, owedCents: 335000, overdue: 1, overdueCents: 200000, paidThisMonth: 2, paidThisMonthCents: 265000 });
  });

  it("is all zeros with no leases", () => {
    expect(moneyBoard([], NOW)).toEqual({ ready: 0, readyCents: 0, owed: 0, owedCents: 0, overdue: 0, overdueCents: 0, paidThisMonth: 0, paidThisMonthCents: 0 });
  });

  it("calls an invoice overdue at 30 days out, and never once it is paid", () => {
    expect(INVOICE_OVERDUE_DAYS).toBe(30);
    expect(invoiceDaysOut(lease({ invoiceSentAt: daysAgo(29.5) }), NOW)).toBe(29);
    expect(invoiceOverdue(lease({ invoiceSentAt: daysAgo(29.5) }), NOW)).toBe(false);
    expect(invoiceOverdue(lease({ invoiceSentAt: daysAgo(30) }), NOW)).toBe(true);
    expect(invoiceDaysOut(lease({ invoiceSentAt: daysAgo(60), paidAt: daysAgo(1) }), NOW)).toBeNull();
    expect(invoiceDaysOut(lease(), NOW)).toBeNull();
  });

  it("counts the month in Central time", () => {
    // 3 AM UTC on Dec 1 is still Nov 30 in Texas.
    expect(centralMonth(new Date("2026-12-01T03:00:00Z"))).toBe("2026-11");
    expect(centralMonth(new Date("2026-12-01T07:00:00Z"))).toBe("2026-12");
    const board = moneyBoard([lease({ invoiceSentAt: daysAgo(40), paidAt: new Date("2026-12-01T03:00:00Z") })], NOW);
    expect(board.paidThisMonth).toBe(0);
  });
});
