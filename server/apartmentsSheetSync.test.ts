import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { ApartmentCommunity } from "../drizzle/schema";
import {
  COMMISSION_SHEET_GID, COMMISSION_SHEET_ID, NEVER_LOOKED, SHEET_EXPORT_URL, SHEET_MAX_BYTES,
  checkSheetHeader, isSheetOwner, loadedMessage, readSheetSyncState, sheetBrake, sheetHostAllowed, sheetOwnerNotice, sheetPayDecision, sheetPayMark, sheetSeenAfter, sheetSyncDue, sheetSyncOn,
  type SheetCounts, type SheetSyncState,
} from "../shared/apartmentsSheetSync";
import { appSetLastIds, buildBulkWrites, type BulkCommitResult } from "./apartmentsBulk";
import { parseBulkCommissions } from "./apartmentsService";
import { fetchSheetCsv, lookAtSheet, runDueSheetSync, type SheetFetch, type SheetSyncDeps } from "./apartmentsSheetSync";

/** The Commissions tab's own first row, as read from Peter's sheet on Dec 25, 2026. Every complex below is made up. */
const HEADER = "Metro,Complex,Pays locators?,Commission %,Escort %,Flat fee $,Bonus / special,Contact name,Contact phone / email,Date confirmed,Confirmed by,Notes,Broken lease OK?,Past eviction OK?,Low credit OK?,Income-restricted?,Felony OK?,Misdemeanor OK?,Foreclosure OK?,Bankruptcy OK?,Address,City,ZIP,Office phone,Website,Map,Complex ID,Lat,Lng";
type Line = { name: string; pays?: string; percent?: string; escort?: string; flat?: string; bonus?: string; confirmed?: string; notes?: string; address?: string; city?: string; id?: string };
const cell = (text: string) => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
const line = (row: Line) => ["San Antonio / New Braunfels", row.name, row.pays ?? "", row.percent ?? "", row.escort ?? "", row.flat ?? "", row.bonus ?? "", "", "", row.confirmed ?? "", "", row.notes ?? "", "", "", "", "", "", "", "", "", row.address ?? "", row.city ?? "San Antonio", "", "", "", "Open map", row.id ?? "", "", ""].map(cell).join(",");
const sheet = (...rows: Line[]) => [HEADER, ...rows.map(line)].join("\n");

let nextId = 1;
function community(overrides: Partial<ApartmentCommunity>): ApartmentCommunity {
  const id = nextId++;
  return {
    id, handle: `h${id}`, name: `Made Up ${id}`, address: "1 Test St", city: "San Antonio", zip: null, market: "san-antonio", status: "live", source: "bulk", sourceKey: null, sheetPaySeen: null,
    commissionPercent: null, commissionEscortPercent: null, commissionFlat: null, commissionBonus: null, commissionBasis: "unknown", commissionNotes: null, commissionConfirmed: false, commissionConfirmedOn: null, paysLocators: null,
    leasingContactName: null, leasingContactEmail: null, leasingContactPhone: null, websiteUrl: null, phone: null, managementCompany: null, lat: null, lng: null,
    acceptsBrokenLease: null, acceptsEviction: null, acceptsLowCredit: null, incomeRestricted: null, acceptsFelony: null, acceptsMisdemeanor: null, acceptsForeclosure: null, acceptsBankruptcy: null,
    ...overrides,
  } as ApartmentCommunity;
}
const NOW = new Date("2026-12-25T12:00:00Z");
const daily = { confirmed: false, makeLive: true, setBy: { teamId: null, name: "Commission sheet" }, via: "sheet" as const, keepAppPay: true };
const plan = (csv: string, existing: ApartmentCommunity[], appSetLast: number[] = [], input: Parameters<typeof buildBulkWrites>[2] = daily) => buildBulkWrites(parseBulkCommissions(csv), existing, input, NOW, new Set(appSetLast));

describe("the commission sheet: which download is accepted", () => {
  it("takes the Commissions tab's own first row", () => {
    expect(checkSheetHeader(sheet({ name: "Made Up Flats", pays: "Yes", percent: "100%" }))).toEqual({ ok: true });
    expect(checkSheetHeader(`\uFEFF${HEADER}\r\n`)).toEqual({ ok: true });
  });
  it("refuses a sign-in page, an empty answer and any other tab, before a row is read", () => {
    expect(checkSheetHeader("")).toMatchObject({ ok: false });
    expect(checkSheetHeader("<!DOCTYPE html><html><body>Sign in</body></html>")).toMatchObject({ ok: false, reason: expect.stringContaining("Anyone with the link") });
    // A tab whose first line names another company's data is never read, whatever else it holds.
    expect(checkSheetHeader(`Source: Smart Apartment Data screenshots,,,\n${HEADER}`)).toMatchObject({ ok: false, reason: expect.stringContaining("not the Commissions tab") });
    expect(checkSheetHeader(`${HEADER},Source: smart apartment data\n`)).toMatchObject({ ok: false });
    expect(checkSheetHeader("Rank,Complex,Commission %,City\n1,Made Up Flats,100%,San Antonio")).toMatchObject({ ok: false, reason: expect.stringContaining("metro") });
    expect(checkSheetHeader(HEADER.replace("Complex ID", "Something"))).toMatchObject({ ok: false, reason: expect.stringContaining("complex id") });
  });
  it("downloads one tab of one sheet, by the tab's own number", () => {
    expect(SHEET_EXPORT_URL).toBe(`https://docs.google.com/spreadsheets/d/${COMMISSION_SHEET_ID}/export?format=csv&gid=${COMMISSION_SHEET_GID}`);
    expect(COMMISSION_SHEET_ID).toBe("1RkNbuU_7Hp6kLsnTouQGS-u-8UvsR8dBOqyMbhDoIkk");
  });
  it("talks only to Google's sheet hosts, over https", () => {
    expect(sheetHostAllowed(SHEET_EXPORT_URL)).toBe(true);
    expect(sheetHostAllowed("https://doc-0c-9o-sheets.googleusercontent.com/export/abc")).toBe(true);
    for (const bad of ["http://docs.google.com/x", "https://docs.google.com.evil.example/x", "https://evilgoogleusercontent.com/x", "https://user:pw@docs.google.com/x", "https://docs.google.com:8443/x", "https://accounts.google.com/signin", "https://127.0.0.1/x", "file:///etc/passwd", "not an address"]) expect(sheetHostAllowed(bad), bad).toBe(false);
  });
});

describe("the commission sheet: the newest word wins", () => {
  it("writes a row's pay as one short line, and nothing for a row that says nothing", () => {
    const blank = { paysLocators: null, percent: null, escortPercent: null, flat: null, bonus: null, confirmedOn: null, payUnreadable: false };
    expect(sheetPayMark(blank)).toBe("");
    expect(sheetPayMark({ ...blank, paysLocators: "yes", percent: 100, escortPercent: 125 })).toBe("yes|100|125||||");
    expect(sheetPayMark({ ...blank, paysLocators: "call_back", percent: 100, escortPercent: 125, flat: 50000, bonus: 50000, confirmedOn: "2026-12-25", payUnreadable: true }).length).toBeLessThanOrEqual(64);
    expect(sheetPayMark({ ...blank, percent: 100 })).not.toBe(sheetPayMark({ ...blank, percent: 100, confirmedOn: "2027-01-05" }));
  });
  it("applies a changed row, leaves an unchanged row alone, and keeps an agent's entry on the first look", () => {
    expect(sheetPayDecision({ seen: null, mark: "yes|100|||||", appSetLast: false })).toBe("apply");
    expect(sheetPayDecision({ seen: null, mark: "yes|100|||||", appSetLast: true })).toBe("keep_app");
    expect(sheetPayDecision({ seen: "yes|100|||||", mark: "yes|100|||||", appSetLast: true })).toBe("same");
    expect(sheetPayDecision({ seen: "yes|100|||||", mark: "yes|110|||||", appSetLast: true })).toBe("apply");
    expect(sheetPayDecision({ seen: "yes|100|||||", mark: "", appSetLast: false })).toBe("apply");
    expect(sheetSeenAfter(null, "")).toBeUndefined();
    expect(sheetSeenAfter(null, "yes|100|||||")).toBe("yes|100|||||");
    expect(sheetSeenAfter("yes|100|||||", "yes|100|||||")).toBeUndefined();
    expect(sheetSeenAfter("yes|100|||||", "")).toBe("");
  });
  it("knows whose word was last from the pay history", () => {
    expect(Array.from(appSetLastIds([{ communityId: 1, via: "bulk" }, { communityId: 1, via: "report" }, { communityId: 2, via: "edit" }, { communityId: 2, via: "sheet" }, { communityId: 3, via: "edit" }]))).toEqual([1, 3]);
  });

  it("first look: loads a row the sheet changed and remembers what the sheet said", () => {
    const flats = community({ name: "Made Up Flats", commissionPercent: 100, paysLocators: "yes" });
    const writes = plan(sheet({ name: "Made Up Flats", pays: "Yes", percent: "110%", escort: "125%" }), [flats]);
    expect(writes.result).toMatchObject({ rows: 1, updated: 1, payChanged: 1, payReplaced: 1, payCleared: 0, keptAppPay: 0, onFileWithPay: 1 });
    expect(writes.updates).toEqual([{ id: flats.id, set: expect.objectContaining({ commissionPercent: 110, commissionEscortPercent: 125, sheetPaySeen: "yes|110|125||||", commissionSetByName: "Commission sheet" }) }]);
    expect(writes.history).toEqual([expect.objectContaining({ communityId: flats.id, commissionPercent: 110, via: "sheet" })]);
  });
  it("first look: pay an agent reported in the app stays, with its day, and the sheet's row is only noted", () => {
    const flats = community({ name: "Made Up Flats", commissionPercent: 120, paysLocators: "yes", commissionConfirmedOn: "2026-12-24", commissionConfirmed: true });
    const writes = plan(sheet({ name: "Made Up Flats", pays: "Yes", percent: "100%" }), [flats], [flats.id]);
    expect(writes.result).toMatchObject({ payChanged: 0, payCleared: 0, keptAppPay: 1 });
    expect(writes.updates).toEqual([{ id: flats.id, set: { sheetPaySeen: "yes|100|||||" } }]);
    expect(writes.history).toEqual([]);
  });
  it("later looks: a sheet row that has not changed never undoes what an agent entered since", () => {
    const flats = community({ name: "Made Up Flats", commissionPercent: 120, paysLocators: "yes", commissionConfirmedOn: "2026-12-24", sheetPaySeen: "yes|100|||||" });
    const writes = plan(sheet({ name: "Made Up Flats", pays: "Yes", percent: "100%" }), [flats]);
    expect(writes.result).toMatchObject({ unchanged: 1, updated: 0, payChanged: 0, keptAppPay: 1 });
    expect(writes.updates).toEqual([]);
    // Even "the complex stopped paying", reported by an agent, is not undone by an old row.
    const stopped = community({ name: "Made Up Lofts", paysLocators: "no", commissionConfirmedOn: "2026-12-24", sheetPaySeen: "yes|100|||||" });
    const again = plan(sheet({ name: "Made Up Lofts", pays: "Yes", percent: "100%" }), [stopped]);
    expect(again.updates).toEqual([]);
    expect(again.result.keptAppPay).toBe(1);
  });
  it("later looks: once Peter changes the row in the sheet, the sheet is the newest word", () => {
    const flats = community({ name: "Made Up Flats", commissionPercent: 120, paysLocators: "yes", commissionConfirmedOn: "2026-12-24", sheetPaySeen: "yes|100|||||" });
    const writes = plan(sheet({ name: "Made Up Flats", pays: "Yes", percent: "90%", confirmed: "1/5/2027" }), [flats]);
    expect(writes.updates).toEqual([{ id: flats.id, set: expect.objectContaining({ commissionPercent: 90, commissionConfirmedOn: "2027-01-05", commissionConfirmed: true, sheetPaySeen: "yes|90||||2027-01-05|" }) }]);
    expect(writes.result).toMatchObject({ payChanged: 1, payReplaced: 1, keptAppPay: 0 });
  });
  it("a row emptied in the sheet takes the pay off; \"Pays locators? No\" does too", () => {
    const flats = community({ name: "Made Up Flats", commissionPercent: 100, paysLocators: "yes", sheetPaySeen: "yes|100|||||" });
    const lofts = community({ name: "Made Up Lofts", commissionPercent: 100, commissionBonus: 200 });
    const writes = plan(sheet({ name: "Made Up Flats" }, { name: "Made Up Lofts", pays: "No", percent: "100%" }), [flats, lofts]);
    expect(writes.result).toMatchObject({ payCleared: 2, payChanged: 0 });
    expect(writes.updates[0].set).toMatchObject({ commissionPercent: null, sheetPaySeen: "", paysLocators: null });
    expect(writes.updates[1].set).toMatchObject({ commissionPercent: null, commissionBonus: null, paysLocators: "no" });
  });
  it("thousands of rows nobody has filled in cost no write at all", () => {
    const existing = Array.from({ length: 40 }, (_, i) => community({ name: `Unchecked Place ${i}`, sourceKey: `osm-${i}` }));
    const writes = plan(sheet(...existing.map((row) => ({ name: row.name, id: row.sourceKey! }))), existing);
    expect(writes.updates).toEqual([]);
    expect(writes.result).toMatchObject({ rows: 40, unchanged: 40, updated: 0 });
  });
  it("a new complex with an address comes in live with its pay; a quoted note with line breaks stays one row", () => {
    const writes = plan(sheet({ name: "Made Up Heights", pays: "Yes", percent: "160%", escort: "160%", address: "10 Sample Hwy", bonus: "2 months free on a 12-month lease. $500 gift card", notes: "Our own note • 12-month pay\nFar West • 1–3 BR\nBuilt 2025" }, { name: "Made Up Draft", pays: "Yes", percent: "50%" }), []);
    expect(writes.result).toMatchObject({ rows: 2, created: 2, payChanged: 2, payReplaced: 0 });
    expect(writes.creates[0].values).toMatchObject({ name: "Made Up Heights", status: "live", commissionPercent: 160, commissionEscortPercent: 160, commissionBonus: null, paysLocators: "yes", sheetPaySeen: "yes|160|160||||" });
    expect(writes.creates[0].history).toMatchObject({ commissionPercent: 160, via: "sheet" });
    expect(writes.creates[1].values).toMatchObject({ status: "draft" });
  });
  it("the paste box is unchanged: it loads what is pasted and keeps no sheet memory", () => {
    const flats = community({ name: "Made Up Flats", commissionPercent: 120, sheetPaySeen: "yes|100|||||" });
    const writes = plan(sheet({ name: "Made Up Flats", pays: "Yes", percent: "100%" }), [flats], [flats.id], { confirmed: true, makeLive: false, setBy: { teamId: 7, name: "Trey" }, via: "bulk" });
    expect(writes.updates).toEqual([{ id: flats.id, set: expect.objectContaining({ commissionPercent: 100, commissionSetByName: "Trey" }) }]);
    expect(writes.updates[0].set).not.toHaveProperty("sheetPaySeen");
    expect(writes.updates[0].set).not.toHaveProperty("paysLocators");
  });
});

const counts = (over: Partial<SheetCounts> = {}): SheetCounts => ({ rows: 5000, created: 0, updated: 3, unchanged: 4997, payChanged: 3, payReplaced: 3, payCleared: 0, keptAppPay: 0, skipped: 0, unreadable: 0, onFileWithPay: 150, ...over });

describe("the commission sheet: the brake", () => {
  it("lets an ordinary day through", () => {
    expect(sheetBrake(counts(), 5000)).toEqual([]);
    expect(sheetBrake(counts({ payCleared: 15, payReplaced: 75 }), 5000)).toEqual([]);
    expect(sheetBrake(counts({ payChanged: 400, created: 400 }), null)).toEqual([]);
    // A small list: a handful of changes is never held.
    expect(sheetBrake(counts({ onFileWithPay: 6, payCleared: 5, payReplaced: 6, rows: 12 }), 12)).toEqual([]);
  });
  it("holds a read that would wipe or rewrite the pay, or that lost its rows", () => {
    expect(sheetBrake(counts({ payCleared: 16 }), 5000)).toEqual(["It would take the pay off 16 of 150 paying complexes."]);
    expect(sheetBrake(counts({ payReplaced: 76 }), 5000)).toEqual(["It would change the pay at 76 of 150 paying complexes at once."]);
    expect(sheetBrake(counts({ rows: 2400 }), 5000)).toEqual(["The sheet has 2400 rows. Last time it had 5000."]);
    expect(sheetBrake(counts({ rows: 0 }), null)).toContain("The sheet had no rows.");
    expect(sheetBrake(counts({ unreadable: 2600 }), 5000)).toEqual(["2600 of 5000 rows could not be read."]);
  });
  it("says what a load did in one plain sentence, with no pay figure", () => {
    expect(loadedMessage(counts({ payChanged: 0, payReplaced: 0 }))).toBe("Read 5000 rows: nothing had changed.");
    expect(loadedMessage(counts({ payChanged: 3, payCleared: 1, created: 2, keptAppPay: 4 }))).toBe("Read 5000 rows: pay set or changed at 3, pay taken off 1, 2 new, 4 kept as an agent entered them.");
  });
});

const state = (over: Partial<SheetSyncState> = {}): SheetSyncState => ({ ...NEVER_LOOKED, ...over });
/** Central time is six hours behind UTC in December. */
const central = (day: string, time: string) => new Date(`${day}T${time}:00-06:00`);

describe("the commission sheet: when a look is due", () => {
  it("is off until the owner turns it on", () => {
    expect(sheetSyncOn(undefined)).toBe(false);
    expect(sheetSyncOn("off")).toBe(false);
    expect(sheetSyncOn("yes")).toBe(false);
    expect(sheetSyncOn("on")).toBe(true);
    expect(sheetSyncDue({ on: false, state: state(), now: central("2026-12-26", "09:00") })).toBe(false);
  });
  it("looks once a day, from 5:30 AM Central", () => {
    expect(sheetSyncDue({ on: true, state: state(), now: central("2026-12-26", "05:29") })).toBe(false);
    expect(sheetSyncDue({ on: true, state: state(), now: central("2026-12-26", "05:30") })).toBe(true);
    expect(sheetSyncDue({ on: true, state: state({ day: "2026-12-25", status: "loaded" }), now: central("2026-12-26", "05:35") })).toBe(true);
    expect(sheetSyncDue({ on: true, state: state({ day: "2026-12-26", status: "loaded", at: central("2026-12-26", "05:35").toISOString() }), now: central("2026-12-26", "15:00") })).toBe(false);
    // Late in the evening in Texas is already tomorrow in UTC: the day is Central.
    expect(sheetSyncDue({ on: true, state: state({ day: "2026-12-26", status: "loaded" }), now: central("2026-12-26", "20:30") })).toBe(false);
  });
  it("tries a failed look again an hour later, four times a day; a held look waits for Peter", () => {
    const failed = state({ day: "2026-12-26", status: "failed", tries: 1, at: central("2026-12-26", "05:35").toISOString() });
    expect(sheetSyncDue({ on: true, state: failed, now: central("2026-12-26", "06:00") })).toBe(false);
    expect(sheetSyncDue({ on: true, state: failed, now: central("2026-12-26", "06:36") })).toBe(true);
    expect(sheetSyncDue({ on: true, state: { ...failed, tries: 4 }, now: central("2026-12-26", "12:00") })).toBe(false);
    expect(sheetSyncDue({ on: true, state: state({ day: "2026-12-26", status: "held", at: central("2026-12-26", "05:35").toISOString() }), now: central("2026-12-26", "12:00") })).toBe(false);
    expect(sheetSyncDue({ on: true, state: state({ day: "2026-12-26", status: "held" }), now: central("2026-12-27", "05:31") })).toBe(true);
  });
  it("reads its saved state, and treats anything unreadable as never looked", () => {
    expect(readSheetSyncState(null)).toEqual(NEVER_LOOKED);
    expect(readSheetSyncState("{not json")).toEqual(NEVER_LOOKED);
    expect(readSheetSyncState(JSON.stringify({ status: "live" }))).toEqual(NEVER_LOOKED);
    const saved = state({ day: "2026-12-26", status: "held", reasons: ["a", "b"], notes: ["1", "2", "3", "4", "5", "6"], lastRows: 5000, tries: 0 });
    expect(readSheetSyncState(JSON.stringify(saved))).toEqual({ ...saved, notes: ["1", "2", "3", "4", "5"] });
  });
});

const csvAnswer = (body: string, headers: Record<string, string> = { "content-type": "text/csv" }, status = 200) => new Response(body, { status, headers });
const redirect = (to: string) => new Response(null, { status: 307, headers: { location: to } });

describe("the commission sheet: the download", () => {
  it("is one plain GET with no cookie and no key, and follows Google's own redirect", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => { seen.push({ url: String(url), init: init ?? {} }); return seen.length === 1 ? redirect("https://doc-0c-9o-sheets.googleusercontent.com/export/abc?id=1") : csvAnswer(sheet({ name: "Made Up Flats" })); }) as unknown as typeof fetch;
    const got = await fetchSheetCsv(fetcher);
    expect(got).toEqual({ ok: true, csv: sheet({ name: "Made Up Flats" }) });
    expect(seen.map((call) => call.url)).toEqual([SHEET_EXPORT_URL, "https://doc-0c-9o-sheets.googleusercontent.com/export/abc?id=1"]);
    for (const call of seen) {
      expect(call.init.method).toBe("GET");
      expect(call.init.redirect).toBe("manual");
      expect(call.init.credentials).toBe("omit");
      expect(call.init.body).toBeUndefined();
      expect(Object.keys(call.init.headers as Record<string, string>).map((name) => name.toLowerCase())).toEqual(["accept"]);
    }
  });
  it("never signs in: a sheet that is not shared is reported, not worked around", async () => {
    const toSignIn = vi.fn(async () => redirect("https://accounts.google.com/ServiceLogin?continue=x")) as unknown as typeof fetch;
    expect(await fetchSheetCsv(toSignIn)).toEqual({ ok: false, message: expect.stringContaining("Anyone with the link can view") });
    expect(toSignIn).toHaveBeenCalledTimes(1);
    expect(await fetchSheetCsv((async () => csvAnswer("<html>Sign in</html>", { "content-type": "text/html; charset=utf-8" })) as unknown as typeof fetch)).toMatchObject({ ok: false, message: expect.stringContaining("Anyone with the link") });
    expect(await fetchSheetCsv((async () => csvAnswer("", {}, 403)) as unknown as typeof fetch)).toMatchObject({ ok: false, message: expect.stringContaining("Anyone with the link") });
  });
  it("goes nowhere but Google, gives up on a loop, and caps the size", async () => {
    const elsewhere = vi.fn(async () => redirect("https://evil.example/steal")) as unknown as typeof fetch;
    expect(await fetchSheetCsv(elsewhere)).toMatchObject({ ok: false, message: expect.stringContaining("unexpected") });
    expect(elsewhere).toHaveBeenCalledTimes(1);
    const loop = vi.fn(async () => redirect(SHEET_EXPORT_URL)) as unknown as typeof fetch;
    expect(await fetchSheetCsv(loop)).toMatchObject({ ok: false });
    expect((loop as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeLessThanOrEqual(5);
    expect(await fetchSheetCsv((async () => csvAnswer("x", { "content-type": "text/csv", "content-length": String(SHEET_MAX_BYTES + 1) })) as unknown as typeof fetch)).toMatchObject({ ok: false, message: expect.stringContaining("too big") });
    expect(await fetchSheetCsv((async () => csvAnswer("", {}, 404)) as unknown as typeof fetch)).toMatchObject({ ok: false, message: expect.stringContaining("Commissions tab") });
    expect(await fetchSheetCsv((async () => csvAnswer("", {}, 503)) as unknown as typeof fetch)).toMatchObject({ ok: false, message: expect.stringContaining("try again") });
    expect(await fetchSheetCsv((async () => { throw new Error("getaddrinfo ENOTFOUND docs.google.com"); }) as unknown as typeof fetch)).toEqual({ ok: false, message: "Google Sheets could not be reached. It will try again." });
  });
});

/** A made-up site: its communities in memory, the real parser and the real plan, a state setting. */
function fakeSite(csv: string | SheetFetch, existing: ApartmentCommunity[], start: SheetSyncState = NEVER_LOOKED, now = central("2026-12-26", "05:35")) {
  const site = { state: start, saved: 0, fetched: 0, written: [] as BulkCommitResult[], dry: 0 };
  const deps: SheetSyncDeps = {
    fetchCsv: async () => { site.fetched += 1; return typeof csv === "string" ? { ok: true, csv } : csv; },
    commit: async (text, dryRun) => {
      const writes = buildBulkWrites(parseBulkCommissions(text), existing, daily, now);
      if (dryRun) site.dry += 1; else site.written.push(writes.result);
      return writes.result;
    },
    loadState: async () => site.state,
    saveState: async (next) => { site.state = next; site.saved += 1; },
    now: () => now,
  };
  return { site, deps };
}
const paying = (count: number) => Array.from({ length: count }, (_, i) => community({ name: `Paying Place ${i}`, commissionPercent: 100, paysLocators: "yes", sheetPaySeen: "yes|100|||||" }));

describe("the commission sheet: one look", () => {
  it("\"check\" says what would change and writes nothing, not even its own state", async () => {
    const existing = paying(20);
    const { site, deps } = fakeSite(sheet(...existing.map((row, i) => ({ name: row.name, pays: "Yes", percent: i === 0 ? "110%" : "100%" }))), existing);
    const look = await lookAtSheet(deps, { mode: "check" });
    expect(look).toMatchObject({ status: "checked", message: "It would read 20 rows: pay set or changed at 1.", reasons: [] });
    expect(site).toMatchObject({ dry: 1, written: [], saved: 0 });
  });
  it("\"load\" works it out first, then loads, and remembers how many rows the sheet had", async () => {
    const existing = paying(20);
    const { site, deps } = fakeSite(sheet(...existing.map((row, i) => ({ name: row.name, pays: "Yes", percent: i === 0 ? "110%" : "100%" }))), existing);
    const look = await lookAtSheet(deps, { mode: "load" });
    expect(look).toMatchObject({ status: "loaded", message: "Read 20 rows: pay set or changed at 1." });
    expect(site.dry).toBe(1);
    expect(site.written).toHaveLength(1);
    expect(site.state).toMatchObject({ day: "2026-12-26", status: "loaded", tries: 0, lastRows: 20, loadedAt: central("2026-12-26", "05:35").toISOString() });
  });
  it("a sheet with its pay column emptied is HELD: nothing changes until Peter says so", async () => {
    const existing = paying(20);
    const emptied = sheet(...existing.map((row) => ({ name: row.name, pays: "Yes" })));
    const { site, deps } = fakeSite(emptied, existing, { ...NEVER_LOOKED, lastRows: 20, loadedAt: "2026-12-25T11:35:00.000Z" });
    const look = await lookAtSheet(deps, { mode: "load" });
    expect(look.status).toBe("held");
    expect(look.reasons).toEqual(["It would take the pay off 20 of 20 paying complexes."]);
    expect(site.written).toEqual([]);
    expect(site.state).toMatchObject({ status: "held", lastRows: 20, loadedAt: "2026-12-25T11:35:00.000Z", reasons: look.reasons });
    // His own "load it anyway", after reading why.
    const forced = await lookAtSheet(deps, { mode: "load", force: true });
    expect(forced.status).toBe("loaded");
    expect(site.written).toHaveLength(1);
    expect(site.written[0].payCleared).toBe(20);
  });
  it("another tab, or a sign-in page, never reaches the loader", async () => {
    const wrong = fakeSite("Source: Smart Apartment Data screenshots\nComplex,Send,Escort\nMade Up Flats,100%,125%", paying(12));
    expect(await lookAtSheet(wrong.deps, { mode: "load" })).toMatchObject({ status: "failed", message: expect.stringContaining("not the Commissions tab") });
    expect(wrong.site).toMatchObject({ dry: 0, written: [] });
    const page = fakeSite("<html><body>Sign in to continue</body></html>", paying(12));
    expect(await lookAtSheet(page.deps, { mode: "load" })).toMatchObject({ status: "failed" });
    expect(page.site).toMatchObject({ dry: 0, written: [] });
  });
  it("a download that fails counts its tries for the day and keeps the last good load's facts", async () => {
    const before = state({ day: "2026-12-26", status: "failed", tries: 1, lastRows: 5000, loadedAt: "2026-12-25T11:35:00.000Z" });
    const { site, deps } = fakeSite({ ok: false, message: "Google Sheets could not be reached. It will try again." }, [], before);
    expect(await lookAtSheet(deps, { mode: "load" })).toMatchObject({ status: "failed", counts: null });
    expect(site.state).toMatchObject({ status: "failed", tries: 2, lastRows: 5000, loadedAt: "2026-12-25T11:35:00.000Z" });
    const nextDay = fakeSite({ ok: false, message: "x" }, [], state({ day: "2026-12-25", status: "failed", tries: 4 }));
    await lookAtSheet(nextDay.deps, { mode: "load" });
    expect(nextDay.site.state.tries).toBe(1);
  });
  it("a loader that breaks is reported in plain words, never with the raw error", async () => {
    const { deps, site } = fakeSite(sheet({ name: "Made Up Flats" }), []);
    deps.commit = async () => { throw new Error("ER_DUP_ENTRY: Duplicate entry 'Jane Renter 210-555-0100'"); };
    const look = await lookAtSheet(deps, { mode: "load" });
    expect(look).toEqual({ status: "failed", message: "The load did not finish. Nothing was changed. It will try again.", counts: null, reasons: [], notes: [] });
    expect(JSON.stringify(site.state)).not.toContain("Jane");
  });
  it("what is kept and shown is counts and row notes: no percent, no dollar figure", async () => {
    const existing = paying(12);
    const { site, deps } = fakeSite(sheet(...existing.map((row) => ({ name: row.name, pays: "Yes", percent: "137%", bonus: "$1,234 locator bonus" })), { name: "No Market Place", city: "" }), existing);
    const look = await lookAtSheet(deps, { mode: "load", force: true });
    const text = JSON.stringify([look, site.state]);
    for (const figure of ["137", "1234", "1,234"]) expect(text).not.toContain(figure);
  });
});

describe("the commission sheet: the daily round", () => {
  it("does nothing while it is off: no download, no read of the database", async () => {
    const { site, deps } = fakeSite(sheet({ name: "Made Up Flats" }), []);
    expect(await runDueSheetSync({ ...deps, isOn: async () => false })).toEqual({ skipped: "off" });
    expect(site).toMatchObject({ fetched: 0, dry: 0, saved: 0 });
  });
  it("looks when a look is due and not again the same day", async () => {
    const existing = paying(12);
    const { site, deps } = fakeSite(sheet(...existing.map((row) => ({ name: row.name, pays: "Yes", percent: "100%" }))), existing);
    expect(await runDueSheetSync({ ...deps, isOn: async () => true })).toMatchObject({ status: "loaded" });
    expect(await runDueSheetSync({ ...deps, isOn: async () => true })).toEqual({ skipped: "not_due" });
    expect(site.fetched).toBe(1);
    const early = fakeSite(sheet({ name: "Made Up Flats" }), [], NEVER_LOOKED, central("2026-12-26", "04:10"));
    expect(await runDueSheetSync({ ...early.deps, isOn: async () => true })).toEqual({ skipped: "not_due" });
    expect(early.site.fetched).toBe(0);
  });
  it("never runs two looks at once", async () => {
    let release: (value: SheetFetch) => void = () => undefined;
    const { deps } = fakeSite(sheet({ name: "Made Up Flats" }), []);
    deps.fetchCsv = () => new Promise<SheetFetch>((resolve) => { release = resolve; });
    const first = runDueSheetSync({ ...deps, isOn: async () => true });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await runDueSheetSync({ ...deps, isOn: async () => true })).toEqual({ skipped: "busy" });
    release({ ok: false, message: "x" });
    expect(await first).toMatchObject({ status: "failed" });
  });
});

describe("the commission sheet: telling the owner", () => {
  const now = central("2026-12-26", "09:00");
  it("says nothing while it is off or going well", () => {
    expect(sheetOwnerNotice({ on: false, state: state({ status: "held" }), now })).toBeNull();
    expect(sheetOwnerNotice({ on: true, state: state(), now })).toBeNull();
    expect(sheetOwnerNotice({ on: true, state: state({ day: "2026-12-26", status: "loaded", loadedAt: central("2026-12-26", "05:31").toISOString() }), now })).toBeNull();
    expect(sheetOwnerNotice({ on: true, state: state({ day: "2026-12-26", status: "failed", tries: 2, message: "Google Sheets could not be reached. It will try again." }), now })).toBeNull();
  });
  it("speaks up for a held read, a day of failed reads, and a sheet that has not loaded for days", () => {
    expect(sheetOwnerNotice({ on: true, state: state({ status: "held", reasons: ["It would take the pay off 148 of 150 paying complexes."] }), now })).toBe("This morning's read of your commission sheet was held. Nothing was changed. Open Owner settings to see why.");
    expect(sheetOwnerNotice({ on: true, state: state({ status: "failed", tries: 4, message: "Google would not hand over the sheet." }), now })).toBe("Your commission sheet could not be read today. Google would not hand over the sheet.");
    expect(sheetOwnerNotice({ on: true, state: state({ status: "failed", tries: 1, loadedAt: central("2026-12-22", "05:31").toISOString() }), now })).toBe("Your commission sheet has not loaded since Dec 22. Open Owner settings.");
  });
  it("is for the owner only, and outside agents' office never hears of the sheet", () => {
    expect(isSheetOwner(" Peter@LifestyleDesignRealty.com ")).toBe(true);
    for (const other of ["steven@lifestyledesignrealty.com", "peter@example.com", "", null, undefined]) expect(isSheetOwner(other)).toBe(false);
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    for (const file of ["./apartmentsSubscriberOfficeRouter.ts", "./apartmentsSubscriberOffice.ts", "./apartmentsSubscriberRouter.ts"]) expect(read(file)).not.toMatch(/sheetSync|sheetNotice|SheetSync/);
    expect(read("./apartmentsRouter.ts")).toContain("sheetNotice: await sheetNoticeFor(agent.email)");
  });
});

describe("the commission sheet: what the code may never do", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const files = ["../shared/apartmentsSheetSync.ts", "./apartmentsSheetSync.ts", "./apartmentsSheetSyncLive.ts"].map(read);
  it("only reads: no write to the sheet, no other tab, no sign-in, no key, no paid service, no mail or text", () => {
    for (const source of files) {
      for (const word of ["method: \"POST\"", "method: \"PUT\"", "method: \"PATCH\"", "batchUpdate", "values:append", "values/append", "Authorization", "Cookie", "api_key", "apiKey", "process.env", "anthropic", "sendEmail", "sendSms", "Lease Pay", "gviz"]) expect(source, word).not.toContain(word);
    }
    // One address to Google in the whole feature, built from the sheet's id and the tab's number.
    const addresses = files.join("\n").match(/https?:\/\/[^\s"'`)]+/g) ?? [];
    expect(addresses).toEqual(["https://docs.google.com/spreadsheets/d/${COMMISSION_SHEET_ID}/export?format=csv&gid=${COMMISSION_SHEET_GID}"]);
  });
  it("rides the existing apartments job and is the owner's to switch", () => {
    const scheduler = read("./scheduledDealsHandler.ts");
    expect(scheduler).toContain("runDueSheetSyncLive");
    const router = read("./apartmentsRouter.ts");
    for (const route of ["sheetSync: adminProcedure", "setSheetSync: adminProcedure", "checkSheet: adminProcedure", "loadSheet: adminProcedure"]) expect(router).toContain(route);
    const live = read("./apartmentsSheetSyncLive.ts");
    expect(live).toContain("keepAppPay: true");
    expect(live).toContain('via: "sheet"');
  });
});
