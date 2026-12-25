import { describe, expect, it } from "vitest";
import { PAY_REPORT_MAX_AGE_DAYS, centralToday, dayLabel, daysBetween, payChangeLines, payReportApplies, payReportProblems, percentFromLease, planPayReport, type PayOnFile, type PayReport } from "../shared/apartmentsPayReport";

const TODAY = "2026-12-24";
const report = (over: Partial<PayReport> = {}): PayReport => ({ percent: 75, escortPercent: null, flat: null, bonus: null, asOf: "2026-12-20", stopped: false, note: null, ...over });
const onFile = (over: Partial<PayOnFile> = {}): PayOnFile => ({ percent: 100, escortPercent: 125, flat: null, bonus: 200, basis: "market_rent", paysLocators: "yes", confirmedOn: "2026-12-01", ...over });

describe("report this pay: what can be saved", () => {
  it("takes a clean report", () => {
    expect(payReportProblems(report(), TODAY)).toEqual([]);
    expect(payReportProblems(report({ percent: null, flat: 600 }), TODAY)).toEqual([]);
    expect(payReportProblems(report({ asOf: TODAY }), TODAY)).toEqual([]);
  });

  it("needs a real day that is not in the future and not over a year old", () => {
    expect(payReportProblems(report({ asOf: "" }), TODAY)).toEqual(["Pick the day you learned this."]);
    expect(payReportProblems(report({ asOf: "2026-02-31x" }), TODAY)).toEqual(["Pick the day you learned this."]);
    expect(payReportProblems(report({ asOf: "2026-12-25" }), TODAY)).toEqual(["That day has not come yet."]);
    expect(PAY_REPORT_MAX_AGE_DAYS).toBe(365);
    expect(payReportProblems(report({ asOf: "2025-12-24" }), TODAY)).toEqual([]);
    expect(payReportProblems(report({ asOf: "2025-12-23" }), TODAY)[0]).toMatch(/over a year old/);
  });

  it("needs some pay, unless they stopped paying", () => {
    expect(payReportProblems(report({ percent: null }), TODAY)).toEqual(["Add what they pay: a percent or a flat fee."]);
    // A bonus alone is not pay.
    expect(payReportProblems(report({ percent: null, bonus: 300 }), TODAY)).toEqual(["Add what they pay: a percent or a flat fee."]);
    expect(payReportProblems(report({ percent: null, stopped: true }), TODAY)).toEqual([]);
    expect(payReportProblems(report({ percent: 50, stopped: true }), TODAY)).toEqual(["Either they stopped paying or they pay this. Not both."]);
  });

  it("refuses numbers that cannot be pay", () => {
    expect(payReportProblems(report({ percent: 301 }), TODAY)[0]).toMatch(/100 means a full month/);
    expect(payReportProblems(report({ percent: 0 }), TODAY)[0]).toMatch(/100 means a full month/);
    expect(payReportProblems(report({ escortPercent: 12.5 }), TODAY)[0]).toMatch(/100 means a full month/);
    expect(payReportProblems(report({ flat: 50001 }), TODAY)[0]).toMatch(/whole dollars/);
    expect(payReportProblems(report({ bonus: -5 }), TODAY)[0]).toMatch(/whole dollars/);
  });
});

describe("report this pay: the newest word wins", () => {
  it("applies a report dated on or after the day the pay on file was confirmed", () => {
    expect(payReportApplies({ confirmedOn: "2026-12-01" }, "2026-12-20")).toBe(true);
    expect(payReportApplies({ confirmedOn: "2026-12-20" }, "2026-12-20")).toBe(true);
    expect(payReportApplies({ confirmedOn: null }, "2026-01-05")).toBe(true);
    // A blank or broken date on file never blocks a report.
    expect(payReportApplies({ confirmedOn: "soon" }, "2026-01-05")).toBe(true);
  });

  it("keeps an older report in the history without changing the pay on file", () => {
    expect(payReportApplies({ confirmedOn: "2026-12-21" }, "2026-12-20")).toBe(false);
    const plan = planPayReport(onFile({ confirmedOn: "2026-12-21" }), report());
    expect(plan.applies).toBe(false);
    expect(plan.changes).toEqual(["Send 100% → 75%", "Escort 125% → none", "Bonus $200 → none"]);
  });

  it("puts the reported numbers and the reported day on file", () => {
    const plan = planPayReport(onFile(), report({ percent: 75, escortPercent: 100, bonus: 200 }));
    expect(plan.applies).toBe(true);
    expect(plan.pay).toEqual({ percent: 75, escortPercent: 100, flat: null, bonus: 200, basis: "market_rent", paysLocators: "yes", confirmedOn: "2026-12-20" });
    expect(plan.changes).toEqual(["Send 100% → 75%", "Escort 125% → 100%"]);
  });

  it("says nothing changed when the report matches what is on file (it only re-confirms the date)", () => {
    const plan = planPayReport(onFile(), report({ percent: 100, escortPercent: 125, bonus: 200 }));
    expect(plan.changes).toEqual([]);
    expect(plan.pay.confirmedOn).toBe("2026-12-20");
  });

  it("switches the basis to flat for a flat fee, and off flat when a percent comes back", () => {
    expect(planPayReport(onFile(), report({ percent: null, flat: 600 })).pay.basis).toBe("flat");
    expect(planPayReport(onFile({ percent: null, escortPercent: null, flat: 600, bonus: null, basis: "flat" }), report()).pay.basis).toBe("unknown");
  });

  it("clears the pay and marks the community as not paying when they stopped", () => {
    const plan = planPayReport(onFile(), report({ percent: null, stopped: true }));
    expect(plan.pay).toEqual({ percent: null, escortPercent: null, flat: null, bonus: null, basis: "unknown", paysLocators: "no", confirmedOn: "2026-12-20" });
    expect(plan.changes).toEqual(["Send 100% → none", "Escort 125% → none", "Bonus $200 → none", "Marked as not paying locators"]);
  });

  it("marks a community as paying again when pay is reported after a no", () => {
    const plan = planPayReport(onFile({ percent: null, escortPercent: null, bonus: null, paysLocators: "no" }), report({ percent: 50 }));
    expect(plan.pay.paysLocators).toBe("yes");
    expect(plan.changes).toEqual(["Send none → 50%", "Marked as paying locators again"]);
  });
});

describe("report this pay: helpers", () => {
  it("lists only what changed", () => {
    const same = { percent: 100, escortPercent: null, flat: null, bonus: null };
    expect(payChangeLines(same, same)).toEqual([]);
    expect(payChangeLines(same, { ...same, flat: 1500, percent: null })).toEqual(["Send 100% → none", "Flat none → $1,500"]);
  });

  it("works out the percent a paid lease came to", () => {
    expect(percentFromLease(180000, 135000)).toBe(75);
    expect(percentFromLease(180000, 180000)).toBe(100);
    expect(percentFromLease(150000, 187500)).toBe(125);
    expect(percentFromLease(null, 135000)).toBeNull();
    expect(percentFromLease(180000, null)).toBeNull();
    expect(percentFromLease(180000, 0)).toBeNull();
    // A typo (rent entered as $18) never becomes a 7,500% suggestion.
    expect(percentFromLease(1800, 135000)).toBeNull();
  });

  it("counts days and names days in Central time", () => {
    expect(daysBetween("2026-12-20", "2026-12-24")).toBe(4);
    expect(daysBetween("2026-12-24", "2026-12-20")).toBe(-4);
    // Across the March clock change a day is still one day.
    expect(daysBetween("2027-03-13", "2027-03-15")).toBe(2);
    expect(centralToday(new Date("2026-12-25T03:00:00Z"))).toBe("2026-12-24"); // 9 PM Central on the 24th
    expect(centralToday(new Date("2026-12-25T07:00:00Z"))).toBe("2026-12-25");
    expect(dayLabel("2026-12-20")).toBe("Dec 20, 2026");
    expect(dayLabel("2026-12-20", false)).toBe("Dec 20");
    expect(dayLabel(null)).toBe("");
  });
});
