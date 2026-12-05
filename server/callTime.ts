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

/**
 * Calendar (Dec 5, 2026, Peter: the lead lands with Laila, she round-robins it or keeps it). The pick also becomes a
 * FUB appointment with whoever holds the lead invited, so it lands on their Google Calendar through FUB's calendar
 * sync. When Laila hands the lead off, the speed-to-lead runner (ldr-automation-clean, every run, 24/7, whether the
 * timers are on or not) moves the appointment to the new holder. It finds these leads by WEBSITE_CALL_TAG and reads
 * the appointment from the note's last line, so the note format below is a contract with that runner.
 */
export const WEBSITE_CALL_TAG = "Website Call Time";
export const CALL_LENGTH_MS = 30 * 60 * 1000;

export function callTimeRefLine(ref: { appointmentId: number; at: Date; userId: number | null }): string {
  return `[website-call appt=${ref.appointmentId} start=${ref.at.toISOString()} user=${ref.userId ?? 0}]`;
}

export function callTimeNoteBody(at: Date, ref?: { appointmentId: number; userId: number | null }): string {
  const lines = [`Picked a call time on the website: ${callSlotLong(at)}. Call them then (a Call task is set for that time).`];
  if (ref) {
    lines.push("It's on the calendar of whoever holds the lead, and moves with the lead if it's handed off.");
    lines.push(callTimeRefLine({ ...ref, at }));
  }
  return lines.join("\n");
}

export function callAppointmentTitle(leadName: string): string {
  return `Call: ${leadName.trim() || "website lead"} (picked on website)`;
}

/** Who holds the lead right now, so the task follows the lead. Null leaves FUB's default (the API key's user). */
export async function currentAssignee(personId: string, apiKey: string): Promise<number | null> {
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

/**
 * The appointment: whoever holds the lead plus the contact, 30 minutes from the picked hour. sendInvitation stays
 * false, so FUB emails and texts nobody, the lead included.
 */
export async function createCallAppointment(
  personId: string, at: Date, leadName: string, userId: number | null,
): Promise<{ ok: boolean; appointmentId?: number; error?: string }> {
  const apiKey = process.env.FUB_API_KEY;
  if (!apiKey) return { ok: false, error: "FUB_API_KEY not configured" };
  const invitees: Record<string, unknown>[] = [];
  if (userId) invitees.push({ userId });
  invitees.push({ personId: Number(personId) });
  try {
    const res = await fetch(`${FUB_API_URL}/appointments?sendInvitation=false`, {
      method: "POST",
      headers: fubHeaders(apiKey),
      body: JSON.stringify({
        title: callAppointmentTitle(leadName),
        description: `They picked this time on the website (Get Started). ${callSlotLong(at)}.`,
        start: at.toISOString(),
        end: new Date(at.getTime() + CALL_LENGTH_MS).toISOString(),
        allDay: false,
        invitees,
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `FUB appointments ${res.status}: ${text.slice(0, 300)}` };
    }
    const data = (await res.json().catch(() => ({}))) as { id?: number | string };
    const id = Number(data?.id);
    return Number.isFinite(id) && id > 0 ? { ok: true, appointmentId: id } : { ok: false, error: "FUB appointment created without an id" };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown FUB error" };
  }
}

/** Tag the contact (merged, so no other tag is touched) so the runner can find it and keep the appointment on the holder. */
export async function tagCallTime(personId: string): Promise<{ ok: boolean; error?: string }> {
  const apiKey = process.env.FUB_API_KEY;
  if (!apiKey) return { ok: false, error: "FUB_API_KEY not configured" };
  try {
    const res = await fetch(`${FUB_API_URL}/people/${encodeURIComponent(personId)}?mergeTags=true`, {
      method: "PUT",
      headers: fubHeaders(apiKey),
      body: JSON.stringify({ tags: [WEBSITE_CALL_TAG] }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `FUB tag ${res.status}: ${text.slice(0, 300)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown FUB error" };
  }
}

/**
 * Everything a pick does in FUB, in order: find the holder, Call task, appointment, tag, then the note (last, so it
 * can carry the appointment line). Each step logs its own failure and the rest still run.
 */
export async function scheduleCallInFub(personId: string, at: Date, leadName: string): Promise<{ appointmentId: number | null; userId: number | null }> {
  const apiKey = process.env.FUB_API_KEY;
  const userId = apiKey ? await currentAssignee(personId, apiKey) : null;
  const task = await createCallTimeTask(personId, at, userId);
  if (!task.ok) console.error("[call-time] FUB task failed:", task.error);
  const appt = await createCallAppointment(personId, at, leadName, userId);
  if (!appt.ok) console.error("[call-time] FUB appointment failed:", appt.error);
  if (appt.ok) {
    const tag = await tagCallTime(personId);
    if (!tag.ok) console.error("[call-time] FUB tag failed:", tag.error);
  }
  return { appointmentId: appt.appointmentId ?? null, userId };
}

export async function createCallTimeTask(personId: string, at: Date, holder?: number | null): Promise<{ ok: boolean; error?: string }> {
  const apiKey = process.env.FUB_API_KEY;
  if (!apiKey) return { ok: false, error: "FUB_API_KEY not configured" };
  const assignedUserId = holder === undefined ? await currentAssignee(personId, apiKey) : holder;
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
