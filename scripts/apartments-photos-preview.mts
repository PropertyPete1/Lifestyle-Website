/**
 * Looks at the two photo screens in a test browser with made-up answers (no server, no database, no site read):
 * "Photos" on the owner's page (paying communities with no photo, and why), and the Photos block on a community's
 * edit sheet in the agent office (what is there, hide and show again, add by hand, a refused file).
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-photos-preview.mts <out dir>
 */
import { chromium } from "playwright";
import sharp from "sharp";
import superjson from "superjson";
import type { ApartmentCommunity } from "../drizzle/schema";
import { toLocatorApartment } from "../shared/apartments";
import { officeSummary } from "../shared/apartmentsOffice";
import { photoGaps } from "../shared/apartmentsPhotoGaps";
import { signCountsLine, signRoundsLine, type SignCounts } from "../shared/apartmentsPhotoSigns";
import { readerLines, type ReaderStatus } from "../server/apartmentsReader";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const NOW = new Date();
const names = ["The Residences at a Very Long Community Name on the Far North Side of Town", "Casa Bonita", "Medina Valley Flats", "Aster Flats", "Birch Hollow", "Cedar Park Lofts", "Dogwood Row", "Elm Row", "Fir Landing", "Ginkgo Square", "Holly Ridge", "Zinnia Court"];
const gaps = photoGaps(
  names.map((name, index) => ({ id: index + 1, name, websiteUrl: index === 4 ? null : "https://www.sample-community.com/", photos: index === 11 ? 9 : 0 })),
  { "1": { why: "bot_check", day: "2026-12-28" }, "2": { why: "bot_check", day: "2026-12-28" }, "3": { why: "bot_check", day: "2026-12-28" }, "4": { why: "blocked_by_robots", day: "2026-12-28" }, "6": { why: "none_found", day: "2026-12-28" }, "7": { why: "none_usable", day: "2026-12-28" }, "8": { why: "unavailable", day: "2026-12-28" }, "9": { why: "left_the_site", day: "2026-12-28" } },
);
// The sign check, with made-up counts: 40 photos, 12 read at first, 10 more each press.
let signsRead = 12;
const signs = () => { const counts: SignCounts = { photos: 40, read: Math.min(40, signsRead), held: 2, waiting: Math.max(0, 40 - signsRead), unreadable: 0, communitiesWithNone: 3, firstPhotoHeld: 1, communitiesWaiting: 3, readLastHour: 12 }; return { counts, line: signCountsLine(counts), namesHidden: true, pace: signRoundsLine([{ at: NOW.toISOString(), read: 2, failed: 0, cut: 1, listMs: 900, fetchMs: 3_200, resizeMs: 1_100, readMs: 13_400 }, { at: NOW.toISOString(), read: 1, failed: 0, cut: 0, listMs: 700, fetchMs: 1_500, resizeMs: 600, readMs: 6_900 }]) }; };
// The Mac's page reader, with made-up counts.
const readerStatus: ReaderStatus = { read: 30, withPlans: 23, withRents: 19, withOpenings: 7, stoppedAtCheck: 1, readToday: 30, lastAt: new Date(NOW.getTime() - 3_600_000).toISOString(), mayOpen: 37, dueNow: 4, waiting: 2, refused: 34 };
const rows = names.slice(0, 3).map((name, index) => ({
  id: index + 1, handle: (index + 1).toString(16).padStart(16, "0"), name, managementCompany: "Sample Management", address: `${1200 + index} Example Pkwy`, city: "San Antonio", state: "TX", zip: "78258", market: "san-antonio", areaLabel: "Stone Oak",
  lat: null, lng: null, websiteUrl: "https://www.sample-community.com/", phone: null, yearBuilt: 2015, bedsMin: 1, bedsMax: 3, rentMin: 1100 + index * 100, rentMax: 2200, sqftMin: null, sqftMax: null, amenities: null, petPolicy: null, specials: null, specialsUpdatedAt: null,
  acceptsBrokenLease: false, acceptsEviction: false, acceptsLowCredit: false, incomeRestricted: false, acceptsFelony: false, acceptsMisdemeanor: false, acceptsForeclosure: false, acceptsBankruptcy: false, secondChanceNotes: null,
  leasingContactName: "Lee Leasing", leasingContactEmail: null, leasingContactPhone: null, commissionPercent: 100, commissionEscortPercent: null, commissionFlat: null, commissionBonus: null, commissionBasis: "market_rent", commissionNotes: null,
  commissionSetByTeamId: 7, commissionSetByName: "Trey", commissionSetAt: NOW, commissionConfirmed: true, paysLocators: "yes", commissionConfirmedOn: NOW.toISOString().slice(0, 10), sourceKey: null, source: "bulk", sourceUrl: null, lastSyncAt: null,
  status: "live", createdAt: NOW, updatedAt: NOW,
})) as unknown as ApartmentCommunity[];
const swatch = async (r: number, g: number, b: number) => `data:image/png;base64,${(await sharp({ create: { width: 400, height: 300, channels: 3, background: { r, g, b } } }).png().toBuffer()).toString("base64")}`;
const good = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: { r: 90, g: 140, b: 170 } } }).jpeg().toBuffer();
const small = await sharp({ create: { width: 320, height: 200, channels: 3, background: { r: 200, g: 90, b: 90 } } }).jpeg().toBuffer();

const problems: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
for (const width of [1440, 1024, 390]) {
  signsRead = 12;
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const seen = new Set<string>();
  let photos = [
    { id: 1, url: await swatch(120, 150, 90), caption: "Front entrance", kind: "exterior", shown: true, byHand: false },
    { id: 2, url: await swatch(70, 120, 160), caption: null, kind: "amenity", shown: true, byHand: false },
    { id: 3, url: await swatch(160, 130, 90), caption: null, kind: "interior", shown: false, byHand: true },
  ];
  page.on("pageerror", (error) => problems.push(`${width}: page error: ${error.message}`));
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
    const sent = route.request().postData() ?? "";
    const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });
    const answers = paths.map((path) => {
      seen.add(path);
      if (path === "apartments.admin.billingKeys") return ok({ secretKey: null, webhookSecret: null, open: false, webhookPath: "/api/apartments/billing/webhook" });
      if (path === "apartments.admin.photoGaps") return ok(gaps);
      if (path === "apartments.admin.photoSigns") return ok(signs());
      if (path === "apartments.admin.reader") return ok({ ...readerStatus, lines: readerLines(readerStatus, NOW) });
      if (path === "apartments.admin.readPhotoSigns") { signsRead += 10; return ok({ round: { read: 10, failed: 0, left: true, busy: false }, status: signs() }); }
      if (path.startsWith("apartments.admin.")) return { error: superjson.serialize({ message: "preview", code: -32004, data: { code: "NOT_FOUND", httpStatus: 404 } }) };
      if (path === "apartments.locator.me") return ok({ name: "Steven Example", firstName: "Steven", email: "steven@example.com", phoneE164: "+12105550100", fubLinked: true, teamLead: true, broker: false, books: true, linkPath: "/apartments/u/steven" });
      if (path === "apartments.locator.catalog") return ok({ apartments: rows.map((row) => toLocatorApartment(row)), total: 3, withoutPay: 0 });
      if (path === "apartments.locator.office") return ok({ scope: "mine", ...officeSummary({ lists: [], leads: [], leases: [] }), sheetNotice: null });
      if (path === "apartments.locator.refreshStatus") return ok({ running: false, result: null, lastReadAt: null });
      if (path === "apartments.locator.communityPhotos") return ok({ photos, shown: photos.filter((photo) => photo.shown).length, limit: 40 });
      if (path === "apartments.locator.showPhoto") { const id = Number(/"photoId":(\d+)/.exec(sent)?.[1]); photos = photos.map((photo) => (photo.id === id ? { ...photo, shown: !photo.shown } : photo)); return ok({ ok: true, shown: true }); }
      if (path === "apartments.locator.addPhoto") {
        // The same answer the server gives a picture that is too small; a big one is added.
        if (sent.length < 6000) return { error: superjson.serialize({ message: "That photo is too small or the wrong shape. Use a whole picture at least 800 wide and 450 tall, not a strip or a screenshot of a corner.", code: -32600, data: { code: "BAD_REQUEST", httpStatus: 400 } }) };
        photos = [...photos, { id: photos.length + 1, url: "data:image/jpeg;base64," + good.toString("base64"), caption: null, kind: "exterior", shown: true, byHand: true }];
        return ok({ ok: true, id: photos.length });
      }
      return ok(path.endsWith("forms") ? { starter: [], forms: [] } : path.endsWith("books") ? { canEnterQb: false, leases: [] } : []);
    });
    const failed = answers.some((answer) => "error" in answer);
    await route.fulfill({ status: failed && !url.searchParams.has("batch") ? 400 : failed ? 207 : 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? answers : answers[0]) });
  });
  const notWide = async (label: string) => { const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (wide > 1) problems.push(`${width} ${label}: page is ${wide}px wider than the screen`); };
  const expectThat = (ok: boolean, label: string) => { if (!ok) problems.push(`${width}: ${label}`); };

  // The owner's page: who has no photo, and why.
  await page.goto(`${base}/apartments/admin`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-photo-gaps="11"]');
  const section = page.locator("[data-photo-gaps]");
  const said = await section.innerText();
  expectThat(/1 of 12 paying communities have photos\. 11 have none\./.test(said), "the count should show");
  expectThat((await page.locator('[data-photo-gap-group="bot_check"] li').count()) === 3, "the three bot-check communities should be listed");
  expectThat(/never gets around/.test(await page.locator('[data-photo-gap-group="bot_check"]').innerText()), "it must say the check is never worked around");
  for (const key of ["asked_not_to", "no_website", "wrong_address", "none_found", "none_usable", "no_answer", "not_read_yet"]) expectThat((await page.locator(`[data-photo-gap-group="${key}"]`).count()) === 1, `the group ${key} should show`);
  expectThat(!/\d+\s?%|\$\d|https?:/.test(said), "no pay figure and no web address belongs on this part of the page");
  // The sign check: where it stands in one sentence, and a button that checks ten more.
  const signLine = () => page.locator('[data-photo-signs-line="true"]').innerText();
  expectThat(/12 of 40 photos have been checked for signs\. 2 show a name, a street number, a phone number or a web address and are kept from renters\. 28 are still waiting/.test(await signLine()), "the sign check should say where it stands");
  const pace = await page.locator('[data-photo-signs-pace="true"]').innerText();
  expectThat(/^The last 2 rounds checked 3 photos: about [\d.]+ seconds a photo/.test(pace) && /it goes again/.test(pace), "the sign check should say how the last rounds went");
  await page.click('[data-photo-signs-read="true"]');
  await page.waitForSelector('[data-photo-signs-said="true"]');
  expectThat(/Checked 10 more\. More are waiting\./.test(await page.locator('[data-photo-signs-said="true"]').innerText()), "the button should say what it did");
  expectThat(/22 of 40 photos/.test(await signLine()), "the count should move after a press");
  expectThat(!/\d+\s?%|\$\d|https?:/.test(await page.locator("[data-photo-signs]").innerText()), "no pay figure and no web address belongs in the sign check");
  await notWide("owner photos");
  await section.screenshot({ path: `${out}/photos-owner-${width}.png` });
  // The Mac's page reader: coverage in counts, and which pages it may, may not yet, and never will open.
  const reader = page.locator("[data-page-reader]");
  await page.waitForSelector('[data-page-reader-lines="true"]');
  const readerSaid = await reader.innerText();
  expectThat(/floor plans for 23 communities, 19 with a rent, 7 with openings/.test(readerSaid), "the reader's coverage should show");
  expectThat(/It may open 37 communities' pages \(4 due now\)/.test(readerSaid) && /2 more are held back/.test(readerSaid) && /34 are never opened/.test(readerSaid), "it should say what it may open, what waits and what it never opens");
  expectThat(!/\d+\s?%|\$\d|https?:/.test(readerSaid), "no pay figure and no web address belongs in the reader block");
  await reader.scrollIntoViewIfNeeded();
  await notWide("owner page reader");
  await reader.screenshot({ path: `${out}/reader-owner-${width}.png` });

  // The agent office: the Photos block on a community's edit sheet.
  await page.goto(`${base}/apartments/team`, { waitUntil: "networkidle" });
  // The grid's Edit button sits at the far end of a row that scrolls sideways; press the one this width shows.
  await page.waitForSelector('[aria-label^="Edit "]', { state: "attached" });
  await page.evaluate(() => { const buttons = Array.from(document.querySelectorAll<HTMLElement>('[aria-label^="Edit "]')); (buttons.find((button) => button.offsetParent !== null) ?? buttons[0]).click(); });
  await page.waitForSelector('[data-community-photos="2"]');
  const block = page.locator("[data-community-photos]");
  expectThat((await block.locator("li[data-photo-shown]").count()) === 3, "three photos should show, the hidden one too");
  expectThat(/From their page/.test(await block.innerText()) && /Added by hand · hidden/.test(await block.innerText()), "each photo should say where it came from");
  await block.locator('[data-photo-toggle="2"]').click();
  await page.waitForSelector('[data-community-photos="1"]');
  await block.locator('[data-photo-toggle="2"]').click();
  await page.waitForSelector('[data-community-photos="2"]');
  await block.locator('input[type="file"]').setInputFiles([{ name: "front.jpg", mimeType: "image/jpeg", buffer: good }, { name: "tiny.jpg", mimeType: "image/jpeg", buffer: small }]);
  await page.waitForSelector('[data-photo-said="true"]');
  await page.waitForSelector('[data-community-photos="3"]');
  const result = await block.locator('[data-photo-said="true"]').innerText();
  expectThat(/Added 1 photo\./.test(result), "it should say one photo was added");
  expectThat(/tiny\.jpg: That photo is too small/.test(result), "it should say why the small one was refused");
  expectThat(!Array.from(seen).some((path) => path.startsWith("apartments.office.")), "the team's screen must not ask a subscriber's route");
  await notWide("edit sheet photos");
  await block.scrollIntoViewIfNeeded();
  await block.screenshot({ path: `${out}/photos-edit-${width}.png` });
  await page.close();
}
await browser.close();
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log("photos walkthrough: owner's list and the edit sheet pass at 1440, 1024 and 390 wide");
