import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "./apartments";
import { centralToday } from "./apartmentsPayReport";
import { tourTalkSoFar, tourTimeText } from "./apartmentsRobotTourTime";
import {
  NOTHING_KNOWN, ROBOT_LIST_SIZE, ROBOT_MAX_STARTS_PER_DAY, conversationSoFar, escortOnly, mergeKnown, readWants, robotPickList, robotTexts, withinRobotHours,
  type RobotCandidate, type RobotKnown, type RobotLead, type RobotStage, type RobotStep, type RobotThread, type TalkLine,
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
export type DeskLead = Pick<RobotLead, "consentText" | "source" | "subscriberId" | "needs" | "askedAbout"> & {
  /** What the form itself asked: the robot does not ask again for what they already gave. */
  form?: { moveInDate: string | null; budget: number | null; beds: string | null; areas: string | null } | null;
};

/** What the form said, as the rules know it. A move date more than about seven months out is "far out". */
export function knownFromForm(form: DeskLead["form"], now: Date): RobotKnown {
  if (!form) return NOTHING_KNOWN;
  const date = form.moveInDate && /^\d{4}-\d{2}-\d{2}/.test(form.moveInDate) ? new Date(`${form.moveInDate.slice(0, 10)}T12:00:00Z`) : null;
  const move = date && !Number.isNaN(date.getTime()) ? form.moveInDate!.slice(0, 10) : null;
  return {
    move, farOut: Boolean(move && date && date.getTime() - now.getTime() > 210 * 24 * HOUR),
    beds: form.beds?.trim() || null, baths: null, area: form.areas?.trim() || null, budget: form.budget && form.budget > 0 ? form.budget : null,
    credit: null, creditRough: false, lease: null, leaseIssue: false,
  };
}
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

/** What they have told us: the form's answers, with what they said in their own texts (newest first) on top. */
export function knownOf(lead: DeskLead, lines: readonly TalkLine[], now: Date): RobotKnown {
  return mergeKnown(knownFromForm(lead.form, now), conversationSoFar(lines).known);
}

/** The conversation as the rules see it. */
export function toRobotThread(row: DeskRow, lead: DeskLead, lines: readonly DeskSavedLine[], now: Date): RobotThread {
  const picks = parsePicks(row.listPicks);
  return {
    lead: { name: row.name, phoneE164: row.phoneE164, consentText: lead.consentText, source: lead.source, subscriberId: lead.subscriberId, optedOutAt: row.optedOutAt, needs: lead.needs ?? [], askedAbout: lead.askedAbout ?? null },
    stage: row.stage, lastOutAt: row.lastOutAt, lastInAt: row.lastInAt, nudges: row.nudges, startsToday: startsToday(lines, now),
    listUrl: picks.length ? ROBOT_PRACTICE_LINK : null, listCount: picks.length,
    known: knownOf(lead, lines, now),
    asked: conversationSoFar(lines).asked,
    tour: row.tourCommunity ? { community: row.tourCommunity, escortOnly: row.tourEscortOnly, guestCardSent: row.tourGuestCardSent, when: row.tourWhen, at: row.tourAt } : null,
    tourTalk: row.tourCommunity ? tourTalkSoFar(lines) : undefined,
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
export type ListPick = { handles: string[]; names: string[]; goAlong?: string[]; betterAlong?: string[]; /** True when the list was narrowed by something they said (for a size or a rent: only when at least one place on it has that on file). */ fits?: boolean; /** How many on the list have the size and rent they gave on file. */ confirmed?: number; /** What it was built from, in plain words, for Peter. */ summary?: string };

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
        const first = parsePicks(row.listPicks).length === 0;
        lines.push({ direction: "out", kind: "text", body: robotTexts.list({ name: row.name }, { url: ROBOT_PRACTICE_LINK, count: list.handles.length, fits: Boolean(list.fits) }), why: `${list.summary ? `Built from what they said: ${list.summary}.` : "They did not say what they want, so this is the robot's best pick."} Paying complexes first: ${list.names.join(", ")}.`, status: "practice", counts: false });
        // Right after their first list: how it works and how Peter is paid, so the expectation is set before a tour.
        if (first) lines.push({ direction: "out", kind: "text", body: robotTexts.howItWorks(), why: "How it works, right after their first list: free to them, the complex pays Peter, his name on the application, and the movers or cleaning.", status: "practice", counts: false });
        wroteText = true;
        lines.push({ direction: "note", kind: "tell_peter", body: listNoteForPeter(row.name, list), why: "A list went out: who needs you along, and the guest cards.", status: "open", counts: false });
      } else {
        stage = "with_peter";
        lines.push({ direction: "note", kind: "tell_peter", body: `${row.name} is ready for a list, but the robot found no live community to put on it. Send them one by hand.`, why: "Nothing to put on a list.", status: "open", counts: false });
      }
    } else if (action.kind === "tour_time") { change.tourAt = action.at; change.tourWhen = action.when; }
    else if (action.kind === "wait") wait = { why: action.why, until: action.until };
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

export type DeskCommunity = RobotCandidate & { id: number; rentMin: number | null; bedsMax: number | null; /** The floor plans on file (bedrooms and lowest rent only): what makes a size or a rent "confirmed". */ plans?: ReadonlyArray<{ beds: number; rentMin: number | null }>; city?: string | null; zip?: string | null; areaLabel?: string | null; lat?: number | null; lng?: number | null };
export type DeskWants = { communityId: number | null; budget: number | null; beds: string | null; /** Their own words about where they want to be. */ area?: string | null; /** For Peter's eyes only: baths and timing, which the list cannot filter on. */ baths?: string | null; move?: string | null; farOut?: boolean };

const bedsWanted = (beds: string | null): number | null => {
  if (!beds) return null;
  if (/studio/i.test(beds)) return 0;
  const found = beds.match(/\d/);
  return found ? Number(found[0]) : null;
};

/**
 * What a renter said they want, read out of their own texts, newest first (the reader itself is
 * `readWants` in ./apartmentsRobot.ts). Kept under this name for the list picker.
 */
export function wantsFromWords(texts: readonly string[]): { beds: string | null; budget: number | null } {
  const known = readWants(texts);
  return { beds: known.beds, budget: known.budget };
}

/* ── where they want to be ─────────────────────────────────────────── */

/** The middle of each main city, for "north side", "downtown" and the like. */
const CITY_CENTERS: Record<string, { lat: number; lng: number }> = {
  "san antonio": { lat: 29.4246, lng: -98.4951 }, austin: { lat: 30.2672, lng: -97.7431 }, "new braunfels": { lat: 29.703, lng: -98.1245 },
  dallas: { lat: 32.7767, lng: -96.797 }, "fort worth": { lat: 32.7555, lng: -97.3308 }, houston: { lat: 29.7604, lng: -95.3698 },
};
type Side = "north" | "south" | "east" | "west" | "northwest" | "northeast" | "southwest" | "southeast" | "central";
const plainWords = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
const sideSaid = (words: string): Side | null => {
  const found = words.match(/ (north ?west|north ?east|south ?west|south ?east|north|south|east|west|downtown|central|midtown) /);
  if (!found) return null;
  const said = found[1].replace(" ", "");
  return said === "downtown" || said === "midtown" ? "central" : (said as Side);
};
/** Words that are never a neighborhood: without these a phrase like "bed in" could match a community's name. */
const AREA_STOP = new Set(["bed", "beds", "bedroom", "bedrooms", "bath", "baths", "bathroom", "bathrooms", "under", "about", "around", "month", "months", "week", "weeks", "moving", "move", "looking", "need", "want", "would", "like", "please", "apartment", "apartments", "place", "places", "rent", "budget", "max", "the", "and", "for", "with", "near", "close", "side", "area", "town", "that", "this", "next", "soon", "have", "from", "into", "something", "anything", "anywhere"]);

/**
 * Which communities are where they said they want to be: a zip code, a city on our own list, a side of town
 * (worked out from the map pin), or a neighborhood named in a community's own name or area label ("Stone Oak",
 * "Medical Center"). Returns null when they did not say where in a way that can be matched; nothing is guessed.
 */
export function inTheirArea(areaText: string | null | undefined, communities: readonly DeskCommunity[]): DeskCommunity[] | null {
  const words = plainWords(areaText ?? "");
  if (!words.trim()) return null;
  const tests: ((c: DeskCommunity) => boolean)[] = [];
  const zip = words.match(/ (7\d{4}) /);
  if (zip) tests.push((c) => (c.zip ?? "").startsWith(zip[1]));
  // The city most of this market's communities are in is the market itself, so naming it narrows nothing.
  const counts = new Map<string, number>();
  for (const c of communities) { const city = (c.city ?? "").trim().toLowerCase(); if (city) counts.set(city, (counts.get(city) ?? 0) + 1); }
  const main = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const cities = Array.from(counts.keys()).filter((city) => city !== main && words.includes(` ${city} `));
  if (cities.length) tests.push((c) => cities.includes((c.city ?? "").trim().toLowerCase()));
  const side = sideSaid(words);
  const center = main ? CITY_CENTERS[main] : undefined;
  if (side && center && !cities.length) {
    const near = 0.035; // about 2.5 miles: closer than this to the middle is not a "side"
    tests.push((c) => {
      if (c.lat === null || c.lng === null || c.lat === undefined || c.lng === undefined) return false;
      const up = c.lat - center.lat; const right = c.lng - center.lng;
      if (side === "central") return Math.abs(up) < 0.05 && Math.abs(right) < 0.05;
      const north = up > near; const south = up < -near; const east = right > near; const west = right < -near;
      return side === "north" ? north : side === "south" ? south : side === "east" ? east : side === "west" ? west
        : side === "northwest" ? up > near / 2 && right < -near / 2 : side === "northeast" ? up > near / 2 && right > near / 2
          : side === "southwest" ? up < -near / 2 && right < -near / 2 : up < -near / 2 && right > near / 2;
    });
  }
  // A neighborhood by name: two words in a row from their text that are also in the community's name or area label.
  const list = words.trim().split(" ");
  const pairs: string[] = [];
  for (let index = 0; index < list.length - 1; index += 1) {
    const [one, two] = [list[index], list[index + 1]];
    if (one.length >= 3 && two.length >= 3 && !AREA_STOP.has(one) && !AREA_STOP.has(two) && !/^\d+$/.test(one) && !/^\d+$/.test(two) && `${one} ${two}` !== main) pairs.push(` ${one} ${two} `);
  }
  if (pairs.length) tests.push((c) => { const label = plainWords(`${c.areaLabel ?? ""} ${c.name}`); return pairs.some((pair) => label.includes(pair)); });
  if (!tests.length) return null;
  return communities.filter((c) => tests.some((test) => test(c)));
}

/**
 * Whether a community is CONFIRMED for the size and rent a renter gave, by the same rule as the renter's page
 * (`confirmedFor` in ./apartments.ts): a floor plan of that size or bigger is on file (with a rent inside the budget
 * when they gave one); with a budget alone, a rent on file inside it. A place kept on the list because nothing is
 * on file about it is not confirmed.
 */
export function deskConfirmed(community: Pick<DeskCommunity, "rentMin" | "plans">, beds: number | null, budget: number | null): boolean {
  const plans = community.plans ?? [];
  if (beds !== null) return plans.some((plan) => plan.beds >= beds && (budget === null || (plan.rentMin !== null && plan.rentMin > 0 && plan.rentMin <= budget)));
  if (budget !== null) return (community.rentMin !== null && community.rentMin <= budget) || plans.some((plan) => plan.rentMin !== null && plan.rentMin > 0 && plan.rentMin <= budget);
  return false;
}

/**
 * The robot's list for one renter: communities that fit the rent and bedrooms they gave (one whose rent or size
 * is not on file is kept, not guessed out), the one they asked about first, then paying complexes first. When
 * fewer than three fit, the whole market is used rather than a list of one. Only handles and names come out.
 */
export function robotListFor(wants: DeskWants, communities: readonly DeskCommunity[], size: number = ROBOT_LIST_SIZE): ListPick {
  if (!communities.length) return { handles: [], names: [] };
  const beds = bedsWanted(wants.beds);
  const sized = wants.budget !== null || beds !== null;
  const bySize = communities.filter((c) => (wants.budget === null || c.rentMin === null || c.rentMin <= wants.budget) && (beds === null || c.bedsMax === null || c.bedsMax >= beds));
  const byArea = inTheirArea(wants.area, communities);
  const both = byArea ? bySize.filter((c) => byArea.includes(c)) : null;
  // The narrowest group that still makes a real list (three or more): where AND size, then size, then where, then everything.
  let pool: readonly DeskCommunity[] = communities;
  let used: ("where" | "size")[] = [];
  if (both && both.length >= 3) { pool = both; used = sized ? ["where", "size"] : ["where"]; }
  else if (sized && bySize.length >= 3) { pool = bySize; used = ["size"]; }
  else if (byArea && byArea.length >= 3) { pool = byArea; used = ["where"]; }
  const asked = pool.find((c) => c.id === wants.communityId) ?? communities.find((c) => c.id === wants.communityId) ?? null;
  const rest = robotPickList(pool.filter((c) => c.id !== asked?.id), size);
  const handles = [...(asked ? [asked.handle] : []), ...rest].slice(0, Math.max(1, size));
  const byHandle = new Map(communities.map((c) => [c.handle, c]));
  const picked = handles.map((handle) => byHandle.get(handle)).filter((c): c is DeskCommunity => Boolean(c));
  const paysMoreAlong = (c: DeskCommunity) => !escortOnly(c) && (c.sendPercent ?? 0) > 0 && (c.escortPercent ?? 0) > (c.sendPercent ?? 0);
  // How many on the list are confirmed for the size and rent they gave. The rest were kept because nothing is on file, not because they fit.
  const onFile = sized ? picked.filter((c) => deskConfirmed(c, beds, wants.budget)).length : 0;
  const sizeWords = [beds !== null ? "size" : null, wants.budget !== null ? "rent" : null].filter(Boolean).join(" and ");
  // For Peter: what they said, and what the list could and could not be narrowed by.
  const said = [
    wants.beds ? (/studio/i.test(wants.beds) ? "studio" : `${wants.beds.replace(/[^0-9]/g, "").slice(0, 1) || wants.beds} bed`) : null,
    wants.baths ? `${wants.baths} bath (not on file, so not filtered)` : null,
    wants.budget !== null ? `up to ${wants.budget.toLocaleString("en-US")} a month` : null,
    wants.area ? `where: "${wants.area.slice(0, 80)}"${used.includes("where") ? "" : " (could not be matched to a part of town, so not filtered)"}` : null,
    wants.move ? `moving: ${wants.move}${wants.farOut ? " (far out, low priority)" : ""}` : null,
    sized && picked.length ? (onFile === picked.length ? `that ${sizeWords} is on file for all ${picked.length}` : `that ${sizeWords} is on file for ${onFile} of ${picked.length} (not confirmed for the rest: check before you promise one)`) : null,
  ].filter((part): part is string => Boolean(part));
  return {
    handles, names: handles.map((handle) => byHandle.get(handle)?.name ?? handle),
    goAlong: picked.filter((c) => escortOnly(c)).map((c) => c.name), betterAlong: picked.filter(paysMoreAlong).map((c) => c.name),
    // "Based on what you told me" is said only when it is true: narrowed by where they want to be, or by a size or rent that is on file for at least one place on the list.
    fits: used.includes("where") || (used.includes("size") && onFile > 0), confirmed: onFile, summary: said.join("; "),
  };
}
export { escortOnly };

/* ── what Peter does at the desk ───────────────────────────────────── */

/** The robot gets a conversation back from Peter: it picks up where the conversation stands and waits a day before it writes. */
export function handBack(row: DeskRow, now: Date): DeskChange {
  const stage: RobotStage = row.tourCommunity ? (row.tourAt && row.tourGuestCardSent ? "tour_set" : "tour_wanted") : parsePicks(row.listPicks).length ? "list_sent" : "hello_sent";
  return { stage, nudges: 0, lastOutAt: now, waitingOn: null, nextCheckAt: new Date(now.getTime() + 30 * MINUTE) };
}

/** A time for the tour as it is said in a text, in Central time, never by the renter's phone. (It lives with the tour-time reader.) */
export { tourTimeText };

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
