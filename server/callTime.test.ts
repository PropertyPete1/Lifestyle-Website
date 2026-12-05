import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { callSlotLabel, callSlotLong, centralToUtc, isValidCallSlot, upcomingCallSlots } from "@shared/callSlots";
import { callTimeNoteBody, callTimeToken, createCallTimeTask, scheduleCallInFub, verifyCallTimeToken, WEBSITE_CALL_TAG } from "./callTime";

// Sat Dec 5 2026, 11:48 AM Central (CST, UTC-6).
const NOW = new Date("2026-12-05T17:48:00Z");

describe("call-time slots", () => {
  it("offers whole Central hours, at least an hour out, 10 AM–6 PM starts", () => {
    const slots = upcomingCallSlots(NOW);
    expect(slots.length).toBe(8);
    expect(slots[0].toISOString()).toBe("2026-12-05T19:00:00.000Z"); // 1 PM today (12 PM is under an hour away)
    expect(callSlotLabel(slots[0], NOW)).toBe("Today 1 PM");
    expect(callSlotLabel(slots[5], NOW)).toBe("Today 6 PM");
    expect(callSlotLabel(slots[6], NOW)).toBe("Tomorrow 10 AM");
    for (const s of slots) expect(isValidCallSlot(s, NOW)).toBe(true);
  });

  it("refuses times the page would never offer", () => {
    expect(isValidCallSlot(new Date("2026-12-05T18:00:00Z"), NOW)).toBe(false); // 12 PM, under an hour out
    expect(isValidCallSlot(centralToUtc(2026, 12, 6, 9), NOW)).toBe(false);    // 9 AM
    expect(isValidCallSlot(centralToUtc(2026, 12, 6, 19), NOW)).toBe(false);   // 7 PM start
    expect(isValidCallSlot(new Date("2026-12-06T16:30:00Z"), NOW)).toBe(false); // half hour
    expect(isValidCallSlot(centralToUtc(2026, 12, 10, 12), NOW)).toBe(false);  // too far out
    expect(isValidCallSlot(new Date("nope"), NOW)).toBe(false);
  });

  it("stays on Central wall-clock time across daylight saving", () => {
    expect(centralToUtc(2027, 3, 15, 10).toISOString()).toBe("2027-03-15T15:00:00.000Z"); // CDT
    expect(centralToUtc(2026, 12, 15, 10).toISOString()).toBe("2026-12-15T16:00:00.000Z"); // CST
  });

  it("writes the FUB wording in Central time", () => {
    expect(callSlotLong(new Date("2026-12-05T21:00:00Z"))).toBe("Saturday, Dec 5 at 3:00 PM Central");
  });
});

describe("call-time token", () => {
  beforeEach(() => { process.env.CALL_TIME_SECRET = "test-secret"; });
  afterEach(() => { delete process.env.CALL_TIME_SECRET; });

  it("only the token for this lead verifies", () => {
    const t = callTimeToken(42)!;
    expect(verifyCallTimeToken(42, t)).toBe(true);
    expect(verifyCallTimeToken(43, t)).toBe(false);
    expect(verifyCallTimeToken(42, "x".repeat(t.length))).toBe(false);
  });

  it("with no secret configured, nothing verifies", () => {
    delete process.env.CALL_TIME_SECRET;
    const jwt = process.env.JWT_SECRET; delete process.env.JWT_SECRET;
    expect(callTimeToken(42)).toBeNull();
    expect(verifyCallTimeToken(42, "anything-long")).toBe(false);
    if (jwt !== undefined) process.env.JWT_SECRET = jwt;
  });
});

describe("FUB call task", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.FUB_API_KEY; });

  it("creates a Call task due at the slot, assigned to whoever holds the lead", async () => {
    process.env.FUB_API_KEY = "k";
    const calls: { url: string; body?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body as string | undefined });
      if (url.includes("/people/")) return new Response(JSON.stringify({ assignedUserId: 35 }), { status: 200 });
      return new Response("{}", { status: 200 });
    }));
    const at = new Date("2026-12-05T21:00:00Z");
    expect(await createCallTimeTask("777", at)).toEqual({ ok: true });
    const task = JSON.parse(calls.find((c) => c.url.endsWith("/tasks"))!.body!);
    expect(task).toMatchObject({ personId: 777, type: "Call", dueDateTime: at.toISOString(), assignedUserId: 35 });
  });
});

describe("FUB calendar appointment", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.FUB_API_KEY; });

  function stubFub(assignedUserId: number | null, apptId = 5150) {
    const calls: { url: string; method: string; body?: any }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body as string) : undefined });
      if (url.includes("/people/") && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ assignedUserId }), { status: 200 });
      if (url.includes("/appointments")) return new Response(JSON.stringify({ id: apptId }), { status: 200 });
      return new Response("{}", { status: 200 });
    }));
    return calls;
  }

  it("puts a 30-minute appointment on the holder's calendar, invites nobody by email, tags the contact", async () => {
    process.env.FUB_API_KEY = "k";
    const calls = stubFub(35);
    const at = new Date("2026-12-05T21:00:00Z");
    expect(await scheduleCallInFub("777", at, "Jose Reyes")).toMatchObject({ appointmentId: 5150, userId: 35, taskSet: false, noteOk: true, tagOk: true });

    const appt = calls.find((c) => c.url.includes("/appointments"))!;
    expect(appt.method).toBe("POST");
    expect(appt.url).toContain("sendInvitation=false");
    expect(appt.body).toMatchObject({
      title: "Call: Jose Reyes (picked on website)",
      start: "2026-12-05T21:00:00.000Z",
      end: "2026-12-05T21:30:00.000Z",
      invitees: [{ userId: 35 }, { personId: 777 }],
    });

    const tag = calls.find((c) => c.method === "PUT" && c.url.includes("/people/777"))!;
    expect(tag.url).toContain("mergeTags=true");
    expect(tag.body).toEqual({ tags: [WEBSITE_CALL_TAG] });

    // No Call task when the appointment lands: the appointment follows the lead, a task would stay behind with Laila.
    expect(calls.some((c) => c.url.endsWith("/tasks"))).toBe(false);
    // Order: holder, appointment, note (with the ref line), THEN the tag, so the runner never sees a tag without it.
    const order = calls.map((c) => `${c.method} ${c.url.replace(/^.*\/v1/, "").split("?")[0]}`);
    expect(order).toEqual(["GET /people/777", "POST /appointments", "POST /notes", "PUT /people/777"]);
    expect(calls.find((c) => c.url.endsWith("/notes"))!.body.body).toContain("[website-call appt=5150 start=2026-12-05T21:00:00.000Z user=35]");
  });

  it("appointment fails: falls back to a Call task on the holder, note says so, no tag", async () => {
    process.env.FUB_API_KEY = "k";
    const calls: { url: string; method: string; body?: any }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body as string) : undefined });
      if (url.includes("/appointments")) return new Response("nope", { status: 500 });
      return new Response(JSON.stringify({ assignedUserId: 35 }), { status: 200 });
    }));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await scheduleCallInFub("777", new Date("2026-12-05T21:00:00Z"), "Jose");
    expect(r).toMatchObject({ appointmentId: null, userId: 35, taskSet: true, tagOk: false });
    expect(calls.find((c) => c.url.endsWith("/tasks"))!.body).toMatchObject({ assignedUserId: 35, type: "Call" });
    expect(r.noteBody).toContain("a Call task is set for that time instead");
    expect(r.noteBody).not.toContain("[website-call");
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    err.mockRestore();
  });

  it("the tag is skipped when the note fails, so no tagged contact ever lacks its ref line", async () => {
    process.env.FUB_API_KEY = "k";
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/appointments")) return new Response(JSON.stringify({ id: 5150 }), { status: 200 });
      if (url.endsWith("/notes")) return new Response("down", { status: 503 });
      return new Response(JSON.stringify({ assignedUserId: 35 }), { status: 200 });
    }));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await scheduleCallInFub("777", new Date("2026-12-05T21:00:00Z"), "Jose");
    expect(r).toMatchObject({ appointmentId: 5150, noteOk: false, tagOk: false });
    expect(calls.some((c) => c.startsWith("PUT"))).toBe(false);
    err.mockRestore();
  });

  it("refuses a slot with stray milliseconds", () => {
    expect(isValidCallSlot(new Date("2026-12-05T22:00:00.999Z"), NOW)).toBe(false);
    expect(isValidCallSlot(new Date("2026-12-05T22:00:00.000Z"), NOW)).toBe(true);
  });

  it("the note carries the line the runner reads", () => {
    const at = new Date("2026-12-05T21:00:00Z");
    const body = callTimeNoteBody(at, { appointmentId: 5150, userId: 35 });
    expect(body.split("\n").pop()).toBe("[website-call appt=5150 start=2026-12-05T21:00:00.000Z user=35]");
    expect(callTimeNoteBody(at)).not.toContain("[website-call");
  });
});

describe("wiring", () => {
  it("submit returns the call token and pickCallTime checks token + slot", () => {
    const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    expect(routers).toContain("callToken: callTimeToken(leadId)");
    expect(routers).toContain("verifyCallTimeToken(input.leadId, input.token)");
    expect(routers).toContain("isValidCallSlot(at)");
  });

  it("a second pick for the same lead changes nothing, and a failed booking alerts the owner", () => {
    const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    const pick = routers.slice(routers.indexOf("pickCallTime:"), routers.indexOf("list: adminProcedure"));
    // The claim is one atomic DB update, made before anything goes to FUB.
    expect(pick).toMatch(/if \(!\(await db\.reserveCallPick\(input\.leadId, CALL_PICKED_MARKER, claim\)\)\) \{/);
    // A losing request only says "you're set" when the winner's booking finished; otherwise it's told to retry.
    expect(pick).toMatch(/includes\(`\$\{CALL_PICKED_MARKER\}: `\)\) return \{ ok: true as const \};\s*throw new TRPCError\(\{ code: "CONFLICT"/);
    // No FUB contact and the alert didn't go out: release and error, never a false "you're set".
    expect(pick).toMatch(/No FUB contact: the owner alert[\s\S]*if \(!\(await alert\([\s\S]*releaseCallPick[\s\S]*INTERNAL_SERVER_ERROR/);
    expect(pick.indexOf("reserveCallPick")).toBeLessThan(pick.indexOf("scheduleCallInFub("));
    expect(pick).toContain("Website call time needs a manual check");
    // Owner alerts are awaited and their failure is logged, never swallowed.
    expect(pick).not.toMatch(/notifyOwner\([^)]*\)\.catch\(\(\) => undefined\)/);
    // Nothing reached FUB: the claim is released and the visitor gets an error instead of "you're set".
    expect(pick).toMatch(/releaseCallPick[\s\S]*INTERNAL_SERVER_ERROR/);
    const dbSrc = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
    expect(dbSrc).toMatch(/LOCATE\(\$\{marker\}, \$\{leads\.message\}\) = 0/);
  });

  it("the picker only appears after the number is in", () => {
    const form = readFileSync(new URL("../client/src/components/GetStartedForm.tsx", import.meta.url), "utf8");
    expect(form).toMatch(/if \(done\)[\s\S]*<CallTimePicker/);
  });
});
