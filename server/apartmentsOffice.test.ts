import { describe, expect, it } from "vitest";
import type { LocatorApartment } from "../shared/apartments";
import { daysUntil, moveReminders, OFFICE_LEAD_MOVE_DAYS, OFFICE_MOVE_MAX, OFFICE_MOVE_PASSED_DAYS, OFFICE_MOVE_SOON_DAYS, type OfficeLeaseRow, clientKey, gridPay, LIST_MAX_PICKS, needLine, nextSort, OFFICE_NEEDS_YOU_MAX, officeSummary, pickAllShown, sortGrid, GRID_DEFAULT_SORT, type OfficeLeadRow, type OfficeListRow } from "../shared/apartmentsOffice";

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
    expect(officeSummary({ lists: [], leads: [], now: NOW })).toEqual({ clients: 0, newLeads: 0, leadsToday: 0, leadsTotal: 0, listsSent: 0, listsThisWeek: 0, listsOpened: 0, listsLoved: 0, hearts: 0, needsYou: [], moves: 0 });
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

/* Move-date reminders (Dec 24, 2026). NOW is noon Central on Dec 23, 2026. */
const signed = (over: Partial<OfficeLeaseRow> & { id: number }): OfficeLeaseRow => ({ clientName: "Jane Doe", clientPhone: null, communityName: "The Abbey", moveInDate: null, confirmationSentAt: null, invoiceSentAt: null, paidAt: null, ...over });
const movingLead = (id: number, name: string, moveInDate: string | null, over: Partial<OfficeLeadRow> = {}): OfficeLeadRow => ({ id, name, phoneE164: null, createdAt: daysAgo(30), moveInDate, ...over });

describe("move-date reminders", () => {
  it("counts days in Central time, not UTC", () => {
    expect(daysUntil("2026-12-23", NOW)).toBe(0);
    expect(daysUntil("2027-01-02", NOW)).toBe(10);
    expect(daysUntil("2026-12-20", NOW)).toBe(-3);
    // 11 PM Central on Dec 23 is already Dec 24 in UTC; the office's day is still the 23rd.
    expect(daysUntil("2026-12-24", new Date("2026-12-24T05:00:00Z"))).toBe(1);
  });

  it("reminds about a signed lease from three weeks before the move, soonest first", () => {
    expect(OFFICE_MOVE_SOON_DAYS).toBe(21);
    const { leases } = moveReminders({ now: NOW, leads: [], leases: [
      signed({ id: 1, moveInDate: "2027-01-13" }), // 21 days out: in
      signed({ id: 2, moveInDate: "2027-01-14" }), // 22 days out: not yet
      signed({ id: 3, clientName: "Sam Lee", moveInDate: "2026-12-24" }),
      signed({ id: 4, clientName: "Today Mover", moveInDate: "2026-12-23" }),
      signed({ id: 5, moveInDate: null }),
      signed({ id: 6, moveInDate: "not a day" }),
    ] });
    expect(leases.map((need) => [need.kind, "leaseId" in need ? need.leaseId : null, "days" in need ? need.days : null])).toEqual([["move_soon", 4, 0], ["move_soon", 3, 1], ["move_soon", 1, 21]]);
    expect(needLine(leases[0])).toBe("Today Mover moves into The Abbey today (Dec 23). Check in with them.");
    expect(needLine(leases[1])).toBe("Sam Lee moves into The Abbey tomorrow (Dec 24). Check in with them.");
    expect(needLine(leases[2])).toBe("Jane Doe moves into The Abbey in 21 days (Jan 13). Check in with them.");
  });

  it("chases a move-in day that passed with no lease confirmation, oldest first, and lets go after 60 days", () => {
    expect(OFFICE_MOVE_PASSED_DAYS).toBe(60);
    const { leases } = moveReminders({ now: NOW, leads: [], leases: [
      signed({ id: 1, moveInDate: "2026-12-20" }),
      signed({ id: 2, clientName: "Old One", moveInDate: "2026-11-01" }),
      signed({ id: 3, moveInDate: "2026-10-23" }), // 61 days ago: dropped
      signed({ id: 4, moveInDate: "2026-12-30" }),
    ] });
    expect(leases.map((need) => [need.kind, "leaseId" in need ? need.leaseId : null])).toEqual([["move_passed", 2], ["move_passed", 1], ["move_soon", 4]]);
    expect(needLine(leases[1])).toBe("Jane Doe's move-in day at The Abbey was Dec 20. Send the lease confirmation so you can invoice.");
  });

  it("stops reminding once the lease confirmation is out, or the lease is invoiced or paid", () => {
    const { leases } = moveReminders({ now: NOW, leads: [], leases: [
      signed({ id: 1, moveInDate: "2026-12-20", confirmationSentAt: daysAgo(1) }),
      signed({ id: 2, moveInDate: "2026-12-30", invoiceSentAt: daysAgo(1) }),
      signed({ id: 3, moveInDate: "2026-12-30", paidAt: daysAgo(1) }),
    ] });
    expect(leases).toEqual([]);
  });

  it("reminds about a lead's own move date four weeks out, once per person, and not when they already have a lease", () => {
    expect(OFFICE_LEAD_MOVE_DAYS).toBe(28);
    const { leads } = moveReminders({ now: NOW, leases: [signed({ id: 1, clientName: "Has Lease", clientPhone: "(210) 555-0001", moveInDate: "2027-02-01" }), signed({ id: 2, clientName: "Named Only", moveInDate: null })], leads: [
      movingLead(1, "Maria Lopez", "2027-01-15"),
      movingLead(2, "Maria Lopez", "2027-01-20"), // same person, second form
      movingLead(3, "Far Out", "2027-01-21"), // 29 days
      movingLead(4, "Already Moved", "2026-12-22"),
      movingLead(5, "Has Lease", "2027-01-05", { phoneE164: "+12105550001" }),
      movingLead(6, "named only", "2027-01-05", { phoneE164: "+12105550002" }),
      movingLead(7, "No Date", null),
      movingLead(8, "Bo Soon", "2026-12-26", { phoneE164: "+12105550003" }),
    ] });
    expect(leads.map((need) => ("leadId" in need ? need.leadId : null))).toEqual([8, 1]);
    expect(needLine(leads[0])).toBe("Bo Soon wants to move in 3 days (Dec 26). Make sure they have a list.");
  });

  it("puts lease move dates at the top of Needs you, three at most, and never crowds out the hearts", () => {
    expect(OFFICE_MOVE_MAX).toBe(3);
    const summary = officeSummary({
      now: NOW,
      lists: [list({ id: 1, loved: 1, openCount: 1, lastLovedAt: daysAgo(0.5) }), list({ id: 2, clientName: "Sam Lee", createdAt: daysAgo(4) })],
      leads: [lead(7, "Ana", 1), { ...lead(8, "Bo", 0.2), moveInDate: "2027-01-05" }, movingLead(9, "Cy Old Lead", "2027-01-10")],
      leases: [signed({ id: 1, moveInDate: "2026-12-20" }), signed({ id: 2, moveInDate: "2026-12-28" }), signed({ id: 3, moveInDate: "2026-12-29" }), signed({ id: 4, moveInDate: "2026-12-30" })],
    });
    expect(summary.moves).toBe(4);
    expect(summary.needsYou).toHaveLength(OFFICE_NEEDS_YOU_MAX);
    // Three lease reminders, the heart, the fresh lead without a date, then Bo once (as a move date, not also as a new lead).
    expect(summary.needsYou.map((need) => need.kind)).toEqual(["move_passed", "move_soon", "move_soon", "loved", "new_lead", "lead_move"]);
    expect(summary.needsYou.filter((need) => "leadId" in need && need.leadId === 8)).toHaveLength(1);
    expect(summary.newLeads).toBe(2); // the count on the tile is unchanged
  });

  it("changes nothing for an office with no leases and no move dates", () => {
    const summary = officeSummary({ now: NOW, lists: [], leads: [lead(1, "Ana", 1)] });
    expect(summary.moves).toBe(0);
    expect(summary.needsYou.map((need) => need.kind)).toEqual(["new_lead"]);
  });
});
