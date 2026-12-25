/**
 * Looks at the pages an outside agent's client sees (a sent list and a lead form) in a test browser with made-up
 * answers: the agent's brokerage is in the header and the footer, and Lifestyle Design Realty is nowhere.
 * Also the team's own list, to see that it still wears ours. No server, no database.
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-broker-notices-preview.mts <out dir>
 */
import { chromium } from "playwright";
import superjson from "superjson";
import type { ApartmentCommunity } from "../drizzle/schema";
import { toPublicApartment } from "../shared/apartments";
import { STARTER_FIELDS } from "../shared/apartmentsForms";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const NOW = new Date();
const community = (id: number, name: string): ApartmentCommunity => ({
  id, handle: id.toString(16).padStart(16, "0"), name, managementCompany: "Mgmt Co", address: `${id} Oak St`, city: "San Antonio", state: "TX", zip: "78201", market: "san-antonio", areaLabel: "Stone Oak", lat: null, lng: null,
  websiteUrl: null, phone: null, yearBuilt: 2019, bedsMin: 1, bedsMax: 2, rentMin: 1200, rentMax: 1800, sqftMin: null, sqftMax: null, amenities: null, petPolicy: null, specials: "6 weeks free", specialsUpdatedAt: NOW,
  acceptsBrokenLease: false, acceptsEviction: false, acceptsLowCredit: false, incomeRestricted: false, acceptsFelony: false, acceptsMisdemeanor: false, acceptsForeclosure: false, acceptsBankruptcy: false, secondChanceNotes: null,
  leasingContactName: null, leasingContactEmail: null, leasingContactPhone: null, commissionPercent: 100, commissionEscortPercent: null, commissionFlat: null, commissionBonus: null, commissionBasis: "market_rent",
  commissionNotes: null, commissionSetByTeamId: null, commissionSetByName: null, commissionSetAt: NOW, commissionConfirmed: true, paysLocators: "yes", commissionConfirmedOn: "2026-12-21", sourceKey: null, source: "bulk",
  sourceUrl: null, lastSyncAt: null, status: "live", createdAt: NOW, updatedAt: NOW,
} as ApartmentCommunity);
const apartments = [community(1, "The Residences at Stone Oak Ranch"), community(2, "Birch Creek Flats")].map((row) => ({ ...toPublicApartment(row, "named"), moveInPerk: false }));
const NOTICES = { agent: "Jo Rivers", brokerage: "Hill Country Homes & Very Long Brokerage Name Realty Group of Central Texas", license: "9001234", iabsUrl: "https://hch.example/iabs.pdf" };
const TOKEN = "a".repeat(48);

const problems: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
for (const width of [1440, 1024, 390]) for (const who of ["outside", "outside-bare", "team"] as const) {
  const notices = who === "outside" ? NOTICES : who === "outside-bare" ? { agent: "Jo Rivers", brokerage: null, license: null, iabsUrl: null } : null;
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => problems.push(`${width} ${who}: ${error.message}`));
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
    const answers = paths.map((path) => {
      const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });
      if (path === "apartments.catalog") return ok({ apartments, reveal: "named", locator: { name: "Jo Rivers", firstName: "Jo", brokerage: notices?.brokerage ?? null }, list: { clientName: "Ana Client", note: null, loved: [] }, consentText: "By tapping Send, you agree that Jo Rivers may call and text you.", notices });
      if (path === "apartments.form") return ok({ open: true, title: "Find my apartment", intro: "A few quick questions.", fields: STARTER_FIELDS, locatorFirstName: "Jo", consentText: "By tapping Send, you agree that Jo Rivers may call and text you.", notices });
      return { error: superjson.serialize({ message: "preview", code: -32004, data: { code: "NOT_FOUND", httpStatus: 404 } }) };
    });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? answers : answers[0]) });
  });
  const look = async (label: string) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${width} ${who} ${label}: page is ${wide}px wider than the screen`);
    const text = await page.evaluate(() => document.body.innerText);
    const ours = /Lifestyle Design Realty/i.test(text);
    if (who !== "team" && ours) problems.push(`${width} ${who} ${label}: our brokerage's name is on an outside agent's page`);
    if (who === "team" && !ours) problems.push(`${width} ${who} ${label}: the team's page lost our name`);
    if (who === "outside" && !/Texas brokerage license #9001234/.test(text)) problems.push(`${width} ${who} ${label}: their license number is missing`);
    const links = await page.evaluate(() => Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? ""));
    if (who !== "team" && links.some((href) => /drive\.google\.com|^\/$|\/apartments\/team|\/deals/.test(href))) problems.push(`${width} ${who} ${label}: a link to our own pages or notices is on an outside agent's page`);
    if (who === "outside" && !links.includes(NOTICES.iabsUrl)) problems.push(`${width} ${who} ${label}: their IABS link is missing`);
    await page.screenshot({ path: `${out}/notices-${width}-${who}-${label}.png`, fullPage: true });
  };
  await page.goto(`${base}/apartments?list=${TOKEN}`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-apartments-page="true"] h1');
  await page.waitForTimeout(300);
  await look("list");
  await page.goto(`${base}/apartments/f/${TOKEN}`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-form-with="true"]');
  await look("form");
  await page.close();
}
await browser.close();
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "OK: outside agents' pages carry their brokerage and none of ours; the team's still carry ours; nothing wider than the screen");
process.exit(problems.length ? 1 : 0);
