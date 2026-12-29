import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "./apartments";
import { centralToday } from "./apartmentsPayReport";
import {
  ROBOT_LIST_SIZE, ROBOT_MAX_STARTS_PER_DAY, escortOnly, robotPickList, robotTexts, withinRobotHours,
  type RobotCandidate, type RobotLead, type RobotStage, type RobotStep, type RobotThread,
} from "./apartmentsRobot";

/**
 * The robot's desk (Dec 24, 2026; queue item 7, part 2): how a conversation is kept, and what one step of the
 * rules in ./apartmentsRobot.ts changes on it. Still pure: nothing here reads a database, and NOTHING HERE CAN
 * SEND. In practice mode every text the robot writes is stored as a `practice` line: what it would have said.
 * There is no live mode in the code yet; the first real text needs Peter's own go.
 */

/** The one site setting for the robot. */
export const ROBOT_SETTING = "apartments.robot";
/**
 * The modes the owner's plain switch can set. "live" (queue item 11, the real-send side) is never in this list:
 * it has its own door, which wants the word typed in (`switchRobot` in server/apartmentsRobotSend.ts).
 */
export const ROBOT_MODES = ["off", "practice"] as const;
export type RobotMode = (typeof ROBOT_MODES)[number] | "live";
/**
 * True since Dec 28, 2026: every part of queue item 11 is built and tested (with stand-ins; never on a real Mac).
 * Set it to false and a stored "live" reads as off everywhere, at once. Live is still OFF by default: only Peter
 * turns it on, by typing the word on the owner's page, and the first real text needs his own go.
 */
export const ROBOT_LIVE_BUILT: boolean = true;
/** Off unless the setting says exactly "practice", or "live" once live is built. Anything else is off. */
export const robotMode = (value: string | null | undefined): RobotMode => (value === "practice" ? "practice" : value === "live" && ROBOT_LIVE_BUILT ? "live" : "off");

/** The robot is Peter's assistant and would text from his phone, so it only takes leads that are his. */
export const ROBOT_OWNER_EMAIL = "peter@lifestyledesignrealty.com";
/**
 * Whether a new form lead is the robot's: one of the team's (never an outside agent's) that came with no locator
 * at all, or through Peter's own link, form or list. Another locator's lead is theirs to text.
 */
export function robotTakesLead(lead: { subscriberId: number | null; locatorEmail: string | null; hasLocator: boolean }): boolean {
  if (lead.subscriberId !== null) return false;
  if (!lead.hasLocator) return true;
  return (lead.locatorEmail ?? "").trim().toLowerCase() === ROBOT_OWNER_EMAIL;
}
/** Who may open the Robot tab: Peter and team leads. */
export const seesRobotDesk = (who: { email: string | null; teamLead: boolean }) => who.teamLead || (who.email ?? "").trim().toLowerCase() === ROBOT_OWNER_EMAIL;

/** In practice no real list is made, so the text shows this where the link would go. */
export const ROBOT_PRACTICE_LINK = "[list link]";
/** Made-up practice renters get numbers from the range kept for examples (555-0100 to 555-0199); nobody has them. */
export const SANDBOX_PHONES = Array.from({ length: 100 }, (_, index) => `+1210555${String(100 + index).padStart(4, "0")}`);
export const isSandboxPhone = (phone: string) => /^\+1\d{3}55501\d{2}$/.test(phone);

export const ROBOT_STAGE_LABELS: Record<RobotStage, string> = {
  new: "New", hello_sent: "Said hello", list_sent: "List sent", tour_wanted: "Wants a tour", tour_set: "Tour set", followed_up: "Followed up", with_peter: "With Peter", stopped: "Said stop",
};

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export type DeskRow = ApartmentRobotThread;
export type DeskLine = Pick<ApartmentRobotMessage, "direction" | "kind" | "body" | "why" | "status" | "counts">
  /** Live only (shared/apartmentsRobotSend.ts): a text's wait, the moment before which it may not go, and what the conversation becomes once it went. */
  & Partial<Pick<ApartmentRobotMessage, "notBefore" | "waitMs" | "onSent" | "settledAt">>;
export type DeskSavedLine = Pick<ApartmentRobotMessage, "id" | "direction" | "kind" | "body" | "why" | "status" | "counts" | "createdAt"> & Partial<Pick<ApartmentRobotMessage, "settledAt" | "handedAt" | "notBefore" | "waitMs" | "onSent">>;
export type DeskChange = Partial<Pick<ApartmentRobotThread,
  "inquiryId" | "locatorTeamId" | "name" | "stage" | "paused" | "optedOutAt" | "lastInAt" | "lastOutAt" | "nudges" | "listPicks" | "listToken" | "tourCommunityId" | "tourCommunity" | "tourEscortOnly" | "tourGuestCardSent" | "tourWhen" | "tourAt" | "waitingOn" | "nextCheckAt">>;

/** What the rules need to know about the person behind a conversation. Read fresh from the lead each time. */
export type DeskLead = Pick<RobotLead, "consentText" | "source" | "subscriberId" | "needs">;
/** A made-up practice renter stands in for someone who filled in our form. */
export const SANDBOX_LEAD: DeskLead = { consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null };

export const parsePicks = (value: string | null | undefined): string[] => {
  try { const parsed: unknown = JSON.parse(value ?? "[]"); return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []; } catch { return []; }
};

/** Texts the robot started on its own today (Central time), from the conversation's lines. A thrown-away draft is not counted. */
export function startsToday(lines: readonly Pick<ApartmentRobotMessage, "direction" | "kind" | "status" | "counts" | "createdAt">[], now: Date): number {
  const today = centralToday(now);
  return lines.filter((line) => line.direction === "out" && line.kind === "text" && line.counts && line.status !== "dropped" && centralToday(line.createdAt) === today).length;
}
export const hasOpenGuestCard = (lines: readonly Pick<ApartmentRobotMessage, "kind" | "status">[]) => lines.some((line) => line.kind === "guest_card" && line.status === "open");

/** The conversation as the rules see it. */
export function toRobotThread(row: DeskRow, lead: DeskLead, lines: readonly DeskSavedLine[], now: Date): RobotThread {
  const picks = parsePicks(row.listPicks);
  return {
    lead: { name: row.name, phoneE164: row.phoneE164, consentText: lead.consentText, source: lead.source, subscriberId: lead.subscriberId, optedOutAt: row.optedOutAt, needs: lead.needs ?? [] },
    stage: row.stage, lastOutAt: row.lastOutAt, lastInAt: row.lastInAt, nudges: row.nudges, startsToday: startsToday(lines, now),
    listUrl: picks.length ? ROBOT_PRACTICE_LINK : null, listCount: picks.length,
    tour: row.tourCommunity ? { community: row.tourCommunity, escortOnly: row.tourEscortOnly, guestCardSent: row.tourGuestCardSent, when: row.tourWhen, at: row.tourAt } : null,
  };
}

/** The next half hour inside texting hours; after the daily count is used up, the first one on a new Central day. */
export function nextOpening(now: Date, tomorrow: boolean): Date {
  const today = centralToday(now);
  for (let step = 1; step <= 96; step += 1) {
    const at = new Date(now.getTime() + step * 30 * MINUTE);
    if (withinRobotHours(at) && (!tomorrow || centralToday(at) !== today)) return at;
  }
  return new Date(now.getTime() + 24 * HOUR);
}

/**
 * goAlong: names on the list that pay ONLY when the agent goes with the client. betterAlong: names that pay either
 * way and pay more when he goes. Names only; no number ever leaves the server in these.
 */
export type ListPick = { handles: string[]; names: string[]; goAlong?: string[]; betterAlong?: string[] };

/** The note Peter gets the moment a list goes out (Dec 28 2026: "let me know if they're escorts and if I need to jump in"; a guest card for every complex on the list). */
export function listNoteForPeter(renter: string, list: ListPick): string {
  const parts = [`${renter}'s list: ${list.names.join(", ")}.`];
  if (list.goAlong?.length) parts.push(`You have to go with them to: ${list.goAlong.join(", ")} (those pay only when you are there). Jump in on the texts when they pick one.`);
  if (list.betterAlong?.length) parts.push(`Worth going along to: ${list.betterAlong.join(", ")}.`);
  if (!list.goAlong?.length && !list.betterAlong?.length) parts.push("None of these needs you along.");
  parts.push(`Guest cards: ${list.names.length === 1 ? "this complex needs" : `all ${list.names.length} need`} one before the client calls or walks in.`);
  return parts.join(" ");
}
export type SettleInput = {
  /** "clock": the robot's own turn. "reply": the renter wrote (or tapped a heart). */
  from: "clock" | "reply";
  /** True when a "send the guest card" note is already open, so a second one is not written. */
  guestCardOpen: boolean;
  /** The communities picked when the step asks for a list; empty when none fit. */
  list?: ListPick | null;
  /** How many texts the robot started today before this step. */
  startsToday: number;
};

/**
 * What one step of the rules changes: the lines to add to the conversation and the new facts on it. Every text is
 * stored as `practice`. The stage only moves the way the rules said; a list nobody could be found for goes to Peter.
 */
export function settleStep(row: DeskRow, step: RobotStep, now: Date, input: SettleInput): { change: DeskChange; lines: DeskLine[] } {
  const lines: DeskLine[] = [];
  const change: DeskChange = {};
  let stage: RobotStage = step.stage;
  let wait: { why: string; until: Date | null } | null = null;
  let wroteText = false;
  for (const action of step.actions) {
    if (action.kind === "text") { lines.push({ direction: "out", kind: "text", body: action.body, why: action.why, status: "practice", counts: action.counts }); wroteText = true; }
    else if (action.kind === "tell_peter") lines.push({ direction: "note", kind: "tell_peter", body: action.body, why: action.why, status: "open", counts: false });
    else if (action.kind === "guest_card") { if (!input.guestCardOpen) lines.push({ direction: "note", kind: "guest_card", body: `Send the guest card to ${action.community} before the tour is confirmed (Tools, Guest card). Then tap "Guest card sent" here.`, why: "A community has to know the client came through us before they walk in.", status: "open", counts: false }); }
    else if (action.kind === "make_list") {
      const list = input.list ?? null;
      if (list && list.handles.length) {
        change.listPicks = JSON.stringify(list.handles);
        lines.push({ direction: "out", kind: "text", body: robotTexts.list({ name: row.name }, { url: ROBOT_PRACTICE_LINK, count: list.handles.length }), why: `They said yes to a list. Paying complexes first: ${list.names.join(", ")}.`, status: "practice", counts: false });
        wroteText = true;
        lines.push({ direction: "note", kind: "tell_peter", body: listNoteForPeter(row.name, list), why: "A list went out: who needs you along, and the guest cards.", status: "open", counts: false });
      } else {
        stage = "with_peter";
        lines.push({ direction: "note", kind: "tell_peter", body: `${row.name} said yes to a list, but the robot found no live community to put on it. Send them one by hand.`, why: "Nothing to put on a list.", status: "open", counts: false });
      }
    } else if (action.kind === "wait") wait = { why: action.why, until: action.until };
  }
  if (stage !== row.stage) change.stage = stage;
  if (step.optOut) change.optedOutAt = now;
  if (step.optIn) change.optedOutAt = null;
  if (wroteText) {
    change.lastOutAt = now;
    // The robot's own turn, same stage, while it waits on an answer: that was a nudge.
    if (input.from === "clock" && step.stage === row.stage && (row.stage === "hello_sent" || row.stage === "list_sent")) change.nudges = row.nudges + 1;
  }
  if (input.from === "reply" && row.nudges > 0 && stage !== "stopped") change.nudges = 0;
  change.waitingOn = wait ? wait.why.slice(0, 300) : null;
  // When to look again. A time the rules gave wins. Hours and the daily count clear by themselves, so look when they do; anything else waits on a person.
  const capped = input.startsToday >= ROBOT_MAX_STARTS_PER_DAY;
  const held = (!withinRobotHours(now) || capped) && stage !== "stopped" && stage !== "with_peter";
  change.nextCheckAt = wait?.until && wait.until > now ? wait.until : wroteText ? new Date(now.getTime() + 30 * MINUTE) : wait && held ? nextOpening(now, capped) : new Date(now.getTime() + 24 * HOUR);
  return { change, lines };
}

/* ── the list ──────────────────────────────────────────────────────── */

export type DeskCommunity = RobotCandidate & { id: number; rentMin: number | null; bedsMax: number | null };
export type DeskWants = { communityId: number | null; budget: number | null; beds: string | null };

const bedsWanted = (beds: string | null): number | null => {
  if (!beds) return null;
  if (/studio/i.test(beds)) return 0;
  const found = beds.match(/\d/);
  return found ? Number(found[0]) : null;
};

const BED_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4 };
/**
 * What a renter said they want, read out of their own texts, newest first: "2 bed", "two bedroom", "studio",
 * "under 1500", "$1,400", "1.5k max", "1500 a month". Only a plain, unmistakable phrase counts; anything else gives
 * null and the form's answer (or no limit) stands. Peter, Dec 28 2026: the robot has to act like him, and he would
 * not send a one-bedroom place to someone who just asked for two bedrooms under 1500.
 */
export function wantsFromWords(texts: readonly string[]): { beds: string | null; budget: number | null } {
  let beds: string | null = null;
  let budget: number | null = null;
  for (const raw of texts) {
    const text = String(raw ?? "").slice(0, 1000);
    if (beds === null) {
      const digit = text.match(/\b([1-4])\s*-?\s*(?:bed(?:room)?s?|br|bd|bdrm)\b/i);
      const word = text.match(/\b(one|two|three|four)\s*-?\s*(?:bed(?:room)?s?)\b/i);
      if (digit) beds = digit[1];
      else if (word) beds = String(BED_WORDS[word[1].toLowerCase()]);
      else if (/\bstudio\b/i.test(text)) beds = "studio";
    }
    if (budget === null) {
      const amount = "(\\d{1,2},\\d{3}|\\d{3,5}|\\d(?:\\.\\d)?\\s*k)";
      const found =
        text.match(new RegExp(`(?:under|below|max(?:imum)?(?: of)?|up to|budget(?: is| of|:)?|around|about|no more than|less than|at most)\\s*\\$?\\s*${amount}\\b`, "i")) ??
        text.match(new RegExp(`\\$\\s*${amount}\\b`, "i")) ??
        text.match(new RegExp(`\\b${amount}\\s*(?:max\\b|a month|per month|\\/\\s*mo|monthly|or less|or under)`, "i"));
      if (found) {
        const said = found[1].toLowerCase().replace(/,/g, "").replace(/\s/g, "");
        const dollars = said.endsWith("k") ? Math.round(Number(said.slice(0, -1)) * 1000) : Number(said);
        if (Number.isFinite(dollars) && dollars >= 400 && dollars <= 15000) budget = dollars;
      }
    }
  }
  return { beds, budget };
}

/**
 * The robot's list for one renter: communities that fit the rent and bedrooms they gave (one whose rent or size
 * is not on file is kept, not guessed out), the one they asked about first, then paying complexes first. When
 * fewer than three fit, the whole market is used rather than a list of one. Only handles and names come out.
 */
export function robotListFor(wants: DeskWants, communities: readonly DeskCommunity[], size: number = ROBOT_LIST_SIZE): ListPick {
  const beds = bedsWanted(wants.beds);
  const fits = communities.filter((c) => (wants.budget === null || c.rentMin === null || c.rentMin <= wants.budget) && (beds === null || c.bedsMax === null || c.bedsMax >= beds));
  const pool = fits.length >= 3 ? fits : communities;
  const asked = pool.find((c) => c.id === wants.communityId) ?? communities.find((c) => c.id === wants.communityId) ?? null;
  const rest = robotPickList(pool.filter((c) => c.id !== asked?.id), size);
  const handles = [...(asked ? [asked.handle] : []), ...rest].slice(0, Math.max(1, size));
  if (!communities.length) return { handles: [], names: [] };
  const byHandle = new Map(communities.map((c) => [c.handle, c]));
  const picked = handles.map((handle) => byHandle.get(handle)).filter((c): c is DeskCommunity => Boolean(c));
  const paysMoreAlong = (c: DeskCommunity) => !escortOnly(c) && (c.sendPercent ?? 0) > 0 && (c.escortPercent ?? 0) > (c.sendPercent ?? 0);
  return { handles, names: handles.map((handle) => byHandle.get(handle)?.name ?? handle), goAlong: picked.filter((c) => escortOnly(c)).map((c) => c.name), betterAlong: picked.filter(paysMoreAlong).map((c) => c.name) };
}
export { escortOnly };

/* ── what Peter does at the desk ───────────────────────────────────── */

/** The robot gets a conversation back from Peter: it picks up where the conversation stands and waits a day before it writes. */
export function handBack(row: DeskRow, now: Date): DeskChange {
  const stage: RobotStage = row.tourCommunity ? (row.tourAt && row.tourGuestCardSent ? "tour_set" : "tour_wanted") : parsePicks(row.listPicks).length ? "list_sent" : "hello_sent";
  return { stage, nudges: 0, lastOutAt: now, waitingOn: null, nextCheckAt: new Date(now.getTime() + 30 * MINUTE) };
}

/** A time for the tour as Peter typed it. The time said in the text is written here, in Central time, never by the renter's phone. */
export function tourTimeText(at: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(at).replace(/:00 /, " ");
}

/* ── what the Robot tab shows ──────────────────────────────────────── */

const phoneLabel = (e164: string) => e164.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");

export type DeskView = ReturnType<typeof deskView>;
/** One conversation for the Robot tab. Community names only; no pay figure is ever put in here. */
export function deskView(row: DeskRow, lines: readonly DeskSavedLine[], names: ReadonlyMap<string, string>) {
  const picks = parsePicks(row.listPicks);
  return {
    id: row.id, name: row.name, phone: phoneLabel(row.phoneE164), sandbox: row.sandbox, stage: row.stage, stageLabel: ROBOT_STAGE_LABELS[row.stage], paused: row.paused, stopped: Boolean(row.optedOutAt) || row.stage === "stopped",
    waitingOn: row.optedOutAt || row.stage === "stopped" ? "They said stop. Nothing more is written to them." : row.paused ? "You paused this one." : row.waitingOn, nextCheckAt: row.nextCheckAt.toISOString(), startedAt: row.createdAt.toISOString(),
    list: picks.map((handle) => ({ handle, name: names.get(handle) ?? "Removed community" })),
    tour: row.tourCommunity ? { community: row.tourCommunity, escortOnly: row.tourEscortOnly, guestCardSent: row.tourGuestCardSent, when: row.tourWhen } : null,
    needsYou: lines.filter((line) => line.direction === "note" && line.status === "open").length,
    lines: lines.map((line) => ({ id: line.id, direction: line.direction, kind: line.kind, body: line.body, why: line.why, status: line.status, at: line.createdAt.toISOString() })),
  };
}
