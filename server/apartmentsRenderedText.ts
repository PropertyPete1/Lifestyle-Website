import { availabilityFromText, SITE_FLOORPLAN_LIMIT, type SiteFloorplan } from "./apartmentsSiteParse";

/**
 * Floor plans read from what a page SHOWS (Dec 30, 2026; Peter: "Your job is to find a workaround").
 *
 * Many communities' floor-plan pages are filled in by the page's own script after it opens, so the site's
 * reader (which reads the page as sent) finds no plans, rents or openings on them. A real browser on Peter's
 * Mac opens the same public page and sends back the words a visitor sees, one line per line on screen. This
 * file reads those words. It never sees a page that asked the visitor to prove they are a person: the Mac
 * skips those and sends nothing.
 *
 * How it reads: a floor-plan card is a run of lines that each give one fact (beds, baths, size, rent,
 * openings). Facts are collected into a card; a fact arriving a second time (a second rent, a second size,
 * a second "2 Bed") starts the next card. A card is kept only when it says how many bedrooms AND gives a
 * size or a rent. Facts too far apart on the page are never joined, so a banner price is not pinned on the
 * first plan below it. Where every card sits under a heading ("ONE BEDROOMS") and carries no bedroom count
 * of its own, the heading's count is used, and only for cards with both a size and a rent.
 */

type Card = {
  name: string | null; beds: number | null; inherited: boolean; baths: string | null; sqft: number | null;
  rentMin: number | null; rentMax: number | null; rentSaid: boolean; avail: string[]; last: number; bedsAt: number;
};

/** Lines further apart than this are not the same card. */
export const CARD_REACH_LINES = 9;
export const RENDERED_TEXT_MAX = 80_000;

const WORD_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const BEDS = /(?<![\d.,$])([0-5]|one|two|three|four|five)\s*[- ]?\s*(?:bed(?:room)?s?|bd(?:rm)?s?|br)(?![a-z])/i;
const STUDIO = /\b(?:studios?|efficienc(?:y|ies))\b/i;
const BATHS = /(?<![\d,$])(\d(?:\.5)?)\s*[- ]?\s*(?:bath(?:room)?s?|ba)(?![a-z])/i;
const SQFT = /(?<![\d$])(\d{3}|\d,?\d{3})(?:\s*(?:-|–|to)\s*(\d{3}|\d,?\d{3}))?\s*(?:sq\.?\s*\.?\s*f(?:ee)?t\.?|sqft|s\.?f\.?(?![a-z])|square\s+f(?:ee|oo)t)/i;
const MONEY = /\$\s?(\d{1,2},\d{3}|\d{3,5})(?:\.\d{2})?(?:\s*(?:-|–|to)\s*\$?\s?(\d{1,2},\d{3}|\d{3,5})(?:\.\d{2})?)?/i;
const NOT_RENT = /deposit|\bfees?\b|\boff\b|credit|\bsav(?:e|ings)\b|gift|application|\badmin|\bpets?\b|parking|garage|weeks?\b|look\s*(?:&|and)\s*lease|income|\bup to\b|concession/i;
const NO_PRICE = /\b(?:call|contact|inquire)\b.{0,24}\b(?:pricing|price|rates?|info|details)\b|\bplease call\b|\bclick for pricing\b/i;
const OPENINGS = /availab|wait\s?list|sold out|fully (?:leased|occupied)|move[- ]in/i;
const OPENINGS_BUTTON = /^(?:check|view|see|show|find|search|filter|sort|clear|select)\b|\bonly\b|\bfloor ?plans?\b|meet your search|move[- ]in date$/i;
const DATE_OR_COUNT = /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s*\d{4})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|now|today|\d{1,3}|call for info)$/i;
const HEADING = /^(?:studios?|efficienc(?:y|ies)|(?:[1-5]|one|two|three|four|five)\s*[- ]?\s*bedrooms?)(?:\s+(?:apartments?|homes?|floor ?plans?))?$/i;
const NOT_A_NAME = /availab|apply|contact|brochure|special|tour|detail|view|select|\bcall\b|pric|schedule|floor ?plans?|deposit|month|starting|\bfrom\b|\brent|lease|\bunits?\b|\bnew\b|reduced|filter|sort|next|previous|show|clear|\ball\b|\bbeds?\b|\bbaths?\b|sq\.?\s*ft|features?|size|\bapt\b|range|total|base|\bmap\b|\bgrid\b|\blist\b|photos?|gallery|amenit|home|about|resident|login|menu|skip|share|save|favorite|compare|learn|more|options|^#|cookie|accept/i;

const toNumber = (raw: string | undefined) => (raw ? Number(raw.replace(/,/g, "")) : null);
const saneRent = (n: number | null) => (n !== null && n >= 300 && n <= 20000 ? Math.round(n) : null);
const saneSqft = (n: number | null) => (n !== null && n >= 150 && n <= 6000 ? Math.round(n) : null);

function bedsOf(line: string): { beds: number; at: number } | null {
  const counted = BEDS.exec(line);
  if (counted) return { beds: WORD_NUMBERS[counted[1].toLowerCase()] ?? Number(counted[1]), at: counted.index };
  const studio = STUDIO.exec(line);
  return studio ? { beds: 0, at: studio.index } : null;
}

function cleanName(raw: string): string | null {
  const name = raw.replace(/[\s|•·:(\[\-–/,]+$/g, "").replace(/^[\s|•·:)\]\-–/,]+/g, "").replace(/\s+/g, " ").trim();
  if (name.length < 1 || name.length > 28 || name.split(" ").length > 3) return null;
  if (!/[a-z]/i.test(name) || NOT_A_NAME.test(name) || DATE_OR_COUNT.test(name) || MONEY.test(name)) return null;
  return name;
}

/** "beds" on one line and "1" on the next (a table laid out as label, value) becomes "1 beds" on one line. */
function joinLabelRows(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const label = lines[i], value = lines[i + 1] ?? "";
    if (/^(?:beds?|bedrooms?|baths?|bathrooms?)$/i.test(label) && /^\d(?:\.5)?$/.test(value)) { out.push(`${value} ${label}`); i += 1; continue; }
    if (/^(?:sq\.?\s*\.?\s*ft\.?|sqft|square feet|interior size|size)$/i.test(label) && /^\d{3}|^\d,\d{3}/.test(value)) { out.push(/sf|sq|feet/i.test(value) ? value : `${value} sq ft`); i += 1; continue; }
    out.push(label);
  }
  return out;
}

/** What one line says about rent: a price, "call for pricing", or nothing. */
function rentOf(line: string, hasOtherFact: boolean): { low: number | null; high: number | null; none: boolean } | null {
  const money = NOT_RENT.test(line) ? null : MONEY.exec(line);
  const low = money ? saneRent(toNumber(money[1])) : null;
  const high = money ? saneRent(toNumber(money[2])) : null;
  // A price inside a sentence ("Prices starting in the $1,200's") is talk, not a plan's rent.
  if (low !== null && !(line.length > 70 && !hasOtherFact)) return { low, high: high !== null && high >= low ? high : low, none: false };
  return !money && NO_PRICE.test(line) ? { low: null, high: null, none: true } : null;
}

/**
 * One reading of the lines. With rentMayStart false a rent never opens a card: the usual page, where a card
 * opens with its bedrooms or its size and a price above the first card is a banner or a budget filter.
 */
function readCards(lines: string[], rentMayStart: boolean): Card[] {
  const cards: Card[] = [];
  const blank = (): Card => ({ name: null, beds: null, inherited: false, baths: null, sqft: null, rentMin: null, rentMax: null, rentSaid: false, avail: [], last: -1, bedsAt: -1 });
  let card = blank();
  let pendingName: { name: string; at: number } | null = null;
  let pendingOpenings: { text: string; at: number } | null = null;
  let headingBeds: number | null = null;
  const empty = (c: Card) => (c.beds === null || c.inherited) && c.sqft === null && !c.rentSaid && c.baths === null;
  const close = () => { if (!empty(card)) cards.push(card); card = blank(); };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.length > 140) continue;
    if (HEADING.test(line)) {
      // "ONE BEDROOMS" above a group of cards: the cards below it borrow its count.
      close();
      headingBeds = bedsOf(line)?.beds ?? null;
      if (headingBeds !== null) { card.beds = headingBeds; card.inherited = true; card.last = i; }
      continue;
    }
    const beds = bedsOf(line);
    const baths = BATHS.exec(line);
    const size = SQFT.exec(line);
    let rent = rentOf(line, Boolean(beds || size));
    // "Call for pricing" fills a card's rent with "not stated"; it never opens a card. Nor does a price, on the usual page.
    if (rent && empty(card) && !beds && !size && (rent.none || !rentMayStart)) rent = null;
    const openings = OPENINGS.test(line) && !OPENINGS_BUTTON.test(line);

    if (!beds && !baths && !size && !rent) {
      if (openings) {
        const next = lines[i + 1] ?? "";
        const text = DATE_OR_COUNT.test(next) ? `${line} ${next}` : line;
        // "Basil / 4 Available / 3 Beds": openings stated under a new name belong to the card that name opens.
        const forNext = empty(card) || (pendingName !== null && pendingName.at > card.last) || i - card.last > CARD_REACH_LINES;
        if (forNext) pendingOpenings = { text, at: i }; else { card.avail.push(text); card.last = i; }
        if (text !== line) i += 1;
        continue;
      }
      const name = cleanName(line);
      if (name) pendingName = { name, at: i };
      continue;
    }

    // A second price in the same card ("Base rent" under "Total monthly price") is passed over: the first stands,
    // and what follows (its open units) still belongs to this card.
    if (!rentMayStart && rent && card.rentSaid && !beds && !size && !baths) continue;
    const repeats = (beds !== null && card.beds !== null && !card.inherited) || (size !== null && card.sqft !== null) || (rent !== null && card.rentSaid);
    const tooFar = !empty(card) && i - card.last > CARD_REACH_LINES;
    if (repeats || tooFar) {
      const startedByBeds = beds !== null;
      close();
      if (!startedByBeds && !tooFar && headingBeds !== null) { card.beds = headingBeds; card.inherited = true; }
    } else if (empty(card) && card.inherited && i - card.last > CARD_REACH_LINES * 3) { card = blank(); headingBeds = null; }
    if (empty(card) && card.name === null) {
      const inline = beds && beds.at > 0 ? cleanName(line.slice(0, beds.at)) : null;
      // A plan's name sits right above its first fact; anything further up is the page talking.
      card.name = inline ?? (pendingName && i - pendingName.at <= 2 ? pendingName.name : null);
      if (pendingOpenings && i - pendingOpenings.at <= 3) card.avail.push(pendingOpenings.text);
    }
    pendingName = null;
    pendingOpenings = null;
    if (beds) { card.beds = beds.beds; card.inherited = false; card.bedsAt = i; }
    if (baths) card.baths = baths[1];
    if (size) card.sqft = saneSqft(toNumber(size[1]));
    if (rent) { card.rentSaid = true; if (rent.low !== null) { card.rentMin = rent.low; card.rentMax = rent.high; } }
    if (openings) card.avail.push(line);
    card.last = i;
  }
  close();
  return cards;
}

/** A card with its own bedroom count and a size. A price next to a bedroom count with no size is page talk ("3 beds from $1,869" on a list of other places). */
const ownCount = (c: Card) => c.beds !== null && !c.inherited && c.sqft !== null;

/**
 * True when the page's cards open with the rent and the bedrooms follow ("A2 / $1,015 / 1 BD / 610 SQFT").
 * The test: a rent sits above the first card as close as rents sit above the later cards, and no rent follows
 * the last card as close as rents follow the earlier ones. A banner price or a budget filter above the first
 * card sits further off than that, so the usual page (bedrooms first) is never mistaken for this one.
 */
function rentComesFirst(lines: string[], cards: Card[]): boolean {
  const anchors = cards.filter(ownCount).map((c) => c.bedsAt).filter((at) => at >= 0);
  if (!anchors.length) return false;
  const isBeds = (i: number) => { const line = lines[i] ?? ""; return line.length <= 140 && !HEADING.test(line) && bedsOf(line) !== null; };
  const rentAt = (i: number) => { const line = lines[i] ?? ""; return line.length <= 140 && !HEADING.test(line) && !isBeds(i) && rentOf(line, SQFT.test(line)) !== null; };
  const lastRentIn = (from: number, to: number) => { for (let i = to - 1; i > from; i -= 1) if (rentAt(i)) return i; return -1; };
  const firstRentIn = (from: number, to: number) => { for (let i = from + 1; i < to; i += 1) { if (isBeds(i)) return -1; if (rentAt(i)) return i; } return -1; };
  let maxBefore = -1, maxAfter = -1;
  for (let k = 1; k < anchors.length; k += 1) {
    const before = lastRentIn(anchors[k - 1], anchors[k]);
    if (before >= 0) maxBefore = Math.max(maxBefore, anchors[k] - before);
    const after = firstRentIn(anchors[k - 1], anchors[k]);
    if (after >= 0) maxAfter = Math.max(maxAfter, after - anchors[k - 1]);
  }
  const first = anchors[0], last = anchors[anchors.length - 1];
  const head = lastRentIn(Math.max(-1, first - CARD_REACH_LINES - 1), first);
  const tail = firstRentIn(last, Math.min(lines.length, last + CARD_REACH_LINES + 1));
  const headMatch = head >= 0 && (maxBefore < 0 || first - head <= maxBefore);
  const tailMatch = tail >= 0 && (maxAfter < 0 || tail - last <= maxAfter);
  return headMatch && !tailMatch;
}

/** The floor plans a rendered page shows. Empty when the page shows none this reader is sure of. */
export function findFloorplansInText(text: string, now: number = Date.now()): SiteFloorplan[] {
  const year = new Date(now).getUTCFullYear();
  const lines = joinLabelRows(text.slice(0, RENDERED_TEXT_MAX).split(/\r?\n/).map((line) => line.replace(/[\u200b\u200c\ufeff]/g, "").replace(/\s+/g, " ").trim()).filter(Boolean));
  const bedsFirst = readCards(lines, false);
  // Cards that carry their own bedroom count are read bedrooms-first unless the page plainly runs the other way.
  // Cards that sit under a heading ("STUDIOS": name, rent, size) open with whatever comes first.
  const cards = bedsFirst.some(ownCount) && !rentComesFirst(lines, bedsFirst) ? bedsFirst : readCards(lines, true);

  const explicit = cards.filter(ownCount);
  const underHeading = cards.filter((c) => c.beds !== null && c.inherited && c.sqft !== null && c.rentMin !== null);
  // Heading-led pages have (almost) no card with its own count; a page with real cards never borrows from headings.
  const kept = explicit.length >= 2 || underHeading.length === 0 ? explicit : [...explicit, ...underHeading];

  const merged = new Map<string, SiteFloorplan>();
  for (const c of kept) {
    const beds = c.beds as number;
    const name = (c.name ?? (beds === 0 ? "Studio" : `${beds} Bedroom`)).slice(0, 120);
    // "AVAILABLE UNITS 3" is a count under its label; said the usual way round so the shared reader takes it.
    const open = availabilityFromText(c.avail.map((line) => line.replace(/^available units:?\s+(\d{1,3})$/i, "$1 units available")).join(" · "), year);
    const key = `${name.toLowerCase()}|${beds}|${c.baths ?? ""}|${c.sqft ?? ""}`;
    const prior = merged.get(key);
    if (!prior) { merged.set(key, { name, beds, baths: c.baths, sqft: c.sqft, rentMin: c.rentMin, rentMax: c.rentMax, availableFrom: open.availableFrom, availableCount: open.availableCount, availableNow: open.availableNow }); continue; }
    // The same plan listed once per open apartment: the rents become a range and the soonest date stands.
    if (c.rentMin !== null) { prior.rentMin = prior.rentMin === null ? c.rentMin : Math.min(prior.rentMin, c.rentMin); prior.rentMax = Math.max(prior.rentMax ?? 0, c.rentMax ?? c.rentMin); }
    if (open.availableFrom && (!prior.availableFrom || open.availableFrom < prior.availableFrom)) prior.availableFrom = open.availableFrom;
    if (open.availableNow) prior.availableNow = true;
    if (open.availableCount !== null && open.availableCount > 0) prior.availableCount = (prior.availableCount ?? 0) + open.availableCount;
  }
  return Array.from(merged.values()).slice(0, SITE_FLOORPLAN_LIMIT);
}
