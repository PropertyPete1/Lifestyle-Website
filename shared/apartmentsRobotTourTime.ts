/**
 * The texting robot reads a tour day and time out of a renter's own text (Dec 30, 2026; queue item 23).
 *
 * Before this, the robot asked "What day and time work for a tour?" and could not read the answer: "Saturday at
 * 2" went to Peter as a text it did not understand, and he typed the time in by hand. Peter, Dec 30: finish
 * everything that is still manual.
 *
 * Pure functions. Nothing here can send, and nothing here knows a renter. A day or a time counts only when it is
 * said plainly; two days, two times, a range or "next Saturday" (which means two different days to different
 * people) are never guessed at: the robot's rules hand those to Peter. Every time is Central time.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const ZONE = "America/Chicago";

export type TourClock = { hour: number; minute: number };
/** What earlier texts of the same tour talk already settled: a day ("2027-01-02") or a time, never both (both is a set time). */
export type TourHave = { day: string | null; time: TourClock | null };
export type TourRead =
  /** The text says nothing about a day or a time. */
  | { kind: "none" }
  /** It talks about days or times, but not one plain answer (two days, a range, a time that has passed). */
  | { kind: "unclear" }
  /** A day and no time. `label` is how the day is said back ("Saturday", "tomorrow", "Jan 3"). */
  | { kind: "day"; day: string; label: string }
  /** A time and no day. */
  | { kind: "time"; time: TourClock }
  /** A day and a time. `sure` is false when the words could mean another day; `extra` counts the other words in the text. */
  | { kind: "set"; at: Date; when: string; sure: boolean; extra: number };

/* ── Central time ──────────────────────────────────────────────────── */

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MONTH_KEYS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function centralParts(at: Date): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" }).formatToParts(at);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return { year: Number(part("year")), month: Number(part("month")), day: Number(part("day")), hour: Number(part("hour")), minute: Number(part("minute")), weekday: WEEKDAYS.indexOf(part("weekday").toLowerCase().slice(0, 3) as (typeof WEEKDAYS)[number]) };
}
const dayKey = (year: number, month: number, day: number) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
const keyParts = (key: string) => { const [year, month, day] = key.split("-").map(Number); return { year, month, day }; };
/** A calendar day moved by whole days. Days are counted on the calendar, so a clock change never shifts one. */
const addDays = (key: string, days: number) => { const { year, month, day } = keyParts(key); const moved = new Date(Date.UTC(year, month - 1, day + days)); return dayKey(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate()); };
const weekdayOf = (key: string) => { const { year, month, day } = keyParts(key); return new Date(Date.UTC(year, month - 1, day)).getUTCDay(); };
const realDay = (year: number, month: number, day: number) => { const made = new Date(Date.UTC(year, month - 1, day)); return made.getUTCFullYear() === year && made.getUTCMonth() === month - 1 && made.getUTCDate() === day; };
/** Today's calendar day in Central time. */
export const centralDayKey = (now: Date) => { const parts = centralParts(now); return dayKey(parts.year, parts.month, parts.day); };

/** The moment a Central wall-clock time happens. */
export function centralMoment(key: string, clock: TourClock): Date {
  const { year, month, day } = keyParts(key);
  const wanted = Date.UTC(year, month - 1, day, clock.hour, clock.minute);
  let at = wanted;
  // Twice is enough: the second pass settles the two days a year the clocks change.
  for (let pass = 0; pass < 2; pass += 1) {
    const seen = centralParts(new Date(at));
    at += wanted - Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
  }
  return new Date(at);
}

/** A tour time as it is said in a text: "Saturday, Jan 2 at 2 PM". Always Central, never the renter's phone's zone. */
export function tourTimeText(at: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: ZONE, weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(at).replace(/:00 /, " ");
}

/* ── reading ───────────────────────────────────────────────────────── */

const WEEKDAY_WORD = "sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?";
const MONTH_WORD = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NUMBER_WORD = Object.keys(NUMBER_WORDS).join("|");
/** Words that carry nothing but the day and time around them. Anything else left in a text is counted as "extra". */
const FILLER = new Set([
  "i", "im", "i'm", "we", "me", "my", "us", "you", "it", "is", "be", "are", "am", "at", "on", "in", "the", "a", "an", "and", "or", "to", "for", "of", "by", "if", "so", "do", "does", "did",
  "can", "could", "would", "will", "should", "works", "work", "working", "good", "great", "fine", "ok", "okay", "yes", "yeah", "yep", "sure", "please", "thanks", "thank", "that", "this", "then", "there", "about", "around", "like", "say",
  "maybe", "probably", "how", "what", "let's", "lets", "come", "go", "see", "tour", "touring", "visit", "stop", "swing", "free", "available", "best", "better", "perfect", "sounds", "day", "time", "pm", "am", "ish", "o'clock",
  "oclock", "morning", "afternoon", "evening", "night", "after", "any", "anytime", "have", "off", "get", "make", "want", "need", "love", "just", "really", "hey", "hi", "peter", "cool", "awesome", "with", "me.", "possible", "has", "had", "been", "was",
]);

type Found = { day: string | null; label: string; days: number; time: TourClock | null; times: number; sure: boolean; unclear: boolean; extra: number };

function findDayAndTime(raw: string, now: Date, expecting: "day" | "time" | null): Found {
  const today = centralDayKey(now);
  let rest = ` ${String(raw ?? "").toLowerCase().replace(/[’‘]/g, "'").replace(/[,!;()?]/g, " ").replace(/\.(?=\s|$)/g, " ").replace(/\s+/g, " ").trim().slice(0, 300)} `;
  const days = new Map<string, string>();
  let sure = true;
  let unclear = false;
  let sameWeekdayAsToday = false;
  const take = (pattern: RegExp, use: (match: RegExpExecArray) => void) => {
    rest = rest.replace(pattern, (...args) => { use(args.slice(0, -2) as unknown as RegExpExecArray); return " "; });
  };

  // A date: "1/3", "1/3/27", "Jan 3", "January 3rd", "the 3rd of January".
  const dated = (month: number, day: number, year: number | null) => {
    const base = keyParts(today);
    let pick = year ?? base.year;
    if (year === null && dayKey(pick, month, day) < today) pick += 1;
    if (!realDay(pick, month, day)) { unclear = true; return; }
    days.set(dayKey(pick, month, day), `${MONTH_NAMES[month - 1]} ${day}`);
  };
  take(/ (\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?= )/g, (m) => dated(Number(m[1]), Number(m[2]), m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null));
  take(new RegExp(` (${MONTH_WORD})\\.? (\\d{1,2})(?:st|nd|rd|th)?(?= )`, "g"), (m) => dated(MONTH_KEYS.indexOf(m[1].slice(0, 3) as (typeof MONTH_KEYS)[number]) + 1, Number(m[2]), null));
  take(new RegExp(` (?:the )?(\\d{1,2})(?:st|nd|rd|th)? of (${MONTH_WORD})\\.?(?= )`, "g"), (m) => dated(MONTH_KEYS.indexOf(m[2].slice(0, 3) as (typeof MONTH_KEYS)[number]) + 1, Number(m[1]), null));
  // "the 3rd": the next 3rd on the calendar.
  take(/ (?:on )?the (\d{1,2})(?:st|nd|rd|th)(?= )/g, (m) => {
    const base = keyParts(today);
    const day = Number(m[1]);
    for (let ahead = 0; ahead < 3; ahead += 1) {
      const moved = new Date(Date.UTC(base.year, base.month - 1 + ahead, 1));
      const [year, month] = [moved.getUTCFullYear(), moved.getUTCMonth() + 1];
      if (realDay(year, month, day) && dayKey(year, month, day) >= today) { days.set(dayKey(year, month, day), `the ${m[1]}${ordinal(day)}`); return; }
    }
    unclear = true;
  });
  let saidMorning = false;
  let saidLater = false;
  take(/ (?:today|tonight|this (?:morning|afternoon|evening)) /g, (m) => { days.set(today, "today"); if (/tonight|evening|afternoon/.test(m[0])) saidLater = true; if (/morning/.test(m[0])) saidMorning = true; });
  take(/ (?:tomorrow|tmrw|tmw|tomorow|tommorow|tommorrow) /g, () => { days.set(addDays(today, 1), "tomorrow"); });
  // A weekday by name: the coming one. "Next Saturday" means two different days to different people, so it is kept as a guess only.
  take(new RegExp(` (this coming |this |next )?(${WEEKDAY_WORD})(?= )`, "g"), (m) => {
    const weekday = WEEKDAYS.indexOf(m[2].slice(0, 3) as (typeof WEEKDAYS)[number]);
    const ahead = (weekday - weekdayOf(today) + 7) % 7;
    if ((m[1] ?? "").trim() === "next") { sure = ahead === 0; days.set(addDays(today, ahead === 0 ? 7 : ahead), WEEKDAY_NAMES[weekday]); return; }
    if (ahead === 0) sameWeekdayAsToday = true;
    days.set(addDays(today, ahead), WEEKDAY_NAMES[weekday]);
  });

  // The time. A range or a choice ("2-4", "2 or 3", "between 1 and 3") is not one time.
  const times: TourClock[] = [];
  const morning = saidMorning || / morning /.test(rest);
  const later = saidLater || / (?:afternoon|evening|night) /.test(rest);
  const clock = (hour: number, minute: number, half: "am" | "pm" | null) => {
    if (minute > 59 || hour > 23 || (half && (hour < 1 || hour > 12))) { unclear = true; return; }
    let h = hour;
    if (half === "pm") h = hour === 12 ? 12 : hour + 12;
    else if (half === "am") h = hour === 12 ? 0 : hour;
    else if (hour >= 1 && hour <= 12) h = morning ? (hour === 12 ? 0 : hour) : later ? (hour === 12 ? 12 : hour + 12) : hour <= 7 ? hour + 12 : hour;
    if (!times.some((time) => time.hour === h && time.minute === minute)) times.push({ hour: h, minute });
  };
  if (new RegExp(` (?:\\d{1,2}(?::\\d{2})?|${NUMBER_WORD}) ?(?:am|pm|a\\.m\\.?|p\\.m\\.?)? ?(?:-|–|to|or|and|through|thru) ?(?:\\d{1,2}(?::\\d{2})?|${NUMBER_WORD})(?: ?(?:am|pm|a\\.m\\.?|p\\.m\\.?|ish))? `).test(rest)) unclear = true;
  const half = (said: string | undefined): "am" | "pm" | null => (said ? (said.startsWith("a") ? "am" : "pm") : null);
  take(/ (?:noon|midday|mid day) /g, () => clock(12, 0, "pm"));
  take(/ midnight /g, () => { unclear = true; });
  take(/ (\d{1,2})[:.](\d{2}) ?(am|pm|a\.m\.?|p\.m\.?|a|p)?(?= )/g, (m) => clock(Number(m[1]), Number(m[2]), half(m[3])));
  take(/ (\d{1,2})(\d{2}) ?(am|pm|a\.m\.?|p\.m\.?)(?= )/g, (m) => clock(Number(m[1]), Number(m[2]), half(m[3])));
  take(/ (\d{1,2}) ?(am|pm|a\.m\.?|p\.m\.?)(?= )/g, (m) => clock(Number(m[1]), 0, half(m[2])));
  take(/ (\d{1,2})([ap])(?= )/g, (m) => clock(Number(m[1]), 0, half(m[2])));
  take(new RegExp(` (?:at|around|about|@|by|like|say) (\\d{1,2}|${NUMBER_WORD})(?: ?ish| o'?clock)?(?= )`, "g"), (m) => clock(NUMBER_WORDS[m[1]] ?? Number(m[1]), 0, null));
  take(new RegExp(` (\\d{1,2}|${NUMBER_WORD}) ?(?:ish|o'?clock)(?= )`, "g"), (m) => clock(NUMBER_WORDS[m[1]] ?? Number(m[1]), 0, null));
  // A bare number is a time only when a time is what was asked for, or a day stands right beside it ("Saturday 2").
  // "Saturday for 2 people" is not a time.
  const counted = / \d{1,2} (?:people|adults|kids|of us|beds?|bedrooms?|br|baths?|dogs?|cats?|pets?|cars?) /.test(rest);
  if (!times.length && !counted && (expecting === "time" || days.size === 1)) {
    const bare = rest.match(/ \d{1,2}(?= )/g) ?? [];
    const numbers = rest.match(/\d+/g) ?? [];
    const word = expecting === "time" ? NUMBER_WORDS[rest.trim().replace(/[.?]+$/, "")] : undefined;
    if (bare.length === 1 && numbers.length === 1) {
      const hour = Number(bare[0].trim());
      if (hour >= 1 && hour <= 12) { clock(hour, 0, null); rest = rest.replace(bare[0], " "); }
    } else if (word) { clock(word, 0, null); rest = " "; }
  }

  const extra = rest.split(" ").map((word) => word.replace(/[.?]+$/, "")).filter((word) => word && !FILLER.has(word)).length;
  const [day, label] = Array.from(days.entries())[0] ?? [null, ""];
  // A weekday that is today ("Saturday", said on a Saturday): today while the time is still ahead, otherwise a week on.
  let pickedDay = day;
  if (day && days.size === 1 && sameWeekdayAsToday && day === today) {
    const time = times[0];
    if (time && centralMoment(today, time).getTime() - now.getTime() < HOUR_MS) pickedDay = addDays(today, 7);
  }
  return { day: pickedDay, label, days: days.size, time: times[0] ?? null, times: times.length, sure, unclear, extra };
}

const ordinal = (day: number) => (day % 10 === 1 && day !== 11 ? "st" : day % 10 === 2 && day !== 12 ? "nd" : day % 10 === 3 && day !== 13 ? "rd" : "th");

/**
 * Reads one text for a tour day and time. `have` is what earlier texts of the same tour talk settled, so "2"
 * after "What time Saturday?" finishes the answer. `expecting` is what the robot last asked for.
 */
export function readTourTime(text: string | null | undefined, now: Date, options: { have?: TourHave | null; expecting?: "day" | "time" | null } = {}): TourRead {
  const found = findDayAndTime(String(text ?? ""), now, options.expecting ?? null);
  if (!found.days && !found.times) return found.unclear ? { kind: "unclear" } : { kind: "none" };
  if (found.unclear || found.days > 1 || found.times > 1) return { kind: "unclear" };
  const today = centralDayKey(now);
  const have = options.have ?? null;
  const day = found.day ?? (have?.day && have.day >= today ? have.day : null);
  const time = found.time ?? have?.time ?? null;
  if (day && time) {
    const at = centralMoment(day, time);
    if (at.getTime() <= now.getTime()) return { kind: "unclear" };
    return { kind: "set", at, when: tourTimeText(at), sure: found.sure && at.getTime() - now.getTime() <= 45 * DAY_MS, extra: found.extra };
  }
  if (day) return found.extra > 3 ? { kind: "unclear" } : { kind: "day", day, label: found.label || dayLabel(day, now) };
  if (time) return found.extra > 3 ? { kind: "unclear" } : { kind: "time", time };
  return { kind: "none" };
}

/** How a day is said back: "today", "tomorrow", a weekday inside the coming week, otherwise "Jan 9". */
export function dayLabel(day: string, now: Date): string {
  const today = centralDayKey(now);
  if (day === today) return "today";
  if (day === addDays(today, 1)) return "tomorrow";
  for (let ahead = 2; ahead <= 6; ahead += 1) if (day === addDays(today, ahead)) return WEEKDAY_NAMES[weekdayOf(day)];
  const { month, day: date } = keyParts(day);
  return `${MONTH_NAMES[month - 1]} ${date}`;
}

/* ── is it a time a leasing office is likely open ─────────────────── */

/**
 * The hours a tour may be set without a person looking first: Monday to Saturday, starting 10 AM to 5 PM Central.
 * No community's own office hours are on file, so anything outside these (a Sunday, an early or late start) is
 * Peter's to check. A call made for him to overrule.
 */
export const TOUR_OFFICE_HOURS = { firstStart: 10, lastStart: 17, days: [1, 2, 3, 4, 5, 6] as readonly number[] } as const;
/** A tour is never set by the robot for less than this far ahead. */
export const TOUR_SOONEST_MS = 2 * HOUR_MS;
export function inOfficeHours(at: Date): boolean {
  const parts = centralParts(at);
  const minutes = parts.hour * 60 + parts.minute;
  return TOUR_OFFICE_HOURS.days.includes(parts.weekday) && minutes >= TOUR_OFFICE_HOURS.firstStart * 60 && minutes <= TOUR_OFFICE_HOURS.lastStart * 60;
}

/* ── the tour talk so far ──────────────────────────────────────────── */

/** The start of the "why" on a text that asks for the missing half ("What time Saturday?"). Each half is asked once. */
export const TOUR_ASKED_WHY = "Asked for the tour";
export const tourAskedWhy = (part: "day" | "time") => `${TOUR_ASKED_WHY} ${part}.`;
/** The "why" on the texts that open a tour talk. The talk is read from the newest of these on. */
export const TOUR_OPEN_WHY = { self: "They want a tour.", escort: "This community pays only when the agent goes along." } as const;

export type TourTalk = TourHave & {
  /** The halves the robot already asked for, oldest first. */
  asked: ("day" | "time")[];
  /** Times Peter's usual hours offered for a tour he takes himself, as moments. */
  offered: Date[];
};
export const NO_TOUR_TALK: TourTalk = { day: null, time: null, asked: [], offered: [] };
type TalkLine = { direction: string; kind: string; body: string; why?: string | null; status?: string | null; createdAt: Date };

/**
 * What the tour talk has settled so far, from the conversation's own lines, oldest first: it starts at the newest
 * heart or "what day and time" text, and each of their texts since is read for a day or a time.
 */
export function tourTalkSoFar(lines: readonly TalkLine[]): TourTalk {
  let start = -1;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (line.kind !== "text") continue;
    const opens = line.direction === "out" ? line.why === TOUR_OPEN_WHY.self || line.why === TOUR_OPEN_WHY.escort : line.direction === "in" && line.body.startsWith("♥");
    if (opens) { start = index; break; }
  }
  if (start < 0) return { ...NO_TOUR_TALK };
  const talk: TourTalk = { day: null, time: null, asked: [], offered: [] };
  for (const line of lines.slice(start)) {
    if (line.kind !== "text") continue;
    if (line.direction === "out") {
      if (line.status === "dropped") continue;
      if (line.why === TOUR_OPEN_WHY.escort) talk.offered = offeredIn(line.body, line.createdAt);
      if (line.why?.startsWith(TOUR_ASKED_WHY)) { const part = line.why.includes(" day.") ? "day" : "time"; if (!talk.asked.includes(part)) talk.asked.push(part); }
    } else if (line.direction === "in" && !line.body.startsWith("♥")) {
      const read = readTourTime(line.body, line.createdAt, { have: talk, expecting: talk.asked[talk.asked.length - 1] ?? null });
      if (read.kind === "day") talk.day = read.day;
      else if (read.kind === "time") talk.time = read.time;
    }
  }
  return talk;
}

/** The times offered in one of the robot's own texts ("Which works: Wednesday at 9 AM or Saturday at 11 AM?"). */
export function offeredIn(body: string, writtenAt: Date): Date[] {
  const offers = body.match(new RegExp(`\\b(?:${WEEKDAY_NAMES.join("|")}) at \\d{1,2}(?::\\d{2})? [AP]M\\b`, "g")) ?? [];
  return offers.map((offer) => readTourTime(offer, writtenAt)).filter((read): read is Extract<TourRead, { kind: "set" }> => read.kind === "set").map((read) => read.at);
}

/** When they named only the day or only the time of ONE of the offered times ("Saturday works"), that offer; otherwise null. */
export function pickOffered(read: TourRead, offered: readonly Date[]): Date | null {
  if (read.kind !== "day" && read.kind !== "time") return null;
  const matches = offered.filter((at) => {
    const parts = centralParts(at);
    return read.kind === "day" ? dayKey(parts.year, parts.month, parts.day) === read.day : parts.hour === read.time.hour && parts.minute === read.time.minute;
  });
  return matches.length === 1 ? matches[0] : null;
}
