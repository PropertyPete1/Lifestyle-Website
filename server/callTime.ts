/**
 * Call-time picker, server side (Dec 5, 2026). After Get Started, the visitor can pick an hour for the call. The pick
 * goes on their FUB contact as a note plus a Call task due at that hour, assigned to whoever holds the lead right
 * then (so it follows the lead to the agent who takes it, and the speed-to-lead team sees it).
 *
 * The page only knows the lead id it was just given, so each submit also returns a signed token for that id. A pick
 * without a matching token is refused, so nobody can write notes onto other people's contacts.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { fubHeaders } from "./fub";
import { callSlotLong } from "@shared/callSlots";

const FUB_API_URL = "https://api.followupboss.com/v1";

function secret(): string {
  return process.env.CALL_TIME_SECRET || process.env.JWT_SECRET || "";
}

export function callTimeToken(leadId: number): string | null {
  const key = secret();
  if (!key) return null;
  return createHmac("sha256", key).update(`call-time:${leadId}`).digest("base64url");
}

export function verifyCallTimeToken(leadId: number, token: string): boolean {
  const expected = callTimeToken(leadId);
  if (!expected || !token) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function callTimeNoteBody(at: Date): string {
  return `Picked a call time on the website: ${callSlotLong(at)}. Call them then (a Call task is set for that time).`;
}

/** Who holds the lead right now, so the task follows the lead. Null leaves FUB's default (the API key's user). */
async function currentAssignee(personId: string, apiKey: string): Promise<number | null> {
  try {
    const res = await fetch(`${FUB_API_URL}/people/${encodeURIComponent(personId)}?fields=assignedUserId`, { headers: fubHeaders(apiKey) });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { assignedUserId?: number | string | null };
    const id = Number(data?.assignedUserId);
    return Number.isFinite(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export async function createCallTimeTask(personId: string, at: Date): Promise<{ ok: boolean; error?: string }> {
  const apiKey = process.env.FUB_API_KEY;
  if (!apiKey) return { ok: false, error: "FUB_API_KEY not configured" };
  const assignedUserId = await currentAssignee(personId, apiKey);
  try {
    const res = await fetch(`${FUB_API_URL}/tasks`, {
      method: "POST",
      headers: fubHeaders(apiKey),
      body: JSON.stringify({
        personId: Number(personId),
        name: `Call: they picked ${callSlotLong(at)} on the website`,
        type: "Call",
        dueDateTime: at.toISOString(),
        ...(assignedUserId ? { assignedUserId } : {}),
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `FUB tasks ${res.status}: ${text.slice(0, 300)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown FUB error" };
  }
}
