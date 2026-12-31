import { describe, expect, it } from "vitest";
import { findFloorplansInText } from "./apartmentsRenderedText";
import { readFileSync } from "node:fs";
import { READER_CLEAN_DAYS, READER_DOOR_MAX_BYTES, READER_NOTES_SETTING, afterSiteVisit, handleReaderCall, looksLikePersonCheck, pageBelongs, readReaderNotes, readSiteCleanReads, readerDue, readerLines, readerList, readerPlan, readerSummary, recentlyClean, takeDownUnconfirmed, READER_UNCONFIRMED_DAYS, type ReaderCandidate, type ReaderNotes, type ReaderStore } from "./apartmentsReader";
import { hashMacKey } from "./apartmentsRobotMac";
import type { SiteFloorplan } from "./apartmentsSiteParse";

const NOW = Date.UTC(2026, 11, 31, 2, 0, 0);
const page = (...lines: string[]) => lines.join("\n");
const brief = (plans: SiteFloorplan[]) => plans.map((p) => `${p.name}|${p.beds}|${p.baths ?? "?"}|${p.sqft ?? "?"}|${p.rentMin ?? "-"}${p.rentMax !== null && p.rentMax !== p.rentMin ? `-${p.rentMax}` : ""}|${p.availableCount ?? "?"}|${p.availableFrom ?? "?"}`);

/* Every layout below is the shape of a real paying community's floor-plan page as a browser showed it on Dec 30, 2026. */
describe("floor plans from the words a page shows", () => {
  it("reads cards that open with a name and one line of facts, the rent after", () => {
    const plans = findFloorplansInText(page("FLOOR PLANS", "2A", "2 Bed 2 Bath 1254 sq. ft.", "Starting At $1,999", "Check Availability", "2B", "2 Bed 2 Bath 1276 sq. ft.", "Starting At $2,412", "Check Availability", "1", "2", "3D", "3 Bed 2 Bath 1504 sq. ft.", "Call for Pricing", "Check Availability"), NOW);
    expect(brief(plans)).toEqual(["2A|2|2|1254|1999|?|?", "2B|2|2|1276|2412|?|?", "3D|3|2|1504|-|?|?"]);
  });

  it("keeps the first of two prices in a card and gives the next card its own (total monthly, then base rent)", () => {
    const plans = findFloorplansInText(page("A1", "1 Bed", "1 Bath", "704 Sq.Ft", "Total Monthly Leasing Price*", "$1,163 - $1,418", "Base Rent", "$990 - $1,245", "All prices are based on varying lease terms", "VIEW 4 APARTMENTS", "A2", "1 Bed", "1 Bath", "758 Sq.Ft", "Total Monthly Leasing Price*", "$1,213 - $1,608", "Base Rent", "$1,040 - $1,435", "VIEW 7 APARTMENTS"), NOW);
    expect(brief(plans)).toEqual(["A1|1|1|704|1163-1418|?|?", "A2|1|1|758|1213-1608|?|?"]);
  });

  it("is not thrown off by a banner price or a budget filter above the first card", () => {
    const banner = findFloorplansInText(page("Total monthly price starting at $2,005", "Base rent starting at $1,906", "Availability & Pricing", "A space that fits just right", "2 Bed | 2 Bath", "Starting at $2,363 total/month", "1185 sq. ft.", "available units: 2", "3 Bed | 2 Bath", "Starting at $2,589 total/month", "1430 sq. ft.", "available units: 2", "Studio | 1 Bath", "Call for info | 623 sq. ft.", "available units: call for info"), NOW);
    expect(brief(banner)).toEqual(["2 Bedroom|2|2|1185|2363|2|?", "3 Bedroom|3|2|1430|2589|2|?", "Studio|0|1|623|-|?|?"]);
    const filter = findFloorplansInText(page("$2,500", "$3,000", "12/30/2026", "Sort by: Price", "Price", "Name", "Sqft", "Pecan", "1 Bed1 Bath454 Sqft", "Please Call", "Brochure", "Contact Us", "Cedar", "1 Bed1 Bath614 Sqft", "$577", "Brochure", "Contact Us", "Pecan", "1 Bed1 Bath454 Sqft", "$586 - $735", "Brochure", "Contact Us"), NOW);
    expect(brief(filter)).toEqual(["Pecan|1|1|454|586-735|?|?", "Cedar|1|1|614|577|?|?"]);
  });

  it("reads a page whose cards open with the rent (name, rent, then bedrooms and size) and its unit counts", () => {
    const plans = findFloorplansInText(page("$2,500+", "SORT BY", "Price", "Name", "Sqft", "( 12 ) Available Floor Plans Met Your Search", "A2", "$1,015 - $1,115", "BROCHURE", "1 BD", "1 BA", "610 SQFT", "AVAILABLE UNITS 3", "A1", "$1,049 - $1,099", "BROCHURE", "1 BD", "1 BA", "530 SQFT", "AVAILABLE UNITS 3", "C1a", "$1,832 - $1,882", "BROCHURE", "3 BD", "2 BA", "1,421 SQFT", "CONTACT US", "No floorplans found"), NOW);
    expect(brief(plans)).toEqual(["A2|1|1|610|1015-1115|3|?", "A1|1|1|530|1049-1099|3|?", "C1a|3|2|1421|1832-1882|?|?"]);
  });

  it("uses a heading's bedroom count for cards that carry none (name, rent, size under STUDIOS)", () => {
    const plans = findFloorplansInText(page("FLOOR PLANS", "ONE BEDROOM", "TWO BEDROOM", "STUDIO", "STUDIOS", "New Reduced Pricing!", "E1", "$1,049", "497 - 541 Sqft", "E2", "$1,099", "522 Sqft", "ONE BEDROOMS", "New Reduced Pricing!", "A2", "$1,199", "640 Sqft"), NOW);
    expect(brief(plans)).toEqual(["E1|0|?|497|1049|?|?", "E2|0|?|522|1099|?|?", "A2|1|?|640|1199|?|?"]);
  });

  it("reads one row per open apartment as one plan with a rent range and the soonest date", () => {
    const plans = findFloorplansInText(page("Budget", "$2,249", "38 of 38 apartments", "List", "Grid", "Map", "1 Bed / 1 Bath", "SPECIAL", "Apt", "#08304", "Interior Size", "618 SF", "Available", "Mar 4, 2027", "Starting at", "$992 / mo", "All-In Price & Details", "1 Bed / 1 Bath", "Apt", "#01315", "Interior Size", "618 SF", "Available", "Jan 13, 2027", "Starting at", "$999 / mo", "All-In Price & Details"), NOW);
    expect(brief(plans)).toEqual(["1 Bedroom|1|1|618|992-999|?|2027-01-13"]);
  });

  it("gives openings stated under a new name to the card that name opens", () => {
    const plans = findFloorplansInText(page("Floor Plans", "Anise", "5 Available", "3 Beds", "2 Baths", "1296 Sq. Ft.", "View Home", "Basil", "4 Available", "3 Beds", "2 Baths", "1396 Sq. Ft.", "View Home"), NOW);
    expect(brief(plans)).toEqual(["Anise|3|2|1296|-|5|?", "Basil|3|2|1396|-|4|?"]);
  });

  it("reads a label-and-value table (beds / 1 / baths / 1 / sq.ft / 769)", () => {
    const plans = findFloorplansInText(page("1 Bedroom/1 Bath", "beds", "1", "baths", "1", "sq.ft", "769", "price range", "$925", "FEATURED AMENITIES", "Pantry", "2 Bedroom/2 Bath", "beds", "2", "baths", "2", "sq.ft", "1,150", "price range", "$1,165"), NOW);
    expect(brief(plans)).toEqual(["1 Bedroom|1|1|769|925|?|?", "2 Bedroom|2|2|1150|1165|?|?"]);
  });

  it("takes nothing from page talk: filters, a price in a sentence, a list of other places, deposits", () => {
    expect(findFloorplansInText(page("Select Bedrooms", "1 Bed /1 Bath", "2 Bed /2 Bath", "3 Bed /2 Bath", "Get up to 8 weeks Free! Prices starting in the $1,200's. Contact us for details. *Restrictions may apply!", "Nearby communities", "Wheaton, IL", "3 Beds", "from $1,869", "$250 Deposit"), NOW)).toEqual([]);
    expect(findFloorplansInText("", NOW)).toEqual([]);
  });
});

describe("which pages belong to a community", () => {
  it("takes the community's own site, and on a management company's site only pages under the community's own address", () => {
    expect(pageBelongs("https://www.example-apts.com/", "https://example-apts.com/floor-plans")).toBe(true);
    expect(pageBelongs("https://www.example-apts.com/", "https://other-apts.com/floor-plans")).toBe(false);
    expect(pageBelongs("https://mgmt.com/communities/tx/san-antonio/brooks-1004/", "https://mgmt.com/communities/tx/san-antonio/brooks-1004/floor-plans")).toBe(true);
    expect(pageBelongs("https://mgmt.com/communities/tx/san-antonio/brooks-1004/", "https://mgmt.com/communities/il/west-dundee/canter-2000/")).toBe(false);
    expect(pageBelongs("https://mgmt.com/communities/tx/san-antonio/brooks-1004/", "https://mgmt.com/communities/tx/san-antonio/brooks-10040/")).toBe(false);
    expect(pageBelongs("http://example-apts.com/", "http://example-apts.com/floor-plans")).toBe(false);
  });
  it("knows a person check when it reads one", () => {
    expect(looksLikePersonCheck("Verify you are human by completing the action below.")).toBe(true);
    expect(looksLikePersonCheck("Floor Plans\nA1\n1 Bed\n650 Sq Ft\n$1,000")).toBe(false);
  });
});

/** `cleanIds`: where the site's own reader was let in lately. Left out, it was let in everywhere. */
function memoryStore(candidates: ReaderCandidate[], refusedIds: number[] = [], start: ReaderNotes = {}, cleanIds: number[] = candidates.map((c) => c.id)) {
  let notes: ReaderNotes = start;
  const plans = new Map<number, SiteFloorplan[]>();
  const store: ReaderStore = {
    candidates: async () => candidates, refused: async () => new Set(refusedIds), cleanlyRead: async () => new Set(cleanIds), notes: async () => notes, saveNotes: async (next) => { notes = next; },
    replacePlans: async (id, list) => { plans.set(id, list); }, clearPlans: async (id) => { plans.delete(id); },
  };
  return { store, plans, notes: () => notes };
}
const KEY = `ldr_mac_${"a".repeat(64)}`;
const deps = (store: ReaderStore) => ({ keyHash: hashMacKey(KEY), store });
const at = new Date(NOW);
const CARDS = page("A1", "1 Bed", "1 Bath", "650 Sq.Ft", "$1,000", "AVAILABLE UNITS 2", "B1", "2 Bed", "2 Bath", "950 Sq.Ft", "Call for Pricing");

describe("the reader's door", () => {
  const three: ReaderCandidate[] = [{ id: 1, websiteUrl: "https://one-apts.com/", plansFromSiteReader: 0 }, { id: 2, websiteUrl: "https://two-apts.com/", plansFromSiteReader: 4 }, { id: 3, websiteUrl: "https://three-apts.com/", plansFromSiteReader: 0 }];

  it("refuses a wrong key and a missing key", async () => {
    const { store } = memoryStore(three);
    expect((await handleReaderCall(deps(store), null, "{}", at)).status).toBe(401);
    expect((await handleReaderCall(deps(store), `ldr_mac_${"b".repeat(64)}`, '{"do":"list"}', at)).status).toBe(401);
    expect((await handleReaderCall({ keyHash: null, store }, KEY, '{"do":"list"}', at)).status).toBe(401);
  });

  it("lists only communities the site's reader found no plans at and was not refused at", async () => {
    const { store } = memoryStore(three, [3]);
    expect(await readerList(store, at)).toEqual([{ id: 1, url: "https://one-apts.com/" }]);
    const answer = await handleReaderCall(deps(store), KEY, '{"do":"list"}', at);
    expect(answer).toEqual({ status: 200, json: { ok: true, communities: [{ id: 1, url: "https://one-apts.com/" }], waiting: 0 } });
  });

  it("saves the plans a page shows, and does not list that community again the same day", async () => {
    const { store, plans, notes } = memoryStore(three);
    const answer = await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "read", id: 1, pages: [{ url: "https://one-apts.com/", text: "Welcome home" }, { url: "https://www.one-apts.com/floor-plans", text: CARDS }] }), at);
    expect(answer.json).toEqual({ ok: true, plans: 2, rents: 1, open: 1 });
    expect(brief(plans.get(1) ?? [])).toEqual(["A1|1|1|650|1000|2|?", "B1|2|2|950|-|?|?"]);
    expect(notes()["1"]).toMatchObject({ plans: 2, rents: 1, open: 1, empties: 0 });
    expect((await readerList(store, at)).map((c) => c.id)).toEqual([3]);
    // Never-read first, then the one read longest ago.
    expect((await readerList(store, new Date(NOW + 21 * 3_600_000))).map((c) => c.id)).toEqual([3, 1]);
  });

  it("will not write to a community that is not on the list, or from a page that is not that community's", async () => {
    const { store, plans } = memoryStore(three, [3]);
    for (const id of [2, 3, 99]) expect((await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "read", id, pages: [{ url: "https://two-apts.com/", text: CARDS }] }), at)).status).toBe(409);
    const elsewhere = await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "read", id: 1, pages: [{ url: "https://someone-else.com/floor-plans", text: CARDS }] }), at);
    expect(elsewhere.json).toEqual({ ok: true, plans: 0, rents: 0, open: 0 });
    expect(plans.size).toBe(0);
  });

  it("stops at a person check: nothing is saved, earlier plans come down, and the community stays off the list for 30 days", async () => {
    const { store, plans, notes } = memoryStore(three);
    await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "read", id: 1, pages: [{ url: "https://one-apts.com/", text: CARDS }] }), at);
    expect(plans.has(1)).toBe(true);
    const later = new Date(NOW + 24 * 3_600_000);
    const answer = await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "read", id: 1, pages: [{ url: "https://one-apts.com/", text: "Verify you are human" }] }), later);
    expect(answer.json).toEqual({ ok: true, plans: 0, skipped: "check" });
    expect(plans.has(1)).toBe(false);
    expect(notes()["1"].skip).toBe("check");
    expect((await readerList(store, new Date(later.getTime() + 29 * 24 * 3_600_000))).map((c) => c.id)).toEqual([3]);
    expect((await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "read", id: 1, pages: [{ url: "https://one-apts.com/", text: CARDS }] }), new Date(later.getTime() + 3_600_000))).status).toBe(409);
    const reported = await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "skip", id: 3, why: "check" }), at);
    expect(reported.json).toEqual({ ok: true });
    expect(notes()["3"].skip).toBe("check");
  });

  it("takes plans down after two empty reads in a row, not after one, and not when the page just would not open", async () => {
    const { store, plans } = memoryStore(three);
    const read = (text: string, when: Date) => handleReaderCall(deps(store), KEY, JSON.stringify({ do: "read", id: 1, pages: [{ url: "https://one-apts.com/", text }] }), when);
    await read(CARDS, at);
    await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "skip", id: 1, why: "unavailable" }), new Date(NOW + 1 * 86_400_000));
    expect(plans.has(1)).toBe(true);
    await read("Nothing to see", new Date(NOW + 2 * 86_400_000));
    expect(plans.has(1)).toBe(true);
    await read("Nothing to see", new Date(NOW + 3 * 86_400_000));
    expect(plans.has(1)).toBe(false);
  });

  it("answers bad requests plainly and keeps counts for the owner's screen", async () => {
    const { store, notes } = memoryStore(three);
    expect((await handleReaderCall(deps(store), KEY, "not json", at)).status).toBe(400);
    expect((await handleReaderCall(deps(store), KEY, '{"do":"read"}', at)).json).toEqual({ ok: false, error: "bad_id" });
    expect((await handleReaderCall(deps(store), KEY, '{"do":"dance","id":1}', at)).json).toEqual({ ok: false, error: "unknown_do" });
    expect((await handleReaderCall(null, KEY, '{"do":"list"}', at)).status).toBe(503);
    await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "read", id: 1, pages: [{ url: "https://one-apts.com/", text: CARDS }] }), at);
    await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "skip", id: 3, why: "check" }), at);
    expect(readerSummary(notes(), at)).toMatchObject({ read: 2, withPlans: 1, withRents: 1, withOpenings: 1, stoppedAtCheck: 1, readToday: 2 });
    expect(readReaderNotes(JSON.stringify(notes()))).toEqual(notes());
    expect(readReaderNotes("{bad")).toEqual({});
    expect(readerDue(undefined, at)).toBe(true);
    expect(READER_NOTES_SETTING).toBe("apartments.readerNotes");
  });

  it("hands the Mac no page the site's own reader has not been let in at lately, and takes no report for one", async () => {
    // 1: let in. 3: no clean visit on record (never visited since tracking began, or it never answers our reader).
    const { store, plans, notes } = memoryStore(three, [], {}, [1]);
    expect(await readerPlan(store, at)).toEqual({ list: [{ id: 1, url: "https://one-apts.com/" }], mayOpen: 1, waiting: 1, refused: 0 });
    expect((await handleReaderCall(deps(store), KEY, '{"do":"list"}', at)).json).toEqual({ ok: true, communities: [{ id: 1, url: "https://one-apts.com/" }], waiting: 1 });
    expect((await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "read", id: 3, pages: [{ url: "https://three-apts.com/", text: CARDS }] }), at)).status).toBe(409);
    expect((await handleReaderCall(deps(store), KEY, JSON.stringify({ do: "skip", id: 3, why: "unavailable" }), at)).status).toBe(409);
    expect(plans.size).toBe(0);
    expect(notes()).toEqual({});
    // Nobody let in anywhere (the first day after a deploy): the Mac is handed nothing at all.
    const none = memoryStore(three, [], {}, []);
    expect(await readerPlan(none.store, at)).toEqual({ list: [], mayOpen: 0, waiting: 2, refused: 0 });
    // A refused community is counted as refused, never as waiting.
    expect(await readerPlan(memoryStore(three, [3], {}, [1, 3]).store, at)).toMatchObject({ mayOpen: 1, waiting: 0, refused: 1 });
  });
});

describe("floor plans the Mac wrote that nobody can confirm any more", () => {
  const five: ReaderCandidate[] = [1, 2, 3, 4, 5].map((id) => ({ id, websiteUrl: `https://apts-${id}.com/`, plansFromSiteReader: id === 5 ? 6 : 0 }));
  const daysAgo = (days: number) => new Date(NOW - days * 24 * 3_600_000).toISOString();
  const withPlans = (days: number) => ({ at: daysAgo(days), plans: 3, rents: 2, open: 1, empties: 0 });
  const plan: SiteFloorplan = findFloorplansInText(CARDS, NOW)[0];

  it("takes them down at once where the site's reader was turned away, after a few days where it has not been let in, and never while the Mac may still look", async () => {
    expect(READER_UNCONFIRMED_DAYS).toBe(3);
    // 1: still on the Mac's list, an old note. 2: the site's reader was turned away yesterday. 3: not let in lately, the Mac looked 4 days ago.
    // 4: not let in lately, the Mac looked yesterday. 5: the site's own reader holds plans now. 9: no longer a paying community with a page.
    const { store, plans, notes } = memoryStore(five, [2], { "1": withPlans(9), "2": withPlans(1), "3": withPlans(4), "4": withPlans(1), "5": withPlans(5), "9": withPlans(6) }, [1, 2, 5]);
    for (const id of [1, 2, 3, 4, 5, 9]) plans.set(id, [plan]);
    expect((await takeDownUnconfirmed(store, at)).sort()).toEqual([2, 3, 5, 9]);
    expect([...plans.keys()].sort()).toEqual([1, 4]);
    expect(notes()["2"]).toMatchObject({ plans: 0, rents: 0, open: 0, at: daysAgo(1) });
    expect(notes()["1"]).toMatchObject({ plans: 3, rents: 2 });
    expect(notes()["4"]).toMatchObject({ plans: 3 });
    // Nothing left to take down: nothing is written.
    expect(await takeDownUnconfirmed(store, at)).toEqual([]);
    // The owner's counts follow: only the two that still stand.
    expect(readerSummary(notes(), at).withPlans).toBe(2);
    // Three days on, with the Mac still not allowed back at 4: those come down too. 1 is still the Mac's to read.
    expect(await takeDownUnconfirmed(store, new Date(NOW + 3 * 24 * 3_600_000))).toEqual([4]);
    expect([...plans.keys()]).toEqual([1]);
  });

  it("does it when the Mac asks for its list, and hands the Mac none of those pages", async () => {
    const { store, plans } = memoryStore(five, [2], { "2": withPlans(1), "3": withPlans(4) }, [1, 2]);
    plans.set(2, [plan]); plans.set(3, [plan]);
    const answer = await handleReaderCall(deps(store), KEY, '{"do":"list"}', at);
    expect(answer.json).toMatchObject({ ok: true, communities: [{ id: 1, url: "https://apts-1.com/" }] });
    expect(plans.size).toBe(0);
  });
});

describe("what a visit by the site's own reader changes", () => {
  it("notes a clean visit by day, and a refusal takes the clean visit away", () => {
    const first = afterSiteVisit({}, {}, 7, false, "2026-12-30");
    expect(first).toEqual({ refusals: null, cleanReads: { "7": "2026-12-30" } });
    // The same day again writes nothing.
    expect(afterSiteVisit({}, first.cleanReads!, 7, false, "2026-12-30")).toEqual({ refusals: null, cleanReads: null });
    const refused = afterSiteVisit({}, { "7": "2026-12-30", "8": "2026-12-30" }, 7, true, "2026-12-31");
    expect(refused).toEqual({ refusals: { "7": "2026-12-31" }, cleanReads: { "8": "2026-12-30" } });
    // Let in again: off the refusals, on the clean visits. A clean visit over 30 days old is dropped.
    expect(afterSiteVisit({ "7": "2026-12-31" }, { "8": "2026-11-01" }, 7, false, "2027-01-02")).toEqual({ refusals: {}, cleanReads: { "7": "2027-01-02" } });
    // Refused twice: nothing more to write.
    expect(afterSiteVisit({ "7": "2026-12-31" }, {}, 7, true, "2027-01-01")).toEqual({ refusals: null, cleanReads: null });
  });

  it("lets the newest visit decide: a visit that got no page takes the clean visit away and is not a refusal", () => {
    // Let in on the 30th, no answer (or an error, or a wrong address) on the 31st: no longer "let in".
    const none = afterSiteVisit({}, { "7": "2026-12-30", "8": "2026-12-30" }, 7, "no_page", "2026-12-31");
    expect(none).toEqual({ refusals: null, cleanReads: { "8": "2026-12-30" } });
    expect(recentlyClean(none.cleanReads!, new Date(Date.UTC(2026, 11, 31, 20))).has(7)).toBe(false);
    // Nothing on record: nothing to write. A refusal on record stays one.
    expect(afterSiteVisit({}, {}, 7, "no_page", "2026-12-31")).toEqual({ refusals: null, cleanReads: null });
    expect(afterSiteVisit({ "7": "2026-12-29" }, {}, 7, "no_page", "2026-12-31")).toEqual({ refusals: null, cleanReads: null });
    // The next clean visit puts it back.
    expect(afterSiteVisit({}, none.cleanReads!, 7, "let_in", "2027-01-01").cleanReads).toEqual({ "8": "2026-12-30", "7": "2027-01-01" });
    // The words and the older true / false say the same thing.
    expect(afterSiteVisit({}, { "7": "2026-12-30" }, 7, "refused", "2026-12-31")).toEqual(afterSiteVisit({}, { "7": "2026-12-30" }, 7, true, "2026-12-31"));
    expect(afterSiteVisit({ "7": "2026-12-30" }, {}, 7, "let_in", "2026-12-31")).toEqual(afterSiteVisit({ "7": "2026-12-30" }, {}, 7, false, "2026-12-31"));
  });

  it("notes every visit by the site's own reader, however it went", () => {
    const source = readFileSync(new URL("./apartmentsSiteImport.ts", import.meta.url), "utf8");
    // A failed visit is noted whatever the reason; only the two refusals count as refused.
    expect(source).toContain('await noteSiteVisit(community.id, reason === "bot_check" || reason === "blocked_by_robots" ? "refused" : "no_page");');
    expect(source).toContain('await noteSiteVisit(community.id, "let_in");');
    expect(source).not.toMatch(/if \([^)]*bot_check[^)]*\)\s*await noteSite/);
  });

  it("counts a clean visit for a few days only", () => {
    const now = new Date(Date.UTC(2026, 11, 31, 2, 0, 0));
    const clean = readSiteCleanReads(JSON.stringify({ "1": "2026-12-30", "2": "2026-12-28", "3": "2026-12-26", "4": "2027-03-01", x: "2026-12-30", "5": "soon" }));
    expect(READER_CLEAN_DAYS).toBe(3);
    expect([...recentlyClean(clean, now)].sort()).toEqual([1, 2]);
    expect(recentlyClean({}, now).size).toBe(0);
  });
});

describe("the owner's screen for the Mac's reader", () => {
  const none = { read: 0, withPlans: 0, withRents: 0, withOpenings: 0, stoppedAtCheck: 0, readToday: 0, lastAt: null };
  it("says so when nothing has been sent, and how many pages wait or are never opened", () => {
    const lines = readerLines({ ...none, mayOpen: 0, dueNow: 0, waiting: 37, refused: 34 }, at);
    expect(lines[0]).toBe("The reader on your Mac has not sent anything yet.");
    expect(lines.join(" ")).toContain("It may open 0 communities' pages");
    expect(lines.join(" ")).toContain("37 more are held back until the site's own daily reader has been let in at their page.");
    expect(lines.join(" ")).toContain("34 are never opened");
  });
  it("gives the coverage in counts, flags a reader gone quiet, and names no community, address or pay", () => {
    const status = { read: 30, withPlans: 23, withRents: 19, withOpenings: 7, stoppedAtCheck: 1, readToday: 30, lastAt: new Date(NOW - 3_600_000).toISOString(), mayOpen: 37, dueNow: 4, waiting: 1, refused: 0 };
    const lines = readerLines(status, at);
    expect(lines[0]).toContain("floor plans for 23 communities, 19 with a rent, 7 with openings");
    expect(lines.join(" ")).toContain("It may open 37 communities' pages (4 due now)");
    expect(lines.join(" ")).toContain("1 more is held back");
    expect(lines.join(" ")).toContain("1 page showed your Mac a check");
    expect(lines.join(" ")).not.toMatch(/https?:|\$|%|commission|bonus/i);
    expect(readerLines(status, new Date(NOW + 2 * 86_400_000)).join(" ")).toContain("has not read anything for over a day and a half");
    // The plan could not be worked out (no database): the coverage line still shows, the page counts do not.
    expect(readerLines({ ...status, mayOpen: null, dueNow: null, waiting: null, refused: null }, at).join(" ")).not.toContain("It may open");
  });
});

describe("the page reader on the Mac", async () => {
  const file = new URL("../scripts/apartments-page-reader-mac.mjs", import.meta.url);
  const script = readFileSync(file, "utf8");
  // @ts-expect-error a plain script with no types
  const mac = (await import("../scripts/apartments-page-reader-mac.mjs")) as { robotsAllows: (robots: string | null, path: string) => boolean; pageBelongs: (home: URL, page: URL) => boolean; pickPlansLink: (home: URL, links: Array<[string, string]>) => URL | null; fitPages: (pages: Array<{ url: string; text: string }>, maxBytes?: number, extra?: Record<string, unknown>) => Array<{ url: string; text: string }> };

  it("obeys robots.txt: our own group first, then everyone's, the longest rule wins", () => {
    expect(mac.robotsAllows(null, "/floor-plans")).toBe(true);
    expect(mac.robotsAllows("User-agent: *\nDisallow: /", "/")).toBe(false);
    expect(mac.robotsAllows("User-agent: *\nDisallow: /private/\nAllow: /private/floor-plans", "/private/floor-plans")).toBe(true);
    expect(mac.robotsAllows("User-agent: *\nDisallow: /floor", "/floor-plans")).toBe(false);
    expect(mac.robotsAllows("User-agent: LifestyleDesignRealtyBot\nDisallow: /\n\nUser-agent: *\nAllow: /", "/floor-plans")).toBe(false);
    expect(mac.robotsAllows("User-agent: otherbot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin", "/floor-plans")).toBe(true);
    expect(mac.robotsAllows("User-agent: *\nDisallow: /*.pdf$", "/brochure.pdf")).toBe(false);
  });

  it("follows only the community's own floor-plan link", () => {
    const home = new URL("https://mgmt.com/communities/tx/san-antonio/brooks-1004/");
    expect(mac.pickPlansLink(home, [["https://mgmt.com/communities/il/west-dundee/canter-2000/floor-plans", "Floor Plans"], ["https://other.com/floor-plans", "Floor Plans"], ["https://mgmt.com/communities/tx/san-antonio/brooks-1004/brochure.pdf", "Floor plans"], ["https://mgmt.com/communities/tx/san-antonio/brooks-1004/gallery", "Gallery"]])).toBeNull();
    expect(mac.pickPlansLink(home, [["https://mgmt.com/communities/tx/san-antonio/brooks-1004/availability", "Availability"], ["https://mgmt.com/communities/tx/san-antonio/brooks-1004/floor-plans#top", "Floor Plans"]])?.toString()).toBe("https://mgmt.com/communities/tx/san-antonio/brooks-1004/floor-plans");
    expect(mac.pageBelongs(new URL("https://www.one-apts.com/"), new URL("https://one-apts.com/floorplans"))).toBe(true);
    expect(mac.pageBelongs(new URL("https://www.one-apts.com/"), new URL("http://one-apts.com/floorplans"))).toBe(false);
  });

  it("cuts a long page to fit the door instead of having the whole report refused", () => {
    const long = "A1\n1 Bed\n".repeat(20_000); // every line break is two bytes on the wire
    const fitted = mac.fitPages([{ url: "https://one-apts.com/", text: "Welcome home" }, { url: "https://one-apts.com/floor-plans", text: long }], 280_000, { do: "read", id: 1 });
    expect(Buffer.byteLength(JSON.stringify({ do: "read", id: 1, pages: fitted }), "utf8")).toBeLessThanOrEqual(280_000);
    expect(280_000).toBeLessThan(READER_DOOR_MAX_BYTES);
    expect(fitted[0].text).toBe("Welcome home");
    expect(long.startsWith(fitted[1].text)).toBe(true);
    expect(fitted[1].text.length).toBeGreaterThan(50_000);
    const short = [{ url: "https://one-apts.com/", text: "Welcome home" }];
    expect(mac.fitPages(short)).toEqual(short);
  });

  it("only looks: it clicks nothing, types nothing, signs in nowhere, and starts no other program", () => {
    const code = script.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(code).not.toMatch(/\.(?:click|dblclick|tap|fill|type|press|check|selectOption|setInputFiles|dragTo|hover)\(/);
    expect(code).not.toMatch(/keyboard|mouse\.|addCookies|storageState|setExtraHTTPHeaders|userAgent\s*:|proxy|stealth|child_process|execFile|spawn\(|writeFile/);
    // It reads the key from the texting robot's file and never prints it.
    expect(code).not.toMatch(/console\.log\([^)]*key/i);
    // One door on the site, and nothing else is ever posted to.
    expect(code.match(/method:\s*"POST"/g)?.length).toBe(1);
  });
});
