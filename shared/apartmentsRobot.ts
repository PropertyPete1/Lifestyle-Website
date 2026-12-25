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
const joinNames = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`);

/**
 * Every text the robot can write. None of them takes a pay figure, so none can leak one. The first text says
 * who it is from and how to stop. Asked if it is a bot, it says plainly that it is automated: it never claims
 * to be a person.
 */
export const robotTexts = {
  hello: (lead: Pick<RobotLead, "name">, voice: RobotVoice = PETER_VOICE) =>
    `Hi ${firstName(lead.name)}, this is ${voice.agentFirstName}'s assistant at ${voice.brokerage}. Thanks for asking about apartments. Want me to text you a short list that fits what you told us? Reply STOP to end.`,
  list: (lead: Pick<RobotLead, "name">, input: { url: string; count: number }) =>
    `${firstName(lead.name)}, here ${input.count === 1 ? "is an apartment" : `are ${input.count} apartments`} picked for you. Tap the heart on the ones you like and I'll set up tours: ${input.url}`,
  nudge: (lead: Pick<RobotLead, "name">, input: { url: string | null }) =>
    input.url ? `Hi ${firstName(lead.name)}, did any of these catch your eye? ${input.url} Tap a heart and I'll set up a tour. Reply STOP to end.` : `Hi ${firstName(lead.name)}, still looking for an apartment? Reply YES and I'll send a short list. Reply STOP to end.`,
  who: (voice: RobotVoice = PETER_VOICE) => `This is ${voice.agentFullName}'s assistant at ${voice.brokerage}. I help with apartment lists and tour times. ${voice.agentFirstName} is a licensed Texas agent and can call you any time. Want that?`,
  bot: (voice: RobotVoice = PETER_VOICE) => `I'm an automated assistant for ${voice.agentFullName} at ${voice.brokerage}. ${voice.agentFirstName} is a real person and reads these. Want him to call you?`,
  callComing: (voice: RobotVoice = PETER_VOICE) => `You got it. ${voice.agentFirstName} will call you soon.`,
  stopped: (voice: RobotVoice = PETER_VOICE) => `You're unsubscribed from ${voice.brokerage} apartment texts. No more messages will be sent. Reply START to get them again.`,
  restarted: (voice: RobotVoice = PETER_VOICE) => `You're back on ${voice.brokerage} apartment texts. Reply STOP to end.`,
  help: (voice: RobotVoice = PETER_VOICE) => `${voice.brokerage} apartment help: this is ${voice.agentFullName}'s assistant. Reply with your question and ${voice.agentFirstName} will answer. Reply STOP to end.`,
  askTourTime: (lead: Pick<RobotLead, "name">, community: string) => `Great choice, ${firstName(lead.name)}. I'm letting ${community} know you're coming with us so you're on their list. What day and time work for a tour?`,
  escortTimes: (lead: Pick<RobotLead, "name">, input: { community: string; times: string[] }, voice: RobotVoice = PETER_VOICE) =>
    input.times.length ? `${firstName(lead.name)}, ${voice.agentFirstName} will take you through ${input.community} himself. Which works: ${joinNames(input.times)}?` : `${firstName(lead.name)}, ${voice.agentFirstName} will take you through ${input.community} himself. He'll text you a couple of times that work.`,
  tourSet: (input: { community: string; when: string }) => `You're set: ${input.community}, ${input.when}. Bring a photo ID. Text me if anything changes.`,
  afterTour: (lead: Pick<RobotLead, "name">, community: string) => `Hi ${firstName(lead.name)}, how did ${community} go? If you liked it I can help with the application. If not, I'll send a few more.`,
  passedToAgent: (voice: RobotVoice = PETER_VOICE) => `Good question. I'm passing that to ${voice.agentFirstName} and he'll text you back.`,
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
  /** The community they want to see, once they said so or tapped a heart. */
  tour: { community: string; escortOnly: boolean; guestCardSent: boolean; when: string | null; at: Date | null } | null;
};

export type RobotAction =
  /** A text to the renter. Always a draft here: the robot's rules cannot send. */
  | { kind: "text"; mode: "draft"; body: string; why: string; counts: boolean }
  /** Something only Peter can do or decide, shown to him in the office. Never a text to anyone from here. */
  | { kind: "tell_peter"; body: string; why: string }
  /** The guest card has to reach the community before a tour is confirmed. The agent sends it from Tools. */
  | { kind: "guest_card"; community: string }
  | { kind: "make_list" }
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
    case "new": return { stage: "hello_sent", actions: [draft(robotTexts.hello(thread.lead, voice), "First hello after the form.")] };
    case "hello_sent":
    case "list_sent": {
      const quiet = hoursSince(thread.lastOutAt, now);
      if (quiet < ROBOT_NUDGE_AFTER_HOURS) return stay("Waiting for their answer.", thread.lastOutAt ? new Date(thread.lastOutAt.getTime() + ROBOT_NUDGE_AFTER_HOURS * HOUR) : null);
      if (thread.lastInAt && thread.lastOutAt && thread.lastInAt > thread.lastOutAt) return stay("They wrote last; their text is being read.");
      if (thread.nudges >= ROBOT_MAX_NUDGES) return { stage: "with_peter", actions: [{ kind: "tell_peter", body: `${thread.lead.name} has not answered after ${ROBOT_MAX_NUDGES} nudges. The robot has stopped texting them.`, why: "No answer." }] };
      return { stage: thread.stage, actions: [draft(robotTexts.nudge(thread.lead, { url: thread.stage === "list_sent" ? thread.listUrl : null }), "A nudge after a day of silence.")] };
    }
    case "tour_wanted": {
      const tour = thread.tour;
      if (!tour) return stay("No community picked yet.");
      if (tour.escortOnly) return stay(`${voice.agentFirstName} is taking them himself; waiting on a time.`);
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
export function robotOnReply(thread: RobotThread, text: string, openTimes: string[] = [], voice: RobotVoice = PETER_VOICE): RobotStep {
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
  switch (intent) {
    case "start": return { stage: thread.stage, actions: [answer(robotTexts.restarted(voice), "They sent START.")] };
    case "help": return { stage: thread.stage, actions: [answer(robotTexts.help(voice), "They asked for help.")] };
    case "bot": return { stage: thread.stage, actions: [answer(robotTexts.bot(voice), "They asked if it is a person. It says it is automated.")] };
    case "who": return { stage: thread.stage, actions: [answer(robotTexts.who(voice), "They asked who this is.")] };
    case "call": return { stage: "with_peter", actions: [answer(robotTexts.callComing(voice), "They asked for a call."), { kind: "tell_peter", body: `${thread.lead.name} asked for a call.`, why: "Call them." }] };
    case "yes":
      if (thread.stage === "hello_sent" || thread.stage === "new") return { stage: "list_sent", actions: [{ kind: "make_list" }] };
      return toPeter("They said yes to something the robot cannot be sure of.");
    case "tour": {
      const tour = thread.tour;
      if (!tour) return toPeter("They want a tour but have not picked a community.");
      if (tour.escortOnly) return { stage: "tour_wanted", actions: [answer(robotTexts.escortTimes(thread.lead, { community: tour.community, times: openTimes.slice(0, 3) }, voice), "This community pays only when the agent goes along."), { kind: "tell_peter", body: `${thread.lead.name} wants to tour ${tour.community}. It pays only if you go with them.${openTimes.length ? ` Times offered: ${openTimes.slice(0, 3).join("; ")}.` : " No open times were found; text them a time."}`, why: "Escort only." }] };
      return { stage: "tour_wanted", actions: [answer(robotTexts.askTourTime(thread.lead, tour.community), "They want a tour."), ...(tour.guestCardSent ? [] : [{ kind: "guest_card" as const, community: tour.community }])] };
    }
    case "no": return toPeter("They said no. A person should decide what to say next.");
    default: return toPeter("The robot did not understand this text.");
  }
}
