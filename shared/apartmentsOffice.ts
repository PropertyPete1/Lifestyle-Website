import { estimateCommission, payIsStale, type LocatorApartment } from "./apartments";

/**
 * The agent's office (Dec 23, 2026, Peter: "This is my database. This is my office. This is my clients."):
 * the numbers on the dashboard and the order of the grid under it. Pure functions, so the page and the
 * server count the same way and the tests need no database.
 *
 * Nothing here is ever sent to a renter: it is built from a locator's own lists and leads and from
 * LocatorApartment rows.
 */

export const OFFICE_NAME = "Lifestyle Design Locators";

/** A lead counts as new for this many days. */
export const OFFICE_NEW_LEAD_DAYS = 7;
/** A list nobody opened after this many days is worth a nudge. */
export const OFFICE_UNOPENED_DAYS = 2;
export const OFFICE_NEEDS_YOU_MAX = 6;

const DAY = 24 * 60 * 60 * 1000;

export type OfficeListRow = {
  id: number;
  clientName: string;
  /** +1XXXXXXXXXX or null. */
  clientPhoneE164: string | null;
  /** How many communities were sent and how many the client marked "Love it". */
  picks: number;
  loved: number;
  openCount: number;
  lastLovedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

export type OfficeLeadRow = { id: number; name: string; phoneE164: string | null; createdAt: Date };

export type OfficeNeed =
  | { kind: "loved"; listId: number; clientName: string; count: number; at: string }
  | { kind: "new_lead"; leadId: number; name: string; at: string }
  | { kind: "unopened"; listId: number; clientName: string; days: number; at: string };

export type OfficeSummary = {
  /** Different people with a list that is still on. */
  clients: number;
  newLeads: number;
  leadsToday: number;
  leadsTotal: number;
  listsSent: number;
  listsThisWeek: number;
  listsOpened: number;
  /** Lists where the client loved at least one place, and the hearts in all. */
  listsLoved: number;
  hearts: number;
  /** What to do first: hearts, then fresh leads, then lists nobody opened. Newest first inside each. */
  needsYou: OfficeNeed[];
};

/** Two lists for the same person count once: same phone, or the same name when neither has a phone. */
export function clientKey(row: Pick<OfficeListRow, "clientName" | "clientPhoneE164">): string {
  const digits = (row.clientPhoneE164 ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return digits.length === 10 ? `p:${digits}` : `n:${row.clientName.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

/** YYYY-MM-DD in Central time, the office's day. */
function centralDay(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export function officeSummary(input: { lists: readonly OfficeListRow[]; leads: readonly OfficeLeadRow[]; now?: Date }): OfficeSummary {
  const now = input.now ?? new Date();
  const live = input.lists.filter((list) => !list.revokedAt);
  const weekAgo = now.getTime() - OFFICE_NEW_LEAD_DAYS * DAY;
  const fresh = input.leads.filter((lead) => lead.createdAt.getTime() >= weekAgo);
  const today = centralDay(now);

  const loved: OfficeNeed[] = live.filter((list) => list.loved > 0)
    .sort((a, b) => (b.lastLovedAt ?? b.createdAt).getTime() - (a.lastLovedAt ?? a.createdAt).getTime())
    .map((list) => ({ kind: "loved", listId: list.id, clientName: list.clientName, count: list.loved, at: (list.lastLovedAt ?? list.createdAt).toISOString() }));
  const newLeads: OfficeNeed[] = [...fresh].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((lead) => ({ kind: "new_lead", leadId: lead.id, name: lead.name, at: lead.createdAt.toISOString() }));
  const unopened: OfficeNeed[] = live.filter((list) => list.openCount === 0 && now.getTime() - list.createdAt.getTime() >= OFFICE_UNOPENED_DAYS * DAY)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((list) => ({ kind: "unopened", listId: list.id, clientName: list.clientName, days: Math.floor((now.getTime() - list.createdAt.getTime()) / DAY), at: list.createdAt.toISOString() }));

  return {
    clients: new Set(live.map(clientKey)).size,
    newLeads: fresh.length,
    leadsToday: input.leads.filter((lead) => centralDay(lead.createdAt) === today).length,
    leadsTotal: input.leads.length,
    listsSent: input.lists.length,
    listsThisWeek: input.lists.filter((list) => list.createdAt.getTime() >= weekAgo).length,
    listsOpened: live.filter((list) => list.openCount > 0).length,
    listsLoved: live.filter((list) => list.loved > 0).length,
    hearts: live.reduce((sum, list) => sum + list.loved, 0),
    needsYou: [...loved, ...newLeads, ...unopened].slice(0, OFFICE_NEEDS_YOU_MAX),
  };
}

/** One line for a "needs you" row, in plain words. */
export function needLine(need: OfficeNeed): string {
  if (need.kind === "loved") return `${need.clientName} loved ${need.count} ${need.count === 1 ? "place" : "places"}. Call them.`;
  if (need.kind === "new_lead") return `New lead: ${need.name}. Reach out today.`;
  return `${need.clientName} has not opened their list (${need.days} days). Send a nudge.`;
}

/* ---------- The grid: one row per community, pay in columns ---------- */

export const GRID_SORT_KEYS = ["pay", "name", "area", "send", "escort", "bonus", "estimate", "rent", "beds", "open", "built", "confirmed"] as const;
export type GridSortKey = (typeof GRID_SORT_KEYS)[number];
export type GridSort = { key: GridSortKey; dir: "asc" | "desc" };

/** "pay" keeps the order the server sent (best pay first). */
export const GRID_DEFAULT_SORT: GridSort = { key: "pay", dir: "desc" };

/** What each pay cell of a row shows. A flat fee replaces both percents; escort falls back to the send percent. */
export function gridPay(apartment: Pick<LocatorApartment, "commission" | "rentMin">): { send: number | null; escort: number | null; flat: number | null; bonus: number | null; estimate: number | null; stale: boolean; state: "on_file" | "none" | "no" | "call_back" } {
  const pay = apartment.commission;
  const has = pay.percent !== null || pay.escortPercent !== null || pay.flat !== null;
  const flat = pay.flat;
  return {
    send: flat !== null ? null : pay.percent,
    escort: flat !== null ? null : pay.escortPercent ?? pay.percent,
    flat,
    bonus: pay.bonus,
    estimate: estimateCommission({ ...pay, percent: pay.percent ?? pay.escortPercent }, apartment.rentMin),
    stale: has && payIsStale(pay.confirmedOn),
    state: pay.paysLocators === "no" ? "no" : has ? "on_file" : pay.paysLocators === "call_back" ? "call_back" : "none",
  };
}

function sortValue(apartment: LocatorApartment, key: GridSortKey): number | string | null {
  const pay = gridPay(apartment);
  switch (key) {
    case "name": return apartment.named.name.toLowerCase();
    case "area": return (apartment.areaLabel ?? apartment.city ?? "").toLowerCase() || null;
    case "send": return pay.send;
    case "escort": return pay.escort;
    case "bonus": return pay.bonus;
    case "estimate": return pay.estimate;
    case "rent": return apartment.rentMin;
    case "beds": return apartment.bedsMin;
    case "open": return apartment.openPlans;
    case "built": return apartment.yearBuilt;
    case "confirmed": return apartment.commission.confirmedOn;
    case "pay": return null;
  }
}

/**
 * Sorts the grid. Rows with nothing in the column always go to the bottom, whichever way the column is sorted,
 * so a click on "Send" never opens on a screen of blanks. Ties keep the server's order (best pay first).
 */
export function sortGrid(apartments: readonly LocatorApartment[], sort: GridSort = GRID_DEFAULT_SORT): LocatorApartment[] {
  if (sort.key === "pay") return sort.dir === "desc" ? [...apartments] : [...apartments].reverse();
  const flip = sort.dir === "asc" ? 1 : -1;
  return apartments.map((apartment, index) => ({ apartment, index, value: sortValue(apartment, sort.key) })).sort((a, b) => {
    if (a.value === null || b.value === null) return a.value === null && b.value === null ? a.index - b.index : a.value === null ? 1 : -1;
    if (a.value < b.value) return -flip;
    if (a.value > b.value) return flip;
    return a.index - b.index;
  }).map((entry) => entry.apartment);
}

/** The next sort when a column head is clicked: numbers open biggest first, words open A to Z; a second click flips it. */
export function nextSort(current: GridSort, key: GridSortKey): GridSort {
  if (current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { key, dir: key === "name" || key === "area" || key === "rent" ? "asc" : "desc" };
}

/** A list holds this many communities at most (the same cap the server enforces). */
export const LIST_MAX_PICKS = 30;

/** Ticks every row shown, up to the cap, keeping what was already ticked. Returns the new picks and how many did not fit. */
export function pickAllShown(current: readonly string[], shown: readonly string[]): { picks: string[]; leftOut: number } {
  const picks = [...current];
  let leftOut = 0;
  for (const handle of shown) {
    if (picks.includes(handle)) continue;
    if (picks.length >= LIST_MAX_PICKS) leftOut += 1; else picks.push(handle);
  }
  return { picks, leftOut };
}
