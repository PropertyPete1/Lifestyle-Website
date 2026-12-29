import { and, asc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { apartmentCommunities, apartmentInquiries, apartmentRobotCards, apartmentRobotThreads, dealTeamAllowlist, type ApartmentRobotCard } from "../drizzle/schema";
import { ROBOT_CARDS_SETTING, cardMode, cardsSentToday, tidyEmail, type CardMode } from "../shared/apartmentsRobotCards";
import { ROBOT_OWNER_EMAIL } from "../shared/apartmentsRobotDesk";
import type { CardStore } from "./apartmentsRobotCards";
import { getDb, getSiteSettings } from "./db";

/**
 * Guest cards on the site's own database (queue item 16, Dec 29, 2026). Like the rest of the robot's site side
 * this sends nothing and calls nothing: it reads one site setting, the renter's own form entry, Peter's row on the
 * team and a community's name and leasing contact, and writes the cards table. No pay column is read here. None
 * of it is reached unless the robot is live and the cards switch is on, and the switch reads "off" until the lock
 * in shared/apartmentsRobotCards.ts is opened after Peter's go.
 */

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** The cards switch, read through the lock. */
export async function currentCardMode(): Promise<CardMode> {
  const [row] = await getSiteSettings([ROBOT_CARDS_SETTING]);
  return cardMode(row?.value);
}

const phoneLabel = (e164: string | null) => (e164 ?? "").replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");

export function cardDbStore(db: Db): CardStore {
  return {
    mode: currentCardMode,
    agent: async () => {
      const [peter] = await db.select({ name: dealTeamAllowlist.name, email: dealTeamAllowlist.email, phone: dealTeamAllowlist.phoneE164 }).from(dealTeamAllowlist).where(and(eq(dealTeamAllowlist.email, ROBOT_OWNER_EMAIL), eq(dealTeamAllowlist.active, true))).limit(1);
      return peter?.email ? { name: peter.name?.trim() || "Peter Allen", email: peter.email, phone: phoneLabel(peter.phone) } : null;
    },
    client: async (thread) => {
      if (thread.inquiryId === null) return null;
      const [inquiry] = await db.select({ email: apartmentInquiries.email, moveInDate: apartmentInquiries.moveInDate, budget: apartmentInquiries.budget, beds: apartmentInquiries.beds }).from(apartmentInquiries).where(eq(apartmentInquiries.id, thread.inquiryId)).limit(1);
      if (!inquiry) return null;
      return { name: thread.name, phoneE164: thread.phoneE164, email: tidyEmail(inquiry.email), moveInDate: inquiry.moveInDate ? String(inquiry.moveInDate) : null, budget: inquiry.budget ?? null, beds: inquiry.beds ?? null };
    },
    communities: async (handles) => {
      if (!handles.length) return [];
      const rows = await db.select({ id: apartmentCommunities.id, handle: apartmentCommunities.handle, name: apartmentCommunities.name, status: apartmentCommunities.status, leasingContactName: apartmentCommunities.leasingContactName, leasingContactEmail: apartmentCommunities.leasingContactEmail })
        .from(apartmentCommunities).where(inArray(apartmentCommunities.handle, handles.slice(0, 50)));
      return handles.map((handle) => rows.find((row) => row.handle === handle)).filter((row): row is (typeof rows)[number] => Boolean(row)).map(({ status, ...row }) => ({ ...row, live: status === "live" }));
    },
    cards: (threadId) => db.select().from(apartmentRobotCards).where(eq(apartmentRobotCards.threadId, threadId)).orderBy(asc(apartmentRobotCards.id)).limit(200),
    card: async (id) => (await db.select().from(apartmentRobotCards).where(eq(apartmentRobotCards.id, id)).limit(1))[0] ?? null,
    approved: (limit) => db.select().from(apartmentRobotCards).where(eq(apartmentRobotCards.status, "approved")).orderBy(asc(apartmentRobotCards.createdAt), asc(apartmentRobotCards.id)).limit(limit),
    insert: async (threadId, cards, now) => { if (cards.length) await db.insert(apartmentRobotCards).values(cards.map((card) => ({ ...card, threadId, createdAt: now }))); },
    set: async (id, change) => { if (Object.keys(change).length) await db.update(apartmentRobotCards).set(change).where(eq(apartmentRobotCards.id, id)); },
    sentToday: async (now) => cardsSentToday(await db.select({ status: apartmentRobotCards.status, sentAt: apartmentRobotCards.sentAt }).from(apartmentRobotCards).where(and(eq(apartmentRobotCards.status, "sent"), gte(apartmentRobotCards.sentAt, new Date(now.getTime() - 36 * 60 * 60 * 1000)))).limit(500), now),
    toursWithCardOut: async (limit) => (await db.selectDistinct({ id: apartmentRobotThreads.id }).from(apartmentRobotThreads)
      .innerJoin(apartmentRobotCards, and(eq(apartmentRobotCards.threadId, apartmentRobotThreads.id), eq(apartmentRobotCards.communityId, apartmentRobotThreads.tourCommunityId), eq(apartmentRobotCards.status, "sent")))
      .where(and(eq(apartmentRobotThreads.tourGuestCardSent, false), isNotNull(apartmentRobotThreads.tourCommunityId), eq(apartmentRobotThreads.sandbox, false))).limit(limit)).map((row) => row.id),
  };
}

/** Every card of the given conversations, for the Robot tab. */
export async function cardsForThreads(db: Db, threadIds: number[]): Promise<Map<number, ApartmentRobotCard[]>> {
  const by = new Map<number, ApartmentRobotCard[]>();
  if (!threadIds.length) return by;
  for (const card of await db.select().from(apartmentRobotCards).where(inArray(apartmentRobotCards.threadId, threadIds)).orderBy(asc(apartmentRobotCards.id)).limit(2000)) by.set(card.threadId, [...(by.get(card.threadId) ?? []), card]);
  return by;
}

/** For the owner's page: how many live paying communities have a leasing email a card could go to. Counts only. */
export async function leasingEmailCounts(db: Db): Promise<{ paying: number; withEmail: number }> {
  const rows = await db.select({ email: apartmentCommunities.leasingContactEmail }).from(apartmentCommunities).where(and(eq(apartmentCommunities.status, "live"), eq(apartmentCommunities.paysLocators, "yes"))).limit(6000);
  return { paying: rows.length, withEmail: rows.filter((row) => tidyEmail(row.email) !== null).length };
}
