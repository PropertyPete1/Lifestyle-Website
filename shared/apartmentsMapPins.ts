/**
 * Map pins for communities that have a street address and no coordinates (queue item 10, Dec 26, 2026).
 *
 * How a community got its pin before this: only from the commission sheet's Lat and Lng columns, which read the
 * coordinates out of each row's Map link. Only the original rows carry such a link, so a complex Peter added by hand
 * has an address and no pin, and is missing from the map.
 *
 * The fix: the street address is looked up through the map connection the site already has (the same one Builder
 * Deals uses; no new key). These are the rules for that look-up. Nothing here calls out: the asking is in
 * server/apartmentsMapPins.ts. A pin is taken only when the answer is plainly this street address; anything less
 * leaves the community off the map, which is better than a pin in the wrong part of town.
 */

/** The site setting that holds what the look-up did last and which communities it already tried. */
export const MAP_PINS_STATE_SETTING = "apartments.mapPins";
/** One press looks up at most this many. */
export const MAP_PINS_BATCH_MAX = 25;
/** An address that gave no sure answer is not asked about again for this many days. */
export const MAP_PINS_RETRY_DAYS = 30;

export type PinRow = { id: number; address: string | null; city: string | null; zip: string | null; lat: string | null; lng: string | null };
export type PinState = { at: string | null; message: string; tried: Record<string, string> };
export const NO_PIN_STATE: PinState = { at: null, message: "", tried: {} };

/** The part of a geocoder's answer the rules read (Google's shape). */
export type PinAnswer = {
  status?: string;
  results?: Array<{
    address_components?: Array<{ long_name?: string; short_name?: string; types?: string[] }>;
    geometry?: { location?: { lat?: number; lng?: number }; location_type?: string };
  }>;
};
export type PinReading = { ok: true; lat: string; lng: string } | { ok: false; reason: "no_answer" | "not_exact" | "other_number" | "other_place" | "outside_texas" };

const filled = (value: string | null | undefined) => Boolean(value && value.trim());
const zip5 = (value: string | null | undefined) => (value ?? "").trim().match(/^\d{5}/)?.[0] ?? null;
const sameWord = (a: string, b: string) => a.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === b.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The house number an address starts with ("12474 Starcrest Dr" gives "12474"); null when it starts with none. */
export function streetNumber(address: string | null | undefined): string | null {
  return (address ?? "").trim().match(/^(\d{1,6})(?=[\s,-])/)?.[1] ?? null;
}

export function hasPin(row: Pick<PinRow, "lat" | "lng">): boolean {
  const lat = Number(row.lat), lng = Number(row.lng);
  return filled(row.lat) && filled(row.lng) && Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
}

/** What is asked: "12474 Starcrest Dr, San Antonio, TX 78216". Null when there is no numbered street or no city to ask about. */
export function pinQuery(row: Pick<PinRow, "address" | "city" | "zip">): string | null {
  const address = (row.address ?? "").replace(/\s+/g, " ").trim();
  const city = (row.city ?? "").trim();
  if (!streetNumber(address) || !city) return null;
  const zip = zip5(row.zip);
  return `${address}, ${city}, TX${zip ? ` ${zip}` : ""}`;
}

/** Texas, with a little room. A pin outside it is never kept. */
const inTexas = (lat: number, lng: number) => lat >= 25.5 && lat <= 36.8 && lng >= -107 && lng <= -93.3;

/**
 * Reads one answer. A pin is kept only when: the answer is a building or a point on that street (not a town, a ZIP or
 * a street's middle), its house number is the one on file, and its ZIP is the one on file (its town, when no ZIP is on
 * file). Six decimals are kept, like the sheet's own.
 */
export function readPinAnswer(answer: PinAnswer | null | undefined, row: Pick<PinRow, "address" | "city" | "zip">): PinReading {
  const first = answer?.status === "OK" ? answer.results?.[0] : undefined;
  const lat = first?.geometry?.location?.lat, lng = first?.geometry?.location?.lng;
  if (!first || typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, reason: "no_answer" };
  const kind = first.geometry?.location_type;
  if (kind !== "ROOFTOP" && kind !== "RANGE_INTERPOLATED") return { ok: false, reason: "not_exact" };
  const part = (type: string) => first.address_components?.find((component) => component.types?.includes(type));
  const number = part("street_number")?.long_name?.trim();
  if (!number || number !== streetNumber(row.address)) return { ok: false, reason: "other_number" };
  const wantZip = zip5(row.zip);
  if (wantZip) {
    if (zip5(part("postal_code")?.long_name) !== wantZip) return { ok: false, reason: "other_place" };
  } else {
    const town = part("locality")?.long_name ?? part("sublocality")?.long_name ?? "";
    if (!town || !sameWord(town, row.city ?? "")) return { ok: false, reason: "other_place" };
  }
  if (!inTexas(lat, lng)) return { ok: false, reason: "outside_texas" };
  return { ok: true, lat: lat.toFixed(6), lng: lng.toFixed(6) };
}

const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

/** Which rows to ask about now: an address that can be asked, no pin, and not tried in the last 30 days. Lowest id first. */
export function pinsDue<T extends PinRow>(rows: T[], state: PinState, today: string, limit: number = Number.MAX_SAFE_INTEGER): T[] {
  const now = dayNumber(today);
  return rows
    .filter((row) => !hasPin(row) && pinQuery(row) !== null)
    .filter((row) => { const tried = state.tried[String(row.id)]; return !tried || !Number.isFinite(dayNumber(tried)) || now - dayNumber(tried) >= MAP_PINS_RETRY_DAYS; })
    .sort((a, b) => a.id - b.id)
    .slice(0, Math.max(0, limit));
}

export function readPinState(value: string | null | undefined): PinState {
  try {
    const parsed = JSON.parse(value ?? "") as Partial<PinState> | null;
    if (!parsed || typeof parsed !== "object") return { ...NO_PIN_STATE, tried: {} };
    const tried: Record<string, string> = {};
    if (parsed.tried && typeof parsed.tried === "object") for (const [id, day] of Object.entries(parsed.tried)) if (/^\d+$/.test(id) && typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)) tried[id] = day;
    return { at: typeof parsed.at === "string" ? parsed.at : null, message: typeof parsed.message === "string" ? parsed.message.slice(0, 300) : "", tried };
  } catch { return { ...NO_PIN_STATE, tried: {} }; }
}

/** Tried marks older than the wait are dropped, and a community that now has a pin is forgotten, so the setting stays small. */
export function tidyTried(tried: Record<string, string>, today: string, stillWithout: Set<number>): Record<string, string> {
  const now = dayNumber(today);
  return Object.fromEntries(Object.entries(tried).filter(([id, day]) => stillWithout.has(Number(id)) && now - dayNumber(day) < MAP_PINS_RETRY_DAYS));
}

export type PinCounts = { asked: number; placed: number; unsure: number; stopped: boolean };
/** One sentence for the owner's screen. Counts only: no name, no address. */
export function pinMessage(counts: PinCounts, left: number): string {
  if (counts.stopped && counts.asked === 0) return "The map service did not answer. Nothing was changed. Try again later.";
  if (counts.asked === 0) return left > 0 ? `Nothing new to look up. ${left} could not be placed for sure and will be tried again in ${MAP_PINS_RETRY_DAYS} days, or type a fuller address for them.` : "Every paying community with a street address is on the map.";
  const placed = `${counts.placed} put on the map`;
  const unsure = counts.unsure > 0 ? `, ${counts.unsure} left off because the answer was not surely that address` : "";
  const stopped = counts.stopped ? ". The map service stopped answering part way; press again later" : "";
  return `Looked up ${counts.asked}: ${placed}${unsure}${stopped}.`;
}
