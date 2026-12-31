import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { apartmentCommunities, apartmentPhotos } from "../drizzle/schema";
import { SIGN_ROUNDS_SETTING, addSignRound, keepSignWords, readSignRounds, signCounts, signCountsLine, signReadOrder, signRoundsLine, type SignCounts } from "../shared/apartmentsPhotoSigns";
import { getDb, getSiteSettings, setSiteSetting } from "./db";

/**
 * The sign check's reading pass (queue item 23, Dec 30 2026). Rules: shared/apartmentsPhotoSigns.ts.
 *
 * Every stored apartment photo is read once for words with the sign-reading step Builder Deals already has
 * (`recognizeDealPhotoWords`: Tesseract with the English data that ships in server/ocr; nothing is sent to anyone).
 * The words are kept on the photo. A photo is read from OUR OWN copy in our own storage; no community's website is
 * opened here. The pass is resumable: each photo is marked when it is read, a photo that fails is tried three
 * times and then left held back, and a round stops when its time is up or the process is short of memory.
 * It runs inside the scheduler's calls, never behind their answer (see SIGN_CALL_ANSWER_MS).
 *
 * A community with no photo renters can see is read first, one photo per community in turn (`signReadOrder`), so
 * renters' cards get a picture back soonest. New photos (from the daily site read or added by hand) arrive unread
 * and are read by the next round.
 */

/**
 * WHEN THE CHECK RUNS (queue item 36, Dec 31 2026). The host gives this server its processor while a call is being
 * answered and little or none after the answer (the scheduler's own limit is 30 s a call). Item 32 ran the check
 * for four and a half minutes BEHIND the scheduler's answer; measured on the live site the next morning that came
 * to about five photos an hour and then none. Worse, a photo caught half-read when the processor was taken away
 * ran into the reader's own 15-second limit when it came back, and that used up one of its three tries.
 *
 * So the check now runs INSIDE scheduler calls, which stay open for it: the apartments call every five minutes,
 * and the spare time of the Builder Deals photo calls (three every two minutes, idle since their backlog was
 * cleared). A call answers by SIGN_CALL_ANSWER_MS. No photo is started that is not expected to finish before the
 * answer. A photo that is cut off all the same (it fails after its call was answered) goes again without losing a
 * try. The picture already fetched and resized for it is kept in memory and it goes first in the next round, so
 * its next go is the reading alone (`readyPhotoFirst`); cut off a second time, or with no picture ready, it steps
 * behind the photos that were never cut off.
 */
export const SIGN_CALL_ANSWER_MS = 24_000;
/** A call with less time than this left starts no round. */
export const SIGN_MIN_WINDOW_MS = 10_000;
/** A round may always start a photo this early in its call, however slow the last ones were. */
export const SIGN_FIRST_MS = 5_000;
/** How long a photo is taken to need until this server has timed some. */
export const SIGN_TYPICAL_MS = 10_000;
/** With nothing waiting, the scheduler's calls do not look again for this long (new photos arrive with the daily read). */
export const SIGN_IDLE_MS = 10 * 60_000;
/** The most photos one round starts. */
export const SIGN_ROUND_LIMIT = 60;
/** The Builder Deals photo calls give their spare time to the check. Set to false to keep it to the apartments call. */
export const SIGN_RIDES_PHOTO_CALLS = true;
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
  /** The picture made ready for the reader (timed apart from the download). Left out = used as it is. */
  prepare?: (bytes: Buffer, storageKey: string) => Promise<Buffer>;
  /** The words in a picture, each with how sure the reader is (0 to 100). */
  words: (bytes: Buffer) => Promise<{ text: string; confidence: number }[]>;
  saveRead: (id: number, signWords: string, at: Date) => Promise<void>;
  saveFailed: (id: number, tries: number) => Promise<void>;
  clock?: () => number;
  /** Memory in use, in bytes. Left out = this process. */
  rss?: () => number;
};
export type SignPassResult = { read: number; failed: number; left: boolean; stopped: "done" | "time" | "memory" | "limit" };
/** What a round measured, filled in as it goes: photos cut off by the end of the call, and where the time went. */
export type SignRoundNotes = { cut: number; cutIds: number[]; listMs: number; fetchMs: number; resizeMs: number; readMs: number; slowestMs: number };
export const emptySignNotes = (): SignRoundNotes => ({ cut: 0, cutIds: [], listMs: 0, fetchMs: 0, resizeMs: 0, readMs: 0, slowestMs: 0 });
export type SignPassOptions = {
  /** No photo is started after this long. */
  budgetMs?: number;
  limit?: number;
  /** The caller answers its own call this long after the round starts; work after that may be cut off. Left out = the caller waits for the round. */
  answerByMs?: number;
  notes?: SignRoundNotes;
};

/** One round of the pass. It never throws: a photo that cannot be read is counted and tried again another round. */
export async function runSignPass(deps: SignPassDeps, options: SignPassOptions = {}): Promise<SignPassResult> {
  const clock = deps.clock ?? Date.now;
  const rss = deps.rss ?? (() => process.memoryUsage.rss());
  const budget = options.budgetMs ?? SIGN_CALL_ANSWER_MS;
  const limit = Math.max(1, options.limit ?? SIGN_ROUND_LIMIT);
  const notes = options.notes ?? emptySignNotes();
  const started = clock();
  const result: SignPassResult = { read: 0, failed: 0, left: false, stopped: "done" };
  // One more than the limit, so "is anything left" is known without a second look.
  const photos = await deps.next(limit + 1).catch(() => [] as SignPhoto[]);
  notes.listMs += clock() - started;
  for (let index = 0; index < photos.length; index += 1) {
    const photo = photos[index];
    if (index >= limit) { result.left = true; result.stopped = "limit"; break; }
    if (clock() - started >= budget) { result.left = true; result.stopped = "time"; break; }
    if (rss() > SIGN_RSS_STOP_MB * 1024 * 1024) { result.left = true; result.stopped = "memory"; break; }
    const began = clock();
    try {
      const bytes = await deps.read(photo.storageKey);
      const fetched = clock();
      const picture = deps.prepare ? await deps.prepare(bytes, photo.storageKey) : bytes;
      const resized = clock();
      const words = await deps.words(picture);
      const done = clock();
      await deps.saveRead(photo.id, keepSignWords(words), new Date(clock()));
      result.read += 1;
      // A photo that finished after the call was answered sat frozen for a while: its times say nothing about a photo's real cost.
      if (options.answerByMs === undefined || done - started <= options.answerByMs) {
        notes.fetchMs += fetched - began; notes.resizeMs += resized - fetched; notes.readMs += done - resized;
        notes.slowestMs = Math.max(notes.slowestMs, done - began);
      }
    } catch {
      // Cut off, not unreadable: the call had already been answered when this failed, and the processor may be taken
      // away from then on (the reader's own 15-second limit runs out while nothing is running). The try is not held
      // against the photo. A photo that fails while its call is still open has had a real try.
      const cutOff = options.answerByMs !== undefined && clock() - started > options.answerByMs;
      if (cutOff) { notes.cut += 1; notes.cutIds.push(photo.id); result.left = true; continue; }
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

/** How often each photo was cut off in this process: one that was goes behind the ones that never were, so no photo can hold up the line. */
const cutCounts = new Map<number, number>();
/** The last picture made ready for the reader and not read yet (one photo, at most 2,000 pixels a side): a photo cut off during its reading does not have to be fetched and resized again. */
let ready: { key: string; picture: Buffer } | null = null;

/** Photo ids in checking order, the ones cut off more often behind the others (the order is otherwise kept). */
export function behindTheCutOff(ids: readonly number[], cuts: ReadonlyMap<number, number> = cutCounts): number[] {
  return ids.map((id, index) => ({ id, index, cuts: cuts.get(id) ?? 0 })).sort((a, b) => a.cuts - b.cuts || a.index - b.index).map((item) => item.id);
}

/**
 * A photo cut off no more often than this, whose picture is still ready in memory, goes FIRST in the next round
 * (queue item 37, Dec 31 2026). Its next go is then the reading alone. Without this the ready picture was thrown
 * away by the next photo in line, so on a host where fetching, resizing and reading one photo together take longer
 * than a call, every photo was cut off in turn and none was ever finished. Cut off again with its picture ready,
 * it waits behind the others like any cut-off photo, so it still cannot hold up the line.
 */
export const SIGN_READY_FIRST_CUTS = 1;

/** `ids` in checking order, with the photo whose picture is ready moved to the front when it is still waiting and was not cut off too often. */
export function readyPhotoFirst(ids: readonly number[], readyId: number | null | undefined, cuts: ReadonlyMap<number, number> = cutCounts): number[] {
  if (readyId === null || readyId === undefined || !ids.includes(readyId) || (cuts.get(readyId) ?? 0) > SIGN_READY_FIRST_CUTS) return ids.slice();
  return [readyId, ...ids.filter((id) => id !== readyId)];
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
      const readyKey = ready?.key;
      const readyId = readyKey ? rows.find((row) => row.storageKey === readyKey)?.id ?? null : null;
      return readyPhotoFirst(behindTheCutOff(signReadOrder(rows, named)), readyId).slice(0, limit).map((id) => byId.get(id)!).filter((row) => Boolean(row.storageKey)).map((row) => ({ id: row.id, storageKey: row.storageKey as string, signTries: row.signTries }));
    },
    read: async (storageKey) => {
      if (ready?.key === storageKey) return ready.picture;
      const { storageGetSignedUrl } = await import("./storage");
      const response = await fetch(await storageGetSignedUrl(storageKey), { redirect: "error", signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error("photo_not_read");
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 14 * 1024 * 1024) throw new Error("photo_too_large");
      return bytes;
    },
    prepare: async (bytes, storageKey) => {
      if (ready?.key === storageKey && ready.picture === bytes) return bytes;
      const picture = await pictureForReading(bytes);
      ready = { key: storageKey, picture };
      return picture;
    },
    words: async (bytes) => (await import("./dealsPhotos")).recognizeDealPhotoWords(bytes),
    saveRead: async (id, signWords, at) => { await db.update(apartmentPhotos).set({ signWords, signReadAt: at }).where(eq(apartmentPhotos.id, id)); ready = null; cutCounts.set(id, 0); },
    saveFailed: async (id, tries) => { await db.update(apartmentPhotos).set({ signTries: tries }).where(eq(apartmentPhotos.id, id)); ready = null; },
  };
}

/** The round in flight in this process, if any: never two at once (one sign reader, and one photo at a time is plenty of memory). */
let current: Promise<unknown> | null = null;
/** Nothing was waiting at the last look: the scheduler's calls skip the look until then. */
let idleUntil = 0;
/** How long the last few photos took here, newest last. */
const recentPhotoMs: number[] = [];

/** How long a photo is expected to take: the slowest of the last three timed here. */
export function typicalPhotoMs(recent: readonly number[] = recentPhotoMs): number {
  const last = recent.slice(-3);
  return last.length ? Math.max(...last) : SIGN_TYPICAL_MS;
}

/** No photo is started later than this into a call of `windowMs`: early enough for a typical photo to finish before the answer. */
export function signStartBudget(windowMs: number, typicalMs: number): number {
  return Math.max(SIGN_FIRST_MS, windowMs - typicalMs - 1_000);
}

const roundsOnRecord = async () => readSignRounds((await getSiteSettings([SIGN_ROUNDS_SETTING])).find((row) => row.key === SIGN_ROUNDS_SETTING)?.value);

async function keepRoundFacts(result: SignPassResult, notes: SignRoundNotes, at: Date): Promise<void> {
  if (!result.read && !result.failed && !notes.cut) return;
  const before = await roundsOnRecord();
  await setSiteSetting(SIGN_ROUNDS_SETTING, JSON.stringify(addSignRound(before, { at: at.toISOString(), read: result.read, failed: result.failed, cut: notes.cut, listMs: notes.listMs, fetchMs: notes.fetchMs, resizeMs: notes.resizeMs, readMs: notes.readMs })));
}

/** One round against the real database, at most one at a time in this process. Counts only reach the log. */
export async function runDueSignPass(options: SignPassOptions = {}): Promise<SignPassResult | { skipped: "busy" | "no_database" }> {
  if (current) return { skipped: "busy" };
  const notes = options.notes ?? emptySignNotes();
  const round = (async (): Promise<SignPassResult | { skipped: "no_database" }> => {
    try {
      const db = await getDb();
      if (!db) return { skipped: "no_database" };
      const result = await runSignPass(signPassLiveDeps(db), { ...options, notes });
      for (const id of notes.cutIds) cutCounts.set(id, (cutCounts.get(id) ?? 0) + 1);
      if (cutCounts.size > 5_000) cutCounts.clear();
      if (notes.slowestMs) { recentPhotoMs.push(notes.slowestMs); recentPhotoMs.splice(0, Math.max(0, recentPhotoMs.length - 3)); }
      idleUntil = !result.left && !result.read && !result.failed ? Date.now() + SIGN_IDLE_MS : 0;
      if (result.read || result.failed || notes.cut) console.info(`[apartments-photo-signs] ${result.read} read, ${result.failed} not read, ${notes.cut} cut off, ${result.left ? "more waiting" : "none waiting"} (${result.stopped})`);
      await keepRoundFacts(result, notes, new Date()).catch(() => undefined);
      return result;
    } catch {
      return { read: 0, failed: 0, left: true, stopped: "done" };
    }
  })();
  current = round;
  try { return await round; } finally { if (current === round) current = null; }
}

/** `work`, or `late` when it has not finished in `ms`; the work carries on either way. */
async function within<T, L>(work: Promise<T>, ms: number, late: L): Promise<T | L> {
  let timer: NodeJS.Timeout | undefined;
  try { return await Promise.race([work, new Promise<L>((resolve) => { timer = setTimeout(() => resolve(late), Math.max(0, ms)); })]); }
  finally { if (timer) clearTimeout(timer); }
}

export type SignCallResult = SignPassResult | { skipped: "busy" | "no_database" | "no_time" | "nothing_waiting" } | { partial: true };

/**
 * The check inside one scheduler call that has `windowMs` left before it must answer. It gives back by then,
 * whatever happens. A round left over from an earlier call is waited for first (the open call is what lets its
 * last photo finish); then a new round starts photos only while a typical one still fits before the answer.
 */
export async function signCheckInCall(windowMs: number, run: (options: SignPassOptions) => Promise<SignPassResult | { skipped: "busy" | "no_database" }> = runDueSignPass, clock: () => number = Date.now): Promise<SignCallResult> {
  const started = clock();
  if (!(windowMs >= SIGN_MIN_WINDOW_MS)) return { skipped: "no_time" };
  if (started < idleUntil) return { skipped: "nothing_waiting" };
  if (current) await within(current.catch(() => undefined), windowMs, undefined);
  const left = windowMs - (clock() - started);
  if (current || left < SIGN_MIN_WINDOW_MS) return { skipped: "busy" };
  return within(run({ answerByMs: left, budgetMs: signStartBudget(left, typicalPhotoMs()), limit: SIGN_ROUND_LIMIT }), left, { partial: true as const });
}

/** Test seam: forgets the round in flight, the idle mark and the timings. Never called by product code. */
export function resetSignCheckForTests(state: { current?: Promise<unknown> | null; idleUntil?: number; recentMs?: number[] } = {}): void {
  current = state.current ?? null;
  idleUntil = state.idleUntil ?? 0;
  recentPhotoMs.splice(0, recentPhotoMs.length, ...(state.recentMs ?? []));
  cutCounts.clear();
  ready = null;
}

export type SignStatus = { counts: SignCounts; line: string; namesHidden: boolean; pace: string | null };
/** Where the check stands, for the owner's page. Counts and one sentence; no community is named and no read word is shown. */
export async function signStatus(namesHidden: boolean): Promise<SignStatus> {
  const empty: SignCounts = { photos: 0, read: 0, held: 0, waiting: 0, unreadable: 0, communitiesWithNone: 0, firstPhotoHeld: 0, communitiesWaiting: 0, readLastHour: 0 };
  const db = await getDb();
  if (!db) return { counts: empty, line: signCountsLine(empty), namesHidden, pace: null };
  const [photos, communities] = await Promise.all([
    db.select({ communityId: apartmentPhotos.communityId, signWords: apartmentPhotos.signWords, signReadAt: apartmentPhotos.signReadAt, signTries: apartmentPhotos.signTries }).from(apartmentPhotos)
      .where(and(eq(apartmentPhotos.active, true), isNotNull(apartmentPhotos.storageKey))).orderBy(asc(apartmentPhotos.sortOrder), asc(apartmentPhotos.id)).limit(60_000),
    db.select({ id: apartmentCommunities.id, name: apartmentCommunities.name, address: apartmentCommunities.address }).from(apartmentCommunities).where(eq(apartmentCommunities.status, "live")).limit(20_000),
  ]);
  const counts = signCounts(photos, new Map(communities.map((row) => [row.id, { name: row.name, address: row.address }])));
  const pace = counts.waiting ? signRoundsLine(await roundsOnRecord().catch(() => [])) : null;
  return { counts, line: signCountsLine(counts), namesHidden, pace };
}
