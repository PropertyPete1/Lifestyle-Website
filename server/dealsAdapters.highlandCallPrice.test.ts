import { describe, expect, it, vi } from "vitest";
import { loadOfficialDeals, type CommunitySourceConfig, type HtmlFetcher } from "./dealsAdapters";
import { highlandCallForPrice } from "./dealsAdapters.highland";

/**
 * December 2026: a Highland community page showed "CALL" in a home card's
 * price line instead of a figure, and the whole community was held
 * ("unlabelled_home_status"). The builder's own "CALL" means the home is for
 * sale with no published price; anything else unreadable still holds.
 * The page below is invented, built from the live card markup.
 */
const NOW = new Date("2026-12-12T12:00:00Z");
const COMMUNITY = "https://www.highlandhomes.com/san-antonio/fixtureville/fixture-meadows";

const card = (lot: string, street: string, price: string, tag: string) => `
<a class="home-card columns algolia-track-view" href="/san-antonio/fixtureville/fixture-meadows/${lot}" id="spec${lot}">
  <div class="home-image columns small-12">
    <span class="home-tag absolute text-white completed-home">${tag}</span>
    <img src="https://media.hhomesltd.com/images/1/fixture_700x400.jpg" alt="Fixture Plan">
  </div>
  <div class="home-detail">
    <div class="home-price"> ${price} </div>
    <div class="home-plan">Fixture Plan</div>
    <div class="home-address">${street}, Fixtureville, TX</div>
    <div class="interior-detail row">
      <div class="home-bedrooms columns small-2"> 4 bds </div>
      <div class="home-baths columns small-2"> 3/1 ba </div>
      <div class="home-garages columns small-2"> 2 gar </div>
      <div class="home-stories columns small-3"> 2 story </div>
      <div class="home-squarefootage columns small-3 end"> 2,500 sf </div>
    </div>
  </div>
</a>`;

const page = (secondPrice: string) => `<html><head><title>Fixture Meadows New Home Community</title></head><body>
<h1 class="hero"><strong>Fixture Meadows</strong></h1>
<p class="secondLine">Fixtureville, TX 78000</p>
<div class="wrapper">
  <h2 class="display_name"><a href="/san-antonio/fixtureville/fixture-meadows/50ft-lots/section">50ft. lots</a></h2>
  <div class="overview-2x2-square-item"><span class="number">2</span><span class="label">Quick Move-in</span></div>
  ${card("900-001", "100 Fixture Lane", "$450,000", "Complete &amp; Move-in Ready!")}
  ${card("900-002", "102 Fixture Lane", secondPrice, "Complete &amp; Move-in Ready!")}
</div>
</body></html>`;

const config: CommunitySourceConfig = { builder: "Highland Homes", sourceUrl: COMMUNITY, privateCommunityName: "Fixture Meadows", scrubList: ["Fixture Meadows", "Fixture Lane", "Fixtureville"] };
const fetcherFor = (html: string) => vi.fn(async (input: string) => input === COMMUNITY
  ? new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } })
  : new Response("not found", { status: 404, headers: { "content-type": "text/html" } })) as unknown as HtmlFetcher;

describe("Highland Homes reader: a card whose price line says CALL", () => {
  it("recognises only the builder's call wording", () => {
    for (const text of ["CALL", " Call ", "Call for pricing", "Call for Price", "call for information."]) expect(highlandCallForPrice(text)).toBe(true);
    for (const text of [null, "", "$", "Call 512-555-0100", "Coming soon", "Calling all buyers"]) expect(highlandCallForPrice(text)).toBe(false);
  });

  it("keeps a CALL home for sale with no price instead of holding the community", async () => {
    const result = await loadOfficialDeals(config, { fetcher: fetcherFor(page("CALL")), now: () => NOW });
    expect(result.holdReasons).toEqual([]);
    expect(result.private.homes.map((home) => [home.privateName, home.status, home.price])).toEqual([
      ["100 Fixture Lane", "Quick Move-In (Move-In Ready)", 450_000],
      ["102 Fixture Lane", "Quick Move-In (Move-In Ready)", null],
    ]);
    for (const secret of ["Fixture Meadows", "Fixture Lane", "Fixtureville"]) expect(JSON.stringify(result.public)).not.toContain(secret);
  });

  it("still leaves the card with no status when the price line is blank or unreadable (a partial signal is not a price), so the sync holds the run", async () => {
    for (const unreadable of ["", "$", "Call 512-555-0100"]) {
      const result = await loadOfficialDeals(config, { fetcher: fetcherFor(page(unreadable)), now: () => NOW });
      const second = result.private.homes.find((home) => home.privateName === "102 Fixture Lane");
      expect(second?.status).toBeNull();
      // dealsSync holds the whole community (unlabelled_home_status) whenever any home's status is null.
      expect(result.private.homes.some((home) => home.status === null)).toBe(true);
    }
  });
});
