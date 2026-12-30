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
};

export function signCounts(
  photos: readonly (SignedPhoto & { communityId: number; signTries: number })[],
  communities: ReadonlyMap<number, { name: string | null; address?: string | null }>,
): SignCounts {
  const counts: SignCounts = { photos: 0, read: 0, held: 0, waiting: 0, unreadable: 0, communitiesWithNone: 0, firstPhotoHeld: 0 };
  // `photos` comes in showing order, so the first one seen for a community is its first photo.
  const byCommunity = new Map<number, { any: boolean; firstHeld: boolean; seen: number }>();
  for (const photo of photos) {
    const community = communities.get(photo.communityId);
    if (!community) continue;
    counts.photos += 1;
    const entry = byCommunity.get(photo.communityId) ?? { any: false, firstHeld: false, seen: 0 };
    let ok = false;
    let heldForWords = false;
    if (!photo.signReadAt) { if (photo.signTries >= SIGN_MAX_TRIES) counts.unreadable += 1; else counts.waiting += 1; }
    else {
      counts.read += 1;
      heldForWords = signGivesAway(photo.signWords, community) !== null;
      if (heldForWords) counts.held += 1; else ok = true;
    }
    if (entry.seen === 0 && heldForWords) entry.firstHeld = true;
    entry.seen += 1;
    entry.any = entry.any || ok;
    byCommunity.set(photo.communityId, entry);
  }
  for (const entry of Array.from(byCommunity.values())) { if (!entry.any) counts.communitiesWithNone += 1; if (entry.firstHeld) counts.firstPhotoHeld += 1; }
  return counts;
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
  return parts.join(" ");
}
