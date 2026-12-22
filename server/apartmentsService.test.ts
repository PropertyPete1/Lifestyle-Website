import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildInquiryNote, marketForCity, matchKey, newHandle, newToken, parseBulkCommissions, parsePay, payOnFile, shownToRenters, sortByPay, splitLine } from "./apartmentsService";
import { planBulk } from "./apartmentsRouter";
import { presentFubPerson, searchFubPeople } from "./fub";

describe("which communities are shown", () => {
  it("needs pay on file", () => {
    expect(payOnFile({ commissionPercent: 100, commissionFlat: null })).toBe(true);
    expect(payOnFile({ commissionPercent: null, commissionFlat: 500 })).toBe(true);
    expect(payOnFile({ commissionPercent: null, commissionFlat: null })).toBe(false);
    expect(payOnFile({ commissionPercent: 0, commissionFlat: 0 })).toBe(false);
  });

  it("shows a renter only live communities that pay", () => {
    expect(shownToRenters({ status: "live", commissionPercent: 100, commissionFlat: null })).toBe(true);
    expect(shownToRenters({ status: "live", commissionPercent: null, commissionFlat: null })).toBe(false);
    expect(shownToRenters({ status: "draft", commissionPercent: 100, commissionFlat: null })).toBe(false);
    expect(shownToRenters({ status: "paused", commissionPercent: 100, commissionFlat: null })).toBe(false);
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
    expect(parsed.rows[2].warnings).toEqual(["Market not recognised: pick one before loading", "No pay on this row: it stays a draft and is not shown"]);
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
