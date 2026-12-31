import { createHash } from "crypto";
import { lookup } from "dns/promises";
import { and, eq, isNotNull, ne, or, lt, isNull, asc } from "drizzle-orm";
import { apartmentCommunities, apartmentFloorplans, apartmentPhotos, type ApartmentCommunity } from "../drizzle/schema";
import { SITE_PAGE_BUDGET, SITE_USER_AGENT, findPages, isPrivateAddress, mergeReadings, photoIdentity, photoShapeOk, rangesFromFloorplans, readPage, robotsAllows, safeSiteUrl, sameSite, type SitePhoto, type SiteReading } from "./apartmentsSiteParse";
import { LEASING_EMAILS_SETTING, leasingEmailToWrite, noteLeasingEmail, readLeasingEmails } from "../shared/apartmentsLeasingEmail";
import { centralDate } from "@shared/apartments";
import { PHOTO_READS_SETTING, notePhotoRead, photoGaps, readPhotoReads, type PhotoGaps, type PhotoReadOutcome } from "@shared/apartmentsPhotoGaps";
import { noteSiteVisit } from "./apartmentsReaderLive";
import { signedRequestHeaders } from "./apartmentsBotAuth";
import { getDb } from "./db";
import { storagePut } from "./storage";

/**
 * Visiting a community's own public website and saving what it says
 * (Dec 21, 2026). One community at a time, a handful of pages, our bot named
 * in the user agent, robots.txt obeyed. Photos are copied into our own
 * storage; a photo is only ever served from there.
 *
 * Safety: the address must pass safeSiteUrl, every host is resolved and
 * refused if it points at a private or loopback address, redirects are
 * followed by hand and only within the same site, and every download is
 * capped. The parsing is in apartmentsSiteParse.ts.
 */

export const PAGE_TIMEOUT_MS = 12_000;
export const PAGE_MAX_BYTES = 2 * 1024 * 1024;
export const PHOTO_TIMEOUT_MS = 15_000;
export const PHOTO_MAX_BYTES = 12 * 1024 * 1024;
export const PHOTOS_PER_VISIT = 16;
export const VISIT_GAP_MS = 1_200;
export const REFRESH_MIN_HOURS = 6;

export type Resolver = (host: string) => Promise<string[]>;
export type SiteDeps = { fetcher?: typeof fetch; resolve?: Resolver; wait?: (ms: number) => Promise<void> };

const defaultResolve: Resolver = async (host) => (await lookup(host, { all: true })).map((entry) => entry.address);
const defaultWait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export class SiteVisitError extends Error {
  constructor(public readonly reason: "unsafe_address" | "blocked_by_robots" | "bot_check" | "unavailable" | "not_a_page" | "too_large" | "left_the_site") { super(reason); }
}

export const SITE_VISIT_MESSAGES: Record<SiteVisitError["reason"], string> = {
  unsafe_address: "That website address cannot be read. Check it starts with https:// and is the community's own site.",
  blocked_by_robots: "That website asks not to be read by programs, so nothing was taken. Add the details by hand.",
  bot_check: "That website checks that a visitor is a person, so a program may not read it. Nothing was taken. Add the details by hand.",
  unavailable: "That website did not answer. Try again later.",
  not_a_page: "That address is not a web page.",
  too_large: "That page is too large to read.",
  left_the_site: "That address sends visitors to a different website. Use the community's own address.",
};

async function assertPublicHost(url: URL, resolve: Resolver) {
  let addresses: string[];
  try { addresses = await resolve(url.hostname); } catch { throw new SiteVisitError("unavailable"); }
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new SiteVisitError("unsafe_address");
}

async function readCapped(response: Response, max: number): Promise<Buffer> {
  if (Number(response.headers.get("content-length")) > max) { await response.body?.cancel(); throw new SiteVisitError("too_large"); }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > max) throw new SiteVisitError("too_large");
      chunks.push(Buffer.from(next.value));
    }
  } finally { await reader.cancel().catch(() => undefined); }
  return Buffer.concat(chunks, length);
}

/** One GET with our user agent, signed with our own published key (apartmentsBotAuth.ts): host checked, redirects by hand (three at most, each signed for its own host), size capped. `stay` keeps redirects on one site. */
/**
 * A refusal that is a check for a person ("Just a moment...", a puzzle to solve) rather than a plain "no".
 * It is only ever recognised so the community can be listed for a person to add photos by hand.
 * Nothing here answers, waits out or gets around such a check.
 */
const BOT_CHECK_WORDS = /(just a moment|attention required|verify(?:ing)? (?:that )?you are (?:a )?human|are you (?:a )?human|checking your browser|enable javascript and cookies|captcha|pardon our interruption|access to this page has been denied|request unsuccessful\. incapsula)/i;
export function looksLikeBotCheck(status: number, headers: { get(name: string): string | null }, body: string): boolean {
  if (![401, 403, 429, 503].includes(status)) return false;
  if ((headers.get("cf-mitigated") ?? "").toLowerCase().includes("challenge")) return true;
  return BOT_CHECK_WORDS.test(body.slice(0, 20_000));
}

export async function politeGet(raw: string, options: { accept: string; maxBytes: number; timeoutMs: number; stay?: URL }, deps: SiteDeps = {}): Promise<{ url: URL; body: Buffer; contentType: string; status: number; botCheck?: boolean }> {
  const fetcher = deps.fetcher ?? fetch;
  const resolve = deps.resolve ?? defaultResolve;
  let url = safeSiteUrl(raw);
  if (!url) throw new SiteVisitError("unsafe_address");
  const signal = AbortSignal.timeout(options.timeoutMs);
  for (let hop = 0; hop <= 3; hop += 1) {
    await assertPublicHost(url, resolve);
    let response: Response;
    try { response = await fetcher(url, { redirect: "manual", signal, headers: { "user-agent": SITE_USER_AGENT, accept: options.accept, ...signedRequestHeaders(url) } }); } catch { throw new SiteVisitError("unavailable"); }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const next = safeSiteUrl(response.headers.get("location"), url.toString());
      if (!next || hop === 3) throw new SiteVisitError("unavailable");
      if (options.stay && !sameSite(next, options.stay)) throw new SiteVisitError("left_the_site");
      url = next;
      continue;
    }
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (!response.ok) {
      // The start of a refusal is read once, only to tell a check for a person from a plain "no". It is never answered.
      let said = "";
      if (contentType.includes("html") && [401, 403, 429, 503].includes(response.status)) { try { said = (await readCapped(response, 60_000)).toString("utf8"); } catch { /* too long to matter */ } }
      else await response.body?.cancel();
      return { url, body: Buffer.alloc(0), contentType, status: response.status, botCheck: looksLikeBotCheck(response.status, response.headers, said) };
    }
    return { url, body: await readCapped(response, options.maxBytes), contentType, status: response.status };
  }
  throw new SiteVisitError("unavailable");
}

export type SiteVisit = { reading: SiteReading; pages: string[]; skipped: string[] };

/**
 * Reads the community's home page and up to three more of its pages (floor
 * plans, gallery, specials). robots.txt is read first and obeyed page by
 * page; a home page it forbids ends the visit with nothing taken.
 */
export async function visitSite(rawUrl: string, deps: SiteDeps = {}): Promise<SiteVisit> {
  const wait = deps.wait ?? defaultWait;
  const home = safeSiteUrl(rawUrl);
  if (!home) throw new SiteVisitError("unsafe_address");
  let robots: string | null = null;
  try {
    const file = await politeGet(new URL("/robots.txt", home).toString(), { accept: "text/plain", maxBytes: 200_000, timeoutMs: PAGE_TIMEOUT_MS, stay: home }, deps);
    // A robots file we could not get (server error) is treated as "do not read": the cautious reading.
    if (file.status >= 500) throw new SiteVisitError("unavailable");
    robots = file.status === 200 && file.contentType.includes("text") ? file.body.toString("utf8") : null;
  } catch (error) {
    if (error instanceof SiteVisitError && error.reason !== "too_large" && error.reason !== "left_the_site") throw error;
  }
  if (!robotsAllows(robots, `${home.pathname}${home.search}`)) throw new SiteVisitError("blocked_by_robots");

  const readings: SiteReading[] = [];
  const pages: string[] = [];
  const skipped: string[] = [];
  const readOne = async (address: string, required: boolean) => {
    try {
      const page = await politeGet(address, { accept: "text/html,application/xhtml+xml", maxBytes: PAGE_MAX_BYTES, timeoutMs: PAGE_TIMEOUT_MS, stay: home }, deps);
      if (page.status !== 200) throw new SiteVisitError(page.botCheck ? "bot_check" : "unavailable");
      if (!page.contentType.includes("html")) throw new SiteVisitError("not_a_page");
      const html = page.body.toString("utf8");
      readings.push(readPage(html, page.url.toString()));
      pages.push(page.url.toString());
      return html;
    } catch (error) {
      if (required) throw error;
      skipped.push(address);
      return null;
    }
  };
  const homeHtml = await readOne(home.toString(), true);
  const more = homeHtml ? findPages(homeHtml, home.toString()) : [];
  for (const address of more.slice(0, SITE_PAGE_BUDGET - 1)) {
    const url = safeSiteUrl(address);
    if (!url || !robotsAllows(robots, `${url.pathname}${url.search}`)) { skipped.push(address); continue; }
    await wait(VISIT_GAP_MS);
    await readOne(address, false);
  }
  return { reading: mergeReadings(readings), pages, skipped };
}

/** Downloads one photo from the site or its image host. Returns null for anything that is not a usable picture. */
export async function fetchPhoto(photo: SitePhoto, deps: SiteDeps = {}): Promise<Buffer | null> {
  try {
    const result = await politeGet(photo.url, { accept: "image/avif,image/webp,image/jpeg,image/png", maxBytes: PHOTO_MAX_BYTES, timeoutMs: PHOTO_TIMEOUT_MS }, deps);
    // Some image hosts label a picture as a plain download; preparePhoto decides whether it really is one.
    const pictureType = result.contentType.startsWith("image/") || result.contentType.includes("octet-stream");
    if (result.status !== 200 || !pictureType || result.contentType.includes("svg") || result.body.length < 15_000) return null;
    return result.body;
  } catch {
    return null;
  }
}

export const photoStorageKey = (communityId: number, sourceUrl: string) => `apartments/photos/${communityId}/${createHash("sha256").update(sourceUrl).digest("hex").slice(0, 24)}.webp`;

/** The whole picture, never cropped: turned upright, made no wider than 2000 px, saved as WebP. Null when it is too small or the wrong shape. */
export async function preparePhoto(bytes: Buffer): Promise<{ data: Buffer; width: number; height: number } | null> {
  try {
    const sharp = (await import("sharp")).default;
    const image = sharp(bytes, { failOn: "none", limitInputPixels: 60_000_000 }).rotate();
    const meta = await image.metadata();
    const turned = (meta.orientation ?? 1) >= 5;
    const width = turned ? meta.height : meta.width;
    const height = turned ? meta.width : meta.height;
    if (!photoShapeOk(width, height)) return null;
    const out = await image.resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
    return { data: out.data, width: out.info.width, height: out.info.height };
  } catch {
    return null;
  }
}

export type RefreshResult = { ok: true; pages: number; floorplans: number; photosAdded: number; photosKept: number; special: string | null; specialChanged: boolean } | { ok: false; reason: SiteVisitError["reason"] | "no_website" | "too_soon" | "not_found"; message: string };

/**
 * Refreshes one community from its own website. Floor plans from the site
 * replace the ones the site gave us before (hand-entered plans are left
 * alone). New photos are added after the ones already there; nothing a
 * locator added is removed. The special is updated only when the site
 * states one. Pay and second-chance answers are never touched. Of the
 * contacts only a BLANK leasing email is filled, from the site's own
 * "mailto:" link (see fillLeasingEmail); a contact a person typed stays.
 */
export async function refreshCommunityFromSite(communityId: number, options: { force?: boolean } = {}, deps: SiteDeps = {}): Promise<RefreshResult> {
  const db = await getDb();
  if (!db) return { ok: false, reason: "unavailable", message: "Apartments are unavailable right now." };
  const [community] = await db.select().from(apartmentCommunities).where(eq(apartmentCommunities.id, communityId)).limit(1);
  if (!community) return { ok: false, reason: "not_found", message: "That community was not found." };
  if (!community.websiteUrl) return { ok: false, reason: "no_website", message: "Add the community's website first." };
  if (!options.force && community.lastSyncAt && Date.now() - community.lastSyncAt.getTime() < REFRESH_MIN_HOURS * 3_600_000) return { ok: false, reason: "too_soon", message: `This community was read less than ${REFRESH_MIN_HOURS} hours ago. Try again later.` };
  let visit: SiteVisit;
  try { visit = await visitSite(community.websiteUrl, deps); } catch (error) {
    const reason = error instanceof SiteVisitError ? error.reason : "unavailable";
    await db.update(apartmentCommunities).set({ lastSyncAt: new Date() }).where(eq(apartmentCommunities.id, community.id));
    if (!(await hasPhotos(community.id))) await recordPhotoRead(community.id, { ok: false, reason });
    // A site that asked our reader to prove it is a person, or said no in robots.txt, is never opened another way (the Mac's reader skips it).
    // Any other visit that got no page (no answer, an error, a wrong address) takes away the "let in" note: the newest visit decides.
    await noteSiteVisit(community.id, reason === "bot_check" || reason === "blocked_by_robots" ? "refused" : "no_page");
    return { ok: false, reason, message: SITE_VISIT_MESSAGES[reason] };
  }
  const { reading } = visit;
  const now = new Date();

  if (reading.floorplans.length) {
    await db.delete(apartmentFloorplans).where(and(eq(apartmentFloorplans.communityId, community.id), isNotNull(apartmentFloorplans.sourceKey)));
    await db.insert(apartmentFloorplans).values(reading.floorplans.map((plan) => ({ communityId: community.id, name: plan.name, beds: plan.beds, baths: plan.baths, sqft: plan.sqft, rentMin: plan.rentMin, rentMax: plan.rentMax, availableCount: plan.availableCount, availableFrom: plan.availableCount === 0 ? null : plan.availableFrom ?? (plan.availableNow ? centralDate(now) : null), sourceKey: `site:${plan.name.toLowerCase().slice(0, 150)}|${plan.beds}` })));
  }

  const existing = await db.select({ id: apartmentPhotos.id, sourceUrl: apartmentPhotos.sourceUrl, sortOrder: apartmentPhotos.sortOrder }).from(apartmentPhotos).where(eq(apartmentPhotos.communityId, community.id));
  // Matched by the picture, not by the exact address: a photo stored from a small-size address is the same photo at full size.
  const have = new Set(existing.map((row) => row.sourceUrl).filter((value): value is string => Boolean(value)).map(photoIdentity));
  let order = existing.reduce((highest, row) => Math.max(highest, row.sortOrder), -1) + 1;
  let photosAdded = 0;
  const wait = deps.wait ?? defaultWait;
  for (const photo of reading.photos) {
    if (existing.length + photosAdded >= PHOTOS_PER_VISIT) break;
    if (have.has(photoIdentity(photo.url))) continue;
    have.add(photoIdentity(photo.url));
    await wait(250);
    const bytes = await fetchPhoto(photo, deps);
    const prepared = bytes ? await preparePhoto(bytes) : null;
    if (!prepared) continue;
    const stored = await storagePut(photoStorageKey(community.id, photo.url), prepared.data, "image/webp", { unique: false }).catch(() => null);
    if (!stored) continue;
    await db.insert(apartmentPhotos).values({ communityId: community.id, sourceUrl: photo.url, storageKey: stored.key, caption: photo.caption, kind: photo.kind === "other" ? "other" : photo.kind, sortOrder: order, width: prepared.width, height: prepared.height });
    order += 1;
    photosAdded += 1;
  }

  const ranges = rangesFromFloorplans(reading.floorplans);
  const specialChanged = Boolean(reading.special) && reading.special !== community.specials;
  await db.update(apartmentCommunities).set({
    lastSyncAt: now,
    sourceUrl: visit.pages[0] ?? community.websiteUrl,
    ...(reading.floorplans.length ? { bedsMin: ranges.bedsMin, bedsMax: ranges.bedsMax, sqftMin: ranges.sqftMin, sqftMax: ranges.sqftMax, ...(ranges.rentMin !== null ? { rentMin: ranges.rentMin, rentMax: ranges.rentMax } : {}) } : {}),
    ...(specialChanged ? { specials: reading.special, specialsUpdatedAt: now } : {}),
  }).where(eq(apartmentCommunities.id, community.id));
  await recordPhotoRead(community.id, { ok: true, found: reading.photos.length, total: existing.length + photosAdded });
  await noteSiteVisit(community.id, "let_in");
  await fillLeasingEmail(community.id, community.leasingContactEmail, reading.email ?? null);
  return { ok: true, pages: visit.pages.length, floorplans: reading.floorplans.length, photosAdded, photosKept: existing.length, special: reading.special, specialChanged };
}

/**
 * The leasing office's own email, as its own page offers it (queue item 16: a guest card can only go where a
 * leasing address is on file). Filled only where the leasing email is blank, or still holds the address this
 * reader wrote before; an address a person typed is never replaced and nothing is ever cleared
 * (shared/apartmentsLeasingEmail.ts). The contact's name and phone, pay and second-chance answers are not touched.
 * A note that cannot be saved never fails the read.
 */
async function fillLeasingEmail(communityId: number, current: string | null, found: string | null) {
  if (!found) return;
  try {
    const { getSiteSettings, setSiteSetting } = await import("./db");
    const read = readLeasingEmails((await getSiteSettings([LEASING_EMAILS_SETTING]))[0]?.value ?? null);
    const write = leasingEmailToWrite(current, read[String(communityId)], found);
    if (!write) return;
    const db = await getDb();
    if (!db) return;
    await db.update(apartmentCommunities).set({ leasingContactEmail: write }).where(eq(apartmentCommunities.id, communityId));
    await setSiteSetting(LEASING_EMAILS_SETTING, JSON.stringify(noteLeasingEmail(read, communityId, write)));
  } catch { /* the address is found again on the next daily read */ }
}

async function hasPhotos(communityId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return true;
  const rows = await db.select({ id: apartmentPhotos.id }).from(apartmentPhotos).where(and(eq(apartmentPhotos.communityId, communityId), eq(apartmentPhotos.active, true))).limit(1);
  return rows.length > 0;
}

/**
 * Notes why a community came away with no photo (or clears its note once it has one), for the owner's
 * list. Kept in one site setting, so no new table. A note that cannot be saved never fails the read.
 */
async function recordPhotoRead(communityId: number, outcome: PhotoReadOutcome) {
  try {
    const { getSiteSettings, setSiteSetting } = await import("./db");
    const before = (await getSiteSettings([PHOTO_READS_SETTING]))[0]?.value ?? null;
    const reads = readPhotoReads(before);
    const after = JSON.stringify(notePhotoRead(reads, communityId, outcome, centralDate(new Date())));
    if (after !== JSON.stringify(reads)) await setSiteSetting(PHOTO_READS_SETTING, after);
  } catch { /* the list is a help, not a need */ }
}

/** The owner's screen: paying communities with no photo, and why. Names and counts only. */
export async function photoGapStatus(): Promise<PhotoGaps> {
  const db = await getDb();
  if (!db) return photoGaps([], {});
  const { getSiteSettings } = await import("./db");
  const rows = await db.select({ id: apartmentCommunities.id, name: apartmentCommunities.name, websiteUrl: apartmentCommunities.websiteUrl }).from(apartmentCommunities).where(and(paysUs(), ne(apartmentCommunities.status, "paused"))).limit(5000);
  const withPhoto = new Set((await db.selectDistinct({ communityId: apartmentPhotos.communityId }).from(apartmentPhotos).where(eq(apartmentPhotos.active, true))).map((row) => row.communityId));
  return photoGaps(rows.map((row) => ({ ...row, photos: withPhoto.has(row.id) ? 1 : 0 })), readPhotoReads((await getSiteSettings([PHOTO_READS_SETTING]))[0]?.value));
}

/**
 * The batch (admin): the communities that pay locators and have a website,
 * least recently read first, one after another with a pause between sites.
 * Kept to communities we have a referral relationship with on purpose: we
 * are showing their photos to send them renters.
 */
export async function refreshPayingCommunities(limit: number, deps: SiteDeps = {}): Promise<{ tried: number; ok: number; failed: Array<{ name: string; reason: string }> }> {
  const db = await getDb();
  if (!db) return { tried: 0, ok: 0, failed: [] };
  const stale = new Date(Date.now() - 24 * 3_600_000);
  const rows: Array<Pick<ApartmentCommunity, "id" | "name">> = await db.select({ id: apartmentCommunities.id, name: apartmentCommunities.name }).from(apartmentCommunities)
    .where(and(eq(apartmentCommunities.paysLocators, "yes"), ne(apartmentCommunities.status, "paused"), isNotNull(apartmentCommunities.websiteUrl), or(isNull(apartmentCommunities.lastSyncAt), lt(apartmentCommunities.lastSyncAt, stale))))
    .orderBy(asc(apartmentCommunities.lastSyncAt)).limit(Math.max(1, Math.min(limit, 25)));
  const wait = deps.wait ?? defaultWait;
  const failed: Array<{ name: string; reason: string }> = [];
  let ok = 0;
  for (const row of rows) {
    const result = await refreshCommunityFromSite(row.id, { force: true }, deps);
    if (result.ok) ok += 1; else failed.push({ name: row.name, reason: result.reason });
    await wait(VISIT_GAP_MS);
  }
  return { tried: rows.length, ok, failed };
}

/* ── the daily check ───────────────────────────────────────────────── */

/**
 * Every paying community's own site is read once a day (Peter, Dec 23 2026: "what floorplans are
 * available or taken daily ... so it's always updated"). The host's scheduler calls every five minutes;
 * each call reads communities that have not been read in DAILY_STALE_HOURS, least recently read first,
 * one after another, and stops starting new ones after DAILY_BATCH_BUDGET_MS. A community is claimed
 * (its last-read time is set) before its site is opened, so two overlapping calls never read the same
 * site. A site that fails is tried again the next day, not sooner.
 */
export const DAILY_STALE_HOURS = 20;
export const DAILY_BATCH_BUDGET_MS = 20_000;
export const DAILY_BATCH_LIMIT = 6;
/** Central time. Sites are read from 3 AM, so the morning's page is fresh, until 9 PM. */
export const DAILY_FIRST_HOUR = 3;
export const DAILY_LAST_HOUR = 21;

export type DailySitesResult = { checked: number; ok: number; failed: Array<{ name: string; reason: string }>; stoppedForTime: boolean; waiting: number };
export type DailySitesDeps = {
  /** Communities due for a read, least recently read first. */
  due: () => Promise<Array<{ id: number; name: string }>>;
  /** Marks one as being read now; false when another call got there first. */
  claim: (id: number) => Promise<boolean>;
  refresh: (id: number) => Promise<RefreshResult>;
  clock?: () => number;
  budgetMs?: number;
  limit?: number;
  wait?: (ms: number) => Promise<void>;
};

/** The order and the stopping rules of one daily-check call, apart from the database and the network. */
export async function runDailySiteBatch(deps: DailySitesDeps): Promise<DailySitesResult> {
  const clock = deps.clock ?? Date.now;
  const deadline = clock() + (deps.budgetMs ?? DAILY_BATCH_BUDGET_MS);
  const wait = deps.wait ?? defaultWait;
  const rows = await deps.due();
  const result: DailySitesResult = { checked: 0, ok: 0, failed: [], stoppedForTime: false, waiting: rows.length };
  for (const row of rows) {
    if (result.checked >= (deps.limit ?? DAILY_BATCH_LIMIT)) break;
    if (clock() >= deadline) { result.stoppedForTime = true; break; }
    if (!(await deps.claim(row.id))) { result.waiting -= 1; continue; }
    result.checked += 1;
    result.waiting -= 1;
    let outcome: RefreshResult;
    try { outcome = await deps.refresh(row.id); } catch { outcome = { ok: false, reason: "unavailable", message: SITE_VISIT_MESSAGES.unavailable }; }
    if (outcome.ok) result.ok += 1; else result.failed.push({ name: row.name, reason: outcome.reason });
    if (clock() < deadline) await wait(VISIT_GAP_MS);
  }
  return result;
}

/** A community we get paid by: marked as paying, or not yet marked and with pay on file. One marked "No" never counts. */
const paysUs = () => or(
  eq(apartmentCommunities.paysLocators, "yes"),
  and(isNull(apartmentCommunities.paysLocators), or(isNotNull(apartmentCommunities.commissionPercent), isNotNull(apartmentCommunities.commissionEscortPercent), isNotNull(apartmentCommunities.commissionFlat))),
);

export async function refreshDueApartmentSites(options: { clock?: () => number; budgetMs?: number } = {}, deps: SiteDeps = {}): Promise<DailySitesResult> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const clock = options.clock ?? Date.now;
  const staleBefore = () => new Date(clock() - DAILY_STALE_HOURS * 3_600_000);
  const dueNow = () => and(paysUs(), ne(apartmentCommunities.status, "paused"), isNotNull(apartmentCommunities.websiteUrl), or(isNull(apartmentCommunities.lastSyncAt), lt(apartmentCommunities.lastSyncAt, staleBefore())));
  return runDailySiteBatch({
    clock,
    budgetMs: options.budgetMs,
    wait: deps.wait,
    due: async () => db.select({ id: apartmentCommunities.id, name: apartmentCommunities.name }).from(apartmentCommunities).where(dueNow()).orderBy(asc(apartmentCommunities.lastSyncAt)).limit(500),
    claim: async (id) => {
      const claimed = await db.update(apartmentCommunities).set({ lastSyncAt: new Date(clock()) }).where(and(eq(apartmentCommunities.id, id), or(isNull(apartmentCommunities.lastSyncAt), lt(apartmentCommunities.lastSyncAt, staleBefore()))));
      return Number((claimed as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0) > 0;
    },
    refresh: (id) => refreshCommunityFromSite(id, { force: true }, deps),
  });
}

/* ── running a refresh in the background ───────────────────────────── */

type RefreshState = { running: boolean; startedAt: number; result: RefreshResult | null };
const refreshes = new Map<number, RefreshState>();
export const REFRESH_PARALLEL_MAX = 2;

/** Test hook. */
export function resetRefreshes() { refreshes.clear(); }

/**
 * A visit takes longer than a web request should wait (several pages, then
 * photos), so the button starts it and the page asks how it went. Two visits
 * at most run at once; the rest are told to try again in a minute.
 */
export function startRefresh(communityId: number, run: (id: number) => Promise<RefreshResult> = (id) => refreshCommunityFromSite(id)): { started: boolean; reason?: "already_running" | "busy" } {
  const current = refreshes.get(communityId);
  if (current?.running) return { started: false, reason: "already_running" };
  if (Array.from(refreshes.values()).filter((state) => state.running).length >= REFRESH_PARALLEL_MAX) return { started: false, reason: "busy" };
  const state: RefreshState = { running: true, startedAt: Date.now(), result: null };
  refreshes.set(communityId, state);
  void run(communityId)
    .then((result) => { state.result = result; })
    .catch(() => { state.result = { ok: false, reason: "unavailable", message: SITE_VISIT_MESSAGES.unavailable }; })
    .finally(() => { state.running = false; if (refreshes.size > 200) refreshes.forEach((entry, id) => { if (!entry.running && Date.now() - entry.startedAt > 3_600_000) refreshes.delete(id); }); });
  return { started: true };
}

export function refreshState(communityId: number): { running: boolean; result: RefreshResult | null } {
  const state = refreshes.get(communityId);
  return { running: Boolean(state?.running), result: state?.result ?? null };
}
