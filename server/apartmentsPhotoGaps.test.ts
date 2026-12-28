import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { notePhotoRead, photoGaps, readPhotoReads, type PhotoReads } from "@shared/apartmentsPhotoGaps";

// Made-up communities. Queue item 12 (Dec 28 2026): which paying communities have no photo, and why.
const DAY = "2026-12-28";

describe("noting why a community has no photo", () => {
  it("notes the reason when a read ends with no photo, and clears it once there is one", () => {
    let reads: PhotoReads = {};
    reads = notePhotoRead(reads, 7, { ok: false, reason: "bot_check" }, DAY);
    reads = notePhotoRead(reads, 8, { ok: true, found: 0, total: 0 }, DAY);
    reads = notePhotoRead(reads, 9, { ok: true, found: 12, total: 0 }, DAY);
    reads = notePhotoRead(reads, 10, { ok: true, found: 12, total: 9 }, DAY);
    expect(reads).toEqual({ "7": { why: "bot_check", day: DAY }, "8": { why: "none_found", day: DAY }, "9": { why: "none_usable", day: DAY } });
    reads = notePhotoRead(reads, 9, { ok: true, found: 12, total: 5 }, "2026-12-29");
    expect(reads["9"]).toBeUndefined();
    // The newest reason wins.
    expect(notePhotoRead(reads, 7, { ok: false, reason: "unavailable" }, "2026-12-29")["7"]).toEqual({ why: "unavailable", day: "2026-12-29" });
  });

  it("says nothing about a site when the read was only skipped", () => {
    const reads: PhotoReads = { "7": { why: "bot_check", day: DAY } };
    for (const reason of ["too_soon", "no_website", "not_found", "something new"]) expect(notePhotoRead(reads, 7, { ok: false, reason }, "2026-12-29")).toEqual(reads);
    expect(notePhotoRead({}, 3, { ok: false, reason: "too_soon" }, DAY)).toEqual({});
  });

  it("does not change the notes it was handed", () => {
    const reads: PhotoReads = { "7": { why: "bot_check", day: DAY } };
    notePhotoRead(reads, 7, { ok: true, found: 3, total: 3 }, DAY);
    expect(reads).toEqual({ "7": { why: "bot_check", day: DAY } });
  });

  it("reads saved notes forgivingly", () => {
    expect(readPhotoReads(null)).toEqual({});
    expect(readPhotoReads("not json")).toEqual({});
    expect(readPhotoReads("[1,2]")).toEqual({});
    expect(readPhotoReads(JSON.stringify({ "7": { why: "bot_check", day: DAY }, "8": { why: "made up", day: DAY }, "9": { why: "none_found", day: "yesterday" }, x: { why: "none_found", day: DAY }, "10": null }))).toEqual({ "7": { why: "bot_check", day: DAY } });
  });
});

describe("the owner's list of paying communities with no photo", () => {
  const rows = [
    { id: 1, name: "Zinnia Court", websiteUrl: "https://www.zinnia-sample.com/", photos: 9 },
    { id: 2, name: "Maple Bend", websiteUrl: "https://www.maple-sample.com/", photos: 0 },
    { id: 3, name: "Aster Flats", websiteUrl: "https://www.aster-sample.com/", photos: 0 },
    { id: 4, name: "Birch Hollow", websiteUrl: null, photos: 0 },
    { id: 5, name: "Cedar Park Lofts", websiteUrl: "  ", photos: 0 },
    { id: 6, name: "Dogwood Row", websiteUrl: "https://www.dogwood-sample.com/", photos: 0 },
    { id: 7, name: "Elm Row", websiteUrl: "https://www.elmrow-sample.com/", photos: 0 },
    { id: 8, name: "Fir Landing", websiteUrl: "https://www.fir-sample.com/", photos: 0 },
    { id: 9, name: "Ginkgo Square", websiteUrl: "https://www.ginkgo-sample.com/", photos: 0 },
    { id: 10, name: "Holly Ridge", websiteUrl: "https://www.holly-sample.com/", photos: 0 },
  ];
  const reads: PhotoReads = {
    "1": { why: "bot_check", day: DAY }, // has photos now: an old note never lists it
    "2": { why: "bot_check", day: DAY },
    "3": { why: "bot_check", day: DAY },
    "4": { why: "none_found", day: DAY }, // no page on file wins over an old note
    "6": { why: "blocked_by_robots", day: DAY },
    "7": { why: "unavailable", day: DAY },
    "8": { why: "none_found", day: DAY },
    "9": { why: "left_the_site", day: DAY },
  };

  it("sorts each one into the reason it has none, names in order, and counts what needs a person", () => {
    const gaps = photoGaps(rows, reads);
    expect({ paying: gaps.paying, withPhotos: gaps.withPhotos, without: gaps.without, byHand: gaps.byHand }).toEqual({ paying: 10, withPhotos: 1, without: 9, byHand: 7 });
    expect(gaps.groups.map((group) => [group.key, group.names])).toEqual([
      ["bot_check", ["Aster Flats", "Maple Bend"]],
      ["asked_not_to", ["Dogwood Row"]],
      ["no_website", ["Birch Hollow", "Cedar Park Lofts"]],
      ["wrong_address", ["Ginkgo Square"]],
      ["none_found", ["Fir Landing"]],
      ["no_answer", ["Elm Row"]],
      ["not_read_yet", ["Holly Ridge"]],
    ]);
    expect(gaps.groups.reduce((sum, group) => sum + group.names.length, 0)).toBe(gaps.without);
  });

  it("is empty when every paying community has a photo, and when there are none at all", () => {
    expect(photoGaps([rows[0]], reads)).toEqual({ paying: 1, withPhotos: 1, without: 0, byHand: 0, groups: [] });
    expect(photoGaps([], {})).toEqual({ paying: 0, withPhotos: 0, without: 0, byHand: 0, groups: [] });
  });

  it("never promises to get around a check, and carries names only", () => {
    const gaps = photoGaps(rows, reads);
    const check = gaps.groups.find((group) => group.key === "bot_check");
    expect(check?.help).toMatch(/never gets around/);
    expect(JSON.stringify(gaps)).not.toMatch(/commission|bonus|escort|percent|https?:/i);
  });

  it("is for the owner only, and the rules file reads no website", () => {
    const router = readFileSync("server/apartmentsRouter.ts", "utf8");
    expect(router).toMatch(/photoGaps: adminProcedure\.query/);
    expect(readFileSync("shared/apartmentsPhotoGaps.ts", "utf8")).not.toMatch(/fetch\(|import .* from ["'](?:http|https|net|dns)/);
  });
});
