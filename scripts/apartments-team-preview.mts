/**
 * A quick look at /apartments/team in a test browser with made-up rows (no server, no sign-in): the team's office
 * still shows every tab and control, and talks only to the team's routes (apartments.locator), never a subscriber's.
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-team-preview.mts <out dir>
 */
import { chromium } from "playwright";
import superjson from "superjson";
import type { ApartmentCommunity } from "../drizzle/schema";
import { toLocatorApartment } from "../shared/apartments";
import { officeSummary } from "../shared/apartmentsOffice";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const NOW = new Date();
const rows = ["The Arbors at Stone Oak", "Casa Bonita", "Medina Valley Flats"].map((name, index) => ({
  id: index + 1, handle: (index + 1).toString(16).padStart(16, "0"), name, managementCompany: "Greystar", address: `${1200 + index} Example Pkwy`, city: "San Antonio", state: "TX", zip: "78258", market: "san-antonio", areaLabel: "Stone Oak",
  lat: null, lng: null, websiteUrl: null, phone: null, yearBuilt: 2015, bedsMin: 1, bedsMax: 3, rentMin: 1100 + index * 100, rentMax: 2200, sqftMin: null, sqftMax: null, amenities: null, petPolicy: null, specials: null, specialsUpdatedAt: null,
  acceptsBrokenLease: false, acceptsEviction: false, acceptsLowCredit: false, incomeRestricted: false, acceptsFelony: false, acceptsMisdemeanor: false, acceptsForeclosure: false, acceptsBankruptcy: false, secondChanceNotes: null,
  leasingContactName: "Lee Leasing", leasingContactEmail: null, leasingContactPhone: null, commissionPercent: 100 + index * 25, commissionEscortPercent: null, commissionFlat: null, commissionBonus: null, commissionBasis: "market_rent", commissionNotes: null,
  commissionSetByTeamId: 7, commissionSetByName: "Trey", commissionSetAt: NOW, commissionConfirmed: true, paysLocators: "yes", commissionConfirmedOn: NOW.toISOString().slice(0, 10), sourceKey: null, source: "bulk", sourceUrl: null, lastSyncAt: null,
  status: "live", createdAt: NOW, updatedAt: NOW,
})) as unknown as ApartmentCommunity[];
const answers: Record<string, unknown> = {
  "apartments.locator.me": { name: "Steven Example", firstName: "Steven", email: "steven@example.com", phoneE164: "+12105550100", fubLinked: true, teamLead: true, broker: false, books: true, linkPath: "/apartments/u/steven" },
  "apartments.locator.catalog": { apartments: rows.map((row) => toLocatorApartment(row)), total: 3, withoutPay: 0 },
  "apartments.locator.office": { scope: "mine", ...officeSummary({ lists: [], leads: [], leases: [] }), sheetNotice: "This morning's read of your commission sheet was held. Nothing was changed. Open Owner settings to see why." },
};

const problems: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const seen = new Set<string>();
page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
await page.route("**/api/trpc/**", async (route) => {
  const url = new URL(route.request().url());
  const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
  const body = paths.map((path) => { seen.add(path); return path in answers ? { result: { data: superjson.serialize(answers[path]) } } : { result: { data: superjson.serialize(path.endsWith("forms") ? { starter: [], forms: [] } : path.endsWith("books") ? { canEnterQb: false, leases: [] } : []) } }; });
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? body : body[0]) });
});
await page.goto(`${base}/apartments/team`, { waitUntil: "networkidle" });
await page.waitForSelector("[data-locator-row]");
// The owner's notice about a held sheet read: one line that opens the owner's page, never wider than the screen.
if ((await page.locator('[data-office-sheet-notice="true"]').getAttribute("href")) !== "/apartments/admin") problems.push("the sheet notice should open the owner's page");
for (const width of [390, 1440]) { await page.setViewportSize({ width, height: 900 }); const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (wide > 1) problems.push(`sheet notice at ${width}: page is ${wide}px wider than the screen`); await page.screenshot({ path: `${out}/team-${width}-sheet-notice.png` }); }
const tabs = await page.locator('[role="tab"]').allInnerTexts();
if (tabs.join(",") !== "Communities,Tools,Leases,Books,Lists,Leads,Forms,Load pay") problems.push(`tabs: ${tabs.join(",")}`);
for (const selector of ['[data-locator-link="true"]', '[data-embed-code="true"]', "[data-office-scope]", '[aria-label^="Edit "]', "[data-free-movers], [aria-label='Client gets free movers or cleaning']"]) if (!(await page.locator(selector).count())) problems.push(`missing on the team's screen: ${selector}`);
if (!(await page.getByRole("button", { name: "Add" }).count())) problems.push("missing: Add");
await page.locator("[data-locator-row]").first().getByRole("button", { name: "Pay" }).click();
await page.waitForSelector('[data-report-pay-open="true"]');
await page.screenshot({ path: `${out}/team-1440-pay.png` });
await page.keyboard.press("Escape");
await page.reload({ waitUntil: "networkidle" });
for (const tab of ["Tools", "Leases", "Books", "Lists", "Leads", "Forms", "Load pay"]) { await page.getByRole("tab", { name: tab, exact: true }).click(); await page.waitForTimeout(250); }
await page.getByRole("tab", { name: "Tools", exact: true }).click();
const kinds = await page.locator("[data-leasing-kind]").count();
if (kinds !== 4) problems.push(`the team should have all four documents, got ${kinds}`);
await page.screenshot({ path: `${out}/team-1440-tools.png` });
const strays = [...seen].filter((path) => !path.startsWith("apartments.locator."));
if (strays.length) problems.push(`asked for something outside the team's routes: ${strays.join(", ")}`);
await browser.close();
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : `OK: the team's office is unchanged (${seen.size} team routes used, none of a subscriber's)`);
