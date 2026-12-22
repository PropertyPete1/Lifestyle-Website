import { eq } from "drizzle-orm";
import { apartmentCommissionHistory, apartmentCommunities, type ApartmentCommunity } from "../drizzle/schema";
import type { ApartmentMarket } from "../shared/apartments";
import { BULK_MAX_ROWS, matchKey, newHandle, parseBulkCommissions, payChange, type BulkRow } from "./apartmentsService";
import type { getDb } from "./db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type BulkPreviewRow = BulkRow & { action: "update" | "create" | "skip"; matchedHandle: string | null; matchedName: string | null; reason: string | null };

/** Lines up loaded rows with the communities already on file: same name and city (or same name when it is the only one). */
export function planBulk(rows: readonly BulkRow[], existing: readonly Pick<ApartmentCommunity, "handle" | "name" | "city">[]): BulkPreviewRow[] {
  const byKey = new Map(existing.map((row) => [matchKey(row.name, row.city), row]));
  const byName = new Map<string, typeof existing[number][]>();
  for (const row of existing) {
    const key = matchKey(row.name, "");
    byName.set(key, [...(byName.get(key) ?? []), row]);
  }
  return rows.map((row) => {
    const sameName = byName.get(matchKey(row.name, "")) ?? [];
    const match = (row.city ? byKey.get(matchKey(row.name, row.city)) : undefined) ?? (!row.city && sameName.length === 1 ? sameName[0] : undefined);
    if (match) return { ...row, action: "update" as const, matchedHandle: match.handle, matchedName: match.name, reason: null };
    if (!row.city && sameName.length > 1) return { ...row, action: "skip" as const, matchedHandle: null, matchedName: null, reason: `${sameName.length} communities share this name: add the city` };
    if (!row.city || !row.market) return { ...row, action: "skip" as const, matchedHandle: null, matchedName: null, reason: "New community: needs a city and a market" };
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
  });
  const stamp = { commissionSetByTeamId: input.setBy.teamId, commissionSetByName: input.setBy.name, commissionSetAt: now };
  const history: (typeof apartmentCommissionHistory.$inferInsert)[] = [];

  await db.transaction(async (tx) => {
    for (const row of plan) {
      if (row.action !== "update") continue;
      const match = byHandle.get(row.matchedHandle!)!;
      const change = payChange({ percent: match.commissionPercent, flat: match.commissionFlat, bonus: match.commissionBonus }, row, { clearBlank: input.via === "sheet" });
      const fill = details(row);
      const set: Partial<typeof apartmentCommunities.$inferInsert> = {
        ...Object.fromEntries(Object.entries(fill).filter(([key, value]) => (match as Record<string, unknown>)[key] !== value)),
        ...(row.address && !match.address ? { address: row.address } : {}),
        ...(row.zip && !match.zip ? { zip: row.zip } : {}),
      };
      if (change.kind === "set") {
        Object.assign(set, { commissionPercent: change.pay.percent, commissionFlat: change.pay.flat, commissionBonus: change.pay.bonus, commissionBasis: basisFor(row), commissionConfirmed: input.confirmed, ...stamp });
        history.push({ communityId: match.id, commissionPercent: change.pay.percent, commissionFlat: change.pay.flat, commissionBonus: change.pay.bonus, commissionBasis: basisFor(row), commissionNotes: row.notes, confirmed: input.confirmed, setByTeamId: input.setBy.teamId, setByName: input.setBy.name, via: input.via });
        result.payChanged += 1;
      } else if (change.kind === "clear") {
        Object.assign(set, { commissionPercent: null, commissionFlat: null, commissionBonus: null, commissionBasis: "unknown" as const, commissionConfirmed: false, ...stamp });
        history.push({ communityId: match.id, commissionPercent: null, commissionFlat: null, commissionBonus: null, commissionBasis: "unknown", commissionNotes: row.notes, confirmed: false, setByTeamId: input.setBy.teamId, setByName: input.setBy.name, via: input.via });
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
        const hasPay = row.percent !== null || row.flat !== null;
        return {
          handle: newHandle(), name: row.name, address: row.address ?? "", city: row.city!, zip: row.zip, market: row.market!,
          source: "bulk" as const, status: input.makeLive && Boolean(row.address) ? "live" as const : "draft" as const,
          ...(hasPay ? { commissionPercent: row.percent, commissionFlat: row.flat, commissionBonus: row.bonus, commissionBasis: basisFor(row), commissionConfirmed: input.confirmed, ...stamp } : {}),
          ...details(row),
        };
      });
      const inserted = await tx.insert(apartmentCommunities).values(values).$returningId();
      chunk.forEach((row, index) => {
        if (row.percent === null && row.flat === null) return;
        history.push({ communityId: inserted[index].id, commissionPercent: row.percent, commissionFlat: row.flat, commissionBonus: row.bonus, commissionBasis: basisFor(row), commissionNotes: row.notes, confirmed: input.confirmed, setByTeamId: input.setBy.teamId, setByName: input.setBy.name, via: input.via });
        result.payChanged += 1;
      });
      result.created += chunk.length;
    }

    for (let at = 0; at < history.length; at += CHUNK) await tx.insert(apartmentCommissionHistory).values(history.slice(at, at + CHUNK));
  });
  return result;
}
