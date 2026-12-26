/**
 * Looks at the "Commission sheet" part of the owner's page in a test browser with made-up answers (no server,
 * no database, no call to Google): off, a check that changes nothing, turned on, a load, and a held load with
 * "load it anyway".
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-sheet-preview.mts <out dir>
 */
import { chromium } from "playwright";
import superjson from "superjson";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const never = { day: null, at: null, status: "never", message: "It has not looked yet.", counts: null, reasons: [], tries: 0, lastRows: null, loadedAt: null, notes: [] };
const notes = ["Row 4412, The Residences at a Very Long Community Name on the Far North Side of Town: New community: needs a city and a market", "Row 5120: The percent could not be read."];
const held = { ...never, day: "2026-12-26", at: "2026-12-26T11:31:00.000Z", status: "held", message: "Held. Nothing was changed. Look at the sheet, then load it yourself if it is right.", reasons: ["It would take the pay off 148 of 150 paying complexes.", "The sheet has 2100 rows. Last time it had 5298."], lastRows: 5298, notes };

const problems: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
for (const width of [1440, 1024, 390]) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  let on = false;
  let state: typeof never | typeof held = never;
  let pins = { paying: 128, withPin: 50, without: 78, noStreet: 1, ready: 77, batch: 25, at: null as string | null, message: "" };
  page.on("pageerror", (error) => problems.push(`${width}: ${error.message}`));
  page.on("dialog", (dialog) => void dialog.accept());
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
    const body = route.request().postData() ?? "";
    const status = () => ({ on, state, tab: "Commissions", firstMinute: 330 });
    const answers = paths.map((path) => {
      const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });
      if (path === "apartments.admin.billingKeys") return ok({ secretKey: null, webhookSecret: null, open: false, webhookPath: "/api/apartments/billing/webhook" });
      if (path === "apartments.admin.mapPins") return ok(pins);
      if (path === "apartments.admin.placeMapPins") { pins = { ...pins, withPin: 73, without: 55, ready: 52, at: "2026-12-26T18:00:00.000Z", message: "Looked up 25: 23 put on the map, 2 left off because the answer was not surely that address." }; return ok({ message: pins.message, status: pins }); }
      if (path === "apartments.admin.sheetSync") return ok(status());
      if (path === "apartments.admin.setSheetSync") { on = !on; return ok(status()); }
      if (path === "apartments.admin.checkSheet") return ok({ status: "checked", message: "It would read 5298 rows: pay set or changed at 3, 2 new, 4 kept as an agent entered them.", counts: null, reasons: [], notes });
      if (path === "apartments.admin.loadSheet") {
        const force = /"force":true/.test(body);
        if (state.status === "held" && !force) return ok({ look: { status: "held", message: held.message, counts: null, reasons: held.reasons, notes }, status: status() });
        state = { ...never, day: "2026-12-26", at: "2026-12-26T11:31:00.000Z", status: "loaded", message: "Read 5298 rows: pay set or changed at 3, 2 new, 4 kept as an agent entered them.", lastRows: 5298, loadedAt: "2026-12-26T11:31:00.000Z", notes };
        return ok({ look: { status: "loaded", message: state.message, counts: null, reasons: [], notes }, status: status() });
      }
      return { error: superjson.serialize({ message: "preview", code: -32004, data: { code: "NOT_FOUND", httpStatus: 404 } }) };
    });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? answers : answers[0]) });
  });
  const shot = async (label: string) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${width} ${label}: page is ${wide}px wider than the screen`);
    await page.locator("[data-sheet-sync]").screenshot({ path: `${out}/sheet-${width}-${label}.png` });
  };
  const expectThat = (ok: boolean, label: string) => { if (!ok) problems.push(`${width}: ${label}`); };

  await page.goto(`${base}/apartments/admin`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-sheet-sync="off"]');
  await page.waitForSelector('[data-sheet-last="never"]');
  await shot("off");
  // A check changes nothing and says what it would do.
  await page.click('[data-sheet-check="true"]');
  await page.waitForSelector('[data-sheet-look="checked"]');
  expectThat((await page.locator('[data-sheet-sync="off"]').count()) === 1, "a check must not turn the daily read on");
  await shot("checked");
  await page.click('[data-sheet-toggle="true"]');
  await page.waitForSelector('[data-sheet-sync="on"]');
  await page.click('[data-sheet-load="true"]');
  await page.waitForSelector('[data-sheet-look="loaded"]');
  await page.waitForSelector('[data-sheet-last="loaded"]');
  await shot("loaded");
  // A held read: the reasons, and his own "load it anyway".
  state = held;
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-sheet-held="true"]');
  expectThat((await page.locator("[data-sheet-held] li").count()) === 2, "both reasons should show");
  await shot("held");
  await page.click('[data-sheet-force="true"]');
  await page.waitForSelector('[data-sheet-last="loaded"]');
  expectThat((await page.locator("[data-sheet-held]").count()) === 0, "the held box should go once it is loaded");
  const text = await page.locator("[data-sheet-sync]").innerText();
  expectThat(!/\d+\s?%|\$\d/.test(text), "no pay figure belongs on this part of the page");
  // Map pins (queue item 10): the count, one press, what it said. Counts only.
  await page.waitForSelector('[data-map-pins="78"]');
  expectThat(/50 of 128/.test(await page.locator('[data-map-pins-count="true"]').innerText()), "the map pin count should show");
  expectThat(/Put 25 on the map/.test(await page.locator('[data-map-pins-go="true"]').innerText()), "the button should say how many it will look up");
  await page.click('[data-map-pins-go="true"]');
  await page.waitForSelector('[data-map-pins="55"]');
  expectThat(/23 put on the map/.test(await page.locator('[data-map-pins-said="true"]').innerText()), "what the look-up did should show");
  const pinWide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (pinWide > 1) problems.push(`${width} map pins: page is ${pinWide}px wider than the screen`);
  await page.locator("[data-map-pins]").screenshot({ path: `${out}/pins-${width}.png` });
  await page.close();
}
await browser.close();
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "OK: no page errors, nothing wider than the screen");
process.exit(problems.length ? 1 : 0);
