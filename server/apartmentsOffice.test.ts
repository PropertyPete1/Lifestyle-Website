import { describe, expect, it } from "vitest";
import type { LocatorApartment } from "../shared/apartments";
import { clientKey, gridPay, LIST_MAX_PICKS, needLine, nextSort, OFFICE_NEEDS_YOU_MAX, officeSummary, pickAllShown, sortGrid, GRID_DEFAULT_SORT, type OfficeLeadRow, type OfficeListRow } from "../shared/apartmentsOffice";

const NOW = new Date("2026-12-23T18:00:00Z"); // noon Central
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

function list(over: Partial<OfficeListRow> & { id: number }): OfficeListRow {
  return { clientName: "Jane Doe", clientPhoneE164: null, picks: 3, loved: 0, openCount: 0, lastLovedAt: null, revokedAt: null, createdAt: daysAgo(1), ...over };
}
const lead = (id: number, name: string, days: number): OfficeLeadRow => ({ id, name, phoneE164: null, createdAt: daysAgo(days) });

function apartment(name: string, over: { percent?: number | null; escort?: number | null; flat?: number | null; bonus?: number | null; rentMin?: number | null; confirmedOn?: string | null; paysLocators?: "yes" | "no" | "call_back" | null; area?: string | null; built?: number | null; open?: number | null } = {}): LocatorApartment {
  return {
    handle: name.toLowerCase().padEnd(16, "0").slice(0, 16), title: name, city: "San Antonio", state: "TX", market: "san-antonio", areaLabel: over.area ?? null, yearBuilt: over.built ?? null,
    bedsMin: 1, bedsMax: 2, rentMin: over.rentMin ?? null, rentMax: null, sqftMin: null, sqftMax: null, amenities: [], petPolicy: null, specials: null,
    secondChance: { brokenLease: false, eviction: false, felony: false, misdemeanor: false, foreclosure: false, bankruptcy: false, lowCredit: false, incomeRestricted: false },
    lat: null, lng: null, floorplans: [], photos: [], moveInPerk: false, plansCheckedOn: null, rentByBeds: [], openPlans: over.open ?? null,
    named: { name, managementCompany: null, address: "1 Main St", zip: null, websiteUrl: null, phone: null }, status: "live",
    commission: { percent: over.percent ?? null, escortPercent: over.escort ?? null, flat: over.flat ?? null, bonus: over.bonus ?? null, basis: "unknown", notes: null, confirmed: Boolean(over.confirmedOn), setByName: null, setAt: null, freeMovers: (over.percent ?? 0) >= 100, paysLocators: over.paysLocators ?? null, confirmedOn: over.confirmedOn ?? null },
    leasingContact: { name: null, email: null, phone: null }, secondChanceNotes: null, sourceUrl: null, updatedAt: NOW.toISOString(),
  };
}
const names = (rows: LocatorApartment[]) => rows.map((row) => row.named.name);

describe("office dashboard numbers", () => {
  it("counts a person once across lists: by phone, or by name when there is no phone", () => {
    expect(clientKey({ clientName: "Jane Doe", clientPhoneE164: "+12105551234" })).toBe(clientKey({ clientName: "J. Doe", clientPhoneE164: "+12105551234" }));
    expect(clientKey({ clientName: "  jane   DOE ", clientPhoneE164: null })).toBe(clientKey({ clientName: "Jane Doe", clientPhoneE164: null }));
    // Two people with the same name and different phones are two clients.
    expect(clientKey({ clientName: "Jane Doe", clientPhoneE164: "+12105551234" })).not.toBe(clientKey({ clientName: "Jane Doe", clientPhoneE164: "+12105559999" }));
  });

  it("adds up clients, leads and lists", () => {
    const summary = officeSummary({
      now: NOW,
      lists: [
        list({ id: 1, clientPhoneE164: "+12105551234", openCount: 2, loved: 2, lastLovedAt: daysAgo(0.1) }),
        list({ id: 2, clientPhoneE164: "+12105551234", createdAt: daysAgo(10) }),
        list({ id: 3, clientName: "Sam Lee", openCount: 1 }),
        list({ id: 4, clientName: "Gone Client", revokedAt: daysAgo(1), loved: 5 }),
      ],
      leads: [lead(1, "Ana", 0.05), lead(2, "Bo", 3), lead(3, "Cy", 20)],
    });
    expect(summary.clients).toBe(2); // Jane once, Sam once; the turned-off list does not count
    expect(summary.listsSent).toBe(4);
    expect(summary.listsThisWeek).toBe(3);
    expect(summary.listsOpened).toBe(2);
    expect(summary.listsLoved).toBe(1);
    expect(summary.hearts).toBe(2);
    expect(summary.newLeads).toBe(2);
    expect(summary.leadsToday).toBe(1);
    expect(summary.leadsTotal).toBe(3);
  });

  it("puts hearts first, then fresh leads, then lists nobody opened, and caps the list", () => {
    const summary = officeSummary({
      now: NOW,
      lists: [list({ id: 1, loved: 1, openCount: 1, lastLovedAt: daysAgo(0.5) }), list({ id: 2, clientName: "Sam Lee", createdAt: daysAgo(4) }), list({ id: 3, clientName: "New List", createdAt: daysAgo(0.5) })],
      leads: [lead(7, "Ana", 1), lead(8, "Bo", 0.2)],
    });
    expect(summary.needsYou.map((need) => need.kind)).toEqual(["loved", "new_lead", "new_lead", "unopened"]);
    expect(summary.needsYou[1]).toMatchObject({ leadId: 8 }); // newest lead first
    expect(summary.needsYou[3]).toMatchObject({ listId: 2, days: 4 }); // a list sent this morning is not nagged about
    expect(needLine(summary.needsYou[0]!)).toBe("Jane Doe loved 1 place. Call them.");
    expect(needLine(summary.needsYou[3]!)).toContain("has not opened their list (4 days)");
    const many = officeSummary({ now: NOW, lists: [], leads: Array.from({ length: 20 }, (_, index) => lead(index + 1, `Lead ${index}`, 1)) });
    expect(many.needsYou).toHaveLength(OFFICE_NEEDS_YOU_MAX);
    expect(many.newLeads).toBe(20);
  });

  it("is all zeros for a new agent", () => {
    expect(officeSummary({ lists: [], leads: [], now: NOW })).toEqual({ clients: 0, newLeads: 0, leadsToday: 0, leadsTotal: 0, listsSent: 0, listsThisWeek: 0, listsOpened: 0, listsLoved: 0, hearts: 0, needsYou: [] });
  });
});

describe("the grid", () => {
  const rows = [apartment("Alder", { percent: 125, rentMin: 1200, area: "Stone Oak", confirmedOn: "2026-12-20" }), apartment("Birch", { percent: 100, escort: 150, bonus: 200, rentMin: 900 }), apartment("Cedar", { flat: 500 }), apartment("Dogwood", { paysLocators: "call_back" })];

  it("fills the pay cells: escort falls back to send, a flat fee replaces both", () => {
    expect(gridPay(rows[0]!)).toMatchObject({ send: 125, escort: 125, flat: null, estimate: 1500, stale: false, state: "on_file" });
    expect(gridPay(rows[1]!)).toMatchObject({ send: 100, escort: 150, bonus: 200, estimate: 1100, stale: true });
    expect(gridPay(rows[2]!)).toMatchObject({ send: null, escort: null, flat: 500, estimate: 500 });
    expect(gridPay(rows[3]!)).toMatchObject({ state: "call_back", stale: false, estimate: null });
    expect(gridPay(apartment("No", { paysLocators: "no" })).state).toBe("no");
    expect(gridPay(apartment("Blank")).state).toBe("none");
  });

  it("keeps the server's best-pay order by default", () => {
    expect(names(sortGrid(rows))).toEqual(["Alder", "Birch", "Cedar", "Dogwood"]);
    expect(names(sortGrid(rows, GRID_DEFAULT_SORT))).toEqual(["Alder", "Birch", "Cedar", "Dogwood"]);
  });

  it("sorts a column both ways with blanks always at the bottom", () => {
    expect(names(sortGrid(rows, { key: "escort", dir: "desc" }))).toEqual(["Birch", "Alder", "Cedar", "Dogwood"]);
    expect(names(sortGrid(rows, { key: "escort", dir: "asc" }))).toEqual(["Alder", "Birch", "Cedar", "Dogwood"]);
    expect(names(sortGrid(rows, { key: "rent", dir: "asc" }))).toEqual(["Birch", "Alder", "Cedar", "Dogwood"]);
    expect(names(sortGrid(rows, { key: "name", dir: "desc" }))).toEqual(["Dogwood", "Cedar", "Birch", "Alder"]);
    expect(names(sortGrid(rows, { key: "estimate", dir: "desc" }))).toEqual(["Alder", "Birch", "Cedar", "Dogwood"]);
    expect(names(sortGrid(rows, { key: "confirmed", dir: "desc" }))[0]).toBe("Alder");
  });

  it("does not change the list it was given", () => {
    const before = names(rows);
    sortGrid(rows, { key: "name", dir: "desc" });
    expect(names(rows)).toEqual(before);
  });

  it("opens numbers biggest first and words A to Z, then flips on a second click", () => {
    expect(nextSort(GRID_DEFAULT_SORT, "send")).toEqual({ key: "send", dir: "desc" });
    expect(nextSort({ key: "send", dir: "desc" }, "send")).toEqual({ key: "send", dir: "asc" });
    expect(nextSort(GRID_DEFAULT_SORT, "name")).toEqual({ key: "name", dir: "asc" });
    expect(nextSort(GRID_DEFAULT_SORT, "rent")).toEqual({ key: "rent", dir: "asc" });
  });

  it("ticks every row shown up to the list cap and says how many did not fit", () => {
    expect(pickAllShown(["a"], ["a", "b", "c"])).toEqual({ picks: ["a", "b", "c"], leftOut: 0 });
    const shown = Array.from({ length: 40 }, (_, index) => `h${index}`);
    const result = pickAllShown(["x"], shown);
    expect(result.picks).toHaveLength(LIST_MAX_PICKS);
    expect(result.picks[0]).toBe("x");
    expect(result.leftOut).toBe(11);
  });
});
