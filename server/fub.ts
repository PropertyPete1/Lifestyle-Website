/**
 * Follow Up Boss integration.
 * Server-side only — uses FUB_API_KEY env var; NEVER expose client-side.
 * Graceful fallback: on failure, the lead remains in local DB (fubStatus =
 * "failed") and the owner is notified.
 */
import type { IntentLevel } from "../shared/site";

const FUB_API_URL = "https://api.followupboss.com/v1";

/** Registered system name for FUB integration attribution (X-System / body.system). */
const FUB_SYSTEM = "Lifestyle Design Realty Website";

/**
 * Standard headers for every FUB request, including registered-integration
 * attribution. FUB identifies an integration by the X-System + X-System-Key
 * pair; the key is read from env and never hardcoded. Without it, FUB may
 * throttle or reject requests. The User-Agent is required or FUB's CloudFront
 * edge returns 403.
 */
export function fubHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`,
    "Content-Type": "application/json",
    "User-Agent": "LifestyleDesignRealty-Website/1.0",
    "X-System": FUB_SYSTEM,
  };
  const systemKey = process.env.FUB_X_SYSTEM_KEY;
  if (systemKey) headers["X-System-Key"] = systemKey;
  return headers;
}

export interface FubLeadInput {
  name: string;
  /** Optional since Oct 30, 2026 (buyer forms ask for the phone; email is a bonus). */
  email?: string;
  phone?: string;
  message?: string;
  sourceTag: string;
  intent: IntentLevel;
  answers?: Record<string, unknown>;
  /** The FUB user the contact is assigned to (Nov 3, 2026: website recruits go to Steven). */
  assignedUserId?: string | null;
}

export interface FubResult {
  ok: boolean;
  fubId?: string;
  /** FUB person id (the contact) — needed for follow-up API calls like notes. */
  personId?: string;
  error?: string;
}

/** Compute intent level from qualifying answers (Hot / Warm / Cold). */
export function computeIntent(answers: Record<string, unknown> | undefined): IntentLevel {
  if (!answers) return "Unknown";
  const timeline = String(answers.timeline ?? "").toLowerCase();
  const preApproved = String(answers.preApproved ?? "").toLowerCase();
  const licenseStatus = String(answers.licenseStatus ?? "").toLowerCase();

  // Recruiting logic: active license + full-time + closed transactions = Hot
  if (licenseStatus) {
    if (licenseStatus.includes("licensed active")) {
      const fullTime = String(answers.fullTime ?? answers.fullTimeAgent ?? "").toLowerCase();
      const closed = Number(answers.transactionsClosed ?? NaN);
      // If screening answers present, require full-time + at least one closed deal for Hot
      if ("fullTime" in answers || "fullTimeAgent" in answers || "transactionsClosed" in answers) {
        return fullTime.startsWith("yes") && closed > 0 ? "Hot" : "Warm";
      }
      return "Hot";
    }
    if (licenseStatus.includes("licensed inactive") || licenseStatus.includes("in progress")) return "Warm";
    return "Cold";
  }

  if (timeline.includes("asap")) {
    if (!("preApproved" in answers)) return "Hot"; // seller ASAP
    return preApproved.startsWith("yes") ? "Hot" : "Warm";
  }
  if (timeline.includes("3-6") || timeline.includes("3–6")) return "Warm";
  if (timeline) return "Cold";
  return "Unknown";
}

/** The recruiting source tags ("Recruit - Website", "Recruit - Builder Deals"). */
export function isRecruitSource(sourceTag: string, answers?: Record<string, unknown>): boolean { return /^recruit\b/i.test(sourceTag.trim()) || String(answers?.interest ?? "") === "Joining the team"; }

/** Build the full FUB tag: e.g. "Website - Valuation - Hot" */
export function buildTag(
  sourceTag: string,
  intent: IntentLevel,
  answers?: Record<string, unknown>
): string[] {
  const tags = [sourceTag];
  // Landlord routing: lease-listing inquiries are LANDLORD leads, never
  // buyer/seller. The explicit "Landlord" tag makes FUB smartlists and
  // routing rules unambiguous regardless of how the source tag is filtered.
  if (sourceTag === "Lease Listing Inquiry") tags.push("Landlord");
  // /links quick-capture routing: the "I'm interested in..." selection routes
  // the lead. "Joining the team" gets the Recruit treatment (same tag family
  // as the /join screening form) so it lands in recruiting workflows, never
  // in buyer/seller pipelines. "Leasing" routes as a Landlord lead.
  const interest = String(answers?.interest ?? "");
  if (interest === "Joining the team") tags.push("Recruit - Website");
  else if (interest === "Leasing" || interest === "Leasing out my property") tags.push("Landlord");
  else if (interest === "Apartment search") tags.push("Apartment Search");
  else if (interest === "Buying" || interest === "Selling") tags.push(`Interest - ${interest}`);
  // Get Started uses "goal" rather than "interest", so its leasing selection is
  // routed here too — a landlord who comes through the main form must land in
  // the same FUB pipeline as one who used /lease or the /links capture.
  const goal = String(answers?.goal ?? "");
  if (/lease/i.test(goal)) tags.push("Landlord");
  // Dec 9, 2026 (Peter: "add an apartment search to the options"): a renter is tagged so the locators can find them.
  if (/apartment/i.test(goal)) tags.push("Apartment Search");
  if (intent !== "Unknown") tags.push(`${sourceTag} - ${intent}`);
  // De-dupe: several routes can legitimately conclude "Landlord" (the /lease
  // source tag, a Leasing interest, a leasing goal) and FUB should receive the
  // tag once, not repeated.
  return Array.from(new Set(tags));
}

function answersToNote(answers?: Record<string, unknown>, message?: string): string {
  const parts: string[] = [];
  if (message) parts.push(`Message: ${message}`);
  if (answers) {
    for (const [k, v] of Object.entries(answers)) {
      if (v !== undefined && v !== null && String(v).length > 0) {
        parts.push(`${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`);
      }
    }
  }
  return parts.join("\n");
}

/** Send a lead to Follow Up Boss via the events endpoint. */
export async function sendToFub(input: FubLeadInput): Promise<FubResult> {
  const apiKey = process.env.FUB_API_KEY;
  if (!apiKey) {
    return { ok: false, error: "FUB_API_KEY not configured" };
  }

  const [firstName, ...rest] = input.name.trim().split(/\s+/);
  const lastName = rest.join(" ");

  const body = {
    source: "lifestyledesignrealty.com",
    system: FUB_SYSTEM,
    type: "General Inquiry",
    message: answersToNote(input.answers, input.message) || undefined,
    person: {
      firstName,
      lastName: lastName || undefined,
      emails: input.email ? [{ value: input.email }] : undefined,
      phones: input.phone ? [{ value: input.phone }] : undefined,
      tags: buildTag(input.sourceTag, input.intent, input.answers),
      ...(input.assignedUserId ? { assignedUserId: Number(input.assignedUserId) } : {}),
    },
  };

  try {
    const res = await fetch(`${FUB_API_URL}/events`, {
      method: "POST",
      headers: fubHeaders(apiKey),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `FUB ${res.status}: ${text.slice(0, 300)}` };
    }
    const data = (await res.json().catch(() => ({}))) as {
      id?: number | string;
      // /v1/events responds with the affected person record
      personId?: number | string;
      person?: { id?: number | string };
    };
    const personId = data?.person?.id ?? data?.personId ?? data?.id;
    return {
      ok: true,
      fubId: data?.id ? String(data.id) : undefined,
      personId: personId ? String(personId) : undefined,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown FUB error" };
  }
}

/**
 * Attach a note to an existing FUB person. Used to add the "site activity
 * before inquiry" history when a tracked visitor becomes an identified lead.
 */
export async function sendFubNote(
  personId: string,
  subject: string,
  body: string
): Promise<{ ok: boolean; error?: string }> {
  const apiKey = process.env.FUB_API_KEY;
  if (!apiKey) return { ok: false, error: "FUB_API_KEY not configured" };
  try {
    const res = await fetch(`${FUB_API_URL}/notes`, {
      method: "POST",
      headers: fubHeaders(apiKey),
      body: JSON.stringify({ personId: Number(personId), subject, body }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `FUB notes ${res.status}: ${text.slice(0, 300)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown FUB error" };
  }
}

/**
 * Website-design inquiry pipeline (separate from real-estate leads).
 * Creates a FUB contact tagged unmistakably as a web-design prospect —
 * "Wants Us to Build Their Website" — so it is never confused with a
 * property/buyer/seller lead. Source string also names the service.
 */
export const WEBSITE_INQUIRY_TAG = "Wants Us to Build Their Website";
export const WEBSITE_INQUIRY_SOURCE = "Website - Custom Website Inquiry";

export interface WebsiteInquiryInput {
  name: string;
  email: string;
  phone?: string;
  business?: string;
  message?: string;
}

/** Build the FUB note body for a website inquiry (exported for tests). */
export function buildWebsiteInquiryNote(input: WebsiteInquiryInput): string {
  return [
    "WEB DESIGN SERVICES INQUIRY (not a real estate lead)",
    input.business ? `Business: ${input.business}` : undefined,
    input.message ? `Message: ${input.message}` : undefined,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function sendWebsiteInquiryToFub(input: WebsiteInquiryInput): Promise<FubResult> {
  const apiKey = process.env.FUB_API_KEY;
  if (!apiKey) return { ok: false, error: "FUB_API_KEY not configured" };

  const [firstName, ...rest] = input.name.trim().split(/\s+/);
  const lastName = rest.join(" ");

  const body = {
    source: WEBSITE_INQUIRY_SOURCE,
    system: FUB_SYSTEM,
    type: "General Inquiry",
    message: buildWebsiteInquiryNote(input),
    person: {
      firstName,
      lastName: lastName || undefined,
      emails: [{ value: input.email }],
      phones: input.phone ? [{ value: input.phone }] : undefined,
      tags: [WEBSITE_INQUIRY_TAG],
    },
  };

  try {
    const res = await fetch(`${FUB_API_URL}/events`, {
      method: "POST",
      headers: fubHeaders(apiKey),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `FUB ${res.status}: ${text.slice(0, 300)}` };
    }
    const data = (await res.json().catch(() => ({}))) as {
      id?: number | string;
      personId?: number | string;
      person?: { id?: number | string };
    };
    const personId = data?.person?.id ?? data?.personId ?? data?.id;
    return {
      ok: true,
      fubId: data?.id ? String(data.id) : undefined,
      personId: personId ? String(personId) : undefined,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown FUB error" };
  }
}

/**
 * Client type-ahead for the leasing tools (Dec 21, 2026, Peter: "typing in J and then they type in A" and the
 * client fills in). A locator's search is limited to the contacts assigned to them in Follow Up Boss; a team
 * lead's search is not. Only name, email, phone and id ever leave this function.
 */
export interface FubPersonMatch {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface FubPeopleSearchInput {
  query: string;
  /** The locator's FUB user id. Required unless everyone is true. */
  assignedUserId?: string | null;
  /** Team leads only: search every contact. */
  everyone?: boolean;
  limit?: number;
}

export const FUB_PEOPLE_SEARCH_MIN = 2;
export const FUB_PEOPLE_SEARCH_MAX = 8;

type FubPersonRow = {
  id?: number | string;
  name?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  emails?: { value?: string | null; isPrimary?: boolean | number | null }[] | null;
  phones?: { value?: string | null; isPrimary?: boolean | number | null }[] | null;
};

function primaryValue(list: FubPersonRow["emails"]): string | null {
  const values = (list ?? []).filter((item) => typeof item?.value === "string" && item.value.trim());
  const pick = values.find((item) => item.isPrimary) ?? values[0];
  return pick?.value?.trim() || null;
}

export function presentFubPerson(row: FubPersonRow): FubPersonMatch | null {
  if (row.id === undefined || row.id === null) return null;
  const name = (row.name ?? [row.firstName, row.lastName].filter(Boolean).join(" ")).trim();
  if (!name) return null;
  return { id: String(row.id), name, email: primaryValue(row.emails), phone: primaryValue(row.phones) };
}

export async function searchFubPeople(input: FubPeopleSearchInput): Promise<{ ok: true; people: FubPersonMatch[] } | { ok: false; error: string }> {
  const query = input.query.trim().replace(/\s+/g, " ");
  if (query.length < FUB_PEOPLE_SEARCH_MIN) return { ok: true, people: [] };
  const assignedUserId = input.assignedUserId?.trim() || null;
  // No FUB user and not a team lead: nothing to search, never "everyone" by accident.
  if (!input.everyone && !assignedUserId) return { ok: true, people: [] };
  if (assignedUserId && !/^\d+$/.test(assignedUserId)) return { ok: false, error: "Invalid FUB user" };
  const apiKey = process.env.FUB_API_KEY;
  if (!apiKey) return { ok: false, error: "FUB_API_KEY not configured" };
  return searchFubPeopleWithKey(apiKey, { ...input, query, assignedUserId });
}

/**
 * The same search with the key passed in. The site's own search above passes the site's key; an outside agent
 * on the subscription passes their own (server/apartmentsSubscriberCrm.ts) and never reaches the site's.
 */
export async function searchFubPeopleWithKey(apiKey: string, input: FubPeopleSearchInput, fetcher: typeof fetch = fetch): Promise<{ ok: true; people: FubPersonMatch[] } | { ok: false; error: string }> {
  const query = input.query.trim().replace(/\s+/g, " ");
  if (!apiKey.trim()) return { ok: false, error: "No key" };
  if (query.length < FUB_PEOPLE_SEARCH_MIN) return { ok: true, people: [] };
  const assignedUserId = input.assignedUserId?.trim() || null;
  if (!input.everyone && !assignedUserId) return { ok: true, people: [] };
  if (assignedUserId && !/^\d+$/.test(assignedUserId)) return { ok: false, error: "Invalid FUB user" };
  const limit = Math.max(1, Math.min(input.limit ?? FUB_PEOPLE_SEARCH_MAX, FUB_PEOPLE_SEARCH_MAX));
  const params = new URLSearchParams({ name: query.slice(0, 80), limit: String(limit), sort: "-lastActivity", fields: "id,name,firstName,lastName,emails,phones" });
  if (!input.everyone && assignedUserId) params.set("assignedUserId", assignedUserId);
  try {
    const res = await fetcher(`${FUB_API_URL}/people?${params.toString()}`, { method: "GET", headers: fubHeaders(apiKey) });
    if (!res.ok) return { ok: false, error: `FUB ${res.status}` };
    const data = (await res.json().catch(() => ({}))) as { people?: FubPersonRow[] };
    const people = (data.people ?? []).map(presentFubPerson).filter((person): person is FubPersonMatch => person !== null).slice(0, limit);
    return { ok: true, people };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown FUB error" };
  }
}
