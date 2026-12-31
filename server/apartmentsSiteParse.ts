import { bathsInName, bathsText } from "../shared/apartments";
/**
 * Reading a community's own public website (Dec 21, 2026): its photos, floor
 * plans and current special. Everything here is pure: text in, facts out, so
 * it is tested on made-up pages (server/apartmentsSiteParse.test.ts). The
 * fetching, the safety checks and the writes live in apartmentsSiteImport.ts.
 *
 * Apartment sites are all built differently, so this reads the things most
 * of them share: schema.org JSON-LD, Open Graph tags, plain <img> tags and
 * the wording of a special. What it cannot read it leaves alone; a locator
 * can always type it in.
 */

export const SITE_BOT_NAME = "LifestyleDesignRealtyBot";
export const SITE_USER_AGENT = `${SITE_BOT_NAME}/1.0 (+https://lifestyledesignrealty.com; apartment locating; one visit per community)`;
export const SITE_PAGE_BUDGET = 4;
export const SITE_PHOTO_LIMIT = 24;
export const SITE_FLOORPLAN_LIMIT = 40;
export const SPECIAL_MAX = 220;

/* ── which addresses are safe to visit ─────────────────────────────── */

const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^(22[4-9]|2[3-5]\d)\./];
/** True for loopback, private, link-local, carrier-grade NAT and multicast addresses: never fetched. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return PRIVATE_V4.some((range) => range.test(ip));
  if (!ip.includes(":")) return false;
  if (ip === "::" || ip === "::1") return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mapped) return isPrivateAddress(mapped[1]);
  return /^(fc|fd)/.test(ip) || /^fe[89ab]/.test(ip) || /^ff/.test(ip);
}

/**
 * A community website or an image on it that our server may fetch: https,
 * a real public host name, no login, no odd port. Returns null otherwise.
 * (The host's addresses are checked again at fetch time.)
 */
export function safeSiteUrl(raw: string | null | undefined, base?: string): URL | null {
  if (!raw) return null;
  let url: URL;
  try { url = new URL(raw.trim(), base); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":") || host.startsWith("[")) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|corp|test|invalid|example)$/.test(host)) return null;
  url.hash = "";
  return url;
}

/** Same site, ignoring a leading www. */
export function sameSite(a: URL, b: URL): boolean {
  const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");
  return bare(a.hostname) === bare(b.hostname);
}

/* ── robots.txt ────────────────────────────────────────────────────── */

/**
 * Whether robots.txt lets our bot read a path. Uses the group that names our
 * bot if there is one, otherwise the "*" group; the longest matching rule
 * wins and Allow beats Disallow on a tie. No file, or an empty one, allows.
 */
export function robotsAllows(robotsTxt: string | null | undefined, path: string, bot: string = SITE_BOT_NAME): boolean {
  if (!robotsTxt) return true;
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && current) {
      current.rules.push({ allow: key === "allow", path: value });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  const name = bot.toLowerCase();
  const group = groups.find((entry) => entry.agents.some((agent) => agent !== "*" && name.includes(agent))) ?? groups.find((entry) => entry.agents.includes("*"));
  if (!group) return true;
  const matches = (rule: string) => {
    if (!rule) return false;
    const pattern = rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$");
    return new RegExp(`^${pattern}`).test(path);
  };
  let best: { allow: boolean; length: number } | null = null;
  for (const rule of group.rules) {
    if (!matches(rule.path)) continue;
    if (!best || rule.path.length > best.length || (rule.path.length === best.length && rule.allow)) best = { allow: rule.allow, length: rule.path.length };
  }
  return best ? best.allow : true;
}

/* ── small HTML helpers ────────────────────────────────────────────── */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"' };
export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : " ";
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** The words a visitor reads: tags, scripts and styles removed, spaces collapsed. */
export function visibleText(html: string): string {
  return decodeEntities(html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/section|\/tr)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? "").trim() : null;
}

/** Every JSON-LD object on the page, flattened through arrays and @graph. Broken blocks are skipped. */
export function jsonLdObjects(html: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const walk = (value: unknown, depth: number) => {
    if (depth > 6 || out.length > 400) return;
    if (Array.isArray(value)) { value.forEach((item) => walk(item, depth + 1)); return; }
    if (!value || typeof value !== "object") return;
    const object = value as Record<string, unknown>;
    out.push(object);
    for (const key of ["@graph", "containsPlace", "accommodationFloorPlan", "hasPart", "itemListElement", "item", "mainEntity", "makesOffer", "itemOffered"]) if (key in object) walk(object[key], depth + 1);
  };
  const blocks = html.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) ?? [];
  for (const block of blocks) {
    const body = block.replace(/^<script\b[^>]*>/i, "").replace(/<\/script>$/i, "").trim();
    try { walk(JSON.parse(body), 0); } catch { /* a broken block is not our problem */ }
  }
  return out;
}

const typesOf = (object: Record<string, unknown>) => (Array.isArray(object["@type"]) ? object["@type"] : [object["@type"]]).filter((type): type is string => typeof type === "string").map((type) => type.toLowerCase());
const num = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(value);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};
const valueOf = (value: unknown): unknown => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).value ?? (value as Record<string, unknown>).minValue ?? null : value);

/* ── floor plans ───────────────────────────────────────────────────── */

/**
 * availableCount: units open as the site states it; 0 = the site says none are open (waitlist, sold out); null = not stated.
 * availableNow: the site says a unit can be moved into now, without giving a date.
 */
export type SiteFloorplan = { name: string; beds: number; baths: string | null; sqft: number | null; rentMin: number | null; rentMax: number | null; availableFrom: string | null; availableCount: number | null; availableNow: boolean };

const NONE_OPEN = /\b(?:wait\s?list(?:ed)?|join (?:the|our) wait\s?list|sold out|fully (?:leased|occupied)|no (?:units?|apartments?|homes?) available|not (?:currently )?available|currently unavailable|unavailable|no availability|0 (?:units? )?available)\b/i;
const OPEN_NOW = /\b(?:available (?:now|today|immediately)|move[- ]in (?:ready|today|now)|immediate (?:move[- ]in|availability))\b/i;
const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/** What one line of a page says about openings: how many, from when, now, or none. A line that says none open wins over any count. */
export function availabilityFromText(text: string, year: number = new Date().getUTCFullYear()): { availableCount: number | null; availableFrom: string | null; availableNow: boolean } {
  if (NONE_OPEN.test(text)) return { availableCount: 0, availableFrom: null, availableNow: false };
  const countMatch = /(?<![$\d,.])(\d{1,3})\s*(?:units?|apartments?|homes?)?\s*available\b/i.exec(text) ?? /\bavailable\s*(?:units?)?\s*[:(]\s*(\d{1,3})\b/i.exec(text);
  const count = countMatch ? Number(countMatch[1]) : null;
  let from: string | null = null;
  const numeric = /\bavailable\s*(?:on|from|starting|beginning|as of|:)?\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i.exec(text);
  const worded = /\bavailable\s*(?:on|from|starting|beginning|as of|:)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/i.exec(text);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (numeric) {
    const month = Number(numeric[1]), day = Number(numeric[2]);
    const y = numeric[3] ? (numeric[3].length === 2 ? 2000 + Number(numeric[3]) : Number(numeric[3])) : year;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && y >= 2024 && y <= 2100) from = `${y}-${pad(month)}-${pad(day)}`;
  } else if (worded) {
    const day = Number(worded[2]);
    const y = worded[3] ? Number(worded[3]) : year;
    if (day >= 1 && day <= 31 && y >= 2024 && y <= 2100) from = `${y}-${MONTHS[worded[1].toLowerCase()]}-${pad(day)}`;
  }
  return { availableCount: count !== null && count >= 0 && count <= 500 ? count : null, availableFrom: from, availableNow: OPEN_NOW.test(text) };
}

/** schema.org availability on an offer: InStock, LimitedAvailability, OutOfStock, SoldOut and the like. */
function offerAvailability(offer: Record<string, unknown> | undefined): { availableCount: number | null; availableNow: boolean } {
  if (!offer) return { availableCount: null, availableNow: false };
  const state = typeof offer.availability === "string" ? offer.availability.toLowerCase() : "";
  const levelRaw = valueOf(offer.inventoryLevel);
  const level = typeof levelRaw === "number" ? levelRaw : typeof levelRaw === "string" && /^\d{1,3}$/.test(levelRaw.trim()) ? Number(levelRaw) : null;
  if (/outofstock|soldout|discontinued/.test(state)) return { availableCount: 0, availableNow: false };
  return { availableCount: level !== null && level >= 0 && level <= 500 ? Math.round(level) : null, availableNow: /instock|limitedavailability|onlineonly/.test(state) };
}

const saneRent = (n: number | null) => (n !== null && n >= 300 && n <= 20000 ? Math.round(n) : null);
const saneSqft = (n: number | null) => (n !== null && n >= 150 && n <= 6000 ? Math.round(n) : null);
const saneBeds = (n: number | null) => (n !== null && n >= 0 && n <= 6 ? Math.round(n) : null);
// Never rounded up: 2.5 baths stays 2.5 (it once showed as 3).
const bathText = (n: number | null) => bathsText(n);
/** A bath count stated in words: "2.5 baths", "2 BA". The number is read whole, so "2.75 bath" is never taken as 5. */
const BATHS_SAID = /(?<![\d.])(\d(?:\.\d{1,2})?)\s*(?:bath(?:room)?s?|ba)\b/i;

function offerPrices(object: Record<string, unknown>): { min: number | null; max: number | null } {
  const prices: number[] = [];
  const read = (value: unknown, depth: number) => {
    if (depth > 4 || !value) return;
    if (Array.isArray(value)) { value.forEach((item) => read(item, depth + 1)); return; }
    if (typeof value !== "object") return;
    const offer = value as Record<string, unknown>;
    for (const key of ["price", "lowPrice", "highPrice", "minPrice", "maxPrice"]) { const n = saneRent(num(offer[key])); if (n !== null) prices.push(n); }
    for (const key of ["offers", "priceSpecification"]) read(offer[key], depth + 1);
  };
  read(object.offers, 0);
  read(object.priceSpecification, 0);
  return prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : { min: null, max: null };
}

const isoDate = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

/* ── floor plans a site keeps in its own page data ─────────────────── */

/** "A2 Floorplan", "a2" and "A2 Floor Plan" are one plan. */
const planNameKey = (name: string) => name.toLowerCase().replace(/\bfloor\s?plans?\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
const jsonText = (raw: string): string => { try { return String(JSON.parse(`"${raw}"`)); } catch { return raw; } };
const cleanPlanName = (raw: string) => decodeEntities(raw).replace(/\s+/g, " ").trim().slice(0, 120);

type UnitSeen = { name: string; beds: number; baths: string | null; sqft: number | null; rentMin: number | null; rentMax: number | null; openNow: boolean; from: string | null; stated: number | null };

/** One plan from the units a site lists under it: the lowest and highest rent, how many are listed, and when the first one opens. */
/**
 * Baths from a page's own data. A full and a partial count together are full plus a half each (2 full and 1 half is
 * 2.5, not the 3 a "total" of rooms would say); otherwise the total as stated.
 */
function jsonLdBaths(object: Record<string, unknown>): string | null {
  const full = num(valueOf(object.numberOfFullBathrooms));
  const partial = num(valueOf(object.numberOfPartialBathrooms));
  if (full !== null && partial !== null && full >= 0 && partial >= 0 && partial <= 4) return bathText(full + partial * 0.5);
  return bathText(num(valueOf(object.numberOfBathroomsTotal)) ?? full);
}

function plansFromUnits(units: UnitSeen[]): SiteFloorplan[] {
  const groups = new Map<string, UnitSeen[]>();
  for (const unit of units) { const key = `${planNameKey(unit.name)}|${unit.beds}`; groups.set(key, [...(groups.get(key) ?? []), unit]); }
  return Array.from(groups.values()).map((group) => {
    const lows = group.map((unit) => unit.rentMin).filter((n): n is number => n !== null);
    const highs = group.flatMap((unit) => [unit.rentMin, unit.rentMax]).filter((n): n is number => n !== null);
    const sizes = group.map((unit) => unit.sqft).filter((n): n is number => n !== null);
    const openNow = group.some((unit) => unit.openNow);
    const dates = group.map((unit) => unit.from).filter((d): d is string => d !== null).sort();
    const rentMin = lows.length ? Math.min(...lows) : null;
    const rentMax = highs.length && Math.max(...highs) !== rentMin ? Math.max(...highs) : null;
    return { name: group[0].name, beds: group[0].beds, baths: group[0].baths, sqft: sizes.length ? Math.min(...sizes) : null, rentMin, rentMax, availableFrom: openNow ? null : dates[0] ?? null, availableCount: Math.max(group.length, ...group.map((unit) => unit.stated ?? 0)), availableNow: openNow };
  });
}

const dayOf = (ms: number): string | null => (Number.isFinite(ms) && ms > Date.UTC(2020, 0, 1) && ms < Date.UTC(2100, 0, 1) ? new Date(ms).toISOString().slice(0, 10) : null);

/**
 * Many community sites draw their floor plans with scripts, so the rents never appear as plain lines. The
 * numbers are still in the page the site sends, in one of a few common shapes. Three are read here:
 *  - a list of open units, each with "floorplan_title", "bedrooms", "square_feet", "rent_min" and "rent_max";
 *  - a floor plan card tagged data-floorplan-title, data-bedrooms, data-price-min and data-price-max;
 *  - a floor plan card tagged data-title, data-sqft and data-rent (one rent per open unit), with data-dates.
 * Only what the community's own page states is taken. A site that loads its prices from somewhere else
 * after the page opens gives nothing here.
 */
export function findEmbeddedFloorplans(html: string, now: number = Date.now()): SiteFloorplan[] {
  const today = new Date(now).toISOString().slice(0, 10);
  const field = (chunk: string, key: string, shape: string) => new RegExp(`"${key}"\\s*:\\s*"?(${shape})"?`).exec(chunk)?.[1] ?? null;

  // Open units listed in the page's own data.
  const units: UnitSeen[] = [];
  const starts = Array.from(html.matchAll(/"floorplan_title"\s*:\s*"((?:[^"\\]|\\.){1,120})"/g));
  starts.slice(0, 400).forEach((match, index) => {
    const from = match.index ?? 0;
    const chunk = html.slice(from, Math.min(starts[index + 1]?.index ?? from + 12_000, from + 12_000));
    const beds = saneBeds(num(field(chunk, "bedrooms", "\\d")));
    const name = cleanPlanName(jsonText(match[1]));
    if (beds === null || !name) return;
    const opens = num(field(chunk, "available_date", "\\d{9,13}"));
    const opensMs = opens === null ? null : opens < 1e11 ? opens * 1000 : opens;
    const day = opensMs === null ? null : dayOf(opensMs);
    // The site's own count of open units of this plan sits just before the plan's name in each unit.
    const countMatch = /"availability_count"\s*:\s*"?(\d{1,3})"?/.exec(html.slice(Math.max(0, from - 200), from));
    const stated = countMatch && Number(countMatch[1]) <= 500 ? Number(countMatch[1]) : null;
    const saysNow = /"available_display"\s*:\s*"[^"]{0,20}\bnow\b/i.test(chunk);
    units.push({
      name, beds,
      baths: bathText(num(field(chunk, "bathrooms", "\\d(?:\\.\\d)?"))),
      sqft: saneSqft(num(field(chunk, "square_feet", "\\d{3,4}"))),
      rentMin: saneRent(num(field(chunk, "rent_min", "\\d{3,5}(?:\\.\\d+)?"))),
      rentMax: saneRent(num(field(chunk, "rent_max", "\\d{3,5}(?:\\.\\d+)?"))),
      openNow: saysNow || (day !== null && day <= today),
      from: day !== null && day > today ? day : null,
      stated,
    });
  });
  if (units.some((unit) => unit.rentMin !== null)) return plansFromUnits(units).slice(0, SITE_FLOORPLAN_LIMIT);

  const plans: SiteFloorplan[] = [];
  const nearby = (from: number) => visibleText(html.slice(from, from + 6_000)).replace(/\s+/g, " ").slice(0, 600);
  const bathsIn = (text: string) => bathText(num(BATHS_SAID.exec(text)?.[1]));
  const sqftIn = (text: string) => saneSqft(num(/(\d[\d,]{2,5})\s*(?:sq\.?\s*ft\.?|square feet|sf)\b/i.exec(text)?.[1]));

  // Cards tagged with a title, a bedroom count and a price range.
  for (const tag of Array.from(html.matchAll(/<[a-z0-9]+\b[^>]*\bdata-floorplan-title="[^"]*"[^>]*>/gi))) {
    if (plans.length >= SITE_FLOORPLAN_LIMIT) break;
    const name = cleanPlanName(attr(tag[0], "data-floorplan-title") ?? "");
    const beds = saneBeds(num(attr(tag[0], "data-bedrooms")));
    const low = saneRent(num(attr(tag[0], "data-price-min")));
    const high = saneRent(num(attr(tag[0], "data-price-max")));
    if (!name || beds === null || (low === null && high === null)) continue;
    const text = nearby((tag.index ?? 0) + tag[0].length);
    const rentMin = low ?? high;
    plans.push({ name, beds, baths: bathsIn(text), sqft: sqftIn(text), rentMin, rentMax: high !== null && high !== rentMin ? high : null, availableFrom: null, availableCount: null, availableNow: false });
  }
  if (plans.length) return plans;

  // Cards tagged with one rent per open unit.
  for (const tag of Array.from(html.matchAll(/<[a-z0-9]+\b[^>]*\bdata-rent="[\d.,\s]*"[^>]*>/gi))) {
    if (plans.length >= SITE_FLOORPLAN_LIMIT) break;
    const name = cleanPlanName(attr(tag[0], "data-title") ?? attr(tag[0], "data-name") ?? "");
    const text = nearby((tag.index ?? 0) + tag[0].length);
    const classBeds = /\bbed-(\d)\b/.exec(attr(tag[0], "class") ?? "")?.[1] ?? null;
    const textBeds = /\b(studio)\b|(\d)\s*(?:bed(?:room)?s?|br|bd)\b/i.exec(text);
    const beds = saneBeds(classBeds !== null ? Number(classBeds) : textBeds ? (textBeds[1] ? 0 : Number(textBeds[2])) : null);
    const rents = (attr(tag[0], "data-rent") ?? "").split(",").map((part) => saneRent(num(part.trim()))).filter((n): n is number => n !== null);
    if (!name || beds === null || rents.length === 0) continue;
    const days = (attr(tag[0], "data-dates") ?? "").split(",").map((part) => dayOf(Number(part.trim()))).filter((d): d is string => d !== null).sort();
    const openNow = days.some((day) => day <= today);
    const rentMin = Math.min(...rents);
    plans.push({ name, beds, baths: bathsIn(text), sqft: saneSqft(num(attr(tag[0], "data-sqft"))) ?? sqftIn(text), rentMin, rentMax: Math.max(...rents) !== rentMin ? Math.max(...rents) : null, availableFrom: openNow ? null : days[0] ?? null, availableCount: rents.length, availableNow: openNow });
  }
  return plans;
}

/** Floor plans from schema.org data (FloorPlan, Apartment, Accommodation, Suite), then from the page's own floor plan data, then from plain "1 Bed | 1 Bath | 650 Sq Ft | $1,200" lines. */
export function findFloorplans(html: string, now: number = Date.now()): SiteFloorplan[] {
  const plans: SiteFloorplan[] = [];
  const seen = new Set<string>();
  const add = (found: SiteFloorplan) => {
    // What the plan's own name says about baths wins over a count kept beside it.
    const plan = { ...found, baths: bathsInName(found.name) ?? found.baths };
    const key = `${plan.name.toLowerCase()}|${plan.beds}|${plan.sqft ?? ""}`;
    if (seen.has(key) || plans.length >= SITE_FLOORPLAN_LIMIT) return;
    seen.add(key);
    plans.push(plan);
  };
  for (const object of jsonLdObjects(html)) {
    const types = typesOf(object);
    if (!types.some((type) => ["floorplan", "apartment", "accommodation", "suite", "singlefamilyresidence"].includes(type))) continue;
    const beds = saneBeds(num(valueOf(object.numberOfBedrooms) ?? valueOf(object.numberOfRooms)));
    if (beds === null) continue;
    const name = typeof object.name === "string" && object.name.trim() ? decodeEntities(object.name).replace(/\s+/g, " ").trim().slice(0, 120) : beds === 0 ? "Studio" : `${beds} Bedroom`;
    const prices = offerPrices(object);
    const offers = Array.isArray(object.offers) ? object.offers[0] : object.offers;
    add({
      name, beds,
      baths: jsonLdBaths(object),
      sqft: saneSqft(num(valueOf(object.floorSize))),
      rentMin: prices.min, rentMax: prices.max !== prices.min ? prices.max : null,
      availableFrom: isoDate((offers as Record<string, unknown> | undefined)?.availabilityStarts ?? object.availabilityStarts),
      ...offerAvailability(offers as Record<string, unknown> | undefined),
    });
  }
  // What the page's own data says fills in a plan already found (rent, openings, size) and adds the ones not found.
  const embedded = findEmbeddedFloorplans(html, now);
  if (embedded.length) {
    for (const extra of embedded) {
      const index = plans.findIndex((plan) => plan.beds === extra.beds && planNameKey(plan.name) === planNameKey(extra.name));
      if (index < 0) { add(extra); continue; }
      const first = plans[index];
      plans[index] = {
        ...first,
        baths: first.baths ?? extra.baths,
        sqft: first.sqft ?? extra.sqft,
        rentMin: first.rentMin ?? extra.rentMin,
        rentMax: first.rentMin === null ? extra.rentMax : first.rentMax,
        availableFrom: first.availableFrom ?? extra.availableFrom,
        availableCount: first.availableCount ?? extra.availableCount,
        availableNow: first.availableNow || extra.availableNow,
      };
    }
    return plans;
  }
  if (plans.length) return plans;
  // No structured data: read lines that state beds, baths and at least size or rent together.
  for (const line of visibleText(html).split("\n")) {
    if (line.length > 260) continue;
    const bedsMatch = /\b(studio)\b|(\d)\s*(?:bed(?:room)?s?|br|bd)\b/i.exec(line);
    const bathsMatch = BATHS_SAID.exec(line);
    if (!bedsMatch || !bathsMatch) continue;
    const sqft = saneSqft(num(/(\d[\d,]{2,5})\s*(?:sq\.?\s*ft\.?|square feet|sf)\b/i.exec(line)?.[1]));
    const rents = Array.from(line.matchAll(/\$\s?(\d[\d,]{2,6})/g)).map((m) => saneRent(num(m[1]))).filter((n): n is number => n !== null);
    if (sqft === null && rents.length === 0) continue;
    const beds = bedsMatch[1] ? 0 : Number(bedsMatch[2]);
    const lead = line.slice(0, bedsMatch.index).replace(/[|,·:\-–]+\s*$/, "").trim();
    add({ name: (lead.length >= 2 && lead.length <= 60 ? lead : beds === 0 ? "Studio" : `${beds} Bedroom`), beds, baths: bathText(Number(bathsMatch[1])), sqft, rentMin: rents.length ? Math.min(...rents) : null, rentMax: rents.length > 1 && Math.max(...rents) !== Math.min(...rents) ? Math.max(...rents) : null, ...availabilityFromText(line) });
  }
  return plans;
}

/* ── the current special ───────────────────────────────────────────── */

const SPECIAL_SIGNALS = [/\b\d+\s*(?:weeks?|months?)\s+free\b/i, /\b(?:one|two|three|four|six|eight)\s+(?:weeks?|months?)\s+free\b/i, /\bfree\s+rent\b/i, /\$\s?\d[\d,]*\s+off\b/i, /\blook\s*(?:&|and)\s*lease\b/i, /\bwaived\s+(?:application|admin|deposit|fees?)\b/i, /\b(?:application|admin(?:istrative)?|deposit)\s+fees?\s+waived\b/i, /\bmove[- ]in\s+special\b/i, /\b(?:half|1\/2)\s+off\b/i, /\bgift\s+card\b/i];

/** The community's current special in its own words, one sentence, or null. Fine print and menu labels are not specials. */
export function findSpecial(html: string): string | null {
  const candidates: string[] = [];
  for (const line of visibleText(html).split("\n")) {
    for (const sentence of line.split(/(?<=[.!])\s+/)) {
      const text = sentence.replace(/\s+/g, " ").trim();
      if (text.length < 12 || text.length > SPECIAL_MAX) continue;
      if (!SPECIAL_SIGNALS.some((signal) => signal.test(text))) continue;
      if (/\b(?:restrictions apply|terms and conditions|cookie|privacy policy)\b/i.test(text) && text.length < 40) continue;
      candidates.push(text);
    }
  }
  if (!candidates.length) return null;
  // Prefer the sentence with a number in it (weeks, dollars): it says what the special is.
  return candidates.find((text) => /\d/.test(text)) ?? candidates[0];
}

/* ── photos ────────────────────────────────────────────────────────── */

export type SitePhotoKind = "exterior" | "interior" | "amenity" | "other";
export type SitePhoto = { url: string; caption: string | null; kind: SitePhotoKind };

const NOT_A_PHOTO = /(logo|icon|sprite|favicon|badge|equal[-_ ]?housing|\bada[-_ ]|pet[-_ ]?friendly[-_ ]?icon|floor[-_ ]?plan|floorplan|site[-_ ]?map|sitemap|\bmap\b|placeholder|spinner|loading|avatar|headshot|staff|team[-_ ]|social|facebook|instagram|twitter|youtube|tiktok|linkedin|yelp|google[-_ ]?play|app[-_ ]?store|award|accolade|pixel|tracking|banner[-_ ]?ad|qr[-_ ]?code|1x1|blank\.)/i;
/** Pictures that are not of this community: a website theme's sample pictures, stock photo libraries, and stand-in images. */
const NOT_THEIR_PHOTO = /(\/s3\/themes\/|shutterstock|istock|getty[-_ ]?images|adobe[-_ ]?stock|stock[-_ ]?photo|unsplash|pexels|placeholder|placehold\.|dummyimage)/i;
const KIND_WORDS: Array<[SitePhotoKind, RegExp]> = [
  ["exterior", /(exterior|building|aerial|drone|front|entrance|facade|street|community[-_ ]?view|property[-_ ]?view|courtyard|skyline)/i],
  ["amenity", /(pool|gym|fitness|clubhouse|club[-_ ]?room|lounge|grill|bbq|dog[-_ ]?park|playground|amenit|rooftop|business[-_ ]?center|cowork|spa|sauna|firepit|fire[-_ ]?pit|garage|parking|mail|package)/i],
  ["interior", /(interior|kitchen|living|bedroom|bathroom|bath\b|closet|dining|balcony|patio|model|unit\b|apartment[-_ ]?home|laundry|washer)/i],
];
export function photoKind(text: string): SitePhotoKind {
  for (const [kind, words] of KIND_WORDS) if (words.test(text)) return kind;
  return "other";
}

function bestFromSrcset(srcset: string): string | null {
  let best: { url: string; weight: number } | null = null;
  for (const part of srcset.split(/,\s+(?=\S)/)) {
    const [url, size] = part.trim().split(/\s+/);
    if (!url) continue;
    const weight = size?.endsWith("w") ? Number(size.slice(0, -1)) : size?.endsWith("x") ? Number(size.slice(0, -1)) * 1000 : 1;
    if (!best || weight > best.weight) best = { url, weight: Number.isFinite(weight) ? weight : 1 };
  }
  return best?.url ?? null;
}

/* Sites built on the big apartment website systems hand a page small, cropped copies of each picture and
   keep the size in the address. A small copy is thrown away when it is stored (photoShapeOk), which is
   why whole communities ended up with no photos (found Dec 28 2026 on eight real home pages: seven used
   one system, all with pictures 192 to 576 wide). These rules ask the same image host for the whole
   picture instead. Only the size part of the address changes; the host and the picture stay the same. */

const FULL_WIDTH = 1600;
const TRANSFORM_KEYS = new Set(["a", "ar", "b", "bo", "c", "co", "d", "dn", "dpr", "e", "f", "fl", "g", "h", "l", "o", "q", "r", "t", "u", "w", "x", "y", "z"]);
const isTransformPart = (part: string) => part.length > 0 && part.split(",").every((token) => { const cut = token.indexOf("_"); return cut > 0 && cut < token.length - 1 && TRANSFORM_KEYS.has(token.slice(0, cut)); });
const usesUploadTransforms = (host: string) => host === "resource.rentcafe.com" || host === "res.cloudinary.com" || host.endsWith(".cloudinary.com");

/** Splits an "/image/upload/<size parts>/<the picture>" address. Null when it is not one, or when it is signed (a signed address must not be changed). */
function uploadParts(url: URL): { head: string; sizes: string[]; rest: string[] } | null {
  if (!usesUploadTransforms(url.hostname.toLowerCase())) return null;
  const marker = "/image/upload/";
  const at = url.pathname.indexOf(marker);
  if (at < 0) return null;
  const parts = url.pathname.slice(at + marker.length).split("/");
  if (parts.some((part) => /^s--[\w-]+--$/.test(part))) return null;
  let count = 0;
  while (count < parts.length - 1 && isTransformPart(parts[count])) count += 1;
  return { head: url.pathname.slice(0, at + marker.length), sizes: parts.slice(0, count), rest: parts.slice(count) };
}

/**
 * The address of the whole picture, at a size worth keeping, for an image address that states a small
 * size. An address this does not understand comes back unchanged. Never changes the host, never touches
 * a signed address, and only rewrites a size it can read.
 */
export function fullSizePhotoUrl(input: URL): URL {
  const url = new URL(input.toString());
  const host = url.hostname.toLowerCase();
  const small = (width: number | null, height: number | null) => (width !== null && width < 800) || (height !== null && height < 450);

  const upload = uploadParts(url);
  if (upload) {
    // The last size part is the size the page gets. One that is already big enough is left exactly as the site wrote it.
    const last = upload.sizes[upload.sizes.length - 1] ?? "";
    const stated = (key: string) => num(new RegExp(`(?:^|,)${key}_(\\d{1,5})(?:,|$)`).exec(last)?.[1]);
    if (small(stated("w"), stated("h"))) url.pathname = `${upload.head}q_auto,f_auto,c_limit,w_${FULL_WIDTH}/${upload.rest.join("/")}`;
    return url;
  }
  // ".../fit-in/400x225/<the picture>": the same address without the box is the whole picture.
  if (host.endsWith(".entrata.com")) {
    const boxed = /^\/fit-in\/\d{2,4}x\d{2,4}\//.exec(url.pathname);
    if (boxed) url.pathname = url.pathname.slice(boxed[0].length - 1);
    return url;
  }
  // "/media/<id>.jpg/v1/fill/w_400,h_300,.../name.jpg": the part before /v1/ is the whole picture.
  if (host === "static.wixstatic.com") {
    const whole = /^(\/media\/[^/]+\.(?:jpe?g|png|webp))\/v1\//i.exec(url.pathname);
    if (whole) { url.pathname = whole[1]; url.search = ""; }
    return url;
  }
  if (host === "images.squarespace-cdn.com" || host.endsWith(".squarespace.com")) {
    const format = /^(\d{2,4})w$/.exec(url.searchParams.get("format") ?? "");
    if (!url.searchParams.has("format") || (format && Number(format[1]) < 1500)) url.searchParams.set("format", "1500w");
    return url;
  }
  // A site's own resizer: "/_next/image?url=...&w=640&q=75". 1920 is one of the sizes it always allows.
  if (url.pathname === "/_next/image" && url.searchParams.has("url")) {
    if (small(num(url.searchParams.get("w")), null)) url.searchParams.set("w", "1920");
    return url;
  }
  // "photo-300x200.jpg" beside the uploaded "photo.jpg".
  if (/\/wp-content\/uploads\//i.test(url.pathname)) {
    const sized = /-(\d{2,4})x(\d{2,4})(\.(?:jpe?g|png|webp))$/i.exec(url.pathname);
    if (sized && small(Number(sized[1]), Number(sized[2]))) url.pathname = url.pathname.slice(0, sized.index) + sized[3];
    return url;
  }
  // "?w=400&h=300" or "?width=480": ask for a wider copy and let the height follow. A signed address ("s=", "sig=", "token=") is left alone.
  if (url.search && !["s", "sig", "signature", "token", "expires"].some((key) => url.searchParams.has(key))) {
    const widthKey = ["w", "width"].find((key) => /^\d{2,4}$/.test(url.searchParams.get(key) ?? ""));
    const heightKey = ["h", "height"].find((key) => /^\d{2,4}$/.test(url.searchParams.get(key) ?? ""));
    if (widthKey && small(Number(url.searchParams.get(widthKey)), heightKey ? Number(url.searchParams.get(heightKey)) : null)) {
      url.searchParams.set(widthKey, String(FULL_WIDTH));
      if (heightKey) url.searchParams.delete(heightKey);
    }
  }
  return url;
}

/**
 * One name for one picture, whatever size the address asks for: the same photo seen as a thumbnail on
 * the home page and full size in the gallery is one photo, and a photo stored before the size rules
 * above is not stored a second time.
 */
export function photoIdentity(raw: string): string {
  let url: URL;
  try { url = fullSizePhotoUrl(new URL(raw)); } catch { return raw.split("?")[0].toLowerCase(); }
  const upload = uploadParts(url);
  let path = upload ? `${upload.head}${upload.rest.join("/")}` : url.pathname;
  const inner = url.pathname === "/_next/image" ? url.searchParams.get("url") : null;
  if (inner) path = `${path}?${inner}`;
  try { path = decodeURIComponent(path); } catch { /* keep it as written */ }
  return `${url.hostname}${path}`.toLowerCase();
}

const LAZY_ATTRS = ["data-src", "data-lazy-src", "data-lazy", "data-original", "data-original-src", "data-full", "data-full-src", "data-large", "data-large-src", "data-image", "data-img", "data-img-src", "data-flickity-lazyload", "data-zoom-image", "data-hi-res"];
const BACKGROUND_ATTRS = ["data-bg", "data-background", "data-background-image", "data-bg-src", "data-bgset", "data-image-src", "data-thumb-src"];
const IMAGE_FILE = /\.(?:jpe?g|png|webp|avif)$/i;
const cssUrls = (text: string) => Array.from(text.matchAll(/url\(\s*(?:&quot;|["'])?([^"')\s]+?)(?:&quot;|["'])?\s*\)/gi)).map((match) => decodeEntities(match[1]));

/**
 * Photos of the community from a page: structured data and Open Graph
 * first, then the page's own images in every shape a gallery commonly
 * takes (plain and lazy images, picture sources, background pictures,
 * links that open the big picture, and a gallery listed in the page's own
 * data). Logos, icons, maps, floor plan drawings, staff photos, stock
 * pictures and anything marked small are left out. An address that states
 * a small size is swapped for the whole picture (fullSizePhotoUrl).
 * Exterior photos come first, then amenities, then interiors (Builder
 * Deals' rule: lead with the whole building).
 */
export function findPhotos(html: string, pageUrl: string): SitePhoto[] {
  const found = new Map<string, SitePhoto>();
  /** Returns true when the address stated a small size and was swapped for the whole picture. */
  const add = (raw: string | null | undefined, caption: string | null, hint = "", markedSmall = false): boolean => {
    const stated = safeSiteUrl((raw ?? "").trim().replace(/ /g, "%20"), pageUrl);
    if (!stated) return false;
    const url = fullSizePhotoUrl(stated);
    const grown = url.toString() !== stated.toString();
    if (markedSmall && !grown) return false;
    let path = url.pathname.toLowerCase();
    try { path = decodeURIComponent(url.pathname).toLowerCase(); } catch { /* keep it as written */ }
    if (/\.(svg|gif|ico|webm|mp4|pdf)$/.test(path)) return grown;
    const label = `${path} ${caption ?? ""} ${hint}`;
    if (NOT_A_PHOTO.test(label) || NOT_THEIR_PHOTO.test(`${url.hostname} ${path}`)) return grown;
    const key = photoIdentity(url.toString());
    if (found.has(key) || found.size >= SITE_PHOTO_LIMIT * 3) return grown;
    found.set(key, { url: url.toString(), caption: caption && caption.length >= 3 && caption.length <= 190 ? caption : null, kind: photoKind(label) });
    return grown;
  };
  for (const object of jsonLdObjects(html)) {
    const types = typesOf(object);
    if (!types.some((type) => ["apartmentcomplex", "residence", "apartment", "localbusiness", "realestatelisting", "place", "lodgingbusiness", "imagegallery", "imageobject", "product"].includes(type))) continue;
    const images = [object.image, object.photo, object.contentUrl].flat();
    for (const image of images) {
      if (typeof image === "string") add(image, null);
      else if (image && typeof image === "object") { const item = image as Record<string, unknown>; add(typeof item.url === "string" ? item.url : typeof item.contentUrl === "string" ? item.contentUrl : null, typeof item.caption === "string" ? item.caption : typeof item.name === "string" ? item.name : null); }
    }
  }
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const property = (attr(tag, "property") ?? attr(tag, "name") ?? "").toLowerCase();
    if (property === "og:image" || property === "og:image:secure_url" || property === "twitter:image") add(attr(tag, "content"), null);
  }
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    const width = Number(attr(tag, "width"));
    const height = Number(attr(tag, "height"));
    // A picture the page shows small is skipped, unless its address can be swapped for the whole picture.
    const markedSmall = (width > 0 && width < 500) || (height > 0 && height < 300);
    const srcset = attr(tag, "data-srcset") ?? attr(tag, "data-lazy-srcset") ?? attr(tag, "srcset");
    const lazy = LAZY_ATTRS.map((name) => attr(tag, name)).find((value) => value && !value.startsWith("data:")) ?? BACKGROUND_ATTRS.map((name) => attr(tag, name)).find((value) => value && !value.startsWith("data:"));
    const src = (srcset ? bestFromSrcset(srcset) : null) ?? lazy ?? attr(tag, "src");
    if (!src || src.startsWith("data:")) continue;
    add(src, attr(tag, "alt") || attr(tag, "title"), `${attr(tag, "class") ?? ""} ${attr(tag, "id") ?? ""}`, markedSmall);
  }
  // <picture><source srcset="..."> (a video's or a sound's source has no srcset).
  for (const tag of html.match(/<source\b[^>]*>/gi) ?? []) {
    if (/^(?:video|audio)\//i.test(attr(tag, "type") ?? "")) continue;
    const srcset = attr(tag, "data-srcset") ?? attr(tag, "srcset");
    const best = srcset ? bestFromSrcset(srcset) : null;
    if (best && !best.startsWith("data:")) add(best, null);
  }
  // A picture set as a background: style="background-image:url(...)" or one of the lazy background attributes. A gallery slide is often built this way.
  for (const tag of html.match(/<(?!img\b|script\b|style\b|meta\b|link\b)[a-z][a-z0-9]*\b[^>]*\b(?:style|data-bg|data-background|data-background-image|data-bg-src|data-bgset|data-image-src|data-thumb-src)\s*=[^>]*>/gi) ?? []) {
    const hint = `${attr(tag, "class") ?? ""} ${attr(tag, "id") ?? ""}`;
    const caption = attr(tag, "aria-label") || attr(tag, "title");
    const style = attr(tag, "style");
    if (style && /background/i.test(style)) for (const value of cssUrls(style)) add(value, caption, hint);
    for (const name of BACKGROUND_ATTRS) {
      const value = attr(tag, name);
      if (!value || value.startsWith("data:")) continue;
      if (/url\(/i.test(value)) for (const inner of cssUrls(value)) add(inner, caption, hint);
      else add(name === "data-bgset" ? bestFromSrcset(value) : value, caption, hint);
    }
  }
  // A link that opens the big picture (a gallery's thumbnails usually are such links).
  for (const tag of html.match(/<a\b[^>]*>/gi) ?? []) {
    const target = [attr(tag, "href"), attr(tag, "data-src"), attr(tag, "data-href"), attr(tag, "data-full"), attr(tag, "data-image")].find((value) => value && IMAGE_FILE.test(value.split(/[?#]/)[0]));
    if (target) add(target, attr(tag, "title") || attr(tag, "data-caption") || attr(tag, "aria-label"), `${attr(tag, "class") ?? ""} ${attr(tag, "id") ?? ""}`);
  }
  // A gallery listed in the page's own data: image addresses inside a script (not structured data, read above). Taken only when the script lists three or more pictures, so a lone logo or tracking image in a script is not.
  for (const block of html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) ?? []) {
    const open = /^<script\b[^>]*>/i.exec(block)?.[0] ?? "";
    if (/application\/ld\+json/i.test(open) || attr(open, "src")) continue;
    const body = block.slice(open.length, -9).replace(/\\u002f/gi, "/").replace(/\\\//g, "/").replace(/\\u0026/gi, "&");
    const listed = Array.from(new Set(Array.from(body.matchAll(/(?:https:)?\/\/[a-z0-9.-]+\.[a-z]{2,}\/[^"'\\\s<>)]{1,600}?\.(?:jpe?g|png|webp)(?:\?[^"'\\\s<>)]{0,300})?/gi)).map((match) => (match[0].startsWith("//") ? `https:${match[0]}` : match[0]))));
    if (listed.length < 3) continue;
    for (const value of listed.slice(0, 120)) add(value, null);
  }
  const order: Record<SitePhotoKind, number> = { exterior: 0, amenity: 1, interior: 2, other: 3 };
  return Array.from(found.values()).map((photo, index) => ({ photo, index })).sort((a, b) => order[a.photo.kind] - order[b.photo.kind] || a.index - b.index).slice(0, SITE_PHOTO_LIMIT).map((entry) => entry.photo);
}

/** A stored photo must be a real picture of the place: big enough, and not a strip or a tall sliver. */
export function photoShapeOk(width: number | null | undefined, height: number | null | undefined): boolean {
  if (!width || !height) return false;
  if (width < 800 || height < 450) return false;
  const ratio = width / height;
  return ratio >= 0.6 && ratio <= 2.6;
}

/* ── which other pages to read ─────────────────────────────────────── */

/* Each kind of page, with the words that name it, best first. A link is scored by the first set of words
   it matches, so "Photo Gallery" beats "Virtual Tours" for the photos page wherever each sits in the menu
   (seen on real menus Dec 28 2026: "Virtual Tours" and "Schedule a Tour" often come before "Gallery"). */
const PAGE_WORDS: Array<[string, RegExp[]]> = [
  ["floorplans", [/(floor[-_ ]?plans?|floorplans?|availability|apartments?[-_ ]?for[-_ ]?rent|pricing)/i]],
  ["photos", [/(gallery|photos?|pictures)/i, /tour/i]],
  ["specials", [/(specials?|offers?|promotions?|deals?)/i]],
  ["amenities", [/(amenit|features)/i]],
  ["contact", [/(contact|get[-_ ]?in[-_ ]?touch)/i]],
];
/** A page for booking a visit is not a photos page. */
const BOOKING_PAGE = /(schedul|book|request|appointment|self[-_ ]?guided|in[-_ ]?person|contact)/i;

/**
 * Up to three more pages on the same site worth reading: floor plans, the gallery, specials, one of each,
 * and the amenities page (it is mostly photos) when one of those three is missing.
 *
 * The contact page (Dec 29 2026): read only to find the leasing office's email, so only when the home page
 * offers none, only in a page that is to spare (never in place of floor plans, the gallery or specials), and
 * only when it is the community's OWN contact page: on a manager's page for one community
 * ("/property/elm-row/") the menu's "Contact" is the company's, and its address is not the leasing office's.
 * It goes ahead of the amenities page when a gallery was found (the photos are covered), after it otherwise.
 */
export function findPages(html: string, pageUrl: string): string[] {
  const base = safeSiteUrl(pageUrl);
  if (!base) return [];
  const picked = new Map<string, { url: string; rank: number }>();
  const wantContact = findLeasingEmail(html, pageUrl) === null;
  const ownPath = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`;
  for (const tag of html.match(/<a\b[^>]*>[\s\S]{0,400}?<\/a>/gi) ?? []) {
    const href = attr(tag, "href");
    if (!href || /^(mailto|tel|javascript|sms):/i.test(href) || href.startsWith("#")) continue;
    const url = safeSiteUrl(href, base.toString());
    if (!url || !sameSite(url, base) || /\.(pdf|jpe?g|png|webp|zip|docx?)$/i.test(url.pathname)) continue;
    if (url.pathname === base.pathname) continue;
    const label = `${url.pathname} ${visibleText(tag)}`;
    for (const [kind, ranks] of PAGE_WORDS) {
      const rank = ranks.findIndex((words) => words.test(label));
      if (rank < 0) continue;
      if (kind === "photos" && rank > 0 && BOOKING_PAGE.test(label)) continue;
      if (kind === "contact" && !(wantContact && url.pathname.startsWith(ownPath))) continue;
      const held = picked.get(kind);
      if (!held || rank < held.rank) { url.search = ""; picked.set(kind, { url: url.toString(), rank }); }
      break;
    }
  }
  const order = picked.has("photos") ? ["floorplans", "photos", "specials", "contact", "amenities"] : ["floorplans", "photos", "specials", "amenities", "contact"];
  return Array.from(new Set(order.map((kind) => picked.get(kind)?.url).filter((value): value is string => Boolean(value)))).slice(0, SITE_PAGE_BUDGET - 1);
}

/* ── the leasing office's own email ────────────────────────────────── */

/** Addresses that are never a leasing office: nobody reads them, or they belong to another department. */
const EMAIL_NOT_LEASING = /^(no-?reply|do-?not-?reply|donotreply|careers?|jobs?|hr|recruit\w*|press|media|pr|webmaster|postmaster|abuse|privacy|legal|compliance|accessibility|ada|investors?|vendors?|billing|accounting|ap|ar|payables?|unsubscribe|newsletter|marketing|corporate|maintenance|emergency|example|test|name|email|you|your\w*|user\w*)([.+_\-].*)?$/i;
/** Companies that build or host apartment websites, and stand-in domains: an address there is theirs, not the community's. */
const EMAIL_NOT_THEIRS = /(^|\.)(rentcafe|entrata|yardi|realpage|g5searchmarketing|getg5|repli360|apartments247|rentmanager|appfolio|buildium|knockcrm|knock|funnelleasing|wix|wixpress|squarespace|godaddy|wordpress|weebly|sentry|cloudflare|google|facebook|example|domain|email|yourdomain|sample|test)\.(com|net|org|io|app|co)$/i;
const registrable = (host: string) => host.toLowerCase().replace(/^www\./, "").split(".").slice(-2).join(".");
const plainAddress = (raw: string): string | null => {
  const text = raw.trim();
  return text.length <= 254 && /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+$/.test(text) && !/\.(png|jpe?g|gif|webp|svg|css|js)$/i.test(text) ? text.toLowerCase() : null;
};

/**
 * The leasing office's email as the community's own page gives it, or null. Only an address the page itself
 * offers for writing to them is taken: a "mailto:" link, or the email in the page's own business data. An address
 * merely printed somewhere in the text is not. Left out: no-reply, careers, press, billing and the like; any
 * address at a company that builds apartment websites; anything that is not one plain address.
 * Which one, when a page offers several: one with "leasing" in it first, then one at the site's own domain, then
 * a general one (info, office, contact, hello, manager). When nothing says which, the page's ONLY address is
 * taken; with two or more that cannot be told apart, none is. Nothing is guessed.
 */
export function findLeasingEmail(html: string, pageUrl: string): string | null {
  const seen: string[] = [];
  const add = (raw: string | null | undefined) => {
    if (!raw) return;
    let text = decodeEntities(raw).trim();
    try { text = decodeURIComponent(text); } catch { /* left as written */ }
    // One address only: a mailto with several recipients is not taken apart.
    const address = plainAddress(text.replace(/^mailto:/i, "").split("?")[0]);
    if (!address || seen.includes(address)) return;
    const [local, domain] = address.split("@");
    if (EMAIL_NOT_LEASING.test(local) || EMAIL_NOT_THEIRS.test(domain)) return;
    seen.push(address);
  };
  for (const match of Array.from(html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"(mailto:[^"]*)"|'(mailto:[^']*)')/gi))) add(match[1] ?? match[2]);
  for (const object of jsonLdObjects(html)) if (typeof object.email === "string") add(object.email);
  if (!seen.length) return null;
  let site = "";
  try { site = registrable(new URL(pageUrl).hostname); } catch { /* no site to compare with */ }
  const score = (address: string) => {
    const [local, domain] = address.split("@");
    return (/leasing/.test(local) ? 4 : 0) + (site && registrable(domain) === site ? 2 : 0) + (/^(info|office|contact|hello|manager|management|rent|live|apartments?)\b/.test(local) ? 1 : 0);
  };
  const ranked = seen.map((address, index) => ({ address, index, score: score(address) })).sort((a, b) => b.score - a.score || a.index - b.index);
  if (ranked.length === 1) return ranked[0].address;
  // Several: the best one has to stand out. Two that score the same cannot be told apart, so neither is taken.
  return ranked[0].score > 0 && ranked[0].score > ranked[1].score ? ranked[0].address : null;
}

/* ── putting a visit together ──────────────────────────────────────── */

export type SiteReading = { floorplans: SiteFloorplan[]; photos: SitePhoto[]; special: string | null; /** The leasing office's own email, when a page offers one. Left out = none found. */ email?: string | null };

/** Merges what each page said: floor plans and photos without repeats, and the first special found. */
export function mergeReadings(readings: SiteReading[]): SiteReading {
  const plans = new Map<string, SiteFloorplan>();
  const photos = new Map<string, SitePhoto>();
  let special: string | null = null;
  let email: string | null = null;
  for (const reading of readings) {
    // The first page that offers one (the home page is read first).
    email = email ?? reading.email ?? null;
    for (const plan of reading.floorplans) {
      const key = `${plan.name.toLowerCase()}|${plan.beds}|${plan.sqft ?? ""}`;
      const first = plans.get(key);
      if (!first) { plans.set(key, plan); continue; }
      // The same plan on a second page (the floor plans page after the home page) fills in what the first lacked, openings included.
      plans.set(key, {
        ...first,
        rentMin: first.rentMin ?? plan.rentMin,
        rentMax: first.rentMin === null ? plan.rentMax : first.rentMax,
        availableFrom: first.availableFrom ?? plan.availableFrom,
        availableCount: first.availableCount ?? plan.availableCount,
        availableNow: first.availableNow || plan.availableNow,
      });
    }
    for (const photo of reading.photos) { const key = photoIdentity(photo.url); if (!photos.has(key)) photos.set(key, photo); }
    special = special ?? reading.special;
  }
  const order: Record<SitePhotoKind, number> = { exterior: 0, amenity: 1, interior: 2, other: 3 };
  return {
    floorplans: Array.from(plans.values()).slice(0, SITE_FLOORPLAN_LIMIT),
    photos: Array.from(photos.values()).map((photo, index) => ({ photo, index })).sort((a, b) => order[a.photo.kind] - order[b.photo.kind] || a.index - b.index).slice(0, SITE_PHOTO_LIMIT).map((entry) => entry.photo),
    special,
    ...(email ? { email } : {}),
  };
}

export function readPage(html: string, pageUrl: string): SiteReading {
  const email = findLeasingEmail(html, pageUrl);
  return { floorplans: findFloorplans(html), photos: findPhotos(html, pageUrl), special: findSpecial(html), ...(email ? { email } : {}) };
}

/** Beds, rent and size ranges for the community row, from its floor plans. */
export function rangesFromFloorplans(plans: SiteFloorplan[]): { bedsMin: number | null; bedsMax: number | null; rentMin: number | null; rentMax: number | null; sqftMin: number | null; sqftMax: number | null } {
  const range = (values: Array<number | null>) => { const real = values.filter((value): value is number => value !== null); return real.length ? { min: Math.min(...real), max: Math.max(...real) } : { min: null, max: null }; };
  const beds = range(plans.map((plan) => plan.beds));
  const rent = range(plans.flatMap((plan) => [plan.rentMin, plan.rentMax]));
  const sqft = range(plans.map((plan) => plan.sqft));
  return { bedsMin: beds.min, bedsMax: beds.max, rentMin: rent.min, rentMax: rent.max, sqftMin: sqft.min, sqftMax: sqft.max };
}
