/**
 * Looks at an outside agent's own apartment search link (queue item 14) in a test browser with made-up answers:
 * the open page (their brokerage on it, none of ours, no free movers offer), asking about a place, the same page
 * inside a frame for their website, a closed page, and the link on their own account page (open and not yet open).
 * No server, no database, nothing sent.
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-agent-page-preview.mts <out dir>
 */
import { chromium } from "playwright";
import superjson from "superjson";
import type { ApartmentCommunity } from "../drizzle/schema";
import { forRenter, toPublicApartment } from "../shared/apartments";
import { AGENT_PAGE_CLOSED, agentEmbedSnippet, agentPagePath, agentPageProblems } from "../shared/apartmentsAgentPage";
import { brokerProfileProblems } from "../shared/apartmentsSubscription";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const NOW = new Date();
const community = (id: number, name: string, percent: number): ApartmentCommunity => ({
  id, handle: id.toString(16).padStart(16, "0"), name, managementCompany: "Mgmt Co", address: `${id} Oak St`, city: "San Antonio", state: "TX", zip: "78201", market: "san-antonio", areaLabel: "Stone Oak", lat: null, lng: null,
  websiteUrl: "https://zzcomplex.example", phone: "210-555-0199", yearBuilt: 2019, bedsMin: 1, bedsMax: 2, rentMin: 1200, rentMax: 1800, sqftMin: null, sqftMax: null, amenities: null, petPolicy: null, specials: "6 weeks free", specialsUpdatedAt: NOW,
  acceptsBrokenLease: false, acceptsEviction: false, acceptsLowCredit: false, incomeRestricted: false, acceptsFelony: false, acceptsMisdemeanor: false, acceptsForeclosure: false, acceptsBankruptcy: false, secondChanceNotes: null,
  leasingContactName: null, leasingContactEmail: null, leasingContactPhone: null, commissionPercent: percent, commissionEscortPercent: null, commissionFlat: null, commissionBonus: 263, commissionBasis: "market_rent",
  commissionNotes: null, commissionSetByTeamId: null, commissionSetByName: null, commissionSetAt: NOW, commissionConfirmed: true, paysLocators: "yes", commissionConfirmedOn: "2026-12-21", sourceKey: null, source: "bulk",
  sourceUrl: null, lastSyncAt: null, status: "live", createdAt: NOW, updatedAt: NOW,
} as ApartmentCommunity);
// What the real routes hand an agent's renter: the renter's view with the brokerage's own offer taken off (137% would carry it on ours).
const apartments = [community(1, "The Residences at Stone Oak Ranch", 137), community(2, "Birch Creek Flats", 80), community(3, "Cedar Hollow", 100)].map((row) => forRenter({ ...toPublicApartment(row, "hidden"), moveInPerk: false }));
const BROKER = { brokerageName: "Hill Country Homes & Very Long Brokerage Name Realty Group of Central Texas", brokerageLicense: "9001234", brokerName: "Dana Cole", brokerPhone: "512-555-0100", brokerEmail: "dana@hch.example", addressLine: "100 Main St", cityLine: "Austin, TX 78701" };
const NOTICES = { agent: "Jo Rivers", brokerage: BROKER.brokerageName, license: "9001234", iabsUrl: "https://hch.example/iabs.pdf" };
const SLUG = "jo-rivers";
const ORIGIN = "https://lifestyledesignrealty.com";
const account = (open: boolean) => ({
  name: "Jo Rivers", firstName: "Jo", email: "jo@example.com", phoneDisplay: "(512) 555-0142", licenseNumber: "712345", broker: open ? BROKER : { ...BROKER, brokerName: "" }, brokerProblems: open ? [] : brokerProfileProblems({ ...BROKER, brokerName: "" }),
  billing: { legalName: "", taxId: "", payBy: "", payNote: "" }, billingProblems: ["Pick how your brokerage is paid."], iabsUrl: null, status: "trialing",
  access: { open: true, reason: "trial", line: "Your free trial is on: 6 days left.", daysLeft: 6 }, plan: { priceLabel: "$19.99", every: "month", trialDays: 7 }, trialAvailable: false,
  license: { state: "active", verified: true, line: "License 712345 is active with the Texas Real Estate Commission." }, monthlyEmail: true, crm: { kind: "none", connected: false, last4: null }, memberSince: NOW.toISOString(),
  page: open ? { open: true, problems: [], url: `${ORIGIN}${agentPagePath(SLUG)}`, embedCode: agentEmbedSnippet(ORIGIN, SLUG) }
    : { open: false, problems: agentPageProblems({ officeOpen: true, licenseVerified: true, brokerageComplete: false }), url: null, embedCode: null },
});

const problems: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
for (const width of [1440, 1024, 390]) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${width}: ${error.message}`));
  let accountOpen = true;
  const asked: Array<{ path: string; input: Record<string, unknown> }> = [];
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
    const raw = route.request().method() === "GET" ? url.searchParams.get("input") : route.request().postData();
    const inputs = (() => { try { return JSON.parse(raw ?? "{}"); } catch { return {}; } })();
    const answers = paths.map((path, index) => {
      const input = (superjson.deserialize(inputs[index] ?? inputs) ?? {}) as Record<string, unknown>;
      asked.push({ path, input });
      const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });
      const closed = input.p !== SLUG;
      if (path === "apartments.catalog") return ok(closed ? { closed: true, apartments: [], reveal: "hidden", locator: null, list: null, consentText: "", notices: null }
        : { closed: false, apartments, reveal: "hidden", locator: { name: "Jo Rivers", firstName: "Jo", brokerage: NOTICES.brokerage }, list: null, consentText: `By tapping Send, you agree that Jo Rivers of ${NOTICES.brokerage} may call and text you about apartments at the number you entered.`, notices: NOTICES });
      if (path === "apartments.community") return ok(apartments.find((apartment) => apartment.handle === input.handle) ?? apartments[0]);
      if (path === "apartments.inquire") return ok({ ok: true, locatorFirstName: "Jo" });
      if (path === "apartments.subscriber.me") return ok({ signedIn: true, account: account(accountOpen), paymentsOpen: true, hasBilling: true });
      if (path === "apartments.subscriber.plan") return ok({ name: "Lifestyle Design Locators", priceLabel: "$19.99", every: "month", trialDays: 7, state: "Texas", termsText: "", teamPay: true });
      return { error: superjson.serialize({ message: "preview", code: -32004, data: { code: "NOT_FOUND", httpStatus: 404 } }) };
    });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? answers : answers[0]) });
  });
  const look = async (label: string, theirs: boolean) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${width} ${label}: page is ${wide}px wider than the screen`);
    const text = await page.evaluate(() => document.body.innerText);
    const html = await page.content();
    if (/Lifestyle Design Realty/i.test(text)) problems.push(`${width} ${label}: our brokerage's name is on an outside agent's page`);
    if (/free movers|2 hours of movers/i.test(text)) problems.push(`${width} ${label}: the brokerage's own free movers offer is on an outside agent's page`);
    if (/zzcomplex\.example|210-555-0199/.test(html)) problems.push(`${width} ${label}: a complex's own website or phone is on the page`);
    if (/\b(137|263)\b|commission|bonus/i.test(text)) problems.push(`${width} ${label}: something about pay is on the page`);
    const links = await page.evaluate(() => Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? ""));
    if (links.some((href) => /drive\.google\.com|^\/$|\/apartments\/team|\/apartments\/agents|\/deals/.test(href))) problems.push(`${width} ${label}: a link to our own pages or notices is on an outside agent's page`);
    if (theirs && !/Texas brokerage license #9001234/.test(text)) problems.push(`${width} ${label}: their license number is missing`);
    if (theirs && !links.includes(NOTICES.iabsUrl)) problems.push(`${width} ${label}: their IABS link is missing`);
    await page.screenshot({ path: `${out}/agent-page-${width}-${label}.png`, fullPage: true });
  };

  // 1. The open page.
  await page.goto(`${base}/apartments?p=${SLUG}`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-agent-page="open"] [data-apartment-card]');
  await page.waitForTimeout(300);
  if (!(await page.locator('[data-apartments-broker-header="true"]').count())) problems.push(`${width} open: their brokerage's header is missing`);
  if (await page.locator('[data-apartments-header="true"]').count()) problems.push(`${width} open: our own header is on their page`);
  if (!/Shared by Jo Rivers/i.test(await page.locator('[data-apartments-locator="true"]').innerText())) problems.push(`${width} open: the page does not say whose it is`);
  if ((await page.locator('[data-apartment-card]').count()) !== 3) problems.push(`${width} open: the communities are not all listed`);
  if (await page.locator('[data-apartments-toggles="true"] button').count() !== 1) problems.push(`${width} open: the toggles should be "Has a special" only`);
  await look("open", true);

  // 2. Asking about a place: the page's name rides along, and no team link or list does.
  await page.locator('[data-apartment-card] button:has-text("Ask about this")').first().click();
  await page.waitForSelector("#apt-name");
  if (!/Jo Rivers of Hill Country Homes/.test(await page.locator('[data-apartment-consent="true"]').innerText())) problems.push(`${width} ask: the consent line is not to the agent`);
  await look("ask", false);
  // The keyboard stays in the open form: 40 Tabs forward and 40 back never land on the page behind it,
  // Escape closes it, and focus goes back to the button that opened it.
  const inForm = () => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
  if (!(await inForm())) problems.push(`${width} ask: opening the form did not move focus into it`);
  const stops = new Set<string>();
  for (const key of ["Tab", "Shift+Tab"]) for (let press = 0; press < 40; press++) {
    await page.keyboard.press(key);
    if (!(await inForm())) { problems.push(`${width} ask: ${key} left the open form`); break; }
    stops.add(await page.evaluate(() => document.activeElement?.id || document.activeElement?.getAttribute("aria-label") || document.activeElement?.tagName || ""));
  }
  for (const want of ["apt-name", "apt-phone", "Close"]) if (!stops.has(want)) problems.push(`${width} ask: Tab never reached ${want}`);
  await page.keyboard.press("Escape");
  await page.waitForSelector("#apt-name", { state: "detached" });
  if (!(await page.evaluate(() => /Ask about this/.test(document.activeElement?.textContent ?? "")))) problems.push(`${width} ask: closing the form did not put focus back on the button that opened it`);
  await page.locator('[data-apartment-card] button:has-text("Ask about this")').first().click();
  await page.waitForSelector("#apt-name");
  await page.fill("#apt-name", "Ana Renter");
  await page.fill("#apt-phone", "210-555-0143");
  await page.check('[data-apartment-consent-box="true"]');
  await page.locator('form button[type="submit"]').click();
  await page.waitForSelector('[data-apartment-sent="true"]');
  if (!/Jo will text or call/.test(await page.locator('[data-apartment-sent="true"]').innerText())) problems.push(`${width} ask: the thank-you does not name the agent`);
  const sent = asked.filter((call) => call.path === "apartments.inquire").pop()?.input ?? {};
  if (sent.p !== SLUG || sent.a !== undefined || sent.list !== undefined) problems.push(`${width} ask: the request did not go in as this agent's page only (${JSON.stringify({ p: sent.p, a: sent.a, list: sent.list })})`);
  await look("sent", false);

  // 3. A team link or a list token in the same address is dropped: the page is the agent's and nothing else.
  asked.length = 0;
  await page.goto(`${base}/apartments?p=${SLUG}&a=peter-allen&list=${"a".repeat(48)}`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-agent-page="open"] [data-apartment-card]');
  const catalog = asked.find((call) => call.path === "apartments.catalog")?.input ?? {};
  if (catalog.p !== SLUG || catalog.a !== undefined || catalog.list !== undefined) problems.push(`${width} mixed address: a team link or list rode along (${JSON.stringify(catalog)})`);

  // 4. The same search inside a frame on their own website.
  await page.goto(`${base}/apartments?p=${SLUG}&embed=1`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-apartments-embed="true"] [data-apartment-card]');
  await page.waitForTimeout(200);
  await look("embed", true);

  // 5. A closed page: a name nobody has, and an agent whose office shut.
  for (const name of ["nobody-here", "closed"]) {
    await page.goto(`${base}/apartments?p=${name}`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-agent-page="closed"]');
    const text = await page.evaluate(() => document.body.innerText);
    if (!text.includes(AGENT_PAGE_CLOSED.title)) problems.push(`${width} closed (${name}): the closed line is missing`);
    if (await page.locator("[data-apartment-card], a, form, input").count()) problems.push(`${width} closed (${name}): a closed page shows a community, a link or a form`);
    await look(`closed-${name}`, false);
  }

  // 6. Their account page: the link, Copy, and the code for their website.
  await page.goto(`${base}/apartments/agents`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-my-link="open"]');
  const shown = await page.locator('[data-my-link-url="true"]').innerText();
  if (shown.trim() !== `lifestyledesignrealty.com/apartments/with/${SLUG}`) problems.push(`${width} account: the link reads "${shown}"`);
  await page.locator('[data-my-link-copy="true"]').click();
  const copiedLink = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
  if (copiedLink !== null && copiedLink !== `${ORIGIN}/apartments/with/${SLUG}`) problems.push(`${width} account: Copy my link copied "${copiedLink}"`);
  await page.locator('[data-my-link-embed="true"]').click();
  const copiedCode = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
  if (copiedCode !== null && !copiedCode.includes(`/apartments?p=${SLUG}&embed=1`)) problems.push(`${width} account: the website code copied "${copiedCode}"`);
  const wideAccount = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (wideAccount > 1) problems.push(`${width} account: page is ${wideAccount}px wider than the screen`);
  await page.screenshot({ path: `${out}/agent-page-${width}-account-open.png`, fullPage: true });

  accountOpen = false;
  await page.goto(`${base}/apartments/agents`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-my-link="closed"]');
  if (await page.locator('[data-my-link-copy="true"]').count()) problems.push(`${width} account: a link is offered while the page may not open`);
  if (!/Finish My brokerage/.test(await page.locator('[data-my-link="closed"]').innerText())) problems.push(`${width} account: it does not say what is still needed`);
  await page.screenshot({ path: `${out}/agent-page-${width}-account-needs.png`, fullPage: true });
  await context.close();
}
await browser.close();
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "OK: an outside agent's own search page carries their brokerage and none of ours, no offer, no pay; a closed page shows nothing; the account page gives the link and the website code; nothing wider than the screen");
process.exit(problems.length ? 1 : 0);
