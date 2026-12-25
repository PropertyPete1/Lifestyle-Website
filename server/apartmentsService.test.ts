import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listPath, listTextMessage, parseHandles, toggleLoved, buildInquiryNote, marketForCity, marketForMetro, matchKey, newHandle, newToken, parseBulkCommissions, bonusFromCell, splitRecords, parsePay, parsePaysLocators, parseSheetDate, payChange, payOnFile, shownToRenters, sortByPay, splitLine } from "./apartmentsService";
import { payIsStale } from "../shared/apartments";
import { planBulk } from "./apartmentsBulk";
import { bearerToken, hashImportKey, newImportKey, readImportBody } from "./apartmentsRoutes";
import { presentFubPerson, searchFubPeople } from "./fub";

describe("which communities are shown", () => {
  it("needs pay on file", () => {
    expect(payOnFile({ commissionPercent: 100, commissionFlat: null })).toBe(true);
    expect(payOnFile({ commissionPercent: null, commissionFlat: 500 })).toBe(true);
    expect(payOnFile({ commissionPercent: null, commissionFlat: null })).toBe(false);
    expect(payOnFile({ commissionPercent: 0, commissionFlat: 0 })).toBe(false);
  });

  it("shows a renter every live community, paying or not", () => {
    expect(shownToRenters({ status: "live" })).toBe(true);
    expect(shownToRenters({ status: "draft" })).toBe(false);
    expect(shownToRenters({ status: "paused" })).toBe(false);
  });

  it("puts the best pay first", () => {
    const make = (title: string, percent: number | null, flat: number | null, bonus: number | null, confirmed = false) => ({ title, commission: { percent, flat, bonus, basis: "unknown" as const, notes: null, confirmed, setByName: null, setAt: null, freeMovers: (percent ?? 0) >= 100 } });
    const sorted = sortByPay([make("B", 100, null, null), make("A", 100, null, null, true), make("C", 125, null, null), make("D", null, 800, null), make("E", 100, null, 200)]);
    expect(sorted.map((row) => row.title)).toEqual(["C", "E", "A", "B", "D"]);
  });
});

describe("handles and tokens", () => {
  it("are random hex of the lengths the router accepts", () => {
    expect(newHandle()).toMatch(/^[a-f0-9]{16}$/);
    expect(newToken()).toMatch(/^[a-f0-9]{48}$/);
    expect(newHandle()).not.toBe(newHandle());
  });
});

describe("markets and matching", () => {
  it("knows the towns around each market", () => {
    expect(marketForCity("San Antonio")).toBe("san-antonio");
    expect(marketForCity(" schertz ")).toBe("san-antonio");
    expect(marketForCity("Round  Rock")).toBe("austin");
    expect(marketForCity("New Braunfels")).toBe("new-braunfels");
    expect(marketForCity("Plano")).toBe("dfw");
    expect(marketForCity("Katy")).toBe("houston");
    expect(marketForCity("El Paso")).toBeNull();
    expect(marketForCity(null)).toBeNull();
  });

  it("matches a community however its name is written", () => {
    expect(matchKey("The Standard at Stone Oak Apartments", "San Antonio")).toBe(matchKey("standard at stone oak", "san antonio"));
    expect(matchKey("Oak & Elm", "Austin")).toBe(matchKey("Oak and Elm Apartment Homes", "AUSTIN"));
    expect(matchKey("Oak Elm", "Austin")).not.toBe(matchKey("Oak Elm", "Dallas"));
  });
});

describe("reading pay the way locators write it", () => {
  it("reads percents", () => {
    expect(parsePay("100%")).toEqual({ percent: 100, flat: null, bonus: null, warning: null });
    expect(parsePay("125 %")).toMatchObject({ percent: 125 });
    expect(parsePay("75")).toMatchObject({ percent: 75, warning: null });
  });

  it("reads a multiple of a month and says how it read it", () => {
    expect(parsePay("1.25")).toEqual({ percent: 125, flat: null, bonus: null, warning: 'Read "1.25" as 125%' });
    expect(parsePay("1")).toMatchObject({ percent: 100 });
    expect(parsePay("0.5")).toMatchObject({ percent: 50 });
  });

  it("reads flat fees and bonuses", () => {
    expect(parsePay("$500")).toEqual({ percent: null, flat: 500, bonus: null, warning: null });
    expect(parsePay("$1,500 flat")).toMatchObject({ flat: 1500, percent: null });
    expect(parsePay("100% + $200")).toMatchObject({ percent: 100, bonus: 200 });
    expect(parsePay("75% and 300 bonus")).toMatchObject({ percent: 75, bonus: 300 });
    expect(parsePay("1500")).toMatchObject({ flat: 1500, percent: null });
  });

  it("leaves blanks blank and flags what it cannot read", () => {
    for (const blank of ["", "  ", "n/a", "TBD", "-", "call"]) expect(parsePay(blank)).toEqual({ percent: null, flat: null, bonus: null, warning: null });
    expect(parsePay("ask the manager").warning).toContain("Could not read");
    expect(parsePay("900%").warning).toContain("not a percent");
    expect(parsePay("5")).toMatchObject({ percent: null, flat: null });
  });
});

describe("the bulk load", () => {
  it("splits pasted sheets and CSV files", () => {
    expect(splitLine("a\t b \tc", "\t")).toEqual(["a", "b", "c"]);
    expect(splitLine('"Oak, The",Austin,"say ""hi"""', ",")).toEqual(["Oak, The", "Austin", 'say "hi"']);
  });

  it("reads a pasted sheet with its own column names", () => {
    const text = ["Community\tCity\tCommission\tBonus\tNotes\tLeasing Contact\tEmail", "Oak Park\tSan Antonio\t100%\t$200\tGuest card first\tDana\tdana@example.com", "", "Elm Row\tAustin\t$750 flat\t\t\t\t", "Birch Flats\tEl Paso\t\t\t\t\t"].join("\n");
    const parsed = parseBulkCommissions(text);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows[0]).toMatchObject({ line: 2, name: "Oak Park", city: "San Antonio", market: "san-antonio", percent: 100, flat: null, bonus: 200, notes: "Guest card first", contactName: "Dana", contactEmail: "dana@example.com", warnings: [] });
    expect(parsed.rows[1]).toMatchObject({ line: 4, name: "Elm Row", market: "austin", percent: null, flat: 750 });
    expect(parsed.rows[2].market).toBeNull();
    expect(parsed.rows[2].warnings).toEqual(["Market not recognised: pick one before loading"]);
  });

  it("reads a CSV, uses the default market and tidies the website", () => {
    const parsed = parseBulkCommissions('name,city,percent,website,zip\n"Pine, The",Marble Falls,1.25,pine.example.com,78654-1234\n', { defaultMarket: "austin" });
    expect(parsed.rows[0]).toMatchObject({ name: "Pine, The", market: "austin", percent: 125, websiteUrl: "https://pine.example.com", zip: "78654-1234" });
    expect(parsed.rows[0].warnings).toEqual(['Read "1.25" as 125%']);
  });

  it("needs a community column and a name on every row", () => {
    expect(parseBulkCommissions("city,percent\nAustin,100").errors[0].message).toContain("Community");
    expect(parseBulkCommissions("\n\n").errors[0].message).toContain("Nothing to load");
    const parsed = parseBulkCommissions("community,city\n,Austin\nOak,Austin");
    expect(parsed.errors).toEqual([{ line: 2, message: "No community name on this row." }]);
    expect(parsed.rows.map((row) => row.name)).toEqual(["Oak"]);
  });

  it("keeps the later of two rows for the same community", () => {
    const parsed = parseBulkCommissions("community,city,percent\nThe Oak Apartments,Austin,75\nOak,austin,100");
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({ line: 3, percent: 100 });
    expect(parsed.rows[0].warnings).toContain("Same community as line 2: this row replaces it");
  });

  it("drops a bad email with a warning instead of storing it", () => {
    const parsed = parseBulkCommissions("community,city,percent,email\nOak,Austin,100,not-an-email");
    expect(parsed.rows[0].contactEmail).toBeNull();
    expect(parsed.rows[0].warnings).toContain('"not-an-email" does not look like an email');
  });

  it("plans updates, new drafts and skips against what is on file", () => {
    const existing = [{ handle: "aaaaaaaaaaaaaaaa", name: "The Oak Apartments", city: "Austin" }, { handle: "bbbbbbbbbbbbbbbb", name: "Elm Row", city: "Austin" }, { handle: "cccccccccccccccc", name: "Elm Row", city: "Dallas" }];
    const { rows } = parseBulkCommissions("community,city,percent\nOak,Austin,100\nElm Row,,90\nNew Place,Houston,100\nNowhere Flats,El Paso,100\nOak,,80");
    const plan = planBulk(rows, existing);
    const byName = (name: string, line: number) => plan.find((row) => row.name === name && row.line === line)!;
    expect(byName("Oak", 2)).toMatchObject({ action: "update", matchedHandle: "aaaaaaaaaaaaaaaa", matchedName: "The Oak Apartments" });
    expect(byName("Elm Row", 3)).toMatchObject({ action: "skip", reason: "2 communities share this name: add the city" });
    expect(byName("New Place", 4)).toMatchObject({ action: "create", market: "houston" });
    expect(byName("Nowhere Flats", 5)).toMatchObject({ action: "skip", reason: "New community: needs a city and a market" });
    expect(byName("Oak", 6)).toMatchObject({ action: "update", matchedHandle: "aaaaaaaaaaaaaaaa" });
  });
});

describe("the Follow Up Boss note for an inquiry", () => {
  it("lists what the renter asked for and who it belongs to", () => {
    const note = buildInquiryNote({ communityName: "Oak Park, San Antonio", moveInDate: "2027-02-01", budget: 1500, beds: "2", areas: "Stone Oak", message: "Need a first floor", secondChance: ["broken lease"], locatorName: "Trey Guess", via: "locator-link" });
    expect(note.split("\n")).toEqual([
      "Apartment inquiry (Locator's apartment link: Trey Guess)",
      "Asked about: Oak Park, San Antonio",
      "Move-in: 2027-02-01",
      "Budget: $1,500/mo",
      "Bedrooms: 2",
      "Areas: Stone Oak",
      "Needs: broken lease",
      "Message: Need a first floor",
    ]);
  });

  it("leaves out what was not given", () => {
    expect(buildInquiryNote({ communityName: null, moveInDate: null, budget: null, beds: null, areas: null, message: null, secondChance: [], locatorName: null, via: "page" })).toBe("Apartment inquiry (Apartments page)");
  });
});

describe("the client search in Follow Up Boss", () => {
  const KEY = "test-key-not-real";
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubEnv("FUB_API_KEY", KEY);
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ people: [
      { id: 71, name: "Jane Doe", emails: [{ value: "old@example.com" }, { value: "jane@example.com", isPrimary: true }], phones: [{ value: "210-555-0101" }], assignedUserId: 5, tags: ["VIP"], price: 400000 },
      { id: 72, firstName: "Jay", lastName: "Stone", emails: [], phones: null },
      { name: "No Id" },
    ] }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const calledUrl = () => new URL(String(fetchMock.mock.calls[0][0]));

  it("searches only the locator's own contacts", async () => {
    const result = await searchFubPeople({ query: "  ja ", assignedUserId: "5" });
    expect(result).toEqual({ ok: true, people: [{ id: "71", name: "Jane Doe", email: "jane@example.com", phone: "210-555-0101" }, { id: "72", name: "Jay Stone", email: null, phone: null }] });
    const url = calledUrl();
    expect(url.origin + url.pathname).toBe("https://api.followupboss.com/v1/people");
    expect(url.searchParams.get("name")).toBe("ja");
    expect(url.searchParams.get("assignedUserId")).toBe("5");
    expect(url.searchParams.get("limit")).toBe("8");
  });

  it("searches everyone for a team lead", async () => {
    await searchFubPeople({ query: "ja", assignedUserId: "5", everyone: true });
    expect(calledUrl().searchParams.has("assignedUserId")).toBe(false);
  });

  it("never searches everyone for a locator with no Follow Up Boss user", async () => {
    expect(await searchFubPeople({ query: "ja", assignedUserId: null })).toEqual({ ok: true, people: [] });
    expect(await searchFubPeople({ query: "ja", assignedUserId: "  " })).toEqual({ ok: true, people: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("waits for two letters and rejects a user id that is not a number", async () => {
    expect(await searchFubPeople({ query: "j", assignedUserId: "5" })).toEqual({ ok: true, people: [] });
    expect(await searchFubPeople({ query: "ja", assignedUserId: "5&assignedUserId=9" })).toEqual({ ok: false, error: "Invalid FUB user" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the key out of the address and out of what it returns", async () => {
    const result = await searchFubPeople({ query: "jane", assignedUserId: "5" });
    expect(String(fetchMock.mock.calls[0][0])).not.toContain(KEY);
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(JSON.stringify(result)).not.toContain("VIP");
    expect(JSON.stringify(result)).not.toContain("400000");
  });

  it("reports a failure without the response body", async () => {
    fetchMock.mockResolvedValueOnce(new Response("secret detail", { status: 401 }));
    expect(await searchFubPeople({ query: "jane", assignedUserId: "5" })).toEqual({ ok: false, error: "FUB 401" });
    vi.stubEnv("FUB_API_KEY", "");
    expect(await searchFubPeople({ query: "jane", assignedUserId: "5" })).toEqual({ ok: false, error: "FUB_API_KEY not configured" });
  });

  it("builds a name from first and last when there is no full name", () => {
    expect(presentFubPerson({ id: 1, firstName: "A", lastName: "B" })).toEqual({ id: "1", name: "A B", email: null, phone: null });
    expect(presentFubPerson({ id: 1 })).toBeNull();
  });
});

describe("what a load does to the pay on file", () => {
  const row = (percent: number | null, flat: number | null = null, bonus: number | null = null, payUnreadable = false) => ({ percent, flat, bonus, payUnreadable });

  it("sets pay that is new or different and leaves the same pay alone", () => {
    expect(payChange(null, row(100))).toEqual({ kind: "set", pay: { percent: 100, flat: null, bonus: null, escortPercent: null } });
    expect(payChange({ percent: 75, flat: null, bonus: null }, row(100))).toEqual({ kind: "set", pay: { percent: 100, flat: null, bonus: null, escortPercent: null } });
    expect(payChange({ percent: 100, flat: null, bonus: null }, row(100))).toEqual({ kind: "none" });
    expect(payChange({ percent: 100, flat: null, bonus: 200 }, row(100))).toEqual({ kind: "set", pay: { percent: 100, flat: null, bonus: null, escortPercent: null } });
  });

  it("never clears pay from the paste box", () => {
    expect(payChange({ percent: 100, flat: null, bonus: null }, row(null))).toEqual({ kind: "none" });
  });

  it("clears pay when the sheet's cell was emptied, not when it could not be read", () => {
    expect(payChange({ percent: 100, flat: null, bonus: null }, row(null), { clearBlank: true })).toEqual({ kind: "clear" });
    expect(payChange({ percent: 100, flat: null, bonus: null }, row(null, null, null, true), { clearBlank: true })).toEqual({ kind: "none" });
    expect(payChange({ percent: null, flat: null, bonus: null }, row(null), { clearBlank: true })).toEqual({ kind: "none" });
    expect(payChange(null, row(null), { clearBlank: true })).toEqual({ kind: "none" });
  });

  it("marks a cell it could not read", () => {
    const parsed = parseBulkCommissions("community,city,percent,phone,lat,lng,management\nOak,Austin,ask the manager,512-555-0100,30.27,-97.74,Acme Living\nElm,Austin,,,,,");
    expect(parsed.rows[0]).toMatchObject({ payUnreadable: true, phone: "512-555-0100", lat: "30.27", lng: "-97.74", managementCompany: "Acme Living", contactPhone: null });
    expect(parsed.rows[1]).toMatchObject({ payUnreadable: false, lat: null, lng: null });
  });
});

describe("the commission sheet door", () => {
  it("makes keys whose hash is all that needs storing", () => {
    const { key, keyHash } = newImportKey();
    expect(key).toMatch(/^ldr_apt_[a-f0-9]{64}$/);
    expect(keyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashImportKey(key)).toBe(keyHash);
    expect(keyHash).not.toContain(key.slice(8, 24));
  });

  it("reads the key from the Authorization header only", () => {
    const { key } = newImportKey();
    expect(bearerToken({ headers: { authorization: `Bearer ${key}` } })).toBe(key);
    expect(bearerToken({ headers: { authorization: key } })).toBeNull();
    expect(bearerToken({ headers: { authorization: "Bearer short" } })).toBeNull();
    expect(bearerToken({ headers: {} })).toBeNull();
  });

  it("takes the sheet as CSV text or wrapped in JSON", () => {
    expect(readImportBody("text/csv; charset=utf-8", "community,city\nOak,Austin")).toEqual({ csv: "community,city\nOak,Austin", defaultMarket: null, confirmed: true, makeLive: false, setByName: "Commission sheet" });
    expect(readImportBody("application/json", JSON.stringify({ csv: "community\nOak", defaultMarket: "austin", makeLive: true, confirmed: false, setByName: " Trey Guess (sheet) " }))).toEqual({ csv: "community\nOak", defaultMarket: "austin", confirmed: false, makeLive: true, setByName: "Trey Guess (sheet)" });
    expect(readImportBody("application/json", JSON.stringify({ csv: "community\nOak", defaultMarket: "mars" }))).toMatchObject({ defaultMarket: null });
  });

  it("refuses what it cannot use", () => {
    expect(readImportBody("text/csv", "   ")).toEqual({ error: "empty_body" });
    expect(readImportBody("application/json", "{")).toEqual({ error: "invalid_json" });
    expect(readImportBody("application/json", "{}")).toEqual({ error: "csv_required" });
    expect(readImportBody("application/xml", "<a/>")).toEqual({ error: "content_type_must_be_text_csv_or_application_json" });
  });
});

describe("the team's commission sheet, exactly as it is laid out", () => {
  const HEADER = "Metro,Complex,Pays locators? (Yes/No/Call back),Commission %,Flat fee $,Bonus / special,Contact name,Contact phone / email,Date confirmed,Confirmed by,Notes,Address,City,ZIP,Office phone,Website,Map,Complex ID";
  const sheet = (...rows: string[]) => [HEADER, ...rows].join("\n");

  it("reads every column Trey fills in", () => {
    const parsed = parseBulkCommissions(sheet(
      'San Antonio / New Braunfels,Acadia,Yes,1,,$200,Dana Reyes,"210-555-0144, dana@acadia.example",12/21/2026,Trey Guess,Guest card first,13030 Park Crossing Drive,San Antonio,78217,210-555-0100,acadia.example,Open map,w494999487',
      "San Antonio / New Braunfels,200 Patterson,Call back,,,,,,,,,,,,,,Open map,w172351050",
      "San Antonio / New Braunfels,Ables Place,No,,,,,,12/20/2026,Trey Guess,,3618 Broadway,San Antonio,78209,,,Open map,n7067026118",
      "Austin,Elm Row,Yes,,$750,1 month free look and lease,,512-555-0199,2026-12-19,Trey Guess,,1 Elm St,Austin,78701,,,Open map,w1",
      "DFW,Pine Court,Yes,125%,,$250 bonus on 12+ month leases,,,,,,9 Pine Ct,Plano,75024,,,Open map,w2",
      "San Antonio / New Braunfels,River Mill,Yes,75%,,,,,,,,1 Mill St,New Braunfels,78130,,,Open map,w3",
    ));
    expect(parsed.errors).toEqual([]);
    const [acadia, patterson, ables, elm, pine, mill] = parsed.rows;
    expect(acadia).toMatchObject({ name: "Acadia", market: "san-antonio", paysLocators: "yes", percent: 100, flat: null, bonus: 200, contactName: "Dana Reyes", contactEmail: "dana@acadia.example", contactPhone: "210-555-0144", confirmedOn: "2026-12-21", confirmedBy: "Trey Guess", notes: "Guest card first", address: "13030 Park Crossing Drive", city: "San Antonio", zip: "78217", phone: "210-555-0100", websiteUrl: "https://acadia.example", sourceKey: "w494999487" });
    expect(patterson).toMatchObject({ name: "200 Patterson", market: "san-antonio", paysLocators: "call_back", percent: null, city: null, sourceKey: "w172351050", warnings: [] });
    expect(ables).toMatchObject({ paysLocators: "no", confirmedOn: "2026-12-20", percent: null });
    expect(elm).toMatchObject({ market: "austin", flat: 750, bonus: null, notes: "Bonus / special: 1 month free look and lease", contactPhone: "512-555-0199", contactEmail: null, confirmedOn: "2026-12-19", warnings: [] });
    expect(pine).toMatchObject({ market: "dfw", percent: 125, bonus: 250, notes: "Bonus / special: $250 bonus on 12+ month leases", confirmedOn: null });
    expect(mill).toMatchObject({ market: "new-braunfels", percent: 75 });
  });

  it("matches on the Complex ID even after a rename, and brings in a new row with no city yet", () => {
    const { rows } = parseBulkCommissions(sheet(
      "San Antonio / New Braunfels,Acadia at Park Crossing,Yes,1,,,,,,,,,San Antonio,,,,Open map,w494999487",
      "San Antonio / New Braunfels,200 Patterson,,,,,,,,,,,,,,,Open map,w172351050",
      "San Antonio / New Braunfels,Trey's New Find,Yes,1,,,,,,,,,,,,,,",
    ));
    const plan = planBulk(rows, [{ handle: "aaaaaaaaaaaaaaaa", name: "Acadia", city: "San Antonio", sourceKey: "w494999487" }]);
    expect(plan[0]).toMatchObject({ action: "update", matchedHandle: "aaaaaaaaaaaaaaaa", matchedName: "Acadia" });
    expect(plan[1]).toMatchObject({ action: "create", city: null, market: "san-antonio" });
    expect(plan[2]).toMatchObject({ action: "skip", reason: "New community: needs a city and a market" });
  });

  it("keeps two complexes with the same name apart by their IDs", () => {
    const { rows } = parseBulkCommissions(sheet("Austin,The Oaks,,,,,,,,,,,,,,,Open map,w10", "Austin,The Oaks,,,,,,,,,,,,,,,Open map,w11"));
    expect(rows).toHaveLength(2);
  });

  it("clears pay when the complex said No, whatever else the row says", () => {
    expect(payChange({ percent: 100, flat: null, bonus: null }, { percent: 100, flat: null, bonus: null, payUnreadable: false, paysLocators: "no" })).toEqual({ kind: "clear" });
    expect(payChange(null, { percent: 100, flat: null, bonus: null, payUnreadable: false, paysLocators: "no" })).toEqual({ kind: "none" });
    expect(payChange({ percent: 100, flat: null, bonus: null }, { percent: null, flat: null, bonus: null, payUnreadable: false, paysLocators: "call_back" })).toEqual({ kind: "none" });
  });

  it("reads the answers and dates people actually type", () => {
    expect(["Yes", "y", "NO", "Call back", "callback", "follow up", "", "sometimes"].map(parsePaysLocators)).toEqual(["yes", "yes", "no", "call_back", "call_back", "call_back", null, null]);
    expect(["12/21/2026", "1/5/27", "2026-12-21", "13/40/2026", "Dec 21", ""].map(parseSheetDate)).toEqual(["2026-12-21", "2027-01-05", "2026-12-21", null, null, null]);
    expect(["San Antonio / New Braunfels", "Austin", "DFW", "Dallas-Fort Worth", "Houston", "HTX", "El Paso", ""].map(marketForMetro)).toEqual(["san-antonio", "austin", "dfw", "dfw", "houston", "houston", null, null]);
  });

  it("flags pay confirmed more than 30 days ago, or never dated", () => {
    const now = new Date("2026-12-21T18:00:00Z");
    expect(payIsStale("2026-12-01", now)).toBe(false);
    expect(payIsStale("2026-11-20", now)).toBe(true);
    expect(payIsStale(null, now)).toBe(true);
    expect(payIsStale("soon", now)).toBe(true);
  });
});

describe("client lists", () => {
  const A = "a".repeat(16);
  const B = "b".repeat(16);
  const C = "c".repeat(16);

  it("cleans stored handle lists", () => {
    expect(parseHandles(JSON.stringify([A, B, A, "nope", 7]))).toEqual([A, B]);
    expect(parseHandles("not json")).toEqual([]);
    expect(parseHandles(null)).toEqual([]);
    expect(parseHandles(JSON.stringify({ a: 1 }))).toEqual([]);
  });

  it("lets a client love only what is on their list, and take it back", () => {
    const picks = JSON.stringify([A, B]);
    expect(toggleLoved(null, picks, A, true)).toEqual({ loved: [A], changed: true });
    expect(toggleLoved(JSON.stringify([A]), picks, A, true)).toEqual({ loved: [A], changed: false });
    expect(toggleLoved(JSON.stringify([A]), picks, B, true)).toEqual({ loved: [A, B], changed: true });
    expect(toggleLoved(JSON.stringify([A, B]), picks, A, false)).toEqual({ loved: [B], changed: true });
    expect(toggleLoved(null, picks, C, true)).toEqual({ loved: [], changed: false });
  });

  it("writes the text a locator sends, with no pay in it", () => {
    const text = listTextMessage({ clientName: "Jane Doe", locatorFirstName: "Trey", url: "https://lifestyledesignrealty.com/apartments?list=x", count: 3 });
    expect(text).toBe("Hi Jane, it's Trey with Lifestyle Design Realty. I picked 3 apartments for you. Tap the heart on the ones you like and I'll set up tours: https://lifestyledesignrealty.com/apartments?list=x");
    expect(listTextMessage({ clientName: " ", locatorFirstName: "Trey", url: "u", count: 1 })).toContain("Hi there, it's Trey with Lifestyle Design Realty. I picked an apartment for you.");
    expect(text).not.toMatch(/commission|%|\$/i);
    expect(listPath("abc")).toBe("/apartments?list=abc");
  });
});

describe("the sheet as it is now: escort pay and eight second-chance columns", () => {
  const header = "Metro,Complex,Pays locators?,Commission %,Escort %,Flat fee $,Bonus / special,Contact name,Contact phone / email,Date confirmed,Confirmed by,Notes,Broken lease OK?,Past eviction OK?,Low credit OK?,Income-restricted?,Felony OK?,Misdemeanor OK?,Foreclosure OK?,Bankruptcy OK?,Address,City,ZIP,Office phone,Website,Map,Complex ID";

  it("reads send and escort pay and all eight Yes/No columns", () => {
    const parsed = parseBulkCommissions([header, "Austin,Elm Row,Yes,100%,125%,,,,,,,,Yes,No,,Yes,No,Yes,,Yes,1 Elm St,Austin,78701,,,Open map,w1", "Austin,Oak,,,,,,,,,,,,,,,,,,,2 Oak St,Austin,78701,,,Open map,w2"].join("\n"));
    expect(parsed.rows[0]).toMatchObject({ percent: 100, escortPercent: 125, acceptsBrokenLease: true, acceptsEviction: false, acceptsLowCredit: null, incomeRestricted: true, acceptsFelony: false, acceptsMisdemeanor: true, acceptsForeclosure: null, acceptsBankruptcy: true, address: "1 Elm St", city: "Austin", sourceKey: "w1" });
    expect(parsed.rows[1]).toMatchObject({ percent: null, escortPercent: null, acceptsFelony: null, acceptsBankruptcy: null, sourceKey: "w2" });
  });

  it("treats a change in escort pay alone as a change, and escort-only pay as pay", () => {
    const row = (percent: number | null, escortPercent: number | null) => ({ percent, escortPercent, flat: null, bonus: null, payUnreadable: false });
    expect(payChange({ percent: 100, flat: null, bonus: null, escortPercent: null }, row(100, 125))).toEqual({ kind: "set", pay: { percent: 100, flat: null, bonus: null, escortPercent: 125 } });
    expect(payChange({ percent: 100, flat: null, bonus: null, escortPercent: 125 }, row(100, 125))).toEqual({ kind: "none" });
    expect(payChange(null, row(null, 50))).toEqual({ kind: "set", pay: { percent: null, flat: null, bonus: null, escortPercent: 50 } });
    expect(payChange({ percent: null, flat: null, bonus: null, escortPercent: 50 }, row(null, null), { clearBlank: true })).toEqual({ kind: "clear" });
    expect(payOnFile({ commissionPercent: null, commissionFlat: null, commissionEscortPercent: 50 })).toBe(true);
  });
});

describe("the sheet's second-chance columns", () => {
  it("reads Yes, No and blank from the four columns as the sheet names them", () => {
    const header = "Metro,Complex,Pays locators?,Commission %,Flat fee $,Bonus / special,Contact name,Contact phone / email,Date confirmed,Confirmed by,Notes,Broken lease OK?,Past eviction OK?,Low credit OK?,Income-restricted?,Address,City,ZIP,Office phone,Website,Map,Complex ID";
    const parsed = parseBulkCommissions([header, "Austin,Elm Row,Yes,1,,,,,,,,Yes,No,,Yes,1 Elm St,Austin,78701,,,Open map,w1", "Austin,Oak,,,,,,,,,,,,,,2 Oak St,Austin,78701,,,Open map,w2"].join("\n"));
    expect(parsed.rows[0]).toMatchObject({ acceptsBrokenLease: true, acceptsEviction: false, acceptsLowCredit: null, incomeRestricted: true, address: "1 Elm St", city: "Austin", sourceKey: "w1", percent: 100 });
    expect(parsed.rows[1]).toMatchObject({ acceptsBrokenLease: null, acceptsEviction: null, acceptsLowCredit: null, incomeRestricted: null, sourceKey: "w2" });
  });
});

describe("sheet rows with line breaks and specials (Dec 23 2026 live load)", () => {
  it("keeps a row whole when a quoted cell holds line breaks", () => {
    const text = ['Complex,City,Commission %,Notes,Website', 'Oak Park,San Antonio,100%,"Guest card first', 'Ask for Dana', '', 'Tours by appointment",https://oakpark.example', 'Elm Row,Austin,75%,,'].join("\n");
    expect(splitRecords(text, ",").map((record) => record.line)).toEqual([1, 2, 6]);
    const parsed = parseBulkCommissions(text);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({ line: 2, name: "Oak Park", percent: 100, notes: "Guest card first | Ask for Dana | Tours by appointment", websiteUrl: "https://oakpark.example" });
    expect(parsed.rows[1]).toMatchObject({ line: 6, name: "Elm Row", city: "Austin", percent: 75 });
  });

  it("does the same for rows pasted from the sheet with tabs", () => {
    const text = ['Complex\tCity\tCommission\tNotes', 'Oak Park\tSan Antonio\t100%\t"Says ""call first""', 'second line"', 'Elm Row\tAustin\t75%\t'].join("\n");
    const parsed = parseBulkCommissions(text);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({ name: "Oak Park", notes: 'Says "call first" | second line' });
    expect(parsed.rows[1]).toMatchObject({ line: 4, name: "Elm Row" });
  });

  it("leaves a quote that never closes as plain text", () => {
    const text = ['Complex\tCity\tCommission\tNotes', '"The Oaks" Apartments\tSan Antonio\t100%\t6" pipe', 'Elm Row\tAustin\t75%\t'].join("\n");
    const parsed = parseBulkCommissions(text);
    expect(parsed.rows.map((row) => row.name)).toEqual(['"The Oaks" Apartments', "Elm Row"]);
    expect(splitRecords('a,"b\nc', ",")).toEqual([{ line: 1, text: 'a,"b' }, { line: 2, text: "c" }]);
  });

  it("reads money in the bonus cell as the locator's bonus only when it is one", () => {
    expect(bonusFromCell("$200")).toBe(200);
    expect(bonusFromCell("200")).toBe(200);
    expect(bonusFromCell("$250 bonus on 12+ month leases")).toBe(250);
    expect(bonusFromCell("$1,000 locator bonus | 6 weeks free")).toBe(1000);
    expect(bonusFromCell("Bonus: $300 through January")).toBe(300);
    expect(bonusFromCell("$500 off first month")).toBeNull();
    expect(bonusFromCell("1 month free | $99 deposit")).toBeNull();
    expect(bonusFromCell("$2 application fee special")).toBeNull();
    expect(bonusFromCell("1 month free look and lease")).toBeNull();
    expect(bonusFromCell("")).toBeNull();
    const parsed = parseBulkCommissions(["Complex,City,Commission %,Bonus / special", "Oak Park,San Antonio,100%,$500 off first month", "Elm Row,Austin,100%,$200 locator bonus | 6 weeks free"].join("\n"));
    expect(parsed.rows[0]).toMatchObject({ bonus: null, notes: "Bonus / special: $500 off first month" });
    expect(parsed.rows[1]).toMatchObject({ bonus: 200, notes: "Bonus / special: $200 locator bonus | 6 weeks free" });
  });
});
