import type { ApartmentCommunity, ApartmentFloorplan, ApartmentPhoto } from "../drizzle/schema";
import { refCode, sideOfTown, type SideOfTown } from "./apartmentsRef";

/**
 * Apartments: the shapes each side is allowed to receive.
 *
 * A renter gets a PublicApartment. A locator gets a LocatorApartment. The two
 * are built by the functions in this file and nowhere else, from an explicit
 * list of fields, so a new column is never sent to a renter by accident:
 * shared/apartments.test.ts fails until every column of apartment_communities
 * is classified below.
 */

export const APARTMENT_MARKETS = ["san-antonio", "austin", "new-braunfels", "dfw", "houston"] as const;
export type ApartmentMarket = (typeof APARTMENT_MARKETS)[number];

/** Shown beside the inquiry button and stored with every inquiry. */
export const APARTMENTS_CONSENT_TEXT =
  "I agree that Lifestyle Design Realty may call and text me about apartments at the number I entered, including automated texts, and may share my name and contact details with the communities I'm matched with so they know who sent me. Message frequency varies. Message and data rates may apply. Reply STOP to stop texts or HELP for help. Consent is not a condition of leasing.";

/** Site setting that decides whether renters see community names before they inquire. Default: hidden. */
export const APARTMENTS_REVEAL_SETTING = "apartments.reveal";

export const APARTMENT_MARKET_LABELS: Record<ApartmentMarket, string> = {
  "san-antonio": "San Antonio",
  austin: "Austin",
  "new-braunfels": "New Braunfels",
  dfw: "Dallas-Fort Worth",
  houston: "Houston",
};

/** Columns a renter may receive, as they are. */
export const APARTMENT_PUBLIC_COLUMNS = [
  "handle",
  "city",
  "state",
  "market",
  "areaLabel",
  "yearBuilt",
  "bedsMin",
  "bedsMax",
  "rentMin",
  "rentMax",
  "sqftMin",
  "sqftMax",
  "amenities",
  "petPolicy",
  "specials",
  "acceptsBrokenLease",
  "acceptsEviction",
  "acceptsLowCredit",
  "incomeRestricted",
  "acceptsFelony",
  "acceptsMisdemeanor",
  "acceptsForeclosure",
  "acceptsBankruptcy",
] as const;

/** Columns a renter receives only once names are revealed to them (see RevealMode). */
export const APARTMENT_REVEAL_COLUMNS = ["name", "managementCompany", "address", "zip", "lat", "lng", "websiteUrl", "phone"] as const;

/** Columns that never leave the server for a renter. Commission and leasing contact live here. */
export const APARTMENT_LOCATOR_ONLY_COLUMNS = [
  "secondChanceNotes",
  "leasingContactName",
  "leasingContactEmail",
  "leasingContactPhone",
  "commissionPercent",
  "commissionEscortPercent",
  "commissionFlat",
  "commissionBonus",
  "commissionBasis",
  "commissionNotes",
  "commissionSetByTeamId",
  "commissionSetByName",
  "commissionSetAt",
  "commissionConfirmed",
  "paysLocators",
  "commissionConfirmedOn",
] as const;

/** Bookkeeping columns: never sent to a renter, sent to a locator only where named in LocatorApartment. */
export const APARTMENT_INTERNAL_COLUMNS = ["id", "specialsUpdatedAt", "source", "sourceUrl", "sourceKey", "sheetPaySeen", "lastSyncAt", "status", "createdAt", "updatedAt"] as const;

/**
 * "hidden": the renter sees the area, prices, photos and features, not the
 * community's name, street address or own website. Same idea as Builder Deals,
 * where the name comes after the buyer has given a number.
 * "named": everything in APARTMENT_REVEAL_COLUMNS is included.
 */
export type RevealMode = "hidden" | "named";

export type PublicFloorplan = {
  name: string;
  beds: number;
  baths: string | null;
  sqft: number | null;
  rentMin: number | null;
  rentMax: number | null;
  availableCount: number | null;
  availableFrom: string | null;
};

export type PublicPhoto = {
  /** A served URL, never the storage key or the source URL. */
  url: string;
  caption: string | null;
  kind: ApartmentPhoto["kind"];
};

export type PublicApartment = {
  handle: string;
  /** "#A1274": a short reference a renter can quote, worked out from the handle alone. Never the name, the address or an id from a public source. */
  ref: string;
  /** "North", "Central" ...: the side of town, one word. Null when there is no position on file. */
  side: SideOfTown | null;
  /** "Apartments in Stone Oak" while hidden, the real name once named. */
  title: string;
  city: string;
  state: string;
  market: string;
  areaLabel: string | null;
  yearBuilt: number | null;
  bedsMin: number | null;
  bedsMax: number | null;
  rentMin: number | null;
  rentMax: number | null;
  sqftMin: number | null;
  sqftMax: number | null;
  amenities: string[];
  petPolicy: string | null;
  specials: string | null;
  secondChance: { brokenLease: boolean; eviction: boolean; felony: boolean; misdemeanor: boolean; foreclosure: boolean; bankruptcy: boolean; lowCredit: boolean; incomeRestricted: boolean };
  /** Map position: exact once named; while hidden, the centre of the general area (shared by every community in it), never the community's own. */
  lat: number | null;
  lng: number | null;
  /** While hidden: the size of the general area to shade around lat/lng, in miles. Null once named (the position is then the community's own). */
  areaMiles: number | null;
  named: { name: string; managementCompany: string | null; address: string; zip: string | null; websiteUrl: string | null; phone: string | null } | null;
  floorplans: PublicFloorplan[];
  photos: PublicPhoto[];
  /**
   * True when a renter who leases here through us gets free movers or a free cleaning (Peter, Dec 23 2026:
   * renters see it "for all apartments 100% or more"). A yes or no only: the pay behind it never leaves the server.
   */
  moveInPerk: boolean;
  /** YYYY-MM-DD (Central) of the last time the floor plans were read from the community's own site; null when they never were. */
  plansCheckedOn: string | null;
  /** The lowest rent on file for each bedroom count (0 = studio), fewest bedrooms first. Empty when no plan has a rent. */
  rentByBeds: Array<{ beds: number; from: number }>;
  /** Every bedroom count (0 = studio) that has a floor plan on file, with a rent or not, fewest first. A size is only "confirmed" when it is in here. */
  planBeds: number[];
  /** Floor plans the community's site says are open; null when no plan says either way. */
  openPlans: number | null;
};

export type ApartmentCommission = {
  /** Percent of one month's rent when the locator sends the client. */
  percent: number | null;
  /** Percent when the locator escorts the client; null = same as sending. */
  escortPercent: number | null;
  flat: number | null;
  bonus: number | null;
  basis: ApartmentCommunity["commissionBasis"];
  notes: string | null;
  confirmed: boolean;
  setByName: string | null;
  /** ISO time. */
  setAt: string | null;
  /** True when the send percent (escort percent if no send percent is on file) is 100 or more: the client qualifies for free movers or cleaning. */
  freeMovers: boolean;
  /** What the community said when asked if it pays locators; null = not asked yet. */
  paysLocators: ApartmentCommunity["paysLocators"];
  /** YYYY-MM-DD the pay was last confirmed. */
  confirmedOn: string | null;
};

/** Pay confirmed more than 30 days ago (or never dated) is worth a call before quoting it. */
export const PAY_STALE_DAYS = 30;
export function payIsStale(confirmedOn: string | null | undefined, now: Date = new Date()): boolean {
  if (!confirmedOn || !/^\d{4}-\d{2}-\d{2}$/.test(confirmedOn)) return true;
  const at = Date.parse(`${confirmedOn}T12:00:00Z`);
  return !Number.isFinite(at) || now.getTime() - at > PAY_STALE_DAYS * 24 * 60 * 60 * 1000;
}

export type LocatorApartment = Omit<PublicApartment, "named"> & {
  named: NonNullable<PublicApartment["named"]>;
  status: ApartmentCommunity["status"];
  commission: ApartmentCommission;
  leasingContact: { name: string | null; email: string | null; phone: string | null };
  secondChanceNotes: string | null;
  sourceUrl: string | null;
  /** ISO time. */
  updatedAt: string;
};

export function parseStringArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
  } catch {
    return [];
  }
}

function toNumber(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/*
 * A general area, never a spot (Peter, Dec 28 2026: like the builder site, "it just shows a radius to the
 * clients ... we aren't free information"; Steven agreed). While names are hidden, a renter's browser is
 * sent the centre of the map square the community sits in, not a rounded copy of its own position, and
 * the page draws a shaded circle there with no pin. Every community in a square shares one centre, so
 * nothing about where it sits inside the circle can be worked out from what is sent.
 *
 * The square is 0.04 degrees a side: in Texas at most 1.9 miles from its centre to a corner, so a 2-mile
 * circle always holds the community (a test checks the whole state).
 */
export const AREA_SQUARE_DEGREES = 0.04;
export const AREA_RADIUS_MILES = 2;

/** The centre of the map square a position falls in. Null when there is no position. */
export function areaCentre(lat: number | null, lng: number | null): { lat: number; lng: number } | null {
  if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const centre = (value: number) => Math.round((Math.floor(value / AREA_SQUARE_DEGREES) + 0.5) * AREA_SQUARE_DEGREES * 10_000) / 10_000;
  return { lat: centre(lat), lng: centre(lng) };
}

/** A community's own name taken out of words a renter reads while names are hidden (a special that says "Welcome to Elm Row", a floor plan called "Elm Row A1"). */
export function withoutName(text: string | null, name: string): string | null {
  if (!text) return text;
  const kind = "(?:apartments?|apartment homes|residences|lofts|flats|townhomes)";
  const core = name.trim().replace(new RegExp(`\\s+${kind}$`, "i"), "");
  if (core.length < 3) return text;
  const escaped = core.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return text.replace(new RegExp(`(?:\\bthe\\s+)?${escaped}(?:\\s+${kind})?`, "gi"), "this community").replace(/\s{2,}/g, " ").trim();
}

export function hiddenTitle(row: Pick<ApartmentCommunity, "areaLabel" | "city">): string {
  const place = row.areaLabel?.trim() || row.city.trim();
  return `Apartments in ${place}`;
}

/**
 * Bathrooms as text, never rounded up: "2.5" stays 2.5 (a loft described as 2.5 baths once showed 3). Halves and
 * quarters are kept as written; anything finer is cut down to the quarter below. Null when it is not a bath count.
 */
export function bathsText(n: number | null | undefined): string | null {
  if (n === null || n === undefined || !Number.isFinite(n) || n <= 0 || n > 6) return null;
  const kept = Math.floor(n * 4 + 1e-9) / 4;
  return kept > 0 ? String(kept) : null;
}

/** The bath count a floor plan's own name states ("Loft 2 Bed 2.5 Bath", "The Elm 2x2.5"), as written. Null when the name states none. */
export function bathsInName(name: string | null | undefined): string | null {
  const text = name ?? "";
  const found = /(?<![\d.])(\d(?:\.\d{1,2})?)\s*-?\s*(?:bath(?:room)?s?|ba)\b/i.exec(text) ?? /(?<![\d.])[0-6]\s*x\s*(\d(?:\.\d{1,2})?)(?![\d.])/i.exec(text);
  return found ? bathsText(Number(found[1])) : null;
}

export function presentFloorplan(row: ApartmentFloorplan): PublicFloorplan {
  return {
    name: row.name,
    beds: row.beds,
    // What the plan's own name says wins over a count kept beside it, so the two lines of a plan never disagree.
    baths: bathsInName(row.name) ?? row.baths ?? null,
    sqft: row.sqft ?? null,
    rentMin: row.rentMin ?? null,
    rentMax: row.rentMax ?? null,
    availableCount: row.availableCount ?? null,
    availableFrom: row.availableFrom ?? null,
  };
}

/** summaryFloorplans: plans used only for the per-bedroom prices, the open count and the checked date, when the plans themselves are not sent (the list). */
export type PresentExtras = { floorplans?: readonly ApartmentFloorplan[]; photos?: readonly PublicPhoto[]; summaryFloorplans?: readonly ApartmentFloorplan[] };

/** The only way a community becomes something a renter receives. */
/**
 * What a RENTER's browser is sent. Peter, Dec 28 2026: there is one apartment site for customers, ours, and a renter is never
 * sent to the complex's own website. The complex's website and office phone stay on the team's side only (the site reader and
 * the agent office use them), so they are taken out of everything a renter's page receives, shown or not.
 */
export function forRenter<T extends { named: PublicApartment["named"] }>(apartment: T): T {
  return apartment.named ? { ...apartment, named: { ...apartment.named, websiteUrl: null, phone: null } } : apartment;
}

/**
 * A special a renter moving in can use. A community's page often lists a reward for RESIDENTS who refer a friend;
 * that is not a move-in special, so it is not shown as one and "Has a special" does not count it (found by the
 * outside review, Dec 28 2026). The rest of the line is kept when it is an actual offer; marketing with no offer
 * in it ("our offers make moving in even more rewarding") is not a special either.
 */
export function moveInSpecial(text: string | null | undefined): string | null {
  const special = (text ?? "").trim();
  if (!special) return null;
  // Sentence by sentence: one about referring a friend is dropped, whatever it pays.
  const kept = (special.match(/[^.!?\n]+[.!?*]*\s*/g) ?? [special]).filter((part) => !/\brefer(?:s|red|ral|rals|ring)?\b|\bresident (?:reward|bonus)/i.test(part)).join("").trim();
  if (!kept) return null;
  // What is left has to be an actual offer: an amount or something free. A headline with no offer in it ("**DECEMBER
  // MOVE-IN SPECIAL**", "Look & Lease Special") tells a renter nothing and is not shown (outside review, Dec 30 2026);
  // neither is marketing with no offer. A year or a size ("2026", "2 bedroom") is not an amount.
  const amounts = kept.replace(/\b20\d\d\b/g, " ").replace(SIZE_PHRASE, " ").replace(/\b[1-5]\s*x\s*[1-4](?:\.5)?\b/gi, " ");
  return /\d|\bfree\b|\b(?:one|two|three|half)\b|½/i.test(amounts) ? kept : null;
}

const SIZE_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const SIZE_NUMBER = "(?:[1-5]|one|two|three|four|five)";
/** "2 bedroom", "two- and four-bedroom", "1, 2 & 3 BR", "1 to 3 beds". */
const SIZE_PHRASE = new RegExp(`(?<![\\d.,$])\\b(${SIZE_NUMBER}(?:\\s*-?\\s*(?:,|and|&|or|/|to|through|thru|-|–)\\s*(?:and\\s+|or\\s+)?${SIZE_NUMBER})*)\\s*-?\\s*(?:bed(?:room)?s?|br|bd)\\b`, "gi");

/**
 * The home sizes a special names (0 = studio), fewest first; empty when it names none, which means it is for every
 * size. "Half off two- and four-bedroom homes" is [2, 4]; "1 to 3 bedrooms" is [1, 2, 3]; "2x2" is [2].
 */
export function specialSizes(text: string | null | undefined): number[] {
  const special = text ?? "";
  const sizes = new Set<number>();
  if (/\bstudios?\b|\befficienc(?:y|ies)\b/i.test(special)) sizes.add(0);
  for (const phrase of Array.from(special.matchAll(SIZE_PHRASE))) {
    const parts = phrase[1].toLowerCase().split(new RegExp(`(${SIZE_NUMBER})`, "i")).filter((part) => part !== "");
    let last: number | null = null;
    let range = false;
    for (const part of parts) {
      const size = /^[1-5]$/.test(part) ? Number(part) : SIZE_WORDS[part];
      if (size === undefined) { range = /^\s*(?:to|through|thru|-|–)\s*$/.test(part); continue; }
      if (range && last !== null) for (let between = Math.min(last, size); between <= Math.max(last, size); between += 1) sizes.add(between);
      sizes.add(size);
      last = size;
      range = false;
    }
  }
  for (const shape of Array.from(special.matchAll(/(?<![\d.$,])\b([1-5])\s*x\s*[1-4](?:\.5)?\b/gi))) sizes.add(Number(shape[1]));
  return Array.from(sizes).sort((a, b) => a - b);
}

/**
 * Whether a community's special is one a renter who picked a home size can use. A special that names sizes counts
 * only when it names the size picked, or a bigger one that this community has a floor plan for (the filter is
 * "3+"); a special for two- and four-bedroom homes is not a special on a three-bedroom (outside review, Dec 30
 * 2026). A special that names no size is for every size. With no size picked, any special counts.
 */
export function specialForSize(special: string | null | undefined, beds: number | null | undefined, sizesOnFile: readonly number[] = []): boolean {
  if (!special) return false;
  if (beds === null || beds === undefined) return true;
  const named = specialSizes(special);
  if (!named.length) return true;
  return named.some((size) => size === beds || (size > beds && sizesOnFile.includes(size)));
}

export function toPublicApartment(row: ApartmentCommunity, reveal: RevealMode, extras: PresentExtras = {}): PublicApartment {
  const lat = toNumber(row.lat);
  const lng = toNumber(row.lng);
  const named = reveal === "named";
  const area = named ? null : areaCentre(lat, lng);
  return {
    handle: row.handle,
    ref: refCode(row.handle),
    side: sideOfTown(row.market, lat, lng),
    title: named ? row.name : hiddenTitle(row),
    city: row.city,
    state: row.state,
    market: row.market,
    areaLabel: row.areaLabel ?? null,
    yearBuilt: row.yearBuilt ?? null,
    bedsMin: row.bedsMin ?? null,
    bedsMax: row.bedsMax ?? null,
    rentMin: row.rentMin ?? null,
    rentMax: row.rentMax ?? null,
    sqftMin: row.sqftMin ?? null,
    sqftMax: row.sqftMax ?? null,
    amenities: parseStringArray(row.amenities),
    petPolicy: row.petPolicy ?? null,
    specials: moveInSpecial(named ? row.specials ?? null : withoutName(row.specials ?? null, row.name)),
    secondChance: {
      brokenLease: row.acceptsBrokenLease,
      eviction: row.acceptsEviction,
      felony: row.acceptsFelony,
      misdemeanor: row.acceptsMisdemeanor,
      foreclosure: row.acceptsForeclosure,
      bankruptcy: row.acceptsBankruptcy,
      lowCredit: row.acceptsLowCredit,
      incomeRestricted: row.incomeRestricted,
    },
    lat: named ? lat : area?.lat ?? null,
    lng: named ? lng : area?.lng ?? null,
    areaMiles: named || !area ? null : AREA_RADIUS_MILES,
    named: named
      ? { name: row.name, managementCompany: row.managementCompany ?? null, address: row.address, zip: row.zip ?? null, websiteUrl: row.websiteUrl ?? null, phone: row.phone ?? null }
      : null,
    floorplans: (extras.floorplans ?? []).map(presentFloorplan).map((plan) => (named ? plan : { ...plan, name: withoutName(plan.name, row.name) ?? plan.name })),
    // A photo's caption often carries the community's name ("Elm Row pool deck"): not sent while names are hidden.
    photos: (extras.photos ?? []).map((photo) => (named ? photo : { ...photo, caption: null })),
    moveInPerk: qualifiesForMoveInPerk(row),
    plansCheckedOn: plansCheckedOn(extras.floorplans ?? extras.summaryFloorplans ?? []),
    rentByBeds: rentByBeds(extras.floorplans ?? extras.summaryFloorplans ?? []),
    planBeds: planBeds(extras.floorplans ?? extras.summaryFloorplans ?? []),
    openPlans: openPlanCount(extras.floorplans ?? extras.summaryFloorplans ?? []),
  };
}

export const RENT_BY_BEDS_MAX = 4;

export function rentByBeds(plans: readonly Pick<ApartmentFloorplan, "beds" | "rentMin">[]): Array<{ beds: number; from: number }> {
  const lowest = new Map<number, number>();
  for (const plan of plans) {
    if (plan.rentMin === null || plan.rentMin === undefined || plan.rentMin <= 0) continue;
    const seen = lowest.get(plan.beds);
    if (seen === undefined || plan.rentMin < seen) lowest.set(plan.beds, plan.rentMin);
  }
  return Array.from(lowest.entries()).sort((a, b) => a[0] - b[0]).slice(0, RENT_BY_BEDS_MAX).map(([beds, from]) => ({ beds, from }));
}

/** The bedroom counts that have a floor plan on file (0 = studio), each once, fewest first. */
export function planBeds(plans: readonly Pick<ApartmentFloorplan, "beds">[]): number[] {
  return Array.from(new Set(plans.map((plan) => plan.beds).filter((beds) => Number.isInteger(beds) && beds >= 0 && beds <= 9))).sort((a, b) => a - b);
}

export function openPlanCount(plans: readonly Pick<ApartmentFloorplan, "availableCount" | "availableFrom">[], today: string = centralDate()): number | null {
  let stated = 0;
  let open = 0;
  for (const plan of plans) {
    const opening = planOpening({ availableCount: plan.availableCount ?? null, availableFrom: plan.availableFrom ?? null }, today);
    if (opening.kind === "unknown") continue;
    stated += 1;
    if (opening.kind !== "none") open += 1;
  }
  return stated ? open : null;
}

/** YYYY-MM-DD in Central time: the day a renter in Texas would call "today". */
export function centralDate(at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** The day the site-read floor plans were last written. Plans a locator typed in by hand do not count as a check. */
export function plansCheckedOn(plans: readonly Pick<ApartmentFloorplan, "sourceKey" | "createdAt">[]): string | null {
  let newest = 0;
  for (const plan of plans) {
    if (!plan.sourceKey?.startsWith("site:") || !plan.createdAt) continue;
    const at = new Date(plan.createdAt).getTime();
    if (Number.isFinite(at) && at > newest) newest = at;
  }
  return newest ? centralDate(new Date(newest)) : null;
}

export type PlanOpening = { kind: "none" } | { kind: "now"; count: number | null } | { kind: "from"; date: string; count: number | null } | { kind: "count"; count: number } | { kind: "unknown" };

/** What to tell a renter about one floor plan's openings, from what the community's site said. */
export function planOpening(plan: Pick<PublicFloorplan, "availableCount" | "availableFrom">, today: string = centralDate()): PlanOpening {
  if (plan.availableCount === 0) return { kind: "none" };
  const count = plan.availableCount !== null && plan.availableCount > 0 ? plan.availableCount : null;
  if (plan.availableFrom && /^\d{4}-\d{2}-\d{2}$/.test(plan.availableFrom)) return plan.availableFrom <= today ? { kind: "now", count } : { kind: "from", date: plan.availableFrom, count };
  return count !== null ? { kind: "count", count } : { kind: "unknown" };
}

export const FREE_MOVERS_MIN_PERCENT = 100;

/**
 * Free movers or cleaning: send percent of 100 or more. Send percent decides when it is on file, so the perk is
 * never promised on escort-only pay by mistake; a flat fee alone never counts; a community marked as not paying
 * locators never counts, whatever old number is still on file.
 */
export function qualifiesForMoveInPerk(row: Pick<ApartmentCommunity, "commissionPercent" | "commissionEscortPercent" | "paysLocators">): boolean {
  if (row.paysLocators === "no") return false;
  return (row.commissionPercent ?? row.commissionEscortPercent ?? 0) >= FREE_MOVERS_MIN_PERCENT;
}

/**
 * Whether a community is a CONFIRMED match for what the renter picked, or only one "we can check". The word has to
 * mean it (outside review, Dec 30 2026: "37 confirmed matches" for 4+ bedrooms while most cards said "Ask for floor
 * plans"):
 * - bedrooms picked: a floor plan of that size (or bigger, the filter is "4+") is on file;
 * - bedrooms and a max rent: a floor plan of that size is on file with a rent inside the budget;
 * - a max rent alone: a rent on file inside the budget;
 * - a second-chance box ticked that no community is marked for yet (`unanswered`): nothing is confirmed, whatever else fits;
 * - nothing picked: a photo or a rent on file.
 * The page lists confirmed ones first and the rest under their own heading. A photo never confirms a size or a rent.
 */
export function confirmedFor(apartment: Pick<PublicApartment, "rentMin" | "rentByBeds" | "photos"> & Partial<Pick<PublicApartment, "planBeds">>, filters: Pick<ApartmentFilters, "maxRent" | "beds">, unanswered: boolean = false): boolean {
  if (unanswered) return false;
  const beds = filters.beds ?? null;
  const max = filters.maxRent || null;
  if (beds !== null) {
    if (max) return apartment.rentByBeds.some((entry) => entry.beds >= beds && entry.from <= max);
    return (apartment.planBeds ?? apartment.rentByBeds.map((entry) => entry.beds)).some((size) => size >= beds);
  }
  if (max) return (apartment.rentMin !== null && apartment.rentMin <= max) || apartment.rentByBeds.some((entry) => entry.from <= max);
  return apartment.photos.length > 0 || apartment.rentMin !== null || apartment.rentByBeds.length > 0;
}

/**
 * The order renters see with no search of their own: communities with the free movers or cleaning
 * offer first (Peter, Dec 23 2026: "the incentives are gonna motivate people to use us"), then the ones
 * with photos, then the ones with a rent, then by name. It reads only what a renter already receives
 * (a yes or no for the offer, never the pay behind it), so the order tells them nothing new.
 */
export function renterOrder<T extends Pick<PublicApartment, "title" | "moveInPerk" | "photos" | "rentMin" | "rentByBeds">>(apartments: T[]): T[] {
  const rank = (apartment: T) => (apartment.moveInPerk ? 0 : 4) + (apartment.photos.length > 0 ? 0 : 2) + (apartment.rentMin !== null || apartment.rentByBeds.length > 0 ? 0 : 1);
  return apartments
    .map((apartment, index) => ({ apartment, index, rank: rank(apartment) }))
    .sort((a, b) => a.rank - b.rank || a.apartment.title.localeCompare(b.apartment.title) || a.index - b.index)
    .map((entry) => entry.apartment);
}

export function presentCommission(row: ApartmentCommunity): ApartmentCommission {
  return {
    percent: row.commissionPercent ?? null,
    escortPercent: row.commissionEscortPercent ?? null,
    flat: row.commissionFlat ?? null,
    bonus: row.commissionBonus ?? null,
    basis: row.commissionBasis,
    notes: row.commissionNotes ?? null,
    confirmed: row.commissionConfirmed,
    setByName: row.commissionSetByName ?? null,
    setAt: row.commissionSetAt ? row.commissionSetAt.toISOString() : null,
    freeMovers: qualifiesForMoveInPerk(row),
    paysLocators: row.paysLocators ?? null,
    confirmedOn: row.commissionConfirmedOn ?? null,
  };
}

/** What a signed-in locator receives: the renter's view, named, plus pay and the leasing contact. */
export function toLocatorApartment(row: ApartmentCommunity, extras: PresentExtras = {}): LocatorApartment {
  const base = toPublicApartment(row, "named", extras);
  return {
    ...base,
    named: base.named!,
    status: row.status,
    commission: presentCommission(row),
    leasingContact: { name: row.leasingContactName ?? null, email: row.leasingContactEmail ?? null, phone: row.leasingContactPhone ?? null },
    secondChanceNotes: row.secondChanceNotes ?? null,
    sourceUrl: row.sourceUrl ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * What the locator is paid on a lease at this rent, in dollars, or null when
 * the community's pay is not on file. Percent is of one month's rent; a flat
 * fee replaces the percent; the bonus is added to either.
 */
export function estimateCommission(commission: Pick<ApartmentCommission, "percent" | "flat" | "bonus">, monthlyRent: number | null | undefined): number | null {
  const bonus = commission.bonus ?? 0;
  if (commission.flat !== null && commission.flat !== undefined) return commission.flat + bonus;
  if (commission.percent === null || commission.percent === undefined) return null;
  if (!monthlyRent || monthlyRent <= 0) return null;
  return Math.round((monthlyRent * commission.percent) / 100) + bonus;
}

/** "100%", "100% send / 125% escort", "$500 flat", "100% + $200", or "Not on file". */
export function commissionLabel(commission: Pick<ApartmentCommission, "percent" | "flat" | "bonus"> & { escortPercent?: number | null }): string {
  const money = (n: number) => `$${n.toLocaleString("en-US")}`;
  const send = commission.percent ?? null;
  const escort = commission.escortPercent ?? null;
  const percents = escort !== null && escort !== send ? `${send !== null ? `${send}% send / ` : ""}${escort}% escort` : send !== null ? `${send}%` : null;
  const base = commission.flat !== null && commission.flat !== undefined ? `${money(commission.flat)} flat` : percents;
  if (!base) return commission.bonus ? `${money(commission.bonus)} bonus` : "Not on file";
  return commission.bonus ? `${base} + ${money(commission.bonus)}` : base;
}

export type ApartmentFilters = {
  market?: string | null;
  city?: string | null;
  /** Minimum bedrooms wanted; 0 = studio. */
  beds?: number | null;
  maxRent?: number | null;
  brokenLease?: boolean;
  eviction?: boolean;
  felony?: boolean;
  misdemeanor?: boolean;
  foreclosure?: boolean;
  bankruptcy?: boolean;
  lowCredit?: boolean;
  incomeRestricted?: boolean;
  /** Only communities where the renter gets free movers or cleaning. */
  perk?: boolean;
  /** Only communities with a special on file. */
  special?: boolean;
};

/** Filters work on the public shape, so the renter's page and the locator's page filter the same way. */
export function matchesFilters(apartment: Pick<PublicApartment, "market" | "city" | "bedsMin" | "bedsMax" | "rentMin" | "secondChance"> & Partial<Pick<PublicApartment, "moveInPerk" | "specials" | "rentByBeds" | "planBeds">>, filters: ApartmentFilters): boolean {
  if (filters.perk && !apartment.moveInPerk) return false;
  // "Has a special": with a home size picked, a special that names other sizes only does not count.
  if (filters.special && !specialForSize(apartment.specials, filters.beds, apartment.planBeds ?? [])) return false;
  if (filters.market && apartment.market !== filters.market) return false;
  if (filters.city && apartment.city.toLowerCase() !== filters.city.toLowerCase()) return false;
  if (filters.beds !== null && filters.beds !== undefined) {
    if (apartment.bedsMax !== null && apartment.bedsMax < filters.beds) return false;
    if (apartment.bedsMin !== null && apartment.bedsMax === null && apartment.bedsMin < filters.beds) return false;
  }
  if (filters.maxRent && apartment.rentMin !== null && apartment.rentMin > filters.maxRent) return false;
  // Bedrooms AND a max rent: the SAME size has to be in budget. A place whose one-bedroom fits is not a match for
  // someone who asked for three bedrooms under that rent (found by the outside review, Dec 28 2026). When no rent is
  // on file for that size the place is kept: it is shown under "more we can check", never as a confirmed match.
  if (filters.maxRent && filters.beds !== null && filters.beds !== undefined && apartment.rentByBeds?.length) {
    const sized = apartment.rentByBeds.filter((entry) => entry.beds >= filters.beds!);
    if (sized.length && !sized.some((entry) => entry.from <= filters.maxRent!)) return false;
  }
  if (filters.brokenLease && !apartment.secondChance.brokenLease) return false;
  if (filters.eviction && !apartment.secondChance.eviction) return false;
  if (filters.felony && !apartment.secondChance.felony) return false;
  if (filters.misdemeanor && !apartment.secondChance.misdemeanor) return false;
  if (filters.foreclosure && !apartment.secondChance.foreclosure) return false;
  if (filters.bankruptcy && !apartment.secondChance.bankruptcy) return false;
  if (filters.lowCredit && !apartment.secondChance.lowCredit) return false;
  if (filters.incomeRestricted && !apartment.secondChance.incomeRestricted) return false;
  return true;
}
