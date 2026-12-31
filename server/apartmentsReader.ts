import { findFloorplansInText, RENDERED_TEXT_MAX } from "./apartmentsRenderedText";
import { macKeyMatches } from "./apartmentsRobotMac";
import { safeSiteUrl, sameSite, type SiteFloorplan } from "./apartmentsSiteParse";

/**
 * The reader's door (Dec 30, 2026). Peter: "Your job is to find a workaround ... No assuming ever."
 *
 * 74 of the 128 paying communities had no floor plans because their floor-plan pages are filled in by the
 * page's own script, which the site's reader never runs. A real browser on Peter's Mac (the one that is
 * "on Wi-Fi and open 24/7") opens those same public pages once a day and sends the words a visitor sees
 * here; server/apartmentsRenderedText.ts turns them into floor plans, rents and openings.
 *
 * What this door will and will not do:
 *   - It answers only to the key the Mac already holds (the texting robot's key; only its hash is stored).
 *   - It hands the Mac a list of paying communities' own public web addresses and ids. Nothing about pay,
 *     renters or contacts ever leaves through it.
 *   - A community whose site showed the site's reader a "prove you are a person" page, or whose robots.txt
 *     asked not to be read, is NEVER on the list: opening it in a real browser instead would be getting
 *     around the check. The Mac also stops at any such page it meets and reports it; that community then
 *     stays off the list for 30 days.
 *   - It takes page words only for a page on the community's own site (and, on a management company's site,
 *     only under that community's own address), so one place's plans are never saved onto another.
 *   - It writes floor plans only (marked "site:shown:"), the same columns the site's reader writes. Plans a
 *     locator typed by hand, pay, second-chance answers, photos and contacts are never touched.
 */

export const READER_DOOR_PATH = "/api/apartments/robot/reader";
export const READER_DOOR_MAX_BYTES = 300 * 1024;
export const READER_STALE_HOURS = 20;
export const READER_REFUSAL_DAYS = 30;
export const READER_LIST_MAX = 80;
export const READER_PAGES_MAX = 3;
export const READER_NOTES_SETTING = "apartments.readerNotes";
export const SITE_REFUSALS_SETTING = "apartments.siteRefusals";
/** Floor plans this door wrote carry this mark; the site's own reader replaces them the day it can read the page itself. */
export const SHOWN_SOURCE = "site:shown:";
/** Two empty reads in a row and the plans this door wrote are taken down: a plan nobody can confirm is not shown. */
export const READER_EMPTIES_BEFORE_CLEAR = 2;

export type ReaderSkip = "check" | "robots" | "unavailable";
export type ReaderNote = { at: string; plans: number; rents: number; open: number; empties: number; skip?: ReaderSkip };
export type ReaderNotes = Record<string, ReaderNote>;

export function readReaderNotes(raw: string | null | undefined): ReaderNotes {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: ReaderNotes = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const note = value as Partial<ReaderNote> | null;
      if (!/^\d{1,9}$/.test(id) || !note || typeof note.at !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(note.at)) continue;
      const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 999) : 0);
      out[id] = { at: note.at, plans: count(note.plans), rents: count(note.rents), open: count(note.open), empties: count(note.empties), ...(note.skip === "check" || note.skip === "robots" || note.skip === "unavailable" ? { skip: note.skip } : {}) };
    }
    return out;
  } catch { return {}; }
}

/** The ids the site's own reader was refused at (a person check, or robots.txt), by day. */
export function readSiteRefusals(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [id, day] of Object.entries(parsed as Record<string, unknown>)) if (/^\d{1,9}$/.test(id) && typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)) out[id] = day;
    return out;
  } catch { return {}; }
}

/**
 * Whether a page is the community's own. Same site always. Where the community's address is a page deep
 * inside a bigger site (a management company's "/communities/tx/san-antonio/brooksfield/"), the page must
 * sit at or under that address: the company's other communities live on the same site.
 */
export function pageBelongs(websiteUrl: string | null | undefined, pageUrl: string | null | undefined): boolean {
  const home = safeSiteUrl(websiteUrl);
  const page = safeSiteUrl(pageUrl);
  if (!home || !page || !sameSite(home, page)) return false;
  const base = home.pathname.replace(/\/+$/, "").toLowerCase();
  if (!base) return true;
  const path = page.pathname.replace(/\/+$/, "").toLowerCase();
  return path === base || path.startsWith(`${base}/`);
}

const PERSON_CHECK = /verify (?:that )?you(?:'| a)?re (?:a )?human|are you a robot|captcha|checking your browser|press (?:and|&) hold|unusual traffic|access denied|request blocked|attention required|security check/i;
/** Words a "prove you are a person" page uses. The Mac stops at such a page; this is the second lock. */
export const looksLikePersonCheck = (text: string) => PERSON_CHECK.test(text.slice(0, 4000));

export function readerDue(note: ReaderNote | undefined, now: Date): boolean {
  if (!note) return true;
  const age = now.getTime() - new Date(note.at).getTime();
  if (!Number.isFinite(age)) return true;
  if (note.skip === "check" || note.skip === "robots") return age > READER_REFUSAL_DAYS * 24 * 3_600_000;
  return age > READER_STALE_HOURS * 3_600_000;
}

export type ReaderCandidate = { id: number; websiteUrl: string; plansFromSiteReader: number };
export type ReaderStore = {
  /** Paying communities that are not paused and have a website, with how many floor plans the site's own reader holds for each. */
  candidates: () => Promise<ReaderCandidate[]>;
  /** Communities the site's own reader was refused at. */
  refused: () => Promise<Set<number>>;
  notes: () => Promise<ReaderNotes>;
  saveNotes: (notes: ReaderNotes) => Promise<void>;
  replacePlans: (communityId: number, plans: SiteFloorplan[], now: Date) => Promise<void>;
  clearPlans: (communityId: number) => Promise<void>;
};
export type ReaderDeps = { keyHash: string | null; store: ReaderStore };
export type ReaderAnswer = { status: number; json: Record<string, unknown> };

/** The communities the Mac may open today: the site's reader found no plans there and was not refused. */
export async function readerList(store: ReaderStore, now: Date): Promise<Array<{ id: number; url: string }>> {
  const [candidates, refused, notes] = await Promise.all([store.candidates(), store.refused(), store.notes()]);
  return candidates
    .filter((c) => c.plansFromSiteReader === 0 && !refused.has(c.id) && safeSiteUrl(c.websiteUrl) !== null && readerDue(notes[String(c.id)], now))
    .sort((a, b) => (notes[String(a.id)]?.at ?? "").localeCompare(notes[String(b.id)]?.at ?? "") || a.id - b.id)
    .slice(0, READER_LIST_MAX)
    .map((c) => ({ id: c.id, url: safeSiteUrl(c.websiteUrl)!.toString() }));
}

export async function handleReaderCall(deps: ReaderDeps | null, token: string | null, rawBody: string, now: Date): Promise<ReaderAnswer> {
  if (!deps) return { status: 503, json: { ok: false, error: "unavailable" } };
  if (!macKeyMatches(token, deps.keyHash)) return { status: 401, json: { ok: false, error: "unauthorized" } };
  let body: Record<string, unknown>;
  try { const parsed = JSON.parse(rawBody) as unknown; if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape"); body = parsed as Record<string, unknown>; } catch { return { status: 400, json: { ok: false, error: "bad_json" } }; }
  const { store } = deps;

  if (body.do === "list") return { status: 200, json: { ok: true, communities: await readerList(store, now) } };

  const id = typeof body.id === "number" && Number.isInteger(body.id) && body.id > 0 ? body.id : null;
  if (id === null) return { status: 400, json: { ok: false, error: "bad_id" } };
  const [candidates, refused, notes] = await Promise.all([store.candidates(), store.refused(), store.notes()]);
  const community = candidates.find((c) => c.id === id);
  // The same test the list uses, again: the Mac can only write to a community it was allowed to open.
  if (!community || community.plansFromSiteReader !== 0 || refused.has(id)) return { status: 409, json: { ok: false, error: "not_on_the_list" } };
  const before = notes[String(id)];
  if (before && (before.skip === "check" || before.skip === "robots") && !readerDue(before, now)) return { status: 409, json: { ok: false, error: "not_on_the_list" } };
  const save = async (note: ReaderNote) => { await store.saveNotes({ ...(await store.notes()), [String(id)]: note }); };

  if (body.do === "skip") {
    const why = body.why === "check" || body.why === "robots" || body.why === "unavailable" ? body.why : null;
    if (!why) return { status: 400, json: { ok: false, error: "bad_why" } };
    // A page that could not be opened once is tried again tomorrow; it does not take down what was read before.
    await save({ at: now.toISOString(), plans: before?.plans ?? 0, rents: before?.rents ?? 0, open: before?.open ?? 0, empties: before?.empties ?? 0, skip: why });
    if (why !== "unavailable") await store.clearPlans(id);
    return { status: 200, json: { ok: true } };
  }

  if (body.do !== "read") return { status: 400, json: { ok: false, error: "unknown_do" } };
  const pages = Array.isArray(body.pages) ? body.pages.slice(0, READER_PAGES_MAX) : [];
  let best: SiteFloorplan[] = [];
  let checked = false;
  for (const page of pages) {
    const url = (page as { url?: unknown } | null)?.url;
    const text = (page as { text?: unknown } | null)?.text;
    if (typeof url !== "string" || typeof text !== "string" || !pageBelongs(community.websiteUrl, url)) continue;
    if (looksLikePersonCheck(text)) { checked = true; continue; }
    const plans = findFloorplansInText(text.slice(0, RENDERED_TEXT_MAX), now.getTime());
    // One page's plans, never two pages' joined: the home page often repeats a few plans from the floor-plan page.
    if (plans.length > best.length) best = plans;
  }
  if (checked && !best.length) {
    await save({ at: now.toISOString(), plans: 0, rents: 0, open: 0, empties: 0, skip: "check" });
    await store.clearPlans(id);
    return { status: 200, json: { ok: true, plans: 0, skipped: "check" } };
  }
  const rents = best.filter((p) => p.rentMin !== null).length;
  const open = best.filter((p) => (p.availableCount !== null && p.availableCount > 0) || p.availableFrom !== null || p.availableNow).length;
  if (best.length) {
    await store.replacePlans(id, best, now);
    await save({ at: now.toISOString(), plans: best.length, rents, open, empties: 0 });
  } else {
    const empties = (before?.empties ?? 0) + 1;
    if (empties >= READER_EMPTIES_BEFORE_CLEAR) await store.clearPlans(id);
    await save({ at: now.toISOString(), plans: 0, rents: 0, open: 0, empties });
  }
  return { status: 200, json: { ok: true, plans: best.length, rents, open } };
}

/** For the owner's screen: what the Mac's reader has covered. Counts only. */
export function readerSummary(notes: ReaderNotes, now: Date): { read: number; withPlans: number; withRents: number; withOpenings: number; stoppedAtCheck: number; readToday: number; lastAt: string | null } {
  const all = Object.values(notes);
  const dayAgo = now.getTime() - 24 * 3_600_000;
  return {
    read: all.length,
    withPlans: all.filter((n) => n.plans > 0 && !n.skip).length,
    withRents: all.filter((n) => n.rents > 0 && !n.skip).length,
    withOpenings: all.filter((n) => n.open > 0 && !n.skip).length,
    stoppedAtCheck: all.filter((n) => n.skip === "check" || n.skip === "robots").length,
    readToday: all.filter((n) => new Date(n.at).getTime() > dayAgo).length,
    lastAt: all.reduce<string | null>((latest, n) => (!latest || n.at > latest ? n.at : latest), null),
  };
}
