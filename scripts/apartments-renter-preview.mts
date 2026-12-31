/**
 * Looks at our own renter page in a test browser with made-up communities, for queue items 24 to 27:
 * "confirmed matches" means a floor plan of that size is on file; a second-chance box nobody is marked for confirms
 * nothing; "Has a special" with a size picked leaves out a special for other sizes; a headline with no offer is not
 * shown; a request form never ticks a second-chance box again once it was unticked; every card carries its own
 * reference; a wide screen has a sort. No server, no database, nothing sent.
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-renter-preview.mts <out dir>
 */
import { chromium } from "playwright";
import superjson from "superjson";
import type { ApartmentCommunity, ApartmentFloorplan } from "../drizzle/schema";
import { forRenter, toPublicApartment } from "../shared/apartments";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const NOW = new Date();
const community = (id: number, over: Partial<ApartmentCommunity>): ApartmentCommunity => ({
  id, handle: (id * 7919).toString(16).padStart(16, "0"), name: `Zzname Court ${id}`, managementCompany: "Mgmt Co", address: `${id}00 Zzstreet Rd`, city: "Dallas", state: "TX", zip: "75001", market: "dfw", areaLabel: "Addison", lat: null, lng: null,
  websiteUrl: "https://zzcomplex.example", phone: "210-555-0199", yearBuilt: 2000 + id, bedsMin: null, bedsMax: null, rentMin: null, rentMax: null, sqftMin: null, sqftMax: null, amenities: null, petPolicy: null, specials: null, specialsUpdatedAt: null,
  acceptsBrokenLease: false, acceptsEviction: false, acceptsLowCredit: false, incomeRestricted: false, acceptsFelony: false, acceptsMisdemeanor: false, acceptsForeclosure: false, acceptsBankruptcy: false, secondChanceNotes: null,
  leasingContactName: null, leasingContactEmail: null, leasingContactPhone: null, commissionPercent: 137, commissionEscortPercent: null, commissionFlat: null, commissionBonus: 263, commissionBasis: "market_rent",
  commissionNotes: null, commissionSetByTeamId: null, commissionSetByName: null, commissionSetAt: NOW, commissionConfirmed: true, paysLocators: "yes", commissionConfirmedOn: "2026-12-21", sourceKey: null, source: "bulk",
  sourceUrl: null, lastSyncAt: null, status: "live", createdAt: NOW, updatedAt: NOW, ...over,
} as ApartmentCommunity);
const plan = (communityId: number, beds: number, rentMin: number | null, name = `Plan ${beds}`): ApartmentFloorplan => ({ id: communityId * 10 + beds, communityId, name, beds, baths: "3", sqft: 1000, rentMin, rentMax: null, availableCount: null, availableFrom: null, sourceKey: "site:x", createdAt: NOW, updatedAt: NOW } as ApartmentFloorplan);
const photo = [{ url: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='800' height='600'><rect width='800' height='600' fill='%23cdb'/></svg>", caption: null, kind: "exterior" as const }];
// Nine "Apartments in Addison": one with a four-bedroom plan, one with a three-bedroom and a special for other sizes, the rest with a photo and nothing about sizes.
const rows: Array<{ row: ApartmentCommunity; plans: ApartmentFloorplan[] }> = [
  { row: community(1, { lat: "32.96", lng: "-96.83", specials: "6 weeks free" }), plans: [plan(1, 4, 2900), plan(1, 1, 1100)] },
  { row: community(2, { lat: "32.96", lng: "-96.83", specials: "Half off two- and four-bedroom homes" }), plans: [plan(2, 3, 1999, "Loft 3 Bed 2.5 Bath"), plan(2, 2, 1500)] },
  { row: community(3, { specials: "**DECEMBER MOVE-IN SPECIAL**" }), plans: [plan(3, 1, 950)] },
  ...[4, 5, 6, 7, 8, 9].map((id) => ({ row: community(id, {}), plans: [] as ApartmentFloorplan[] })),
];
const apartments = rows.map(({ row, plans }) => forRenter(toPublicApartment(row, "hidden", { summaryFloorplans: plans, photos: photo })));
const full = new Map(rows.map(({ row, plans }) => [row.handle, forRenter(toPublicApartment(row, "hidden", { floorplans: plans, photos: photo }))]));

const problems: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
for (const width of [1440, 1024, 390]) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${width}: ${error.message}`));
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
    const raw = route.request().method() === "GET" ? url.searchParams.get("input") : route.request().postData();
    const inputs = (() => { try { return JSON.parse(raw ?? "{}"); } catch { return {}; } })();
    const answers = paths.map((path, index) => {
      const input = (superjson.deserialize(inputs[index] ?? inputs) ?? {}) as Record<string, unknown>;
      const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });
      if (path === "apartments.catalog") return ok({ closed: false, apartments, reveal: "hidden", locator: null, list: null, consentText: "I agree that Lifestyle Design Realty may call and text me about apartments.", notices: null });
      if (path === "apartments.community") return ok(full.get(String(input.handle)) ?? apartments[0]);
      return { error: superjson.serialize({ message: "preview", code: -32004, data: { code: "NOT_FOUND", httpStatus: 404 } }) };
    });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? answers : answers[0]) });
  });
  const look = async (label: string) => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) problems.push(`${width} ${label}: page is ${over}px wider than the screen`);
    const html = await page.content();
    if (/Zzname|Zzstreet|zzcomplex\.example|210-555-0199/.test(html)) problems.push(`${width} ${label}: a name, an address, a website or a phone is on the page`);
    if (/\b(137|263)\b|commission|bonus/i.test(await page.evaluate(() => document.body.innerText))) problems.push(`${width} ${label}: something about pay is on the page`);
    await page.screenshot({ path: `${out}/renter-${width}-${label}.png`, fullPage: true });
  };
  const count = () => page.locator('[data-apartments-count="true"]').innerText();
  const pick = (which: number, value: string) => page.locator('[data-apartments-filters="true"] select').nth(which).selectOption(value);
  const firstRef = () => page.locator("[data-apartment-card] [data-apartment-ref]").first().getAttribute("data-apartment-ref");

  await page.goto(`${base}/apartments`, { waitUntil: "networkidle" });
  await page.waitForSelector("[data-apartment-card]");
  await page.waitForTimeout(300);

  // Item 27 (b): nine cards with one title, nine different references, none of them a name.
  const refs = await page.locator("[data-apartment-card] [data-apartment-ref]").evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ""));
  if (refs.length !== 9 || new Set(refs).size !== 9) problems.push(`${width} cards: the nine cards do not each have their own reference (${refs.join(" | ")})`);
  if (!refs.every((ref) => /^Addison · (?:North · )?#[A-HJ-NP-Z]\d{4}$/.test(ref))) problems.push(`${width} cards: a reference is not "Addison · North · #A1234" (${refs.join(" | ")})`);
  if (!refs.some((ref) => ref.includes("· North ·"))) problems.push(`${width} cards: the side of town is missing where a position is on file`);
  // Item 25 (b): a headline with no offer in it is not shown as a special.
  if (/DECEMBER MOVE-IN SPECIAL/i.test(await page.evaluate(() => document.body.innerText))) problems.push(`${width} cards: a special with no offer in it is shown`);
  // Item 27 (a): two of nine are placed, a small set, so a map is offered.
  await look("all");

  // Item 24: 4+ bedrooms. One community has a four-bedroom plan; eight have a photo and no plan of that size.
  await pick(1, "4");
  await page.waitForTimeout(150);
  if (!/^1 confirmed match\. We can check \d+ more for you\.$/.test(await count())) problems.push(`${width} 4+ beds: the count reads "${await count()}"`);
  if (!(await page.locator('[data-apartments-more="true"]').count())) problems.push(`${width} 4+ beds: the "more we can check" heading is missing`);
  const firstCard = await page.locator("[data-apartment-card]").first().innerText();
  if (!/4 bed/i.test(firstCard)) problems.push(`${width} 4+ beds: the first card is not the one with a four-bedroom plan`);
  await look("four-beds");

  // Item 25 (a): 3 bedrooms and "Has a special": the special for two- and four-bedroom homes does not count.
  await pick(1, "3");
  await page.locator('[data-apartments-toggles="true"] button', { hasText: /special/i }).click();
  await page.waitForTimeout(150);
  const withSpecial = await page.locator("[data-apartment-card]").evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).innerText));
  if (withSpecial.some((text) => /two- and four-bedroom/i.test(text))) problems.push(`${width} special: a special for other sizes is counted for a three-bedroom`);
  if (withSpecial.length !== 1) problems.push(`${width} special: ${withSpecial.length} cards with "Has a special" and 3+ bedrooms, wanted 1`);
  await page.locator('[data-apartments-toggles="true"] button', { hasText: /special/i }).click();
  await pick(1, "");

  // Item 24: a second-chance box nobody is marked for confirms nothing; the listings stay.
  const chips = page.locator('[data-apartments-second-chance="true"] button');
  const chipCount = await chips.count();
  for (let index = 0; index < chipCount; index += 1) await chips.nth(index).click();
  await page.waitForTimeout(150);
  if (!/^No confirmed matches for that yet\. We can check 9 more for you\.$/.test(await count())) problems.push(`${width} second chance: the count reads "${await count()}"`);
  if ((await page.locator("[data-apartment-card]").count()) !== 9) problems.push(`${width} second chance: the listings did not stay`);
  await look("second-chance");

  // Item 26: all eight picked, unticked in one form, form closed, another listing's form opened: none ticked.
  const boxes = page.locator('[role="dialog"] fieldset input[type="checkbox"]');
  await page.locator('[data-apartment-card] button:has-text("Ask about this")').nth(0).click();
  await page.waitForSelector("#apt-name");
  const total = await boxes.count();
  if (total !== 8 || (await boxes.evaluateAll((nodes) => nodes.filter((node) => (node as HTMLInputElement).checked).length)) !== 8) problems.push(`${width} form: the first form did not open with the eight picked boxes ticked`);
  for (let index = 0; index < total; index += 1) await boxes.nth(index).uncheck();
  await page.keyboard.press("Escape");
  await page.waitForSelector("#apt-name", { state: "detached" });
  await page.locator('[data-apartment-card] button:has-text("Ask about this")').nth(1).click();
  await page.waitForSelector("#apt-name");
  const again = await boxes.evaluateAll((nodes) => nodes.filter((node) => (node as HTMLInputElement).checked).length);
  if (again !== 0) problems.push(`${width} form: ${again} second-chance boxes were ticked again by themselves`);
  // Their own tick brings one back, and only that one.
  await boxes.nth(2).check();
  await look("form");
  await page.keyboard.press("Escape");
  await page.waitForSelector("#apt-name", { state: "detached" });
  await page.locator('[data-apartment-card] button:has-text("Ask about this")').nth(2).click();
  await page.waitForSelector("#apt-name");
  const kept = await boxes.evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).checked));
  if (kept.filter(Boolean).length !== 1 || !kept[2]) problems.push(`${width} form: the box they ticked again themselves did not stay as they left it`);
  await page.keyboard.press("Escape");
  await page.waitForSelector("#apt-name", { state: "detached" });
  // The filter itself is left as it was.
  if ((await chips.evaluateAll((nodes) => nodes.filter((node) => node.getAttribute("aria-pressed") === "true").length)) !== chipCount) problems.push(`${width} form: unticking in the form changed the search filter`);
  for (let index = 0; index < chipCount; index += 1) await chips.nth(index).click();

  // Item 25 (c): the plan's own name says 2.5 baths; the line under it says the same, not 3.
  await page.locator('[data-apartment-card] button:has-text("See details")').nth(1).click();
  await page.waitForSelector('[role="dialog"]');
  await page.waitForTimeout(300);
  const sheet = await page.locator('[role="dialog"]').innerText();
  if (/Loft 3 Bed 2\.5 Bath/.test(sheet) && !/3 bed · 2\.5 bath/.test(sheet)) problems.push(`${width} details: the baths under "Loft 3 Bed 2.5 Bath" do not read 2.5`);
  if (!/Loft 3 Bed 2\.5 Bath/.test(sheet)) problems.push(`${width} details: the floor plan is not listed`);
  await look("details");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);

  // Item 27 (c): a sort on a wide screen only.
  const sort = page.locator('[data-apartments-sort="true"] select');
  if (width >= 1024) {
    if (!(await sort.count())) problems.push(`${width} sort: no sort control on a wide screen`);
    else {
      await sort.selectOption("rentLow");
      await page.waitForTimeout(150);
      if (!/\$950/.test(await page.locator("[data-apartment-card]").first().innerText())) problems.push(`${width} sort: lowest rent is not first`);
      await sort.selectOption("rentHigh");
      await page.waitForTimeout(150);
      if (!/\$1,500|\$1,999/.test(await page.locator("[data-apartment-card]").first().innerText())) problems.push(`${width} sort: highest rent is not first`);
      await sort.selectOption("newest");
      await page.waitForTimeout(150);
      const newest = await firstRef();
      await sort.selectOption("best");
      await page.waitForTimeout(150);
      if (newest === (await firstRef())) problems.push(`${width} sort: "Newest built" did not change the order`);
      await look("sorted");
    }
  } else if (await sort.count()) problems.push(`${width} sort: the sort control is on a phone`);
  await context.close();
}
await browser.close();
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log("OK: confirmed means a floor plan of that size; a second-chance box nobody is marked for confirms nothing; a special for other sizes is not counted; a form never re-ticks a box; every card has its own reference; wide screens can sort; nothing wider than the screen");
