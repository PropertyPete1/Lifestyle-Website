import type { ApartmentRobotCard, ApartmentRobotThread } from "../drizzle/schema";
import type { LeasingAgent } from "../shared/apartmentsLeasing";
import {
  CARD_HAND_OUT_LIMIT, approveCardProblem, cardCanNeverGo, cardHoldReason, cardsNoteForPeter, dropCardProblem, planCards, tidyEmail,
  type CardClient, type CardCommunity, type CardMode, type MacCard, type MacCardsCall, type NewCard,
} from "../shared/apartmentsRobotCards";
import { parsePicks } from "../shared/apartmentsRobotDesk";
import { MAC_APPROVAL_GOOD_FOR_MS } from "../shared/apartmentsRobotMac";
import { isRealRenter, leadProblem } from "../shared/apartmentsRobotSend";
import type { DeskResult, RobotStore } from "./apartmentsRobotDesk";
import type { MacStore } from "./apartmentsRobotMac";

/**
 * Guest cards that go out by themselves, the site's half (queue item 16, started Dec 29, 2026).
 *
 * THE SITE SENDS NO EMAIL, here or anywhere. This file writes a card for each community on a list the robot's
 * text really delivered, keeps it waiting for Peter's tap (or approved, when he picked "on their own"), and hands
 * approved cards to whoever asks through a keyed door: since Dec 29 2026 (queue item 22) a script in Peter's own
 * Gmail (server/apartmentsRobotGmail.ts); before that, the helper on his Mac. The sending is from his own
 * work address. Every rule is checked again at the moment a card is handed over. None of it runs unless the robot
 * is live AND the cards switch is on, and the switch reads "off" until `ROBOT_CARDS_READY` is true. This file
 * never calls out and runs no program; a test holds it to that.
 */

export type CardChange = Partial<Pick<ApartmentRobotCard, "status" | "why" | "toEmail" | "approvedAt" | "handedAt" | "sentAt">>;
export type CardStore = {
  /** The cards switch, already read through the lock. */
  mode: () => Promise<CardMode>;
  /** Peter's own row on the team: the agent every robot card is from. Null when it is missing. */
  agent: () => Promise<LeasingAgent | null>;
  /** What the renter typed on our form. Null when their form entry is gone. */
  client: (thread: ApartmentRobotThread) => Promise<CardClient | null>;
  /** The communities behind a list's handles, in the list's order. Never a pay field. */
  communities: (handles: string[]) => Promise<CardCommunity[]>;
  cards: (threadId: number) => Promise<ApartmentRobotCard[]>;
  card: (id: number) => Promise<ApartmentRobotCard | null>;
  /** Approved cards the Mac has not reported on, oldest first. */
  approved: (limit: number) => Promise<ApartmentRobotCard[]>;
  insert: (threadId: number, cards: NewCard[], now: Date) => Promise<void>;
  set: (id: number, change: CardChange) => Promise<void>;
  /** How many cards really went today (Central), all renters together. */
  sentToday: (now: Date) => Promise<number>;
  /** Conversations whose tour community already has a card out while the conversation still says it has not. */
  toursWithCardOut: (limit: number) => Promise<number[]>;
};
export type CardDeps = { desk: RobotStore; mac: MacStore; cards: CardStore };

const problem = (text: string): DeskResult => ({ ok: false, problem: text });
const stopped = (thread: ApartmentRobotThread) => thread.stage === "stopped" || Boolean(thread.optedOutAt);

/**
 * Writes the cards for the list a real renter was sent: one per live community on it, never a second one for the
 * same community. Does nothing unless the robot is live and the cards switch is on. Returns how many were written.
 */
export async function makeCardsFor(deps: CardDeps, thread: ApartmentRobotThread, now: Date): Promise<number> {
  const mode = await deps.cards.mode();
  if (mode === "off" || (await deps.mac.mode()) !== "live" || !isRealRenter(thread) || stopped(thread)) return 0;
  if (leadProblem(thread, await deps.desk.lead(thread)) !== null) return 0;
  const handles = parsePicks(thread.listPicks);
  if (!handles.length) return 0;
  const [agent, client] = [await deps.cards.agent(), await deps.cards.client(thread)];
  if (!agent || !tidyEmail(agent.email) || !client) {
    await deps.mac.addNote(thread.id, `Guest cards for ${thread.name} could not be written. Send them by hand (Tools, Guest card).`, !client ? "Their form entry is no longer on file." : "Your own row on the team list, with your work email, was not found.", now);
    return 0;
  }
  const plan = planCards({ mode, agent, client, communities: await deps.cards.communities(handles), have: await deps.cards.cards(thread.id), now });
  if (plan.add.length) await deps.cards.insert(thread.id, plan.add, now);
  for (const item of plan.fill) await deps.cards.set(item.id, item.change);
  const note = cardsNoteForPeter(thread.name, mode, plan.add);
  if (note) await deps.mac.addNote(thread.id, note, "A list went out, so each community on it gets a guest card.", now);
  return plan.add.length + plan.fill.length;
}

/**
 * Called after the Mac reported texts as sent: when one of them is the renter's list (it holds their real list's
 * link), the cards for that list are written. A hello or a nudge writes none.
 */
export async function afterTextsSent(deps: CardDeps, sentIds: readonly number[], now: Date): Promise<number> {
  let made = 0;
  if (!sentIds.length || (await deps.cards.mode()) === "off") return made;
  for (const id of sentIds) {
    const line = await deps.mac.line(id);
    if (!line || line.direction !== "out" || line.kind !== "text" || line.status !== "sent") continue;
    const thread = await deps.mac.thread(line.threadId);
    if (!thread || !thread.listToken || !line.body.includes(thread.listToken)) continue;
    made += await makeCardsFor(deps, thread, now);
  }
  return made;
}

async function cardAndThread(deps: CardDeps, cardId: number) {
  const card = await deps.cards.card(cardId);
  const thread = card ? await deps.mac.thread(card.threadId) : null;
  return card && thread ? { card, thread } : null;
}

/** "Send it": the card is approved. It goes from his Gmail the next time the sender asks. */
export async function approveCard(deps: CardDeps, cardId: number, now: Date): Promise<DeskResult> {
  const found = await cardAndThread(deps, cardId);
  if (!found) return problem("That card is gone.");
  const why = approveCardProblem(await deps.mac.mode(), await deps.cards.mode(), found.thread, await deps.desk.lead(found.thread), found.card);
  if (why) return problem(why);
  await deps.cards.set(cardId, { status: "approved", approvedAt: now, handedAt: null, why: "You approved it." });
  return { ok: true };
}

/** "Throw away": the card never goes. */
export async function dropCard(deps: CardDeps, cardId: number, now: Date): Promise<DeskResult> {
  const found = await cardAndThread(deps, cardId);
  if (!found) return problem("That card is gone.");
  const why = dropCardProblem(found.thread, found.card, now);
  if (why) return problem(why);
  await deps.cards.set(cardId, { status: "dropped", approvedAt: null, handedAt: null, why: "You threw it away." });
  return { ok: true };
}

/** "Take it back": an approval is undone before the Mac has the card. */
export async function takeBackCard(deps: CardDeps, cardId: number, now: Date): Promise<DeskResult> {
  const found = await cardAndThread(deps, cardId);
  if (!found) return problem("That card is gone.");
  if (found.card.status !== "approved") return problem("That card is not on its way.");
  const why = dropCardProblem(found.thread, found.card, now);
  if (why) return problem(why);
  await deps.cards.set(cardId, { status: "draft", approvedAt: null, handedAt: null, why: "You took it back. It waits for your tap." });
  return { ok: true };
}

/** A card that went for the community a renter wants to tour counts as "guest card sent": the robot may then set the tour. */
async function markTourCard(deps: CardDeps, threadId: number, now: Date): Promise<void> {
  await deps.desk.updateThread(threadId, { tourGuestCardSent: true, nextCheckAt: now });
  await deps.desk.closeNotes(threadId, { kind: "guest_card" }, now);
}

/**
 * What the Mac is given when a helper started with --cards asks: approved cards of real renters, every rule
 * checked again right now, five at most. A card that can never go (they said stop, their form entry is gone) is
 * thrown away here rather than left waiting.
 */
export async function handOutCards(deps: CardDeps, now: Date): Promise<MacCard[]> {
  const out: MacCard[] = [];
  const robot = await deps.mac.mode();
  const mode = await deps.cards.mode();
  if (robot !== "live" || mode === "off") return out;
  // A heart can come after the card already went: the conversation is told the card is out.
  for (const threadId of await deps.cards.toursWithCardOut(20)) await markTourCard(deps, threadId, now);
  const from = tidyEmail((await deps.cards.agent())?.email);
  if (!from) return out;
  const sentToday = await deps.cards.sentToday(now);
  for (const card of await deps.cards.approved(50)) {
    const thread = await deps.mac.thread(card.threadId);
    if (!thread || !isRealRenter(thread)) continue;
    // An approval that sat too long goes back to waiting for a tap; an old card is never sent unread.
    if (now.getTime() - (card.approvedAt ?? card.createdAt).getTime() > MAC_APPROVAL_GOOD_FOR_MS) { await deps.cards.set(card.id, { status: "draft", approvedAt: null, handedAt: null, why: "It waited too long to go by itself. It needs your tap." }); continue; }
    const lead = await deps.desk.lead(thread);
    const reason = cardHoldReason({ robot, mode, thread, lead, card, now, sentToday: sentToday + out.length });
    if (reason === null) {
      if (out.length >= CARD_HAND_OUT_LIMIT) continue;
      await deps.cards.set(card.id, { handedAt: now });
      out.push({ id: card.id, to: tidyEmail(card.toEmail)!, from, subject: card.subject, body: card.body });
    } else if (cardCanNeverGo(thread, lead)) await deps.cards.set(card.id, { status: "dropped", approvedAt: null, handedAt: null, why: reason.slice(0, 300) });
  }
  return out;
}

export type CardsReportResult = { sent: number; failed: number; ignored: number };

/**
 * What a card and Peter's note say after a report, by who did the sending. Since Dec 29 2026 (queue item 22) the
 * sender is a script in his own Gmail; the Mac's words stay for the older path and never ask him about a mail app.
 */
export type CardReportWords = { took: string; failed: (community: string, cardId: number) => { card: string; note: string; why: string } };
export const MAC_CARD_WORDS: CardReportWords = {
  took: "It went from your work email.",
  failed: (community) => ({ card: "Your Mac could not send it. It needs your tap.", note: `Your Mac could not send the guest card to ${community}. It is back to waiting for your tap.`, why: "The helper on the Mac reported a problem." }),
};

/**
 * What the Mac reports about cards. "Sent" is taken only for a card this site handed out and still holds as
 * approved. A card the Mac could not send goes back to waiting for a tap, with a note for Peter.
 */
export async function takeCardsReport(deps: CardDeps, report: Pick<MacCardsCall, "sent" | "failed">, now: Date, words: CardReportWords = MAC_CARD_WORDS): Promise<CardsReportResult> {
  const result: CardsReportResult = { sent: 0, failed: 0, ignored: 0 };
  if ((await deps.mac.mode()) !== "live" || (await deps.cards.mode()) === "off") { result.ignored = report.sent.length + report.failed.length; return result; }
  const handed = async (id: number) => {
    const found = await cardAndThread(deps, id);
    return found && found.card.status === "approved" && found.card.handedAt && isRealRenter(found.thread) ? found : null;
  };
  for (const id of report.sent) {
    const found = await handed(id);
    if (!found) { result.ignored += 1; continue; }
    await deps.cards.set(id, { status: "sent", sentAt: now, why: words.took });
    if (found.thread.tourCommunityId === found.card.communityId && !found.thread.tourGuestCardSent) await markTourCard(deps, found.thread.id, now);
    result.sent += 1;
  }
  for (const id of report.failed) {
    const found = await handed(id);
    if (!found) { result.ignored += 1; continue; }
    const told = words.failed(found.card.community, id);
    await deps.cards.set(id, { status: "draft", approvedAt: null, handedAt: null, why: told.card });
    await deps.mac.addNote(found.thread.id, told.note, told.why, now);
    result.failed += 1;
  }
  return result;
}

/** One card for the Robot tab. Names, the address it goes to and the card's own words; never a pay figure. */
export const cardView = (card: ApartmentRobotCard) => ({
  id: card.id, community: card.community, to: card.toEmail, status: card.status, why: card.why, subject: card.subject, body: card.body,
  at: (card.sentAt ?? card.approvedAt ?? card.createdAt).toISOString(),
});
