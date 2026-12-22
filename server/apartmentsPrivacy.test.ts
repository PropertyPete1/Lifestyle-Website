import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { apartmentCommunities, type ApartmentCommunity } from "../drizzle/schema";
import {
  APARTMENT_INTERNAL_COLUMNS,
  APARTMENT_LOCATOR_ONLY_COLUMNS,
  APARTMENT_PUBLIC_COLUMNS,
  APARTMENT_REVEAL_COLUMNS,
  commissionLabel,
  estimateCommission,
  hiddenTitle,
  matchesFilters,
  presentCommission,
  toLocatorApartment,
  toPublicApartment,
} from "../shared/apartments";

/** Every private value is a string that could not appear by coincidence, so a leak is found by searching the JSON. */
const SECRET = {
  name: "ZZNAME Residences",
  managementCompany: "ZZMGMT Living",
  address: "4821 ZZSTREET Pkwy",
  zip: "78299",
  websiteUrl: "https://zzsite.example/community",
  phone: "210-555-0142",
  secondChanceNotes: "ZZSECOND ask for the manager",
  leasingContactName: "ZZCONTACT Person",
  leasingContactEmail: "zzleasing@example.com",
  leasingContactPhone: "210-555-0177",
  commissionNotes: "ZZPAYNOTE guest card required",
  commissionSetByName: "ZZSETTER",
  sourceUrl: "https://zzsource.example/page",
};

function fullRow(overrides: Partial<ApartmentCommunity> = {}): ApartmentCommunity {
  return {
    id: 9173,
    handle: "a1b2c3d4e5f60718",
    name: SECRET.name,
    managementCompany: SECRET.managementCompany,
    address: SECRET.address,
    city: "San Antonio",
    state: "TX",
    zip: SECRET.zip,
    market: "san-antonio",
    areaLabel: "Stone Oak",
    lat: "29.634512",
    lng: "-98.492377",
    websiteUrl: SECRET.websiteUrl,
    phone: SECRET.phone,
    yearBuilt: 2021,
    bedsMin: 1,
    bedsMax: 3,
    rentMin: 1210,
    rentMax: 2340,
    sqftMin: 640,
    sqftMax: 1410,
    amenities: JSON.stringify(["Pool", "Gym", " ", 7]),
    petPolicy: "Dogs and cats welcome",
    specials: "6 weeks free",
    specialsUpdatedAt: new Date("2026-12-20T15:00:00Z"),
    acceptsBrokenLease: true,
    acceptsEviction: false,
    acceptsLowCredit: true,
    incomeRestricted: false,
    acceptsFelony: false,
    acceptsMisdemeanor: true,
    acceptsForeclosure: false,
    acceptsBankruptcy: true,
    secondChanceNotes: SECRET.secondChanceNotes,
    leasingContactName: SECRET.leasingContactName,
    leasingContactEmail: SECRET.leasingContactEmail,
    leasingContactPhone: SECRET.leasingContactPhone,
    commissionPercent: 137,
    commissionEscortPercent: 151,
    commissionFlat: null,
    commissionBonus: 263,
    commissionBasis: "net_effective",
    commissionNotes: SECRET.commissionNotes,
    commissionSetByTeamId: 4417,
    commissionSetByName: SECRET.commissionSetByName,
    commissionSetAt: new Date("2026-12-21T18:00:00Z"),
    commissionConfirmed: true,
    paysLocators: "yes",
    commissionConfirmedOn: "2026-12-21",
    sourceKey: "w494999487",
    source: "bulk",
    sourceUrl: SECRET.sourceUrl,
    lastSyncAt: new Date("2026-12-21T09:00:00Z"),
    status: "live",
    createdAt: new Date("2026-12-01T12:00:00Z"),
    updatedAt: new Date("2026-12-21T18:00:00Z"),
    ...overrides,
  };
}

describe("apartment columns are all classified", () => {
  it("puts every column of apartment_communities in exactly one list", () => {
    const columns = Object.keys(getTableColumns(apartmentCommunities)).sort();
    const classified = [...APARTMENT_PUBLIC_COLUMNS, ...APARTMENT_REVEAL_COLUMNS, ...APARTMENT_LOCATOR_ONLY_COLUMNS, ...APARTMENT_INTERNAL_COLUMNS];
    expect(new Set(classified).size).toBe(classified.length);
    expect([...classified].sort()).toEqual(columns);
  });

  it("keeps every commission and leasing contact column locator-only", () => {
    const columns = Object.keys(getTableColumns(apartmentCommunities));
    const pay = columns.filter((column) => /commission|leasingContact/i.test(column));
    expect(pay.length).toBeGreaterThan(8);
    for (const column of pay) expect(APARTMENT_LOCATOR_ONLY_COLUMNS).toContain(column);
  });
});

describe("what a renter receives", () => {
  const keysDeep = (value: unknown, found = new Set<string>()): Set<string> => {
    if (Array.isArray(value)) value.forEach((item) => keysDeep(item, found));
    else if (value && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) {
        found.add(key);
        keysDeep(inner, found);
      }
    }
    return found;
  };

  it("has no pay, no leasing contact and no bookkeeping, hidden or named", () => {
    for (const reveal of ["hidden", "named"] as const) {
      const out = toPublicApartment(fullRow(), reveal);
      const json = JSON.stringify(out);
      const keys = keysDeep(out);
      for (const key of keys) expect(key).not.toMatch(/commission|leasing|contact|freeMovers|setBy|source|status|^id$|notes/i);
      for (const secret of [SECRET.secondChanceNotes, SECRET.leasingContactName, SECRET.leasingContactEmail, SECRET.leasingContactPhone, SECRET.commissionNotes, SECRET.commissionSetByName, SECRET.sourceUrl]) {
        expect(json).not.toContain(secret);
      }
      // The numbers themselves: 137 percent, 263 bonus, team id 4417, row id 9173.
      for (const number of ["137", "263", "4417", "9173", "w494999487", "2026-12-21"]) expect(json).not.toContain(number);
      expect(json).not.toContain("net_effective");
    }
  });

  it("hides the name, street address, site, phone and exact position until named", () => {
    const hidden = toPublicApartment(fullRow(), "hidden");
    const json = JSON.stringify(hidden);
    for (const secret of [SECRET.name, SECRET.managementCompany, SECRET.address, SECRET.zip, SECRET.websiteUrl, SECRET.phone]) expect(json).not.toContain(secret);
    expect(hidden.named).toBeNull();
    expect(hidden.title).toBe("Apartments in Stone Oak");
    expect(hidden.lat).toBe(29.63);
    expect(hidden.lng).toBe(-98.49);
    expect(json).not.toContain("634512");
  });

  it("gives the name and address once named", () => {
    const named = toPublicApartment(fullRow(), "named");
    expect(named.title).toBe(SECRET.name);
    expect(named.named).toEqual({ name: SECRET.name, managementCompany: SECRET.managementCompany, address: SECRET.address, zip: SECRET.zip, websiteUrl: SECRET.websiteUrl, phone: SECRET.phone });
    expect(named.lat).toBe(29.634512);
  });

  it("cleans the amenities list and carries the second-chance flags", () => {
    const out = toPublicApartment(fullRow(), "hidden");
    expect(out.amenities).toEqual(["Pool", "Gym"]);
    expect(out.secondChance).toEqual({ brokenLease: true, eviction: false, felony: false, misdemeanor: true, foreclosure: false, bankruptcy: true, lowCredit: true, incomeRestricted: false });
    expect(toPublicApartment(fullRow({ amenities: "not json" }), "hidden").amenities).toEqual([]);
  });

  it("falls back to the city when there is no area", () => {
    expect(hiddenTitle({ areaLabel: null, city: "Austin" })).toBe("Apartments in Austin");
    expect(hiddenTitle({ areaLabel: "  ", city: "Austin" })).toBe("Apartments in Austin");
  });
});

describe("what a locator receives", () => {
  it("adds pay, the leasing contact and the free movers flag", () => {
    const out = toLocatorApartment(fullRow());
    expect(out.commission).toEqual({ percent: 137, escortPercent: 151, flat: null, bonus: 263, basis: "net_effective", notes: SECRET.commissionNotes, confirmed: true, setByName: SECRET.commissionSetByName, setAt: "2026-12-21T18:00:00.000Z", freeMovers: true, paysLocators: "yes", confirmedOn: "2026-12-21" });
    expect(out.leasingContact).toEqual({ name: SECRET.leasingContactName, email: SECRET.leasingContactEmail, phone: SECRET.leasingContactPhone });
    expect(out.named.name).toBe(SECRET.name);
    expect(out.secondChanceNotes).toBe(SECRET.secondChanceNotes);
  });

  it("offers free movers at 100 percent and up, never below and never on a flat fee alone", () => {
    expect(presentCommission(fullRow({ commissionPercent: 100 })).freeMovers).toBe(true);
    expect(presentCommission(fullRow({ commissionPercent: 99 })).freeMovers).toBe(false);
    expect(presentCommission(fullRow({ commissionPercent: null, commissionEscortPercent: null, commissionFlat: 2000 })).freeMovers).toBe(false);
    expect(presentCommission(fullRow({ commissionPercent: 75, commissionEscortPercent: 125 })).freeMovers).toBe(false);
    expect(presentCommission(fullRow({ commissionPercent: null, commissionEscortPercent: 100 })).freeMovers).toBe(true);
  });
});

describe("commission maths", () => {
  it("is a percent of one month's rent plus the bonus", () => {
    expect(estimateCommission({ percent: 100, flat: null, bonus: null }, 1500)).toBe(1500);
    expect(estimateCommission({ percent: 125, flat: null, bonus: 200 }, 1500)).toBe(2075);
    expect(estimateCommission({ percent: 50, flat: null, bonus: null }, 1333)).toBe(667);
  });

  it("uses the flat fee in place of the percent", () => {
    expect(estimateCommission({ percent: 100, flat: 600, bonus: 100 }, 1500)).toBe(700);
  });

  it("says nothing when pay or rent is not on file", () => {
    expect(estimateCommission({ percent: null, flat: null, bonus: 200 }, 1500)).toBeNull();
    expect(estimateCommission({ percent: 100, flat: null, bonus: null }, null)).toBeNull();
    expect(estimateCommission({ percent: 100, flat: null, bonus: null }, 0)).toBeNull();
  });

  it("labels pay the way a locator reads it", () => {
    expect(commissionLabel({ percent: 100, flat: null, bonus: null })).toBe("100%");
    expect(commissionLabel({ percent: 100, flat: null, bonus: 200 })).toBe("100% + $200");
    expect(commissionLabel({ percent: null, flat: 1500, bonus: null })).toBe("$1,500 flat");
    expect(commissionLabel({ percent: null, flat: null, bonus: null })).toBe("Not on file");
    expect(commissionLabel({ percent: null, flat: null, bonus: 250 })).toBe("$250 bonus");
    expect(commissionLabel({ percent: 100, escortPercent: 125, flat: null, bonus: null })).toBe("100% send / 125% escort");
    expect(commissionLabel({ percent: 100, escortPercent: 100, flat: null, bonus: 200 })).toBe("100% + $200");
    expect(commissionLabel({ percent: null, escortPercent: 50, flat: null, bonus: null })).toBe("50% escort");
  });
});

describe("filters", () => {
  const apartment = toPublicApartment(fullRow(), "hidden");

  it("matches on market, city, bedrooms and rent", () => {
    expect(matchesFilters(apartment, {})).toBe(true);
    expect(matchesFilters(apartment, { market: "san-antonio", city: "san antonio", beds: 3, maxRent: 1300 })).toBe(true);
    expect(matchesFilters(apartment, { market: "austin" })).toBe(false);
    expect(matchesFilters(apartment, { beds: 4 })).toBe(false);
    expect(matchesFilters(apartment, { maxRent: 1100 })).toBe(false);
  });

  it("keeps only second-chance communities when the renter asks for them", () => {
    expect(matchesFilters(apartment, { brokenLease: true, lowCredit: true })).toBe(true);
    expect(matchesFilters(apartment, { eviction: true })).toBe(false);
    expect(matchesFilters(apartment, { misdemeanor: true, bankruptcy: true })).toBe(true);
    expect(matchesFilters(apartment, { felony: true })).toBe(false);
    expect(matchesFilters(apartment, { foreclosure: true, misdemeanor: true })).toBe(false);
    expect(matchesFilters(apartment, { incomeRestricted: true })).toBe(false);
  });

  it("does not drop a community whose prices or sizes are not on file", () => {
    const bare = toPublicApartment(fullRow({ bedsMin: null, bedsMax: null, rentMin: null, rentMax: null }), "hidden");
    expect(matchesFilters(bare, { beds: 2, maxRent: 1000 })).toBe(true);
  });
});
