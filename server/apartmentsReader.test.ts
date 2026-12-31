import { describe, expect, it } from "vitest";
import { findFloorplansInText } from "./apartmentsRenderedText";
import { READER_NOTES_SETTING, handleReaderCall, looksLikePersonCheck, pageBelongs, readReaderNotes, readerDue, readerList, readerSummary, type ReaderCandidate, type ReaderNotes, type ReaderStore } from "./apartmentsReader";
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

function memoryStore(candidates: ReaderCandidate[], refusedIds: number[] = [], start: ReaderNotes = {}) {
  let notes: ReaderNotes = start;
  const plans = new Map<number, SiteFloorplan[]>();
  const store: ReaderStore = {
    candidates: async () => candidates, refused: async () => new Set(refusedIds), notes: async () => notes, saveNotes: async (next) => { notes = next; },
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
    expect(answer).toEqual({ status: 200, json: { ok: true, communities: [{ id: 1, url: "https://one-apts.com/" }] } });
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
});
