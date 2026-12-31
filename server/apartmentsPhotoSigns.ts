import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { apartmentCommunities, apartmentPhotos } from "../drizzle/schema";
import { keepSignWords, signCounts, signCountsLine, signReadOrder, type SignCounts } from "../shared/apartmentsPhotoSigns";
import { getDb } from "./db";

/**
 * The sign check's reading pass (queue item 23, Dec 30 2026). Rules: shared/apartmentsPhotoSigns.ts.
 *
 * Every stored apartment photo is read once for words with the sign-reading step Builder Deals already has
 * (`recognizeDealPhotoWords`: Tesseract with the English data that ships in server/ocr; nothing is sent to anyone).
 * The words are kept on the photo. A photo is read from OUR OWN copy in our own storage; no community's website is
 * opened here. The pass is resumable: each photo is marked when it is read, a photo that fails is tried three
 * times and then left held back, and a round stops when its time is up or the process is short of memory.
 *
 * A community with no photo renters can see is read first, one photo per community in turn (`signReadOrder`), so
 * renters' cards get a picture back soonest. New photos (from the daily site read or added by hand) arrive unread
 * and are read by the next round.
 */

/**
 * One round's time, and the most photos it starts. Planned at 3 to 4 seconds a photo; measured on the host after
 * the first deploy (Dec 30 2026): 25 to 40 seconds. At 50 seconds a round every five minutes that was one or two
 * photos a round, days for 1,388 photos, with no photo on the public page meanwhile. A round now runs for four
 * and a half minutes of every five, behind the scheduler's answer, still one at a time.
 */
export const SIGN_ROUND_BUDGET_MS = 270_000;
export const SIGN_ROUND_LIMIT = 60;
/** No new photo is started past this much memory in use; the same guard the Builder Deals photo queue keeps. */
export const SIGN_RSS_STOP_MB = 380;
/** The owner's button reads this many, inside this much time. */
export const SIGN_PRESS_LIMIT = 10;
export const SIGN_PRESS_BUDGET_MS = 22_000;

export type SignPhoto = { id: number; storageKey: string; signTries: number };
export type SignPassDeps = {
  /** Unread photos that still have tries left, the first photo of each community first. */
  next: (limit: number) => Promise<SignPhoto[]>;
  /** Our own copy of the photo. */
  read: (storageKey: string) => Promise<Buffer>;
  /** The words in a picture, each with how sure the reader is (0 to 100). */
  words: (bytes: Buffer) => Promise<{ text: string; confidence: number }[]>;
  saveRead: (id: number, signWords: string, at: Date) => Promise<void>;
  saveFailed: (id: number, tries: number) => Promise<void>;
  clock?: () => number;
  /** Memory in use, in bytes. Left out = this process. */
  rss?: () => number;
};
export type SignPassResult = { read: number; failed: number; left: boolean; stopped: "done" | "time" | "memory" | "limit" };

/** One round of the pass. It never throws: a photo that cannot be read is counted and tried again another round. */
export async function runSignPass(deps: SignPassDeps, options: { budgetMs?: number; limit?: number } = {}): Promise<SignPassResult> {
  const clock = deps.clock ?? Date.now;
  const rss = deps.rss ?? (() => process.memoryUsage.rss());
  const budget = options.budgetMs ?? SIGN_ROUND_BUDGET_MS;
  const limit = Math.max(1, options.limit ?? SIGN_ROUND_LIMIT);
  const started = clock();
  const result: SignPassResult = { read: 0, failed: 0, left: false, stopped: "done" };
  // One more than the limit, so "is anything left" is known without a second look.
  const photos = await deps.next(limit + 1).catch(() => [] as SignPhoto[]);
  for (let index = 0; index < photos.length; index += 1) {
    const photo = photos[index];
    if (index >= limit) { result.left = true; result.stopped = "limit"; break; }
    if (clock() - started >= budget) { result.left = true; result.stopped = "time"; break; }
    if (rss() > SIGN_RSS_STOP_MB * 1024 * 1024) { result.left = true; result.stopped = "memory"; break; }
    try {
      const words = await deps.words(await deps.read(photo.storageKey));
      await deps.saveRead(photo.id, keepSignWords(words), new Date(clock()));
      result.read += 1;
    } catch {
      result.failed += 1;
      await deps.saveFailed(photo.id, photo.signTries + 1).catch(() => undefined);
    }
  }
  return result;
}

/** The picture as the reader likes it: upright, no wider or taller than 2,000, plain JPEG. Signs are small in a wide photo, so it is never shrunk further. */
export async function pictureForReading(bytes: Buffer): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  return sharp(bytes, { failOn: "none", limitInputPixels: 60_000_000 }).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
}

/** The real thing: our database, our storage, and the reader Builder Deals uses. */
export function signPassLiveDeps(db: NonNullable<Awaited<ReturnType<typeof getDb>>>): SignPassDeps {
  return {
    next: async (limit) => {
      // Every photo with our own copy, in showing order, so the order can put communities with no photo for renters first.
      const rows = await db.select({ id: apartmentPhotos.id, communityId: apartmentPhotos.communityId, storageKey: apartmentPhotos.storageKey, signWords: apartmentPhotos.signWords, signReadAt: apartmentPhotos.signReadAt, signTries: apartmentPhotos.signTries })
        .from(apartmentPhotos).where(and(eq(apartmentPhotos.active, true), isNotNull(apartmentPhotos.storageKey))).orderBy(asc(apartmentPhotos.sortOrder), asc(apartmentPhotos.id)).limit(60_000);
      const ids = Array.from(new Set(rows.filter((row) => row.signReadAt).map((row) => row.communityId)));
      const named = new Map<number, { name: string | null; address: string | null }>();
      for (let index = 0; index < ids.length; index += 1000) {
        for (const row of await db.select({ id: apartmentCommunities.id, name: apartmentCommunities.name, address: apartmentCommunities.address }).from(apartmentCommunities).where(inArray(apartmentCommunities.id, ids.slice(index, index + 1000)))) named.set(row.id, { name: row.name, address: row.address });
      }
      const byId = new Map(rows.map((row) => [row.id, row]));
      return signReadOrder(rows, named).slice(0, limit).map((id) => byId.get(id)!).filter((row) => Boolean(row.storageKey)).map((row) => ({ id: row.id, storageKey: row.storageKey as string, signTries: row.signTries }));
    },
    read: async (storageKey) => {
      const { storageGetSignedUrl } = await import("./storage");
      const response = await fetch(await storageGetSignedUrl(storageKey), { redirect: "error", signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error("photo_not_read");
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 14 * 1024 * 1024) throw new Error("photo_too_large");
      return pictureForReading(bytes);
    },
    words: async (bytes) => (await import("./dealsPhotos")).recognizeDealPhotoWords(bytes),
    saveRead: async (id, signWords, at) => { await db.update(apartmentPhotos).set({ signWords, signReadAt: at }).where(eq(apartmentPhotos.id, id)); },
    saveFailed: async (id, tries) => { await db.update(apartmentPhotos).set({ signTries: tries }).where(eq(apartmentPhotos.id, id)); },
  };
}

let roundRunning = false;
/** The scheduler's round: at most one at a time in this process. Counts only reach the log. */
export async function runDueSignPass(options: { budgetMs?: number; limit?: number } = {}): Promise<SignPassResult | { skipped: "busy" | "no_database" }> {
  if (roundRunning) return { skipped: "busy" };
  roundRunning = true;
  try {
    const db = await getDb();
    if (!db) return { skipped: "no_database" };
    const result = await runSignPass(signPassLiveDeps(db), options);
    if (result.read || result.failed) console.info(`[apartments-photo-signs] ${result.read} read, ${result.failed} not read, ${result.left ? "more waiting" : "none waiting"} (${result.stopped})`);
    return result;
  } catch {
    return { read: 0, failed: 0, left: true, stopped: "done" };
  } finally {
    roundRunning = false;
  }
}

export type SignStatus = { counts: SignCounts; line: string; namesHidden: boolean };
/** Where the check stands, for the owner's page. Counts and one sentence; no community is named and no read word is shown. */
export async function signStatus(namesHidden: boolean): Promise<SignStatus> {
  const empty: SignCounts = { photos: 0, read: 0, held: 0, waiting: 0, unreadable: 0, communitiesWithNone: 0, firstPhotoHeld: 0, communitiesWaiting: 0, readLastHour: 0 };
  const db = await getDb();
  if (!db) return { counts: empty, line: signCountsLine(empty), namesHidden };
  const [photos, communities] = await Promise.all([
    db.select({ communityId: apartmentPhotos.communityId, signWords: apartmentPhotos.signWords, signReadAt: apartmentPhotos.signReadAt, signTries: apartmentPhotos.signTries }).from(apartmentPhotos)
      .where(and(eq(apartmentPhotos.active, true), isNotNull(apartmentPhotos.storageKey))).orderBy(asc(apartmentPhotos.sortOrder), asc(apartmentPhotos.id)).limit(60_000),
    db.select({ id: apartmentCommunities.id, name: apartmentCommunities.name, address: apartmentCommunities.address }).from(apartmentCommunities).where(eq(apartmentCommunities.status, "live")).limit(20_000),
  ]);
  const counts = signCounts(photos, new Map(communities.map((row) => [row.id, { name: row.name, address: row.address }])));
  return { counts, line: signCountsLine(counts), namesHidden };
}
