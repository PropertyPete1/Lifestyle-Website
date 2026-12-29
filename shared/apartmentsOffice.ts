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
/**
 * Move-date reminders (Dec 24, 2026; Peter, Dec 23: "move-date reminders to the agent"). They show in "Needs you"
 * only: nothing is texted or emailed to anyone.
 */
/** A signed lease shows up this many days before its move-in day. */
export const OFFICE_MOVE_SOON_DAYS = 21;
/** A move-in day that passed with no lease confirmation keeps showing for this long, then stops nagging. */
export const OFFICE_MOVE_PASSED_DAYS = 60;
/** A lead's own move date shows up this many days out. */
export const OFFICE_LEAD_MOVE_DAYS = 28;
/** Lease reminders never take more than this many of the "Needs you" lines, so hearts and new leads still show. */
export const OFFICE_MOVE_MAX = 3;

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

export type OfficeLeadRow = { id: number; name: string; phoneE164: string | null; createdAt: Date; /** The day the renter said they want to move, YYYY-MM-DD. */ moveInDate?: string | null };

/** A lease, as far as a move-date reminder needs it. */
export type OfficeLeaseRow = {
  id: number;
  clientName: string;
  clientPhone: string | null;
  communityName: string;
  /** YYYY-MM-DD. */
  moveInDate: string | null;
  confirmationSentAt: Date | null;
  invoiceSentAt: Date | null;
  paidAt: Date | null;
  /** Set when the lease fell through: no reminder, and the client counts as having no lease. */
  cancelledAt?: Date | null;
};

export type OfficeNeed =
  /** A signed lease whose move-in day has passed with no lease confirmation sent: the invoice is waiting on it. */
  | { kind: "move_passed"; leaseId: number; clientName: string; communityName: string; days: number; on: string; at: string }
  /** A signed lease with the move-in day coming up. */
  | { kind: "move_soon"; leaseId: number; clientName: string; communityName: string; days: number; on: string; at: string }
  /** A lead who gave a move date that is a few weeks out and has no lease yet. */
  | { kind: "lead_move"; leadId: number; name: string; days: number; on: string; at: string }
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
  /** What to do first: lease move dates (three at most), hearts, fresh leads, leads with a move date coming, then lists nobody opened. */
  needsYou: OfficeNeed[];
  /** Signed leases with a move-in day coming up or just passed, all of them (the list above shows three at most). */
  moves: number;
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

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = (day: string) => Date.parse(`${day}T12:00:00Z`);
const validDay = (day: string | null | undefined): day is string => Boolean(day && ISO_DAY.test(day) && !Number.isNaN(dayMs(day)));
/** Whole days from today (Central) to a YYYY-MM-DD day; negative when the day has passed. */
export function daysUntil(day: string, now: Date = new Date()): number {
  return Math.round((dayMs(day) - dayMs(centralDay(now))) / DAY);
}
const personKey = (name: string, phone: string | null) => clientKey({ clientName: name, clientPhoneE164: phone });

/**
 * The move-date reminders: leases first (a move-in day that passed with no lease confirmation, oldest first,
 * then the moves coming up, soonest first), then leads who gave a move date and have no lease.
 */
export function moveReminders(input: { leases: readonly OfficeLeaseRow[]; leads: readonly OfficeLeadRow[]; now?: Date }): { leases: OfficeNeed[]; leads: OfficeNeed[] } {
  const now = input.now ?? new Date();
  const waiting = input.leases.filter((lease) => !lease.cancelledAt && validDay(lease.moveInDate) && !lease.confirmationSentAt && !lease.invoiceSentAt && !lease.paidAt)
    .map((lease) => ({ lease, on: lease.moveInDate as string, days: daysUntil(lease.moveInDate as string, now) }));
  const passed: OfficeNeed[] = waiting.filter((entry) => entry.days < 0 && -entry.days <= OFFICE_MOVE_PASSED_DAYS).sort((a, b) => a.days - b.days || a.lease.id - b.lease.id)
    .map(({ lease, on, days }) => ({ kind: "move_passed", leaseId: lease.id, clientName: lease.clientName, communityName: lease.communityName, days: -days, on, at: new Date(dayMs(on)).toISOString() }));
  const soon: OfficeNeed[] = waiting.filter((entry) => entry.days >= 0 && entry.days <= OFFICE_MOVE_SOON_DAYS).sort((a, b) => a.days - b.days || a.lease.id - b.lease.id)
    .map(({ lease, on, days }) => ({ kind: "move_soon", leaseId: lease.id, clientName: lease.clientName, communityName: lease.communityName, days, on, at: new Date(dayMs(on)).toISOString() }));
  // A lead who already has a lease (same phone, or same name when there is no phone) is on the lease's reminder, not here.
  const leased = new Set(input.leases.filter((lease) => !lease.cancelledAt).flatMap((lease) => [personKey(lease.clientName, lease.clientPhone), personKey(lease.clientName, null)]));
  const seen = new Set<string>();
  const leads: OfficeNeed[] = input.leads.filter((lead) => validDay(lead.moveInDate)).map((lead) => ({ lead, on: lead.moveInDate as string, days: daysUntil(lead.moveInDate as string, now) }))
    .filter((entry) => entry.days >= 0 && entry.days <= OFFICE_LEAD_MOVE_DAYS && !leased.has(personKey(entry.lead.name, entry.lead.phoneE164)) && !leased.has(personKey(entry.lead.name, null)))
    .sort((a, b) => a.days - b.days || b.lead.createdAt.getTime() - a.lead.createdAt.getTime())
    // The same person who filled two forms gets one reminder.
    .filter((entry) => { const key = personKey(entry.lead.name, entry.lead.phoneE164); if (seen.has(key)) return false; seen.add(key); return true; })
    .map(({ lead, on, days }) => ({ kind: "lead_move", leadId: lead.id, name: lead.name, days, on, at: new Date(dayMs(on)).toISOString() }));
  return { leases: [...passed, ...soon], leads };
}

export function officeSummary(input: { lists: readonly OfficeListRow[]; leads: readonly OfficeLeadRow[]; leases?: readonly OfficeLeaseRow[]; now?: Date }): OfficeSummary {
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

  const moves = moveReminders({ leases: input.leases ?? [], leads: input.leads, now });
  // A fresh lead with a move date coming up gets the one line that says more (the move date), not two.
  const movingLeadIds = new Set(moves.leads.flatMap((need) => (need.kind === "lead_move" ? [need.leadId] : [])));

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
    needsYou: [...moves.leases.slice(0, OFFICE_MOVE_MAX), ...loved, ...newLeads.filter((need) => !(need.kind === "new_lead" && movingLeadIds.has(need.leadId))), ...moves.leads, ...unopened].slice(0, OFFICE_NEEDS_YOU_MAX),
    moves: moves.leases.length,
  };
}

/** One line for a "needs you" row, in plain words. */
const shortDay = (day: string) => new Date(dayMs(day)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const inDays = (days: number) => (days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`);

export function needLine(need: OfficeNeed): string {
  if (need.kind === "move_passed") return `${need.clientName}'s move-in day at ${need.communityName} was ${shortDay(need.on)}. Send the lease confirmation so you can invoice.`;
  if (need.kind === "move_soon") return `${need.clientName} moves into ${need.communityName} ${inDays(need.days)} (${shortDay(need.on)}). Check in with them.`;
  if (need.kind === "lead_move") return `${need.name} wants to move ${inDays(need.days)} (${shortDay(need.on)}). Make sure they have a list.`;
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
