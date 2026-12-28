/**
 * Paying communities with no photos, and why (queue item 12, Dec 28 2026).
 *
 * The site reader notes what happened the last time it read a community's own page, but only when it
 * came away with no photo. The owner's page turns those notes into one list, so a person knows which
 * communities need photos added by hand. Nothing here reads a website: these are the rules only.
 *
 * A site that checks its visitors are people ("Just a moment...") is never worked around. It is listed.
 */

export const PHOTO_READS_SETTING = "apartments.photoReads";

export type PhotoReadWhy = "bot_check" | "blocked_by_robots" | "unavailable" | "left_the_site" | "unsafe_address" | "not_a_page" | "too_large" | "none_found" | "none_usable";
export type PhotoReads = Record<string, { why: PhotoReadWhy; day: string }>;

const WHYS: PhotoReadWhy[] = ["bot_check", "blocked_by_robots", "unavailable", "left_the_site", "unsafe_address", "not_a_page", "too_large", "none_found", "none_usable"];

/** The saved notes, read forgivingly: anything that is not a note is dropped. */
export function readPhotoReads(raw: string | null | undefined): PhotoReads {
  if (!raw) return {};
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return {}; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: PhotoReads = {};
  for (const [id, note] of Object.entries(value as Record<string, unknown>)) {
    if (!/^\d{1,10}$/.test(id) || !note || typeof note !== "object") continue;
    const { why, day } = note as { why?: unknown; day?: unknown };
    if (typeof why === "string" && (WHYS as string[]).includes(why) && typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)) out[id] = { why: why as PhotoReadWhy, day };
  }
  return out;
}

export type PhotoReadOutcome =
  | { ok: false; reason: string }
  /** found: pictures seen on the pages. total: photos the community has on our site after the read. */
  | { ok: true; found: number; total: number };

/** The notes after one read. A community that has a photo needs no note; one that has none gets the reason. */
export function notePhotoRead(reads: PhotoReads, communityId: number, outcome: PhotoReadOutcome, day: string): PhotoReads {
  const next = { ...reads };
  const id = String(communityId);
  if (outcome.ok) {
    if (outcome.total > 0) delete next[id];
    else next[id] = { why: outcome.found > 0 ? "none_usable" : "none_found", day };
    return next;
  }
  // A read that was skipped (read too recently, no website, not found) says nothing about the site.
  if ((WHYS as string[]).includes(outcome.reason)) next[id] = { why: outcome.reason as PhotoReadWhy, day };
  return next;
}

export type PhotoGapKey = "no_website" | "bot_check" | "asked_not_to" | "no_answer" | "wrong_address" | "none_found" | "none_usable" | "not_read_yet";
export type PhotoGapGroup = { key: PhotoGapKey; title: string; help: string; byHand: boolean; names: string[] };

const GROUPS: Array<{ key: PhotoGapKey; title: string; help: string; byHand: boolean }> = [
  { key: "bot_check", title: "Their page checks that a visitor is a person", help: "A program may not read these, and this site never gets around that check. A person adds their photos: in the agent office open the community, tap Edit, then Add photos.", byHand: true },
  { key: "asked_not_to", title: "Their page asks programs not to read it", help: "Nothing was taken. A person adds their photos: in the agent office open the community, tap Edit, then Add photos.", byHand: true },
  { key: "no_website", title: "No page on file", help: "There is nothing to read. In the agent office open the community, tap Edit, and add its own web address or its photos.", byHand: true },
  { key: "wrong_address", title: "The address on file does not work", help: "It sends visitors somewhere else, or it is not a web page. Fix the address in the agent office.", byHand: true },
  { key: "none_found", title: "Read, and no pictures were found", help: "The page draws its pictures in a way the reader does not understand yet. Add photos by hand for now (agent office, Edit, Add photos).", byHand: true },
  { key: "none_usable", title: "Read, but every picture was too small or the wrong shape", help: "Only whole pictures at least 800 wide are kept. Add photos by hand for now (agent office, Edit, Add photos).", byHand: true },
  { key: "no_answer", title: "Their page did not answer", help: "It is tried again every day. Nothing to do unless it stays here for a week.", byHand: false },
  { key: "not_read_yet", title: "Waiting for the next daily read", help: "Each page is read once a day. These have not been read since the reader learned the new picture shapes.", byHand: false },
];

const groupOf = (why: PhotoReadWhy): PhotoGapKey => why === "bot_check" ? "bot_check" : why === "blocked_by_robots" ? "asked_not_to" : why === "unavailable" || why === "too_large" ? "no_answer" : why === "none_found" ? "none_found" : why === "none_usable" ? "none_usable" : "wrong_address";

export type PhotoGapRow = { id: number; name: string; websiteUrl: string | null; photos: number };
export type PhotoGaps = { paying: number; withPhotos: number; without: number; byHand: number; groups: PhotoGapGroup[] };

/** The owner's list: every paying community with no photo, sorted into the reason it has none. Names only; never pay. */
export function photoGaps(rows: PhotoGapRow[], reads: PhotoReads): PhotoGaps {
  const names = new Map<PhotoGapKey, string[]>();
  const without = rows.filter((row) => row.photos <= 0);
  for (const row of without) {
    const note = reads[String(row.id)];
    const key: PhotoGapKey = !row.websiteUrl?.trim() ? "no_website" : note ? groupOf(note.why) : "not_read_yet";
    names.set(key, [...(names.get(key) ?? []), row.name]);
  }
  const groups = GROUPS.filter((group) => names.has(group.key)).map((group) => ({ ...group, names: (names.get(group.key) ?? []).sort((a, b) => a.localeCompare(b)) }));
  return { paying: rows.length, withPhotos: rows.length - without.length, without: without.length, byHand: groups.filter((group) => group.byHand).reduce((sum, group) => sum + group.names.length, 0), groups };
}
