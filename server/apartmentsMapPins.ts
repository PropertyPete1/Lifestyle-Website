import { and, eq, isNotNull, isNull, ne, or } from "drizzle-orm";
import { apartmentCommunities } from "../drizzle/schema";
import { MAP_PINS_BATCH_MAX, MAP_PINS_STATE_SETTING, hasPin, pinMessage, pinQuery, pinsDue, readPinAnswer, readPinState, tidyTried, type PinAnswer, type PinCounts, type PinRow, type PinState } from "../shared/apartmentsMapPins";

/**
 * Puts paying communities that have a street address and no coordinates on the map (queue item 10). It runs only
 * when the owner presses the button on /apartments/admin: no scheduler job, at most 25 look-ups a press, one at a
 * time. Each address is asked about through the site's own map connection (the one Builder Deals already uses).
 * Rules: shared/apartmentsMapPins.ts. It only ever fills an EMPTY pin; a pin from the sheet is never changed.
 */
export type PinDeps = {
  /** Paying, not paused communities. */
  list: () => Promise<PinRow[]>;
  /** Asks about one address. Throws when the service cannot be reached. */
  geocode: (query: string) => Promise<PinAnswer>;
  /** Saves a pin on a row that still has none. */
  save: (id: number, lat: string, lng: string) => Promise<void>;
  loadState: () => Promise<PinState>;
  saveState: (state: PinState) => Promise<void>;
  now?: () => Date;
};
export type PinRound = PinCounts & { message: string; withPin: number; without: number; paying: number };

const chicagoDay = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(date);
let running = false;

export async function placeMapPins(deps: PinDeps, limit: number = MAP_PINS_BATCH_MAX): Promise<PinRound | { skipped: "busy" }> {
  if (running) return { skipped: "busy" };
  running = true;
  try {
    const now = (deps.now ?? (() => new Date()))();
    const today = chicagoDay(now);
    const rows = await deps.list();
    const state = await deps.loadState();
    const due = pinsDue(rows, state, today, Math.max(0, Math.min(limit, MAP_PINS_BATCH_MAX)));
    const counts: PinCounts = { asked: 0, placed: 0, unsure: 0, stopped: false };
    const tried = { ...state.tried };
    const placedIds = new Set<number>();
    for (const row of due) {
      const query = pinQuery(row);
      if (!query) continue;
      let answer: PinAnswer;
      // The service not answering is not the address's fault: stop, and leave this one to be asked again.
      try { answer = await deps.geocode(query); } catch { counts.stopped = true; break; }
      if (answer?.status && !["OK", "ZERO_RESULTS"].includes(answer.status)) { counts.stopped = true; break; }
      counts.asked += 1;
      const reading = readPinAnswer(answer, row);
      if (reading.ok) { await deps.save(row.id, reading.lat, reading.lng); counts.placed += 1; placedIds.add(row.id); }
      else { counts.unsure += 1; tried[String(row.id)] = today; }
    }
    const stillWithout = new Set(rows.filter((row) => !hasPin(row) && !placedIds.has(row.id)).map((row) => row.id));
    const withPin = rows.length - stillWithout.size;
    const message = pinMessage(counts, stillWithout.size);
    await deps.saveState({ at: now.toISOString(), message, tried: tidyTried(tried, today, stillWithout) });
    return { ...counts, message, withPin, without: stillWithout.size, paying: rows.length };
  } finally { running = false; }
}

/* ── the live pieces ───────────────────────────────────────────────── */

/** The same test the daily site reader uses: marked as paying, or not yet marked and with pay on file. */
const paysUs = () => or(
  eq(apartmentCommunities.paysLocators, "yes"),
  and(isNull(apartmentCommunities.paysLocators), or(isNotNull(apartmentCommunities.commissionPercent), isNotNull(apartmentCommunities.commissionEscortPercent), isNotNull(apartmentCommunities.commissionFlat))),
);

async function liveDeps(): Promise<PinDeps> {
  const { getDb, getSiteSettings, setSiteSetting } = await import("./db");
  const db = await getDb();
  if (!db) throw new Error("no_database");
  return {
    list: () => db.select({ id: apartmentCommunities.id, address: apartmentCommunities.address, city: apartmentCommunities.city, zip: apartmentCommunities.zip, lat: apartmentCommunities.lat, lng: apartmentCommunities.lng }).from(apartmentCommunities).where(and(paysUs(), ne(apartmentCommunities.status, "paused"))).limit(5000),
    geocode: async (query) => {
      const { makeRequest } = await import("./_core/map");
      return makeRequest<PinAnswer>("/maps/api/geocode/json", { address: query, components: "country:US|administrative_area:TX" });
    },
    // Only a row that still has no pin: a pin the sheet wrote in the meantime is left alone.
    save: async (id, lat, lng) => { await db.update(apartmentCommunities).set({ lat, lng }).where(and(eq(apartmentCommunities.id, id), or(isNull(apartmentCommunities.lat), eq(apartmentCommunities.lat, ""), isNull(apartmentCommunities.lng), eq(apartmentCommunities.lng, "")))); },
    loadState: async () => readPinState((await getSiteSettings([MAP_PINS_STATE_SETTING]))[0]?.value),
    saveState: async (state) => { await setSiteSetting(MAP_PINS_STATE_SETTING, JSON.stringify(state)); },
  };
}

/** What the owner's screen shows. Counts only. */
export async function mapPinStatus() {
  const deps = await liveDeps();
  const rows = await deps.list();
  const state = await deps.loadState();
  const without = rows.filter((row) => !hasPin(row));
  const today = chicagoDay(new Date());
  return { paying: rows.length, withPin: rows.length - without.length, without: without.length, noStreet: without.filter((row) => pinQuery(row) === null).length, ready: pinsDue(rows, state, today).length, batch: MAP_PINS_BATCH_MAX, at: state.at, message: state.message };
}

/** The owner's button. */
export async function placeMapPinsNow() {
  const round = await placeMapPins(await liveDeps());
  if ("skipped" in round) return { message: "It is already looking. Give it a minute.", status: await mapPinStatus() };
  console.info(`[apartments-pins] asked ${round.asked}, placed ${round.placed}, unsure ${round.unsure}${round.stopped ? ", stopped" : ""}`);
  return { message: round.message, status: await mapPinStatus() };
}
