/**
 * The sign check for apartment photos (queue item 23, Dec 30 2026).
 *
 * Peter, Dec 28 2026: renters see no names and no addresses ("we aren't free information"). A gallery photo of an
 * entrance sign gave a community's name away all the same. So every stored photo is read once for words (the same
 * sign-reading step Builder Deals uses), the words are kept on the photo, and while names are hidden a renter gets
 * a photo only when (1) it has been read and (2) its words do not give the community away: a distinctive word of
 * its name, its street number, a phone number or a web address.
 *
 * A PHOTO THAT HAS NOT BEEN READ YET IS NOT SHOWN TO RENTERS. That is the safe side: a photo is held back for a
 * while rather than a name being shown. The pass reads the first photo of every community first, so cards get
 * their picture back soonest. Agents in the office (the team and outside agents with an open office) always see
 * every photo; nothing here hides one from them, and nothing here deletes a photo.
 *
 * Pure functions: this file reads no picture, no database and no website.
 */

/** The least sure a read word may be (0 to 100) and still count. Lower than Builder Deals' 70 on purpose: here a wrong match only holds a photo back. */
export const SIGN_WORD_CONFIDENCE = 55;
/** How many words and characters of a photo's reading are kept. A sign is a few words; a photo with more is a page of text. */
export const SIGN_WORDS_KEPT = 120;
export const SIGN_CHARS_KEPT = 1500;
/** A photo the reader could not read is tried this many times, then left held back. */
export const SIGN_MAX_TRIES = 3;

/** Lowercase letters and digits only, split into words. Matching is on whole words unless said otherwise. */
export function signTokens(value: string | null | undefined): string[] {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/['’‘]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
}

/** What is kept from one reading: the sure-enough words, in order, each once, cut to size. "" when nothing was read. */
export function keepSignWords(words: readonly { text: string; confidence: number }[], floor: number = SIGN_WORD_CONFIDENCE): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  let length = 0;
  for (const word of words) {
    if (!Number.isFinite(word.confidence) || word.confidence < floor) continue;
    for (const token of signTokens(word.text)) {
      // One stray letter or digit is noise from a railing or a window, never a sign.
      if (token.length < 2 || token.length > 40 || seen.has(token)) continue;
      if (kept.length >= SIGN_WORDS_KEPT || length + token.length + 1 > SIGN_CHARS_KEPT) return kept.join(" ");
      seen.add(token);
      kept.push(token);
      length += token.length + 1;
    }
  }
  return kept.join(" ");
}

/**
 * Words that are in many communities' names and on many signs, so one of them alone gives nobody away
 * ("apartments", "at", "the", "homes"). Everything else in a name is distinctive.
 */
const PLAIN_NAME_WORDS = new Set([
  "the", "at", "on", "of", "and", "in", "by", "a", "an", "la", "las", "los", "el", "del", "de",
  "apartment", "apartments", "apts", "apt", "home", "homes", "living", "residence", "residences", "community", "communities", "luxury", "senior", "phase", "new",
  "leasing", "office", "now", "welcome", "north", "south", "east", "west",
]);

export type SignTerms = {
  /** Distinctive words of the name, four letters or more. Any one of them on a sign gives the community away. */
  words: string[];
  /** The street number and any number in the name, three digits or more. */
  numbers: string[];
  /** The name with nothing between its words ("broadstoneonmedical"), as it is written in a web address. */
  joined: string | null;
};

/** What to look for in a photo of this community. */
export function signTermsFor(community: { name: string | null | undefined; address?: string | null | undefined }): SignTerms {
  const tokens = signTokens(community.name);
  const words = Array.from(new Set(tokens.filter((token) => /[a-z]/.test(token) && token.length >= 4 && !PLAIN_NAME_WORDS.has(token))));
  const numbers = new Set(tokens.filter((token) => /^\d{3,6}$/.test(token)));
  const street = /^\s*(\d{3,6})[a-z]?\b/i.exec(String(community.address ?? ""))?.[1];
  if (street) numbers.add(street);
  // A name made only of plain or short words ("The Oaks", "Azul"): the short words are all there is to go on.
  const short = words.length ? [] : tokens.filter((token) => /^[a-z]{3,}$/.test(token) && !PLAIN_NAME_WORDS.has(token));
  const joined = tokens.filter((token) => !["the", "apartments", "apartment", "apts"].includes(token)).join("");
  return { words: [...words, ...short], numbers: Array.from(numbers), joined: joined.length >= 8 ? joined : null };
}

export type SignMatch = "name" | "number" | "phone" | "web";
export const SIGN_MATCH_LABELS: Record<SignMatch, string> = {
  name: "a word of its name", number: "its street number", phone: "a phone number", web: "a web address",
};

/**
 * Why a photo's words give its community away, or null when they do not. A word of the name counts as a whole
 * word, or inside a longer run when it is six letters or more ("broadstoneonmedical" on a banner). A phone
 * number or a web address on a sign is as good as the name, so either holds the photo back as well.
 */
export function signGivesAway(signWords: string | null | undefined, community: { name: string | null | undefined; address?: string | null | undefined }): SignMatch | null {
  const read = signTokens(signWords);
  if (!read.length) return null;
  const terms = signTermsFor(community);
  const have = new Set(read);
  for (const word of terms.words) {
    if (have.has(word)) return "name";
    if (word.length >= 6 && read.some((token) => token.length > word.length && token.includes(word))) return "name";
  }
  if (terms.joined && read.some((token) => token.includes(terms.joined!))) return "name";
  if (terms.numbers.some((number) => have.has(number))) return "number";
  // 210 555 0142, or 2105550142 run together.
  for (let index = 0; index < read.length; index += 1) {
    if (/^\d{10}$/.test(read[index]) || (/^\d{3}$/.test(read[index]) && /^\d{3}$/.test(read[index + 1] ?? "") && /^\d{4}$/.test(read[index + 2] ?? ""))) return "phone";
  }
  if (have.has("www") || have.has("http") || have.has("https") || read.some((token, index) => (token === "com" || token === "net") && index > 0 && read[index - 1].length >= 4)) return "web";
  return null;
}

export type SignedPhoto = { signWords: string | null; signReadAt: Date | string | null };

/**
 * Whether a renter may be given this photo. With names shown (the owner's switch says "named") every photo is
 * fine. With names hidden: only a photo that has been read and gives nothing away.
 */
export function photoOkForRenters(namesHidden: boolean, photo: SignedPhoto, community: { name: string | null | undefined; address?: string | null | undefined }): boolean {
  if (!namesHidden) return true;
  if (!photo.signReadAt) return false;
  return signGivesAway(photo.signWords, community) === null;
}

/** Where the sign check stands, for the owner's page. Counts only: no name, no word that was read. */
export type SignCounts = {
  /** Photos that are switched on and have our own copy. */
  photos: number;
  read: number;
  /** Read, and held back from renters because the picture gives the community away. */
  held: number;
  /** Not read yet (held back until they are). */
  waiting: number;
  /** Tried and could not be read; held back. */
  unreadable: number;
  /** Communities that have photos and none a renter may see right now. */
  communitiesWithNone: number;
  /** Communities whose FIRST photo is held back because of what it shows (another photo of theirs leads instead, if one is clean). */
  firstPhotoHeld: number;
  /** Of the communities with no photo for renters right now: how many still have a photo waiting to be checked, so one can come back. */
  communitiesWaiting: number;
  /** Photos checked in the last hour: the pace the time left is worked out from. */
  readLastHour: number;
};

export function signCounts(
  photos: readonly (SignedPhoto & { communityId: number; signTries: number })[],
  communities: ReadonlyMap<number, { name: string | null; address?: string | null }>,
  now: Date = new Date(),
): SignCounts {
  const counts: SignCounts = { photos: 0, read: 0, held: 0, waiting: 0, unreadable: 0, communitiesWithNone: 0, firstPhotoHeld: 0, communitiesWaiting: 0, readLastHour: 0 };
  const hourAgo = now.getTime() - 60 * 60 * 1000;
  // `photos` comes in showing order, so the first one seen for a community is its first photo.
  const byCommunity = new Map<number, { any: boolean; firstHeld: boolean; seen: number; unread: boolean }>();
  for (const photo of photos) {
    const community = communities.get(photo.communityId);
    if (!community) continue;
    counts.photos += 1;
    const entry = byCommunity.get(photo.communityId) ?? { any: false, firstHeld: false, seen: 0, unread: false };
    let ok = false;
    let heldForWords = false;
    if (!photo.signReadAt) { if (photo.signTries >= SIGN_MAX_TRIES) counts.unreadable += 1; else { counts.waiting += 1; entry.unread = true; } }
    else {
      counts.read += 1;
      const readAt = new Date(photo.signReadAt).getTime();
      if (readAt >= hourAgo && readAt <= now.getTime()) counts.readLastHour += 1;
      heldForWords = signGivesAway(photo.signWords, community) !== null;
      if (heldForWords) counts.held += 1; else ok = true;
    }
    if (entry.seen === 0 && heldForWords) entry.firstHeld = true;
    entry.seen += 1;
    entry.any = entry.any || ok;
    byCommunity.set(photo.communityId, entry);
  }
  for (const entry of Array.from(byCommunity.values())) {
    if (!entry.any) { counts.communitiesWithNone += 1; if (entry.unread) counts.communitiesWaiting += 1; }
    if (entry.firstHeld) counts.firstPhotoHeld += 1;
  }
  return counts;
}

/**
 * The order unread photos are checked in (Dec 30 2026 evening: after the first deploy no community had a photo
 * for renters, and the public page is what people see). A community with NO photo a renter can see comes before
 * one that already has a photo back; inside each group it is one photo per community in turn (its next unread
 * one, in showing order; within a community a photo that failed before goes behind the ones not tried yet). So a community whose
 * first photo shows its sign gets its second photo checked right away instead of a full lap later.
 * `photos` comes in showing order. Gives back photo ids.
 */
export function signReadOrder(
  photos: readonly (SignedPhoto & { id: number; communityId: number; signTries: number })[],
  communities: ReadonlyMap<number, { name: string | null; address?: string | null }>,
): number[] {
  const visible = new Set<number>();
  const waiting = new Map<number, { id: number; tries: number }[]>();
  for (const photo of photos) {
    if (photo.signReadAt) {
      const community = communities.get(photo.communityId);
      // A photo of a community we cannot name is never shown to renters, so it does not count as a photo back.
      if (community && signGivesAway(photo.signWords, community) === null) visible.add(photo.communityId);
      continue;
    }
    if (photo.signTries >= SIGN_MAX_TRIES) continue;
    const list = waiting.get(photo.communityId) ?? [];
    list.push({ id: photo.id, tries: photo.signTries });
    waiting.set(photo.communityId, list);
  }
  const order: { id: number; hasPhoto: boolean; turn: number; tries: number }[] = [];
  for (const [communityId, list] of Array.from(waiting.entries())) {
    // Inside a community: the ones not tried yet in showing order, then the ones that failed before.
    list.map((item, index) => ({ ...item, index })).sort((a, b) => a.tries - b.tries || a.index - b.index)
      .forEach((item, turn) => order.push({ id: item.id, hasPhoto: visible.has(communityId), turn, tries: item.tries }));
  }
  return order.sort((a, b) => Number(a.hasPhoto) - Number(b.hasPhoto) || a.turn - b.turn || a.tries - b.tries || a.id - b.id).map((item) => item.id);
}

/** "about 40 minutes", "about 3 hours", "about 2 days". */
function aboutHowLong(hours: number): string {
  if (hours < 1) return `about ${Math.max(5, Math.ceil((hours * 60) / 5) * 5)} minutes`;
  if (hours < 36) { const whole = Math.ceil(hours); return `about ${whole} ${whole === 1 ? "hour" : "hours"}`; }
  const days = Math.ceil(hours / 24);
  return `about ${days} days`;
}

/**
 * How long is left, from the last hour's pace. An estimate and said as one: a photo that shows a sign means that
 * community needs another photo checked, so "every community has a photo back" can take a little longer.
 */
export function signTimeLeftLine(counts: SignCounts): string | null {
  if (!counts.waiting) return null;
  if (!counts.readLastHour) return "None was checked in the last hour, so there is no pace to go by yet.";
  const pace = `At the last hour's pace (${counts.readLastHour.toLocaleString("en-US")} checked)`;
  const all = aboutHowLong(counts.waiting / counts.readLastHour);
  if (!counts.communitiesWaiting) return `${pace}, every photo is checked in ${all}.`;
  return `${pace}, every community has a photo back in ${aboutHowLong(counts.communitiesWaiting / counts.readLastHour)} and every photo is checked in ${all}.`;
}

/** One sentence for the owner's page. */
export function signCountsLine(counts: SignCounts): string {
  if (!counts.photos) return "No photos to check yet.";
  const parts = [`${counts.read.toLocaleString("en-US")} of ${counts.photos.toLocaleString("en-US")} photos have been checked for signs.`];
  parts.push(counts.held ? `${counts.held.toLocaleString("en-US")} ${counts.held === 1 ? "shows" : "show"} a name, a street number, a phone number or a web address and ${counts.held === 1 ? "is" : "are"} kept from renters.` : "None of the checked ones gives a community away.");
  if (counts.waiting) parts.push(`${counts.waiting.toLocaleString("en-US")} ${counts.waiting === 1 ? "is" : "are"} still waiting to be checked and ${counts.waiting === 1 ? "is" : "are"} kept from renters until then.`);
  if (counts.unreadable) parts.push(`${counts.unreadable.toLocaleString("en-US")} could not be read and ${counts.unreadable === 1 ? "stays" : "stay"} kept from renters.`);
  if (counts.firstPhotoHeld) parts.push(`${counts.firstPhotoHeld.toLocaleString("en-US")} ${counts.firstPhotoHeld === 1 ? "community's first photo was" : "communities' first photos were"} one of those.`);
  if (counts.communitiesWithNone) parts.push(`${counts.communitiesWithNone.toLocaleString("en-US")} ${counts.communitiesWithNone === 1 ? "community has" : "communities have"} no photo renters can see right now.`);
  const left = signTimeLeftLine(counts);
  if (left) parts.push(left);
  return parts.join(" ");
}

/* ── how the last rounds went (queue item 36, Dec 31 2026) ─────────────────────────────────────────────────────── */

/**
 * One round of the check that touched a photo, as it is kept for the owner's page: counts and milliseconds only.
 * `cut` = photos that were still being read when the scheduler's call ended and did not finish; they go again and
 * the try is not held against them.
 */
export type SignRound = { at: string; read: number; failed: number; cut: number; listMs: number; fetchMs: number; resizeMs: number; readMs: number };
export const SIGN_ROUNDS_SETTING = "apartments.photoSignRounds";
export const SIGN_ROUNDS_KEPT = 12;

const wholeCount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0);

/** The kept rounds, newest first. Anything that is not a round is dropped; a broken setting reads as none. */
export function readSignRounds(text: string | null | undefined): SignRound[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text ?? "[]"); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && typeof (item as { at?: unknown }).at === "string" && Number.isFinite(Date.parse((item as { at: string }).at)))
    .map((item) => ({ at: String(item.at), read: wholeCount(item.read), failed: wholeCount(item.failed), cut: wholeCount(item.cut), listMs: wholeCount(item.listMs), fetchMs: wholeCount(item.fetchMs), resizeMs: wholeCount(item.resizeMs), readMs: wholeCount(item.readMs) }))
    .slice(0, SIGN_ROUNDS_KEPT);
}

/** A round that touched no photo is not kept: an idle check every few minutes would push the real ones out. */
export function addSignRound(rounds: readonly SignRound[], round: SignRound): SignRound[] {
  if (!round.read && !round.failed && !round.cut) return rounds.slice(0, SIGN_ROUNDS_KEPT);
  return [round, ...rounds].slice(0, SIGN_ROUNDS_KEPT);
}

const seconds = (ms: number) => { const value = ms / 1000; return value < 10 ? String(Math.round(value * 10) / 10) : String(Math.round(value)); };

/**
 * One or two sentences on how the last rounds went, so the pace is a measured fact and not a guess: how long a
 * photo took and where the time went. Counts and seconds only. Null when no round is on record.
 */
export function signRoundsLine(rounds: readonly SignRound[]): string | null {
  if (!rounds.length) return null;
  const total = rounds.reduce((sum, round) => ({ read: sum.read + round.read, failed: sum.failed + round.failed, cut: sum.cut + round.cut, listMs: sum.listMs + round.listMs, fetchMs: sum.fetchMs + round.fetchMs, resizeMs: sum.resizeMs + round.resizeMs, readMs: sum.readMs + round.readMs }), { read: 0, failed: 0, cut: 0, listMs: 0, fetchMs: 0, resizeMs: 0, readMs: 0 });
  const said = rounds.length === 1 ? "The last round" : `The last ${rounds.length} rounds`;
  const parts: string[] = [];
  if (total.read) {
    const each = (ms: number) => seconds(ms / total.read);
    parts.push(`${said} checked ${total.read.toLocaleString("en-US")} ${total.read === 1 ? "photo" : "photos"}: about ${each(total.fetchMs + total.resizeMs + total.readMs)} seconds a photo (${each(total.fetchMs)} to fetch our copy, ${each(total.resizeMs)} to resize it, ${each(total.readMs)} to read it), and about ${seconds(total.listMs / rounds.length)} seconds a round to find what is next.`);
  } else parts.push(`${said} did not finish a photo.`);
  if (total.cut) parts.push(`${total.cut.toLocaleString("en-US")} ${total.cut === 1 ? "was" : "were"} still being read when the scheduler's call ended; ${total.cut === 1 ? "it goes" : "they go"} again and it is not held against ${total.cut === 1 ? "it" : "them"}.`);
  if (total.failed) parts.push(`${total.failed.toLocaleString("en-US")} could not be read that time.`);
  return parts.join(" ");
}
