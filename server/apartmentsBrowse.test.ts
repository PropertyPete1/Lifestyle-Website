import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cardRef, mapIsUseful, showsMap, sortMatches, sortRent } from "../shared/apartmentsBrowse";
import { refCode, sideOfTown } from "../shared/apartmentsRef";

/** Queue item 27: the renter's page is easier to read (map only when it is honest, a reference on each card, a sort). */

describe("a map is shown only when it tells the truth", () => {
  it("is hidden for a market with a handful of spots, and kept where enough communities are placed", () => {
    expect(mapIsUseful(5, 904)).toBe(false); // Austin on Dec 30
    expect(mapIsUseful(0, 700)).toBe(false); // Houston and Dallas
    expect(mapIsUseful(531, 3670)).toBe(true); // every market together
    expect(mapIsUseful(531, 700)).toBe(true); // San Antonio
    expect(mapIsUseful(9, 100)).toBe(false); // under ten placed
    expect(mapIsUseful(12, 400)).toBe(false); // ten placed, but under 1 in 20
    expect(mapIsUseful(20, 400)).toBe(true);
    // A small set: any placed community is worth a map.
    expect(mapIsUseful(1, 6)).toBe(true);
    expect(mapIsUseful(0, 6)).toBe(false);
    expect(mapIsUseful(0, 0)).toBe(false);
  });

  it("the market picked decides, not what is left after the other filters", () => {
    const spot = (market: string, placed: boolean) => ({ market, lat: placed ? 30 : null, lng: placed ? -97 : null });
    const all = [...Array.from({ length: 5 }, () => spot("austin", true)), ...Array.from({ length: 300 }, () => spot("austin", false)), ...Array.from({ length: 200 }, () => spot("san-antonio", true)), ...Array.from({ length: 100 }, () => spot("san-antonio", false))];
    expect(showsMap(all, "austin", 5)).toBe(false);
    // Narrowed to a few results in Austin: still no map, or it would come and go as boxes are ticked.
    expect(showsMap(all, "austin", 3)).toBe(false);
    expect(showsMap(all, "san-antonio", 40)).toBe(true);
    expect(showsMap(all, null, 205)).toBe(true);
    // Nothing in the results is on it: no map, whatever the market has.
    expect(showsMap(all, "san-antonio", 0)).toBe(false);
  });
});

describe("the reference on a renter's card", () => {
  it("is a letter and four digits from the handle alone, always the same", () => {
    const handle = "9f2c4a7b1d3e5f60";
    expect(refCode(handle)).toMatch(/^#[A-HJ-NP-Z]\d{4}$/);
    expect(refCode(handle)).toBe(refCode(handle));
    expect(refCode("9f2c4a7b1d3e5f61")).not.toBe(refCode(handle));
    // Never an I or an O, which read as 1 and 0.
    for (let index = 0; index < 3000; index += 1) expect(refCode(`handle-${index}`)).toMatch(/^#[A-HJ-NP-Z]\d{4}$/);
  });

  it("tells apart cards that share a title: thousands of handles give almost as many references", () => {
    const codes = new Set(Array.from({ length: 4000 }, (_, index) => refCode((index * 2654435761 >>> 0).toString(16).padStart(16, "0"))));
    expect(codes.size).toBeGreaterThan(3900);
    // Nine "Apartments in Addison" in a row: nine different references.
    expect(new Set(Array.from({ length: 9 }, (_, index) => refCode(`addison-${index}`))).size).toBe(9);
  });

  it("is built only from the handle: the reference rule has no name, address or id to read", () => {
    const rule = readFileSync(new URL("../shared/apartmentsRef.ts", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(rule).not.toMatch(/\bname\b|address|sourceKey|sourceUrl|\bzip\b|\.id\b|import /);
    const shared = readFileSync(new URL("../shared/apartments.ts", import.meta.url), "utf8");
    expect(shared).toContain("ref: refCode(row.handle),");
  });

  it("names the side of town in one word, and nothing when there is no position", () => {
    expect(sideOfTown("san-antonio", 29.61, -98.49)).toBe("North");
    expect(sideOfTown("san-antonio", 29.33, -98.5)).toBe("South");
    expect(sideOfTown("san-antonio", 29.43, -98.7)).toBe("West");
    expect(sideOfTown("san-antonio", 29.55, -98.66)).toBe("Northwest");
    expect(sideOfTown("san-antonio", 29.43, -98.49)).toBe("Central");
    // Addison is north of Dallas; a place west of Fort Worth is measured from Fort Worth.
    expect(sideOfTown("dfw", 32.96, -96.83)).toBe("North");
    expect(sideOfTown("dfw", 32.75, -97.5)).toBe("West");
    expect(sideOfTown("san-antonio", null, null)).toBeNull();
    expect(sideOfTown("el-paso", 31.76, -106.48)).toBeNull();
  });

  it("reads \"Addison · North · #A1274\", and leaves out what is not known", () => {
    expect(cardRef({ areaLabel: "Addison", city: "Dallas", side: "North", ref: "#A1274" })).toBe("Addison · North · #A1274");
    expect(cardRef({ areaLabel: null, city: "Houston", side: null, ref: "#K0042" })).toBe("Houston · #K0042");
  });
});

describe("the sort on a wide screen", () => {
  const place = (id: string, over: { rentMin?: number | null; rentByBeds?: Array<{ beds: number; from: number }>; yearBuilt?: number | null; confirmed?: boolean }) => ({ id, confirmed: over.confirmed ?? true, apartment: { rentMin: over.rentMin ?? null, rentByBeds: over.rentByBeds ?? [], yearBuilt: over.yearBuilt ?? null } });
  const rows = [
    place("a", { rentMin: 1500, yearBuilt: 2010 }), place("b", { rentMin: 900, yearBuilt: 2022 }), place("c", {}), place("d", { rentByBeds: [{ beds: 1, from: 800 }, { beds: 3, from: 2100 }], yearBuilt: 1998 }),
    place("e", { rentMin: 700, confirmed: false }), place("f", { confirmed: false, yearBuilt: 2024 }),
  ];
  const ids = (list: Array<{ id: string }>) => list.map((row) => row.id).join("");

  it("best match changes nothing but keeps confirmed matches ahead", () => {
    expect(ids(sortMatches(rows, "best", null))).toBe("abcdef");
    expect(ids(sortMatches([rows[4], ...rows.slice(0, 4), rows[5]], "best", null))).toBe("abcdef");
  });

  it("orders by rent or by year inside each group, with nothing on file last", () => {
    expect(ids(sortMatches(rows, "rentLow", null))).toBe("dbacef");
    expect(ids(sortMatches(rows, "rentHigh", null))).toBe("abdcef");
    expect(ids(sortMatches(rows, "newest", null))).toBe("badcfe");
  });

  it("with a home size picked it sorts by the rent for that size, not the cheapest home of any size", () => {
    expect(sortRent(rows[3].apartment, 3)).toBe(2100);
    expect(sortRent(rows[3].apartment, null)).toBe(800);
    expect(sortRent(rows[0].apartment, 3)).toBeNull();
    const sized = [place("x", { rentByBeds: [{ beds: 1, from: 800 }, { beds: 3, from: 2100 }] }), place("y", { rentByBeds: [{ beds: 3, from: 1700 }] }), place("z", { rentMin: 600 })];
    expect(ids(sortMatches(sized, "rentLow", 3))).toBe("yxz");
  });

  it("the renter's page uses these rules for its map, its cards and its sort", () => {
    const page = readFileSync(new URL("../client/src/pages/Apartments.tsx", import.meta.url), "utf8");
    expect(page).toContain("const hasMap = showsMap(all, matchFilters.market, onMap);");
    expect(page).toContain("data-apartment-ref={apartment.ref}");
    expect(page).toContain("sortMatches(");
    expect(page).toContain('data-apartments-sort="true"');
  });
});
