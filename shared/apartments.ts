import type { ApartmentCommunity, ApartmentFloorplan, ApartmentPhoto } from "../drizzle/schema";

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
  "By tapping Send, you agree that Lifestyle Design Realty may call and text you about apartments at the number you entered, including automated texts. Consent is not a condition of leasing.";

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
export const APARTMENT_INTERNAL_COLUMNS = ["id", "specialsUpdatedAt", "source", "sourceUrl", "sourceKey", "lastSyncAt", "status", "createdAt", "updatedAt"] as const;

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
  /** Map position: exact once named, rounded to about a kilometre while hidden. */
  lat: number | null;
  lng: number | null;
  named: { name: string; managementCompany: string | null; address: string; zip: string | null; websiteUrl: string | null; phone: string | null } | null;
  floorplans: PublicFloorplan[];
  photos: PublicPhoto[];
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

/** Two decimals is roughly a kilometre: enough to place a pin in the right part of town, not on the building. */
function roughCoordinate(value: number | null): number | null {
  return value === null ? null : Math.round(value * 100) / 100;
}

export function hiddenTitle(row: Pick<ApartmentCommunity, "areaLabel" | "city">): string {
  const place = row.areaLabel?.trim() || row.city.trim();
  return `Apartments in ${place}`;
}

export function presentFloorplan(row: ApartmentFloorplan): PublicFloorplan {
  return {
    name: row.name,
    beds: row.beds,
    baths: row.baths ?? null,
    sqft: row.sqft ?? null,
    rentMin: row.rentMin ?? null,
    rentMax: row.rentMax ?? null,
    availableCount: row.availableCount ?? null,
    availableFrom: row.availableFrom ?? null,
  };
}

export type PresentExtras = { floorplans?: readonly ApartmentFloorplan[]; photos?: readonly PublicPhoto[] };

/** The only way a community becomes something a renter receives. */
export function toPublicApartment(row: ApartmentCommunity, reveal: RevealMode, extras: PresentExtras = {}): PublicApartment {
  const lat = toNumber(row.lat);
  const lng = toNumber(row.lng);
  const named = reveal === "named";
  return {
    handle: row.handle,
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
    specials: row.specials ?? null,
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
    lat: named ? lat : roughCoordinate(lat),
    lng: named ? lng : roughCoordinate(lng),
    named: named
      ? { name: row.name, managementCompany: row.managementCompany ?? null, address: row.address, zip: row.zip ?? null, websiteUrl: row.websiteUrl ?? null, phone: row.phone ?? null }
      : null,
    floorplans: (extras.floorplans ?? []).map(presentFloorplan),
    photos: [...(extras.photos ?? [])],
  };
}

export const FREE_MOVERS_MIN_PERCENT = 100;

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
    // Send percent decides when it is on file, so an incentive is never promised on escort-only pay by mistake.
    freeMovers: (row.commissionPercent ?? row.commissionEscortPercent ?? 0) >= FREE_MOVERS_MIN_PERCENT,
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
};

/** Filters work on the public shape, so the renter's page and the locator's page filter the same way. */
export function matchesFilters(apartment: Pick<PublicApartment, "market" | "city" | "bedsMin" | "bedsMax" | "rentMin" | "secondChance">, filters: ApartmentFilters): boolean {
  if (filters.market && apartment.market !== filters.market) return false;
  if (filters.city && apartment.city.toLowerCase() !== filters.city.toLowerCase()) return false;
  if (filters.beds !== null && filters.beds !== undefined) {
    if (apartment.bedsMax !== null && apartment.bedsMax < filters.beds) return false;
    if (apartment.bedsMin !== null && apartment.bedsMax === null && apartment.bedsMin < filters.beds) return false;
  }
  if (filters.maxRent && apartment.rentMin !== null && apartment.rentMin > filters.maxRent) return false;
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
