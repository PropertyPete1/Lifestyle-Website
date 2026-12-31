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
 *   - The NEWEST visit by the site's own reader decides. A page that let it in on Monday and gave it nothing on
 *     Tuesday (no answer, an error) is off the list until the next clean visit.
 *   - Floor plans it wrote come down when the Mac may no longer look at that page: at once where the site's
 *     reader was turned away, after a few days anywhere else it has left the list.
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
/** The day the site's own reader last opened each community's page and was let in (no person check, no robots.txt "no", the page answered). */
export const SITE_CLEAN_READS_SETTING = "apartments.siteCleanReads";
/**
 * The Mac may open a page only when the site's own reader was let in there within this many days. Without that
 * a site that turns our reader away (or simply never answers it) could still be opened by a real browser, which
 * is getting around the refusal. No clean visit on record = not on the Mac's list.
 */
export const READER_CLEAN_DAYS = 3;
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
/** The ids the site's own reader was let in at, by day (same shape as the refusals). */
export const readSiteCleanReads = readSiteRefusals;

/** The ids whose clean visit is recent enough to count. A day is a Central date; a day of slack covers the clock change at midnight. */
export function recentlyClean(cleanReads: Record<string, string>, now: Date): Set<number> {
  const oldest = now.getTime() - (READER_CLEAN_DAYS + 1) * 24 * 3_600_000;
  const ids = new Set<number>();
  for (const [id, day] of Object.entries(cleanReads)) {
    const at = Date.parse(`${day}T00:00:00Z`);
    if (Number.isFinite(at) && at >= oldest && at <= now.getTime() + 24 * 3_600_000) ids.add(Number(id));
  }
  return ids;
}

/** How a visit by the site's own reader went: let in, turned away (a person check or robots.txt), or no page to read (no answer, an error, a wrong address). */
export type SiteVisitOutcome = "let_in" | "refused" | "no_page";

/**
 * What one visit by the site's own reader changes on the two lists. The NEWEST visit decides.
 * Refused: on the refusals, off the clean visits. Let in: off the refusals, today on the clean visits.
 * No page (the site did not answer our reader today, answered with an error, or the address is wrong): off the
 * clean visits and nothing else. A page that let our reader in on Monday and gave it nothing on Tuesday is not
 * opened with a real browser on Tuesday night: only the next clean visit puts it back on the Mac's list.
 * Clean visits older than 30 days are dropped. Returns null for a list that does not change, so nothing is
 * written for it. (true and false are the older way of saying refused and let in.)
 */
export function afterSiteVisit(refusals: Record<string, string>, cleanReads: Record<string, string>, communityId: number, visit: SiteVisitOutcome | boolean, today: string): { refusals: Record<string, string> | null; cleanReads: Record<string, string> | null } {
  const outcome: SiteVisitOutcome = visit === true ? "refused" : visit === false ? "let_in" : visit;
  const key = String(communityId);
  let nextRefusals: Record<string, string> | null = null;
  let nextClean: Record<string, string> | null = null;
  if (outcome === "let_in") {
    if (refusals[key]) { nextRefusals = { ...refusals }; delete nextRefusals[key]; }
    if (cleanReads[key] !== today) {
      const cutoff = Date.parse(`${today}T00:00:00Z`) - 30 * 24 * 3_600_000;
      nextClean = Object.fromEntries(Object.entries(cleanReads).filter(([, day]) => Date.parse(`${day}T00:00:00Z`) >= cutoff));
      nextClean[key] = today;
    }
  } else {
    if (outcome === "refused" && !refusals[key]) nextRefusals = { ...refusals, [key]: today };
    if (cleanReads[key]) { nextClean = { ...cleanReads }; delete nextClean[key]; }
  }
  return { refusals: nextRefusals, cleanReads: nextClean };
}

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
  /** Communities the site's own reader was let in at within the last few days (READER_CLEAN_DAYS). */
  cleanlyRead: (now: Date) => Promise<Set<number>>;
  notes: () => Promise<ReaderNotes>;
  saveNotes: (notes: ReaderNotes) => Promise<void>;
  replacePlans: (communityId: number, plans: SiteFloorplan[], now: Date) => Promise<void>;
  clearPlans: (communityId: number) => Promise<void>;
};
export type ReaderDeps = { keyHash: string | null; store: ReaderStore };
export type ReaderAnswer = { status: number; json: Record<string, unknown> };

export type ReaderPlan = {
  list: Array<{ id: number; url: string }>;
  /** Paying communities with no floor plans from the site's own reader that the Mac is allowed to open (due today or not). */
  mayOpen: number;
  /** Paying communities with no floor plans that the site's own reader has not been let in at lately: held back until it has. */
  waiting: number;
  /** Paying communities with no floor plans where the site's own reader was refused: never opened another way. */
  refused: number;
};

/**
 * The communities the Mac may open today: the site's own reader found no plans there, was not refused, AND was
 * let in within the last few days. The last part is what makes "not refused" a fact instead of a guess.
 */
export async function readerPlan(store: ReaderStore, now: Date): Promise<ReaderPlan> {
  const [candidates, refused, clean, notes] = await Promise.all([store.candidates(), store.refused(), store.cleanlyRead(now), store.notes()]);
  const noPlans = candidates.filter((c) => c.plansFromSiteReader === 0 && safeSiteUrl(c.websiteUrl) !== null);
  const open = noPlans.filter((c) => !refused.has(c.id) && clean.has(c.id));
  return {
    list: open
      .filter((c) => readerDue(notes[String(c.id)], now))
      .sort((a, b) => (notes[String(a.id)]?.at ?? "").localeCompare(notes[String(b.id)]?.at ?? "") || a.id - b.id)
      .slice(0, READER_LIST_MAX)
      .map((c) => ({ id: c.id, url: safeSiteUrl(c.websiteUrl)!.toString() })),
    mayOpen: open.length,
    waiting: noPlans.filter((c) => !refused.has(c.id) && !clean.has(c.id)).length,
    refused: noPlans.filter((c) => refused.has(c.id)).length,
  };
}

/** Floor plans the Mac wrote are taken down when the Mac has not been allowed to look again for this many days. */
export const READER_UNCONFIRMED_DAYS = 3;

/**
 * "A plan nobody can confirm is not shown." Floor plans the Mac wrote stay up only while the Mac may still open
 * that page to check them. A community that has left its list (the site's own reader was turned away there, has
 * not been let in lately, the community was paused or stopped paying, or its address was taken off) keeps the
 * Mac's plans for a few days and then loses them; a floor plan that may have been leased last week is worse than
 * none. A community still on the list is never touched here, however old its note: the Mac reads it again today.
 * Returns the ids whose plans were taken down.
 */
export async function takeDownUnconfirmed(store: ReaderStore, now: Date): Promise<number[]> {
  const [candidates, refused, clean, notes] = await Promise.all([store.candidates(), store.refused(), store.cleanlyRead(now), store.notes()]);
  const mayOpen = new Set(candidates.filter((c) => c.plansFromSiteReader === 0 && safeSiteUrl(c.websiteUrl) !== null && !refused.has(c.id) && clean.has(c.id)).map((c) => c.id));
  const oldest = now.getTime() - READER_UNCONFIRMED_DAYS * 24 * 3_600_000;
  const gone: number[] = [];
  for (const [key, note] of Object.entries(notes)) {
    const id = Number(key);
    if (note.plans === 0 || mayOpen.has(id)) continue;
    // The site's own reader turned away: at once. Anything else: once the Mac's last look is a few days old.
    if (!refused.has(id) && !(new Date(note.at).getTime() < oldest)) continue;
    await store.clearPlans(id);
    gone.push(id);
  }
  if (gone.length) {
    const fresh = await store.notes();
    for (const id of gone) { const note = fresh[String(id)]; if (note) fresh[String(id)] = { ...note, plans: 0, rents: 0, open: 0 }; }
    await store.saveNotes(fresh);
  }
  return gone;
}

export async function readerList(store: ReaderStore, now: Date): Promise<Array<{ id: number; url: string }>> {
  return (await readerPlan(store, now)).list;
}

export async function handleReaderCall(deps: ReaderDeps | null, token: string | null, rawBody: string, now: Date): Promise<ReaderAnswer> {
  if (!deps) return { status: 503, json: { ok: false, error: "unavailable" } };
  if (!macKeyMatches(token, deps.keyHash)) return { status: 401, json: { ok: false, error: "unauthorized" } };
  let body: Record<string, unknown>;
  try { const parsed = JSON.parse(rawBody) as unknown; if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape"); body = parsed as Record<string, unknown>; } catch { return { status: 400, json: { ok: false, error: "bad_json" } }; }
  const { store } = deps;

  if (body.do === "list") {
    const plan = await readerPlan(store, now);
    await takeDownUnconfirmed(store, now);
    return { status: 200, json: { ok: true, communities: plan.list, waiting: plan.waiting } };
  }

  const id = typeof body.id === "number" && Number.isInteger(body.id) && body.id > 0 ? body.id : null;
  if (id === null) return { status: 400, json: { ok: false, error: "bad_id" } };
  const [candidates, refused, clean, notes] = await Promise.all([store.candidates(), store.refused(), store.cleanlyRead(now), store.notes()]);
  const community = candidates.find((c) => c.id === id);
  // The same test the list uses, again: the Mac can only write to a community it was allowed to open.
  if (!community || community.plansFromSiteReader !== 0 || refused.has(id) || !clean.has(id)) return { status: 409, json: { ok: false, error: "not_on_the_list" } };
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

export type ReaderStatus = ReturnType<typeof readerSummary> & { mayOpen: number | null; dueNow: number | null; waiting: number | null; refused: number | null };

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** The owner's screen, in plain sentences. Counts only: no community is named and no page address is shown. */
export function readerLines(status: ReaderStatus, now: Date): string[] {
  const lines: string[] = [];
  if (!status.lastAt) lines.push("The reader on your Mac has not sent anything yet.");
  else {
    const when = new Date(status.lastAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
    lines.push(`From your Mac's reader: floor plans for ${many(status.withPlans, "community", "communities")}, ${status.withRents} with a rent, ${status.withOpenings} with openings. Last read ${when}; ${status.readToday} read in the last day.`);
    if (now.getTime() - new Date(status.lastAt).getTime() > 36 * 3_600_000) lines.push("It has not read anything for over a day and a half. Check that your Mac is on and its daily reader ran.");
  }
  if (status.mayOpen !== null && status.waiting !== null && status.refused !== null) {
    lines.push(`It may open ${many(status.mayOpen, "community's page", "communities' pages")}${status.dueNow ? ` (${status.dueNow} due now)` : ""}: paying communities where the site's own reader was let in and found no floor plans.`);
    if (status.waiting > 0) lines.push(`${many(status.waiting, "more is", "more are")} held back until the site's own daily reader has been let in at ${status.waiting === 1 ? "its" : "their"} page. A page that never lets it in is never opened from your Mac.`);
    if (status.refused > 0) lines.push(`${many(status.refused, "is", "are")} never opened: ${status.refused === 1 ? "its page" : "their pages"} turned the site's reader away (a check that the visitor is a person, or a request not to be read).`);
  }
  if (status.stoppedAtCheck > 0) lines.push(`${many(status.stoppedAtCheck, "page", "pages")} showed your Mac a check that the visitor is a person, or asked not to be read. It stopped there and leaves ${status.stoppedAtCheck === 1 ? "it" : "them"} alone for ${READER_REFUSAL_DAYS} days.`);
  return lines;
}
