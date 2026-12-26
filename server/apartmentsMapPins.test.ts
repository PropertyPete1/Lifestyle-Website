import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAP_PINS_BATCH_MAX, NO_PIN_STATE, hasPin, pinMessage, pinQuery, pinsDue, readPinAnswer, readPinState, streetNumber, tidyTried, type PinAnswer, type PinRow, type PinState } from "../shared/apartmentsMapPins";
import { placeMapPins, type PinDeps } from "./apartmentsMapPins";

/** Every community and address here is made up. No test calls a map service. */
const row = (id: number, over: Partial<PinRow> = {}): PinRow => ({ id, address: `${100 + id} Made Up Ln`, city: "San Antonio", zip: "78216", lat: null, lng: null, ...over });
const answer = (over: { number?: string; zip?: string; town?: string; kind?: string; lat?: number; lng?: number; status?: string } = {}): PinAnswer => ({
  status: over.status ?? "OK",
  results: [{
    address_components: [
      { long_name: over.number ?? "101", short_name: over.number ?? "101", types: ["street_number"] },
      { long_name: over.town ?? "San Antonio", short_name: "SA", types: ["locality", "political"] },
      { long_name: over.zip ?? "78216", short_name: over.zip ?? "78216", types: ["postal_code"] },
    ],
    geometry: { location: { lat: over.lat ?? 29.5312345678, lng: over.lng ?? -98.4712345678 }, location_type: over.kind ?? "ROOFTOP" },
  }],
});

describe("map pins: what is asked", () => {
  it("asks with the street, the town, TX and the ZIP", () => {
    expect(pinQuery(row(1))).toBe("101 Made Up Ln, San Antonio, TX 78216");
    expect(pinQuery(row(1, { zip: null, city: "Boerne" }))).toBe("101 Made Up Ln, Boerne, TX");
    expect(pinQuery(row(1, { zip: "78216-1234" }))).toBe("101 Made Up Ln, San Antonio, TX 78216");
  });
  it("asks nothing when there is no numbered street or no town", () => {
    expect(pinQuery(row(1, { address: "Made Up Ln" }))).toBeNull();
    expect(pinQuery(row(1, { address: "" }))).toBeNull();
    expect(pinQuery(row(1, { address: null }))).toBeNull();
    expect(pinQuery(row(1, { city: " " }))).toBeNull();
    expect(streetNumber("9120 E FM 1518 N")).toBe("9120");
    expect(streetNumber("3 Shooting Club Road")).toBe("3");
    expect(streetNumber("1800Broadway")).toBeNull();
  });
  it("knows a pin from an empty or zero one", () => {
    expect(hasPin({ lat: "29.5", lng: "-98.4" })).toBe(true);
    expect(hasPin({ lat: null, lng: "-98.4" })).toBe(false);
    expect(hasPin({ lat: "", lng: "" })).toBe(false);
    expect(hasPin({ lat: "0", lng: "0" })).toBe(false);
    expect(hasPin({ lat: "abc", lng: "-98" })).toBe(false);
  });
});

describe("map pins: which answer is kept", () => {
  it("keeps an exact answer with the same house number and ZIP, to six decimals", () => {
    expect(readPinAnswer(answer(), row(1))).toEqual({ ok: true, lat: "29.531235", lng: "-98.471235" });
    expect(readPinAnswer(answer({ kind: "RANGE_INTERPOLATED" }), row(1))).toMatchObject({ ok: true });
  });
  it("leaves off a town centre, a ZIP centre or a street's middle", () => {
    expect(readPinAnswer(answer({ kind: "APPROXIMATE" }), row(1))).toEqual({ ok: false, reason: "not_exact" });
    expect(readPinAnswer(answer({ kind: "GEOMETRIC_CENTER" }), row(1))).toEqual({ ok: false, reason: "not_exact" });
  });
  it("leaves off another house number, another ZIP and, with no ZIP on file, another town", () => {
    expect(readPinAnswer(answer({ number: "110" }), row(1))).toEqual({ ok: false, reason: "other_number" });
    expect(readPinAnswer(answer({ zip: "78232" }), row(1))).toEqual({ ok: false, reason: "other_place" });
    expect(readPinAnswer(answer({ town: "Schertz" }), row(1, { zip: null }))).toEqual({ ok: false, reason: "other_place" });
    expect(readPinAnswer(answer({ town: "san antonio", zip: "99999" }), row(1, { zip: null }))).toMatchObject({ ok: true });
  });
  it("leaves off no answer, a refused answer and a spot outside Texas", () => {
    expect(readPinAnswer({ status: "ZERO_RESULTS", results: [] }, row(1))).toEqual({ ok: false, reason: "no_answer" });
    expect(readPinAnswer(answer({ status: "REQUEST_DENIED" }), row(1))).toEqual({ ok: false, reason: "no_answer" });
    expect(readPinAnswer(null, row(1))).toEqual({ ok: false, reason: "no_answer" });
    expect(readPinAnswer(answer({ lat: 40.7, lng: -74 }), row(1))).toEqual({ ok: false, reason: "outside_texas" });
  });
});

describe("map pins: who is due", () => {
  const state = (tried: Record<string, string>): PinState => ({ ...NO_PIN_STATE, tried });
  it("takes rows with an address and no pin, lowest id first, and waits 30 days on one already tried", () => {
    const rows = [row(3), row(1, { lat: "29.5", lng: "-98.4" }), row(2), row(4, { address: "No Number Rd" }), row(5)];
    expect(pinsDue(rows, state({}), "2026-12-26").map((r) => r.id)).toEqual([2, 3, 5]);
    expect(pinsDue(rows, state({ "2": "2026-12-01", "3": "2026-11-26" }), "2026-12-26").map((r) => r.id)).toEqual([3, 5]);
    expect(pinsDue(rows, state({}), "2026-12-26", 1).map((r) => r.id)).toEqual([2]);
  });
  it("reads a broken setting as nothing tried, and forgets marks that no longer matter", () => {
    expect(readPinState("not json")).toEqual(NO_PIN_STATE);
    expect(readPinState(JSON.stringify({ at: "x", message: "m", tried: { "7": "2026-12-01", bad: "2026-12-01", "8": 5 } }))).toEqual({ at: "x", message: "m", tried: { "7": "2026-12-01" } });
    expect(tidyTried({ "1": "2026-12-20", "2": "2026-11-01", "3": "2026-12-20" }, "2026-12-26", new Set([1, 2]))).toEqual({ "1": "2026-12-20" });
  });
  it("says what happened in counts only", () => {
    expect(pinMessage({ asked: 3, placed: 2, unsure: 1, stopped: false }, 1)).toBe("Looked up 3: 2 put on the map, 1 left off because the answer was not surely that address.");
    expect(pinMessage({ asked: 0, placed: 0, unsure: 0, stopped: true }, 4)).toMatch(/did not answer/);
    expect(pinMessage({ asked: 0, placed: 0, unsure: 0, stopped: false }, 0)).toMatch(/Every paying community/);
  });
});

describe("map pins: one press", () => {
  function world(rows: PinRow[], reply: (query: string) => PinAnswer | Error) {
    let state: PinState = { ...NO_PIN_STATE, tried: {} };
    const asked: string[] = [];
    const deps: PinDeps = {
      list: async () => rows.map((r) => ({ ...r })),
      geocode: async (query) => { asked.push(query); const out = reply(query); if (out instanceof Error) throw out; return out; },
      save: async (id, lat, lng) => { const found = rows.find((r) => r.id === id)!; if (!hasPin(found)) { found.lat = lat; found.lng = lng; } },
      loadState: async () => state,
      saveState: async (next) => { state = next; },
      now: () => new Date("2026-12-26T18:00:00Z"),
    };
    return { deps, asked, state: () => state, rows };
  }
  const numberIn = (query: string) => query.match(/^\d+/)![0];

  it("places the sure ones, marks the unsure ones as tried, and never asks about a community that has a pin", async () => {
    const rows = [row(1), row(2), row(3, { lat: "29.6", lng: "-98.5" }), row(4, { address: "No Number Rd" })];
    const w = world(rows, (query) => (numberIn(query) === "101" ? answer() : answer({ number: "102", kind: "APPROXIMATE" })));
    const round = await placeMapPins(w.deps);
    expect(round).toMatchObject({ asked: 2, placed: 1, unsure: 1, stopped: false, paying: 4, withPin: 2, without: 2 });
    expect(w.asked).toEqual(["101 Made Up Ln, San Antonio, TX 78216", "102 Made Up Ln, San Antonio, TX 78216"]);
    expect(rows[0]).toMatchObject({ lat: "29.531235", lng: "-98.471235" });
    expect(rows[1]).toMatchObject({ lat: null, lng: null });
    expect(rows[2]).toMatchObject({ lat: "29.6", lng: "-98.5" });
    expect(w.state().tried).toEqual({ "2": "2026-12-26" });
    // A second press the same day asks nothing more.
    const again = await placeMapPins(w.deps);
    expect(again).toMatchObject({ asked: 0, placed: 0 });
    expect(w.asked).toHaveLength(2);
  });
  it("stops when the service does not answer and does not mark that address as tried", async () => {
    const rows = [row(1), row(2), row(3)];
    const w = world(rows, (query) => (numberIn(query) === "101" ? answer() : new Error("down")));
    expect(await placeMapPins(w.deps)).toMatchObject({ asked: 1, placed: 1, stopped: true });
    expect(w.asked).toHaveLength(2);
    expect(w.state().tried).toEqual({});
  });
  it("stops on a refused or over-limit answer rather than marking every address unsure", async () => {
    const w = world([row(1), row(2)], () => ({ status: "OVER_QUERY_LIMIT", results: [] }));
    expect(await placeMapPins(w.deps)).toMatchObject({ asked: 0, stopped: true });
    expect(w.asked).toHaveLength(1);
    expect(w.state().tried).toEqual({});
  });
  it("asks about 25 at most in one press", async () => {
    const rows = Array.from({ length: 40 }, (_, i) => row(i + 1));
    const w = world(rows, (query) => answer({ number: numberIn(query) }));
    expect(await placeMapPins(w.deps, 500)).toMatchObject({ asked: MAP_PINS_BATCH_MAX, placed: MAP_PINS_BATCH_MAX, without: 40 - MAP_PINS_BATCH_MAX });
  });
});

describe("map pins: where it may run", () => {
  it("is not on the scheduler, is for admins only, and the rules file calls nothing", () => {
    expect(readFileSync("server/scheduledDealsHandler.ts", "utf8")).not.toMatch(/apartmentsMapPins/);
    const router = readFileSync("server/apartmentsRouter.ts", "utf8");
    expect(router).toMatch(/mapPins: adminProcedure\.query/);
    expect(router).toMatch(/placeMapPins: adminProcedure\.mutation/);
    expect(readFileSync("shared/apartmentsMapPins.ts", "utf8")).not.toMatch(/\bfetch\(|makeRequest|import /);
  });
});
