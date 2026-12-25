import { eq } from "drizzle-orm";
import { apartmentSubscribers } from "../drizzle/schema";
import { CAMPAIGN_HANDOFF_SETTING, campaignHandoffOn, runCampaignRound, syncCampaignContact, unsubscribeFromEmail, type CampaignDeps } from "./apartmentsCampaign";
import { getDb, getSiteSettings } from "./db";

/**
 * The live pieces of the monthly email hand-off: the site's own database and the site's stored Follow Up Boss
 * connection (the key is read from the server's settings here and nowhere near a browser). Every function is a
 * no-op, with no outside call, until Peter turns the hand-off on at /apartments/admin.
 */

const ROUND_EVERY_MS = 30 * 60 * 1000;
let nextRoundAt = 0;

export async function campaignHandoffIsOn(): Promise<boolean> {
  const [row] = await getSiteSettings([CAMPAIGN_HANDOFF_SETTING]);
  return campaignHandoffOn(row?.value);
}

async function liveDeps(): Promise<CampaignDeps | null> {
  const db = await getDb();
  if (!db || !(await campaignHandoffIsOn())) return null;
  return { apiKey: process.env.FUB_API_KEY?.trim() || null, update: async (id, change) => { await db.update(apartmentSubscribers).set(change).where(eq(apartmentSubscribers.id, id)); } };
}

/** One account, right away: after a sign-up or an unsubscribe. Never throws; a miss is picked up by the next round. */
export async function syncCampaignFor(subscriberId: number): Promise<void> {
  try {
    const deps = await liveDeps();
    const db = await getDb();
    if (!deps || !db) return;
    const [row] = await db.select().from(apartmentSubscribers).where(eq(apartmentSubscribers.id, subscriberId)).limit(1);
    if (row) await syncCampaignContact(deps, row);
  } catch { /* the next round tries again */ }
}

/**
 * The round the scheduler's existing apartments job calls. It looks at most once every 30 minutes, visits at most
 * five people a round, and only between 9 AM and 5 PM Central on a weekday, so a monthly email never goes out
 * at night. No new scheduler job.
 */
export async function runDueCampaign(clock: { hour: number; weekday: string }, now: number = Date.now()): Promise<{ skipped: string } | Awaited<ReturnType<typeof runCampaignRound>>> {
  if (now < nextRoundAt) return { skipped: "not_due" };
  if (clock.hour < 9 || clock.hour >= 17 || /^(sat|sun)/i.test(clock.weekday)) return { skipped: "outside_office_hours" };
  nextRoundAt = now + ROUND_EVERY_MS;
  const deps = await liveDeps();
  const db = await getDb();
  if (!deps || !db) return { skipped: "off" };
  const rows = await db.select().from(apartmentSubscribers).limit(2000);
  return runCampaignRound(deps, rows, 5);
}

/** The public unsubscribe: by their link's token or by the address typed. Sets their Follow Up Boss tag behind the answer. */
export async function unsubscribeLive(input: { token?: string | null; email?: string | null }): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const pick = { id: apartmentSubscribers.id, emailOptOutAt: apartmentSubscribers.emailOptOutAt };
  const id = await unsubscribeFromEmail({
    byEmailToken: async (token) => (await db.select(pick).from(apartmentSubscribers).where(eq(apartmentSubscribers.emailToken, token)).limit(1))[0] ?? null,
    byEmail: async (email) => (await db.select(pick).from(apartmentSubscribers).where(eq(apartmentSubscribers.email, email)).limit(1))[0] ?? null,
    update: async (rowId, change) => { await db.update(apartmentSubscribers).set(change).where(eq(apartmentSubscribers.id, rowId)); },
  }, input);
  if (id !== null) void syncCampaignFor(id);
}
