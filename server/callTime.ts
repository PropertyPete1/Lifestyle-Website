/**
 * Call-time picker, server side (Dec 5, 2026). After Get Started, the visitor can pick an hour for the call. The pick
 * goes on their FUB contact as a calendar appointment with whoever holds the lead, plus a note (a Call task only as
 * the fallback when the appointment can't be created). See scheduleCallInFub for the order.
 *
 * The page only knows the lead id it was just given, so each submit also returns a signed token for that id. A pick
 * without a matching token is refused, so nobody can write notes onto other people's contacts.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { fubHeaders, sendFubNote } from "./fub";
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

/** Marker the router uses to refuse a second pick for the same lead (no duplicate appointments). */
export const CALL_PICKED_MARKER = "Picked a call time on the website";

export function callTimeNoteBody(at: Date, ref?: { appointmentId: number; userId: number | null }, taskSet = false): string {
  const lines = [`${CALL_PICKED_MARKER}: ${callSlotLong(at)}. Call them then.`];
  if (ref) {
    lines.push("It's on the calendar of whoever holds the lead, and moves with the lead if it's handed off.");
    lines.push(callTimeRefLine({ ...ref, at }));
  } else if (taskSet) {
    lines.push("The calendar appointment could not be created, so a Call task is set for that time instead.");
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

export interface ScheduledCall {
  appointmentId: number | null;
  userId: number | null;
  taskSet: boolean;
  noteBody: string;
  noteOk: boolean;
  tagOk: boolean;
}

/**
 * Everything a pick does in FUB, in this order (review fixes, Dec 5):
 *  1. find who holds the lead;
 *  2. the appointment (it follows the lead, so no Call task is needed; a task would stay with Laila after a hand-off);
 *  3. only if the appointment failed: a Call task, so the call is still on someone's list;
 *  4. the note, carrying the appointment line;
 *  5. the tag, LAST, so the runner never finds a tagged contact whose newest call isn't in the notes yet.
 * Each step logs its own failure; the caller alerts the owner when the call didn't make it onto a calendar.
 */
export async function scheduleCallInFub(personId: string, at: Date, leadName: string): Promise<ScheduledCall> {
  const apiKey = process.env.FUB_API_KEY;
  const userId = apiKey ? await currentAssignee(personId, apiKey) : null;
  const appt = await createCallAppointment(personId, at, leadName, userId);
  if (!appt.ok) console.error("[call-time] FUB appointment failed:", appt.error);
  let taskSet = false;
  if (!appt.ok) {
    const task = await createCallTimeTask(personId, at, userId);
    taskSet = task.ok;
    if (!task.ok) console.error("[call-time] FUB task failed:", task.error);
  }
  const appointmentId = appt.appointmentId ?? null;
  const noteBody = callTimeNoteBody(at, appointmentId ? { appointmentId, userId } : undefined, taskSet);
  const note = await sendFubNote(personId, "Call time picked on website", noteBody);
  if (!note.ok) console.error("[call-time] FUB note failed:", note.error);
  let tagOk = false;
  if (appointmentId && note.ok) {
    const tag = await tagCallTime(personId);
    tagOk = tag.ok;
    if (!tag.ok) console.error("[call-time] FUB tag failed:", tag.error);
  }
  return { appointmentId, userId, taskSet, noteBody, noteOk: note.ok, tagOk };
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
