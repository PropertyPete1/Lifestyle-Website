import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { apartmentCommunities, type ApartmentCommunity } from "../drizzle/schema";
import {
  APARTMENT_INTERNAL_COLUMNS,
  AREA_RADIUS_MILES,
  AREA_SQUARE_DEGREES,
  areaCentre,
  withoutName,
  APARTMENT_LOCATOR_ONLY_COLUMNS,
  APARTMENT_PUBLIC_COLUMNS,
  APARTMENT_REVEAL_COLUMNS,
  commissionLabel,
  estimateCommission,
  hiddenTitle,
  confirmedFor,
  planBeds,
  bathsInName,
  bathsText,
  presentFloorplan,
  specialForSize,
  specialSizes,
  matchesFilters,
  moveInSpecial,
  openPlanCount,
  planOpening,
  plansCheckedOn,
  presentCommission,
  rentByBeds,
  forRenter,
  toLocatorApartment,
  toPublicApartment,
} from "../shared/apartments";
import { seesTeamPay, subscriberCommission, teamPayOn, toSubscriberApartment, type OwnPay } from "./apartmentsSubscriberOffice";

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
    sheetPaySeen: "yes|137|151||263|2026-12-21|",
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
  it("never hands anyone what the commission sheet last said (it holds the pay)", () => {
    const row = fullRow({ commissionPercent: 137, commissionEscortPercent: 151, commissionBonus: 263 });
    for (const out of [toPublicApartment(row, "hidden"), toPublicApartment(row, "named"), toLocatorApartment(row)]) {
      const json = JSON.stringify(out);
      expect(json).not.toContain("sheetPaySeen");
      expect(json).not.toContain("yes|137");
    }
    expect(APARTMENT_INTERNAL_COLUMNS).toContain("sheetPaySeen");
  });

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
    // A general area, not a rounded copy of its own position: the centre of the map square it sits in.
    expect(hidden.lat).toBe(29.62);
    expect(hidden.lng).toBe(-98.5);
    expect(hidden.areaMiles).toBe(AREA_RADIUS_MILES);
    expect(json).not.toContain("634512");
    expect(json).not.toContain("492377");
    expect(json).not.toContain("29.63");
  });

  // Peter, Dec 28 2026: like the builder site, a renter sees a radius, never a spot ("we aren't free information").
  it("sends every hidden community in one map square the very same centre, so nothing places it inside the circle", () => {
    const spots = [["29.600001", "-98.519999"], ["29.620000", "-98.500000"], ["29.639999", "-98.480001"], ["29.634512", "-98.492377"]];
    const sent = spots.map(([lat, lng]) => toPublicApartment(fullRow({ lat, lng }), "hidden"));
    expect(new Set(sent.map((one) => `${one.lat},${one.lng}`))).toEqual(new Set(["29.62,-98.5"]));
    // The next square over is a different area.
    expect(toPublicApartment(fullRow({ lat: "29.640001", lng: "-98.492377" }), "hidden").lat).toBe(29.66);
    // No position on file: no area, no circle.
    const nowhere = toPublicApartment(fullRow({ lat: null, lng: null }), "hidden");
    expect([nowhere.lat, nowhere.lng, nowhere.areaMiles]).toEqual([null, null, null]);
    expect(areaCentre(Number.NaN, 1)).toBeNull();
  });

  it("draws a circle big enough to hold the community anywhere in Texas", () => {
    const miles = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
      const rad = Math.PI / 180;
      const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
      return 3958.8 * 2 * Math.asin(Math.sqrt(h));
    };
    let farthest = 0;
    for (let lat = 25.85; lat <= 36.5; lat += 0.0437) for (let lng = -106.6; lng <= -93.5; lng += 0.0719) {
      // The corners of a square are the farthest points from its centre.
      const corner = { lat: Math.floor(lat / AREA_SQUARE_DEGREES) * AREA_SQUARE_DEGREES + 1e-9, lng: Math.floor(lng / AREA_SQUARE_DEGREES) * AREA_SQUARE_DEGREES + 1e-9 };
      const centre = areaCentre(corner.lat, corner.lng)!;
      farthest = Math.max(farthest, miles(corner, centre));
    }
    expect(farthest).toBeLessThan(AREA_RADIUS_MILES);
    expect(farthest).toBeGreaterThan(1.5);
  });

  it("keeps the community's name out of photo captions, specials and floor plan names while hidden", () => {
    const row = fullRow({ specials: "Welcome to ZZNAME Residences! 6 weeks free at the ZZNAME residences." });
    const extras = { photos: [{ url: "/api/apartments/photo/1", caption: "ZZNAME Residences pool deck", kind: "amenity" as const }], floorplans: [{ id: 1, communityId: 1, name: "ZZNAME A1", beds: 1, baths: "1", sqft: 650, rentMin: 1200, rentMax: null, availableCount: null, availableFrom: null, sourceKey: null, createdAt: new Date(), updatedAt: new Date() }] as never };
    const hidden = toPublicApartment(row, "hidden", extras);
    expect(JSON.stringify(hidden)).not.toMatch(/zzname/i);
    expect(hidden.specials).toBe("Welcome to this community! 6 weeks free at this community.");
    expect(hidden.photos).toEqual([{ url: "/api/apartments/photo/1", caption: null, kind: "amenity" }]);
    expect(hidden.floorplans[0].name).toBe("this community A1");
    // Once named (a list a locator sent), everything reads as the community wrote it.
    const named = toPublicApartment(row, "named", extras);
    expect(named.specials).toContain("ZZNAME Residences");
    expect(named.photos[0].caption).toBe("ZZNAME Residences pool deck");
    expect(named.areaMiles).toBeNull();
    expect(withoutName("6 weeks free", "ZZNAME Residences")).toBe("6 weeks free");
    expect(withoutName(null, "ZZNAME Residences")).toBeNull();
    expect(withoutName("Go big", "Go")).toBe("Go big");
  });

  it("gives the name and address once named", () => {
    const named = toPublicApartment(fullRow(), "named");
    expect(named.title).toBe(SECRET.name);
    expect(named.named).toEqual({ name: SECRET.name, managementCompany: SECRET.managementCompany, address: SECRET.address, zip: SECRET.zip, websiteUrl: SECRET.websiteUrl, phone: SECRET.phone });
    expect(named.lat).toBe(29.634512);
  });

  it("never sends a renter the complex's own website or office phone, named or not (Peter, Dec 28 2026: one site for customers, ours)", () => {
    const sent = forRenter(toPublicApartment(fullRow(), "named"));
    const json = JSON.stringify(sent);
    expect(json).not.toContain("zzsite.example");
    expect(json).not.toContain(SECRET.phone);
    expect(sent.named).toEqual({ name: SECRET.name, managementCompany: SECRET.managementCompany, address: SECRET.address, zip: SECRET.zip, websiteUrl: null, phone: null });
    expect(forRenter(toPublicApartment(fullRow(), "hidden")).named).toBeNull();
    // The team's side still has them: the agent office and the site reader need both.
    expect(JSON.stringify(toLocatorApartment(fullRow()))).toContain("zzsite.example");
  });

  it("the two renter routes pass everything they send through forRenter", async () => {
    const { readFileSync } = await import("node:fs");
    const router = readFileSync(new URL("./apartmentsRouter.ts", import.meta.url), "utf8");
    expect(router).toContain(".map((apartment) => forRenter(who.subscriber ? forSubscriberClient(apartment) : apartment))");
    expect(router).toContain("return forRenter(who?.subscriber ? forSubscriberClient(apartment) : apartment);");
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

  it("tells a renter yes or no about free movers or cleaning, by the same rule, and nothing about the pay", () => {
    for (const reveal of ["hidden", "named"] as const) {
      expect(toPublicApartment(fullRow({ commissionPercent: 100 }), reveal).moveInPerk).toBe(true);
      expect(toPublicApartment(fullRow({ commissionPercent: 99 }), reveal).moveInPerk).toBe(false);
      expect(toPublicApartment(fullRow({ commissionPercent: null, commissionEscortPercent: null, commissionFlat: 2000 }), reveal).moveInPerk).toBe(false);
      expect(toPublicApartment(fullRow({ commissionPercent: 75, commissionEscortPercent: 125 }), reveal).moveInPerk).toBe(false);
      expect(toPublicApartment(fullRow({ commissionPercent: null, commissionEscortPercent: null }), reveal).moveInPerk).toBe(false);
      const out = toPublicApartment(fullRow({ commissionPercent: 160 }), reveal);
      expect(out.moveInPerk).toBe(true);
      expect(typeof out.moveInPerk).toBe("boolean");
      expect(JSON.stringify(out)).not.toContain("160");
    }
  });

  it("never offers the perk where the community said it does not pay locators, even with an old percent on file", () => {
    expect(toPublicApartment(fullRow({ commissionPercent: 150, paysLocators: "no" }), "named").moveInPerk).toBe(false);
    expect(presentCommission(fullRow({ commissionPercent: 150, paysLocators: "no" })).freeMovers).toBe(false);
    expect(toPublicApartment(fullRow({ commissionPercent: 150, paysLocators: "call_back" }), "named").moveInPerk).toBe(true);
    expect(toPublicApartment(fullRow({ commissionPercent: 150, paysLocators: null }), "named").moveInPerk).toBe(true);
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
    // Bedrooms and a max rent together: the SAME size has to be in budget (the outside review found three-bedrooms over budget in the results).
    const sized = { ...apartment, bedsMin: 1, bedsMax: 3, rentMin: 950, rentByBeds: [{ beds: 1, from: 950 }, { beds: 2, from: 1215 }, { beds: 3, from: 1390 }] };
    expect(matchesFilters(sized, { maxRent: 1000 })).toBe(true);
    expect(matchesFilters(sized, { beds: 3, maxRent: 1000 })).toBe(false);
    expect(matchesFilters(sized, { beds: 2, maxRent: 1250 })).toBe(true);
    expect(matchesFilters(sized, { beds: 2, maxRent: 1200 })).toBe(false);
    expect(matchesFilters(sized, { beds: 3, maxRent: 1400 })).toBe(true);
    // No rent on file for that size: kept (it is listed under "more we can check"), never called a confirmed match.
    expect(matchesFilters({ ...sized, rentByBeds: [{ beds: 1, from: 950 }] }, { beds: 3, maxRent: 1000 })).toBe(true);
    expect(confirmedFor({ ...sized, photos: [] }, { beds: 3, maxRent: 1400 })).toBe(true);
    expect(confirmedFor({ ...sized, rentByBeds: [{ beds: 1, from: 950 }], photos: [] }, { beds: 3, maxRent: 1000 })).toBe(false);
    expect(confirmedFor({ rentMin: null, rentByBeds: [], photos: [] }, { maxRent: 1500 })).toBe(false);
    expect(confirmedFor({ rentMin: 1100, rentByBeds: [], photos: [] }, { maxRent: 1500 })).toBe(true);
    expect(confirmedFor({ rentMin: null, rentByBeds: [], photos: [] }, {})).toBe(false);
    expect(confirmedFor({ rentMin: null, rentByBeds: [], photos: [{ url: "https://example.com/a.jpg" } as never] }, {})).toBe(true);
    expect(matchesFilters(apartment, { maxRent: 1100 })).toBe(false);
  });

  it("\"confirmed\" means a floor plan of that size is on file, never a photo (queue item 24)", () => {
    const photo = [{ url: "https://example.com/a.jpg" } as never];
    // 4+ bedrooms: a photo and a rent for smaller homes confirm nothing.
    expect(confirmedFor({ rentMin: 1200, rentByBeds: [{ beds: 1, from: 1200 }], planBeds: [1, 2], photos: photo }, { beds: 4 })).toBe(false);
    expect(confirmedFor({ rentMin: null, rentByBeds: [], planBeds: [], photos: photo }, { beds: 4 })).toBe(false);
    // A four-bedroom plan on file confirms the size, with a rent or not; a bigger one counts for "4+".
    expect(confirmedFor({ rentMin: null, rentByBeds: [], planBeds: [2, 4], photos: [] }, { beds: 4 })).toBe(true);
    expect(confirmedFor({ rentMin: null, rentByBeds: [], planBeds: [5], photos: [] }, { beds: 4 })).toBe(true);
    expect(confirmedFor({ rentMin: null, rentByBeds: [], planBeds: [0], photos: [] }, { beds: 0 })).toBe(true);
    // With a budget too, the plan of that size needs a rent inside it: a plan with no rent is not enough.
    expect(confirmedFor({ rentMin: null, rentByBeds: [], planBeds: [4], photos: photo }, { beds: 4, maxRent: 3000 })).toBe(false);
    expect(confirmedFor({ rentMin: 1000, rentByBeds: [{ beds: 1, from: 1000 }, { beds: 4, from: 3100 }], planBeds: [1, 4], photos: photo }, { beds: 4, maxRent: 3000 })).toBe(false);
    expect(confirmedFor({ rentMin: 1000, rentByBeds: [{ beds: 1, from: 1000 }, { beds: 4, from: 2900 }], planBeds: [1, 4], photos: [] }, { beds: 4, maxRent: 3000 })).toBe(true);
    // A budget alone: a rent on file inside it.
    expect(confirmedFor({ rentMin: null, rentByBeds: [{ beds: 2, from: 1800 }], planBeds: [2], photos: photo }, { maxRent: 1500 })).toBe(false);
    expect(confirmedFor({ rentMin: null, rentByBeds: [{ beds: 2, from: 1400 }], planBeds: [2], photos: [] }, { maxRent: 1500 })).toBe(true);
    // A second-chance box nobody is marked for yet: nothing is confirmed, whatever else is on file.
    expect(confirmedFor({ rentMin: 1000, rentByBeds: [{ beds: 4, from: 2900 }], planBeds: [4], photos: photo }, { beds: 4, maxRent: 3000 }, true)).toBe(false);
    expect(confirmedFor({ rentMin: 1000, rentByBeds: [], planBeds: [], photos: photo }, {}, true)).toBe(false);
  });

  it("the sizes on file come from the floor plans, each once, and reach the renter's card", () => {
    const sizes = (list: number[]) => planBeds(list.map((beds) => ({ beds })));
    expect(sizes([2, 1, 2, 0, 4, 1])).toEqual([0, 1, 2, 4]);
    expect(sizes([])).toEqual([]);
    expect(sizes([-1, 2.5, 12, 3])).toEqual([3]);
  });

  it("with a home size picked, \"Has a special\" does not count a special for other sizes (queue item 25)", () => {
    expect(specialSizes("Half off two- and four-bedroom homes")).toEqual([2, 4]);
    expect(specialSizes("6 weeks free on 1, 2 & 3 bedrooms")).toEqual([1, 2, 3]);
    expect(specialSizes("$500 off 1 to 3 bedroom homes")).toEqual([1, 2, 3]);
    expect(specialSizes("One month free on studios and 2BR")).toEqual([0, 2]);
    expect(specialSizes("Up to 8 weeks free on select 2x2 homes")).toEqual([2]);
    expect(specialSizes("1 month free, 2 bedrooms only")).toEqual([2]);
    expect(specialSizes("$1,500 off your first month")).toEqual([]);
    expect(specialSizes("12 month lease: 6 weeks free")).toEqual([]);
    expect(specialSizes(null)).toEqual([]);
    const special = "Half off two- and four-bedroom homes";
    // The case found: a three-bedroom shown with a special for two- and four-bedroom homes.
    expect(specialForSize(special, 3, [1, 2, 3])).toBe(false);
    expect(specialForSize(special, 2, [1, 2, 3])).toBe(true);
    expect(specialForSize(special, 4, [])).toBe(true);
    // "3+" takes a bigger home only when this community has a floor plan of that size on file.
    expect(specialForSize(special, 3, [3, 4])).toBe(true);
    expect(specialForSize(special, 1, [1])).toBe(false);
    // No size named: it is for every size. No size picked: any special counts. No special: never.
    expect(specialForSize("6 weeks free", 3, [])).toBe(true);
    expect(specialForSize(special, null, [])).toBe(true);
    expect(specialForSize(null, null, [])).toBe(false);
    const place = { ...toPublicApartment(fullRow(), "hidden"), specials: special, planBeds: [1, 2, 3], bedsMin: 1, bedsMax: 3 };
    expect(matchesFilters(place, { special: true })).toBe(true);
    expect(matchesFilters(place, { special: true, beds: 3 })).toBe(false);
    expect(matchesFilters(place, { special: true, beds: 2 })).toBe(true);
    expect(matchesFilters(place, { beds: 3 })).toBe(true);
  });

  it("bathrooms are shown as they are on file and never rounded up (queue item 25)", () => {
    expect(bathsText(2.5)).toBe("2.5");
    expect(bathsText(2.75)).toBe("2.75");
    expect(bathsText(2.9)).toBe("2.75");
    expect(bathsText(2)).toBe("2");
    expect(bathsText(0)).toBeNull();
    expect(bathsText(9)).toBeNull();
    expect(bathsInName("Loft 2 Bed 2.5 Bath")).toBe("2.5");
    expect(bathsInName("The Elm 2x2.5")).toBe("2.5");
    expect(bathsInName("B2 - 2 Bedroom / 2 Bathrooms")).toBe("2");
    expect(bathsInName("A1")).toBeNull();
    expect(bathsInName("Plan 1250")).toBeNull();
    const row = { name: "Loft 2 Bed 2.5 Bath", beds: 2, baths: "3", sqft: null, rentMin: null, rentMax: null, availableCount: null, availableFrom: null } as never;
    expect(presentFloorplan(row).baths).toBe("2.5");
    expect(presentFloorplan({ ...(row as object), name: "Loft" } as never).baths).toBe("3");
  });

  it("a reward for residents who refer a friend is not shown as a move-in special", () => {
    expect(moveInSpecial("Residents earn $500 for referring a friend!")).toBeNull();
    expect(moveInSpecial("Refer a friend and get a $500 gift card")).toBeNull();
    expect(moveInSpecial("Up to 8 Weeks Free Base Rent!")).toBe("Up to 8 Weeks Free Base Rent!");
    expect(moveInSpecial("UP TO 4 WEEKS FREE BASE RENT + $500 GIFT CARD!")).toBe("UP TO 4 WEEKS FREE BASE RENT + $500 GIFT CARD!");
    expect(moveInSpecial("$500 gift card when you lease this week")).toBe("$500 gift card when you lease this week");
    expect(moveInSpecial("6 weeks free. Residents: refer a friend for $300.")).toBe("6 weeks free.");
    expect(moveInSpecial("🥰Refer a friend receive $500 off your rent!🤑")).toBeNull();
    expect(moveInSpecial("From discounted rent to waived fees, our offers make moving in even more rewarding.")).toBeNull();
    // A headline with no offer in it is not a special (queue item 25): nothing a renter can use is in it.
    for (const empty of ["MOVE IN SPECIAL", "Look & Lease Special", "**DECEMBER MOVE-IN SPECIAL**", "December 2026 Move-In Special", "Specials on select 2 bedroom homes", "Ask about our 2x2 special"]) expect(moveInSpecial(empty)).toBeNull();
    for (const real of ["**DECEMBER MOVE-IN SPECIAL** 6 weeks free", "Half off two- and four-bedroom homes", "$500 off select 2 bedroom homes", "Receive 1 Month FREE + Tour & Apply within 24 hrs to receive an additional ½ Month FREE!", "FREE RENT UNTIL 2027 & $600 MOVING CREDIT ON US!", "One Month Free!", "Enjoy Waived Application and Admin Fees with 4 Weeks Free"]) expect(moveInSpecial(real)).toBe(real);
    expect(moveInSpecial("  ")).toBeNull();
    expect(moveInSpecial(null)).toBeNull();
    expect(toPublicApartment(fullRow({ specials: "Refer a friend, get $500" }), "named").specials).toBeNull();
    expect(matchesFilters(toPublicApartment(fullRow({ specials: "Refer a friend, get $500" }), "named"), { special: true })).toBe(false);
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

describe("what the list says about a community's floor plans", () => {
  const plan = (over: Record<string, unknown>) => ({ beds: 1, rentMin: null, availableCount: null, availableFrom: null, sourceKey: "site:a1|1", createdAt: new Date("2026-12-23T15:00:00Z"), ...over }) as never;

  it("gives the lowest rent for each bedroom count, fewest bedrooms first, four at most", () => {
    expect(rentByBeds([plan({ beds: 2, rentMin: 1650 }), plan({ beds: 1, rentMin: 1245 }), plan({ beds: 1, rentMin: 1195 }), plan({ beds: 0, rentMin: 995 }), plan({ beds: 3, rentMin: null })])).toEqual([{ beds: 0, from: 995 }, { beds: 1, from: 1195 }, { beds: 2, from: 1650 }]);
    expect(rentByBeds([0, 1, 2, 3, 4, 5].map((beds) => plan({ beds, rentMin: 900 + beds })))).toHaveLength(4);
    expect(rentByBeds([])).toEqual([]);
  });

  it("says open now, open from a date, how many, none, or that it does not know", () => {
    const today = "2026-12-23";
    expect(planOpening({ availableCount: 0, availableFrom: "2026-12-01" }, today)).toEqual({ kind: "none" });
    expect(planOpening({ availableCount: null, availableFrom: "2026-12-23" }, today)).toEqual({ kind: "now", count: null });
    expect(planOpening({ availableCount: 3, availableFrom: "2026-12-10" }, today)).toEqual({ kind: "now", count: 3 });
    expect(planOpening({ availableCount: 2, availableFrom: "2027-01-15" }, today)).toEqual({ kind: "from", date: "2027-01-15", count: 2 });
    expect(planOpening({ availableCount: 4, availableFrom: null }, today)).toEqual({ kind: "count", count: 4 });
    expect(planOpening({ availableCount: null, availableFrom: null }, today)).toEqual({ kind: "unknown" });
    expect(planOpening({ availableCount: null, availableFrom: "soon" }, today)).toEqual({ kind: "unknown" });
  });

  it("counts the open plans only among plans that say either way", () => {
    const today = "2026-12-23";
    expect(openPlanCount([plan({ availableCount: 2 }), plan({ availableCount: 0 }), plan({}), plan({ availableFrom: "2027-01-05" })], today)).toBe(2);
    expect(openPlanCount([plan({ availableCount: 0 }), plan({ availableCount: 0 })], today)).toBe(0);
    expect(openPlanCount([plan({}), plan({})], today)).toBeNull();
    expect(openPlanCount([], today)).toBeNull();
  });

  it("dates the check by the plans read from the community's site, in Central time, never by hand-entered ones", () => {
    expect(plansCheckedOn([plan({ createdAt: new Date("2026-12-22T15:00:00Z") }), plan({ createdAt: new Date("2026-12-24T03:30:00Z") })])).toBe("2026-12-23");
    expect(plansCheckedOn([plan({ sourceKey: null, createdAt: new Date("2026-12-23T15:00:00Z") })])).toBeNull();
    expect(plansCheckedOn([])).toBeNull();
  });

  it("puts the summary on the list card without sending the plans, and both on the community page", () => {
    const plans = [plan({ beds: 1, rentMin: 1200, availableCount: 2 }), plan({ beds: 2, rentMin: 1650, availableCount: 0 })];
    const card = toPublicApartment(fullRow(), "hidden", { summaryFloorplans: plans });
    expect(card.floorplans).toEqual([]);
    expect(card.rentByBeds).toEqual([{ beds: 1, from: 1200 }, { beds: 2, from: 1650 }]);
    expect(card.openPlans).toBe(1);
    expect(card.plansCheckedOn).toBe("2026-12-23");
    const bare = toPublicApartment(fullRow(), "hidden");
    expect([bare.rentByBeds, bare.openPlans, bare.plansCheckedOn]).toEqual([[], null, null]);
  });

  it("filters to communities with the perk or with a special", () => {
    const base = toPublicApartment(fullRow({ commissionPercent: 100 }), "hidden");
    expect(matchesFilters(base, { perk: true, special: true })).toBe(true);
    expect(matchesFilters(toPublicApartment(fullRow({ commissionPercent: 50 }), "hidden"), { perk: true })).toBe(false);
    expect(matchesFilters(toPublicApartment(fullRow({ specials: null }), "hidden"), { special: true })).toBe(false);
    expect(matchesFilters(toPublicApartment(fullRow({ commissionPercent: 50, specials: null }), "hidden"), {})).toBe(true);
  });
});

describe("the order renters see by default", () => {
  it("leads with the free movers offer, then photos, then a rent, then the name, and never needs pay to do it", async () => {
    const { renterOrder } = await import("../shared/apartments");
    const card = (title: string, moveInPerk: boolean, photos: number, rentMin: number | null) => ({ title, moveInPerk, photos: Array.from({ length: photos }, (_, index) => ({ url: `https://example.com/${index}.jpg` })) as never[], rentMin, rentByBeds: [] as Array<{ beds: number; from: number }> });
    const ordered = renterOrder([card("Zed Plain", false, 0, null), card("Birch Photos", false, 3, 900), card("Oak Offer bare", true, 0, null), card("Elm Offer full", true, 3, 1100), card("Ash Offer photos", true, 2, null), card("Alder Rent", false, 0, 800)]);
    expect(ordered.map((apartment) => apartment.title)).toEqual(["Elm Offer full", "Ash Offer photos", "Oak Offer bare", "Birch Photos", "Alder Rent", "Zed Plain"]);
    expect(Object.keys(ordered[0]).some((key) => /commission|bonus|percent|flat|pay/i.test(key))).toBe(false);
  });
});

/* An outside agent's own apartment search link (Dec 28, 2026; queue item 14). A renter on it gets the renter's view and nothing more. */
describe("what a renter on an outside agent's own search page receives", () => {
  it("no pay field, no pay number, no free movers offer, no complex website or phone, on the card and on the full view", async () => {
    const { forSubscriberClient } = await import("./apartmentsSubscriberOffice");
    const plans = [{ id: 1, communityId: 9173, name: "A1", beds: 1, baths: "1", sqft: 700, rentMin: 1200, rentMax: 1300, availableOn: null, unitsOpen: 2, noneOpen: false, lastSeenAt: new Date("2026-12-28T12:00:00Z"), createdAt: new Date(), updatedAt: new Date() }] as never;
    for (const reveal of ["hidden", "named"] as const) for (const extras of [{ summaryFloorplans: plans }, { floorplans: plans }]) {
      // fullRow pays 137 send, 151 escort and a 263 bonus: enough for the brokerage's own offer to be on.
      const ours = forRenter(toPublicApartment(fullRow(), reveal, extras));
      const theirs = forRenter(forSubscriberClient(toPublicApartment(fullRow(), reveal, extras)));
      expect(ours.moveInPerk).toBe(true);
      expect(theirs.moveInPerk).toBe(false);
      const json = JSON.stringify(theirs);
      for (const secret of ["137", "151", "263", "net_effective", SECRET.commissionNotes, SECRET.commissionSetByName, SECRET.leasingContactName, SECRET.leasingContactEmail, SECRET.leasingContactPhone, SECRET.websiteUrl, SECRET.phone, SECRET.sourceUrl, SECRET.secondChanceNotes]) expect(json, `${reveal}: ${secret}`).not.toContain(secret);
      expect(Object.keys(theirs).filter((key) => /commission|bonus|percent|flat|escort|pay|website|phone/i.test(key))).toEqual([]);
      // Apart from the offer, an agent's renter sees exactly what ours does.
      expect({ ...theirs, moveInPerk: true }).toEqual(ours);
    }
  });
});

/* An outside agent on the subscription (Dec 24, 2026). The pay the team gathered goes only to an outside agent with a verified active license and an open office, and only while the owner's switch is on (on by default since Dec 24). */
describe("what a subscriber receives", () => {
  /** fullRow's pay: 137 send, 151 escort, 263 bonus, paid on net effective, confirmed Dec 21, set by ZZSETTER. */
  const TEAM_PAY = ["137", "151", "263", "net_effective", "2026-12-21", SECRET.commissionNotes, SECRET.commissionSetByName, "4417"];
  const own: OwnPay = { communityId: 9173, commissionPercent: 88, commissionEscortPercent: null, commissionFlat: null, commissionBonus: 75, commissionBasis: "market_rent", commissionNotes: "MYNOTE send the card first", confirmedOn: "2026-12-24", updatedAt: new Date("2026-12-24T20:00:00Z") };

  it("switch off: none of the team's pay, whatever else is on the row", () => {
    const apartment = toSubscriberApartment(fullRow(), {}, { own: null, teamPay: false });
    const json = JSON.stringify(apartment);
    for (const value of TEAM_PAY) expect(json).not.toContain(value);
    expect(apartment.payFrom).toBeNull();
    expect(apartment.commission).toMatchObject({ percent: null, escortPercent: null, flat: null, bonus: null, notes: null, paysLocators: null, confirmedOn: null, setByName: null, confirmed: false, freeMovers: false });
    // The community itself, its details and its leasing contact are theirs to use.
    expect(apartment.named.name).toBe(SECRET.name);
    expect(apartment.specials).toBe("6 weeks free");
    expect(apartment.leasingContact.email).toBe(SECRET.leasingContactEmail);
  });

  it("switch off: their own pay shows, and still nothing of the team's", () => {
    const apartment = toSubscriberApartment(fullRow(), {}, { own, teamPay: false });
    const json = JSON.stringify(apartment);
    for (const value of TEAM_PAY) expect(json).not.toContain(value);
    expect(apartment.payFrom).toBe("mine");
    expect(apartment.commission).toMatchObject({ percent: 88, bonus: 75, basis: "market_rent", notes: "MYNOTE send the card first", confirmedOn: "2026-12-24", setByName: "You" });
  });

  it("switch on: the team's numbers show, never who on the team set them", () => {
    const apartment = toSubscriberApartment(fullRow(), {}, { own: null, teamPay: true });
    expect(apartment.payFrom).toBe("team");
    expect(apartment.commission).toMatchObject({ percent: 137, escortPercent: 151, bonus: 263, basis: "net_effective", paysLocators: "yes", confirmedOn: "2026-12-21", setByName: null });
    expect(JSON.stringify(apartment)).not.toContain(SECRET.commissionSetByName);
    expect(JSON.stringify(apartment)).not.toContain("4417");
  });

  it("switch on: pay they typed in themselves comes first", () => {
    expect(subscriberCommission(fullRow(), own, true)).toMatchObject({ payFrom: "mine", commission: { percent: 88, escortPercent: null, bonus: 75 } });
  });

  it("never carries the brokerage's free movers offer, the source page or a team id, either way", () => {
    for (const teamPay of [false, true]) {
      const apartment = toSubscriberApartment(fullRow(), {}, { own: null, teamPay });
      expect(apartment.moveInPerk).toBe(false);
      expect(apartment.commission.freeMovers).toBe(false);
      expect(apartment.sourceUrl).toBeNull();
      expect(JSON.stringify(apartment)).not.toContain(SECRET.sourceUrl);
      expect(Object.keys(apartment)).not.toContain("commissionSetByTeamId");
    }
  });

  /* Peter, Dec 24 2026: the team's numbers go to our own agents, and to an outside agent with a verified active license whose office is open (the 7-day trial included). Nobody else, ever. */
  it("who gets the team's pay: every subscription status against every license state", () => {
    const soon = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const past = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const longPast = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const offices = [
      { name: "never subscribed", open: false, row: { status: "none" as const, periodEndsAt: null, pastDueSince: null } },
      { name: "in the free trial", open: true, row: { status: "trialing" as const, periodEndsAt: soon, pastDueSince: null } },
      { name: "trial ran out", open: false, row: { status: "trialing" as const, periodEndsAt: past, pastDueSince: null } },
      { name: "paid", open: true, row: { status: "active" as const, periodEndsAt: soon, pastDueSince: null } },
      { name: "payment failed, in the grace days", open: true, row: { status: "past_due" as const, periodEndsAt: past, pastDueSince: past } },
      { name: "payment failed, grace over", open: false, row: { status: "past_due" as const, periodEndsAt: longPast, pastDueSince: longPast } },
      { name: "canceled, still paid through", open: true, row: { status: "canceled" as const, periodEndsAt: soon, pastDueSince: null } },
      { name: "canceled and ended", open: false, row: { status: "canceled" as const, periodEndsAt: past, pastDueSince: null } },
    ];
    const licenses = [["unchecked", false], ["active", true], ["review", false], ["approved", true], ["declined", false], ["inactive", false]] as const;
    let shown = 0;
    for (const office of offices) for (const [licenseState, verified] of licenses) for (const switchOn of [true, false]) {
      const sees = seesTeamPay({ ...office.row, licenseState }, switchOn);
      expect(sees, `${office.name} / license ${licenseState} / switch ${switchOn ? "on" : "off"}`).toBe(office.open && verified && switchOn);
      const apartment = toSubscriberApartment(fullRow(), {}, { own: null, teamPay: sees });
      if (sees) { shown += 1; expect(apartment.payFrom).toBe("team"); }
      else for (const value of TEAM_PAY) expect(JSON.stringify(apartment)).not.toContain(value);
    }
    // 4 open offices x 2 verified license states, switch on. Everything else got nothing.
    expect(shown).toBe(8);
  });

  it("the switch is on unless Peter turned it off, and a missing license state is never a yes", () => {
    expect([teamPayOn(undefined), teamPayOn(null), teamPayOn("on"), teamPayOn("off")]).toEqual([true, true, true, false]);
    const open = { status: "active" as const, periodEndsAt: new Date(Date.now() + 86_400_000), pastDueSince: null };
    expect(seesTeamPay({ ...open, licenseState: undefined as never }, true)).toBe(false);
    expect(seesTeamPay({ ...open, licenseState: null as never }, true)).toBe(false);
  });

  it("a community with no pay of anyone's has none, switch on or off", () => {
    const bare = fullRow({ commissionPercent: null, commissionEscortPercent: null, commissionFlat: null, commissionBonus: null, paysLocators: null, commissionNotes: "ZZPAYNOTE only a note" });
    expect(toSubscriberApartment(bare, {}, { own: null, teamPay: true }).payFrom).toBeNull();
    expect(JSON.stringify(toSubscriberApartment(bare, {}, { own: null, teamPay: true }))).not.toContain("ZZPAYNOTE");
  });
});
