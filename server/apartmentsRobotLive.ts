import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { apartmentCommunities, apartmentFloorplans, apartmentInquiries, apartmentPhotos, apartmentRobotMessages, apartmentRobotThreads, dealTeamAllowlist, type ApartmentRobotThread } from "../drizzle/schema";
import { conversationSoFar, escortOnly } from "../shared/apartmentsRobot";
import { ROBOT_SETTING, robotListFor, robotMode, robotTakesLead, type DeskCommunity, type RobotMode } from "../shared/apartmentsRobotDesk";
import { isRealRenter } from "../shared/apartmentsRobotSend";
import { ROBOT_OPEN_HOURS_SETTING, openTimesFrom, readOpenWeek } from "../shared/apartmentsRobotTimes";
import { marketForCity } from "./apartmentsService";
import { liveExtras } from "./apartmentsRobotSendLive";
import { openRobotThread, robotHeart, runRobotRound, type RobotStore } from "./apartmentsRobotDesk";
import { getDb, getSiteSettings } from "./db";
import { sendFubNote } from "./fub";

/**
 * The robot's desk on the site's own database (Dec 24, 2026). Like everything about the robot so far, this cannot
 * send: it reads leads and communities and writes the two robot tables. The robot is OFF until Peter picks
 * "Practice" on /apartments/admin; while it is off the robot's tables are neither read nor written.
 */

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export async function currentRobotMode(): Promise<RobotMode> {
  const [row] = await getSiteSettings([ROBOT_SETTING]);
  return robotMode(row?.value);
}

/** A renter's wish for an area, read for a market we cover ("near Stone Oak, San Antonio"). */
/** A city they named in a text ("Austin", "Round Rock") decides which market the list comes from. */
function marketFromWords(text: string): string | null {
  const words = text.toLowerCase().replace(/[^a-z ]+/g, " ").split(/\s+/).filter(Boolean);
  for (let size = 3; size >= 1; size -= 1) for (let index = 0; index + size <= words.length; index += 1) { const market = marketForCity(words.slice(index, index + size).join(" ")); if (market) return market; }
  return null;
}
function marketFromAreas(areas: string | null): string | null {
  for (const part of (areas ?? "").split(/[,;/]| and /i)) { const market = marketForCity(part); if (market) return market; }
  return null;
}

const NEED_WORDS: Record<string, string> = { brokenLease: "broken lease", eviction: "past eviction", felony: "felony", misdemeanor: "misdemeanor", foreclosure: "foreclosure", bankruptcy: "bankruptcy", lowCredit: "low credit", incomeRestricted: "income-restricted housing" };
/** The second-chance boxes a renter ticked, as plain words, from the form's saved answers. Anything unreadable gives none. */
export function needsFromAnswers(answers: string | null | undefined): string[] {
  try {
    const needs: unknown = (JSON.parse(answers ?? "{}") as { needs?: unknown }).needs;
    return Array.isArray(needs) ? needs.filter((need): need is string => typeof need === "string" && need in NEED_WORDS).map((need) => NEED_WORDS[need]) : [];
  } catch { return []; }
}

export function robotDbStore(db: Db): RobotStore {
  const thread = async (id: number) => (await db.select().from(apartmentRobotThreads).where(eq(apartmentRobotThreads.id, id)).limit(1))[0] ?? null;
  const candidates = async (market: string): Promise<DeskCommunity[]> => {
    const rows = await db.select({
      id: apartmentCommunities.id, handle: apartmentCommunities.handle, name: apartmentCommunities.name, rentMin: apartmentCommunities.rentMin, bedsMax: apartmentCommunities.bedsMax,
      city: apartmentCommunities.city, zip: apartmentCommunities.zip, areaLabel: apartmentCommunities.areaLabel, latText: apartmentCommunities.lat, lngText: apartmentCommunities.lng,
      sendPercent: apartmentCommunities.commissionPercent, escortPercent: apartmentCommunities.commissionEscortPercent, flat: apartmentCommunities.commissionFlat, paysLocators: apartmentCommunities.paysLocators,
    }).from(apartmentCommunities).where(and(eq(apartmentCommunities.status, "live"), eq(apartmentCommunities.market, market))).limit(6000);
    const withPhotos = new Set((await db.selectDistinct({ communityId: apartmentPhotos.communityId }).from(apartmentPhotos).where(eq(apartmentPhotos.active, true))).map((row) => row.communityId));
    const pin = (value: string | null) => { const number = value === null || value.trim() === "" ? Number.NaN : Number(value); return Number.isFinite(number) ? number : null; };
    // Floor plans on file (bedrooms and lowest rent only): a size or a rent counts as confirmed only from these.
    const plans = new Map<number, Array<{ beds: number; rentMin: number | null }>>();
    for (const plan of await db.select({ communityId: apartmentFloorplans.communityId, beds: apartmentFloorplans.beds, rentMin: apartmentFloorplans.rentMin }).from(apartmentFloorplans).innerJoin(apartmentCommunities, eq(apartmentCommunities.id, apartmentFloorplans.communityId)).where(and(eq(apartmentCommunities.status, "live"), eq(apartmentCommunities.market, market))).limit(60000)) {
      const list = plans.get(plan.communityId) ?? [];
      list.push({ beds: plan.beds, rentMin: plan.rentMin ?? null });
      plans.set(plan.communityId, list);
    }
    return rows.map(({ latText, lngText, ...row }) => ({ ...row, lat: pin(latText), lng: pin(lngText), hasPhotos: withPhotos.has(row.id), plans: plans.get(row.id) ?? [] }));
  };
  return {
    mode: currentRobotMode,
    thread,
    threadByPhone: async (phoneE164) => (await db.select().from(apartmentRobotThreads).where(eq(apartmentRobotThreads.phoneE164, phoneE164)).limit(1))[0] ?? null,
    insertThread: async (values) => (await db.insert(apartmentRobotThreads).values(values).$returningId())[0].id,
    updateThread: async (id, change) => { if (Object.keys(change).length) await db.update(apartmentRobotThreads).set(change).where(eq(apartmentRobotThreads.id, id)); },
    due: (now, limit) => db.select().from(apartmentRobotThreads).where(and(eq(apartmentRobotThreads.paused, false), lte(apartmentRobotThreads.nextCheckAt, now))).orderBy(asc(apartmentRobotThreads.nextCheckAt)).limit(limit),
    lead: async (row) => {
      if (row.inquiryId === null) return null;
      const [inquiry] = await db.select({ consentText: apartmentInquiries.consentText, subscriberId: apartmentInquiries.subscriberId, locatorTeamId: apartmentInquiries.locatorTeamId, answers: apartmentInquiries.answers, moveInDate: apartmentInquiries.moveInDate, budget: apartmentInquiries.budget, beds: apartmentInquiries.beds, areas: apartmentInquiries.areas, communityId: apartmentInquiries.communityId }).from(apartmentInquiries).where(eq(apartmentInquiries.id, row.inquiryId)).limit(1);
      if (!inquiry) return null;
      // Whose lead it is, read fresh: the robot keeps only a lead with no locator, or Peter's own.
      const [locator] = inquiry.locatorTeamId ? await db.select({ email: dealTeamAllowlist.email }).from(dealTeamAllowlist).where(eq(dealTeamAllowlist.id, inquiry.locatorTeamId)).limit(1) : [];
      const [about] = inquiry.communityId ? await db.select({ name: apartmentCommunities.name }).from(apartmentCommunities).where(eq(apartmentCommunities.id, inquiry.communityId)).limit(1) : [];
      const robots = robotTakesLead({ subscriberId: inquiry.subscriberId, hasLocator: Boolean(inquiry.locatorTeamId), locatorEmail: locator?.email ?? null });
      // Every row in apartment_inquiries was typed in by the renter on one of our forms; nothing else writes that table.
      return { consentText: inquiry.consentText, source: "form", subscriberId: inquiry.subscriberId, robots, needs: needsFromAnswers(inquiry.answers), askedAbout: about?.name ?? null, form: { moveInDate: inquiry.moveInDate ? String(inquiry.moveInDate) : null, budget: inquiry.budget ?? null, beds: inquiry.beds ?? null, areas: inquiry.areas ?? null } };
    },
    lines: (threadId) => db.select().from(apartmentRobotMessages).where(eq(apartmentRobotMessages.threadId, threadId)).orderBy(asc(apartmentRobotMessages.createdAt), asc(apartmentRobotMessages.id)).limit(500),
    addLines: async (threadId, lines, now) => { if (lines.length) await db.insert(apartmentRobotMessages).values(lines.map((line) => ({ ...line, threadId, createdAt: now, settledAt: line.settledAt ?? (line.status === "practice" || line.status === "received" ? now : null) }))); },
    closeNotes: async (threadId, which, now) => {
      const one = "id" in which ? eq(apartmentRobotMessages.id, which.id) : eq(apartmentRobotMessages.kind, which.kind);
      await db.update(apartmentRobotMessages).set({ status: "done", settledAt: now }).where(and(eq(apartmentRobotMessages.threadId, threadId), eq(apartmentRobotMessages.direction, "note"), eq(apartmentRobotMessages.status, "open"), one));
    },
    toldToStop: async (row, now) => {
      if (row.inquiryId === null) return;
      const [inquiry] = await db.select({ fubPersonId: apartmentInquiries.fubPersonId, subscriberId: apartmentInquiries.subscriberId }).from(apartmentInquiries).where(eq(apartmentInquiries.id, row.inquiryId)).limit(1);
      if (!inquiry?.fubPersonId || inquiry.subscriberId !== null) return;
      const when = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" }).format(now);
      await sendFubNote(String(inquiry.fubPersonId), "Asked to stop texts", `${row.name} replied STOP to the apartment texts on ${when} Central. Do not text this number again from anywhere.`);
    },
    pickList: async (row) => {
      const [inquiry] = row.inquiryId === null ? [] : await db.select({ communityId: apartmentInquiries.communityId, budget: apartmentInquiries.budget, beds: apartmentInquiries.beds, areas: apartmentInquiries.areas, moveInDate: apartmentInquiries.moveInDate }).from(apartmentInquiries).where(eq(apartmentInquiries.id, row.inquiryId)).limit(1);
      // What they said in their own texts (newest first) comes before what the form had.
      // Each of their texts is read as the answer to the question before it ("2" after the beds question, "1500" after the budget one).
      const talk = (await db.select({ direction: apartmentRobotMessages.direction, kind: apartmentRobotMessages.kind, body: apartmentRobotMessages.body, why: apartmentRobotMessages.why, status: apartmentRobotMessages.status }).from(apartmentRobotMessages).where(eq(apartmentRobotMessages.threadId, row.id)).orderBy(desc(apartmentRobotMessages.createdAt), desc(apartmentRobotMessages.id)).limit(80)).reverse();
      const theirs = talk.filter((line) => line.direction === "in" && line.kind === "text").map((line) => line.body).reverse();
      const said = conversationSoFar(talk).known;
      const where = [said.area, inquiry?.areas ?? null].filter(Boolean).join(" ") || null;
      const [asked] = inquiry?.communityId ? await db.select({ market: apartmentCommunities.market }).from(apartmentCommunities).where(eq(apartmentCommunities.id, inquiry.communityId)).limit(1) : [];
      const market = asked?.market ?? marketFromAreas(inquiry?.areas ?? null) ?? marketFromWords(theirs.join(" ")) ?? "san-antonio";
      return robotListFor({
        communityId: inquiry?.communityId ?? null, budget: said.budget ?? inquiry?.budget ?? null, beds: said.beds ?? inquiry?.beds ?? null,
        area: where, baths: said.baths, move: said.move ?? (inquiry?.moveInDate ? String(inquiry.moveInDate).slice(0, 10) : null), farOut: said.farOut,
      }, await candidates(market));
    },
    community: async (handle) => {
      const [row] = await db.select({ id: apartmentCommunities.id, name: apartmentCommunities.name, status: apartmentCommunities.status, sendPercent: apartmentCommunities.commissionPercent, escortPercent: apartmentCommunities.commissionEscortPercent, flat: apartmentCommunities.commissionFlat })
        .from(apartmentCommunities).where(eq(apartmentCommunities.handle, handle)).limit(1);
      return row && row.status === "live" ? { id: row.id, name: row.name, escortOnly: escortOnly(row) } : null;
    },
    shift: async (threadId, ms) => {
      const seconds = Math.round(ms / 1000);
      const back = (column: unknown) => sql`DATE_SUB(${column}, INTERVAL ${seconds} SECOND)`;
      await db.update(apartmentRobotThreads).set({ lastInAt: back(apartmentRobotThreads.lastInAt), lastOutAt: back(apartmentRobotThreads.lastOutAt), tourAt: back(apartmentRobotThreads.tourAt) }).where(and(eq(apartmentRobotThreads.id, threadId), eq(apartmentRobotThreads.sandbox, true)));
      await db.update(apartmentRobotMessages).set({ createdAt: back(apartmentRobotMessages.createdAt) }).where(eq(apartmentRobotMessages.threadId, threadId));
    },
    openTimes: async (now) => { const [row] = await getSiteSettings([ROBOT_OPEN_HOURS_SETTING]); return openTimesFrom(readOpenWeek(row?.value), now); },
    live: liveExtras(db),
    removeThread: async (threadId) => {
      const [row] = await db.select({ id: apartmentRobotThreads.id }).from(apartmentRobotThreads).where(and(eq(apartmentRobotThreads.id, threadId), eq(apartmentRobotThreads.sandbox, true))).limit(1);
      if (!row) return;
      await db.delete(apartmentRobotMessages).where(eq(apartmentRobotMessages.threadId, threadId));
      await db.delete(apartmentRobotThreads).where(eq(apartmentRobotThreads.id, threadId));
    },
  };
}

/** The Robot tab's list: the newest conversations with their lines and the names of the communities on their lists. */
export async function robotDeskRows(db: Db, limit = 100): Promise<{ rows: ApartmentRobotThread[]; lines: Map<number, Awaited<ReturnType<RobotStore["lines"]>>>; names: Map<string, string> }> {
  const rows = await db.select().from(apartmentRobotThreads).orderBy(sql`${apartmentRobotThreads.updatedAt} DESC`).limit(limit);
  const lines = new Map<number, Awaited<ReturnType<RobotStore["lines"]>>>();
  const names = new Map<string, string>();
  if (!rows.length) return { rows, lines, names };
  const all = await db.select().from(apartmentRobotMessages).where(inArray(apartmentRobotMessages.threadId, rows.map((row) => row.id))).orderBy(asc(apartmentRobotMessages.createdAt), asc(apartmentRobotMessages.id)).limit(5000);
  for (const line of all) lines.set(line.threadId, [...(lines.get(line.threadId) ?? []), line]);
  const handles = Array.from(new Set(rows.flatMap((row) => { try { const picks: unknown = JSON.parse(row.listPicks ?? "[]"); return Array.isArray(picks) ? picks.filter((item): item is string => typeof item === "string") : []; } catch { return []; } })));
  if (handles.length) for (const found of await db.select({ handle: apartmentCommunities.handle, name: apartmentCommunities.name }).from(apartmentCommunities).where(inArray(apartmentCommunities.handle, handles))) names.set(found.handle, found.name);
  return { rows, lines, names };
}

/** Called when a renter sends one of our forms. Never throws, and does nothing while the robot is off or the lead is not the robot's. */
export async function openRobotThreadFor(lead: { inquiryId: number; subscriberId: number | null; locatorTeamId: number | null; locatorEmail: string | null; hasLocator: boolean; name: string; phoneE164: string | null }): Promise<void> {
  try {
    if (!robotTakesLead(lead)) return;
    const db = await getDb();
    if (!db) return;
    await openRobotThread(robotDbStore(db), lead, new Date());
  } catch { /* a lead is never lost over the robot: it is already saved and on its way to Follow Up Boss */ }
}

/**
 * A heart tapped on a list the robot sent: that is the community they want to see. Never throws, and does
 * nothing unless the robot is live and the list is one it made for a real renter.
 */
export async function robotHeartFor(listToken: string, handle: string): Promise<void> {
  try {
    if ((await currentRobotMode()) !== "live") return;
    const db = await getDb();
    if (!db) return;
    const [row] = await db.select().from(apartmentRobotThreads).where(eq(apartmentRobotThreads.listToken, listToken)).limit(1);
    if (!row || !isRealRenter(row)) return;
    await robotHeart(robotDbStore(db), row.id, handle, new Date());
  } catch { /* the heart itself is already saved on the list */ }
}

let running = false;
/** The round the scheduler's existing apartments job calls (no job of its own). One at a time; nothing while the robot is off. */
export async function runDueRobot(now: Date = new Date()): Promise<Awaited<ReturnType<typeof runRobotRound>> | { skipped: "busy" | "no_database" }> {
  if (running) return { skipped: "busy" };
  running = true;
  try {
    const db = await getDb();
    if (!db) return { skipped: "no_database" };
    return await runRobotRound(robotDbStore(db), now);
  } finally { running = false; }
}
