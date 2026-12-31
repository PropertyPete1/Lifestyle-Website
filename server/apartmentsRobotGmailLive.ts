import express, { type Express } from "express";
import { and, eq } from "drizzle-orm";
import { apartmentRobotCards, apartmentRobotThreads, dealTeamAllowlist } from "../drizzle/schema";
import { tidyEmail } from "../shared/apartmentsRobotCards";
import { ROBOT_OWNER_EMAIL } from "../shared/apartmentsRobotDesk";
import { GMAIL_AS_SETTING, GMAIL_KEY_SETTING, GMAIL_SEEN_SETTING, gmailCardsNotice, gmailSenderLine, readPairingLine, type GmailSender } from "../shared/apartmentsRobotGmail";
import { cardDbStore, currentCardMode } from "./apartmentsRobotCardsLive";
import { GMAIL_DOOR_MAX_BYTES, GMAIL_DOOR_PATH, gmailDoorHandler, type GmailDoorDeps } from "./apartmentsRobotGmail";
import { currentRobotMode, robotDbStore } from "./apartmentsRobotLive";
import { phoneHeld } from "../shared/apartmentsRobotPhone";
import { currentPhoneState } from "./apartmentsRobotSendLive";
import { macDbStore, macKeyStatus } from "./apartmentsRobotMacLive";
import { getDb, getSiteSettings, setSiteSetting } from "./db";

/**
 * The Gmail sender's door on the site's own database (queue item 22, Dec 29, 2026). Like the rest of the robot's
 * site side this sends nothing and calls nothing: it reads and writes three site settings (the one-way print of
 * the script's key, when the script last asked, and the Google account it said it runs as) and the guest cards
 * table through the same rules the cards always had. The key itself is never on the site: the script in Peter's
 * Google account makes it and keeps it.
 */

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export async function gmailSender(): Promise<GmailSender> {
  const rows = await getSiteSettings([GMAIL_KEY_SETTING, GMAIL_SEEN_SETTING, GMAIL_AS_SETTING]);
  const value = (key: string) => rows.find((row) => row.key === key)?.value ?? "";
  const seen = value(GMAIL_SEEN_SETTING);
  return { paired: /^[a-f0-9]{64}$/.test(value(GMAIL_KEY_SETTING)), seenAt: /^\d{4}-\d{2}-\d{2}T/.test(seen) ? seen : null, as: tidyEmail(value(GMAIL_AS_SETTING)) };
}

/** True when a Gmail sender is connected: the Mac is then handed no guest card. */
export const gmailSenderPaired = async (): Promise<boolean> => (await gmailSender()).paired;

async function ownerEmail(db: Db): Promise<string | null> {
  const [peter] = await db.select({ email: dealTeamAllowlist.email }).from(dealTeamAllowlist).where(and(eq(dealTeamAllowlist.email, ROBOT_OWNER_EMAIL), eq(dealTeamAllowlist.active, true))).limit(1);
  return tidyEmail(peter?.email);
}

/** For the owner's page: where the Gmail sender stands, in one sentence. */
export async function gmailSenderStatus(now: Date = new Date()): Promise<GmailSender & { owner: string | null; line: string; doorPath: string }> {
  const db = await getDb();
  const sender = await gmailSender();
  const owner = db ? await ownerEmail(db) : null;
  return { ...sender, owner, line: gmailSenderLine(sender, owner, now), doorPath: GMAIL_DOOR_PATH };
}

/** Connects the script by the pairing line it printed. A new line ends the old key at once. The key itself is refused. */
export async function pairGmailSender(line: string): Promise<{ ok: true } | { ok: false; problem: string }> {
  const read = readPairingLine(line);
  if (!read.ok) return read;
  await setSiteSetting(GMAIL_KEY_SETTING, read.keyHash);
  await setSiteSetting(GMAIL_SEEN_SETTING, "");
  await setSiteSetting(GMAIL_AS_SETTING, "");
  return { ok: true };
}
export async function unpairGmailSender(): Promise<void> {
  await setSiteSetting(GMAIL_KEY_SETTING, "");
  await setSiteSetting(GMAIL_SEEN_SETTING, "");
  await setSiteSetting(GMAIL_AS_SETTING, "");
}

/**
 * The line on the Robot tab when approved cards are not going anywhere, or null. Only looks: it reads the cards
 * switch, three settings and a count. Never throws, so the tab always opens.
 */
export async function gmailCardsNoticeNow(db: Db, now: Date = new Date()): Promise<string | null> {
  try {
    if ((await currentRobotMode()) !== "live" || (await currentCardMode()) === "off") return null;
    const waiting = (await db.select({ id: apartmentRobotCards.id }).from(apartmentRobotCards)
      .innerJoin(apartmentRobotThreads, eq(apartmentRobotThreads.id, apartmentRobotCards.threadId))
      .where(and(eq(apartmentRobotCards.status, "approved"), eq(apartmentRobotThreads.sandbox, false), eq(apartmentRobotThreads.paused, false))).limit(200)).length;
    if (!waiting) return null;
    return gmailCardsNotice({ waiting, sender: await gmailSender(), owner: await ownerEmail(db), mac: await macReadingStatus(), now });
  } catch { return null; }
}

/**
 * Whether the Mac is reading renters' texts, for the guest cards' hold. A Mac that asks on time but whose phone is
 * not passing texts to it (queue item 31) reads nothing either: a STOP would not arrive, so cards wait then too.
 */
async function macReadingStatus(): Promise<{ connected: boolean; seenAt: string | null }> {
  const mac = await macKeyStatus();
  return phoneHeld(await currentPhoneState()) ? { connected: mac.connected, seenAt: null } : mac;
}

let seenWrittenAt = 0;
let seenAs = "";
async function doorDeps(): Promise<GmailDoorDeps | null> {
  const db = await getDb();
  if (!db) return null;
  const [row] = await getSiteSettings([GMAIL_KEY_SETTING]);
  return {
    keyHash: row?.value || null,
    mac: macDbStore(db),
    desk: robotDbStore(db),
    cards: cardDbStore(db),
    macStatus: macReadingStatus,
    // One write every five minutes at most, and at once when the account it runs as changes.
    seen: async (now, as) => {
      if (as === seenAs && now.getTime() - seenWrittenAt < 5 * 60_000) return;
      seenWrittenAt = now.getTime();
      seenAs = as;
      await setSiteSetting(GMAIL_SEEN_SETTING, now.toISOString());
      await setSiteSetting(GMAIL_AS_SETTING, as);
    },
  };
}

/** Reads at most 16 KB as raw bytes for this door only, ahead of the app-wide JSON parser. */
export function registerGmailDoorBodyLimit(app: Express) {
  const raw = express.raw({ type: () => true, limit: GMAIL_DOOR_MAX_BYTES });
  app.use(GMAIL_DOOR_PATH, (req, res, next) => {
    if (req.method !== "POST") return next();
    raw(req, res, (error?: unknown) => {
      if (!error) return next();
      const status = (error as { type?: string }).type === "entity.too.large" ? 413 : 400;
      res.status(status).json({ ok: false, error: status === 413 ? "body_too_large" : "unreadable_body" });
    });
  });
}
export function registerGmailDoor(app: Express) {
  app.post(GMAIL_DOOR_PATH, gmailDoorHandler(doorDeps));
}
