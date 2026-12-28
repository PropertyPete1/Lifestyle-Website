import { and, eq, inArray } from "drizzle-orm";
import { apartmentClientLists, apartmentCommunities, apartmentRobotMessages, dealTeamAllowlist } from "../drizzle/schema";
import { ROBOT_OWNER_EMAIL } from "../shared/apartmentsRobotDesk";
import { ROBOT_SEND_SETTING, isRealRenter, sendMode, type SendMode } from "../shared/apartmentsRobotSend";
import { listPath, newToken } from "./apartmentsService";
import type { LiveExtras } from "./apartmentsRobotSend";
import { getDb, getSiteSettings } from "./db";

/**
 * The real-send side on the site's own database (queue item 11, Dec 28, 2026): how texts go, changing one text's
 * state, and making a renter's real list. Like the rest of the robot's site side this sends nothing and calls
 * nothing: it reads one site setting and writes the robot's messages table and the client lists table. None of
 * it is reached unless the robot's mode is "live", which is off until Peter types the word on the owner's page.
 */

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** How texts go in live: off (the default), each waits for Peter's tap, or on their own. */
export async function currentSendMode(): Promise<SendMode> {
  const [row] = await getSiteSettings([ROBOT_SEND_SETTING]);
  return sendMode(row?.value);
}

/** The site's own address, for the link in a list text. Never taken from a request. */
const siteOrigin = () => (process.env.DEALS_SITE_ORIGIN?.trim() || "https://lifestyledesignrealty.com").replace(/\/+$/, "");

export function liveExtras(db: Db): LiveExtras {
  return {
    send: currentSendMode,
    setLine: async (id, change) => { if (Object.keys(change).length) await db.update(apartmentRobotMessages).set(change).where(eq(apartmentRobotMessages.id, id)); },
    // The renter's real list, made under Peter's own name on the team (the robot is his assistant). Live communities only; a made-up practice renter never gets one.
    makeList: async (row, handles) => {
      if (!isRealRenter(row) || !handles.length) return null;
      const [peter] = await db.select({ id: dealTeamAllowlist.id }).from(dealTeamAllowlist).where(and(eq(dealTeamAllowlist.email, ROBOT_OWNER_EMAIL), eq(dealTeamAllowlist.active, true))).limit(1);
      if (!peter) return null;
      const found = await db.select({ handle: apartmentCommunities.handle }).from(apartmentCommunities).where(and(inArray(apartmentCommunities.handle, handles), eq(apartmentCommunities.status, "live")));
      const picks = handles.filter((handle) => found.some((item) => item.handle === handle));
      if (!picks.length) return null;
      const token = newToken();
      await db.insert(apartmentClientLists).values({ token, locatorTeamId: peter.id, clientName: row.name, clientPhoneE164: row.phoneE164, note: "Sent by the texting robot.", picks: JSON.stringify(picks) });
      return { token, url: `${siteOrigin()}${listPath(token)}` };
    },
  };
}
