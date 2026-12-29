import { randomBytes } from "crypto";
import { answerLine } from "../shared/apartmentsForms";
import type { ApartmentCommunity } from "../drizzle/schema";
import { APARTMENT_MARKETS, type ApartmentMarket, type LocatorApartment } from "../shared/apartments";

/**
 * Apartments: the rules that do not need a database, kept apart so they are
 * tested on their own (server/apartmentsService.test.ts).
 */

/** Dec 21, 2026 (Peter: "The whole point of this is so you have every apartment complex that pays commission"). */
export function payOnFile(row: Pick<ApartmentCommunity, "commissionPercent" | "commissionFlat"> & { commissionEscortPercent?: number | null }): boolean {
  return (row.commissionPercent ?? 0) > 0 || (row.commissionEscortPercent ?? 0) > 0 || (row.commissionFlat ?? 0) > 0;
}

/**
 * A renter sees every live community, paying or not. Dec 21, 2026, 7:08 PM, Trey (relayed by Peter): "I would
 * honestly keep them all available... they don't have 'access to all complexes', I don't want that optic."
 * This replaced the 6:51 PM rule (pay on file only). What a community pays still decides the locator's own
 * default list and its order, never what a renter can find.
 */
export function shownToRenters(row: Pick<ApartmentCommunity, "status">): boolean {
  return row.status === "live";
}

/** Highest pay first: the better of send and escort percent, then flat fee, then bonus; confirmed pay ahead of unconfirmed at the same number. */
export function sortByPay<T extends Pick<LocatorApartment, "commission" | "title">>(apartments: readonly T[]): T[] {
  const score = (a: T) => [Math.max(a.commission.percent ?? 0, a.commission.escortPercent ?? 0), a.commission.flat ?? 0, a.commission.bonus ?? 0, a.commission.confirmed ? 1 : 0];
  return [...apartments].sort((a, b) => {
    const x = score(a);
    const y = score(b);
    for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return y[i] - x[i];
    return a.title.localeCompare(b.title);
  });
}

export function newHandle(): string {
  return randomBytes(8).toString("hex");
}

export function newToken(): string {
  return randomBytes(24).toString("hex");
}

const CITY_MARKETS: Record<string, ApartmentMarket> = {
  "san antonio": "san-antonio", schertz: "san-antonio", cibolo: "san-antonio", converse: "san-antonio", "live oak": "san-antonio", "universal city": "san-antonio",
  selma: "san-antonio", helotes: "san-antonio", "leon valley": "san-antonio", boerne: "san-antonio", "alamo heights": "san-antonio", "castle hills": "san-antonio", seguin: "san-antonio",
  "new braunfels": "new-braunfels",
  austin: "austin", "round rock": "austin", "cedar park": "austin", pflugerville: "austin", leander: "austin", georgetown: "austin", kyle: "austin", buda: "austin",
  "san marcos": "austin", hutto: "austin", manor: "austin", lakeway: "austin", "bee cave": "austin",
  dallas: "dfw", "fort worth": "dfw", plano: "dfw", frisco: "dfw", irving: "dfw", arlington: "dfw", mckinney: "dfw", denton: "dfw", garland: "dfw", richardson: "dfw", lewisville: "dfw", carrollton: "dfw", addison: "dfw", allen: "dfw", "grand prairie": "dfw", mesquite: "dfw",
  houston: "houston", katy: "houston", "sugar land": "houston", "the woodlands": "houston", spring: "houston", pearland: "houston", cypress: "houston", humble: "houston", pasadena: "houston", "league city": "houston", conroe: "houston", "missouri city": "houston",
};

/** "San Antonio / New Braunfels", "DFW", "Dallas-Fort Worth", "Houston": the sheet's Metro column. */
export function marketForMetro(value: string | null | undefined): ApartmentMarket | null {
  const text = (value ?? "").toLowerCase();
  if (!text.trim()) return null;
  if (/san antonio/.test(text)) return "san-antonio";
  if (/new braunfels/.test(text)) return "new-braunfels";
  if (/austin/.test(text)) return "austin";
  if (/dfw|dallas|fort worth|ft\.? worth/.test(text)) return "dfw";
  if (/htx|houston/.test(text)) return "houston";
  return null;
}

/** M/D/YYYY, M/D/YY or YYYY-MM-DD → YYYY-MM-DD; anything else is not a date. */
export function parseSheetDate(value: string): string | null {
  const text = value.trim();
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  const parts = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : us ? [Number(us[3]) < 100 ? 2000 + Number(us[3]) : Number(us[3]), Number(us[1]), Number(us[2])] : null;
  if (!parts) return null;
  const [year, month, day] = parts;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 2000 || year > 2100 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** A Yes / No cell; anything else, including blank, is "not asked". */
export function yesNo(value: string): boolean | null {
  const text = value.trim().toLowerCase();
  if (/^(y|yes|true|ok)$/.test(text)) return true;
  if (/^(n|no|false)$/.test(text)) return false;
  return null;
}

export function parsePaysLocators(value: string): BulkRow["paysLocators"] {
  const text = value.trim().toLowerCase();
  if (/^(y|yes|pays|true)$/.test(text)) return "yes";
  if (/^(n|no|none|does not pay|doesn't pay|false)$/.test(text)) return "no";
  if (/call ?back|pending|follow ?up|maybe/.test(text)) return "call_back";
  return null;
}

export function marketForCity(city: string | null | undefined): ApartmentMarket | null {
  const key = (city ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return CITY_MARKETS[key] ?? null;
}

export function isMarket(value: unknown): value is ApartmentMarket {
  return typeof value === "string" && (APARTMENT_MARKETS as readonly string[]).includes(value);
}

/** "The Standard at Stone Oak, San Antonio" and "standard at stone oak | san antonio" are the same community. */
export function matchKey(name: string, city: string): string {
  const clean = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
  const words = clean(name).split(" ").filter((word) => word && !["the", "apartments", "apartment", "homes", "apts"].includes(word));
  return `${words.join(" ")}|${clean(city)}`;
}

export type BulkRow = {
  line: number;
  name: string;
  address: string | null;
  city: string | null;
  zip: string | null;
  market: ApartmentMarket | null;
  percent: number | null;
  /** Percent when the locator escorts; null = not given (same as sending). */
  escortPercent: number | null;
  flat: number | null;
  bonus: number | null;
  notes: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  websiteUrl: string | null;
  /** The community's own office line, not the leasing contact's. */
  phone: string | null;
  managementCompany: string | null;
  lat: string | null;
  lng: string | null;
  /** The pay cell had something in it that could not be read: never treated as "pays nothing". */
  payUnreadable: boolean;
  /** The sheet's "Pays locators?" answer. */
  paysLocators: "yes" | "no" | "call_back" | null;
  /** YYYY-MM-DD from the sheet's "Date confirmed". */
  confirmedOn: string | null;
  confirmedBy: string | null;
  /** The sheet's Complex ID. */
  sourceKey: string | null;
  /** The sheet's four second-chance columns: true = Yes, false = No, null = not asked. */
  acceptsBrokenLease: boolean | null;
  acceptsEviction: boolean | null;
  acceptsLowCredit: boolean | null;
  incomeRestricted: boolean | null;
  acceptsFelony: boolean | null;
  acceptsMisdemeanor: boolean | null;
  acceptsForeclosure: boolean | null;
  acceptsBankruptcy: boolean | null;
  /** Things the person loading the list should look at; the row is still usable. */
  warnings: string[];
};

export type BulkParse = { rows: BulkRow[]; errors: { line: number; message: string }[]; columns: string[] };

const HEADER_ALIASES: Record<string, keyof Omit<BulkRow, "line" | "warnings" | "market" | "payUnreadable"> | "market" | "contactMixed"> = {
  community: "name", "community name": "name", name: "name", complex: "name", property: "name", "property name": "name", apartment: "name", apartments: "name",
  address: "address", "street address": "address", street: "address",
  city: "city", zip: "zip", "zip code": "zip", zipcode: "zip",
  market: "market", area: "market", metro: "market",
  "pays locators": "paysLocators", "pays": "paysLocators", "pays locator": "paysLocators",
  "date confirmed": "confirmedOn", "confirmed": "confirmedOn", "confirmed on": "confirmedOn", "last confirmed": "confirmedOn",
  "confirmed by": "confirmedBy",
  "complex id": "sourceKey", id: "sourceKey", "community id": "sourceKey",
  "contact phone / email": "contactMixed", "contact phone or email": "contactMixed", "contact info": "contactMixed",
  "bonus / special": "bonus",
  "broken lease ok": "acceptsBrokenLease", "broken lease": "acceptsBrokenLease", "broken leases": "acceptsBrokenLease",
  "past eviction ok": "acceptsEviction", "eviction ok": "acceptsEviction", eviction: "acceptsEviction", evictions: "acceptsEviction",
  "low credit ok": "acceptsLowCredit", "low credit": "acceptsLowCredit", "bad credit": "acceptsLowCredit",
  "income restricted": "incomeRestricted", "low income": "incomeRestricted", "tax credit": "incomeRestricted",
  "escort %": "escortPercent", escort: "escortPercent", "escort commission": "escortPercent", "escort percent": "escortPercent",
  "send %": "percent", send: "percent", "send commission": "percent",
  "felony ok": "acceptsFelony", felony: "acceptsFelony", felonies: "acceptsFelony",
  "misdemeanor ok": "acceptsMisdemeanor", misdemeanor: "acceptsMisdemeanor", misdemeanors: "acceptsMisdemeanor",
  "foreclosure ok": "acceptsForeclosure", foreclosure: "acceptsForeclosure",
  "bankruptcy ok": "acceptsBankruptcy", bankruptcy: "acceptsBankruptcy",
  percent: "percent", "%": "percent", commission: "percent", "commission %": "percent", "commission percent": "percent", "locator fee": "percent", fee: "percent",
  flat: "flat", "flat fee": "flat", "flat commission": "flat",
  bonus: "bonus", "agent bonus": "bonus", "locator bonus": "bonus",
  notes: "notes", note: "notes", comments: "notes", "how to get paid": "notes",
  contact: "contactName", "contact name": "contactName", "leasing contact": "contactName", "leasing contact name": "contactName", manager: "contactName",
  email: "contactEmail", "contact email": "contactEmail", "leasing email": "contactEmail", "leasing contact email": "contactEmail",
  "contact phone": "contactPhone", "leasing phone": "contactPhone", "leasing contact phone": "contactPhone",
  phone: "phone", "office phone": "phone", "community phone": "phone",
  management: "managementCompany", "management company": "managementCompany", "managed by": "managementCompany",
  lat: "lat", latitude: "lat", lng: "lng", lon: "lng", long: "lng", longitude: "lng",
  website: "websiteUrl", url: "websiteUrl", site: "websiteUrl", link: "websiteUrl",
};

/** One line of a pasted sheet (tabs) or a CSV file (commas, quotes). */
export function splitLine(line: string, delimiter: "\t" | ","): string[] {
  if (delimiter === "\t") return line.split("\t").map((cell) => cell.trim());
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { cells.push(cell.trim()); cell = ""; }
    else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

/** A quoted cell longer than this is not one cell: the quote is treated as plain text. */
const MAX_QUOTED_CELL = 6000;

/** Index of the quote that closes the quoted cell opened at `open`, or -1. A closing quote is followed by the delimiter, a line end or the end. */
function closingQuote(src: string, open: number, delimiter: "\t" | ","): number {
  for (let i = open + 1; i < src.length && i - open <= MAX_QUOTED_CELL; i += 1) {
    if (src[i] !== '"') continue;
    if (src[i + 1] === '"') { i += 1; continue; }
    let next = i + 1;
    while (src[next] === " ") next += 1;
    if (next >= src.length || src[next] === delimiter || src[next] === "\n") return i;
  }
  return -1;
}

/**
 * Splits pasted or exported sheet text into rows. A sheet cell can hold line breaks (a note written on
 * three lines); the export wraps that cell in quotes, and splitting on every line break would cut the row
 * in pieces. Line breaks inside a quoted cell become " | " so the row stays whole. `line` is the line the
 * row starts on, for messages. A quote that never closes is left as plain text.
 */
export function splitRecords(text: string, delimiter: "\t" | ","): Array<{ line: number; text: string }> {
  const src = text.replace(/\r\n?/g, "\n");
  const records: Array<{ line: number; text: string }> = [];
  let record = "";
  let line = 1;
  let startLine = 1;
  let cellStart = true;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '"' && cellStart) {
      const close = closingQuote(src, i, delimiter);
      if (close > i) {
        const inner = src.slice(i + 1, close);
        if (inner.includes("\n")) {
          const flat = inner.split("\n").map((part) => part.trim()).filter(Boolean).join(" | ");
          record += delimiter === "\t" ? flat.replace(/""/g, '"') : `"${flat}"`;
          line += inner.split("\n").length - 1;
        } else {
          record += src.slice(i, close + 1);
        }
        i = close;
        cellStart = false;
        continue;
      }
    }
    if (ch === "\n") {
      records.push({ line: startLine, text: record });
      record = "";
      line += 1;
      startLine = line;
      cellStart = true;
      continue;
    }
    record += ch;
    cellStart = ch === delimiter;
  }
  records.push({ line: startLine, text: record });
  return records;
}

/**
 * The locator's bonus from a "Bonus / special" cell. Money there is the locator's only when the cell is
 * nothing but an amount ("$200", "200") or the amount is tied to the word bonus ("$250 bonus on 12+ month
 * leases", "bonus: $300"). "$500 off first month" and "$99 deposit" are specials for the renter, not pay.
 */
export function bonusFromCell(cell: string): number | null {
  const text = cell.trim();
  if (!text) return null;
  if (/^\$?\s*[\d,]+(\.\d+)?$/.test(text)) return dollars(text);
  const before = text.match(/\$\s?([\d,]+(?:\.\d+)?)\s*(?:locator|agent|realtor|broker)?\s*bonus\b/i);
  if (before) return dollars(before[1]);
  const after = text.match(/\bbonus\b[^$\d|]{0,20}\$\s?([\d,]+(?:\.\d+)?)/i);
  if (after) return dollars(after[1]);
  return null;
}

function dollars(value: string): number | null {
  const match = value.replace(/,/g, "").match(/\$?\s*(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const n = Math.round(Number(match[1]));
  return Number.isFinite(n) && n > 0 && n <= 50_000 ? n : null;
}

/**
 * How locators write pay: "100%", "100", "125 %", "1.25" (a multiple of a
 * month), "$500", "$500 flat", "100% + $200", "75% and 200 bonus".
 */
export function parsePay(value: string): { percent: number | null; flat: number | null; bonus: number | null; warning: string | null } {
  const text = value.trim();
  const empty = { percent: null, flat: null, bonus: null, warning: null };
  if (!text || /^(n\/?a|none|no|tbd|\?|-|unknown|call)$/i.test(text)) return empty;
  const [mainPart, ...rest] = text.split(/\s*(?:\+|\band\b|\bplus\b)\s*/i);
  const bonus = rest.length ? dollars(rest.join(" ")) : null;
  const main = mainPart.trim();
  if (/\$/.test(main) || /\bflat\b/i.test(main)) {
    const flat = dollars(main);
    return flat === null ? { ...empty, warning: `Could not read "${text}" as pay` } : { percent: null, flat, bonus, warning: null };
  }
  const number = main.replace(/,/g, "").match(/(\d+(?:\.\d+)?)/);
  if (!number) return { ...empty, warning: `Could not read "${text}" as pay` };
  const raw = Number(number[1]);
  if (/%/.test(main)) return raw > 0 && raw <= 300 ? { percent: Math.round(raw), flat: null, bonus, warning: null } : { ...empty, warning: `"${text}" is not a percent between 1 and 300` };
  // A bare number: up to 3 is a multiple of one month (1 = 100%, 1.25 = 125%); 10 to 300 is a percent.
  if (raw > 0 && raw <= 3) return { percent: Math.round(raw * 100), flat: null, bonus, warning: `Read "${text}" as ${Math.round(raw * 100)}%` };
  if (raw >= 10 && raw <= 300) return { percent: Math.round(raw), flat: null, bonus, warning: null };
  if (raw > 300 && raw <= 50_000) return { percent: null, flat: Math.round(raw), bonus, warning: `Read "${text}" as a $${Math.round(raw)} flat fee` };
  return { ...empty, warning: `Could not read "${text}" as pay` };
}

function coordinate(value: string, limit: number): string | null {
  if (!value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= limit && n !== 0 ? String(n) : null;
}

/** A whole market's complexes fit in one load (the team's sheet lists every complex, paying or not). */
export const BULK_MAX_ROWS = 10_000;

export type PayOnFile = { percent: number | null; flat: number | null; bonus: number | null; escortPercent?: number | null };
export type PayChange = { kind: "none" } | { kind: "set"; pay: PayOnFile } | { kind: "clear" };

/**
 * What a row does to the pay already on file. A row with pay sets it when it differs. A row with no pay changes
 * nothing, unless the load is the sheet (clearBlank) and the cell is truly empty: then the community no longer
 * pays. A cell that could not be read never clears anything.
 */
export function payChange(onFile: PayOnFile | null, row: Pick<BulkRow, "percent" | "flat" | "bonus" | "payUnreadable"> & { paysLocators?: BulkRow["paysLocators"]; escortPercent?: number | null }, options: { clearBlank?: boolean } = {}): PayChange {
  const rowEscort = row.escortPercent ?? null;
  // "Pays locators? No" is the community's own answer: whatever was on file is gone, whatever else the row says.
  if (row.paysLocators === "no") {
    const had = onFile !== null && (onFile.percent !== null || onFile.flat !== null || onFile.bonus !== null || (onFile.escortPercent ?? null) !== null);
    return had ? { kind: "clear" } : { kind: "none" };
  }
  const hasPay = row.percent !== null || row.flat !== null || rowEscort !== null;
  if (hasPay) {
    const same = onFile !== null && onFile.percent === row.percent && onFile.flat === row.flat && (onFile.bonus ?? null) === (row.bonus ?? null) && (onFile.escortPercent ?? null) === rowEscort;
    return same ? { kind: "none" } : { kind: "set", pay: { percent: row.percent, flat: row.flat, bonus: row.bonus, escortPercent: rowEscort } };
  }
  const hadPay = onFile !== null && (onFile.percent !== null || onFile.flat !== null || onFile.bonus !== null || (onFile.escortPercent ?? null) !== null);
  if (options.clearBlank && hadPay && !row.payUnreadable && row.bonus === null) return { kind: "clear" };
  return { kind: "none" };
}

/** The paste box and the sheet upload both end up here: a header row, then one community per line. */
export function parseBulkCommissions(text: string, options: { defaultMarket?: ApartmentMarket | null } = {}): BulkParse {
  const firstLine = text.replace(/\r\n?/g, "\n").split("\n").find((line) => line.trim().length > 0);
  if (firstLine === undefined) return { rows: [], errors: [{ line: 1, message: "Nothing to load. Paste the rows with their header row." }], columns: [] };
  const delimiter: "\t" | "," = firstLine.includes("\t") ? "\t" : ",";
  const records = splitRecords(text, delimiter);
  const lines = records.map((record) => record.text);
  const lineOf = (index: number) => records[index]?.line ?? index + 1;
  const firstIndex = lines.findIndex((line) => line.trim().length > 0);
  // "Pays locators? (Yes/No/Call back)" and "Flat fee $" read as "pays locators" and "flat fee".
  const header = splitLine(lines[firstIndex], delimiter).map((cell) => cell.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[?$]/g, " ").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim());
  const fields = header.map((cell) => HEADER_ALIASES[cell] ?? null);
  const columns = fields.filter((field): field is NonNullable<typeof field> => field !== null);
  const errors: BulkParse["errors"] = [];
  if (!columns.includes("name")) {
    return { rows: [], errors: [{ line: lineOf(firstIndex), message: 'The first row needs a "Community" column (also read: Name, Complex, Property).' }], columns };
  }
  const rows: BulkRow[] = [];
  for (let i = firstIndex + 1; i < lines.length; i += 1) {
    if (!lines[i].trim()) continue;
    if (rows.length >= BULK_MAX_ROWS) { errors.push({ line: lineOf(i), message: `Only the first ${BULK_MAX_ROWS} rows are loaded at a time.` }); break; }
    const cells = splitLine(lines[i], delimiter);
    const get = (field: string) => { const at = fields.indexOf(field as never); return at >= 0 ? (cells[at] ?? "").trim() : ""; };
    const name = get("name");
    if (!name) { errors.push({ line: lineOf(i), message: "No community name on this row." }); continue; }
    const warnings: string[] = [];
    const pay = parsePay(get("percent"));
    if (pay.warning) warnings.push(pay.warning);
    const escort = parsePay(get("escortPercent"));
    if (get("escortPercent") && escort.percent === null) warnings.push(`Could not read "${get("escortPercent")}" as an escort percent`);
    const flatCell = get("flat") ? dollars(get("flat")) : null;
    // "$200" or "200" is money; "1 month free look and lease" is a special in words, not a $1 bonus.
    const bonusPlain = /^\s*\$?\s*[\d,]+(\.\d+)?\s*$/.test(get("bonus"));
    const bonusCell = bonusFromCell(get("bonus"));
    if (get("flat") && flatCell === null) warnings.push(`Could not read "${get("flat")}" as a flat fee`);
    const city = get("city") || null;
    const marketCell = get("market").toLowerCase().replace(/\s+/g, "-");
    const sourceKey = get("sourceKey").slice(0, 64) || null;
    // The city's own market wins (a New Braunfels complex on the "San Antonio / New Braunfels" metro), then the metro.
    const market = isMarket(marketCell) ? marketCell : marketForCity(city) ?? marketForCity(marketCell.replace(/-/g, " ")) ?? marketForMetro(get("market")) ?? options.defaultMarket ?? null;
    if (!city && !sourceKey) warnings.push("No city: it can only be matched to a community by name");
    const paysLocators = parsePaysLocators(get("paysLocators"));
    if (get("paysLocators") && paysLocators === null) warnings.push(`Could not read "${get("paysLocators")}" as Yes, No or Call back`);
    const confirmedOn = get("confirmedOn") ? parseSheetDate(get("confirmedOn")) : null;
    if (get("confirmedOn") && confirmedOn === null) warnings.push(`Could not read "${get("confirmedOn")}" as a date`);
    const mixed = get("contactMixed");
    const mixedEmail = mixed.match(/[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+/)?.[0] ?? "";
    const mixedPhone = mixed.replace(mixedEmail, "").replace(/[,;/|]+/g, " ").trim();
    if (!market) warnings.push("Market not recognised: pick one before loading");
    const percent = pay.percent;
    const flat = flatCell ?? pay.flat;
    const bonus = bonusCell ?? pay.bonus;
    // A bonus cell with no dollar amount is a special in words ("1 month free look and lease"): kept in the notes.
    // "$250 bonus on 12+ month leases" keeps its $250 and its condition: the whole cell goes in the notes too.
    const bonusWords = get("bonus") && !bonusPlain ? get("bonus") : "";
    const email = get("contactEmail") || mixedEmail;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) warnings.push(`"${email}" does not look like an email`);
    const website = get("websiteUrl");
    rows.push({
      line: lineOf(i),
      name: name.slice(0, 190),
      address: get("address").slice(0, 255) || null,
      city: city ? city.slice(0, 120) : null,
      zip: (get("zip").match(/\d{5}(?:-\d{4})?/)?.[0]) ?? null,
      market,
      percent,
      escortPercent: escort.percent,
      flat,
      bonus,
      notes: [get("notes"), bonusWords ? `Bonus / special: ${bonusWords}` : ""].filter(Boolean).join("\n").slice(0, 2000) || null,
      contactName: get("contactName").slice(0, 190) || null,
      contactEmail: email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email.slice(0, 320) : null,
      contactPhone: (get("contactPhone") || mixedPhone).slice(0, 40) || null,
      websiteUrl: website ? (/^https?:\/\//i.test(website) ? website : `https://${website}`).slice(0, 500) : null,
      phone: get("phone").slice(0, 40) || null,
      managementCompany: get("managementCompany").slice(0, 190) || null,
      lat: coordinate(get("lat"), 90),
      lng: coordinate(get("lng"), 180),
      payUnreadable: Boolean(pay.warning && pay.percent === null && pay.flat === null) || Boolean(get("flat") && flatCell === null),
      acceptsBrokenLease: yesNo(get("acceptsBrokenLease")),
      acceptsEviction: yesNo(get("acceptsEviction")),
      acceptsLowCredit: yesNo(get("acceptsLowCredit")),
      incomeRestricted: yesNo(get("incomeRestricted")),
      acceptsFelony: yesNo(get("acceptsFelony")),
      acceptsMisdemeanor: yesNo(get("acceptsMisdemeanor")),
      acceptsForeclosure: yesNo(get("acceptsForeclosure")),
      acceptsBankruptcy: yesNo(get("acceptsBankruptcy")),
      paysLocators,
      confirmedOn,
      confirmedBy: get("confirmedBy").slice(0, 190) || null,
      sourceKey,
      warnings,
    });
  }
  // The same community twice in one paste: the later row wins, and says so.
  const seen = new Map<string, BulkRow>();
  for (const row of rows) {
    const key = row.sourceKey ? `id:${row.sourceKey}` : matchKey(row.name, row.city ?? "");
    const earlier = seen.get(key);
    if (earlier) row.warnings.push(`Same community as line ${earlier.line}: this row replaces it`);
    seen.set(key, row);
  }
  return { rows: Array.from(seen.values()).sort((a, b) => a.line - b.line), errors, columns };
}

export type InquiryForNote = {
  communityName: string | null;
  moveInDate: string | null;
  budget: number | null;
  beds: string | null;
  areas: string | null;
  message: string | null;
  secondChance: string[];
  locatorName: string | null;
  via: "page" | "locator-link" | "lead-form" | "client-list" | "agent-page";
  /** A locator's lead form: its title and the renter's answers in the form's order. */
  formTitle?: string | null;
  formAnswers?: Array<{ label: string; answer: string }>;
};

/** The note on the Follow Up Boss contact: what the renter asked for, in the order a locator reads it. */
export function buildInquiryNote(input: InquiryForNote): string {
  const via = { page: "Apartments page", "locator-link": "Locator's apartment link", "lead-form": "Locator's lead form", "client-list": "List sent by locator", "agent-page": "My apartment search link" }[input.via];
  const lines = [
    `Apartment inquiry (${via}${input.locatorName ? `: ${input.locatorName}` : ""})`,
    input.communityName ? `Asked about: ${input.communityName}` : null,
    input.moveInDate ? `Move-in: ${input.moveInDate}` : null,
    input.budget ? `Budget: $${input.budget.toLocaleString("en-US")}/mo` : null,
    input.beds ? `Bedrooms: ${input.beds}` : null,
    input.areas ? `Areas: ${input.areas}` : null,
    input.secondChance.length ? `Needs: ${input.secondChance.join(", ")}` : null,
    input.message ? `Message: ${input.message}` : null,
    input.formTitle ? `Form: ${input.formTitle}` : null,
    ...(input.formAnswers ?? []).map(answerLine),
  ];
  return lines.filter(Boolean).join("\n");
}

/** A stored JSON array of community handles (a list's picks, or the ones a client loved), cleaned. */
export function parseHandles(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.filter((item): item is string => typeof item === "string" && /^[a-f0-9]{16}$/.test(item))));
  } catch {
    return [];
  }
}

/** Adds or removes one handle; only a handle that is on the list can be loved. */
export function toggleLoved(lovedJson: string | null | undefined, picksJson: string | null | undefined, handle: string, loved: boolean): { loved: string[]; changed: boolean } {
  const current = parseHandles(lovedJson);
  const picks = parseHandles(picksJson);
  if (!picks.includes(handle)) return { loved: current, changed: false };
  const has = current.includes(handle);
  if (loved === has) return { loved: current, changed: false };
  return { loved: loved ? [...current, handle] : current.filter((item) => item !== handle), changed: true };
}

export function listPath(token: string): string {
  return `/apartments?list=${token}`;
}

/** The text a locator sends with a list. Says how many places and who it is from; never what anything pays. */
export function listTextMessage(input: { clientName: string; locatorFirstName: string; url: string; count: number }): string {
  const first = input.clientName.trim().split(/\s+/)[0] || "there";
  const places = input.count === 1 ? "an apartment" : `${input.count} apartments`;
  return `Hi ${first}, it's ${input.locatorFirstName} with Lifestyle Design Realty. I picked ${places} for you. Tap the heart on the ones you like and I'll set up tours: ${input.url}`;
}
