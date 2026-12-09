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
