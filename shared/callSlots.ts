/**
 * Call-time picker slots (Dec 5, 2026, Peter: "get it done"). After a visitor leaves their number on Get Started,
 * they can pick a time for the call. Same rule as the texts: number first, then the time, so this never replaces the
 * number box.
 *
 * Slots are whole hours in Central time, 10 AM through 6 PM starts (calls done by 7 PM, the team's speed-to-lead
 * hours), at least an hour out, over the next three days. Shared by the page (to draw the buttons) and the server
 * (to refuse anything the page would never have offered).
 */
export const CALL_TZ = "America/Chicago";
export const CALL_FIRST_HOUR = 10;
export const CALL_LAST_START_HOUR = 18;
export const CALL_MIN_LEAD_MS = 60 * 60 * 1000;
export const CALL_WINDOW_DAYS = 3;
export const CALL_MAX_SLOTS = 8;

/** Central-time wall clock parts of an instant. */
function centralParts(at: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CALL_TZ, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour"), min: get("minute") };
}

/** The instant of a Central wall-clock time (DST-safe: correct the guess by the zone's offset at that moment). */
export function centralToUtc(y: number, m: number, d: number, h: number): Date {
  const guess = Date.UTC(y, m - 1, d, h);
  const p = centralParts(new Date(guess));
  const shownAsUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
  return new Date(guess + (guess - shownAsUtc));
}

export function isValidCallSlot(at: Date, now: Date = new Date()): boolean {
  const t = at.getTime();
  if (!Number.isFinite(t)) return false;
  if (t - now.getTime() < CALL_MIN_LEAD_MS) return false;
  if (t - now.getTime() > CALL_WINDOW_DAYS * 86_400_000) return false;
  const p = centralParts(at);
  return p.min === 0 && at.getUTCSeconds() === 0 && at.getUTCMilliseconds() === 0 && p.h >= CALL_FIRST_HOUR && p.h <= CALL_LAST_START_HOUR;
}

/** The next bookable slots, earliest first. */
export function upcomingCallSlots(now: Date = new Date(), max = CALL_MAX_SLOTS): Date[] {
  const out: Date[] = [];
  const today = centralParts(now);
  for (let dayOffset = 0; dayOffset <= CALL_WINDOW_DAYS && out.length < max; dayOffset++) {
    const base = new Date(Date.UTC(today.y, today.m - 1, today.d + dayOffset, 12));
    const y = base.getUTCFullYear(), m = base.getUTCMonth() + 1, d = base.getUTCDate();
    for (let h = CALL_FIRST_HOUR; h <= CALL_LAST_START_HOUR && out.length < max; h++) {
      const slot = centralToUtc(y, m, d, h);
      if (isValidCallSlot(slot, now)) out.push(slot);
    }
  }
  return out;
}

/** "Today 3 PM" / "Tomorrow 10 AM" / "Mon 11 AM", in Central time. */
export function callSlotLabel(at: Date, now: Date = new Date()): string {
  const p = centralParts(at);
  const n = centralParts(now);
  const dayDiff = Math.round((Date.UTC(p.y, p.m - 1, p.d) - Date.UTC(n.y, n.m - 1, n.d)) / 86_400_000);
  const day = dayDiff === 0 ? "Today" : dayDiff === 1 ? "Tomorrow"
    : new Intl.DateTimeFormat("en-US", { timeZone: CALL_TZ, weekday: "short" }).format(at);
  const hour12 = ((p.h + 11) % 12) + 1;
  return `${day} ${hour12} ${p.h < 12 ? "AM" : "PM"}`;
}

/** Full wording for the FUB note: "Saturday, Dec 5 at 3:00 PM Central". */
export function callSlotLong(at: Date): string {
  const date = new Intl.DateTimeFormat("en-US", { timeZone: CALL_TZ, weekday: "long", month: "short", day: "numeric" }).format(at);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: CALL_TZ, hour: "numeric", minute: "2-digit" }).format(at);
  return `${date} at ${time} Central`;
}
