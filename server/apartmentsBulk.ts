import { asc, eq } from "drizzle-orm";
import { apartmentCommissionHistory, apartmentCommunities, type ApartmentCommunity } from "../drizzle/schema";
import { APARTMENT_MARKET_LABELS, type ApartmentMarket } from "../shared/apartments";
import { BULK_MAX_ROWS, matchKey, newHandle, parseBulkCommissions, payChange, type BulkRow } from "./apartmentsService";
import { sheetPayDecision, sheetPayMark, sheetSeenAfter } from "../shared/apartmentsSheetSync";
import type { getDb } from "./db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type BulkPreviewRow = BulkRow & { action: "update" | "create" | "skip"; matchedHandle: string | null; matchedName: string | null; reason: string | null };

/** Lines up loaded rows with the communities already on file: same name and city (or same name when it is the only one). */
export function planBulk(rows: readonly BulkRow[], existing: readonly (Pick<ApartmentCommunity, "handle" | "name" | "city"> & { sourceKey?: string | null })[]): BulkPreviewRow[] {
  const bySource = new Map(existing.filter((row) => row.sourceKey).map((row) => [row.sourceKey!, row]));
  const byKey = new Map(existing.map((row) => [matchKey(row.name, row.city), row]));
  const byName = new Map<string, typeof existing[number][]>();
  for (const row of existing) {
    const key = matchKey(row.name, "");
    byName.set(key, [...(byName.get(key) ?? []), row]);
  }
  return rows.map((row) => {
    const sameName = byName.get(matchKey(row.name, "")) ?? [];
    // The list's own id first (a renamed community still matches); then name and city; then a name only one community has.
    const match = (row.sourceKey ? bySource.get(row.sourceKey) : undefined) ?? (row.city ? byKey.get(matchKey(row.name, row.city)) : undefined) ?? (!row.city && !row.sourceKey && sameName.length === 1 ? sameName[0] : undefined);
    if (match) return { ...row, action: "update" as const, matchedHandle: match.handle, matchedName: match.name, reason: null };
    if (!row.city && !row.sourceKey && sameName.length > 1) return { ...row, action: "skip" as const, matchedHandle: null, matchedName: null, reason: `${sameName.length} communities share this name: add the city` };
    // A row with the list's id and a market comes in even with no city on file yet (it is a draft until it has an address).
    if (!row.market || (!row.city && !row.sourceKey)) return { ...row, action: "skip" as const, matchedHandle: null, matchedName: null, reason: "New community: needs a city and a market" };
    return { ...row, action: "create" as const, matchedHandle: null, matchedName: null, reason: null };
  });
}

export type BulkCommitInput = {
  text: string;
  defaultMarket?: ApartmentMarket | null;
  /** Whether the pay in this load was confirmed with the communities. */
  confirmed: boolean;
  /** New communities with an address go live at once instead of waiting as drafts. */
  makeLive: boolean;
  setBy: { teamId: number | null; name: string };
  /** bulk = the paste box; sheet = the team's commission sheet, which is the record: an emptied pay cell clears the pay. */
  via: "bulk" | "sheet";
  /**
   * The daily read of the sheet: pay an agent typed or reported in the app stays until the sheet's own row
   * changes (shared/apartmentsSheetSync.ts). What the sheet said is remembered per community.
   */
  keepAppPay?: boolean;
  /** Work everything out and write nothing. */
  dryRun?: boolean;
};

export type BulkCommitResult = {
  updated: number;
  created: number;
  payChanged: number;
  payCleared: number;
  unchanged: number;
  skipped: { line: number; name: string; reason: string | null }[];
  errors: { line: number; message: string }[];
  /** Rows read. */
  rows: number;
  /** Of payChanged: communities that already had pay and got different pay. */
  payReplaced: number;
  /** Pay that differs from the sheet and was left alone because an agent's entry is newer (keepAppPay only). */
  keptAppPay: number;
  /** Communities with pay on file before this load. */
  onFileWithPay: number;
};

type CommunityInsert = typeof apartmentCommunities.$inferInsert;
type HistoryInsert = typeof apartmentCommissionHistory.$inferInsert;
export type BulkWrites = {
  result: BulkCommitResult;
  updates: { id: number; set: Partial<CommunityInsert> }[];
  creates: { values: CommunityInsert; history: Omit<HistoryInsert, "communityId"> | null }[];
  history: HistoryInsert[];
};

const CHUNK = 200;
const hasPayOnFile = (row: Pick<ApartmentCommunity, "commissionPercent" | "commissionFlat" | "commissionBonus" | "commissionEscortPercent">) => row.commissionPercent !== null || row.commissionFlat !== null || row.commissionBonus !== null || (row.commissionEscortPercent ?? null) !== null;

/**
 * Everything a load would write, worked out from the rows read and the communities on file. No database.
 * appSetLast = ids of communities whose newest pay was typed or reported in the app (only read with keepAppPay).
 */
export function buildBulkWrites(parsed: { rows: readonly BulkRow[]; errors: { line: number; message: string }[] }, existing: readonly ApartmentCommunity[], input: Omit<BulkCommitInput, "text" | "dryRun">, now: Date, appSetLast: ReadonlySet<number> = new Set()): BulkWrites {
  const plan = planBulk(parsed.rows, existing);
  const byHandle = new Map(existing.map((row) => [row.handle, row]));
  const result: BulkCommitResult = {
    updated: 0, created: 0, payChanged: 0, payCleared: 0, unchanged: 0,
    skipped: plan.filter((row) => row.action === "skip").map((row) => ({ line: row.line, name: row.name, reason: row.reason })), errors: parsed.errors,
    rows: parsed.rows.length, payReplaced: 0, keptAppPay: 0, onFileWithPay: existing.filter(hasPayOnFile).length,
  };
  const basisFor = (row: Pick<BulkRow, "percent" | "flat">): ApartmentCommunity["commissionBasis"] => (row.flat !== null && row.percent === null ? "flat" : "unknown");
  const details = (row: BulkRow, withPayAnswer: boolean) => ({
    ...(row.notes ? { commissionNotes: row.notes } : {}),
    ...(row.contactName ? { leasingContactName: row.contactName } : {}),
    ...(row.contactEmail ? { leasingContactEmail: row.contactEmail } : {}),
    ...(row.contactPhone ? { leasingContactPhone: row.contactPhone } : {}),
    ...(row.websiteUrl ? { websiteUrl: row.websiteUrl } : {}),
    ...(row.phone ? { phone: row.phone } : {}),
    ...(row.managementCompany ? { managementCompany: row.managementCompany } : {}),
    ...(row.lat && row.lng ? { lat: row.lat, lng: row.lng } : {}),
    ...(row.sourceKey ? { sourceKey: row.sourceKey } : {}),
    ...(row.acceptsBrokenLease !== null ? { acceptsBrokenLease: row.acceptsBrokenLease } : {}),
    ...(row.acceptsEviction !== null ? { acceptsEviction: row.acceptsEviction } : {}),
    ...(row.acceptsLowCredit !== null ? { acceptsLowCredit: row.acceptsLowCredit } : {}),
    ...(row.incomeRestricted !== null ? { incomeRestricted: row.incomeRestricted } : {}),
    ...(row.acceptsFelony !== null ? { acceptsFelony: row.acceptsFelony } : {}),
    ...(row.acceptsMisdemeanor !== null ? { acceptsMisdemeanor: row.acceptsMisdemeanor } : {}),
    ...(row.acceptsForeclosure !== null ? { acceptsForeclosure: row.acceptsForeclosure } : {}),
    ...(row.acceptsBankruptcy !== null ? { acceptsBankruptcy: row.acceptsBankruptcy } : {}),
    ...(input.via === "sheet" && withPayAnswer ? { paysLocators: row.paysLocators, commissionConfirmedOn: row.confirmedOn } : {}),
  });
  // On the sheet, pay is confirmed when Trey dated it; "Confirmed by" names who.
  const confirmedFor = (row: BulkRow) => (input.via === "sheet" ? Boolean(row.confirmedOn) : input.confirmed);
  const setByFor = (row: BulkRow) => row.confirmedBy ?? input.setBy.name;
  const stamp = { commissionSetByTeamId: input.setBy.teamId, commissionSetByName: input.setBy.name, commissionSetAt: now };
  const history: HistoryInsert[] = [];
  const updates: BulkWrites["updates"] = [];
  const creates: BulkWrites["creates"] = [];

  for (const row of plan) {
    if (row.action !== "update") continue;
    const match = byHandle.get(row.matchedHandle!)!;
    const onFile = { percent: match.commissionPercent, flat: match.commissionFlat, bonus: match.commissionBonus, escortPercent: match.commissionEscortPercent };
    const wanted = payChange(onFile, row, { clearBlank: input.via === "sheet" });
    const mark = input.keepAppPay ? sheetPayMark(row) : "";
    // The daily read: a sheet row that has not changed since the last look never undoes what an agent entered since.
    const decision = input.keepAppPay ? sheetPayDecision({ seen: match.sheetPaySeen, mark, appSetLast: appSetLast.has(match.id) }) : "apply";
    const change = decision === "apply" ? wanted : ({ kind: "none" } as const);
    if (decision !== "apply" && wanted.kind !== "none") result.keptAppPay += 1;
    const fill = details(row, decision === "apply");
    const seen = input.keepAppPay ? sheetSeenAfter(match.sheetPaySeen, mark) : undefined;
    const set: Partial<CommunityInsert> = {
      ...Object.fromEntries(Object.entries(fill).filter(([key, value]) => (match as Record<string, unknown>)[key] !== value)),
      ...(row.address && !match.address ? { address: row.address } : {}),
      ...(row.zip && !match.zip ? { zip: row.zip } : {}),
      ...(seen !== undefined ? { sheetPaySeen: seen } : {}),
    };
    if (change.kind === "set") {
      Object.assign(set, { commissionPercent: change.pay.percent, commissionEscortPercent: change.pay.escortPercent ?? null, commissionFlat: change.pay.flat, commissionBonus: change.pay.bonus, commissionBasis: basisFor(row), commissionConfirmed: confirmedFor(row), ...stamp, commissionSetByName: setByFor(row) });
      history.push({ communityId: match.id, commissionPercent: change.pay.percent, commissionEscortPercent: change.pay.escortPercent ?? null, commissionFlat: change.pay.flat, commissionBonus: change.pay.bonus, commissionBasis: basisFor(row), commissionNotes: row.notes, confirmed: confirmedFor(row), setByTeamId: input.setBy.teamId, setByName: setByFor(row), via: input.via });
      result.payChanged += 1;
      if (hasPayOnFile(match)) result.payReplaced += 1;
    } else if (change.kind === "clear") {
      Object.assign(set, { commissionPercent: null, commissionEscortPercent: null, commissionFlat: null, commissionBonus: null, commissionBasis: "unknown" as const, commissionConfirmed: false, ...stamp, commissionSetByName: setByFor(row) });
      history.push({ communityId: match.id, commissionPercent: null, commissionFlat: null, commissionBonus: null, commissionBasis: "unknown", commissionNotes: row.notes, confirmed: false, setByTeamId: input.setBy.teamId, setByName: setByFor(row), via: input.via });
      result.payCleared += 1;
    }
    if (Object.keys(set).length === 0) { result.unchanged += 1; continue; }
    updates.push({ id: match.id, set });
    result.updated += 1;
  }

  for (const row of plan) {
    if (row.action !== "create") continue;
    const hasPay = (row.percent !== null || row.flat !== null || row.escortPercent !== null) && row.paysLocators !== "no";
    const mark = input.keepAppPay ? sheetPayMark(row) : "";
    creates.push({
      values: {
        // No city on the list yet: the market's name stands in ("San Antonio area") until the address is filled.
        handle: newHandle(), name: row.name, address: row.address ?? "", city: row.city ?? `${APARTMENT_MARKET_LABELS[row.market!]} area`, zip: row.zip, market: row.market!,
        source: "bulk" as const, status: input.makeLive && Boolean(row.address) ? "live" as const : "draft" as const,
        ...(hasPay ? { commissionPercent: row.percent, commissionEscortPercent: row.escortPercent, commissionFlat: row.flat, commissionBonus: row.bonus, commissionBasis: basisFor(row), commissionConfirmed: confirmedFor(row), ...stamp, commissionSetByName: setByFor(row) } : {}),
        ...details(row, true),
        ...(mark ? { sheetPaySeen: mark } : {}),
      },
      history: hasPay ? { commissionPercent: row.percent, commissionEscortPercent: row.escortPercent, commissionFlat: row.flat, commissionBonus: row.bonus, commissionBasis: basisFor(row), commissionNotes: row.notes, confirmed: confirmedFor(row), setByTeamId: input.setBy.teamId, setByName: setByFor(row), via: input.via } : null,
    });
    if (hasPay) result.payChanged += 1;
    result.created += 1;
  }
  return { result, updates, creates, history };
}

/** Ids of communities whose newest applied pay line was typed ("edit") or reported ("report") in the app. */
export function appSetLastIds(lines: readonly { communityId: number; via: string }[]): Set<number> {
  const newest = new Map<number, string>();
  for (const line of lines) newest.set(line.communityId, line.via);
  return new Set(Array.from(newest).filter(([, via]) => via === "edit" || via === "report").map(([id]) => id));
}

/**
 * Loads a pasted list or the commission sheet. Pay is written, with a history
 * row, only where it differs from what is on file, so reading the same sheet
 * every day adds nothing. Details a row carries (contact, site, phone,
 * position) fill blanks and replace what the same source set before; a
 * community's name, city and status are never changed by a load.
 */
export async function commitBulkCommissions(db: Db, input: BulkCommitInput): Promise<BulkCommitResult> {
  const parsed = parseBulkCommissions(input.text, { defaultMarket: input.defaultMarket ?? null });
  if (parsed.rows.length > BULK_MAX_ROWS) throw new Error("too_many_rows");
  const existing = await db.select().from(apartmentCommunities);
  let appSetLast = new Set<number>();
  // Only a community the daily read has never looked at needs to know who spoke last.
  if (input.keepAppPay && existing.some((row) => row.sheetPaySeen === null && hasPayOnFile(row))) {
    const lines = await db.select({ communityId: apartmentCommissionHistory.communityId, via: apartmentCommissionHistory.via }).from(apartmentCommissionHistory)
      .where(eq(apartmentCommissionHistory.applied, true)).orderBy(asc(apartmentCommissionHistory.id));
    appSetLast = appSetLastIds(lines);
  }
  const writes = buildBulkWrites(parsed, existing, input, new Date(), appSetLast);
  if (input.dryRun) return writes.result;

  await db.transaction(async (tx) => {
    for (const update of writes.updates) await tx.update(apartmentCommunities).set(update.set).where(eq(apartmentCommunities.id, update.id));
    const history = [...writes.history];
    for (let at = 0; at < writes.creates.length; at += CHUNK) {
      const chunk = writes.creates.slice(at, at + CHUNK);
      const inserted = await tx.insert(apartmentCommunities).values(chunk.map((item) => item.values)).$returningId();
      chunk.forEach((item, index) => { if (item.history) history.push({ ...item.history, communityId: inserted[index].id }); });
    }
    for (let at = 0; at < history.length; at += CHUNK) await tx.insert(apartmentCommissionHistory).values(history.slice(at, at + CHUNK));
  });
  return writes.result;
}
