import { and, eq, inArray } from "drizzle-orm";
import { apartmentRobotMessages, apartmentRobotThreads } from "../drizzle/schema";
import { seesRobotDesk } from "../shared/apartmentsRobotDesk";
import { macWatch, type MacWatch } from "../shared/apartmentsRobotWatch";
import { currentRobotMode } from "./apartmentsRobotLive";
import { macKeyStatus } from "./apartmentsRobotMacLive";
import { phoneNotice, watchWithPhone } from "../shared/apartmentsRobotPhone";
import { currentPhoneState, currentSendMode } from "./apartmentsRobotSendLive";
import { getDb } from "./db";

/**
 * Watching the Mac, on the site's own database (queue item 20, Dec 29, 2026). It reads three site settings and the
 * two robot tables and decides whether Peter gets one line at the top of his office. It sends nothing, calls
 * nothing and writes nothing. While the robot is not live the tables are not read at all.
 */

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
const FINE: MacWatch = { state: "fine", waiting: 0, why: null, notice: null };

/** Real renters' conversations, newest first, and the texts approved for the Mac. Bounded: this runs when the office opens. */
export async function macWatchNow(db: Db, now: Date = new Date()): Promise<MacWatch> {
  const mode = await currentRobotMode();
  if (mode !== "live") return FINE;
  const send = await currentSendMode();
  if (send === "off") return FINE;
  const mac = await macKeyStatus();
  const lines = await db.select({
    threadId: apartmentRobotMessages.threadId, direction: apartmentRobotMessages.direction, kind: apartmentRobotMessages.kind, status: apartmentRobotMessages.status,
    createdAt: apartmentRobotMessages.createdAt, settledAt: apartmentRobotMessages.settledAt, notBefore: apartmentRobotMessages.notBefore,
  }).from(apartmentRobotMessages).where(and(eq(apartmentRobotMessages.status, "approved"), eq(apartmentRobotMessages.direction, "out"))).limit(500);
  const columns = { id: apartmentRobotThreads.id, sandbox: apartmentRobotThreads.sandbox, phoneE164: apartmentRobotThreads.phoneE164, paused: apartmentRobotThreads.paused, stage: apartmentRobotThreads.stage, optedOutAt: apartmentRobotThreads.optedOutAt };
  // The conversations those texts belong to, plus the real renters the robot is still talking with (for "replies are not being read").
  const waitingIds = Array.from(new Set(lines.map((line) => line.threadId)));
  const [owners, open] = await Promise.all([
    waitingIds.length ? db.select(columns).from(apartmentRobotThreads).where(inArray(apartmentRobotThreads.id, waitingIds)) : Promise.resolve([]),
    db.select(columns).from(apartmentRobotThreads).where(and(eq(apartmentRobotThreads.sandbox, false), eq(apartmentRobotThreads.paused, false))).limit(500),
  ]);
  const threads = Array.from(new Map([...owners, ...open].map((thread) => [thread.id, thread])).values());
  // The Mac-quiet line comes first; with the Mac asking on time, his phone not passing texts to it is said instead (queue item 31).
  return watchWithPhone(macWatch({ mode, send, mac, threads, lines, now }), phoneNotice({ mode, send, state: await currentPhoneState(), now }));
}

/**
 * The line at the top of the office for the people who have the Robot tab (Peter and team leads). Null for
 * everyone else, and it never throws: the office always opens.
 */
export async function robotNoticeFor(who: { email: string | null | undefined; teamLead: boolean }): Promise<string | null> {
  if (!seesRobotDesk({ email: who.email ?? null, teamLead: who.teamLead })) return null;
  try {
    const db = await getDb();
    if (!db) return null;
    return (await macWatchNow(db)).notice;
  } catch { return null; }
}
