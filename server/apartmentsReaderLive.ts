import express, { type Express, type Request, type Response } from "express";
import { and, eq, inArray, isNotNull, isNull, like, ne, or } from "drizzle-orm";
import { apartmentCommunities, apartmentFloorplans } from "../drizzle/schema";
import { centralDate } from "@shared/apartments";
import { PHOTO_READS_SETTING, readPhotoReads } from "@shared/apartmentsPhotoGaps";
import { MAC_KEY_SETTING } from "../shared/apartmentsRobotMac";
import { READER_DOOR_MAX_BYTES, READER_DOOR_PATH, READER_NOTES_SETTING, SHOWN_SOURCE, SITE_CLEAN_READS_SETTING, SITE_REFUSALS_SETTING, afterSiteVisit, handleReaderCall, readReaderNotes, readSiteCleanReads, readSiteRefusals, readerLines, readerPlan, readerSummary, recentlyClean, type ReaderDeps, type ReaderStore, type SiteVisitOutcome } from "./apartmentsReader";
import { macBearer } from "./apartmentsRobotMac";
import { rangesFromFloorplans } from "./apartmentsSiteParse";
import { getDb, getSiteSettings, setSiteSetting } from "./db";

/**
 * The reader's door on the site's own database (Dec 30, 2026). It reads paying communities' ids and public
 * web addresses, and writes floor plans marked "site:shown:" plus the bedroom, size and rent ranges the
 * site's own reader also writes. Nothing else.
 */

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** A community we get paid by: marked as paying, or not yet marked and with pay on file. One marked "No" never counts. (Same rule as the daily site read.) */
const paysUs = () => or(
  eq(apartmentCommunities.paysLocators, "yes"),
  and(isNull(apartmentCommunities.paysLocators), or(isNotNull(apartmentCommunities.commissionPercent), isNotNull(apartmentCommunities.commissionEscortPercent), isNotNull(apartmentCommunities.commissionFlat))),
);

export function readerDbStore(db: Db): ReaderStore {
  const setting = async (key: string) => (await getSiteSettings([key]))[0]?.value ?? null;
  return {
    candidates: async () => {
      const rows = await db.select({ id: apartmentCommunities.id, websiteUrl: apartmentCommunities.websiteUrl }).from(apartmentCommunities)
        .where(and(paysUs(), ne(apartmentCommunities.status, "paused"), isNotNull(apartmentCommunities.websiteUrl))).limit(5000);
      if (!rows.length) return [];
      const plans = await db.select({ communityId: apartmentFloorplans.communityId, sourceKey: apartmentFloorplans.sourceKey }).from(apartmentFloorplans)
        .where(and(inArray(apartmentFloorplans.communityId, rows.map((row) => row.id)), like(apartmentFloorplans.sourceKey, "site:%")));
      const fromSiteReader = new Map<number, number>();
      for (const plan of plans) if (!plan.sourceKey?.startsWith(SHOWN_SOURCE)) fromSiteReader.set(plan.communityId, (fromSiteReader.get(plan.communityId) ?? 0) + 1);
      return rows.map((row) => ({ id: row.id, websiteUrl: row.websiteUrl as string, plansFromSiteReader: fromSiteReader.get(row.id) ?? 0 }));
    },
    refused: async () => {
      const ids = new Set<number>();
      for (const [id, read] of Object.entries(readPhotoReads(await setting(PHOTO_READS_SETTING)))) if (read.why === "bot_check" || read.why === "blocked_by_robots") ids.add(Number(id));
      for (const id of Object.keys(readSiteRefusals(await setting(SITE_REFUSALS_SETTING)))) ids.add(Number(id));
      return ids;
    },
    cleanlyRead: async (now) => recentlyClean(readSiteCleanReads(await setting(SITE_CLEAN_READS_SETTING)), now),
    notes: async () => readReaderNotes(await setting(READER_NOTES_SETTING)),
    saveNotes: async (notes) => { await setSiteSetting(READER_NOTES_SETTING, JSON.stringify(notes)); },
    replacePlans: async (communityId, plans, now) => {
      await db.delete(apartmentFloorplans).where(and(eq(apartmentFloorplans.communityId, communityId), like(apartmentFloorplans.sourceKey, `${SHOWN_SOURCE}%`)));
      const seen = new Set<string>();
      const rows = plans.map((plan) => ({ plan, key: `${SHOWN_SOURCE}${plan.name.toLowerCase().slice(0, 120)}|${plan.beds}|${plan.sqft ?? ""}`.slice(0, 190) })).filter(({ key }) => (seen.has(key) ? false : (seen.add(key), true)));
      await db.insert(apartmentFloorplans).values(rows.map(({ plan, key }) => ({
        communityId, name: plan.name.slice(0, 120), beds: plan.beds, baths: plan.baths, sqft: plan.sqft, rentMin: plan.rentMin, rentMax: plan.rentMax, availableCount: plan.availableCount,
        availableFrom: plan.availableCount === 0 ? null : plan.availableFrom ?? (plan.availableNow ? centralDate(now) : null), sourceKey: key,
      })));
      const ranges = rangesFromFloorplans(plans);
      await db.update(apartmentCommunities).set({ bedsMin: ranges.bedsMin, bedsMax: ranges.bedsMax, sqftMin: ranges.sqftMin, sqftMax: ranges.sqftMax, ...(ranges.rentMin !== null ? { rentMin: ranges.rentMin, rentMax: ranges.rentMax } : {}) }).where(eq(apartmentCommunities.id, communityId));
    },
    clearPlans: async (communityId) => { await db.delete(apartmentFloorplans).where(and(eq(apartmentFloorplans.communityId, communityId), like(apartmentFloorplans.sourceKey, `${SHOWN_SOURCE}%`))); },
  };
}

/**
 * The site's own reader calls this after every visit, however it went. Met a person check or a robots.txt "no":
 * on the refused list (never on the Mac's list), and floor plans the Mac wrote there earlier come down at once.
 * Let in: off the refused list, today noted as a clean visit. No page to read (no answer, an error, a wrong
 * address): the clean visit is taken away. The Mac is handed only communities whose NEWEST visit by our own
 * reader was let in, so a site that turns our reader away today is not opened with a real browser tonight.
 */
export async function noteSiteVisit(communityId: number, outcome: SiteVisitOutcome) {
  try {
    const settings = await getSiteSettings([SITE_REFUSALS_SETTING, SITE_CLEAN_READS_SETTING]);
    const value = (key: string) => settings.find((row) => row.key === key)?.value ?? null;
    const next = afterSiteVisit(readSiteRefusals(value(SITE_REFUSALS_SETTING)), readSiteCleanReads(value(SITE_CLEAN_READS_SETTING)), communityId, outcome, centralDate(new Date()));
    if (next.refusals) await setSiteSetting(SITE_REFUSALS_SETTING, JSON.stringify(next.refusals));
    if (next.cleanReads) await setSiteSetting(SITE_CLEAN_READS_SETTING, JSON.stringify(next.cleanReads));
    if (outcome === "refused") {
      const db = await getDb();
      if (db) await db.delete(apartmentFloorplans).where(and(eq(apartmentFloorplans.communityId, communityId), like(apartmentFloorplans.sourceKey, `${SHOWN_SOURCE}%`)));
    }
  } catch { /* a note that cannot be saved never fails the read */ }
}

/** The older name: true = refused, false = let in. */
export const noteSiteRefusal = (communityId: number, refused: boolean) => noteSiteVisit(communityId, refused ? "refused" : "let_in");

async function doorDeps(): Promise<ReaderDeps | null> {
  const db = await getDb();
  if (!db) return null;
  const keyHash = (await getSiteSettings([MAC_KEY_SETTING]))[0]?.value || null;
  return { keyHash, store: readerDbStore(db) };
}

export const READER_DOOR_CALLS_PER_HOUR = 600;
export const READER_DOOR_AUTH_FAILURES_PER_HOUR = 20;
const authFailures = new Map<string, number[]>();
let calls: number[] = [];
const lastHour = (list: number[], now: number) => list.filter((at) => now - at < 60 * 60_000);

/** Reads at most 300 KB as raw bytes for the reader's door only, ahead of the app-wide JSON parser. */
export function registerReaderDoorBodyLimit(app: Express) {
  const raw = express.raw({ type: () => true, limit: READER_DOOR_MAX_BYTES });
  app.use(READER_DOOR_PATH, (req, res, next) => {
    if (req.method !== "POST") return next();
    raw(req, res, (error?: unknown) => {
      if (!error) return next();
      const status = (error as { type?: string }).type === "entity.too.large" ? 413 : 400;
      res.status(status).json({ ok: false, error: status === 413 ? "body_too_large" : "unreadable_body" });
    });
  });
}

/** Counts wrong keys per address and calls per hour, then answers. Never logs a key or a page. */
export function registerReaderDoor(app: Express) {
  app.post(READER_DOOR_PATH, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const now = new Date();
      const at = now.getTime();
      const ip = req.ip || req.socket?.remoteAddress || "unknown";
      const failures = lastHour(authFailures.get(ip) ?? [], at);
      if (failures.length >= READER_DOOR_AUTH_FAILURES_PER_HOUR) { res.setHeader("Retry-After", "3600"); return res.status(429).json({ ok: false, error: "too_many_failed_keys" }); }
      calls = lastHour(calls, at);
      if (calls.length >= READER_DOOR_CALLS_PER_HOUR) { res.setHeader("Retry-After", "600"); return res.status(429).json({ ok: false, error: "rate_limited" }); }
      if (!Buffer.isBuffer(req.body)) return res.status(500).json({ ok: false, error: "server_misconfigured" });
      const answer = await handleReaderCall(await doorDeps(), macBearer(req.headers.authorization), req.body.toString("utf8"), now);
      if (answer.status === 401) {
        if (authFailures.size > 10_000) authFailures.clear();
        authFailures.set(ip, [...failures, at]);
        res.setHeader("WWW-Authenticate", "Bearer");
      } else calls.push(at);
      return res.status(answer.status).json(answer.json);
    } catch (error) {
      console.error("[apartments-reader] failed", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
      return res.status(500).json({ ok: false, error: "failed" });
    }
  });
}

/** The owner's screen: what the Mac's reader has covered, and how many communities it may open, is waiting on, or will never open. Counts only. */
export async function readerStatus() {
  const now = new Date();
  const notes = readReaderNotes((await getSiteSettings([READER_NOTES_SETTING]))[0]?.value);
  const db = await getDb();
  const plan = db ? await readerPlan(readerDbStore(db), now).catch(() => null) : null;
  const status = { ...readerSummary(notes, now), mayOpen: plan ? plan.mayOpen : null, dueNow: plan ? plan.list.length : null, waiting: plan ? plan.waiting : null, refused: plan ? plan.refused : null };
  return { ...status, lines: readerLines(status, now) };
}
