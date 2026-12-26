import { describe, expect, it } from "vitest";
import { SITE_USER_AGENT, availabilityFromText, decodeEntities, findEmbeddedFloorplans, findFloorplans, findPages, findPhotos, findSpecial, isPrivateAddress, jsonLdObjects, mergeReadings, photoKind, photoShapeOk, rangesFromFloorplans, readPage, robotsAllows, safeSiteUrl, sameSite, visibleText } from "./apartmentsSiteParse";

// Made-up pages in the shapes apartment sites commonly use. No real community's page is stored here.
const HOME = `<!doctype html><html><head>
<title>Elm Row Apartments</title>
<meta property="og:image" content="https://www.elmrow-sample.com/media/hero-exterior.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"ApartmentComplex","name":"Elm Row","image":["https://cdn.sample-photos.com/elmrow/building-front.jpg","https://cdn.sample-photos.com/elmrow/pool-deck.jpg"],
"containsPlace":[{"@type":"Apartment","name":"The Aspen","numberOfBedrooms":1,"numberOfBathroomsTotal":1,"floorSize":{"@type":"QuantitativeValue","value":"652","unitCode":"FTK"},"offers":{"@type":"Offer","price":"1245","availabilityStarts":"2027-01-10"}},
{"@type":"Apartment","name":"The Birch","numberOfBedrooms":2,"numberOfBathroomsTotal":2.5,"floorSize":{"value":1104},"offers":{"@type":"AggregateOffer","lowPrice":1650,"highPrice":1820}},
{"@type":"Apartment","name":"The Birch","numberOfBedrooms":2,"numberOfBathroomsTotal":2.5,"floorSize":{"value":1104}}]}</script>
<script type="application/ld+json">{ this is broken json </script>
<style>.promo{color:red}</style></head><body>
<nav><a href="/floor-plans/">Floor Plans</a> <a href="/gallery?utm=x">Photo Gallery</a> <a href="https://www.elmrow-sample.com/specials">Specials</a> <a href="/floorplans/aspen">Aspen</a>
<a href="https://other-site-sample.com/gallery">Partner</a> <a href="mailto:hi@elmrow-sample.com">Email</a> <a href="/brochure.pdf">Brochure</a> <a href="#top">Top</a></nav>
<div class="promo">Now leasing! Look &amp; Lease and get 6 weeks free on select homes. Restrictions apply.</div>
<img src="/media/logo-white.png" alt="Elm Row logo" width="220" height="60">
<img src="/media/kitchen-model.jpg" alt="Model kitchen with quartz counters" width="1600" height="1067">
<img data-src="/media/lazy-clubhouse.jpg" alt="Clubhouse lounge">
<img srcset="/media/gym-480.jpg 480w, /media/gym-1600.jpg 1600w, /media/gym-800.jpg 800w" alt="Fitness center">
<img src="/media/floorplan-aspen.png" alt="Aspen floor plan">
<img src="/media/tiny-thumb.jpg" width="120" height="80" alt="Pool">
<img src="/media/equal-housing.png" alt="Equal Housing Opportunity">
<img src="data:image/gif;base64,R0lGOD" alt="spacer">
<img src="http://insecure-sample.com/photo.jpg" alt="Exterior">
<img src="/media/icons/pets.svg" alt="Pets">
<p>Pet policy: two pets per home.</p></body></html>`;

describe("which addresses our server may visit", () => {
  it("takes a plain https community site and nothing else", () => {
    expect(safeSiteUrl("https://www.elmrow-sample.com/floor-plans#top")?.toString()).toBe("https://www.elmrow-sample.com/floor-plans");
    expect(safeSiteUrl("/gallery", "https://www.elmrow-sample.com/")?.toString()).toBe("https://www.elmrow-sample.com/gallery");
    for (const bad of ["http://www.elmrow-sample.com", "https://user:pw@elmrow-sample.com", "https://elmrow-sample.com:8443/", "https://localhost/", "https://127.0.0.1/", "https://10.0.0.5/", "https://[::1]/", "https://intranet/", "https://files.internal/", "https://db.local/", "ftp://elmrow-sample.com", "javascript:alert(1)", "", null]) expect(safeSiteUrl(bad)).toBeNull();
  });

  it("knows private and loopback addresses, v4 and v6", () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "[::1]"]) expect(isPrivateAddress(address)).toBe(true);
    for (const address of ["8.8.8.8", "172.15.0.1", "172.32.0.1", "100.63.0.1", "2606:4700::1111", "::ffff:8.8.8.8"]) expect(isPrivateAddress(address)).toBe(false);
  });

  it("treats www and bare names as one site", () => {
    expect(sameSite(new URL("https://www.elmrow-sample.com/a"), new URL("https://elmrow-sample.com/b"))).toBe(true);
    expect(sameSite(new URL("https://elmrow-sample.com"), new URL("https://cdn.elmrow-sample.com"))).toBe(false);
  });
});

describe("robots.txt", () => {
  const robots = `# sample\nUser-agent: *\nDisallow: /admin/\nDisallow: /search\nAllow: /search/apartments\nDisallow: /*.pdf$\n\nUser-agent: BadBot\nDisallow: /\n`;
  it("follows the rules for everyone when our bot is not named", () => {
    expect(robotsAllows(robots, "/floor-plans")).toBe(true);
    expect(robotsAllows(robots, "/admin/login")).toBe(false);
    expect(robotsAllows(robots, "/search?q=1")).toBe(false);
    expect(robotsAllows(robots, "/search/apartments")).toBe(true);
    expect(robotsAllows(robots, "/files/brochure.pdf")).toBe(false);
    expect(robotsAllows(robots, "/files/brochure.pdf.html")).toBe(true);
  });

  it("uses our own group when a site names our bot, and allows when there is no file", () => {
    expect(robotsAllows(`User-agent: *\nAllow: /\n\nUser-agent: LifestyleDesignRealtyBot\nDisallow: /`, "/gallery")).toBe(false);
    expect(robotsAllows(`User-agent: *\nDisallow: /\n\nUser-agent: lifestyledesignrealtybot\nDisallow:`, "/gallery")).toBe(true);
    expect(robotsAllows(`User-agent: *\nDisallow: /`, "/")).toBe(false);
    expect(robotsAllows(`User-agent: Googlebot\nUser-agent: *\nDisallow: /private`, "/private/x")).toBe(false);
    expect(robotsAllows(null, "/anything")).toBe(true);
    expect(robotsAllows("", "/anything")).toBe(true);
    expect(SITE_USER_AGENT).toContain("LifestyleDesignRealtyBot");
  });
});

describe("reading a page", () => {
  it("decodes entities and keeps only what a visitor reads", () => {
    expect(decodeEntities("Look &amp; Lease &#8211; 6&nbsp;weeks &#x41;")).toBe("Look & Lease – 6 weeks A");
    const text = visibleText(HOME);
    expect(text).toContain("Look & Lease and get 6 weeks free on select homes.");
    expect(text).not.toContain("color:red");
    expect(text).not.toContain("schema.org");
  });

  it("reads structured data and skips a broken block", () => {
    const objects = jsonLdObjects(HOME);
    expect(objects.filter((object) => object["@type"] === "Apartment")).toHaveLength(3);
    expect(jsonLdObjects("<p>none</p>")).toEqual([]);
  });

  it("finds floor plans with beds, baths, size, rent and move-in, without repeats", () => {
    expect(findFloorplans(HOME)).toEqual([
      { name: "The Aspen", beds: 1, baths: "1", sqft: 652, rentMin: 1245, rentMax: null, availableFrom: "2027-01-10", availableCount: null, availableNow: false },
      { name: "The Birch", beds: 2, baths: "2.5", sqft: 1104, rentMin: 1650, rentMax: 1820, availableFrom: null, availableCount: null, availableNow: false },
    ]);
  });

  it("falls back to plain lines when there is no structured data", () => {
    const html = `<ul><li>A1 | 1 Bed | 1 Bath | 650 Sq Ft | Starting at $1,200</li><li>Studio &middot; 1 Bath &middot; 480 sq. ft. &middot; $995 - $1,050</li><li>B2: 2 Bedrooms, 2 Baths, 1,010 SF</li><li>3 Beds 2 Baths</li><li>Call 210-555-0100 about 2 bed 2 bath homes from $99 deposit</li></ul>`;
    expect(findFloorplans(html)).toEqual([
      { name: "A1", beds: 1, baths: "1", sqft: 650, rentMin: 1200, rentMax: null, availableFrom: null, availableCount: null, availableNow: false },
      { name: "Studio", beds: 0, baths: "1", sqft: 480, rentMin: 995, rentMax: 1050, availableFrom: null, availableCount: null, availableNow: false },
      { name: "B2", beds: 2, baths: "2", sqft: 1010, rentMin: null, rentMax: null, availableFrom: null, availableCount: null, availableNow: false },
    ]);
  });

  it("ignores numbers that cannot be a real rent, size or bedroom count", () => {
    const html = `<script type="application/ld+json">[{"@type":"Apartment","name":"Odd","numberOfBedrooms":14,"offers":{"price":5}},{"@type":"Apartment","name":"Loft","numberOfBedrooms":0,"floorSize":{"value":90000},"offers":{"price":"999999"}}]</script>`;
    expect(findFloorplans(html)).toEqual([{ name: "Loft", beds: 0, baths: null, sqft: null, rentMin: null, rentMax: null, availableFrom: null, availableCount: null, availableNow: false }]);
  });

  it("finds the special in the community's own words", () => {
    expect(findSpecial(HOME)).toBe("Look & Lease and get 6 weeks free on select homes.");
    expect(findSpecial("<p>Welcome home.</p><h2>Move-in special</h2><p>Apply today and receive $500 off your first month!</p>")).toBe("Apply today and receive $500 off your first month!");
    expect(findSpecial("<p>Waived application fee this week.</p>")).toBe("Waived application fee this week.");
    expect(findSpecial("<p>Spacious homes with free parking and a free spirit.</p>")).toBeNull();
    expect(findSpecial(`<p>${"Two months free ".repeat(40)}</p>`)).toBeNull();
  });

  it("finds real photos, leads with the building, and leaves out logos, icons, drawings and thumbnails", () => {
    const photos = findPhotos(HOME, "https://www.elmrow-sample.com/");
    expect(photos.map((photo) => [photo.kind, photo.url])).toEqual([
      ["exterior", "https://cdn.sample-photos.com/elmrow/building-front.jpg"],
      ["exterior", "https://www.elmrow-sample.com/media/hero-exterior.jpg"],
      ["amenity", "https://cdn.sample-photos.com/elmrow/pool-deck.jpg"],
      ["amenity", "https://www.elmrow-sample.com/media/lazy-clubhouse.jpg"],
      ["amenity", "https://www.elmrow-sample.com/media/gym-1600.jpg"],
      ["interior", "https://www.elmrow-sample.com/media/kitchen-model.jpg"],
    ]);
    expect(photos.find((photo) => photo.kind === "interior")?.caption).toBe("Model kitchen with quartz counters");
  });

  it("sorts a photo by what its name or caption says", () => {
    expect(photoKind("/img/aerial-view.jpg")).toBe("exterior");
    expect(photoKind("resort-style pool")).toBe("amenity");
    expect(photoKind("primary bedroom")).toBe("interior");
    expect(photoKind("/img/0042.jpg")).toBe("other");
  });

  it("keeps only pictures big enough and shaped like a photo", () => {
    expect(photoShapeOk(1600, 1067)).toBe(true);
    expect(photoShapeOk(1200, 1500)).toBe(true);
    expect(photoShapeOk(640, 480)).toBe(false);
    expect(photoShapeOk(2400, 500)).toBe(false);
    expect(photoShapeOk(800, 2400)).toBe(false);
    expect(photoShapeOk(null, 900)).toBe(false);
  });

  it("picks one floor plan page, one gallery and one specials page on the same site", () => {
    expect(findPages(HOME, "https://www.elmrow-sample.com/")).toEqual(["https://www.elmrow-sample.com/floor-plans/", "https://www.elmrow-sample.com/gallery", "https://www.elmrow-sample.com/specials"]);
    expect(findPages(`<a href="/">Home</a><a href="/contact">Contact</a>`, "https://www.elmrow-sample.com/")).toEqual([]);
    expect(findPages(HOME, "http://not-safe-sample.com/")).toEqual([]);
  });
});

describe("openings", () => {
  it("reads how many are open, from when, now, or none, from one line of a page", () => {
    expect(availabilityFromText("A1 | 1 Bed | 1 Bath | 650 Sq Ft | $1,200 | 3 Available")).toEqual({ availableCount: 3, availableFrom: null, availableNow: false });
    expect(availabilityFromText("A1 1 Bed 1 Bath $1,200 Available Now")).toEqual({ availableCount: null, availableFrom: null, availableNow: true });
    expect(availabilityFromText("B2 2 Bed 2 Bath $1,650 Available 1/15/2027")).toEqual({ availableCount: null, availableFrom: "2027-01-15", availableNow: false });
    expect(availabilityFromText("B2 2 Bed 2 Bath $1,650 Available Jan 5", 2027)).toEqual({ availableCount: null, availableFrom: "2027-01-05", availableNow: false });
    expect(availabilityFromText("B2 2 Bed 2 Bath Available February 3rd, 2027 · 2 units available")).toEqual({ availableCount: 2, availableFrom: "2027-02-03", availableNow: false });
    expect(availabilityFromText("C1 3 Bed 2 Bath 1,300 Sq Ft Call for pricing")).toEqual({ availableCount: null, availableFrom: null, availableNow: false });
  });

  it("takes waitlist, sold out and not available as none open, whatever else the line says", () => {
    for (const line of ["Studio 1 Bath $995 Join our Waitlist", "A1 1 Bed 1 Bath Sold Out", "A1 1 Bed 1 Bath $1,200 Not Available", "A1 1 Bed 1 Bath Currently Unavailable · was 3 available", "A1 1 Bed 1 Bath Fully Leased", "A1 1 Bed 1 Bath 0 Available"]) {
      expect(availabilityFromText(line), line).toEqual({ availableCount: 0, availableFrom: null, availableNow: false });
    }
  });

  it("never reads a rent or a size as a count of open units", () => {
    expect(availabilityFromText("A1 1 Bed 1 Bath $1,200 Available Now").availableCount).toBeNull();
    expect(availabilityFromText("A1 1 Bed 1 Bath 650 Available").availableCount).toBeNull();
    expect(availabilityFromText("A1 1 Bed 1 Bath $200 available credit").availableCount).toBeNull();
    expect(availabilityFromText("A1 1 Bed 1 Bath Available 13/45/2027").availableFrom).toBeNull();
  });

  it("reads openings from plain lines and from structured data", () => {
    const html = `<ul><li>A1 | 1 Bed | 1 Bath | 650 Sq Ft | $1,200 | 2 Available</li><li>B2 | 2 Bed | 2 Bath | 1,010 Sq Ft | $1,650 | Waitlist</li><li>C1 | 3 Bed | 2 Bath | 1,300 Sq Ft | $2,100 | Available Now</li></ul>`;
    expect(findFloorplans(html).map((plan) => [plan.name, plan.availableCount, plan.availableNow])).toEqual([["A1", 2, false], ["B2", 0, false], ["C1", null, true]]);
    const structured = `<script type="application/ld+json">{"@type":"ApartmentComplex","containsPlace":[
      {"@type":"Apartment","name":"Open","numberOfBedrooms":1,"offers":{"@type":"Offer","price":"1200","availability":"https://schema.org/InStock","inventoryLevel":{"@type":"QuantitativeValue","value":4}}},
      {"@type":"Apartment","name":"Gone","numberOfBedrooms":2,"offers":{"@type":"Offer","price":"1600","availability":"https://schema.org/SoldOut"}},
      {"@type":"Apartment","name":"Silent","numberOfBedrooms":3,"offers":{"@type":"Offer","price":"2100"}}]}</script>`;
    expect(findFloorplans(structured).map((plan) => [plan.name, plan.availableCount, plan.availableNow])).toEqual([["Open", 4, true], ["Gone", 0, false], ["Silent", null, false]]);
  });

  it("fills in openings from the floor plans page when the home page named the plan without them", () => {
    const plan = { name: "A1", beds: 1, baths: "1", sqft: 650, rentMin: null, rentMax: null, availableFrom: null, availableCount: null, availableNow: false };
    const merged = mergeReadings([
      { floorplans: [plan], photos: [], special: null },
      { floorplans: [{ ...plan, rentMin: 1200, rentMax: 1300, availableCount: 2, availableFrom: "2027-01-15" }], photos: [], special: null },
    ]);
    expect(merged.floorplans).toEqual([{ ...plan, rentMin: 1200, rentMax: 1300, availableCount: 2, availableFrom: "2027-01-15" }]);
    const kept = mergeReadings([
      { floorplans: [{ ...plan, rentMin: 1100, availableCount: 0 }], photos: [], special: null },
      { floorplans: [{ ...plan, rentMin: 1200, rentMax: 1300, availableCount: 2 }], photos: [], special: null },
    ]);
    expect(kept.floorplans[0]).toMatchObject({ rentMin: 1100, rentMax: null, availableCount: 0 });
  });
});

describe("a whole visit", () => {
  it("merges pages without repeats and builds the community's ranges", () => {
    const home = readPage(HOME, "https://www.elmrow-sample.com/");
    const gallery = readPage(`<img src="/media/kitchen-model.jpg?w=800" alt="Kitchen"><img src="/media/street-front.jpg" alt="Front entrance at dusk"><p>One month free on 13 month leases.</p>`, "https://www.elmrow-sample.com/gallery");
    const merged = mergeReadings([home, gallery]);
    expect(merged.special).toBe("Look & Lease and get 6 weeks free on select homes.");
    expect(merged.floorplans).toHaveLength(2);
    expect(merged.photos).toHaveLength(7);
    expect(merged.photos.slice(0, 3).every((photo) => photo.kind === "exterior")).toBe(true);
    expect(rangesFromFloorplans(merged.floorplans)).toEqual({ bedsMin: 1, bedsMax: 2, rentMin: 1245, rentMax: 1820, sqftMin: 652, sqftMax: 1104 });
    expect(rangesFromFloorplans([])).toEqual({ bedsMin: null, bedsMax: null, rentMin: null, rentMax: null, sqftMin: null, sqftMax: null });
    expect(mergeReadings([])).toEqual({ floorplans: [], photos: [], special: null });
  });
});

describe("floor plans kept in the page's own data", () => {
  const NOW = Date.UTC(2026, 11, 26, 18);
  const unit = (title: string, beds: number, sqft: number, low: number, high: number, opens: number, display: string, count = 2) =>
    `{"type":"unit","apartment_number":"0${sqft}","availability_count":${count},"floorplan_id":6,"floorplan_title":"${title}","title":"#01","bedrooms":"${beds}","bathrooms":"${beds}","square_feet":"${sqft}","rent_min":"${low}","rent_max":"${high}","price":"$${low}","price_entity":{"date":"2025-09-22","priceLow":${low}},"available_date":"${opens}","available_display":"${display}"}`;

  it("reads a list of open units: lowest and highest rent, how many, and that one is open now", () => {
    const html = `<script>var data = {"units":[${unit("1A", 1, 769, 1404, 1404, 1758517200, "Available Now")},${unit("1A", 1, 769, 1554, 1554, 1758517200, "Available Now")},${unit("2B", 2, 1140, 1704, 1750, 1801526400, "Available Feb 2", 1)}]};</script>`;
    const plans = findEmbeddedFloorplans(html, NOW);
    expect(plans).toEqual([
      { name: "1A", beds: 1, baths: "1", sqft: 769, rentMin: 1404, rentMax: 1554, availableFrom: null, availableCount: 2, availableNow: true },
      { name: "2B", beds: 2, baths: "2", sqft: 1140, rentMin: 1704, rentMax: 1750, availableFrom: "2027-02-02", availableCount: 1, availableNow: false },
    ]);
  });

  it("takes the site's own count when it lists fewer units than it says are open", () => {
    const [plan] = findEmbeddedFloorplans(`<script>{"units":[${unit("A1", 1, 604, 1036, 1036, 1758517200, "Available Now", 16)}]}</script>`, NOW);
    expect(plan.availableCount).toBe(16);
  });

  it("fills the rent into a plan the page also names, even when the page calls it 'A2 Floorplan'", () => {
    const html = `<script type="application/ld+json">{"@type":"FloorPlan","name":"A2 Floorplan","numberOfBedrooms":1,"numberOfBathroomsTotal":1,"floorSize":{"value":687}}</script>
      <div class="floorplan-list-item" data-floorplan-id="16670" data-floorplan-title="A2" data-bedrooms="1" data-price-min="1191" data-price-max="1241"><div>A2 1 Bed 1 Bath 687 Sq. Ft. Prices Starting At $1,191 /month</div></div>`;
    expect(findFloorplans(html, NOW)).toEqual([{ name: "A2 Floorplan", beds: 1, baths: "1", sqft: 687, rentMin: 1191, rentMax: 1241, availableFrom: null, availableCount: null, availableNow: false }]);
  });

  it("reads a card tagged with one rent per open unit and the days they open", () => {
    const html = `<div class="floor-plan bed-2 text-center" data-title="B1" data-sqft="1010" data-rent="1884,1799" data-dates="${Date.UTC(2027, 0, 9)},${Date.UTC(2027, 1, 1)}">2 units available B1 2 Bed 2 BATH 1010 SF</div>`;
    expect(findFloorplans(html, NOW)).toEqual([{ name: "B1", beds: 2, baths: "2", sqft: 1010, rentMin: 1799, rentMax: 1884, availableFrom: "2027-01-09", availableCount: 2, availableNow: false }]);
  });

  it("gives nothing for a page with no rents in its data, and never a rent out of range", () => {
    expect(findEmbeddedFloorplans(`<div data-floorplan-title="A1" data-bedrooms="1" data-price-min="" data-price-max=""></div>`, NOW)).toEqual([]);
    expect(findEmbeddedFloorplans(`<script>{"units":[{"type":"unit","floorplan_title":"A1","bedrooms":"1","bathrooms":"1","square_feet":"600","rent_min":"12","rent_max":"99999"}]}</script>`, NOW)).toEqual([]);
    expect(findEmbeddedFloorplans("<p>1 Bed | 1 Bath | 650 Sq Ft | $1,200</p>", NOW)).toEqual([]);
  });
});
