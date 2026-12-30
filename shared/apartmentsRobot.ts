/**
 * The texting robot's rules (started Dec 24, 2026). Peter, Dec 23: an "apartment locating robot" that texts
 * renters from his cell number, sends lists with the paying complexes first, registers the client with a guest
 * card before any tour, tells him when a complex pays only if he goes along (with his open times), and follows
 * up after the tour. Only people who filled in the form; STOP is honored; it says it is his assistant if asked.
 *
 * THIS FILE CANNOT SEND ANYTHING. It only decides: who may be texted, what a reply means, and what the next
 * step is. Every text it writes is a DRAFT (`mode: "draft"`). Nothing in the site sends a robot text yet, and
 * the first real text needs Peter's own go in chat (docs/apartments-texting-robot.md).
 *
 * Pure functions, tested in server/apartmentsRobot.test.ts with made-up people. No pay figure can appear in a
 * text: the functions that write texts are never handed one.
 */

import { NO_TOUR_TALK, TOUR_OPEN_WHY, TOUR_SOONEST_MS, inOfficeHours, pickOffered, readTourTime, tourAskedWhy, tourTimeText, type TourTalk } from "./apartmentsRobotTourTime";

/** Robot texts go out only between these hours, Central time. */
export const ROBOT_HOURS = { from: 9, until: 20 } as const;
/** The most texts the robot starts to one person in a day (answers to their own texts are not counted), and the most nudges after silence. */
export const ROBOT_MAX_STARTS_PER_DAY = 3;
export const ROBOT_MAX_NUDGES = 2;
/** How long it waits on silence before a nudge, and how long after a tour before the follow-up. */
export const ROBOT_NUDGE_AFTER_HOURS = 24;
export const ROBOT_FOLLOW_UP_AFTER_HOURS = 20;
/** The most communities on a list it sends. */
export const ROBOT_LIST_SIZE = 5;
const HOUR = 60 * 60 * 1000;

/* ── who may be texted ─────────────────────────────────────────────── */

export type RobotLead = {
  name: string;
  phoneE164: string | null;
  /** The consent line they agreed to when they filled in the form. No line, no text. */
  consentText: string | null;
  /** What they marked under "Need a second chance?" (plain words like "broken lease"). Empty for most. */
  needs?: readonly string[];
  /** The community they asked about on the form, by name, when they asked about one. */
  askedAbout?: string | null;
  /** How we got them. Only someone who filled in one of our own forms is ever texted. */
  source: "form" | "typed_in" | "crm" | "other";
  /** A lead that belongs to an outside agent's office is never the robot's. */
  subscriberId: number | null;
  /** They said stop. Set once; the robot never clears it. */
  optedOutAt: Date | string | null;
};

/** Whether the robot may text this person at all, with the reason in plain words when it may not. */
export function robotMayText(lead: RobotLead): { ok: true } | { ok: false; why: string } {
  if (lead.optedOutAt) return { ok: false, why: "They said stop." };
  if (lead.subscriberId !== null) return { ok: false, why: "This lead belongs to an outside agent's office." };
  if (lead.source !== "form") return { ok: false, why: "They did not fill in the form themselves." };
  if (!lead.consentText || !/text/i.test(lead.consentText)) return { ok: false, why: "There is no agreement to be texted on file." };
  if (!lead.phoneE164 || !/^\+1\d{10}$/.test(lead.phoneE164)) return { ok: false, why: "There is no US mobile number on file." };
  return { ok: true };
}

/** The hour of the day in Central time (0 to 23). */
export function centralHour(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", hourCycle: "h23" }).format(now));
}
/** True when a robot text may go out now. */
export const withinRobotHours = (now: Date) => { const hour = centralHour(now); return hour >= ROBOT_HOURS.from && hour < ROBOT_HOURS.until; };

/* ── what they said they want ──────────────────────────────────────── */

/**
 * What a renter has told us so far, from the form and from their own texts. Peter, Dec 28 2026: the robot has a
 * real conversation first. It asks how soon they are moving, then beds, baths, where they want to be and their
 * budget, and only then sends a list built from the answers. `area` is their own words, kept for the list.
 */
export type RobotKnown = {
  move: string | null; farOut: boolean; beds: string | null; baths: string | null; area: string | null; budget: number | null;
  /** Their own words about their credit, and whether those words mean a person should pick their places. */
  credit: string | null; creditRough: boolean;
  /** Their own words about broken leases or evictions, and whether there is one (or the answer was not a clear no). */
  lease: string | null; leaseIssue: boolean;
};
export const NOTHING_KNOWN: RobotKnown = { move: null, farOut: false, beds: null, baths: null, area: null, budget: null, credit: null, creditRough: false, lease: null, leaseIssue: false };

const BED_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4 };
const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const MOVE_SOON = new RegExp(`\\b(asap|a\\.s\\.a\\.p|right away|immediately|right now|now|this (?:week|weekend|month)|next (?:week|month)|end of (?:the |this |next )?month|(?:first|1st|beginning|start|middle|end) of (?:${MONTHS}|the year|next month)|in (?:a|an|one|two|three|four|five|six|a couple(?: of)?|a few|\\d{1,2}) (?:days?|weeks?|months?)|\\d{1,2} (?:days?|weeks?|months?)|(?:a|one|two|three|a couple(?: of)?|a few) (?:weeks?|months?)|(?:in|by|around|early|mid|late|before|after|until|till|for|of) (?:${MONTHS})\\.?(?: \\d{1,2}(?:st|nd|rd|th)?)?|(?:${MONTHS})\\.? \\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?|(?:this |next )?(?:spring|summer|fall|winter)|(?:when|once) my lease (?:is up|ends)|lease (?:is up|ends)(?: in [a-z0-9 ]{1,20})?|soon|within (?:a|the|\\d{1,2}) (?:week|month|weeks|months))\\b`, "i");
const MOVE_FAR = /\b(next year|(?:in )?(?:a|one|1|two|2|three|3|a couple(?: of)?|a few|\d{1,2}) (?:years?|yrs?)|a year or (?:two|so)|not (?:for|until) (?:a|another) (?:year|while)|just (?:looking|browsing|curious)|no rush|not sure when|someday|eventually)\b/i;
const AREA_SAID = /\b(north ?west|north ?east|south ?west|south ?east|north|south|east|west|downtown|central|midtown|near|close to|by the|side of town|inside (?:loop )?\d{3,4}|outside (?:loop )?\d{3,4}|7\d{4})\b/i;
/** Cities a renter is likely to name. Only used to tell that they said where; the list itself matches against the communities' own cities. */
const CITY_SAID = /\b(san antonio|austin|new braunfels|san marcos|schertz|cibolo|live oak|universal city|selma|helotes|boerne|leon valley|alamo heights|stone oak|medical center|alamo ranch|seguin|kyle|buda|round rock|pflugerville|cedar park|leander|georgetown|hutto|lakeway|bee cave|dallas|fort worth|plano|frisco|arlington|irving|houston|katy|the woodlands|sugar land|pearland)\b/i;

/**
 * Reads what a renter wants out of their own texts, newest first: "2 bed", "two bedroom", "studio", "2 bath",
 * "under 1500", "$1,400", "1.5k max", "north side", "near the medical center", "next month", "in 3 weeks",
 * "next year". Only a plain, unmistakable phrase counts; anything else stays null and is asked for.
 */
export function readWants(texts: readonly (string | null | undefined)[]): RobotKnown {
  const known: RobotKnown = { ...NOTHING_KNOWN };
  for (const raw of texts) {
    const text = String(raw ?? "").slice(0, 1000);
    if (!text.trim()) continue;
    if (known.beds === null) {
      const digit = text.match(/\b([1-4])\s*-?\s*(?:bed(?:room)?s?|br|bd|bdrm)\b/i);
      const word = text.match(/\b(one|two|three|four)\s*-?\s*(?:bed(?:room)?s?)\b/i);
      if (digit) known.beds = digit[1];
      else if (word) known.beds = String(BED_WORDS[word[1].toLowerCase()]);
      else if (/\bstudio\b/i.test(text)) known.beds = "studio";
    }
    if (known.baths === null) {
      const digit = text.match(/\b([1-4](?:\.5)?)\s*-?\s*(?:bath(?:room)?s?|ba)\b/i);
      const word = text.match(/\b(one|two|three|four)\s*-?\s*(?:bath(?:room)?s?)\b/i);
      if (digit) known.baths = digit[1];
      else if (word) known.baths = String(BED_WORDS[word[1].toLowerCase()]);
    }
    if (known.budget === null) {
      const amount = "(\\d{1,2},\\d{3}|\\d{3,5}|\\d(?:\\.\\d)?\\s*k)";
      const found =
        text.match(new RegExp(`(?:under|below|max(?:imum)?(?: of| is| rent)?|up to|budget(?: is| of|:)?|around|about|no more than|less than|at most)\\s*\\$?\\s*${amount}\\b`, "i")) ??
        text.match(new RegExp(`\\$\\s*${amount}\\b`, "i")) ??
        text.match(new RegExp(`\\b${amount}\\s*(?:max\\b|a month|per month|\\/\\s*mo|monthly|or less|or under)`, "i"));
      if (found) {
        const said = found[1].toLowerCase().replace(/,/g, "").replace(/\s/g, "");
        const dollars = said.endsWith("k") ? Math.round(Number(said.slice(0, -1)) * 1000) : Number(said);
        if (Number.isFinite(dollars) && dollars >= 400 && dollars <= 15000) known.budget = dollars;
      }
    }
    if (known.area === null && (AREA_SAID.test(text) || CITY_SAID.test(text))) known.area = text.replace(/\s+/g, " ").trim().slice(0, 200);
    if (known.move === null) {
      const far = text.match(MOVE_FAR);
      const months = text.match(/\b(\d{1,2}) months?\b/i);
      const soon = text.match(MOVE_SOON) ?? text.trim().match(new RegExp(`^(?:${MONTHS})\\.?$`, "i"));
      if (far) { known.move = far[0].toLowerCase(); known.farOut = true; }
      else if (soon) { known.move = soon[0].toLowerCase(); known.farOut = Boolean(months && Number(months[1]) >= 7); }
    }
  }
  return known;
}

/** What is known, with anything already on file kept and what `newer` says put on top. */
export function mergeKnown(older: RobotKnown | null | undefined, newer: RobotKnown): RobotKnown {
  const base = older ?? NOTHING_KNOWN;
  return {
    move: newer.move ?? base.move, farOut: newer.move !== null ? newer.farOut : base.farOut, beds: newer.beds ?? base.beds, baths: newer.baths ?? base.baths, area: newer.area ?? base.area, budget: newer.budget ?? base.budget,
    credit: newer.credit ?? base.credit, creditRough: newer.credit !== null ? newer.creditRough : base.creditRough,
    lease: newer.lease ?? base.lease, leaseIssue: newer.lease !== null ? newer.leaseIssue : base.leaseIssue,
  };
}

/**
 * The questions, in the order Peter asks them, ONE TO A TEXT. Peter, Dec 29 2026: "how their credit is and if they
 * have any broken leases... Just one question at a time. Don't send a paragraph with a bunch of questions to
 * somebody. Make it look normal." Beds and baths are one question, the way a person asks it.
 */
export type AskPart = "move" | "beds" | "area" | "budget" | "credit" | "lease";
export const ASK_ORDER: readonly AskPart[] = ["move", "beds", "area", "budget", "credit", "lease"];
export const ASK_TEXT: Record<AskPart, string> = {
  move: "How soon are you looking to move?",
  beds: "How many beds and baths do you need?",
  area: "What part of town do you want to be in?",
  budget: "What's the most you want to spend on rent a month?",
  credit: "How's your credit, roughly?",
  lease: "Any broken leases or evictions I should know about?",
};
const hasAnswer = (known: RobotKnown, part: AskPart): boolean =>
  part === "move" ? known.move !== null : part === "beds" ? known.beds !== null : part === "area" ? known.area !== null : part === "budget" ? known.budget !== null : part === "credit" ? known.credit !== null : known.lease !== null;
/** Everything not known yet, in asking order. */
export function missingWants(known: RobotKnown): AskPart[] {
  return ASK_ORDER.filter((part) => !hasAnswer(known, part));
}
/** The next question: the first piece not known and not asked yet. Each is asked once, so an answer the robot cannot read never loops. */
export function nextAsk(known: RobotKnown, asked: readonly AskPart[]): AskPart | null {
  return ASK_ORDER.find((part) => !hasAnswer(known, part) && !asked.includes(part)) ?? null;
}
/** True when what they said about credit or past leases means a person picks their places, not the robot. */
export const needsPerson = (known: RobotKnown): boolean => known.creditRough || known.leaseIssue;

/** The start of the "why" on every text that asks one of the questions. The desk reads it back so each is asked once. */
export const ASKED_WANTS_WHY = "Asked what they want";
export const askedWhy = (part: AskPart, more = ""): string => `${ASKED_WANTS_WHY}: ${part}.${more ? ` ${more}` : ""}`;
/** Which question(s) a saved text asked, from its "why". Older texts asked several at once, or asked "move" in the hello. */
export function askedPartsOf(why: string | null | undefined): AskPart[] {
  const text = String(why ?? "");
  if (text.startsWith("First hello after the form. It asks how soon")) return ["move"];
  if (text.startsWith(`${ASKED_WANTS_WHY} in the first hello`)) return ["beds", "area", "budget"];
  if (!text.startsWith(`${ASKED_WANTS_WHY}:`)) return [];
  const listed = text.slice(ASKED_WANTS_WHY.length + 1).split(".")[0].split(",").map((part) => part.trim());
  return ASK_ORDER.filter((part) => listed.includes(part));
}

const ASKS_BACK = /^\s*(do|does|did|is|are|can|could|will|would|what|what's|whats|where|why|which|who|how)\b/i;
const CREDIT_ROUGH = /\b(bad|poor|low|rough|terrible|awful|horrible|trash|shot|not (?:so |very |that |too |really )?(?:good|great|the best)|no credit|none|don'?t have (?:any |much )?credit|working on it|rebuilding|needs? work|could be better|below average)\b/i;
const LEASE_CLEAN = /^(no|nope|nah|none|never|n|nothing|zero|0|not (?:that i know(?: of)?|any|one)|no i (?:don'?t|do not|haven'?t)|i (?:don'?t|do not|haven'?t)|clean)\b/i;
const NO_LEASE_ISSUE = /\b(?:no|never|zero|without|not any|don'?t have (?:any )?|haven'?t had (?:any )?)\s*(?:prior |past |previous )?(?:evictions?|broken leases?)(?:\s*(?:or|and|,)\s*(?:evictions?|broken leases?))?|\bnever (?:been )?evicted\b|\bnever broken? a lease\b|\bclean rental history\b/gi;
const GOOD_CREDIT = /\b(?:good|great|excellent|decent|fair|ok|okay|fine|solid|average) credit\b|\bcredit(?: score)?(?: is|'s)? (?:pretty |really |very )?(?:good|great|excellent|decent|fair|ok|okay|fine|solid)\b/i;
const LEASE_SAID = /\b(evict\w*|broken lease|broke (?:a|my|the) lease|owe (?:an? |my )?(?:apartment|complex|landlord))\b/i;

/**
 * Reads one of their texts as the answer to the question that was just asked. On top of the plain phrases
 * `readWants` knows, a short answer counts in context: "2" or "2/2" after the beds question, "1500" after the
 * budget question, "the Rim" after the area question, "decent" after the credit question, "no" after the lease
 * question. A question back from them is never taken as an answer.
 */
export function readAnswer(asked: AskPart | null, raw: string | null | undefined): RobotKnown {
  const text = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const said = readWants([text]);
  if (!text) return said;
  const lower = text.toLowerCase();
  // Said without being asked: "good credit, no evictions" settles both; "I have an eviction" settles one.
  const afterNo = lower.replace(NO_LEASE_ISSUE, " ");
  if (LEASE_SAID.test(afterNo)) { said.lease = text; said.leaseIssue = true; }
  else if (afterNo !== lower) { said.lease = text; said.leaseIssue = false; }
  if (/\b(bad|poor|low|no|terrible) credit\b/i.test(lower)) { said.credit = text; said.creditRough = true; }
  else if (GOOD_CREDIT.test(lower)) { said.credit = text; said.creditRough = false; }
  if (!asked || text.includes("?")) return said;
  const nothingRead = said.move === null && said.beds === null && said.baths === null && said.area === null && said.budget === null && said.credit === null && said.lease === null;
  const plainYesNo = /^(yes|yeah|yep|yup|sure|ok|okay|y|no|nope|nah|n|yes please|no thanks)[.! ]*$/i.test(lower);
  const freeWords = nothingRead && !plainYesNo && !ASKS_BACK.test(lower);
  switch (asked) {
    case "move":
      if (freeWords) { said.move = lower.slice(0, 80); said.farOut = false; }
      break;
    case "beds":
      // "2/2" after the beds question is two beds and two baths, not the second of February.
      if (said.move !== null && /^\d\s*\/\s*\d(?:\.5)?$/.test(said.move)) { said.move = null; said.farOut = false; }
      if (said.beds === null) {
        const found = (lower.match(/\bstudio\b|\b(?:one|two|three|four)\b|\d+(?:\.5)?/g) ?? []).map((item) => (item in BED_WORDS ? String(BED_WORDS[item]) : item));
        const beds = found[0];
        if (beds === "studio" || (beds && /^[1-4]$/.test(beds))) {
          said.beds = beds;
          if (said.baths === null && found[1] && /^[1-4](?:\.5)?$/.test(found[1])) said.baths = found[1];
        }
      }
      break;
    case "area":
      if (freeWords) said.area = text.slice(0, 200);
      break;
    case "budget":
      if (said.budget === null) {
        const found = lower.match(/(\d{1,2},\d{3}|\d{3,5}|\d(?:\.\d)?\s*k)\b/);
        if (found) {
          const digits = found[1].replace(/,/g, "").replace(/\s/g, "");
          const dollars = digits.endsWith("k") ? Math.round(Number(digits.slice(0, -1)) * 1000) : Number(digits);
          if (Number.isFinite(dollars) && dollars >= 400 && dollars <= 15000) said.budget = dollars;
        }
      }
      break;
    case "credit":
      // A number in a credit answer is a score, never a rent budget ("around 700").
      said.budget = null;
      if (said.credit === null && !ASKS_BACK.test(lower)) {
        const score = lower.match(/\b([3-8]\d{2})\b/);
        said.credit = text;
        said.creditRough = CREDIT_ROUGH.test(lower) || Boolean(score && Number(score[1]) < 620);
      }
      break;
    case "lease":
      if (said.lease === null && !ASKS_BACK.test(lower)) {
        said.lease = text;
        said.leaseIssue = !LEASE_CLEAN.test(lower) || /\b(but|except|just one|only one)\b/i.test(lower);
      }
      break;
  }
  return said;
}

/** A saved line of a conversation, as much of it as the reading below needs. */
export type TalkLine = { direction: string; kind: string; body: string; why?: string | null; status?: string | null };
/**
 * What the conversation itself has settled, oldest line first: what they told us (each of their texts read as the
 * answer to the question before it) and which questions have already been written. The form's answers are not in here.
 */
export function conversationSoFar(lines: readonly TalkLine[]): { known: RobotKnown; asked: AskPart[] } {
  let known: RobotKnown = NOTHING_KNOWN;
  const asked: AskPart[] = [];
  let last: AskPart | null = null;
  for (const line of lines) {
    if (line.kind !== "text") continue;
    if (line.direction === "out") {
      if (line.status === "dropped") continue;
      const parts = askedPartsOf(line.why);
      for (const part of parts) if (!asked.includes(part)) asked.push(part);
      if (parts.length) last = parts[parts.length - 1];
    } else if (line.direction === "in") {
      known = mergeKnown(known, readAnswer(last, line.body));
    }
  }
  return { known, asked };
}

/* ── what a reply means ────────────────────────────────────────────── */

export type ReplyIntent = "stop" | "start" | "help" | "bot" | "who" | "call" | "tour" | "yes" | "no" | "other";

const squash = (text: string) => text.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
const STOP_WORDS = new Set(["stop", "stopall", "stop all", "unsubscribe", "cancel", "end", "quit", "revoke", "optout", "opt out", "remove", "remove me"]);
const STOP_PHRASES = /\b(stop|quit) (texting|messaging|contacting|sending|calling)\b|\b(do not|don't|dont) (text|message|contact)\b|\b(remove|take) me (off|from)\b|\bleave me alone\b|\bwrong (number|person)\b|\bunsubscribe\b|\bno more (texts|messages)\b|\bplease stop\b|\bstop (it|now|please|this)\b|^(i'm |im |i am )?not interested( anymore| any more| thanks| thank you)?$/;

/**
 * Reads one text from a renter. Stop is looked for first and read widely: any plain way of saying "no more"
 * counts, because missing one costs far more than stopping for someone who did not quite mean it. Anything the
 * rules do not understand is "other", which goes to Peter rather than getting a guess for an answer.
 */
export function readReply(text: string): ReplyIntent {
  const words = squash(text);
  if (!words) return "other";
  if (STOP_WORDS.has(words) || STOP_PHRASES.test(words)) return "stop";
  if (words === "start" || words === "unstop" || words === "subscribe") return "start";
  if (words === "help" || words === "info") return "help";
  if (/\b(bot|robot|ai|automated|auto reply|real person|human|chatgpt)\b/.test(words)) return "bot";
  if (/\bwho (is|s) this\b|\bwho's this\b|\bwho are you\b|\bwho am i (talking|texting)\b|\bwhat company\b/.test(words)) return "who";
  if (/\bcall me\b|\bcan (you|we|i|someone) (call|talk)\b|\bgive me a call\b|\bphone call\b/.test(words)) return "call";
  if (/\b(tour|touring|visit|showing|see (it|them|this|that|the place)|look at (it|them)|come by|walk through|view (it|them))\b/.test(words)) return "tour";
  if (/^(yes|yeah|yep|yup|sure|ok|okay|please|sounds good|that works|yes please|y)\b/.test(words)) return "yes";
  if (/^(no|nope|nah|not now|not yet|no thanks|no thank you|n)\b/.test(words)) return "no";
  return "other";
}

/* ── what it says ──────────────────────────────────────────────────── */

export type RobotVoice = {
  /** Whose assistant it is: "Peter". */
  agentFirstName: string;
  agentFullName: string;
  brokerage: string;
};
export const PETER_VOICE: RobotVoice = { agentFirstName: "Peter", agentFullName: "Peter Allen", brokerage: "Lifestyle Design Realty" };

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there";
/** "Got your request about The Oaks." when they asked about one place on the form; the plain line otherwise. */
const gotRequest = (lead: { askedAbout?: string | null }) => (lead.askedAbout?.trim() ? `Got your request about ${lead.askedAbout.trim().slice(0, 60)}.` : "Got your apartment request.");
const joinNames = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`);

/**
 * Every text the robot can write. None of them takes a pay figure, so none can leak one.
 *
 * The voice (Peter, Dec 28, 2026: "acts like me"): the texts go from his own phone, so they read the way he
 * texts. Short, plain, first person, one thought a text, no "Dear", no pile of questions. The first text says
 * who it is from.
 *
 * PETER, Dec 28 2026, after the first real text reached his phone: "Don't say reply, stop, and opt out. This is
 * supposed to be a personal text going out." So NO text the robot sends says "Reply STOP", "opt out" or
 * "unsubscribed". What does not change: a renter who says stop (in any of the ways `saysStop` knows) is never
 * texted again, at any stage and at any hour. The form they filled in already tells them they can reply stop.
 *
 * THE LINE THAT STAYS: asked whether it is a bot or a real person, it says plainly that it is an automated
 * assistant (`bot`). No text here says or hints "I'm a real person", and none may be added that does.
 */
export const robotTexts = {
  /** The first text. It opens a conversation with the first thing Peter asks: how soon they are moving. */
  hello: (lead: Pick<RobotLead, "name" | "askedAbout">, voice: RobotVoice = PETER_VOICE) =>
    `Hi ${firstName(lead.name)}, it's ${voice.agentFirstName} with ${voice.brokerage}. ${gotRequest(lead)} How soon are you looking to move?`,
  /** The first text when the form already said when they move: it goes straight to what they are looking for. */
  helloWants: (lead: Pick<RobotLead, "name" | "askedAbout">, part: AskPart, voice: RobotVoice = PETER_VOICE) =>
    `Hi ${firstName(lead.name)}, it's ${voice.agentFirstName} with ${voice.brokerage}. ${gotRequest(lead)} ${part === "credit" || part === "lease" ? "Quick question so I only send places that'll approve you. " : ""}${ASK_TEXT[part]}`,
  /** The first text when the form already said everything: the list follows it. */
  helloList: (lead: Pick<RobotLead, "name" | "askedAbout">, voice: RobotVoice = PETER_VOICE) =>
    `Hi ${firstName(lead.name)}, it's ${voice.agentFirstName} with ${voice.brokerage}. ${gotRequest(lead)} Pulling a few for you now.`,
  /** The next question, one to a text, each with the short word a person would put in front of it. */
  ask: (part: AskPart, known: Pick<RobotKnown, "farOut" | "credit">) => {
    const lead = part === "beds" ? (known.farOut ? "No rush then." : "Perfect.")
      : part === "area" ? "Got it."
        : part === "budget" ? "Okay."
          : part === "credit" ? "Sounds good. Last couple so I only send places that'll approve you."
            : part === "lease" ? (known.credit === null ? "Sounds good. One more so I only send places that'll approve you." : "Thanks.")
              : "Got it.";
    return `${lead} ${ASK_TEXT[part]}`;
  },
  /** After a rough-credit or broken-lease answer: no list from the robot. A person picks places that will take them. */
  secondChance: (_voice: RobotVoice = PETER_VOICE) => `Got it, appreciate you being upfront. Give me a little bit to pull the places that'll work with that and I'll text you.`,
  /**
   * How it works, sent right after their first list (Peter, Dec 28 2026: "people need to know how we get paid...
   * so they build trust"): free to them, the complex pays him, his name goes on the application, and that is
   * what pays for the movers or the cleaning. The 2 hours and the "marked on your list" keep it to what is offered.
   */
  howItWorks: (voice: RobotVoice = PETER_VOICE) =>
    `Quick heads up on how this works. My help is free to you. The apartment pays me when you lease, so tell them ${voice.agentFullName} with ${voice.brokerage} sent you and put my name as your referral on the application.\n\nThat's what lets me cover your free movers or cleaning (2 hours) at the places marked on your list.`,
  /** The hello for someone who marked a second-chance need: no list is offered, a person picks their places. */
  helloNeeds: (lead: Pick<RobotLead, "name">, voice: RobotVoice = PETER_VOICE) =>
    `Hi ${firstName(lead.name)}, it's ${voice.agentFirstName} with ${voice.brokerage}. Got your apartment request. I'll pull the places that fit your situation and text you shortly.`,
  /** The list. The link sits on its own line (Peter: "space it out", not a sentence mixed in with a link). */
  list: (lead: Pick<RobotLead, "name">, input: { url: string; count: number; fits?: boolean }) =>
    `${firstName(lead.name)}, here ${input.count === 1 ? "is one" : `are ${input.count}`} ${input.fits ? "I'd look at based on what you told me" : "I'd look at"}:\n\n${input.url}\n\nTell me which ${input.count === 1 ? "you like and I'll confirm pricing and set up a tour" : "ones you like and I'll confirm pricing and set up the tours"}.`,
  nudge: (lead: Pick<RobotLead, "name">, input: { url: string | null; pending?: AskPart | null }) =>
    input.url ? `Hey ${firstName(lead.name)}, any of these catch your eye?\n\n${input.url}`
      : `Hey ${firstName(lead.name)}, still looking for a place? ${ASK_TEXT[input.pending ?? "move"]}`,
  /** Said in person or on the phone: who sent them. ("How it works" carries the same ask after the first list.) */
  referral: (voice: RobotVoice = PETER_VOICE) => `If you call or visit one, tell them ${voice.agentFullName} with ${voice.brokerage} sent you.`,
  who: (voice: RobotVoice = PETER_VOICE) => `It's ${voice.agentFullName} with ${voice.brokerage}. I'm a licensed Texas agent and I help with apartments and tours. Want me to call you?`,
  bot: (voice: RobotVoice = PETER_VOICE) => `I'm an automated assistant for ${voice.agentFullName} at ${voice.brokerage}. ${voice.agentFirstName} is a real person and reads these. Want him to call you?`,
  callComing: (_voice: RobotVoice = PETER_VOICE) => `You got it. I'll call you soon.`,
  stopped: (_voice: RobotVoice = PETER_VOICE) => `Got it, I won't text you again. Take care.`,
  restarted: (_voice: RobotVoice = PETER_VOICE) => `Sounds good, I'll keep you posted.`,
  help: (voice: RobotVoice = PETER_VOICE) => `It's ${voice.agentFullName} with ${voice.brokerage}. Text me your question and I'll get you an answer.`,
  askTourTime: (lead: Pick<RobotLead, "name">, community: string) => `Good pick, ${firstName(lead.name)}. I'll let ${community} know you're coming through me. On the application, put my name where it asks who referred you. What day and time work for a tour?`,
  escortTimes: (lead: Pick<RobotLead, "name">, input: { community: string; times: string[] }, _voice: RobotVoice = PETER_VOICE) =>
    input.times.length ? `${firstName(lead.name)}, I'll take you through ${input.community} myself. Which works: ${joinNames(input.times)}?` : `${firstName(lead.name)}, I'll take you through ${input.community} myself. I'll text you a couple of times that work.`,
  /** They gave a day and no time (or a time and no day): the one missing half is asked for, once. */
  askTourClock: (dayLabel: string) => `What time ${dayLabel}?`,
  askTourDay: () => `What day works for you?`,
  /** They picked a time and the guest card is not out yet: heard, and confirmed once the community knows they are coming through Peter. */
  tourHeard: (input: { community: string; when: string }) => `Got it, ${input.when}. Let me get you registered with ${input.community} and I'll confirm.`,
  /** They picked a time a person has to look at first (Peter goes along, a Sunday, an early or late start, very soon). */
  tourCheck: (input: { when: string }) => `Got it, ${input.when}. Let me make sure that works and I'll confirm.`,
  tourSet: (input: { community: string; when: string }) => `You're set: ${input.community}, ${input.when}. Bring a photo ID. Text me if anything changes.`,
  afterTour: (lead: Pick<RobotLead, "name">, community: string) => `Hey ${firstName(lead.name)}, how did ${community} go? If you liked it I can help with the application. If not I'll send a few more.`,
  passedToAgent: (_voice: RobotVoice = PETER_VOICE) => `Good question. Let me check and I'll text you back.`,
} as const;

/* ── which communities go on a list ────────────────────────────────── */

export type RobotCandidate = { handle: string; name: string; /** What it pays when the client is sent. Stays on the server. */ sendPercent: number | null; /** What it pays only when the agent goes along. */ escortPercent: number | null; flat: number | null; paysLocators: "yes" | "no" | "call_back" | null; hasPhotos: boolean };

/** True when a community pays only if the agent goes with the client: Peter is told, and he takes them himself. */
export const escortOnly = (pay: Pick<RobotCandidate, "sendPercent" | "escortPercent" | "flat">) => (pay.escortPercent ?? 0) > 0 && !((pay.sendPercent ?? 0) > 0) && !((pay.flat ?? 0) > 0);
const pays = (c: RobotCandidate) => c.paysLocators !== "no" && ((c.sendPercent ?? 0) > 0 || (c.escortPercent ?? 0) > 0 || (c.flat ?? 0) > 0);

/**
 * The communities for a robot's list, in order: paying ones first (best send pay first), then the rest, photos
 * before no photos. A community marked as not paying goes last but is not hidden: renters see every complex.
 * Only handles come out, never a number.
 */
export function robotPickList(candidates: readonly RobotCandidate[], size: number = ROBOT_LIST_SIZE): string[] {
  const score = (c: RobotCandidate) => (pays(c) ? Math.max(c.sendPercent ?? 0, (c.flat ?? 0) > 0 ? 1 : 0, (c.escortPercent ?? 0) > 0 ? 0.5 : 0) : c.paysLocators === "no" ? -2 : -1);
  return candidates.map((c, index) => ({ c, index })).sort((a, b) => score(b.c) - score(a.c) || Number(b.c.hasPhotos) - Number(a.c.hasPhotos) || a.index - b.index).slice(0, Math.max(1, size)).map((entry) => entry.c.handle);
}

/* ── the next step ─────────────────────────────────────────────────── */

export const ROBOT_STAGES = ["new", "hello_sent", "list_sent", "tour_wanted", "tour_set", "followed_up", "with_peter", "stopped"] as const;
export type RobotStage = (typeof ROBOT_STAGES)[number];

export type RobotThread = {
  lead: RobotLead;
  stage: RobotStage;
  /** The robot's last text and their last text. */
  lastOutAt: Date | null;
  lastInAt: Date | null;
  nudges: number;
  /** Texts the robot started today (Central). */
  startsToday: number;
  listUrl: string | null;
  listCount: number;
  /** What they have told us so far, from the form and their texts. Left out = nothing yet. */
  known?: RobotKnown;
  /** The questions already written to them, in order, so each is asked once. The last one is what their next text answers. */
  asked?: readonly AskPart[];
  /** The community they want to see, once they said so or tapped a heart. */
  tour: { community: string; escortOnly: boolean; guestCardSent: boolean; when: string | null; at: Date | null } | null;
  /** What the talk about the tour's day and time has settled so far (shared/apartmentsRobotTourTime.ts). Left out = nothing yet. */
  tourTalk?: TourTalk;
};

export type RobotAction =
  /** A text to the renter. Always a draft here: the robot's rules cannot send. */
  | { kind: "text"; mode: "draft"; body: string; why: string; counts: boolean }
  /** Something only Peter can do or decide, shown to him in the office. Never a text to anyone from here. */
  | { kind: "tell_peter"; body: string; why: string }
  /** The guest card has to reach the community before a tour is confirmed. The agent sends it from Tools. */
  | { kind: "guest_card"; community: string }
  | { kind: "make_list" }
  /** The day and time the renter picked for their tour, read from their own text. `when` is how it is said, in Central time. */
  | { kind: "tour_time"; at: Date; when: string }
  | { kind: "wait"; why: string; until: Date | null };

export type RobotStep = { stage: RobotStage; actions: RobotAction[]; optOut?: boolean; optIn?: boolean };
const draft = (body: string, why: string, counts = true): RobotAction => ({ kind: "text", mode: "draft", body, why, counts });
const hoursSince = (then: Date | null, now: Date) => (then ? (now.getTime() - then.getTime()) / HOUR : Infinity);

/**
 * What the robot does on its own for one conversation, right now. It never texts someone it may not, never
 * outside its hours, never more than its daily count, and never confirms a tour before the guest card is out.
 */
export function robotNextStep(thread: RobotThread, now: Date, voice: RobotVoice = PETER_VOICE): RobotStep {
  const stay = (why: string, until: Date | null = null): RobotStep => ({ stage: thread.stage, actions: [{ kind: "wait", why, until }] });
  if (thread.stage === "stopped") return stay("They said stop.");
  const may = robotMayText(thread.lead);
  if (!may.ok) return stay(may.why);
  if (thread.stage === "with_peter") return stay(`${voice.agentFirstName} has this one.`);
  if (!withinRobotHours(now)) return stay(`Outside texting hours (${ROBOT_HOURS.from} AM to ${ROBOT_HOURS.until - 12} PM Central).`);
  if (thread.startsToday >= ROBOT_MAX_STARTS_PER_DAY) return stay("Enough texts for one day.");

  switch (thread.stage) {
    case "new": {
      // A second-chance need (broken lease, eviction, record, credit): the robot never sends such a renter a list of
      // places that may turn them down. It says hello and hands them to a person, who picks places that will take them.
      const needs = (thread.lead.needs ?? []).filter(Boolean);
      if (needs.length) return { stage: "with_peter", actions: [
        draft(robotTexts.helloNeeds(thread.lead, voice), "First hello after the form. They marked a second-chance need, so no list is offered."),
        { kind: "tell_peter", body: `${thread.lead.name} marked: ${needs.join(", ")}. The robot said hello and sent no list. Pick places that will take them and text them yourself.`, why: "Second-chance lead: a person picks the places." },
      ] };
      // The conversation Peter has: when are you moving, then what are you looking for, then the list.
      const known = thread.known ?? NOTHING_KNOWN;
      const first = nextAsk(known, []);
      if (first === "move") return { stage: "hello_sent", actions: [draft(robotTexts.hello(thread.lead, voice), askedWhy("move", "First hello after the form."))] };
      if (first) return { stage: "hello_sent", actions: [draft(robotTexts.helloWants(thread.lead, first, voice), askedWhy(first, "First hello after the form; the form already answered what comes before it."))] };
      return { stage: "list_sent", actions: [draft(robotTexts.helloList(thread.lead, voice), "First hello after the form. The form already said everything, so the list follows."), { kind: "make_list" }] };
    }
    case "hello_sent":
    case "list_sent": {
      const quiet = hoursSince(thread.lastOutAt, now);
      if (quiet < ROBOT_NUDGE_AFTER_HOURS) return stay("Waiting for their answer.", thread.lastOutAt ? new Date(thread.lastOutAt.getTime() + ROBOT_NUDGE_AFTER_HOURS * HOUR) : null);
      if (thread.lastInAt && thread.lastOutAt && thread.lastInAt > thread.lastOutAt) return stay("They wrote last; their text is being read.");
      if (thread.nudges >= ROBOT_MAX_NUDGES) return { stage: "with_peter", actions: [{ kind: "tell_peter", body: `${thread.lead.name} has not answered after ${ROBOT_MAX_NUDGES} nudges. The robot has stopped texting them.`, why: "No answer." }] };
      return { stage: thread.stage, actions: [draft(robotTexts.nudge(thread.lead, { url: thread.stage === "list_sent" ? thread.listUrl : null, pending: thread.asked?.length ? thread.asked[thread.asked.length - 1] : "move" }), "A nudge after a day of silence.")] };
    }
    case "tour_wanted": {
      const tour = thread.tour;
      if (!tour) return stay("No community picked yet.");
      if (tour.escortOnly) return stay(`${voice.agentFirstName} is taking them himself; waiting on a time.`);
      // A time that came and went while the guest card was not out is never confirmed after the fact.
      if (tour.at && tour.at.getTime() <= now.getTime()) return stay("The time they picked has passed. Set a new one, or text them.");
      if (!tour.guestCardSent) return { stage: "tour_wanted", actions: [{ kind: "guest_card", community: tour.community }, { kind: "wait", why: "The guest card goes to the community before a tour is confirmed.", until: null }] };
      if (tour.when) return { stage: "tour_set", actions: [draft(robotTexts.tourSet({ community: tour.community, when: tour.when }), "Guest card is out and a time is picked.")] };
      return stay("Waiting for the day and time they want.");
    }
    case "tour_set": {
      const tour = thread.tour;
      if (!tour?.at) return stay("No tour time on file.");
      const after = new Date(tour.at.getTime() + ROBOT_FOLLOW_UP_AFTER_HOURS * HOUR);
      if (now < after) return stay("The follow-up goes out the day after the tour.", after);
      return { stage: "followed_up", actions: [draft(robotTexts.afterTour(thread.lead, tour.community), "The day after the tour.")] };
    }
    case "followed_up": return stay("Followed up; waiting for their answer.");
  }
  return stay("Nothing to do.");
}

/**
 * What the robot does when the renter texts. Stop always wins, at any stage, at any hour, and its confirmation
 * is the last text they get. A question it does not understand goes to Peter with one holding line.
 */
export function robotOnReply(thread: RobotThread, text: string, openTimes: string[] = [], voice: RobotVoice = PETER_VOICE, now: Date | null = null): RobotStep {
  const intent = readReply(text);
  const answer = (body: string, why: string) => draft(body, why, false);
  if (intent === "stop") return { stage: "stopped", optOut: true, actions: [answer(robotTexts.stopped(voice), "They said stop. This is the last text.")] };
  if (thread.stage === "stopped" || thread.lead.optedOutAt) {
    // Only their own START brings them back; anything else gets no answer at all.
    return intent === "start" ? { stage: "hello_sent", optIn: true, actions: [answer(robotTexts.restarted(voice), "They asked to start again.")] } : { stage: "stopped", actions: [{ kind: "wait", why: "They said stop. No answer is sent.", until: null }] };
  }
  const may = robotMayText(thread.lead);
  if (!may.ok) return { stage: thread.stage, actions: [{ kind: "tell_peter", body: `${thread.lead.name} texted: "${text.trim().slice(0, 300)}". The robot may not answer: ${may.why}`, why: may.why }] };
  const toPeter = (why: string): RobotStep => ({ stage: "with_peter", actions: [answer(robotTexts.passedToAgent(voice), why), { kind: "tell_peter", body: `${thread.lead.name} texted: "${text.trim().slice(0, 300)}"`, why }] });
  if (thread.stage === "with_peter") return { stage: "with_peter", actions: [{ kind: "tell_peter", body: `${thread.lead.name} texted: "${text.trim().slice(0, 300)}"`, why: `${voice.agentFirstName} has this one.` }] };
  // Before a list has gone, what they write is an answer to the robot's question (when, then what they want).
  // A question of their own that says nothing about what they want goes to Peter rather than getting a guess.
  if ((thread.stage === "hello_sent" || thread.stage === "new") && (intent === "yes" || intent === "no" || intent === "other" || intent === "tour")) {
    // One question at a time: their text answers the last question written, and the next one follows it.
    const asked = thread.asked?.length ? thread.asked : (["move"] as const);
    const last = asked[asked.length - 1];
    const said = readAnswer(last, text);
    const saidSomething = said.move !== null || said.beds !== null || said.baths !== null || said.area !== null || said.budget !== null || said.credit !== null || said.lease !== null;
    const asks = text.includes("?") || /^\s*(do|does|did|is|are|can|could|will|would|what|what's|where|why|which|who|how|any)\b/i.test(text);
    if (asks && !saidSomething) return toPeter("They asked something the robot cannot answer.");
    if (intent === "no" && !saidSomething) return toPeter("They said no. A person should decide what to say next.");
    const known = mergeKnown(thread.known, said);
    const next = nextAsk(known, asked);
    if (next) return { stage: "hello_sent", actions: [answer(robotTexts.ask(next, known), askedWhy(next, known.move && next === "beds" ? `Moving: ${known.move}${known.farOut ? " (far out, low priority)" : ""}.` : ""))] };
    if (needsPerson(known)) {
      const wants = [known.beds ? `${known.beds === "studio" ? "studio" : `${known.beds} bed`}${known.baths ? ` ${known.baths} bath` : ""}` : null, known.area ? `where: ${known.area}` : null, known.budget ? `up to $${known.budget.toLocaleString("en-US")}` : null, known.move ? `moving: ${known.move}` : null].filter(Boolean).join("; ");
      return { stage: "with_peter", actions: [
        answer(robotTexts.secondChance(voice), "Their credit or lease answer means a person picks their places. No list is sent."),
        { kind: "tell_peter", body: `${thread.lead.name} said about credit: "${known.credit ?? "not asked"}". Broken leases or evictions: "${known.lease ?? "not asked"}".${wants ? ` Wants: ${wants}.` : ""} The robot sent no list. Pick places that will take them and text them yourself.`, why: "Second-chance lead: a person picks the places." },
      ] };
    }
    return { stage: "list_sent", actions: [{ kind: "make_list" }] };
  }
  // They picked a community to see: a day and a time in their text is the answer to "what day and time work".
  if (now && thread.tour && (thread.stage === "tour_wanted" || thread.stage === "list_sent") && (intent === "other" || intent === "yes" || intent === "tour")) {
    const step = tourTimeStep(thread, text, now, voice);
    if (step) return step;
  }
  // "Thanks!" or "ok" once a tour is being set up or is set: nothing to answer, and the conversation stays the robot's.
  if (now && thread.tour && (thread.stage === "tour_wanted" || thread.stage === "tour_set") && (intent === "other" || intent === "yes") && isJustThanks(text)) {
    const after = thread.stage === "tour_set" && thread.tour.at ? new Date(thread.tour.at.getTime() + ROBOT_FOLLOW_UP_AFTER_HOURS * HOUR) : null;
    return { stage: thread.stage, actions: [{ kind: "wait", why: "They said thanks. Nothing to answer.", until: after }] };
  }
  switch (intent) {
    case "start": return { stage: thread.stage, actions: [answer(robotTexts.restarted(voice), "They sent START.")] };
    case "help": return { stage: thread.stage, actions: [answer(robotTexts.help(voice), "They asked for help.")] };
    case "bot": return { stage: thread.stage, actions: [answer(robotTexts.bot(voice), "They asked if it is a person. It says it is automated.")] };
    case "who": return { stage: thread.stage, actions: [answer(robotTexts.who(voice), "They asked who this is.")] };
    case "call": return { stage: "with_peter", actions: [answer(robotTexts.callComing(voice), "They asked for a call."), { kind: "tell_peter", body: `${thread.lead.name} asked for a call.`, why: "Call them." }] };
    case "yes": return toPeter("They said yes to something the robot cannot be sure of.");
    case "tour": {
      const tour = thread.tour;
      if (!tour) return toPeter("They want a tour but have not picked a community.");
      if (tour.escortOnly) return { stage: "tour_wanted", actions: [answer(robotTexts.escortTimes(thread.lead, { community: tour.community, times: openTimes.slice(0, 3) }, voice), TOUR_OPEN_WHY.escort), { kind: "tell_peter", body: `${thread.lead.name} wants to tour ${tour.community}. It pays only if you go with them.${openTimes.length ? ` Times offered: ${openTimes.slice(0, 3).join("; ")}.` : " No open times were found; text them a time."}`, why: "Escort only." }] };
      return { stage: "tour_wanted", actions: [answer(robotTexts.askTourTime(thread.lead, tour.community), TOUR_OPEN_WHY.self), ...(tour.guestCardSent ? [] : [{ kind: "guest_card" as const, community: tour.community }])] };
    }
    case "no": return toPeter("They said no. A person should decide what to say next.");
    default: return toPeter("The robot did not understand this text.");
  }
}

const THANKS_WORDS = new Set(["ok", "okay", "k", "kk", "thanks", "thank", "you", "thx", "ty", "so", "much", "sounds", "good", "great", "perfect", "awesome", "cool", "got", "it", "will", "do", "see", "then", "there", "yes", "yep", "yeah", "sure", "alright", "appreciate", "that", "works", "bet", "peter"]);
/** True for a text that only says thanks or ok: a few plain words, no question, nothing to act on. */
export function isJustThanks(text: string): boolean {
  if (text.includes("?")) return false;
  const words = squash(text).split(" ").filter(Boolean);
  // No words at all: a thumbs-up or a heart.
  if (!words.length) return text.trim().length > 0 && text.trim().length <= 12;
  return words.length <= 6 && words.every((word) => THANKS_WORDS.has(word));
}

/**
 * Their text while a tour is being set up, read for a day and a time (queue item 23, Dec 30 2026). Null when the
 * text holds no plain answer; the rules above then treat it as they always did (a person reads it).
 *
 * A plain time at a place they tour on their own is taken as the tour time: "You're set" follows at once when the
 * guest card is out, and otherwise as soon as it is. The rule that no tour is confirmed before the guest card is
 * out does not move. A time is never confirmed by the robot when Peter has to be there (his calendar is his), when
 * the words could mean another day, when it is under two hours away, or outside the hours a leasing office is
 * likely open: the renter is told it is being checked and Peter gets the time in a note. Each missing half (the
 * day or the time) is asked for once. No pay figure is read or written here.
 */
function tourTimeStep(thread: RobotThread, text: string, now: Date, voice: RobotVoice): RobotStep | null {
  const tour = thread.tour;
  if (!tour) return null;
  const answer = (body: string, why: string) => draft(body, why, false);
  const talk = thread.tourTalk ?? NO_TOUR_TALK;
  const expecting = talk.asked.length ? talk.asked[talk.asked.length - 1] : null;
  const read = readTourTime(text, now, { have: talk, expecting });
  if (read.kind === "none" || read.kind === "unclear") return null;
  // Before "what day and time work" has reached them, only a whole answer (a day AND a time) is taken as one.
  if (thread.stage !== "tour_wanted" && read.kind !== "set") return null;
  const name = thread.lead.name;
  const asks = text.includes("?");
  if (read.kind === "day" || read.kind === "time") {
    // "Saturday works" when Saturday at 11 AM was one of the times offered: that offer is their answer.
    const offer = tour.escortOnly ? pickOffered(read, talk.offered) : null;
    if (offer && offer.getTime() > now.getTime()) {
      const when = tourTimeText(offer);
      return { stage: "tour_wanted", actions: [
        answer(robotTexts.tourCheck({ when }), "They picked one of the times offered. Peter goes along, so he confirms it."),
        { kind: "tell_peter", body: `${name} picked ${when} to tour ${tour.community} with you. Set that as the tour time here to keep it, or text them another time.`, why: "Escort only: the time is yours to confirm." },
      ] };
    }
    // A question of their own ("what time do they close Saturday?") is not an answer.
    if (asks) return null;
    const missing = read.kind === "day" ? "time" : "day";
    if (talk.asked.includes(missing)) return null;
    return { stage: "tour_wanted", actions: [answer(read.kind === "day" ? robotTexts.askTourClock(read.label) : robotTexts.askTourDay(), tourAskedWhy(missing))] };
  }
  // More in the text than a day and a time ("Saturday at 2, do they take big dogs?"): a person reads all of it.
  if (read.extra > (asks ? 1 : 3)) return null;
  const { at, when } = read;
  const check = tour.escortOnly ? "It pays only if you go with them, so the time is yours to confirm."
    : !read.sure ? "Their words could mean another day, so check which one they mean."
      : at.getTime() - now.getTime() < TOUR_SOONEST_MS ? "That is less than two hours away."
        : !inOfficeHours(at) ? "That is outside the usual leasing office hours (Monday to Saturday, 10 AM to 5 PM), so check the office is open then."
          : null;
  if (check) return { stage: "tour_wanted", actions: [
    answer(robotTexts.tourCheck({ when }), "They picked a time a person has to look at first."),
    { kind: "tell_peter", body: `${name} asked to tour ${tour.community} ${when}. ${check} Set the tour time here to confirm it, or text them another time.`, why: "A tour time to check." },
  ] };
  if (tour.guestCardSent) return { stage: "tour_set", actions: [
    { kind: "tour_time", at, when },
    answer(robotTexts.tourSet({ community: tour.community, when }), "They picked the time and the guest card is out."),
    { kind: "tell_peter", body: `${name} is touring ${tour.community} ${when}. They picked the time and the robot confirmed it. If it does not work, set another time here and text them.`, why: "A tour was set." },
  ] };
  return { stage: "tour_wanted", actions: [
    { kind: "tour_time", at, when },
    answer(robotTexts.tourHeard({ community: tour.community, when }), "They picked the time. The guest card goes out before the tour is confirmed."),
    { kind: "guest_card", community: tour.community },
    { kind: "tell_peter", body: `${name} picked ${when} to tour ${tour.community}. The robot confirms it to them once the guest card is out. If the time does not work, set another one here.`, why: "A tour time was picked." },
  ] };
}
