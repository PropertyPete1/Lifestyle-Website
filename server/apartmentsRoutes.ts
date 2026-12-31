import { registerBotDirectory } from "./apartmentsBotAuth";
import { createHash, randomBytes } from "crypto";
import { AGENT_PAGE_PREFIX, agentSearchPath, validAgentSlug } from "../shared/apartmentsAgentPage";
import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { and, eq, isNull } from "drizzle-orm";
import { apartmentCommunities, apartmentImportKeys, apartmentPhotos, apartmentSubscribers } from "../drizzle/schema";
import { APARTMENTS_REVEAL_SETTING, APARTMENT_MARKETS, type ApartmentMarket } from "../shared/apartments";
import { photoOkForRenters, type SignedPhoto } from "../shared/apartmentsPhotoSigns";
import { commitBulkCommissions } from "./apartmentsBulk";
import { shownToRenters } from "./apartmentsService";
import { BILLING_WEBHOOK_PATH, billingWebhookHandler, loadBillingKeys, registerBillingBodyLimit, type BillingRowStore } from "./apartmentsBillingDoor";
import { registerMacDoor, registerMacDoorBodyLimit } from "./apartmentsRobotMacLive";
import { registerGmailDoor, registerGmailDoorBodyLimit } from "./apartmentsRobotGmailLive";
import { registerReaderDoor, registerReaderDoorBodyLimit } from "./apartmentsReaderLive";
import { getDb, getSiteSettings, setSiteSetting } from "./db";
import { storageGet } from "./storage";

/**
 * Apartments: the two plain HTTP routes.
 *
 * POST /api/apartments/commissions is the door the daily task uses to hand
 * the site the team's commission sheet (Dec 21, 2026, Peter: "Edit gets
 * updated automatically on the site"). The task reads the sheet and posts it
 * here as CSV text with a key; the sheet itself stays private.
 *
 * GET /api/apartments/photo/:id serves a community photo a renter may see.
 */
export const COMMISSIONS_IMPORT_PATH = "/api/apartments/commissions";
export const COMMISSIONS_IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const COMMISSIONS_IMPORT_CALLS_PER_HOUR = 12;
export const COMMISSIONS_IMPORT_AUTH_FAILURES_PER_HOUR = 20;

const authFailures = new Map<string, number[]>();
const calls = new Map<number, number[]>();

function recent(map: Map<string | number, number[]>, key: string | number, now: number): number[] {
  const kept = (map.get(key) ?? []).filter((at) => now - at < 60 * 60_000);
  if (kept.length) map.set(key, kept); else map.delete(key);
  return kept;
}

/** Test hook. */
export function resetCommissionsImportLimits() { authFailures.clear(); calls.clear(); }

export function hashImportKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

/** A new key: the plaintext for the admin to copy once, and the hash that is stored. */
export function newImportKey(): { key: string; keyHash: string } {
  const key = `ldr_apt_${randomBytes(32).toString("hex")}`;
  return { key, keyHash: hashImportKey(key) };
}

export function bearerToken(req: Pick<Request, "headers">): string | null {
  const match = String(req.headers.authorization ?? "").match(/^Bearer\s+([A-Za-z0-9_\-.]{20,200})$/);
  return match ? match[1] : null;
}

/** Reads at most 2 MB as raw bytes for this path only, ahead of the app-wide JSON parser. */
export function commissionsImportBodyLimit(): RequestHandler {
  const raw = express.raw({ type: () => true, limit: COMMISSIONS_IMPORT_MAX_BYTES });
  return (req, res, next) => {
    if (req.method !== "POST") return next();
    raw(req, res, (error?: unknown) => {
      if (!error) return next();
      const status = (error as { type?: string }).type === "entity.too.large" ? 413 : 400;
      res.status(status).json({ ok: false, error: status === 413 ? "body_too_large" : "unreadable_body" });
    });
  };
}

export type ImportEnvelope = { csv: string; defaultMarket: ApartmentMarket | null; confirmed: boolean; makeLive: boolean; setByName: string };

/** The body is either the sheet as CSV text, or JSON { csv, defaultMarket?, confirmed?, makeLive?, setByName? }. */
export function readImportBody(contentType: string, body: string): ImportEnvelope | { error: string } {
  const defaults = { defaultMarket: null, confirmed: true, makeLive: false, setByName: "Commission sheet" };
  if (/^text\/(csv|plain|tab-separated-values)\b/i.test(contentType)) return body.trim() ? { csv: body, ...defaults } : { error: "empty_body" };
  if (!/^application\/json\b/i.test(contentType)) return { error: "content_type_must_be_text_csv_or_application_json" };
  let json: unknown;
  try { json = JSON.parse(body); } catch { return { error: "invalid_json" }; }
  const data = json as { csv?: unknown; defaultMarket?: unknown; confirmed?: unknown; makeLive?: unknown; setByName?: unknown } | null;
  if (!data || typeof data.csv !== "string" || !data.csv.trim()) return { error: "csv_required" };
  const market = typeof data.defaultMarket === "string" && (APARTMENT_MARKETS as readonly string[]).includes(data.defaultMarket) ? data.defaultMarket as ApartmentMarket : null;
  const setByName = typeof data.setByName === "string" && data.setByName.trim() ? data.setByName.trim().slice(0, 120) : defaults.setByName;
  return { csv: data.csv, defaultMarket: market, confirmed: data.confirmed !== false, makeLive: data.makeLive === true, setByName };
}

export async function commissionsImportHandler(req: Request, res: Response) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    if (recent(authFailures, ip, now).length >= COMMISSIONS_IMPORT_AUTH_FAILURES_PER_HOUR) {
      res.setHeader("Retry-After", "3600");
      return res.status(429).json({ ok: false, error: "too_many_failed_keys" });
    }
    const db = await getDb();
    if (!db) return res.status(503).json({ ok: false, error: "unavailable" });
    const token = bearerToken(req);
    const [key] = token ? await db.select().from(apartmentImportKeys).where(and(eq(apartmentImportKeys.keyHash, hashImportKey(token)), isNull(apartmentImportKeys.revokedAt))).limit(1) : [];
    if (!key) {
      if (authFailures.size > 10_000) authFailures.clear();
      authFailures.set(ip, [...recent(authFailures, ip, now), now]);
      res.setHeader("WWW-Authenticate", "Bearer");
      return res.status(401).json({ ok: false, error: "unauthorized" });
    }
    const used = recent(calls, key.id, now);
    if (used.length >= COMMISSIONS_IMPORT_CALLS_PER_HOUR) {
      res.setHeader("Retry-After", "3600");
      return res.status(429).json({ ok: false, error: "rate_limited", limitPerHour: COMMISSIONS_IMPORT_CALLS_PER_HOUR });
    }
    calls.set(key.id, [...used, now]);
    if (!Buffer.isBuffer(req.body)) return res.status(500).json({ ok: false, error: "server_misconfigured" });
    const envelope = readImportBody(String(req.headers["content-type"] ?? ""), req.body.toString("utf8"));
    if ("error" in envelope) return res.status(400).json({ ok: false, error: envelope.error });
    let result;
    try {
      result = await commitBulkCommissions(db, { text: envelope.csv, defaultMarket: envelope.defaultMarket, confirmed: envelope.confirmed, makeLive: envelope.makeLive, setBy: { teamId: null, name: envelope.setByName }, via: "sheet", keepAppPay: true });
    } catch (error) {
      if (error instanceof Error && error.message === "too_many_rows") return res.status(400).json({ ok: false, error: "too_many_rows" });
      throw error;
    }
    await db.update(apartmentImportKeys).set({ lastUsedAt: new Date(now) }).where(eq(apartmentImportKeys.id, key.id));
    // Counts only: no key, community name or pay reaches the log.
    console.info(`[apartments-import] ${result.created} new, ${result.updated} updated, ${result.payChanged} pay set, ${result.payCleared} pay cleared, ${result.unchanged} unchanged, ${result.skipped.length} skipped, ${result.errors.length} unreadable`);
    // A header row the parser could not use is the caller's to fix: say so with 400, having changed nothing.
    const nothingRead = result.created + result.updated + result.unchanged + result.skipped.length === 0 && result.errors.length > 0;
    return res.status(nothingRead ? 400 : 200).json({ ok: !nothingRead, ...result, skipped: result.skipped.slice(0, 200), errors: result.errors.slice(0, 200) });
  } catch (error) {
    console.error("[apartments-import] failed", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
    return res.status(500).json({ ok: false, error: "import_failed" });
  }
}

/**
 * Who one photo may be served to. "everyone": it has been read and gives nothing away (the setting and the
 * sign-in are not even looked at), or the site shows names. "agents": it is held back from renters and this
 * request is a signed-in agent's. "nobody": held back, and not an agent.
 */
export async function photoOpenTo(input: {
  photo: SignedPhoto; community: { name: string | null; address?: string | null };
  namesHidden: () => Promise<boolean>; isAgent: () => Promise<boolean>;
}): Promise<"everyone" | "agents" | "nobody"> {
  if (photoOkForRenters(true, input.photo, input.community)) return "everyone";
  if (!(await input.namesHidden())) return "everyone";
  return (await input.isAgent()) ? "agents" : "nobody";
}

/** True for someone signed in to an office: a team agent, or an outside agent whose office is open. They see every photo. */
async function isAgentRequest(req: Request): Promise<boolean> {
  try {
    const { isLiveDealSession } = await import("./dealsService");
    const { agentForLead } = await import("./dealsClientLinks");
    const session = await isLiveDealSession(req);
    if (session && session.lead.status === "team") { const agent = await agentForLead(session.lead); if (agent?.active) return true; }
    const { subscriberFromRequest } = await import("./apartmentsSubscriberRouter");
    const { officeOpen } = await import("./apartmentsSubscriberOffice");
    const sub = await subscriberFromRequest(req);
    return Boolean(sub && officeOpen(sub));
  } catch { return false; }
}

async function photoHandler(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).end();
    const db = await getDb();
    if (!db) return res.status(503).end();
    const [photo] = await db.select({ storageKey: apartmentPhotos.storageKey, communityId: apartmentPhotos.communityId, signWords: apartmentPhotos.signWords, signReadAt: apartmentPhotos.signReadAt }).from(apartmentPhotos).where(and(eq(apartmentPhotos.id, id), eq(apartmentPhotos.active, true))).limit(1);
    // A photo with no copy of our own is never fetched from, or redirected to, someone else's site.
    if (!photo?.storageKey) return res.status(404).end();
    const [community] = await db.select({ status: apartmentCommunities.status, name: apartmentCommunities.name, address: apartmentCommunities.address }).from(apartmentCommunities).where(eq(apartmentCommunities.id, photo.communityId)).limit(1);
    if (!community || !shownToRenters(community)) return res.status(404).end();
    // The sign check (queue item 23): a photo that has not been read, or that shows the name, the street number, a
    // phone number or a web address, goes to nobody but a signed-in agent while renters see no names.
    const open = await photoOpenTo({ photo, community, namesHidden: async () => (await getSiteSettings([APARTMENTS_REVEAL_SETTING]))[0]?.value !== "named", isAgent: () => isAgentRequest(req) });
    if (open === "nobody") return res.status(404).end();
    const { url } = await storageGet(photo.storageKey);
    // An agent-only photo is never kept by a shared cache, where a renter could be handed it.
    res.setHeader("Cache-Control", open === "agents" ? "private, no-store" : "public, max-age=600");
    return res.redirect(302, url);
  } catch {
    return res.status(404).end();
  }
}

/** Mount the body reader before the app-wide JSON parser, the routes after it. */
export function registerApartmentsBodyLimit(app: Express) {
  app.use(COMMISSIONS_IMPORT_PATH, commissionsImportBodyLimit());
  registerBillingBodyLimit(app);
  registerMacDoorBodyLimit(app);
  registerGmailDoorBodyLimit(app);
  registerReaderDoorBodyLimit(app);
}

/** Where the two payment keys are kept: the site's settings, sealed. */
export const billingSettingsStore = { get: (keys: string[]) => getSiteSettings(keys), set: (key: string, value: string) => setSiteSetting(key, value) };

/** What the payment door needs: the signing secret and the subscribers' rows. Null while the database is away. */
async function billingDoorDeps(): Promise<{ webhookSecret: string | null; rows: BillingRowStore } | null> {
  const db = await getDb();
  if (!db) return null;
  const one = async (where: ReturnType<typeof eq>) => (await db.select().from(apartmentSubscribers).where(where).limit(1))[0] ?? null;
  return {
    webhookSecret: (await loadBillingKeys(billingSettingsStore)).webhookSecret,
    rows: { byId: (id) => one(eq(apartmentSubscribers.id, id)), byCustomer: (customerId) => one(eq(apartmentSubscribers.billingCustomerId, customerId)), update: async (id, change) => { await db.update(apartmentSubscribers).set(change).where(eq(apartmentSubscribers.id, id)); } },
  };
}

/**
 * A locator's own apartment link for their socials: /apartments/u/<name>. It opens the apartment search with their
 * name on it and this browser remembers them (30 days), so whoever inquires is their lead. A name that is not on
 * the team opens the plain page.
 */
async function locatorLinkHandler(req: Request, res: Response) {
  try {
    const { agentForPageSlug, rememberAgentPage, validAgentPageSlug } = await import("./dealsAgentPages");
    const slug = validAgentPageSlug(req.params.slug);
    if (!slug || !(await agentForPageSlug(slug))) return res.redirect(302, "/apartments");
    rememberAgentPage(res, slug);
    return res.redirect(302, `/apartments?a=${encodeURIComponent(slug)}`);
  } catch {
    return res.redirect(302, "/apartments");
  }
}

/**
 * An outside agent's own apartment search link: /apartments/with/<name>. It lands on the renter's search told whose
 * page it is. Nothing is looked up or remembered here: the search itself decides, on every visit, whether that
 * page is open, and a name nobody has shows "This page is closed" rather than our own page.
 */
export function agentPageRedirect(typed: unknown): string {
  const slug = validAgentSlug(typed);
  return agentSearchPath(slug ?? "closed");
}

export function registerApartmentsRoutes(app: Express) {
  // Our reader's public key, so a site can check that a request signed in our name is really ours (queue item 38).
  registerBotDirectory(app);
  app.get("/apartments/u/:slug", locatorLinkHandler);
  app.get(`${AGENT_PAGE_PREFIX}:slug`, (req, res) => res.redirect(302, agentPageRedirect(req.params.slug)));
  app.post(COMMISSIONS_IMPORT_PATH, commissionsImportHandler);
  app.post(BILLING_WEBHOOK_PATH, billingWebhookHandler(billingDoorDeps));
  app.get("/api/apartments/photo/:id", photoHandler);
  // The texting robot's door for Peter's Mac. Practice only: it hands out made-up renters' approved texts and takes back "shown".
  registerMacDoor(app);
  // Guest cards leave from Peter's own Gmail (queue item 22): a script in his Google account asks here for approved cards. The site sends nothing.
  registerGmailDoor(app);
  // Floor plans from pages a real browser has to open (Dec 30 2026): Peter's Mac sends the words a visitor sees. Same key as the texting robot.
  registerReaderDoor(app);
}
