/**
 * Peter's usual open hours for tours he takes himself (Dec 24, 2026; queue item 7, part 5, first half).
 *
 * When a renter wants to see a complex that pays only if the agent goes along, the robot offers up to three
 * times. Until his calendar is connected these come from the hours he types on the owner's page. They are his
 * USUAL hours, not his calendar: nothing here knows what is already booked, so he is always told which times
 * were offered and he sets the real one himself. With no hours typed, nothing is offered (as before).
 * Pure functions; nothing here can send.
 */

export const ROBOT_OPEN_HOURS_SETTING = "apartments.robotOpenHours";
export const WEEK_DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];
export const WEEK_DAY_NAMES: Record<WeekDay, string> = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };
/** The earliest a tour may start and the latest it may end, Central. */
export const TOUR_HOURS = { from: 8, until: 20 } as const;
/** For each day: the first hour a tour may start and the hour he is done (24-hour clock), or null when he is not open. */
export type OpenWeek = Record<WeekDay, { from: number; until: number } | null>;
export const CLOSED_WEEK: OpenWeek = { sun: null, mon: null, tue: null, wed: null, thu: null, fri: null, sat: null };

/** Reads the saved hours. Anything not shaped right for a day reads as "not open" that day. */
export function readOpenWeek(value: string | null | undefined): OpenWeek {
  let data: unknown = null;
  try { data = JSON.parse(value || "null"); } catch { /* not open */ }
  const week: OpenWeek = { ...CLOSED_WEEK };
  if (!data || typeof data !== "object") return week;
  for (const day of WEEK_DAYS) {
    const hours = (data as Record<string, unknown>)[day] as { from?: unknown; until?: unknown } | null | undefined;
    if (hours && Number.isInteger(hours.from) && Number.isInteger(hours.until) && (hours.from as number) >= TOUR_HOURS.from && (hours.until as number) <= TOUR_HOURS.until && (hours.from as number) < (hours.until as number)) week[day] = { from: hours.from as number, until: hours.until as number };
  }
  return week;
}

const hourLabel = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "AM" : "PM"}`;
const centralDay = (at: Date): WeekDay => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short" }).format(at).toLowerCase().slice(0, 3) as WeekDay;

/**
 * Up to three times to offer, as they are said in a text ("Saturday at 10 AM"): one on each of his next open
 * days, never today, inside the coming week so a day's name means one day only. The first is early, the second
 * mid-day, the third his last start, so the renter gets a real choice.
 */
export function openTimesFrom(week: OpenWeek, now: Date, count = 3): string[] {
  const times: string[] = [];
  for (let ahead = 1; ahead <= 6 && times.length < count; ahead += 1) {
    const day = centralDay(new Date(now.getTime() + ahead * 24 * 60 * 60 * 1000));
    const hours = week[day];
    if (!hours) continue;
    const last = hours.until - 1;
    const hour = [hours.from, Math.floor((hours.from + last) / 2), last][times.length % 3];
    times.push(`${WEEK_DAY_NAMES[day]} at ${hourLabel(hour)}`);
  }
  return times;
}
