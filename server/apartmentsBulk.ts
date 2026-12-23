import { eq } from "drizzle-orm";
import { apartmentCommissionHistory, apartmentCommunities, type ApartmentCommunity } from "../drizzle/schema";
import { APARTMENT_MARKET_LABELS, type ApartmentMarket } from "../shared/apartments";
import { BULK_MAX_ROWS, matchKey, newHandle, parseBulkCommissions, payChange, type BulkRow } from "./apartmentsService";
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
};

export type BulkCommitResult = {
  updated: number;
  created: number;
  payChanged: number;
  payCleared: number;
  unchanged: number;
  skipped: { line: number; name: string; reason: string | null }[];
  errors: { line: number; message: string }[];
};

const CHUNK = 200;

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
  const plan = planBulk(parsed.rows, existing);
  const byHandle = new Map(existing.map((row) => [row.handle, row]));
  const now = new Date();
  const result: BulkCommitResult = { updated: 0, created: 0, payChanged: 0, payCleared: 0, unchanged: 0, skipped: plan.filter((row) => row.action === "skip").map((row) => ({ line: row.line, name: row.name, reason: row.reason })), errors: parsed.errors };
  const basisFor = (row: Pick<BulkRow, "percent" | "flat">): ApartmentCommunity["commissionBasis"] => (row.flat !== null && row.percent === null ? "flat" : "unknown");
  const details = (row: BulkRow) => ({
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
    ...(input.via === "sheet" ? { paysLocators: row.paysLocators, commissionConfirmedOn: row.confirmedOn } : {}),
  });
  // On the sheet, pay is confirmed when Trey dated it; "Confirmed by" names who.
  const confirmedFor = (row: BulkRow) => (input.via === "sheet" ? Boolean(row.confirmedOn) : input.confirmed);
  const setByFor = (row: BulkRow) => row.confirmedBy ?? input.setBy.name;
  const stamp = { commissionSetByTeamId: input.setBy.teamId, commissionSetByName: input.setBy.name, commissionSetAt: now };
  const history: (typeof apartmentCommissionHistory.$inferInsert)[] = [];

  await db.transaction(async (tx) => {
    for (const row of plan) {
      if (row.action !== "update") continue;
      const match = byHandle.get(row.matchedHandle!)!;
      const change = payChange({ percent: match.commissionPercent, flat: match.commissionFlat, bonus: match.commissionBonus, escortPercent: match.commissionEscortPercent }, row, { clearBlank: input.via === "sheet" });
      const fill = details(row);
      const set: Partial<typeof apartmentCommunities.$inferInsert> = {
        ...Object.fromEntries(Object.entries(fill).filter(([key, value]) => (match as Record<string, unknown>)[key] !== value)),
        ...(row.address && !match.address ? { address: row.address } : {}),
        ...(row.zip && !match.zip ? { zip: row.zip } : {}),
      };
      if (change.kind === "set") {
        Object.assign(set, { commissionPercent: change.pay.percent, commissionEscortPercent: change.pay.escortPercent ?? null, commissionFlat: change.pay.flat, commissionBonus: change.pay.bonus, commissionBasis: basisFor(row), commissionConfirmed: confirmedFor(row), ...stamp, commissionSetByName: setByFor(row) });
        history.push({ communityId: match.id, commissionPercent: change.pay.percent, commissionEscortPercent: change.pay.escortPercent ?? null, commissionFlat: change.pay.flat, commissionBonus: change.pay.bonus, commissionBasis: basisFor(row), commissionNotes: row.notes, confirmed: confirmedFor(row), setByTeamId: input.setBy.teamId, setByName: setByFor(row), via: input.via });
        result.payChanged += 1;
      } else if (change.kind === "clear") {
        Object.assign(set, { commissionPercent: null, commissionEscortPercent: null, commissionFlat: null, commissionBonus: null, commissionBasis: "unknown" as const, commissionConfirmed: false, ...stamp, commissionSetByName: setByFor(row) });
        history.push({ communityId: match.id, commissionPercent: null, commissionFlat: null, commissionBonus: null, commissionBasis: "unknown", commissionNotes: row.notes, confirmed: false, setByTeamId: input.setBy.teamId, setByName: setByFor(row), via: input.via });
        result.payCleared += 1;
      }
      if (Object.keys(set).length === 0) { result.unchanged += 1; continue; }
      await tx.update(apartmentCommunities).set(set).where(eq(apartmentCommunities.id, match.id));
      result.updated += 1;
    }

    const creates = plan.filter((row) => row.action === "create");
    for (let at = 0; at < creates.length; at += CHUNK) {
      const chunk = creates.slice(at, at + CHUNK);
      const values = chunk.map((row) => {
        const hasPay = (row.percent !== null || row.flat !== null || row.escortPercent !== null) && row.paysLocators !== "no";
        return {
          // No city on the list yet: the market's name stands in ("San Antonio area") until the address is filled.
          handle: newHandle(), name: row.name, address: row.address ?? "", city: row.city ?? `${APARTMENT_MARKET_LABELS[row.market!]} area`, zip: row.zip, market: row.market!,
          source: "bulk" as const, status: input.makeLive && Boolean(row.address) ? "live" as const : "draft" as const,
          ...(hasPay ? { commissionPercent: row.percent, commissionEscortPercent: row.escortPercent, commissionFlat: row.flat, commissionBonus: row.bonus, commissionBasis: basisFor(row), commissionConfirmed: confirmedFor(row), ...stamp, commissionSetByName: setByFor(row) } : {}),
          ...details(row),
        };
      });
      const inserted = await tx.insert(apartmentCommunities).values(values).$returningId();
      chunk.forEach((row, index) => {
        if ((row.percent === null && row.flat === null && row.escortPercent === null) || row.paysLocators === "no") return;
        history.push({ communityId: inserted[index].id, commissionPercent: row.percent, commissionEscortPercent: row.escortPercent, commissionFlat: row.flat, commissionBonus: row.bonus, commissionBasis: basisFor(row), commissionNotes: row.notes, confirmed: confirmedFor(row), setByTeamId: input.setBy.teamId, setByName: setByFor(row), via: input.via });
        result.payChanged += 1;
      });
      result.created += chunk.length;
    }

    for (let at = 0; at < history.length; at += CHUNK) await tx.insert(apartmentCommissionHistory).values(history.slice(at, at + CHUNK));
  });
  return result;
}
