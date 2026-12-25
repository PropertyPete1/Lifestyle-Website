import { describe, expect, it } from "vitest";
import { BROKER_CSV_HEADER, brokerCsv, brokerMatches, brokerOrder, brokerRows, brokerSummary, csvCell, pipelineReport, type BrokerLease } from "../shared/apartmentsBroker";
import { LEASE_STAGES, LEASE_STAGE_FUB_NAMES } from "../shared/apartmentsLeaseFlow";
import { moneyBoard } from "../shared/apartmentsMoney";

const NOW = new Date("2026-12-24T15:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
let nextId = 1;
const lease = (over: Partial<BrokerLease> = {}): BrokerLease => ({
  id: nextId++, locatorId: 1, locatorName: "Trey Guess", clientName: "Jane Doe", communityName: "The Abbey", unit: "214B", invoiceNumber: null, signedAt: daysAgo(60),
  moveInDate: "2026-12-01", rentCents: 180000, commissionCents: 135000, paidCents: null, confirmationSentAt: daysAgo(40), invoiceSentAt: null, paidAt: null, enteredInQbAt: null, ...over,
});

const book = () => {
  nextId = 1;
  return [
    lease({ confirmationSentAt: null }), // 1 Trey: just signed
    lease({}), // 2 Trey: ready to invoice
    lease({ invoiceSentAt: daysAgo(3), invoiceNumber: "LDR-TG-0001" }), // 3 Trey: owed
    lease({ invoiceSentAt: daysAgo(45), commissionCents: 200000, invoiceNumber: "LDR-TG-0002" }), // 4 Trey: overdue
    lease({ locatorId: 2, locatorName: "Ana Ruiz", invoiceSentAt: daysAgo(61), commissionCents: 90000, invoiceNumber: "LDR-AR-0001" }), // 5 Ana: overdue the longest
    lease({ locatorId: 2, locatorName: "Ana Ruiz", invoiceSentAt: daysAgo(20), paidAt: daysAgo(2), paidCents: 130000 }), // 6 Ana: paid this month, not in QB
    lease({ locatorId: 2, locatorName: "Ana Ruiz", invoiceSentAt: daysAgo(90), paidAt: daysAgo(40), enteredInQbAt: daysAgo(30) }), // 7 Ana: paid in November, in QB
    lease({ locatorId: 3, locatorName: null, invoiceSentAt: daysAgo(400), paidAt: daysAgo(380), enteredInQbAt: daysAgo(370) }), // 8 no name: paid last year
  ];
};

describe("the broker's totals", () => {
  it("adds up each agent and the brokerage with the same rules as the money board", () => {
    const leases = book();
    const summary = brokerSummary(leases, NOW);
    expect(summary.agents.map((agent) => agent.name)).toEqual(["Trey Guess", "Ana Ruiz", "Unknown agent"]); // most owed first
    const [trey, ana, unknown] = summary.agents;
    expect(trey).toMatchObject({ locatorId: 1, leases: 4, open: 4, paidThisYear: 0, paidThisYearCents: 0, notInQb: 0, notInQbCents: 0 });
    expect(trey.board).toEqual({ ready: 1, readyCents: 135000, owed: 2, owedCents: 335000, overdue: 1, overdueCents: 200000, paidThisMonth: 0, paidThisMonthCents: 0 });
    expect(ana).toMatchObject({ leases: 3, open: 1, paidThisYear: 2, paidThisYearCents: 265000, notInQb: 1, notInQbCents: 130000 });
    expect(ana.board).toMatchObject({ owed: 1, owedCents: 90000, overdue: 1, paidThisMonth: 1, paidThisMonthCents: 130000 });
    expect(unknown).toMatchObject({ leases: 1, open: 0, paidThisYear: 0 }); // paid last year
    expect(summary.total).toMatchObject({ leases: 8, open: 5, paidThisYear: 2, paidThisYearCents: 265000, notInQb: 1, notInQbCents: 130000 });
    // The brokerage line is the agents added together, and the same as the money board over everything.
    expect(summary.total.board).toEqual(moneyBoard(leases, NOW));
    expect(summary.total.board.owedCents).toBe(summary.agents.reduce((sum, agent) => sum + agent.board.owedCents, 0));
  });

  it("keeps two agents with the same name apart", () => {
    nextId = 1;
    const summary = brokerSummary([lease({ locatorId: 4, locatorName: "Sam Lee" }), lease({ locatorId: 5, locatorName: "Sam Lee" })], NOW);
    expect(summary.agents.map((agent) => agent.locatorId)).toEqual([4, 5]);
  });

  it("is all zeros with no leases", () => {
    const summary = brokerSummary([], NOW);
    expect(summary.agents).toEqual([]);
    expect(summary.total).toMatchObject({ leases: 0, open: 0, paidThisYearCents: 0, notInQb: 0 });
  });
});

describe("the broker's table", () => {
  it("puts overdue invoices first (longest out first), then invoices out, ready, open, paid newest first, in QuickBooks last", () => {
    expect(brokerOrder(book(), NOW).map((row) => row.id)).toEqual([5, 4, 3, 2, 1, 6, 7, 8]);
  });

  it("filters by what the broker is chasing and by agent", () => {
    const leases = book();
    const ids = (filter: Parameters<typeof brokerRows>[1]["filter"], locatorId: number | null = null) => brokerRows(leases, { filter, locatorId }, NOW).map((row) => row.id);
    expect(ids("all")).toHaveLength(8);
    expect(ids("ready")).toEqual([2]);
    expect(ids("owed")).toEqual([5, 4, 3]);
    expect(ids("overdue")).toEqual([5, 4]);
    expect(ids("paid")).toEqual([6, 7, 8]);
    expect(ids("not_in_qb")).toEqual([6]);
    expect(ids("owed", 2)).toEqual([5]);
    expect(ids("all", 1)).toEqual([4, 3, 2, 1]);
    expect(ids("paid", 1)).toEqual([]);
    expect(brokerMatches(leases[0], "overdue", NOW)).toBe(false);
  });
});

describe("the broker's download", () => {
  it("writes one line per lease under a header, dates in Central time and money in plain dollars", () => {
    nextId = 1;
    const csv = brokerCsv([
      lease({ invoiceSentAt: new Date("2026-11-10T03:30:00Z"), invoiceNumber: "LDR-TG-0002", commissionCents: 200050 }), // 9:30 PM Central on Nov 9
      lease({ invoiceSentAt: daysAgo(20), paidAt: new Date("2026-12-22T18:00:00Z"), paidCents: 130000, locatorName: "Ana Ruiz", unit: null }),
    ], NOW);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe(BROKER_CSV_HEADER.join(","));
    expect(lines[1]).toBe("Trey Guess,Jane Doe,The Abbey,214B,\"Invoice sent, waiting on pay\",2026-12-01,1800.00,2000.50,LDR-TG-0002,2026-11-09,44,,,");
    expect(lines[2]).toBe("Ana Ruiz,Jane Doe,The Abbey,,Paid,2026-12-01,1800.00,1350.00,,2026-12-04,,2026-12-22,1300.00,No");
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("quotes commas, quotes and line breaks, and never lets a cell run as a formula", () => {
    expect(csvCell("Smith, Jane")).toBe('"Smith, Jane"');
    expect(csvCell('The "Abbey"')).toBe('"The ""Abbey"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("+1 210 555 1234")).toBe("'+1 210 555 1234");
    expect(csvCell("@home")).toBe("'@home");
    expect(csvCell(-5)).toBe("-5"); // a number stays a number
    expect(csvCell(null)).toBe("");
    nextId = 1;
    expect(brokerCsv([lease({ clientName: "=cmd|' /C calc'!A0" })], NOW).split("\r\n")[1]).toContain("'=cmd|' /C calc'!A0");
  });
});

describe("which Follow Up Boss pipeline is in use", () => {
  const stages = LEASE_STAGES.map((stage, index) => ({ id: 60 + index, name: LEASE_STAGE_FUB_NAMES[stage] }));

  it("names the pipeline it found and says every stage is there", () => {
    const report = pipelineReport([{ id: 1, name: "Buyers", stages: [] }, { id: 6, name: "Lease Applications", stages }]);
    expect(report.ok).toBe(true);
    expect(report.name).toBe("Lease Applications");
    expect(report.stages.every((entry) => entry.found)).toBe(true);
    expect(report.line).toBe('Using the "Lease Applications" pipeline in Follow Up Boss. All 6 stages found.');
  });

  it("shows the name exactly as Follow Up Boss has it, so a wrong match would be seen", () => {
    expect(pipelineReport([{ id: 6, name: "LEASE applications ", stages }]).name).toBe("LEASE applications ");
  });

  it("names the stages that are missing", () => {
    const report = pipelineReport([{ id: 6, name: "Lease Applications", stages: stages.filter((stage) => stage.name !== "Entered in QB" && stage.name !== "Invoice Paid") }]);
    expect(report.ok).toBe(false);
    expect(report.stages.filter((entry) => !entry.found).map((entry) => entry.stage)).toEqual(["paid", "entered_qb"]);
    expect(report.line).toBe('Using "Lease Applications", but these stages are missing there: Invoice Paid; Entered in QB.');
  });

  it("says so when there is no pipeline by that name, and never picks a near match", () => {
    const report = pipelineReport([{ id: 4, name: "Residential Lease Listings", stages }, { id: 1, name: "Buyers", stages: [] }]);
    expect(report.ok).toBe(false);
    expect(report.name).toBeNull();
    expect(report.wanted).toBe("Lease Applications");
    expect(report.line).toMatch(/No pipeline named "Lease Applications" was found/);
  });
});
