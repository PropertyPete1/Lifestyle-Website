import type { ApartmentRobotCard, ApartmentRobotThread } from "../drizzle/schema";
import { UNIT_TYPES, guestCardText, leasingSubject, type LeasingAgent } from "./apartmentsLeasing";
import { centralToday } from "./apartmentsPayReport";
import { withinRobotHours } from "./apartmentsRobot";
import type { DeskLead, RobotMode } from "./apartmentsRobotDesk";
import { MAC_APPROVAL_GOOD_FOR_MS, MAC_HAND_OUT_AGAIN_MS, MAC_REPORT_LIMIT } from "./apartmentsRobotMac";
import { isRealRenter, leadProblem } from "./apartmentsRobotSend";

/**
 * Guest cards that go out by themselves (queue item 16, started Dec 29, 2026). Peter, Dec 28: "when you send the
 * list of apartments you need to send a guest card to every single one of those apartment complexes".
 *
 * Pure functions: this file decides, it does not send, and it reaches nothing. What it decides:
 *  - the switch (off; each card waits for Peter's tap; cards go on their own);
 *  - which communities on a renter's list get a card, and what each card says (Steven's own guest card wording);
 *  - whether an approved card may be handed to Peter's Mac right now (every rule checked again);
 *  - what the Mac may report back.
 *
 * THE SITE SENDS NO EMAIL. A card leaves only when the helper on Peter's own Mac asks for approved cards and hands
 * them to his Mail app, the same way it hands texts to Messages. While `ROBOT_CARDS_READY` is
 * false the switch reads "off" whatever is stored, no card is written and none is handed out. It was opened on
 * Peter's own go, Dec 29 2026 (a guest card gives a client's name and number to a leasing office; the form's
 * agreement line says so since the same day).
 */

/**
 * OPENED Dec 29 2026 on Peter's go (his words, by voice at 1:41 PM, asked whether guest cards going out on their
 * own and the rest could be done: "Can you get all those done? You have my go on that."). The owner's switch is
 * still what turns cards on; it starts "off". Set this back to false to shut every card off everywhere at once.
 */
export const ROBOT_CARDS_READY: boolean = true;

export const ROBOT_CARDS_SETTING = "apartments.robotCards";
export const CARD_MODES = ["off", "approve", "auto"] as const;
export type CardMode = (typeof CARD_MODES)[number];
/** Off unless the lock is open AND the setting says exactly "approve" or "auto". */
export const cardMode = (value: string | null | undefined, ready: boolean = ROBOT_CARDS_READY): CardMode => (ready && (value === "approve" || value === "auto") ? value : "off");
export const CARD_MODE_LABELS: Record<CardMode, string> = { off: "No card goes out by itself", approve: "I approve each guest card", auto: "Guest cards go on their own" };

/** The most cards handed to the Mac in one call, and the most that may go in one Central day (all renters together). */
export const CARD_HAND_OUT_LIMIT = 5;
export const CARDS_PER_DAY = 25;

/**
 * One plain email address, or null. Anything with a space, a comma, a second "@", a bracket or a line break is
 * refused: a card goes to exactly one leasing office and nothing typed into a contact box can add a recipient.
 */
export function tidyEmail(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  if (!text || text.length > 254) return null;
  return /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+$/.test(text) ? text.toLowerCase() : null;
}

/** The community as a card needs it. No pay field is in this type, so none can reach a card. */
export type CardCommunity = { id: number; handle: string; name: string; live: boolean; leasingContactName: string | null; leasingContactEmail: string | null };
/** The renter as a card needs them: what they typed on our own form. */
export type CardClient = { name: string; phoneE164: string; email: string | null; moveInDate: string | null; budget: number | null; beds: string | null };

const phoneLabel = (e164: string) => e164.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");

/** "2" or "2 bed" → "2 Bedroom"; "studio" → "Studio"; anything else is left blank rather than guessed. */
export function unitTypeFrom(beds: string | null | undefined): string {
  const text = (beds ?? "").trim().toLowerCase();
  if (!text) return "";
  if (text.includes("studio")) return UNIT_TYPES[0];
  const found = text.match(/[123]/);
  return found ? `${found[0]} Bedroom` : "";
}

/** One guest card, in Steven's own wording (shared/apartmentsLeasing.ts), for our brokerage, with Peter as the agent. */
export function writeCard(agent: LeasingAgent, client: CardClient, community: Pick<CardCommunity, "name" | "leasingContactName">, today: string): { subject: string; body: string } {
  const moveIn = client.moveInDate && /^\d{4}-\d{2}-\d{2}/.test(client.moveInDate) ? client.moveInDate.slice(0, 10) : "";
  const body = guestCardText(
    agent,
    { id: null, name: client.name, email: client.email ?? "", phone: phoneLabel(client.phoneE164) },
    { community: community.name, leasingContact: community.leasingContactName ?? "", leasingEmail: "", moveIn, budget: client.budget && client.budget > 0 ? String(client.budget) : "", unitType: unitTypeFrom(client.beds), notes: "" },
    today,
  );
  return { subject: leasingSubject("guest_card", { clientName: client.name, community: community.name }).slice(0, 300), body };
}

export type NewCard = Pick<ApartmentRobotCard, "communityId" | "community" | "toEmail" | "subject" | "body" | "status" | "why" | "approvedAt">;
type HaveCard = Pick<ApartmentRobotCard, "id" | "communityId" | "status">;

/**
 * The cards one list calls for: one per live community on it, never a second for a community that already has one
 * in this conversation. A community with a leasing address gets a draft (or, when cards go on their own, an
 * approved card); one with none gets a `no_address` card so Peter can see which. A `no_address` card whose
 * community has since been given an address is filled in. With the switch off nothing is planned at all.
 */
export function planCards(input: { mode: CardMode; agent: LeasingAgent; client: CardClient; communities: readonly CardCommunity[]; have: readonly HaveCard[]; now: Date }): { add: NewCard[]; fill: { id: number; change: Pick<ApartmentRobotCard, "toEmail" | "status" | "why" | "approvedAt"> }[] } {
  const add: NewCard[] = [];
  const fill: { id: number; change: Pick<ApartmentRobotCard, "toEmail" | "status" | "why" | "approvedAt"> }[] = [];
  if (input.mode === "off") return { add, fill };
  const today = centralToday(input.now);
  const auto = input.mode === "auto";
  const ready = { status: (auto ? "approved" : "draft") as "approved" | "draft", why: auto ? "A list went out. Cards go on their own." : "A list went out. This card waits for your tap.", approvedAt: auto ? input.now : null };
  const seen = new Set<number>();
  for (const community of input.communities) {
    if (!community.live || seen.has(community.id)) continue;
    seen.add(community.id);
    const to = tidyEmail(community.leasingContactEmail);
    const had = input.have.find((card) => card.communityId === community.id);
    if (had) { if (had.status === "no_address" && to) fill.push({ id: had.id, change: { toEmail: to, ...ready } }); continue; }
    const card = writeCard(input.agent, input.client, community, today);
    add.push(to
      ? { communityId: community.id, community: community.name, toEmail: to, subject: card.subject, body: card.body, ...ready }
      : { communityId: community.id, community: community.name, toEmail: null, subject: card.subject, body: card.body, status: "no_address", why: "No leasing email is on file for this community, so the card has nowhere to go.", approvedAt: null });
  }
  return { add, fill };
}

/** The note Peter gets when cards were written for a list. Names only. */
export function cardsNoteForPeter(renter: string, mode: CardMode, cards: readonly Pick<NewCard, "community" | "status">[]): string | null {
  if (!cards.length) return null;
  const going = cards.filter((card) => card.status !== "no_address").map((card) => card.community);
  const nowhere = cards.filter((card) => card.status === "no_address").map((card) => card.community);
  const parts: string[] = [];
  if (going.length) parts.push(mode === "auto" ? `Guest cards for ${renter} are going from your email to: ${going.join(", ")}.` : `Guest cards for ${renter} are written and wait for your tap: ${going.join(", ")}.`);
  if (nowhere.length) parts.push(`No leasing email on file, so no card can go to: ${nowhere.join(", ")}.`);
  return parts.join(" ");
}

/* ── approving, throwing away, handing to the Mac ──────────────────── */

type Card = Pick<ApartmentRobotCard, "status" | "toEmail" | "createdAt" | "approvedAt" | "handedAt">;
type Thread = Pick<ApartmentRobotThread, "sandbox" | "phoneE164" | "name" | "paused" | "stage" | "optedOutAt">;
type Lead = (DeskLead & { robots?: boolean }) | null;

const stopped = (thread: Thread) => thread.stage === "stopped" || Boolean(thread.optedOutAt);
const inMacsHands = (card: Pick<Card, "handedAt">, now: Date) => Boolean(card.handedAt) && now.getTime() - card.handedAt!.getTime() < MAC_HAND_OUT_AGAIN_MS;

/** Null when Peter may approve this card; otherwise why not, in plain words. */
export function approveCardProblem(robot: RobotMode, mode: CardMode, thread: Thread, lead: Lead, card: Card): string | null {
  if (robot !== "live") return "The robot is not live.";
  if (mode === "off") return "Guest cards are switched off (the apartments admin page).";
  if (!isRealRenter(thread)) return "That is a practice renter.";
  if (card.status === "no_address") return "No leasing email is on file for this community.";
  if (card.status !== "draft") return card.status === "approved" ? "That one is already approved." : "That card is already dealt with.";
  if (!tidyEmail(card.toEmail)) return "The leasing email on this card is not a plain address.";
  if (stopped(thread)) return "They said stop.";
  return leadProblem(thread, lead);
}

/** Null when a card can be thrown away or an approval taken back: waiting, and not in the Mac's hands right now. */
export function dropCardProblem(thread: Thread, card: Card, now: Date): string | null {
  if (!isRealRenter(thread)) return "That is a practice renter.";
  if (card.status !== "draft" && card.status !== "approved" && card.status !== "no_address") return "That card is already dealt with.";
  if (inMacsHands(card, now)) return "Your Mac has that one right now.";
  return null;
}

/**
 * Whether an approved card may be handed to the Mac right now. Every rule is checked again at this moment: live,
 * the cards switch on, a real renter whose form entry and agreement are still on file and who is still the robot's
 * lead, never after they said stop, not paused, a plain address, 9 AM to 8 PM Central, the approval under 12 hours
 * old, and the day's count not used up. Null when it may go, or the reason it stays.
 */
export function cardHoldReason(input: { robot: RobotMode; mode: CardMode; thread: Thread; lead: Lead; card: Card; now: Date; sentToday: number }): string | null {
  const { robot, mode, thread, lead, card, now } = input;
  if (robot !== "live") return "The robot is not live.";
  if (mode === "off") return "Guest cards are switched off.";
  if (!isRealRenter(thread)) return "Not a real renter.";
  if (card.status !== "approved") return "Not an approved card.";
  if (!tidyEmail(card.toEmail)) return "No plain address.";
  if (now.getTime() - (card.approvedAt ?? card.createdAt).getTime() > MAC_APPROVAL_GOOD_FOR_MS) return "The approval is too old.";
  if (inMacsHands(card, now)) return "The Mac has it.";
  if (stopped(thread)) return "They said stop.";
  const lost = leadProblem(thread, lead);
  if (lost) return lost;
  if (thread.paused) return "Paused.";
  if (!withinRobotHours(now)) return "Outside hours.";
  if (input.sentToday >= CARDS_PER_DAY) return "Enough cards for one day.";
  return null;
}
/** A card that can never go (they said stop, their form entry is gone, the lead is someone else's) is thrown away rather than left waiting. */
export const cardCanNeverGo = (thread: Thread, lead: Lead) => stopped(thread) || leadProblem(thread, lead) !== null;

/** Cards that really went today (Central). */
export function cardsSentToday(cards: readonly Pick<ApartmentRobotCard, "status" | "sentAt">[], now: Date): number {
  const today = centralToday(now);
  return cards.filter((card) => card.status === "sent" && card.sentAt && centralToday(card.sentAt) === today).length;
}

/* ── what the Mac says ─────────────────────────────────────────────── */

/** What is handed to the Mac for one card. `from` is Peter's own work address, so Mail sends from that account. */
export type MacCard = { id: number; to: string; from: string; subject: string; body: string };

export type MacCardsCall = { wants: boolean; sent: number[]; failed: number[] };
const ids = (value: unknown): number[] | null => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAC_REPORT_LIMIT) return null;
  return value.every((item) => Number.isInteger(item) && item > 0) ? Array.from(new Set(value as number[])) : null;
};
/**
 * The guest-card part of a call from the helper. Only a helper started with --cards says `cards: true`, so the
 * helper already on his Mac (which does not know about cards) is never handed one.
 */
export function readMacCardsCall(text: string): MacCardsCall | { error: string } {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { error: "invalid_json" }; }
  if (!json || typeof json !== "object" || Array.isArray(json)) return { error: "invalid_body" };
  const data = json as Record<string, unknown>;
  const sent = ids(data.cardsSent);
  const failed = ids(data.cardsFailed);
  if (!sent || !failed || sent.some((id) => failed.includes(id))) return { error: "invalid_card_ids" };
  return { wants: data.do === "next" && data.live === true && data.cards === true, sent: data.do === "report" ? sent : [], failed: data.do === "report" ? failed : [] };
}

/** How a card's state reads on the Robot tab. */
export const CARD_LABELS: Record<ApartmentRobotCard["status"], string> = {
  draft: "Waiting for your tap. Not sent.",
  approved: "Approved. Going out from your Mac's Mail.",
  sent: "Sent from your email",
  dropped: "Thrown away. Not sent.",
  no_address: "No leasing email on file. It cannot go.",
};
