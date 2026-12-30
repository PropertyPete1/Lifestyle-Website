import { describe, expect, it } from "vitest";
import { SITE_USER_AGENT, availabilityFromText, decodeEntities, findEmbeddedFloorplans, findLeasingEmail, findFloorplans, findPages, findPhotos, findSpecial, fullSizePhotoUrl, photoIdentity, isPrivateAddress, jsonLdObjects, mergeReadings, photoKind, photoShapeOk, rangesFromFloorplans, readPage, robotsAllows, safeSiteUrl, sameSite, visibleText } from "./apartmentsSiteParse";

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

  it("never rounds bathrooms up, and a plan's own name wins over a count beside it (queue item 25)", () => {
    // A total of 3 rooms where the name says 2.5 baths: 2.5. Two full and one half: 2.5. A lone total stays as stated.
    const html = `<script type="application/ld+json">[
      {"@type":"Apartment","name":"Loft 2 Bed 2.5 Bath","numberOfBedrooms":2,"numberOfBathroomsTotal":3},
      {"@type":"Apartment","name":"Townhome","numberOfBedrooms":3,"numberOfBathroomsTotal":3,"numberOfFullBathrooms":2,"numberOfPartialBathrooms":1},
      {"@type":"Apartment","name":"Flat","numberOfBedrooms":1,"numberOfBathroomsTotal":1.75},
      {"@type":"Apartment","name":"Plain","numberOfBedrooms":2,"numberOfBathroomsTotal":2}]</script>`;
    expect(findFloorplans(html).map((plan) => [plan.name, plan.baths])).toEqual([["Loft 2 Bed 2.5 Bath", "2.5"], ["Townhome", "2.5"], ["Flat", "1.75"], ["Plain", "2"]]);
    // In a plain line the number is read whole: "2.75 bath" is not 5 baths.
    const lines = `<ul><li>The Row: 2 bed 2.75 bath 1,300 sq ft $1,900</li></ul>`;
    expect(findFloorplans(lines).map((plan) => plan.baths)).toEqual(["2.75"]);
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
    expect(findPages(`<a href="/">Home</a><a href="/about">About</a>`, "https://www.elmrow-sample.com/")).toEqual([]);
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

/* Dec 28 2026, queue item 12: why 45 paying communities had no photos. Made-up pages and made-up picture
   names in the shapes read on real apartment sites; no real community's page is stored here. */
describe("photos: the whole picture instead of a small copy", () => {
  const full = (address: string) => fullSizePhotoUrl(new URL(address)).toString();

  it("asks the image host for the whole picture when the address states a small size", () => {
    // Size parts in the path, cropped and 192 wide.
    expect(full("https://resource.rentcafe.com/image/upload/x_0,y_0,w_2400,h_1602,c_crop/q_auto,f_auto,c_lfill,w_192,ar_0.691/s3/2/11111/sample%20place-26.jpg")).toBe("https://resource.rentcafe.com/image/upload/q_auto,f_auto,c_limit,w_1600/s3/2/11111/sample%20place-26.jpg");
    expect(full("https://res.cloudinary.com/sample-assets/image/upload/x_165,y_-1,h_1081,w_1621,c_crop/q_auto,f_auto,fl_lossy,g_center,h_200,w_300/g5/sample-client/uploads/abc123.jpg")).toBe("https://res.cloudinary.com/sample-assets/image/upload/q_auto,f_auto,c_limit,w_1600/g5/sample-client/uploads/abc123.jpg");
    // A box in the path.
    expect(full("https://medialibrarycfo.entrata.com/fit-in/400x225/11111/MLv3/9/36/2026/08/06/012151/sample.jpg")).toBe("https://medialibrarycfo.entrata.com/11111/MLv3/9/36/2026/08/06/012151/sample.jpg");
    expect(full("https://static.wixstatic.com/media/abc_123~mv2.jpg/v1/fill/w_400,h_300,al_c,q_80/pool.jpg")).toBe("https://static.wixstatic.com/media/abc_123~mv2.jpg");
    expect(full("https://images.squarespace-cdn.com/content/v1/abc/pool.jpg?format=500w")).toBe("https://images.squarespace-cdn.com/content/v1/abc/pool.jpg?format=1500w");
    expect(full("https://www.elmrow-sample.com/wp-content/uploads/2026/05/pool-300x200.jpg")).toBe("https://www.elmrow-sample.com/wp-content/uploads/2026/05/pool.jpg");
    expect(full("https://www.elmrow-sample.com/_next/image?url=%2Fmedia%2Fpool.jpg&w=640&q=75")).toBe("https://www.elmrow-sample.com/_next/image?url=%2Fmedia%2Fpool.jpg&w=1920&q=75");
    expect(full("https://cdn.sample-photos.com/elmrow/pool.jpg?w=400&h=300&fit=crop")).toBe("https://cdn.sample-photos.com/elmrow/pool.jpg?w=1600&fit=crop");
  });

  it("leaves alone an address that is already big, signed, or not understood", () => {
    for (const address of [
      "https://cdn.sample-photos.com/elmrow/pool.jpg",
      "https://cdn.sample-photos.com/elmrow/pool.jpg?w=1800",
      "https://cdn.sample-photos.com/elmrow/pool.jpg?w=400&s=0a1b2c3d",
      "https://www.elmrow-sample.com/wp-content/uploads/2026/05/pool-1600x1067.jpg",
      "https://www.elmrow-sample.com/media/unit-300x200.jpg",
      "https://res.cloudinary.com/sample-assets/image/upload/s--AbCd1234--/c_fill,w_300/sample/pool.jpg",
      "https://res.cloudinary.com/sample-assets/image/upload/v1712345678/sample/pool.jpg",
      "https://res.cloudinary.com/sample-assets/image/upload/x_0,y_121,h_959,w_1919,c_crop/q_auto,f_auto,fl_lossy,g_center,h_750,w_1500/g5/sample-client/uploads/abc123.jpg",
      "https://resource.rentcafe.com/image/upload/x_0,y_0,w_1536,h_1024,c_crop/q_auto,f_auto,c_limit,w_1200/s3/2/11111/living%20room.png",
      "https://resource.rentcafe.com/image/upload/q_auto,f_auto/s3/2/11111/sample%20place.jpg",
      "https://resource.rentcafe.com/image/upload/s3/2/11111/c_pool.jpg",
      "https://medialibrarycfo.entrata.com/11111/MLv3/3/21/sample.jpg",
    ]) expect(full(address)).toBe(address);
    // Only the size changes: never the host, never the picture.
    expect(new URL(full("https://resource.rentcafe.com/image/upload/c_lfill,w_192/s3/2/11111/a.jpg")).hostname).toBe("resource.rentcafe.com");
  });

  it("knows one picture by one name whatever size is asked for", () => {
    const same = ["https://resource.rentcafe.com/image/upload/q_auto,f_auto/s3/2/11111/sample place(1).jpg", "https://resource.rentcafe.com/image/upload/x_0,y_0,w_2400,h_1602,c_crop/q_auto,f_auto,c_limit,w_576/s3/2/11111/sample%20place(1).jpg", "https://resource.rentcafe.com/image/upload/q_auto,f_auto,c_limit,w_1600/s3/2/11111/sample%20place(1).jpg"].map(photoIdentity);
    expect(new Set(same).size).toBe(1);
    expect(photoIdentity("https://medialibrarycfo.entrata.com/fit-in/400x225/11111/a.jpg")).toBe(photoIdentity("https://medialibrarycfo.entrata.com/11111/a.jpg"));
    expect(photoIdentity("https://cdn.sample-photos.com/a.jpg?w=400")).toBe(photoIdentity("https://cdn.sample-photos.com/A.jpg"));
    expect(photoIdentity("https://cdn.sample-photos.com/a.jpg")).not.toBe(photoIdentity("https://cdn.sample-photos.com/b.jpg"));
    expect(photoIdentity("https://www.elmrow-sample.com/_next/image?url=%2Fa.jpg&w=640")).not.toBe(photoIdentity("https://www.elmrow-sample.com/_next/image?url=%2Fb.jpg&w=640"));
  });

  it("keeps a picture the page shows small when the whole picture can be asked for, once", () => {
    const page = `<img src="https://resource.rentcafe.com/image/upload/x_0,y_0,w_2400,h_1602,c_crop/q_auto,f_auto,c_lfill,w_192,ar_0.691/s3/2/11111/sample pool-1.jpg" width="192" height="278" alt="Resort pool">
<img src="https://resource.rentcafe.com/image/upload/q_auto,f_auto,c_limit,w_576/s3/2/11111/sample%20pool-1.jpg" alt="Resort pool again">
<img src="https://medialibrarycfo.entrata.com/fit-in/400x225/11111/MLv3/9/36/exterior-front.jpg" width="400" height="225" alt="Front entrance">
<img src="/media/tiny-thumb.jpg" width="120" height="80" alt="Pool">
<img src="https://resource.rentcafe.com/image/upload/q_auto,f_auto,c_lfill,w_576,ar_1.022,g_auto/s3/themes/sample/images/amenity-image.jpg" alt="Amenities">
<img src="https://resource.rentcafe.com/image/upload/c_fill,w_576/s3/2/11111/sample_tx_shutterstock_12345.png" alt="Downtown">
<img src="https://via.placeholder.com/2000x1200" alt="Hero">
<img src="https://resource.rentcafe.com/image/upload/c_limit,w_387,h_50/s3/2/11111/sample%20logo%20-%20transparent.png" alt="Sample">
<img src="https://res.cloudinary.com/sample-assets/image/upload/x_0,y_0,h_960,w_1920,c_crop/q_auto,f_auto,fl_lossy,g_center,h_750,w_1500/g5/sample-client/uploads/kitchen1.jpg" alt="Kitchen">
<img src="https://res.cloudinary.com/sample-assets/image/upload/c_fill,h_200,w_300/g5/sample-client/uploads/kitchen1.jpg" alt="Kitchen small">`;
    expect(findPhotos(page, "https://www.elmrow-sample.com/").map((photo) => photo.url)).toEqual([
      "https://medialibrarycfo.entrata.com/11111/MLv3/9/36/exterior-front.jpg",
      "https://resource.rentcafe.com/image/upload/q_auto,f_auto,c_limit,w_1600/s3/2/11111/sample%20pool-1.jpg",
      "https://res.cloudinary.com/sample-assets/image/upload/x_0,y_0,h_960,w_1920,c_crop/q_auto,f_auto,fl_lossy,g_center,h_750,w_1500/g5/sample-client/uploads/kitchen1.jpg",
    ]);
  });
});

describe("photos: the shapes a gallery page takes", () => {
  const GALLERY = `<html><body>
<img class="lazy" src="data:image/gif;base64,R0lGOD" data-lazy="/media/g/clubhouse-lounge.jpg" alt="Clubhouse">
<img src="/media/blank.gif" data-original="/media/g/fitness-center.jpg" alt="Fitness">
<img src="/media/loading-spinner.gif" data-flickity-lazyload="/media/g/dog-park.jpg">
<picture><source type="image/webp" srcset="/media/g/kitchen-640.webp 640w, /media/g/kitchen-1920.webp 1920w"><source type="video/mp4" src="/media/clip.mp4"></picture>
<div class="slide" style="background-image: url('/media/g/exterior-aerial.jpg'); height: 400px" aria-label="Aerial view of the community"></div>
<div class="slide" style="background:url(&quot;/media/g/pool-night.jpg&quot;) center/cover"></div>
<div class="slide lazy-bg" data-bg="url(/media/g/grill-area.jpg)"></div>
<section data-background-image="/media/g/courtyard.jpg"></section>
<div style="color:red;background-image:url(/media/sprites/icons.png)"></div>
<a class="lightbox" href="/media/g/bedroom-large.jpg" title="Primary bedroom"><img src="/media/g/bedroom-thumb.jpg" width="150" height="100" alt=""></a>
<a href="/media/g/living-room.JPG?v=3" data-fancybox="gallery">Living room</a>
<a href="/brochure.pdf">Brochure</a> <a href="/media/site-map.jpg">Site map</a>
<script>window.__GALLERY__ = {"photos":[{"url":"https:\\/\\/cdn.sample-photos.com\\/elmrow\\/balcony.jpg","alt":"Balcony"},{"url":"https:\\/\\/cdn.sample-photos.com\\/elmrow\\/laundry.jpg?w=320"},{"url":"\\u002F\\u002Fcdn.sample-photos.com\\u002Felmrow\\u002Fgarage.webp"},{"url":"https://cdn.sample-photos.com/elmrow/logo-dark.png"}]};</script>
<script>var tracker = {"img":"https://cdn.sample-photos.com/elmrow/hidden-one.jpg"};</script>
<script src="https://cdn.sample-photos.com/elmrow/a.jpg,https://cdn.sample-photos.com/elmrow/b.jpg,https://cdn.sample-photos.com/elmrow/c.jpg"></script>
</body></html>`;

  it("reads lazy images, picture sources, background pictures, links to the big picture and a gallery in the page's own data", () => {
    const photos = findPhotos(GALLERY, "https://www.elmrow-sample.com/gallery");
    expect(photos.map((photo) => photo.url).sort()).toEqual([
      "https://cdn.sample-photos.com/elmrow/balcony.jpg",
      "https://cdn.sample-photos.com/elmrow/garage.webp",
      "https://cdn.sample-photos.com/elmrow/laundry.jpg?w=1600",
      "https://www.elmrow-sample.com/media/g/bedroom-large.jpg",
      "https://www.elmrow-sample.com/media/g/clubhouse-lounge.jpg",
      "https://www.elmrow-sample.com/media/g/courtyard.jpg",
      "https://www.elmrow-sample.com/media/g/dog-park.jpg",
      "https://www.elmrow-sample.com/media/g/exterior-aerial.jpg",
      "https://www.elmrow-sample.com/media/g/fitness-center.jpg",
      "https://www.elmrow-sample.com/media/g/grill-area.jpg",
      "https://www.elmrow-sample.com/media/g/kitchen-1920.webp",
      "https://www.elmrow-sample.com/media/g/living-room.JPG?v=3",
      "https://www.elmrow-sample.com/media/g/pool-night.jpg",
    ]);
    // The building leads, as before.
    expect(photos[0]).toEqual({ url: "https://www.elmrow-sample.com/media/g/exterior-aerial.jpg", caption: "Aerial view of the community", kind: "exterior" });
    expect(photos.find((photo) => photo.url.endsWith("bedroom-large.jpg"))?.caption).toBe("Primary bedroom");
  });

  it("takes nothing from a page with no pictures of the place, and never an unsafe address", () => {
    expect(findPhotos(`<div style="background-image:url(http://insecure-sample.com/a.jpg)"></div><a href="https://10.0.0.5/a.jpg">x</a><div data-bg="javascript:alert(1)"></div><script>var a=["https://localhost/a.jpg","https://localhost/b.jpg","https://localhost/c.jpg"]</script>`, "https://www.elmrow-sample.com/")).toEqual([]);
    expect(findPhotos("<script>var x = 1;</script><p>No pictures here.</p>", "https://www.elmrow-sample.com/")).toEqual([]);
  });
});

describe("the contact page, read only to find the leasing email", () => {
  const menu = (links: string) => `<nav>${links}</nav>`;
  const at = "https://www.elmrow-sample.com/";
  const site = (path: string) => `https://www.elmrow-sample.com${path}`;

  it("is read when the home page offers no email and a page is to spare", () => {
    expect(findPages(menu(`<a href="/floorplans">Floor Plans</a><a href="/contact">Contact</a>`), at)).toEqual([site("/floorplans"), site("/contact")]);
    expect(findPages(menu(`<a href="/floorplans">Floor Plans</a><a href="/get-in-touch">Say hello</a>`), at)).toEqual([site("/floorplans"), site("/get-in-touch")]);
  });

  it("is not read when the home page already offers the leasing email", () => {
    expect(findPages(menu(`<a href="/floorplans">Floor Plans</a><a href="/contact">Contact</a><a href="mailto:leasing@elmrow-sample.com">Email us</a>`), at)).toEqual([site("/floorplans")]);
  });

  it("never takes the place of floor plans, the gallery or specials: still four pages a visit at most", () => {
    expect(findPages(menu(`<a href="/contact">Contact</a><a href="/floorplans">Floor Plans</a><a href="/gallery">Gallery</a><a href="/specials">Specials</a><a href="/amenities">Amenities</a>`), at)).toEqual([site("/floorplans"), site("/gallery"), site("/specials")]);
  });

  it("goes ahead of the amenities page when a gallery was found, and after it when there is none", () => {
    expect(findPages(menu(`<a href="/amenities">Amenities</a><a href="/contact">Contact</a><a href="/floorplans">Floor Plans</a><a href="/gallery">Gallery</a>`), at)).toEqual([site("/floorplans"), site("/gallery"), site("/contact")]);
    expect(findPages(menu(`<a href="/contact">Contact</a><a href="/floorplans">Floor Plans</a><a href="/specials">Specials</a><a href="/amenities">Amenities</a>`), at)).toEqual([site("/floorplans"), site("/specials"), site("/amenities")]);
    expect(findPages(menu(`<a href="/contact">Contact</a><a href="/floorplans">Floor Plans</a><a href="/amenities">Amenities</a>`), at)).toEqual([site("/floorplans"), site("/amenities"), site("/contact")]);
  });

  it("is never a manager's company-wide contact page: only a contact page under the community's own page", () => {
    const manager = "https://www.manager-sample.com/property/elm-row/";
    expect(findPages(menu(`<a href="/contact">Contact</a><a href="/property/elm-row/floorplans">Floor Plans</a>`), manager)).toEqual(["https://www.manager-sample.com/property/elm-row/floorplans"]);
    expect(findPages(menu(`<a href="/property/elm-row/contact">Contact</a><a href="/property/elm-row/floorplans">Floor Plans</a>`), manager)).toEqual(["https://www.manager-sample.com/property/elm-row/floorplans", "https://www.manager-sample.com/property/elm-row/contact"]);
    expect(findPages(menu(`<a href="/property/elm-row-two/contact">Contact</a>`), "https://www.manager-sample.com/property/elm-row")).toEqual([]);
    expect(findPages(menu(`<a href="https://other-site-sample.com/contact">Contact</a>`), at)).toEqual([]);
  });

  it("gives the leasing email to the visit when only the contact page offers it", () => {
    const home = readPage(menu(`<a href="/contact">Contact</a>`), at);
    const contact = readPage(`<a href="mailto:leasing@elmrow-sample.com">Email the office</a>`, site("/contact"));
    expect(home.email).toBeUndefined();
    expect(mergeReadings([home, contact]).email).toBe("leasing@elmrow-sample.com");
  });
});

describe("which page is the photos page", () => {
  const menu = (links: string) => `<nav>${links}</nav>`;
  const at = "https://www.elmrow-sample.com/";

  it("picks the gallery over a tour page wherever each sits in the menu", () => {
    expect(findPages(menu(`<a href="/virtualtours">Virtual Tours</a><a href="/amenities">Amenities</a><a href="/photogallery">Gallery</a><a href="/scheduletour">Schedule a Tour</a>`), at)).toEqual(["https://www.elmrow-sample.com/photogallery", "https://www.elmrow-sample.com/amenities"]);
    expect(findPages(menu(`<a href="/scheduletour?tourType=GT">Schedule a tour</a><a href="/floorplans">Floor Plans</a><a href="/photos/">Photos &amp; Tour</a><a href="/specials">Specials</a><a href="/amenities">Amenities</a>`), at)).toEqual(["https://www.elmrow-sample.com/floorplans", "https://www.elmrow-sample.com/photos/", "https://www.elmrow-sample.com/specials"]);
  });

  it("never spends the photos page on a page for booking a visit, and falls back to a tour page only when there is no gallery", () => {
    // The contact page is read for the leasing email (the home page offers none here), never as the photos page.
    expect(findPages(menu(`<a href="/scheduletour">Schedule a Tour</a><a href="/contactus">Request a tour</a><a href="/book-a-tour">Book</a>`), at)).toEqual(["https://www.elmrow-sample.com/contactus"]);
    expect(findPages(menu(`<a href="/scheduletour">Schedule a Tour</a><a href="/book-a-tour">Book</a>`), at)).toEqual([]);
    expect(findPages(menu(`<a href="/scheduletour">Schedule a Tour</a><a href="/virtual-tour">Virtual Tour</a>`), at)).toEqual(["https://www.elmrow-sample.com/virtual-tour"]);
  });

  it("reads the amenities page only when a page is to spare, and a link with a long label is still seen", () => {
    expect(findPages(menu(`<a href="/apartments/tx/sample/amenities">Amenities</a><a href="/apartments/tx/sample/photo-gallery"><span class="icon"><svg viewBox="0 0 24 24"><path d="${"M1 1L2 2".repeat(30)}"/></svg></span>Photo Gallery</a>`), at)).toEqual(["https://www.elmrow-sample.com/apartments/tx/sample/photo-gallery", "https://www.elmrow-sample.com/apartments/tx/sample/amenities"]);
  });
});

/* Made-up pages and made-up addresses only (the .example domain belongs to nobody). No site is read. */
describe("the leasing office's own email, from the community's own page", () => {
  const page = (inner: string) => `<html><body><footer>${inner}</footer></body></html>`;
  const HOME = "https://www.theoaks.example/";

  it("takes the address the page offers for writing to them: a mailto link, with any subject cut off, lower-cased", () => {
    expect(findLeasingEmail(page('<a class="btn" href="mailto:Leasing@TheOaks.example?subject=Hello%20there">Email us</a>'), HOME)).toBe("leasing@theoaks.example");
    expect(findLeasingEmail(page("<a href='mailto:office%40theoaks.example'>Email</a>"), HOME)).toBe("office@theoaks.example");
    expect(findLeasingEmail(page('<a href="mailto:theoaksapts&#64;gmail.com">Email</a>'), HOME)).toBe("theoaksapts@gmail.com");
  });

  it("takes the email in the page's own business data", () => {
    const data = `<script type="application/ld+json">${JSON.stringify({ "@type": "ApartmentComplex", name: "The Oaks", email: "leasing@theoaks.example" })}</script>`;
    expect(findLeasingEmail(`<html><head>${data}</head><body></body></html>`, HOME)).toBe("leasing@theoaks.example");
  });

  it("an address only printed in the text is not taken, and a page with none gives none", () => {
    expect(findLeasingEmail(page("Write to leasing@theoaks.example any time."), HOME)).toBeNull();
    expect(findLeasingEmail(page('<a href="/contact">Contact</a><a href="tel:2105550100">Call</a>'), HOME)).toBeNull();
    expect(findLeasingEmail("", HOME)).toBeNull();
  });

  it("leaves out addresses nobody at the leasing desk reads, and addresses of companies that build apartment websites", () => {
    for (const address of ["noreply@theoaks.example", "no-reply@theoaks.example", "careers@bigmgmt.example", "jobs@bigmgmt.example", "press@bigmgmt.example", "privacy@bigmgmt.example", "accessibility@bigmgmt.example", "billing@theoaks.example", "webmaster@theoaks.example", "support@rentcafe.com", "help@entrata.com", "someone@wix.com", "you@example.com", "name@domain.com"]) {
      expect(findLeasingEmail(page(`<a href="mailto:${address}">x</a>`), HOME), address).toBeNull();
    }
    // With those left out, the one that remains is taken.
    expect(findLeasingEmail(page('<a href="mailto:careers@bigmgmt.example">Jobs</a><a href="mailto:theoaks@bigmgmt.example">Email the office</a><a href="mailto:support@rentcafe.com">Help</a>'), HOME)).toBe("theoaks@bigmgmt.example");
  });

  it("never takes anything but one plain address: several recipients, a name in brackets or a header are refused", () => {
    for (const href of ["mailto:a@theoaks.example,b@theoaks.example", "mailto:Dana%20%3Cdana@theoaks.example%3E", "mailto:leasing@theoaks.example%0ABcc:x@y.example", "mailto:", "mailto:leasing", "mailto:photo@2x.png"]) {
      expect(findLeasingEmail(page(`<a href="${href}">x</a>`), HOME), href).toBeNull();
    }
  });

  it("with several, the one that stands out wins: 'leasing' first, then the site's own domain, then a general one; a tie takes none", () => {
    const links = (...addresses: string[]) => page(addresses.map((address) => `<a href="mailto:${address}">x</a>`).join(""));
    expect(findLeasingEmail(links("manager@bigmgmt.example", "leasing@bigmgmt.example"), HOME)).toBe("leasing@bigmgmt.example");
    expect(findLeasingEmail(links("dana@bigmgmt.example", "dana@theoaks.example"), HOME)).toBe("dana@theoaks.example");
    expect(findLeasingEmail(links("dana.lee@bigmgmt.example", "info@bigmgmt.example"), HOME)).toBe("info@bigmgmt.example");
    expect(findLeasingEmail(links("theoaksleasing@gmail.com", "info@theoaks.example"), HOME)).toBe("theoaksleasing@gmail.com");
    // Two people at the manager's company: nothing says which one is the leasing desk, so neither is taken.
    expect(findLeasingEmail(links("dana.lee@bigmgmt.example", "sam.cho@bigmgmt.example"), HOME)).toBeNull();
    expect(findLeasingEmail(links("leasing@theoaks.example", "leasing2@theoaks.example"), HOME)).toBeNull();
    // The same address twice is one address.
    expect(findLeasingEmail(links("Office@TheOaks.example", "office@theoaks.example"), HOME)).toBe("office@theoaks.example");
  });

  it("a visit keeps the first page's address, and a visit with none says nothing about email at all", () => {
    const home = readPage(page('<a href="mailto:leasing@theoaks.example">Email</a>'), HOME);
    const plans = readPage(page('<a href="mailto:other@theoaks.example">Email</a>'), `${HOME}floorplans`);
    expect(home.email).toBe("leasing@theoaks.example");
    expect(mergeReadings([home, plans]).email).toBe("leasing@theoaks.example");
    expect(mergeReadings([readPage(page(""), HOME), plans]).email).toBe("other@theoaks.example");
    expect("email" in readPage(page(""), HOME)).toBe(false);
    expect("email" in mergeReadings([readPage(page(""), HOME)])).toBe(false);
  });
});
