import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RobotMode } from "../shared/apartmentsRobotDesk";
import type { SendMode } from "../shared/apartmentsRobotSend";
import { MAC_QUIET_AFTER_MS, centralClock, dueForMac, macWatch, robotIsListening } from "../shared/apartmentsRobotWatch";

/* Made-up renters only. Nothing here can send, and the last test holds the watch itself to that. */
const NOON = new Date("2026-12-28T18:00:00Z"); // noon Central, a Monday
const MIN = 60 * 1000;
const ago = (minutes: number, from: Date = NOON) => new Date(from.getTime() - minutes * MIN);
const REAL = "+12105551234";
const PRACTICE = "+12105550101";

type Stage = "new" | "hello_sent" | "list_sent" | "tour_wanted" | "tour_set" | "followed_up" | "with_peter" | "stopped";
const thread = (id: number, change: Partial<{ sandbox: boolean; phoneE164: string; paused: boolean; stage: Stage; optedOutAt: Date | null }> = {}) => ({ id, sandbox: false, phoneE164: REAL, paused: false, stage: "hello_sent" as Stage, optedOutAt: null as Date | null, ...change });
type Status = "practice" | "draft" | "approved" | "sent" | "dropped" | "received" | "open" | "done" | "rehearsed";
const text = (threadId: number, change: Partial<{ status: Status; direction: "out" | "in" | "note"; kind: "text" | "tell_peter" | "guest_card"; createdAt: Date; settledAt: Date | null; notBefore: Date | null }> = {}) => ({
  threadId, direction: "out" as "out" | "in" | "note", kind: "text" as "text" | "tell_peter" | "guest_card", status: "approved" as Status, createdAt: ago(20), settledAt: ago(20) as Date | null, notBefore: ago(12) as Date | null, ...change,
});
const watch = (change: Partial<{ mode: RobotMode; send: SendMode; connected: boolean; seenAt: string | Date | null; threads: ReturnType<typeof thread>[]; lines: ReturnType<typeof text>[]; now: Date }> = {}) => macWatch({
  mode: change.mode ?? "live", send: change.send ?? "auto", mac: { connected: change.connected ?? true, seenAt: change.seenAt === undefined ? ago(45).toISOString() : change.seenAt },
  threads: change.threads ?? [thread(1)], lines: change.lines ?? [text(1)], now: change.now ?? NOON,
});

describe("watching the Mac: when Peter is told", () => {
  it("says a text is waiting when the Mac has been quiet for 30 minutes", () => {
    const result = watch();
    expect(result).toMatchObject({ state: "texts_waiting", waiting: 1, why: "quiet" });
    expect(result.notice).toBe("1 text is waiting to go out, and your Mac has not asked since 11:15 AM. Check that your Mac is on and awake and its helper is running.");
  });

  it("counts every text that is ready and says so in the plural", () => {
    const result = watch({ threads: [thread(1), thread(2, { phoneE164: "+12105551235" })], lines: [text(1), text(2), text(2, { status: "sent" })] });
    expect(result.waiting).toBe(2);
    expect(result.notice).toContain("2 texts are waiting to go out");
  });

  it("says nothing while the Mac is asking", () => {
    expect(watch({ seenAt: ago(4).toISOString() })).toEqual({ state: "fine", waiting: 0, why: null, notice: null });
    // The time it last asked is saved every five minutes at most, so anything under 30 minutes is not quiet.
    expect(watch({ seenAt: new Date(NOON.getTime() - MAC_QUIET_AFTER_MS + 1000) }).state).toBe("fine");
    expect(watch({ seenAt: new Date(NOON.getTime() - MAC_QUIET_AFTER_MS) }).state).toBe("texts_waiting");
  });

  it("says nothing unless the robot is live with a way of sending picked", () => {
    for (const mode of ["off", "practice"] as const) expect(watch({ mode, connected: false, seenAt: null }).state).toBe("fine");
    expect(watch({ send: "off", connected: false, seenAt: null }).state).toBe("fine");
    expect(watch({ send: "approve" }).state).toBe("texts_waiting");
  });

  it("tells a Mac with no key and a helper that never asked apart", () => {
    expect(watch({ connected: false, seenAt: null })).toMatchObject({ state: "texts_waiting", why: "no_key", notice: "1 text is waiting to go out, and your Mac has no key. Nothing can send until its helper is set up." });
    expect(watch({ seenAt: null })).toMatchObject({ state: "texts_waiting", why: "never_asked" });
    expect(watch({ seenAt: null }).notice).toContain("has not asked for it yet");
    expect(watch({ seenAt: "not a date" }).why).toBe("never_asked");
  });

  it("names the day when the Mac last asked on another day", () => {
    expect(watch({ seenAt: "2026-12-27T22:05:00Z" }).notice).toContain("has not asked since Dec 27, 4:05 PM.");
    expect(centralClock(new Date("2026-12-28T15:07:00Z"), NOON)).toBe("9:07 AM");
  });
});

describe("watching the Mac: what counts as waiting", () => {
  const due = (t: Partial<Parameters<typeof thread>[1]> = {}, l: Partial<Parameters<typeof text>[1]> = {}, now = NOON) => dueForMac(thread(1, t), text(1, l), now);

  it("is a real renter's approved text whose wait is over", () => {
    expect(due()).toBe(true);
  });

  it("is not a text still waiting for its minute, for a tap, or one already dealt with", () => {
    expect(due({}, { notBefore: new Date(NOON.getTime() + MIN) })).toBe(false);
    expect(due({}, { notBefore: null })).toBe(false);
    for (const status of ["draft", "practice", "sent", "dropped", "rehearsed"] as const) expect(due({}, { status })).toBe(false);
    expect(due({}, { direction: "note", kind: "tell_peter" })).toBe(false);
    expect(due({}, { direction: "in" })).toBe(false);
  });

  it("is never a practice renter's text", () => {
    expect(due({ sandbox: true, phoneE164: PRACTICE })).toBe(false);
    expect(due({ sandbox: true })).toBe(false);
    expect(due({ phoneE164: PRACTICE })).toBe(false);
  });

  it("is not a text on a paused conversation, outside texting hours, or with an approval over 12 hours old", () => {
    expect(due({ paused: true })).toBe(false);
    const night = new Date("2026-12-29T03:00:00Z"); // 9 PM Central
    expect(due({}, { createdAt: ago(30, night), settledAt: ago(30, night), notBefore: ago(20, night) }, night)).toBe(false);
    const early = new Date("2026-12-28T14:59:00Z"); // 8:59 AM Central
    expect(due({}, { createdAt: ago(30, early), settledAt: ago(30, early), notBefore: ago(20, early) }, early)).toBe(false);
    expect(due({}, { createdAt: ago(13 * 60), settledAt: ago(13 * 60), notBefore: ago(12 * 60 + 50) })).toBe(false);
  });

  it("after a stop, is only the stop confirmation, and that one at any hour", () => {
    const night = new Date("2026-12-29T03:00:00Z");
    const stoppedAt = ago(10, night);
    expect(dueForMac(thread(1, { stage: "stopped", optedOutAt: stoppedAt }), text(1, { createdAt: ago(9, night), settledAt: ago(9, night), notBefore: ago(8, night) }), night)).toBe(true);
    // A text written before they said stop never counts again.
    expect(dueForMac(thread(1, { stage: "stopped", optedOutAt: stoppedAt }), text(1, { createdAt: ago(60, night), settledAt: ago(60, night), notBefore: ago(50, night) }), night)).toBe(false);
    expect(dueForMac(thread(1, { stage: "stopped" }), text(1), NOON)).toBe(false);
  });

  it("does not count a text whose conversation is not on hand", () => {
    expect(watch({ threads: [], lines: [text(9)] }).state).toBe("fine");
  });
});

describe("watching the Mac: replies nobody is reading", () => {
  it("says so in texting hours when the robot is talking with a real renter and nothing is waiting", () => {
    const result = watch({ lines: [] });
    expect(result).toMatchObject({ state: "not_listening", waiting: 0, why: "quiet" });
    expect(result.notice).toBe("The robot is live, but your Mac has not asked since 11:15 AM. Replies from renters are not being read. Check that your Mac is on and awake and its helper is running.");
    expect(watch({ lines: [], connected: false, seenAt: null }).notice).toContain("your Mac has no key");
    expect(watch({ lines: [], seenAt: null }).notice).toContain("has not asked yet");
  });

  it("stays quiet at night, so a sleeping Mac raises no flag before nine", () => {
    expect(watch({ lines: [], now: new Date("2026-12-29T03:00:00Z"), seenAt: "2026-12-29T01:00:00Z" }).state).toBe("fine");
    expect(watch({ lines: [], now: new Date("2026-12-28T13:00:00Z"), seenAt: "2026-12-28T05:00:00Z" }).state).toBe("fine");
  });

  it("stays quiet when the robot is talking with nobody real", () => {
    expect(robotIsListening(thread(1))).toBe(true);
    for (const row of [thread(1, { paused: true }), thread(1, { stage: "with_peter" }), thread(1, { stage: "stopped" }), thread(1, { optedOutAt: ago(5) }), thread(1, { sandbox: true, phoneE164: PRACTICE }), thread(1, { phoneE164: PRACTICE })]) {
      expect(robotIsListening(row)).toBe(false);
      expect(watch({ lines: [], threads: [row] }).state).toBe("fine");
    }
    expect(watch({ lines: [], threads: [] }).state).toBe("fine");
  });
});

describe("watching the Mac: what it can never do", () => {
  it("puts no number, name or figure of a renter in the line", () => {
    for (const result of [watch(), watch({ lines: [] }), watch({ connected: false, seenAt: null }), watch({ seenAt: null })]) {
      expect(result.notice).not.toMatch(/\+1|555|\$|%/);
      expect(result.notice!.length).toBeLessThan(220);
    }
  });

  it("only looks: it sends nothing, calls nothing and writes nothing", () => {
    for (const file of ["shared/apartmentsRobotWatch.ts", "server/apartmentsRobotWatchLive.ts"]) {
      const code = readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/\bfetch\s*\(|https?:\/\/|node:http|node:child_process|notifyOwner|sendSms|sendEmail|nodemailer|twilio|osascript/i);
      expect(code, file).not.toMatch(/\.(insert|update|delete)\s*\(|setSiteSetting/);
    }
  });

  it("is shown only to the people who have the Robot tab, and the office opens even if it fails", () => {
    const code = readFileSync(new URL("./apartmentsRobotWatchLive.ts", import.meta.url), "utf8");
    expect(code).toMatch(/if \(!seesRobotDesk\(\{[^}]*\}\)\) return null;/);
    expect(code).toMatch(/catch \{ return null; \}/);
    // While the robot is not live the robot's tables are not read at all.
    expect(code.indexOf('if (mode !== "live") return FINE;')).toBeGreaterThan(-1);
    expect(code.indexOf('if (mode !== "live") return FINE;')).toBeLessThan(code.indexOf("db.select("));
  });
});
