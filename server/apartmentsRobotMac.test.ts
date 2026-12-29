import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import express, { type Request, type Response } from "express";
import { afterEach, describe, expect, it } from "vitest";
import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "../shared/apartments";
import { SANDBOX_PHONES, type RobotMode } from "../shared/apartmentsRobotDesk";
import { MAC_APPROVAL_GOOD_FOR_MS, MAC_HAND_OUT_AGAIN_MS, MAC_HAND_OUT_LIMIT, MAC_REPORT_LIMIT, readMacCall, wipedThread } from "../shared/apartmentsRobotMac";
import { deskAct, openRobotThread, robotReceive, runRobotRound, startSandbox, type RobotStore } from "./apartmentsRobotDesk";
import {
  MAC_DOOR_AUTH_FAILURES_PER_HOUR, MAC_DOOR_MAX_BYTES, MAC_DOOR_PATH, approveLine, dropLine, handOut, handleMacCall, hashMacKey, macBearer, macDoorHandler, macKeyMatches, newMacKey, resetMacDoorLimits, takeBackLine, takeReport,
  type MacDoorDeps, type MacStore,
} from "./apartmentsRobotMac";

/* Made-up renters only, kept in memory. No text is sent and no phone is touched; the last tests hold the code to that. */
const NOON = new Date("2026-12-28T18:00:00Z"); // noon Central, a Monday
const HOUR = 60 * 60 * 1000;
const hours = (n: number, from: Date = NOON) => new Date(from.getTime() + n * HOUR);
const NIGHT = hours(10); // 10 PM Central
const REAL_PHONE = "+12107771234";
const jamie = { inquiryId: 5, locatorTeamId: null, name: "Jamie Rivera", phoneE164: REAL_PHONE };

function world(start: RobotMode = "practice") {
  const threads = new Map<number, ApartmentRobotThread>();
  const messages: ApartmentRobotMessage[] = [];
  let nextThread = 1;
  let nextMessage = 1;
  const state = { mode: start, touched: 0 };
  const touch = () => { state.touched += 1; };
  const desk: RobotStore = {
    mode: async () => state.mode,
    thread: async (id) => { touch(); return threads.get(id) ?? null; },
    threadByPhone: async (phone) => { touch(); return [...threads.values()].find((row) => row.phoneE164 === phone) ?? null; },
    insertThread: async (values) => {
      touch();
      const id = nextThread++;
      threads.set(id, {
        id, inquiryId: values.inquiryId ?? null, locatorTeamId: values.locatorTeamId ?? null, name: values.name, phoneE164: values.phoneE164, sandbox: values.sandbox ?? false, stage: values.stage ?? "new", paused: false, optedOutAt: null,
        lastInAt: null, lastOutAt: null, nudges: 0, listPicks: null, listToken: null, tourCommunityId: null, tourCommunity: null, tourEscortOnly: false, tourGuestCardSent: false, tourWhen: null, tourAt: null, waitingOn: null,
        nextCheckAt: values.nextCheckAt ?? NOON, createdAt: NOON, updatedAt: NOON,
      });
      return id;
    },
    updateThread: async (id, change) => { touch(); const row = threads.get(id); if (row) threads.set(id, { ...row, ...change }); },
    due: async (now, limit) => { touch(); return [...threads.values()].filter((row) => !row.paused && row.nextCheckAt <= now).slice(0, limit); },
    lead: async () => ({ consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null }),
    lines: async (threadId) => { touch(); return messages.filter((line) => line.threadId === threadId); },
    addLines: async (threadId, lines, now) => { touch(); for (const line of lines) messages.push({ ...line, id: nextMessage++, threadId, createdAt: now, settledAt: line.status === "practice" ? now : null, handedAt: null, macRef: null }); },
    closeNotes: async () => { touch(); },
    pickList: async () => ({ handles: ["a".repeat(16)], names: ["The Oaks"] }),
    community: async () => null,
    shift: async () => undefined,
    removeThread: async (threadId) => { threads.delete(threadId); },
  };
  const mac: MacStore = {
    mode: async () => state.mode,
    line: async (id) => { touch(); return messages.find((line) => line.id === id) ?? null; },
    thread: desk.thread,
    threadByPhone: desk.threadByPhone,
    approved: async (limit) => { touch(); return messages.filter((line) => line.status === "approved" && line.direction === "out").slice(0, limit); },
    setLine: async (id, change) => { touch(); Object.assign(messages.find((line) => line.id === id)!, change); },
    addNote: async (threadId, body, why, now) => { touch(); messages.push({ id: nextMessage++, threadId, direction: "note", kind: "tell_peter", body, why, status: "open", counts: false, createdAt: now, settledAt: null, handedAt: null, macRef: null }); },
    hasRef: async (ref) => { touch(); return messages.some((line) => line.macRef === ref); },
    stampRef: async (threadId, ref) => { touch(); const line = [...messages].reverse().find((item) => item.threadId === threadId && item.direction === "in" && !item.macRef); if (line) line.macRef = ref; },
    wipeReal: async (now) => {
      const real = [...threads.values()].filter((row) => !row.sandbox && !row.optedOutAt && row.stage !== "stopped");
      for (const row of real) {
        for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i].threadId === row.id && messages[i].direction !== "in") messages.splice(i, 1);
        threads.set(row.id, { ...row, ...wipedThread(now) });
      }
      return real.length;
    },
  };
  const out = (threadId: number) => messages.filter((line) => line.threadId === threadId && line.direction === "out");
  const row = (id: number) => threads.get(id)!;
  /** A practice renter with the robot's hello written. */
  const renter = async (name = "Test Renter", at: Date = NOON) => {
    const made = await startSandbox(desk, name, at);
    if (!made.ok) throw new Error(made.problem);
    return { id: made.id, hello: out(made.id)[0] };
  };
  return { desk, mac, state, threads, messages, out, row, renter };
}

describe("approving a text for the Mac", () => {
  it("works only on a practice renter's text, and only while practice is on", async () => {
    const w = world();
    const { hello } = await w.renter();
    const real = (await openRobotThread(w.desk, jamie, NOON))!;
    await runRobotRound(w.desk, NOON);
    const realHello = w.out(real)[0];
    expect(realHello.status).toBe("practice");
    expect(await approveLine(w.mac, realHello.id, NOON)).toEqual({ ok: false, problem: "A real renter's text cannot be approved yet. Only practice renters, until Peter says go." });
    expect(await dropLine(w.mac, realHello.id, NOON)).toMatchObject({ ok: false });
    expect(realHello.status).toBe("practice");
    expect(await approveLine(w.mac, hello.id, NOON)).toEqual({ ok: true });
    expect(hello).toMatchObject({ status: "approved", settledAt: NOON, handedAt: null });
    expect(await approveLine(w.mac, hello.id, NOON)).toEqual({ ok: false, problem: "That one is already approved." });
    expect(await approveLine(w.mac, 999, NOON)).toMatchObject({ ok: false });
    w.state.mode = "off";
    const second = await world().renter();
    expect(second.hello.status).toBe("practice");
    const off = world();
    const made = await off.renter();
    off.state.mode = "off";
    expect(await approveLine(off.mac, made.hello.id, NOON)).toEqual({ ok: false, problem: "The robot is off." });
  });

  it("a marked practice renter with a number outside the made-up range is treated as real", async () => {
    const w = world();
    const { id, hello } = await w.renter();
    w.threads.set(id, { ...w.row(id), phoneE164: REAL_PHONE });
    expect(await approveLine(w.mac, hello.id, NOON)).toMatchObject({ ok: false });
    hello.status = "approved";
    expect((await handOut(w.mac, NOON)).texts).toEqual([]);
  });

  it("can be thrown away or taken back; a note for Peter cannot be approved", async () => {
    const w = world();
    const { id, hello } = await w.renter();
    expect(await takeBackLine(w.mac, hello.id, NOON)).toMatchObject({ ok: false });
    await approveLine(w.mac, hello.id, NOON);
    expect(await takeBackLine(w.mac, hello.id, hours(1))).toEqual({ ok: true });
    expect(hello.status).toBe("practice");
    expect(await dropLine(w.mac, hello.id, hours(1))).toEqual({ ok: true });
    expect(hello.status).toBe("dropped");
    expect(await approveLine(w.mac, hello.id, hours(1))).toEqual({ ok: false, problem: "That text is already dealt with." });
    expect(await dropLine(w.mac, hello.id, hours(1))).toMatchObject({ ok: false });
    await robotReceive(w.desk, id, "call me", hours(1));
    const note = w.messages.find((line) => line.threadId === id && line.direction === "note")!;
    expect(await approveLine(w.mac, note.id, hours(1))).toEqual({ ok: false, problem: "Only a text the robot wrote can be approved." });
  });
});

describe("what the Mac is handed", () => {
  it("is only approved texts of practice renters, each marked practice, and never a real renter's number", async () => {
    const w = world();
    const { id, hello } = await w.renter("Pat Example");
    const real = (await openRobotThread(w.desk, jamie, NOON))!;
    await runRobotRound(w.desk, NOON);
    // Even if a real renter's line were somehow marked approved, the hand-out leaves it where it is.
    w.out(real)[0].status = "approved";
    expect(await handOut(w.mac, NOON)).toEqual({ mode: "practice", practice: true, texts: [] });
    await approveLine(w.mac, hello.id, NOON);
    const given = await handOut(w.mac, hours(0.1));
    expect(given).toEqual({ mode: "practice", practice: true, texts: [{ id: hello.id, to: SANDBOX_PHONES[0], name: "Pat Example", body: hello.body }] });
    expect(JSON.stringify(given)).not.toContain(REAL_PHONE);
    expect(JSON.stringify(given)).not.toContain("Jamie");
    expect(hello.handedAt).toEqual(hours(0.1));
    expect(w.row(id).phoneE164).toBe(SANDBOX_PHONES[0]);
  });

  it("is not handed out twice in a row, but is again when the Mac never reports back", async () => {
    const w = world();
    const { hello } = await w.renter();
    await approveLine(w.mac, hello.id, NOON);
    expect((await handOut(w.mac, NOON)).texts).toHaveLength(1);
    expect((await handOut(w.mac, new Date(NOON.getTime() + MAC_HAND_OUT_AGAIN_MS - 1000))).texts).toHaveLength(0);
    expect(await takeBackLine(w.mac, hello.id, new Date(NOON.getTime() + 60_000))).toEqual({ ok: false, problem: "Your Mac has that one right now." });
    expect((await handOut(w.mac, new Date(NOON.getTime() + MAC_HAND_OUT_AGAIN_MS + 1000))).texts).toHaveLength(1);
  });

  it("checks the hours, a pause and the age of the approval at the moment of the hand-out", async () => {
    const w = world();
    const { id, hello } = await w.renter();
    await approveLine(w.mac, hello.id, hours(7.9)); // 7:54 PM Central
    expect((await handOut(w.mac, NIGHT)).texts).toEqual([]);
    expect((await handOut(w.mac, hours(14.9))).texts).toEqual([]); // 2:54 AM
    await deskAct(w.desk, id, { do: "pause" }, hours(15));
    expect((await handOut(w.mac, hours(15.5))).texts).toEqual([]); // 3:30 AM... still closed
    expect((await handOut(w.mac, hours(19))).texts).toEqual([]); // 7 AM Tuesday, approved 11 hours ago, paused
    await deskAct(w.desk, id, { do: "resume" }, hours(19));
    expect(hello.status).toBe("approved");
    // 7:55 AM Central the next day: the approval is now over 12 hours old, so it goes back to waiting for a tap.
    const late = new Date(hours(7.9).getTime() + MAC_APPROVAL_GOOD_FOR_MS + 60_000);
    expect((await handOut(w.mac, late)).texts).toEqual([]);
    expect(hello).toMatchObject({ status: "practice", handedAt: null });
    await approveLine(w.mac, hello.id, late);
    expect((await handOut(w.mac, hours(1, late))).texts).toEqual([]); // 8:55 AM: approved again, but not 9 yet
    expect((await handOut(w.mac, hours(2, late))).texts.map((text) => text.id)).toEqual([hello.id]);
  });

  it("gives at most five in one call, oldest first", async () => {
    const w = world();
    const made = [];
    for (let i = 0; i < MAC_HAND_OUT_LIMIT + 2; i += 1) { const one = await w.renter(`Renter ${i}`); await approveLine(w.mac, one.hello.id, NOON); made.push(one.hello.id); }
    expect((await handOut(w.mac, hours(0.1))).texts.map((text) => text.id)).toEqual(made.slice(0, MAC_HAND_OUT_LIMIT));
    expect((await handOut(w.mac, hours(0.11))).texts.map((text) => text.id)).toEqual(made.slice(MAC_HAND_OUT_LIMIT));
  });

  it("after STOP hands out the stop confirmation and nothing else, at any hour", async () => {
    const w = world();
    const { id, hello } = await w.renter();
    await approveLine(w.mac, hello.id, NOON);
    await robotReceive(w.desk, id, "Stop texting me", NIGHT);
    expect(w.row(id).stage).toBe("stopped");
    const confirmation = w.out(id).find((line) => line.body.includes("I won't text you again"))!;
    expect((await handOut(w.mac, NIGHT)).texts).toEqual([]);
    expect(await approveLine(w.mac, confirmation.id, NIGHT)).toEqual({ ok: true });
    expect((await handOut(w.mac, NIGHT)).texts.map((text) => text.id)).toEqual([confirmation.id]);
    expect(await takeReport(w.mac, w.desk, { do: "report", shown: [confirmation.id], failed: [], received: [] }, NIGHT)).toMatchObject({ shown: 1 });
    // The hello approved before they said stop never goes, in hours or out.
    hello.settledAt = hours(15);
    expect((await handOut(w.mac, hours(16))).texts).toEqual([]);
    expect(hello.status).toBe("approved");
  });

  it("is nothing while the robot is off, and the robot's tables are not touched", async () => {
    const w = world();
    const { hello } = await w.renter();
    await approveLine(w.mac, hello.id, NOON);
    w.state.mode = "off";
    w.state.touched = 0;
    expect(await handOut(w.mac, NOON)).toEqual({ mode: "off", practice: true, texts: [] });
    expect(await takeReport(w.mac, w.desk, { do: "report", shown: [hello.id], failed: [], received: [{ phoneE164: SANDBOX_PHONES[0], body: "yes", ref: "abc12345" }] }, NOON)).toEqual({ mode: "off", shown: 0, failed: 0, received: 0, ignored: 2 });
    expect(w.state.touched).toBe(0);
    expect(hello.status).toBe("approved");
  });
});

describe("what the Mac reports back", () => {
  it("'shown' closes a handed-out practice text as rehearsed; anything else is ignored", async () => {
    const w = world();
    const { hello } = await w.renter();
    const other = await w.renter("Second Renter");
    await approveLine(w.mac, hello.id, NOON);
    await approveLine(w.mac, other.hello.id, NOON);
    // Not handed out yet: a report cannot close it.
    expect(await takeReport(w.mac, w.desk, { do: "report", shown: [hello.id], failed: [], received: [] }, NOON)).toMatchObject({ shown: 0, ignored: 1 });
    await handOut(w.mac, NOON);
    expect(await takeReport(w.mac, w.desk, { do: "report", shown: [hello.id, 4242], failed: [other.hello.id], received: [] }, hours(0.1))).toEqual({ mode: "practice", shown: 1, failed: 1, received: 0, ignored: 1 });
    expect(hello).toMatchObject({ status: "rehearsed", settledAt: hours(0.1) });
    expect(other.hello).toMatchObject({ status: "practice", handedAt: null });
    expect(w.messages.filter((line) => line.threadId === other.id && line.direction === "note" && line.status === "open")).toHaveLength(1);
    expect((await handOut(w.mac, hours(1))).texts).toEqual([]);
    expect(w.messages.some((line) => line.status === "sent")).toBe(false);
  });

  it("a text from a practice renter's number is read once; a real number is dropped and not stored", async () => {
    const w = world();
    const { id } = await w.renter();
    const real = (await openRobotThread(w.desk, jamie, NOON))!;
    await runRobotRound(w.desk, NOON);
    const before = w.messages.length;
    const report = { do: "report" as const, shown: [], failed: [], received: [
      { phoneE164: SANDBOX_PHONES[0], body: "Are you a bot?", ref: "guid-0001" },
      { phoneE164: SANDBOX_PHONES[0], body: "Are you a bot?", ref: "guid-0001" },
      { phoneE164: REAL_PHONE, body: "yes please", ref: "guid-0002" },
      { phoneE164: "+12105550199", body: "nobody has this conversation", ref: "guid-0003" },
    ] };
    expect(await takeReport(w.mac, w.desk, report, hours(1))).toEqual({ mode: "practice", shown: 0, failed: 0, received: 1, ignored: 3 });
    expect(w.messages.filter((line) => line.threadId === id && line.direction === "in").map((line) => [line.body, line.macRef])).toEqual([["Are you a bot?", "guid-0001"]]);
    expect(w.out(id).at(-1)!.body).toContain("automated assistant");
    expect(w.messages.filter((line) => line.threadId === real)).toHaveLength(1);
    expect(w.messages.length).toBe(before + 2);
    expect(JSON.stringify(w.messages)).not.toContain("yes please");
    // The same report again changes nothing.
    expect(await takeReport(w.mac, w.desk, report, hours(2))).toMatchObject({ received: 0, ignored: 4 });
    expect(w.messages.length).toBe(before + 2);
  });

  it("is refused whole when it is not shaped right, and 'sent' is not a word the site takes", () => {
    expect(readMacCall('{"do":"next"}')).toEqual({ do: "next" });
    expect(readMacCall('{"do":"report","shown":[3,3,4]}')).toEqual({ do: "report", shown: [3, 4], failed: [], received: [] });
    expect(readMacCall('{"do":"report","sent":[3]}')).toEqual({ error: "sent_is_not_accepted_in_practice" });
    expect(readMacCall('{"do":"report","shown":[],"sent":[]}')).toEqual({ error: "sent_is_not_accepted_in_practice" });
    expect(readMacCall("not json")).toEqual({ error: "invalid_json" });
    expect(readMacCall("[]")).toEqual({ error: "invalid_body" });
    expect(readMacCall('{"do":"send"}')).toEqual({ error: "unknown_action" });
    expect(readMacCall('{"do":"report","shown":[0]}')).toEqual({ error: "invalid_ids" });
    expect(readMacCall('{"do":"report","shown":["1"]}')).toEqual({ error: "invalid_ids" });
    expect(readMacCall(JSON.stringify({ do: "report", shown: Array.from({ length: MAC_REPORT_LIMIT + 1 }, (_, i) => i + 1) }))).toEqual({ error: "invalid_ids" });
    const received = (over: Record<string, unknown>) => readMacCall(JSON.stringify({ do: "report", received: [{ phoneE164: "+12105550100", body: "hi", ref: "abc12345", ...over }] }));
    expect(received({})).toMatchObject({ do: "report", received: [{ phoneE164: "+12105550100", body: "hi", ref: "abc12345" }] });
    expect(received({ phoneE164: "2105550100" })).toEqual({ error: "invalid_received" });
    expect(received({ body: "   " })).toEqual({ error: "invalid_received" });
    expect(received({ body: "x".repeat(2001) })).toEqual({ error: "invalid_received" });
    expect(received({ ref: "a b" })).toEqual({ error: "invalid_received" });
    expect(received({ ref: 12 })).toEqual({ error: "invalid_received" });
  });
});

describe("starting real renters' practice over", () => {
  it("clears what the robot wrote to real renters, leaves practice renters and anyone who said stop alone", async () => {
    const w = world();
    const practice = await w.renter();
    const real = (await openRobotThread(w.desk, jamie, NOON))!;
    const stoppedId = (await openRobotThread(w.desk, { ...jamie, inquiryId: 6, name: "Sam Stop", phoneE164: "+12107775678" }, NOON))!;
    await runRobotRound(w.desk, NOON);
    await deskAct(w.desk, real, { do: "pause" }, NOON);
    w.threads.set(stoppedId, { ...w.row(stoppedId), stage: "stopped", optedOutAt: NOON });
    expect(await w.mac.wipeReal(hours(3))).toBe(1);
    expect(w.messages.filter((line) => line.threadId === real)).toEqual([]);
    expect(w.row(real)).toMatchObject({ stage: "new", nudges: 0, lastOutAt: null, listPicks: null, tourCommunity: null, waitingOn: null, nextCheckAt: hours(3), paused: true, optedOutAt: null });
    expect(w.out(practice.id)).toHaveLength(1);
    expect(w.out(stoppedId)).toHaveLength(1);
    expect(w.row(stoppedId)).toMatchObject({ stage: "stopped", optedOutAt: NOON });
    expect(wipedThread(NOON)).not.toHaveProperty("optedOutAt");
    expect(wipedThread(NOON)).not.toHaveProperty("paused");
  });
});

describe("the key only his Mac holds", () => {
  it("is shown once and kept only as a hash", () => {
    const made = newMacKey();
    expect(made.key).toMatch(/^ldr_mac_[a-f0-9]{64}$/);
    expect(made.keyHash).toBe(hashMacKey(made.key));
    expect(made.keyHash).not.toContain(made.key.slice(8, 40));
    expect(macKeyMatches(made.key, made.keyHash)).toBe(true);
    expect(macKeyMatches(newMacKey().key, made.keyHash)).toBe(false);
    expect(macKeyMatches(made.key, null)).toBe(false);
    expect(macKeyMatches(made.key, "")).toBe(false);
    expect(macKeyMatches(null, made.keyHash)).toBe(false);
    expect(macBearer(`Bearer ${made.key}`)).toBe(made.key);
    expect(macBearer(made.key)).toBeNull();
    expect(macBearer("Bearer ldr_apt_" + "a".repeat(64))).toBeNull();
    expect(macBearer(undefined)).toBeNull();
  });

  it("the door says the same plain no to a wrong key, a missing key and a site with no key made, and touches nothing", async () => {
    const w = world();
    const { hello } = await w.renter();
    await approveLine(w.mac, hello.id, NOON);
    const made = newMacKey();
    let seen = 0;
    const deps = (keyHash: string | null): MacDoorDeps => ({ keyHash, mac: w.mac, desk: w.desk, seen: async () => { seen += 1; } });
    w.state.touched = 0;
    const no = { status: 401, json: { ok: false, error: "unauthorized" } };
    expect(await handleMacCall(deps(made.keyHash), newMacKey().key, '{"do":"next"}', NOON)).toEqual(no);
    expect(await handleMacCall(deps(made.keyHash), null, '{"do":"next"}', NOON)).toEqual(no);
    expect(await handleMacCall(deps(null), made.key, '{"do":"next"}', NOON)).toEqual(no);
    expect(await handleMacCall(deps(""), made.key, '{"do":"next"}', NOON)).toEqual(no);
    expect(w.state.touched).toBe(0);
    expect(seen).toBe(0);
    expect(await handleMacCall(null, made.key, '{"do":"next"}', NOON)).toEqual({ status: 503, json: { ok: false, error: "unavailable" } });
    expect(await handleMacCall(deps(made.keyHash), made.key, '{"do":"report","sent":[1]}', NOON)).toEqual({ status: 400, json: { ok: false, error: "sent_is_not_accepted_in_practice" } });
    const good = await handleMacCall(deps(made.keyHash), made.key, '{"do":"next"}', NOON);
    expect(good).toMatchObject({ status: 200, json: { ok: true, mode: "practice", practice: true, texts: [{ id: hello.id }] } });
    expect(seen).toBe(1);
    expect(JSON.stringify(good)).not.toContain(made.key);
  });
});

/* ── the real door on this computer, and the real helper script ─────── */

const HELPER = fileURLToPath(new URL("../scripts/apartments-robot-mac-helper.mjs", import.meta.url));
let closers: (() => void)[] = [];
afterEach(() => { for (const close of closers) close(); closers = []; resetMacDoorLimits(); });

async function serve(w: ReturnType<typeof world>, keyHash: string, clock: () => Date = () => NOON) {
  const app = express();
  app.use(MAC_DOOR_PATH, express.raw({ type: () => true, limit: MAC_DOOR_MAX_BYTES }));
  app.post(MAC_DOOR_PATH, macDoorHandler(async () => ({ keyHash, mac: w.mac, desk: w.desk, seen: async () => undefined }), clock));
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  closers.push(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const helper = (site: string, key: string, args: string[] = []) => new Promise<{ code: number; text: string }>((resolve) => {
  execFile(process.execPath, [HELPER, ...args], { env: { PATH: process.env.PATH ?? "", HOME: "/nonexistent-home-for-tests", LDR_SITE: site, LDR_ROBOT_KEY: key }, timeout: 20_000 }, (error, stdout, stderr) => {
    resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, text: `${stdout}\n${stderr}` });
  });
});

describe("the helper script for the Mac (practice)", () => {
  it("shows an approved practice text, reports it shown, and sends nothing", async () => {
    const w = world();
    const { id, hello } = await w.renter("Pat Example");
    await approveLine(w.mac, hello.id, NOON);
    const made = newMacKey();
    const site = await serve(w, made.keyHash);
    const first = await helper(site, made.key);
    expect(first.code).toBe(0);
    expect(first.text).toContain("PRACTICE, NOT SENT  ->  Pat Example at (210) 555-0100 (a made-up number)");
    expect(first.text).toContain("it's Peter with Lifestyle Design Realty");
    expect(first.text).toContain("Showed 1 practice text. Nothing was sent.");
    expect(first.text).not.toContain(made.key);
    expect(hello.status).toBe("rehearsed");
    expect((await helper(site, made.key)).text).toContain("Nothing is waiting.");
    // A pretend reply from the practice renter reaches the robot's rules.
    const reply = await helper(site, made.key, ["reply", SANDBOX_PHONES[0], "next month. 2 bed downtown, under 1500. good credit, no evictions"]);
    expect(reply.text).toContain("Look at the Robot tab");
    expect(w.row(id).stage).toBe("list_sent");
    expect(w.out(id).at(-1)!.status).toBe("practice");
    // A real number is refused by the helper itself, before any call is made.
    const before = w.messages.length;
    const real = await helper(site, made.key, ["reply", REAL_PHONE, "yes"]);
    expect(real.code).toBe(1);
    expect(real.text).toContain("Only a practice renter's made-up number works here");
    expect(w.messages.length).toBe(before);
    expect(w.messages.some((line) => line.status === "sent")).toBe(false);
  }, 60_000);

  it("stops with plain words on a wrong key, a key that is not one, and an address that is not https", async () => {
    const w = world();
    const made = newMacKey();
    const site = await serve(w, made.keyHash);
    const wrong = await helper(site, newMacKey().key);
    expect(wrong.code).toBe(1);
    expect(wrong.text).toContain("The site did not accept the key");
    expect((await helper(site, "hunter2")).text).toContain("does not look like a key from the site");
    expect((await helper("http://example.com", made.key)).text).toContain("must start with https://");
    expect((await helper(site, made.key, ["send"])).code).toBe(1);
  }, 60_000);

  it("the door shuts on an address after too many wrong keys", async () => {
    const w = world();
    const made = newMacKey();
    const handler = macDoorHandler(async () => ({ keyHash: made.keyHash, mac: w.mac, desk: w.desk, seen: async () => undefined }), () => NOON);
    const ask = async (key: string) => {
      const answer = { status: 0, body: null as unknown, headers: {} as Record<string, string> };
      const res = { setHeader: (name: string, value: string) => { answer.headers[name] = value; }, status: (code: number) => { answer.status = code; return res; }, json: (body: unknown) => { answer.body = body; return res; } };
      await handler({ ip: "203.0.113.9", headers: { authorization: `Bearer ${key}` }, body: Buffer.from('{"do":"next"}') } as unknown as Request, res as unknown as Response);
      return answer;
    };
    for (let i = 0; i < MAC_DOOR_AUTH_FAILURES_PER_HOUR; i += 1) expect((await ask(newMacKey().key)).status).toBe(401);
    expect(await ask(made.key)).toMatchObject({ status: 429, body: { ok: false, error: "too_many_failed_keys" } });
    resetMacDoorLimits();
    expect((await ask(made.key)).status).toBe(200);
  });
});

describe("nothing can send", () => {
  const code = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("the Mac's side of the site never calls out, runs no program and never marks a line sent", () => {
    for (const file of ["../shared/apartmentsRobotMac.ts", "./apartmentsRobotMac.ts", "./apartmentsRobotMacLive.ts"]) {
      const source = code(file);
      expect(source, file).not.toMatch(/fetch\(|twilio|sendSms|sendText|nodemailer|osascript|child_process|XMLHttpRequest|axios|https?:\/\//i);
      expect(source, file).not.toMatch(/status:\s*"(sent|draft)"/);
    }
    // "approved" is written in exactly one place: Peter's own tap, which the rules allow only on a practice renter.
    expect(code("./apartmentsRobotMac.ts").match(/status:\s*"approved"/g)).toHaveLength(1);
    expect(code("./apartmentsRobotMacLive.ts")).not.toMatch(/status:\s*"approved"\s*[,}]\s*\)?\s*\.where|set\(\{[^}]*status:\s*"approved"/);
  });

  it("the helper script's practice run (no --live flag) runs no program and reports nothing as sent; its live side is held in apartmentsRobotHelper.test.ts", () => {
    const source = code("../scripts/apartments-robot-mac-helper.mjs");
    const practice = source.slice(0, source.indexOf("const LOCAL_TEST")).replace('import { execFile } from "node:child_process";', "");
    expect(practice.length).toBeGreaterThan(1000);
    expect(practice).not.toMatch(/execFile|osascript|exec\(|spawn|chat\.db|sqlite|imessage|tell application|sms:|open -a/i);
    expect(practice).not.toMatch(/sent:\s|"sent"/);
    expect(source.match(/fetch\(/g)).toHaveLength(1);
    expect(source).toContain("fetch(DOOR,");
    expect(source).not.toMatch(/console\.(log|error)\([^)]*KEY\b/);
  });
});
