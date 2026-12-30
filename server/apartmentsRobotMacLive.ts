import express, { type Express } from "express";
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { apartmentRobotMessages, apartmentRobotThreads } from "../drizzle/schema";
import { isSandboxPhone } from "../shared/apartmentsRobotDesk";
import { GMAIL_KEY_SETTING } from "../shared/apartmentsRobotGmail";
import { MAC_KEY_SETTING, MAC_SEEN_SETTING, wipedThread } from "../shared/apartmentsRobotMac";
import { MAC_DOOR_MAX_BYTES, MAC_DOOR_PATH, macDoorHandler, newMacKey, type MacDoorDeps, type MacStore } from "./apartmentsRobotMac";
import { currentRobotMode, robotDbStore } from "./apartmentsRobotLive";
import { cardDbStore } from "./apartmentsRobotCardsLive";
import { getDb, getSiteSettings, setSiteSetting } from "./db";

/**
 * The Mac's door on the site's own database (Dec 24, 2026). Like the rest of the robot, this cannot send: it
 * reads and writes the two robot tables and two site settings (the hash of the Mac's key, and when the Mac last
 * asked). The plain key is made once, shown to Peter once, and never stored.
 */

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export function macDbStore(db: Db): MacStore {
  return {
    mode: currentRobotMode,
    line: async (id) => (await db.select().from(apartmentRobotMessages).where(eq(apartmentRobotMessages.id, id)).limit(1))[0] ?? null,
    thread: async (id) => (await db.select().from(apartmentRobotThreads).where(eq(apartmentRobotThreads.id, id)).limit(1))[0] ?? null,
    threadByPhone: async (phoneE164) => (await db.select().from(apartmentRobotThreads).where(eq(apartmentRobotThreads.phoneE164, phoneE164)).limit(1))[0] ?? null,
    approved: (limit) => db.select().from(apartmentRobotMessages).where(and(eq(apartmentRobotMessages.status, "approved"), eq(apartmentRobotMessages.direction, "out"))).orderBy(asc(apartmentRobotMessages.createdAt), asc(apartmentRobotMessages.id)).limit(limit),
    setLine: async (id, change) => { if (Object.keys(change).length) await db.update(apartmentRobotMessages).set(change).where(eq(apartmentRobotMessages.id, id)); },
    addNote: async (threadId, body, why, now) => { await db.insert(apartmentRobotMessages).values({ threadId, direction: "note", kind: "tell_peter", body, why, status: "open", counts: false, createdAt: now }); },
    hasRef: async (ref) => (await db.select({ id: apartmentRobotMessages.id }).from(apartmentRobotMessages).where(eq(apartmentRobotMessages.macRef, ref)).limit(1)).length > 0,
    stampRef: async (threadId, ref) => {
      const [newest] = await db.select({ id: apartmentRobotMessages.id }).from(apartmentRobotMessages)
        .where(and(eq(apartmentRobotMessages.threadId, threadId), eq(apartmentRobotMessages.direction, "in"), isNull(apartmentRobotMessages.macRef))).orderBy(desc(apartmentRobotMessages.id)).limit(1);
      if (newest) await db.update(apartmentRobotMessages).set({ macRef: ref }).where(eq(apartmentRobotMessages.id, newest.id));
    },
    listenTo: async (limit) => (await db.select({ phone: apartmentRobotThreads.phoneE164 }).from(apartmentRobotThreads).where(eq(apartmentRobotThreads.sandbox, false)).orderBy(desc(apartmentRobotThreads.updatedAt)).limit(limit)).map((row) => row.phone).filter((phone) => !isSandboxPhone(phone)),
    wipeReal: async (now) => {
      // Real renters only, and never one who said stop: that conversation is left exactly as it is.
      const rows = await db.select({ id: apartmentRobotThreads.id }).from(apartmentRobotThreads)
        .where(and(eq(apartmentRobotThreads.sandbox, false), isNull(apartmentRobotThreads.optedOutAt), ne(apartmentRobotThreads.stage, "stopped"))).limit(5000);
      // A conversation in which a text really went is real history: it is never wiped, however often practice or live is switched.
      const real = new Set(rows.length ? (await db.selectDistinct({ threadId: apartmentRobotMessages.threadId }).from(apartmentRobotMessages).where(eq(apartmentRobotMessages.status, "sent"))).map((row) => row.threadId) : []);
      const ids = rows.map((row) => row.id).filter((id) => !real.has(id));
      for (let i = 0; i < ids.length; i += 500) {
        const batch = ids.slice(i, i + 500);
        // What the robot wrote and its notes go; a text that really came from a renter is never deleted.
        await db.delete(apartmentRobotMessages).where(and(inArray(apartmentRobotMessages.threadId, batch), inArray(apartmentRobotMessages.direction, ["out", "note"])));
        await db.update(apartmentRobotThreads).set(wipedThread(now)).where(inArray(apartmentRobotThreads.id, batch));
      }
      return ids.length;
    },
  };
}

/* ── the key and when the Mac last asked ───────────────────────────── */

export async function macKeyStatus(): Promise<{ connected: boolean; seenAt: string | null }> {
  const rows = await getSiteSettings([MAC_KEY_SETTING, MAC_SEEN_SETTING]);
  const value = (key: string) => rows.find((row) => row.key === key)?.value ?? "";
  const seen = value(MAC_SEEN_SETTING);
  return { connected: /^[a-f0-9]{64}$/.test(value(MAC_KEY_SETTING)), seenAt: /^\d{4}-\d{2}-\d{2}T/.test(seen) ? seen : null };
}
/** Makes a new key (the old one stops working at once). The plain key goes back to Peter's screen once; only its hash is saved. */
export async function makeMacKey(): Promise<{ key: string }> {
  const made = newMacKey();
  await setSiteSetting(MAC_KEY_SETTING, made.keyHash);
  await setSiteSetting(MAC_SEEN_SETTING, "");
  return { key: made.key };
}
export async function removeMacKey(): Promise<void> {
  await setSiteSetting(MAC_KEY_SETTING, "");
  await setSiteSetting(MAC_SEEN_SETTING, "");
}

let seenWrittenAt = 0;
async function doorDeps(): Promise<MacDoorDeps | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await getSiteSettings([MAC_KEY_SETTING, GMAIL_KEY_SETTING]);
  const value = (key: string) => rows.find((row) => row.key === key)?.value ?? "";
  return {
    keyHash: value(MAC_KEY_SETTING) || null,
    mac: macDbStore(db),
    desk: robotDbStore(db),
    // Guest cards (queue item 16): nothing is written or handed out unless the cards switch is on, and it is locked off.
    cards: cardDbStore(db),
    // With a Gmail sender connected (queue item 22) cards leave from his Gmail: the Mac is handed none.
    cardsElsewhere: /^[a-f0-9]{64}$/.test(value(GMAIL_KEY_SETTING)),
    // One write every five minutes at most, however often the Mac asks.
    seen: async (now) => { if (now.getTime() - seenWrittenAt < 5 * 60_000) return; seenWrittenAt = now.getTime(); await setSiteSetting(MAC_SEEN_SETTING, now.toISOString()); },
  };
}

/** Reads at most 64 KB as raw bytes for the Mac's door only, ahead of the app-wide JSON parser. */
export function registerMacDoorBodyLimit(app: Express) {
  const raw = express.raw({ type: () => true, limit: MAC_DOOR_MAX_BYTES });
  app.use(MAC_DOOR_PATH, (req, res, next) => {
    if (req.method !== "POST") return next();
    raw(req, res, (error?: unknown) => {
      if (!error) return next();
      const status = (error as { type?: string }).type === "entity.too.large" ? 413 : 400;
      res.status(status).json({ ok: false, error: status === 413 ? "body_too_large" : "unreadable_body" });
    });
  });
}
export function registerMacDoor(app: Express) {
  app.post(MAC_DOOR_PATH, macDoorHandler(doorDeps));
}

/** The owner's "start practice over" for real renters. */
export async function wipeRealPractice(now: Date = new Date()): Promise<{ conversations: number }> {
  const db = await getDb();
  if (!db) return { conversations: 0 };
  return { conversations: await macDbStore(db).wipeReal(now) };
}
