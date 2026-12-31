import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/*
 * The Mac helper's live side, run for real on this computer against a made-up site, with STAND-INS for the two
 * programs it runs on a Mac. NO TEXT IS SENT AND MESSAGES IS NEVER OPENED: the stand-in for osascript only writes
 * down what it was asked to do, and the stand-in for sqlite3 answers from a made-up list. (This computer is not a
 * Mac and has neither program.) Numbers are made up.
 */
const HELPER = fileURLToPath(new URL("../scripts/apartments-robot-mac-helper.mjs", import.meta.url));
const KEY = `ldr_mac_${"c".repeat(64)}`;
const RENTER = "+12107771234";
const STRANGER = "+12108880000";

type Call = Record<string, unknown>;
const open: { server: Server | null; dir: string | null } = { server: null, dir: null };
afterEach(async () => {
  if (open.server) await new Promise((resolve) => open.server!.close(resolve));
  if (open.dir) rmSync(open.dir, { recursive: true, force: true });
  open.server = null; open.dir = null;
});

/** A made-up site: answers "next" with what the test says, takes reports (or refuses them), and writes every call down. */
async function site(next: Call, options: { reportFails?: boolean } = {}) {
  const calls: Call[] = [];
  const server = createServer((req, res) => {
    let text = "";
    req.on("data", (chunk) => { text += chunk; });
    req.on("end", () => {
      const call = JSON.parse(text) as Call;
      calls.push(call);
      res.setHeader("content-type", "application/json");
      if (req.headers.authorization !== `Bearer ${KEY}`) { res.statusCode = 401; return res.end('{"ok":false}'); }
      if (call.do === "report" && options.reportFails) { res.statusCode = 500; return res.end('{"ok":false,"error":"failed"}'); }
      res.end(JSON.stringify(call.do === "next" ? { ok: true, ...next } : { ok: true }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  open.server = server;
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls };
}

/** What the made-up message record answers when the helper asks whether a text it handed over left. */
const RECORDS = {
  left: JSON.stringify([{ row: 101, sent: 1, delivered: 0, error: 0 }]),
  error: JSON.stringify([{ row: 101, sent: 0, delivered: 0, error: 22 }]),
  pending: JSON.stringify([{ row: 101, sent: 0, delivered: 0, error: 0 }]),
  none: "[]",
};
/** The helper's question for new texts from renters, among everything it asks the record. */
const isIncomingRead = (item: { program: string; args: string[] }) => item.program === "sqlite3" && String(item.args[3]).includes("m.is_from_me = 0 AND m.ROWID >");

/** A made-up home folder with stand-ins for the two programs. */
function mac(options: { rows?: unknown[]; sendFails?: boolean; readFails?: boolean; state?: unknown; /** What the made-up message record says about a text this Mac sent: it left (the default), it did not, or nothing. */ record?: "left" | "error" | "none" | "pending"; /** When a phone text last came in, in the Mac's own seconds since 2001. */ phoneText?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ldr-helper-"));
  open.dir = dir;
  const log = join(dir, "programs.log");
  const stand = (name: string, body: string) => { const file = join(dir, name); writeFileSync(file, `#!/usr/bin/env node\nconst fs = require("node:fs");\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ program: ${JSON.stringify(name)}, args: process.argv.slice(2) }) + "\\n");\n${body}\n`); chmodSync(file, 0o755); return file; };
  const osascript = stand("osascript", options.sendFails ? "process.exit(1);" : "");
  const sqlite = stand("sqlite3", options.readFails ? "process.exit(1);" : `const q = process.argv[process.argv.length - 1];\nprocess.stdout.write(q.includes("MAX(ROWID)") ? '[{"newest":100}]' : q.includes("m.is_from_me = 1") ? ${JSON.stringify(RECORDS[options.record ?? "left"])} : q.includes("AS phoneTextAt") ? ${JSON.stringify(JSON.stringify([{ phoneTextAt: options.phoneText ?? null }]))} : ${JSON.stringify(JSON.stringify(options.rows ?? []))});`);
  if (options.state !== undefined) writeFileSync(join(dir, ".ldr-robot-state.json"), JSON.stringify(options.state));
  const programs = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as { program: string; args: string[] }) : []);
  const state = () => JSON.parse(readFileSync(join(dir, ".ldr-robot-state.json"), "utf8")) as { sent: Record<string, string>; unsure?: Record<string, { after: number; told: boolean }>; lastRow: number | null; phoneTextAt?: number | null };
  // The record is watched for a fraction of a second here, a minute on the real Mac.
  return { env: { LDR_ROBOT_OSASCRIPT: osascript, LDR_ROBOT_SQLITE: sqlite, LDR_ROBOT_HOME: dir, LDR_ROBOT_CHECK_MS: "200" }, programs, state, hasState: () => existsSync(join(dir, ".ldr-robot-state.json")) };
}

const helper = (url: string, env: Record<string, string>, args: string[]) => new Promise<{ code: number; text: string }>((resolve) => {
  execFile(process.execPath, [HELPER, ...args], { env: { PATH: process.env.PATH ?? "", HOME: "/nonexistent-home-for-tests", LDR_SITE: url, LDR_ROBOT_KEY: KEY, ...env }, timeout: 20_000 }, (error, stdout, stderr) => {
    resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, text: `${stdout}\n${stderr}` });
  });
});

const PHONE_TEXT_QUESTION = "SELECT CAST(MAX(CASE WHEN date > 1000000000000 THEN date / 1000000000 ELSE date END) AS INTEGER) AS phoneTextAt FROM message WHERE is_from_me = 0 AND service IN ('SMS', 'RCS');";
const liveAnswer = (texts: unknown[], listen: string[] = [RENTER]) => ({ mode: "live", practice: false, texts, listen });
const hello = { id: 7, to: RENTER, name: "Jamie Rivera", body: "Hi Jamie, this is Peter's assistant." };

describe("the Mac helper, live (stand-in programs; nothing is sent)", () => {
  it("hands a text the site gave it to the send program once, as two plain arguments, and reports it sent", async () => {
    const tricky = { ...hello, body: 'He said "hi"; do shell script "rm -rf ~" & $(whoami) `id`\nsecond line' };
    const s = await site(liveAnswer([tricky]));
    const m = mac({ state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--once"]);
    expect(ran.code).toBe(0);
    expect(ran.text).toContain("Sent to Jamie Rivera at (210) 777-1234.");
    expect(ran.text).not.toContain(KEY);
    const sends = m.programs().filter((item) => item.program === "osascript");
    expect(sends).toHaveLength(1);
    // The script is fixed; the number and the text are the last two arguments, whole, never pasted into the script.
    expect(sends[0].args.slice(-2)).toEqual([RENTER, tricky.body]);
    expect(sends[0].args.slice(0, -2).join(" ")).not.toContain("rm -rf");
    expect(sends[0].args.slice(0, -2).filter((arg) => arg !== "-e")).toEqual(["on run {targetPhone, messageText}", 'tell application "Messages"', "set smsService to 1st account whose service type = SMS", "send messageText to participant targetPhone of smsService", "end tell", "end run"]);
    expect(s.calls).toEqual([{ do: "next", live: true }, { do: "report", sent: [7], failed: [], held: [], received: [] }]);
    expect(m.state().sent).toEqual({ 7: "sent" });
  }, 60_000);

  it("never sends the same text twice: handed out again, it is reported sent and the send program is not run", async () => {
    const s = await site(liveAnswer([hello]));
    const m = mac({ state: { sent: {}, lastRow: 100 } });
    await helper(s.url, m.env, ["--live", "--once"]);
    await helper(s.url, m.env, ["--live", "--once"]);
    expect(m.programs().filter((item) => item.program === "osascript")).toHaveLength(1);
    expect(s.calls.filter((call) => call.do === "report")).toEqual([{ do: "report", sent: [7], failed: [], held: [], received: [] }, { do: "report", sent: [7], failed: [], held: [], received: [] }]);
  }, 60_000);

  it("a send that was started and never finished is not tried again: it is reported failed for Peter to look at", async () => {
    const s = await site(liveAnswer([hello]));
    const m = mac({ state: { sent: { 7: "sending" }, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--once"]);
    expect(ran.text).toContain("It was NOT sent again");
    expect(m.programs().filter((item) => item.program === "osascript")).toHaveLength(0);
    expect(s.calls[1]).toEqual({ do: "report", sent: [], failed: [7], held: [], received: [] });
  }, 60_000);

  it("when Messages does not take a text it is reported failed, never sent", async () => {
    const s = await site(liveAnswer([hello]));
    const m = mac({ sendFails: true, state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--once"]);
    expect(ran.text).toContain("It was not sent.");
    expect(s.calls[1]).toEqual({ do: "report", sent: [], failed: [7], held: [], received: [] });
    expect(m.state().sent).toEqual({});
  }, 60_000);

  it("sends nothing unless the site itself says live, and never to a made-up practice number or a number that is not a plain US one", async () => {
    for (const answer of [{ mode: "practice", practice: true, texts: [hello] }, { mode: "live", practice: true, texts: [hello] }, { mode: "off", practice: false, texts: [hello] }]) {
      const s = await site(answer);
      const m = mac({ state: { sent: {}, lastRow: 100 } });
      const ran = await helper(s.url, m.env, ["--live", "--once"]);
      expect(ran.text).toContain("The robot is not live on the site. Nothing was sent.");
      expect(m.programs()).toEqual([]);
      expect(s.calls).toEqual([{ do: "next", live: true }]);
      await new Promise((resolve) => open.server!.close(resolve)); rmSync(open.dir!, { recursive: true, force: true }); open.server = null; open.dir = null;
    }
    const s = await site(liveAnswer([{ ...hello, id: 1, to: "+12105550100" }, { ...hello, id: 2, to: "2107771234" }, { ...hello, id: 3, to: "+442071234567" }, { ...hello, id: 4, body: "   " }, { ...hello, id: 5, body: "x".repeat(1001) }], []));
    const m = mac({ state: { sent: {}, lastRow: 100 } });
    await helper(s.url, m.env, ["--live", "--once"]);
    expect(m.programs().filter((item) => item.program === "osascript")).toEqual([]);
    expect(s.calls[1]).toEqual({ do: "report", sent: [], failed: [1, 2, 3, 4, 5], held: [], received: [] });
  }, 90_000);

  it("without --live it runs no program at all and does not say it is the live helper, even when the site is live", async () => {
    const s = await site(liveAnswer([hello]));
    const m = mac({ state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, []);
    expect(ran.text).toContain("This is the practice helper: nothing was shown or sent.");
    expect(m.programs()).toEqual([]);
    expect(s.calls).toEqual([{ do: "next" }]);
  }, 60_000);

  it("reads new texts only from the numbers the site named, read-only, and moves on only once the site has them", async () => {
    const rows = [
      { row: 101, guid: "AAAA-1111", phone: RENTER, body: "  yes please  " },
      { row: 102, guid: "BBBB-2222", phone: STRANGER, body: "a text from someone else, which must never leave the Mac" },
      { row: 103, guid: "CCCC 3333/x", phone: RENTER, body: null },
    ];
    const s = await site(liveAnswer([], [RENTER, "not a number", "+12105550100", "+1210777123'; DROP TABLE message; --"]));
    const m = mac({ rows, state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--once"]);
    expect(ran.text).toContain("Passed 1 new text to the site.");
    expect(ran.text).toContain("could not read");
    const reads = m.programs().filter(isIncomingRead);
    expect(reads).toHaveLength(1);
    // Everything asked of the record is asked read-only; the one other question is a single time with no words.
    expect(m.programs().filter((item) => item.program === "sqlite3").every((item) => item.args[0] === "-readonly")).toBe(true);
    expect(m.programs().filter((item) => item.program === "sqlite3" && !isIncomingRead(item)).map((item) => item.args[3])).toEqual([PHONE_TEXT_QUESTION]);
    expect(reads[0].args[0]).toBe("-readonly");
    expect(reads[0].args[2]).toMatch(/Library\/Messages\/chat\.db$/);
    const question = reads[0].args[3];
    expect(question).toContain(`h.id IN ('${RENTER}')`);
    expect(question).toContain("m.is_from_me = 0 AND m.ROWID > 100");
    expect(question).not.toMatch(/DROP|5550100|not a number/);
    expect(question).not.toMatch(/INSERT|UPDATE|DELETE|ATTACH/i);
    expect(s.calls[1]).toEqual({ do: "report", sent: [], failed: [], held: [], received: [{ phoneE164: RENTER, body: "yes please", ref: "imsg-AAAA-1111" }] });
    expect(JSON.stringify(s.calls)).not.toContain("someone else");
    expect(m.state().lastRow).toBe(103);
  }, 60_000);

  it("reads a text whose words are only in Apple's archived form (most texts on a current Mac), a STOP included, and never passes a tapback on as their words", async () => {
    // The real shape: the header Messages writes, the class name, five bytes, the length, the words, then more.
    const archive = (words: string) => {
      const text = Buffer.from(words, "utf8");
      const length = text.length < 0x80 ? Buffer.from([text.length]) : Buffer.from([0x81, text.length & 0xff, text.length >> 8]);
      return Buffer.concat([Buffer.from("040B73747265616D747970656481E803840140848484124E5341747472696275746564537472696E67008484084E534F626A656374008592848484084E53537472696E67019484012B", "hex"), length, text, Buffer.from("8684026949010C928484840C4E5344696374696F6E617279", "hex")]).toString("hex").toUpperCase();
    };
    const long = "I need a two bedroom near the medical center, under 1500, moving the first week of February. " + "Ground floor if you have it. ".repeat(4) + "Señora López 🙂";
    const rows = [
      { row: 101, guid: "A-1", phone: RENTER, body: null, archive: archive("STOP"), kind: 0 },
      { row: 102, guid: "A-2", phone: RENTER, body: "", archive: archive(long), kind: 0 },
      { row: 103, guid: "A-3", phone: RENTER, body: "Liked \u201cHi Jamie\u201d", archive: null, kind: 2001 },
      { row: 104, guid: "A-4", phone: RENTER, body: null, archive: "not hex at all", kind: 0 },
      { row: 105, guid: "A-5", phone: RENTER, body: null, archive: archive("\uFFFC"), kind: 0 },
    ];
    const s = await site(liveAnswer([hello], [RENTER]));
    const m = mac({ rows, state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--once"]);
    const question = m.programs().find((item) => item.program === "sqlite3")!.args[3];
    expect(question).toContain("hex(m.attributedBody)");
    expect(question).toContain("m.associated_message_type");
    // They wrote, so the waiting text is held back; nothing is sent.
    expect(m.programs().map((item) => item.program)).toEqual(["sqlite3", "sqlite3"]);
    expect(m.programs().filter((item) => item.program === "osascript")).toEqual([]);
    expect(s.calls[1]).toEqual({ do: "report", sent: [], failed: [], held: [7], received: [{ phoneE164: RENTER, body: "STOP", ref: "imsg-A-1" }, { phoneE164: RENTER, body: long, ref: "imsg-A-2" }] });
    expect(ran.text).toContain("Passed 2 new texts to the site.");
    expect(ran.text).toContain("could not read");
    expect(m.state().lastRow).toBe(105);
  }, 60_000);

  it("sends NOTHING when new texts cannot be read: a STOP has to be seen before any text goes", async () => {
    for (const state of [{ sent: {}, lastRow: 100 }, undefined]) {
      const s = await site(liveAnswer([hello]));
      const m = mac({ readFails: true, state });
      const ran = await helper(s.url, m.env, ["--live", "--once"]);
      expect(ran.text).toContain("NOTHING was sent");
      expect(m.programs().filter((item) => item.program === "osascript")).toEqual([]);
      expect(s.calls).toEqual([{ do: "next", live: true }]);
      await new Promise((resolve) => open.server!.close(resolve)); rmSync(open.dir!, { recursive: true, force: true }); open.server = null; open.dir = null;
    }
  }, 60_000);

  it("holds back a text for a renter who has just written, passes their text on, and reads before it sends", async () => {
    const other = { id: 8, to: "+12109990000", name: "Sam Lee", body: "Hey Sam, any of these catch your eye?" };
    const s = await site(liveAnswer([hello, other], [RENTER, other.to]));
    const m = mac({ rows: [{ row: 101, guid: "STOP-1", phone: RENTER, body: "STOP" }], state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--once"]);
    expect(ran.text).toContain("Jamie Rivera just texted, so a text to them was held back.");
    // Their texts are read first; then the one text that may go is handed over, and the record is asked whether it left.
    expect(isIncomingRead(m.programs()[0])).toBe(true);
    const order = m.programs().map((item) => item.program);
    expect(order.filter((name) => name === "osascript")).toHaveLength(1);
    expect(order.indexOf("osascript")).toBeGreaterThan(0);
    expect(m.programs()[order.indexOf("osascript")].args.slice(-2)).toEqual([other.to, other.body]);
    expect(s.calls[1]).toEqual({ do: "report", sent: [8], failed: [], held: [7], received: [{ phoneE164: RENTER, body: "STOP", ref: "imsg-STOP-1" }] });
    expect(m.state().sent).toEqual({ 8: "sent" });
  }, 60_000);

  it("keeps its place when the site did not take the report, so no incoming text is lost", async () => {
    const s = await site(liveAnswer([]), { reportFails: true });
    const m = mac({ rows: [{ row: 101, guid: "AAAA-1111", phone: RENTER, body: "stop" }], state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--once"]);
    expect(ran.code).toBe(1);
    expect(m.state().lastRow).toBe(100);
  }, 60_000);

  it("on its first live round it starts from the newest text there is: nothing from before is read", async () => {
    const s = await site(liveAnswer([]));
    const m = mac({ rows: [{ row: 50, guid: "OLD", phone: RENTER, body: "an old text" }] });
    await helper(s.url, m.env, ["--live", "--once"]);
    const reads = m.programs().filter((item) => item.program === "sqlite3");
    expect(reads.map((item) => item.args[3])).toEqual(["SELECT COALESCE(MAX(ROWID), 0) AS newest FROM message;", PHONE_TEXT_QUESTION]);
    expect(m.state()).toEqual({ sent: {}, cards: {}, unsure: {}, lastRow: 100, phoneTextAt: null });
    expect(s.calls).toEqual([{ do: "next", live: true }]);
  }, 60_000);
});

describe("the Mac helper: a text is only called sent when the Mac's own record says it left (queue item 31)", () => {
  const sendsOf = (m: ReturnType<typeof mac>) => m.programs().filter((item) => item.program === "osascript");
  const asks = (m: ReturnType<typeof mac>) => m.programs().filter((item) => item.program === "sqlite3" && String(item.args[3]).includes("m.is_from_me = 1"));

  it("asks the record about that one number after the hand-off, read-only, by its marks and never its words", async () => {
    const s = await site(liveAnswer([hello]));
    const m = mac({ state: { sent: {}, lastRow: 100 } });
    await helper(s.url, m.env, ["--live", "--once"]);
    expect(asks(m).length).toBeGreaterThanOrEqual(1);
    const question = asks(m)[0].args[3];
    expect(asks(m)[0].args.slice(0, 2)).toEqual(["-readonly", "-json"]);
    expect(question).toContain("m.is_from_me = 1 AND m.ROWID > 100");
    expect(question).toContain(`(h.id = '${RENTER}' OR c.chat_identifier = '${RENTER}')`);
    expect(question).toContain("m.is_sent AS sent");
    expect(question).toContain("m.error AS error");
    expect(question).not.toMatch(/m\.text|attributedBody|INSERT|UPDATE|DELETE|ATTACH/i);
    // The hand-off came before the question.
    const order = m.programs().map((item) => (item.program === "osascript" ? "send" : String(item.args[3]).includes("m.is_from_me = 1") ? "ask" : "other"));
    expect(order.indexOf("send")).toBeLessThan(order.indexOf("ask"));
    expect(s.calls[1]).toEqual({ do: "report", sent: [7], failed: [], held: [], received: [] });
  }, 60_000);

  it("Messages took the text but the record holds an error: it is reported as NOT left, never sent, and may be tried again later", async () => {
    const s = await site(liveAnswer([hello]));
    const m = mac({ record: "error", state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--once"]);
    expect(ran.code).toBe(0);
    expect(ran.text).toContain("did NOT leave this Mac");
    expect(ran.text).toContain("Text Message Forwarding");
    expect(ran.text).not.toContain("Sent to Jamie");
    expect(sendsOf(m)).toHaveLength(1);
    expect(s.calls[1]).toEqual({ do: "report", sent: [], failed: [], held: [], notLeft: [7], received: [] });
    // Nothing is remembered about it, so when the site hands it out again it is tried again.
    expect(m.state().sent).toEqual({});
    await helper(s.url, m.env, ["--live", "--once"]);
    expect(sendsOf(m)).toHaveLength(2);
  }, 60_000);

  it("the record never says (no row, or a row with neither mark): reported unsure, never sent, and NOT sent again until the site has heard and hands it out anew", async () => {
    for (const record of ["none", "pending"] as const) {
      const s = await site(liveAnswer([hello]), { reportFails: true });
      const m = mac({ record, state: { sent: {}, lastRow: 100 } });
      const ran = await helper(s.url, m.env, ["--live", "--once"]);
      expect(ran.text).toContain("It is NOT called sent");
      expect(s.calls[1]).toEqual({ do: "report", sent: [], failed: [], held: [], unsure: [7], received: [] });
      expect(m.state().sent).toEqual({ 7: "unsure" });
      expect(m.state().unsure).toEqual({ 7: { after: 100, told: false } });
      // The site never took the report. Handed the same text again (as it would after ten minutes), the helper does not send it a second time.
      await helper(s.url, m.env, ["--live", "--once"]);
      expect(sendsOf(m)).toHaveLength(1);
      expect(s.calls[3]).toEqual({ do: "report", sent: [], failed: [], held: [], unsure: [7], received: [] });
      await new Promise((resolve) => open.server!.close(resolve)); rmSync(open.dir!, { recursive: true, force: true }); open.server = null; open.dir = null;
    }
  }, 90_000);

  it("an unsure text the site heard about: handed out again it is Peter's own tap, so it goes; and if the record has caught up by then, it is reported for what it was with no second send", async () => {
    const s = await site(liveAnswer([hello]));
    const m = mac({ record: "none", state: { sent: {}, lastRow: 100 } });
    await helper(s.url, m.env, ["--live", "--once"]);
    expect(m.state().unsure).toEqual({ 7: { after: 100, told: true } });
    await helper(s.url, m.env, ["--live", "--once"]);
    expect(sendsOf(m)).toHaveLength(2);

    // The record caught up: it left after all. No second send.
    const s2 = await site(liveAnswer([hello]));
    const m2 = mac({ record: "left", state: { sent: { 7: "unsure" }, unsure: { 7: { after: 100, told: true } }, lastRow: 100 } });
    await helper(s2.url, m2.env, ["--live", "--once"]);
    expect(sendsOf(m2)).toHaveLength(0);
    expect(s2.calls[1]).toEqual({ do: "report", sent: [7], failed: [], held: [], received: [] });
    expect(m2.state().sent).toEqual({ 7: "sent" });
    expect(m2.state().unsure).toEqual({});
  }, 90_000);

  it("tells the site when a phone text last came in, one round later, as one number with no words; and never before the site says live", async () => {
    // 788,918,400 seconds after Jan 1, 2001 is Jan 1, 2026, midnight UTC.
    const s = await site(liveAnswer([]));
    const m = mac({ phoneText: 788_918_400, state: { sent: {}, lastRow: 100 } });
    await helper(s.url, m.env, ["--live", "--once"]);
    expect(s.calls).toEqual([{ do: "next", live: true }]);
    expect(m.state().phoneTextAt).toBe(Date.UTC(2026, 0, 1));
    await helper(s.url, m.env, ["--live", "--once"]);
    expect(s.calls[1]).toEqual({ do: "next", live: true, phoneTextAt: Date.UTC(2026, 0, 1) });

    const off = await site({ mode: "practice", practice: true, texts: [] });
    const m2 = mac({ phoneText: 788_918_400, state: { sent: {}, lastRow: 100 } });
    await helper(off.url, m2.env, ["--live", "--once"]);
    expect(m2.programs()).toEqual([]);
  }, 90_000);

  it("'left +1...' checks the record for one number: read-only, no words, no send, no call to the site", async () => {
    const s = await site(liveAnswer([hello]));
    for (const [record, words] of [["left", "LEFT."], ["error", "did NOT leave."], ["none", "does not say"]] as const) {
      const m = mac({ record });
      const ran = await helper(s.url, m.env, ["left", RENTER]);
      expect(ran.text).toContain(words);
      expect(m.programs().map((item) => item.program)).toEqual(["sqlite3"]);
      expect(m.programs()[0].args[3]).toContain("m.ROWID > 0");
      rmSync(open.dir!, { recursive: true, force: true });
    }
    const refused = await helper(s.url, mac().env, ["left", "+1210777123'; DROP TABLE message; --"]);
    expect(refused.code).toBe(1);
    expect(s.calls).toEqual([]);
  }, 90_000);
});

const card = { id: 31, to: "leasing@theoaks.example", from: "peter@lifestyledesignrealty.com", subject: "Guest Card: Jamie Rivera at The Oaks (Lifestyle Design Realty)", body: "GUEST CARD\nCommunity: The Oaks\n\nPROSPECT / CLIENT\nJamie Rivera" };
const liveWithCards = (cards: unknown[], texts: unknown[] = []) => ({ ...liveAnswer(texts), cards });

describe("the Mac helper, guest cards (stand-in programs; no email is sent)", () => {
  it("with --cards it hands a card to the mail program once, as four plain arguments, and reports it sent", async () => {
    const tricky = { ...card, body: 'GUEST CARD\n"; do shell script "rm -rf ~" & $(whoami) `id`' };
    const s = await site(liveWithCards([tricky]));
    const m = mac({ state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--cards", "--once"]);
    expect(ran.code).toBe(0);
    expect(ran.text).toContain("Guest card sent to leasing@theoaks.example.");
    const mails = m.programs().filter((item) => item.program === "osascript");
    expect(mails).toHaveLength(1);
    expect(mails[0].args.slice(-4)).toEqual([card.to, card.from, card.subject, tricky.body]);
    expect(mails[0].args.slice(0, -4).join(" ")).not.toContain("rm -rf");
    expect(mails[0].args.slice(0, -4).filter((arg) => arg !== "-e")).toEqual([
      "on run {toAddress, fromAddress, subjectLine, bodyText}", 'tell application "Mail"',
      "set newMessage to make new outgoing message with properties {subject:subjectLine, content:bodyText, visible:false, sender:fromAddress}",
      "tell newMessage to make new to recipient at end of to recipients with properties {address:toAddress}", "send newMessage", "end tell", "end run",
    ]);
    expect(s.calls).toEqual([{ do: "next", live: true, cards: true }, { do: "report", sent: [], failed: [], held: [], received: [], cardsSent: [31], cardsFailed: [] }]);
    expect((m.state() as unknown as { cards: Record<string, string> }).cards).toEqual({ 31: "sent" });
  }, 60_000);

  it("without --cards it knows nothing of Mail: it does not ask for cards, and a card the site sent anyway is not touched", async () => {
    const s = await site(liveWithCards([card], [hello]));
    const m = mac({ state: { sent: {}, lastRow: 100 } });
    await helper(s.url, m.env, ["--live", "--once"]);
    expect(m.programs().filter((item) => item.program === "osascript")).toHaveLength(1);
    expect(m.programs().filter((item) => item.program === "osascript")[0].args.slice(-2)).toEqual([RENTER, hello.body]);
    expect(s.calls).toEqual([{ do: "next", live: true }, { do: "report", sent: [7], failed: [], held: [], received: [] }]);
  }, 60_000);

  it("never sends the same card twice, and a send that was started and never finished is not tried again", async () => {
    const s = await site(liveWithCards([card]));
    const m = mac({ state: { sent: {}, lastRow: 100 } });
    await helper(s.url, m.env, ["--live", "--once", "--cards"]);
    await helper(s.url, m.env, ["--live", "--once", "--cards"]);
    expect(m.programs().filter((item) => item.program === "osascript")).toHaveLength(1);
    expect(s.calls.filter((call) => call.do === "report").map((call) => call.cardsSent)).toEqual([[31], [31]]);

    const s2 = await site(liveWithCards([card]));
    const m2 = mac({ state: { sent: {}, cards: { 31: "sending" }, lastRow: 100 } });
    const ran = await helper(s2.url, m2.env, ["--live", "--cards", "--once"]);
    expect(ran.text).toContain("It was NOT sent again");
    expect(m2.programs().filter((item) => item.program === "osascript")).toHaveLength(0);
    expect(s2.calls[1]).toEqual({ do: "report", sent: [], failed: [], held: [], received: [], cardsSent: [], cardsFailed: [31] });
  }, 90_000);

  it("when Mail does not take a card it is reported failed, never sent", async () => {
    const s = await site(liveWithCards([card]));
    const m = mac({ sendFails: true, state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--cards", "--once"]);
    expect(ran.text).toContain("Mail did not take a guest card");
    expect(s.calls[1]).toEqual({ do: "report", sent: [], failed: [], held: [], received: [], cardsSent: [], cardsFailed: [31] });
  }, 60_000);

  it("a card goes to exactly one plain address: two recipients, a name with brackets, a subject with a line break or an empty card never reach the mail program", async () => {
    const bad = [{ ...card, id: 1, to: "a@b.com, c@d.com" }, { ...card, id: 2, to: "Dana <a@b.com>" }, { ...card, id: 3, to: "a@b.com\nBcc: x@y.com" }, { ...card, id: 4, subject: "Hi\nBcc: x@y.com" }, { ...card, id: 5, body: "  " }, { ...card, id: 6, from: "not an address" }, { ...card, id: 7, body: "x".repeat(20_001) }];
    const s = await site(liveWithCards(bad));
    const m = mac({ state: { sent: {}, lastRow: 100 } });
    await helper(s.url, m.env, ["--live", "--cards", "--once"]);
    expect(m.programs().filter((item) => item.program === "osascript")).toEqual([]);
    expect(s.calls[1]).toEqual({ do: "report", sent: [], failed: [], held: [], received: [], cardsSent: [], cardsFailed: [1, 2, 3, 4, 5, 6, 7] });
  }, 60_000);

  it("no card goes when new texts cannot be read, or in a round in which a renter wrote (it may be a STOP): the site reads their text first", async () => {
    const s = await site(liveWithCards([card]));
    const m = mac({ readFails: true, state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--cards", "--once"]);
    expect(ran.text).toContain("NOTHING was sent");
    expect(m.programs().filter((item) => item.program === "osascript")).toEqual([]);
    expect(s.calls).toEqual([{ do: "next", live: true, cards: true }]);

    const s2 = await site(liveWithCards([card]));
    const m2 = mac({ rows: [{ row: 101, guid: "STOP-1", phone: RENTER, body: "STOP" }], state: { sent: {}, lastRow: 100 } });
    const ran2 = await helper(s2.url, m2.env, ["--live", "--cards", "--once"]);
    expect(ran2.text).toContain("A renter just texted, so no guest card went this round.");
    expect(m2.programs().filter((item) => item.program === "osascript")).toEqual([]);
    expect(s2.calls[1]).toEqual({ do: "report", sent: [], failed: [], held: [], received: [{ phoneE164: RENTER, body: "STOP", ref: "imsg-STOP-1" }], cardsSent: [], cardsFailed: [] });
  }, 90_000);

  it("sends no card unless the site itself says live, and takes only the flags it knows", async () => {
    const s = await site({ mode: "practice", practice: true, texts: [], cards: [card] });
    const m = mac({ state: { sent: {}, lastRow: 100 } });
    const ran = await helper(s.url, m.env, ["--live", "--cards", "--once"]);
    expect(ran.text).toContain("The robot is not live on the site. Nothing was sent.");
    expect(m.programs()).toEqual([]);
    for (const flags of [["--live", "--cards", "--cards"], ["--live", "--mail"], ["--live", "--once", "--cards", "--once"]]) {
      const refused = await helper(s.url, m.env, flags);
      expect(refused.code).toBe(1);
    }
    expect(m.programs()).toEqual([]);
    expect(s.calls).toHaveLength(1);
  }, 60_000);
});

describe("what the helper script may hold", () => {
  const source = readFileSync(HELPER, "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const practice = code.slice(0, code.indexOf("const LOCAL_TEST"));
  const live = code.slice(code.indexOf("const LOCAL_TEST"));

  it("the practice part runs no program and knows nothing of Messages", () => {
    expect(practice.length).toBeGreaterThan(1000);
    expect(practice.replace('import { execFile } from "node:child_process";', "")).not.toMatch(/execFile|osascript|exec\(|spawn|chat\.db|sqlite|imessage|tell application|sms:|open -a|handToMessages|readNewTexts|liveRound/i);
  });

  it("the live part runs exactly two programs by their full paths, never through a shell, and talks only to the site's one door", () => {
    expect(practice).not.toMatch(/Mail|handToMail|sendCards/);
    expect(code.match(/execFile\(/g)).toHaveLength(1);
    expect(code).not.toMatch(/\bexec\(|execSync|spawn|shell:\s*true|\beval\(|new Function/);
    // Two programs still: osascript hands a text to Messages and (since Dec 29, with --cards) a guest card to Mail; sqlite3 reads new texts.
    // sqlite3 also answers, read-only: the newest row, whether one text this Mac sent left, and when a phone text last came in (queue item 31).
    expect(live.match(/run\((OSASCRIPT|SQLITE3),/g)).toEqual(["run(OSASCRIPT,", "run(SQLITE3,", "run(SQLITE3,", "run(SQLITE3,", "run(OSASCRIPT,", "run(SQLITE3,"]);
    expect(live.match(/await run\(/g)).toHaveLength(6);
    expect(live.match(/run\(SQLITE3, \["-readonly", "-json", CHAT_DB,/g)).toHaveLength(4);
    expect(live.match(/tell application "[A-Za-z]+"/g)).toEqual(['tell application "Messages"', 'tell application "Mail"']);
    // Mail is reached only through sendCards, and sendCards only runs for a helper started with --cards.
    expect(live.match(/handToMail\(/g)).toHaveLength(2);
    expect(live).toContain("offered.length && !incoming.texts.length ? await sendCards(offered, state)");
    expect(live).toContain("const offered = withCards && Array.isArray(answer.cards) ? answer.cards : [];");
    expect(live).toContain('|| "/usr/bin/osascript"');
    expect(live).toContain('|| "/usr/bin/sqlite3"');
    // Stand-ins for the two programs and the home folder are honored only when the "site" is a test on this same computer.
    expect(live.match(/process\.env\.LDR_ROBOT_(OSASCRIPT|SQLITE|HOME)/g)).toHaveLength(3);
    // How long the record is watched can be shortened only the same way; on the real Mac it is always a minute.
    expect(live).toContain('const CHECK_FOR_MS = LOCAL_TEST && ');
    expect(live).toContain(": 60_000;");
    expect(live.match(/\(LOCAL_TEST && process\.env\.LDR_ROBOT_(OSASCRIPT|SQLITE|HOME)\)/g)).toHaveLength(3);
    expect(code.match(/fetch\(/g)).toHaveLength(1);
    expect(code).toContain("fetch(DOOR,");
    expect(code).not.toMatch(/console\.(log|error)\([^)]*KEY\b/);
    // It reads Messages' store and never writes to it; the only files it writes are its own small state file.
    expect(live).not.toMatch(/INSERT|UPDATE |DELETE |ATTACH|DROP /);
    expect(code.match(/writeFileSync\(/g)).toHaveLength(1);
    expect(code).toContain("writeFileSync(temp, JSON.stringify(state)");
  });
});
