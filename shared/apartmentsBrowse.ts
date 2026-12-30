import type { PublicApartment } from "./apartments";

/**
 * How the renter's page lays out its results (queue item 27, from the outside review of Dec 30 2026): whether a map
 * is worth showing, the one-line reference under a card's title, and the order picked with the sort control.
 * Pure: it reads only what a renter's browser already receives.
 */

/**
 * A map is shown only when it tells the truth about where the apartments are. Austin had 5 of its 904 communities
 * on the map, all near one suburb: a map like that says "everything is over there". In a big set (over 20) at least
 * 10 communities and at least 1 in 20 have to be placed; in a small set any placed community is worth a map.
 */
export const MAP_MIN_PLACED = 10;
export const MAP_MIN_SHARE = 0.05;
export function mapIsUseful(placed: number, total: number): boolean {
  if (total <= 0 || placed <= 0) return false;
  if (total <= 20) return true;
  return placed >= MAP_MIN_PLACED && placed / total >= MAP_MIN_SHARE;
}

/**
 * Whether the page shows a map for what the renter is looking at. With a market picked, that whole market decides
 * (not what is left after the other filters, so the map does not come and go as boxes are ticked); with none picked,
 * everything on the page decides. Either way something in the results has to be on it.
 */
export function showsMap(all: readonly Pick<PublicApartment, "market" | "lat" | "lng">[], market: string | null | undefined, placedInResults: number): boolean {
  if (placedInResults <= 0) return false;
  const base = market ? all.filter((apartment) => apartment.market === market) : all;
  return mapIsUseful(base.filter((apartment) => apartment.lat !== null && apartment.lng !== null).length, base.length);
}

/** "Addison · North · #A1274": the area, the side of town when known, and the community's reference. Never its name. */
export function cardRef(apartment: Pick<PublicApartment, "areaLabel" | "city" | "side" | "ref">): string {
  return [apartment.areaLabel?.trim() || apartment.city.trim(), apartment.side, apartment.ref].filter(Boolean).join(" · ");
}

export const RENTER_SORTS = ["best", "rentLow", "rentHigh", "newest"] as const;
export type RenterSort = (typeof RENTER_SORTS)[number];
export const RENTER_SORT_LABELS: Record<RenterSort, string> = { best: "Best match", rentLow: "Rent: low to high", rentHigh: "Rent: high to low", newest: "Newest built" };

/** The rent a card is sorted by: the lowest on file for the size picked (or bigger), else the lowest on file at all. Null when none is. */
export function sortRent(apartment: Pick<PublicApartment, "rentMin" | "rentByBeds">, beds: number | null | undefined): number | null {
  if (beds !== null && beds !== undefined) {
    const sized = apartment.rentByBeds.filter((entry) => entry.beds >= beds).map((entry) => entry.from);
    return sized.length ? Math.min(...sized) : null;
  }
  const rents = [...(apartment.rentMin !== null ? [apartment.rentMin] : []), ...apartment.rentByBeds.map((entry) => entry.from)];
  return rents.length ? Math.min(...rents) : null;
}

/**
 * The results in the order picked. Confirmed matches always stay ahead of the ones "we can check" (the heading
 * between them depends on it); inside each group the pick decides, a community with nothing on file for it goes
 * last, and ties keep the order they came in. "Best match" changes nothing.
 */
export function sortMatches<T extends { apartment: Pick<PublicApartment, "rentMin" | "rentByBeds" | "yearBuilt">; confirmed: boolean }>(matches: readonly T[], sort: RenterSort, beds: number | null | undefined): T[] {
  const rows = matches.map((match, index) => ({ match, index }));
  const key = (row: T): number | null => (sort === "newest" ? row.apartment.yearBuilt : sortRent(row.apartment, beds));
  const down = sort === "rentHigh" || sort === "newest";
  return rows.sort((a, b) => {
    if (a.match.confirmed !== b.match.confirmed) return Number(b.match.confirmed) - Number(a.match.confirmed);
    if (sort === "best") return a.index - b.index;
    const [one, two] = [key(a.match), key(b.match)];
    if (one === null || two === null) return one === two ? a.index - b.index : one === null ? 1 : -1;
    return (down ? two - one : one - two) || a.index - b.index;
  }).map((row) => row.match);
}
