#!/usr/bin/env node
/**
 * The texting robot's helper for Peter's Mac (practice: Dec 24, 2026; the real-send step: Dec 28, 2026).
 *
 * TWO WAYS TO RUN IT.
 *
 * 1. Practice (no flag). IT CANNOT SEND A TEXT this way. It asks the site for the practice texts Peter approved
 *    on the Robot tab (made-up practice renters only), prints each one, and tells the site "shown".
 *
 * 2. Live (the --live flag). Only does anything when the SITE also says the robot is live, which only Peter can
 *    turn on. It asks the site every 15 seconds for approved texts whose wait is over and hands each one to the
 *    Messages app on this Mac, which sends it from his iPhone number (the iPhone needs "Text Message Forwarding"
 *    on for this Mac). It also reads NEW texts that came in from numbers the site names (renters with an open
 *    robot conversation) and passes them to the site so the robot can answer. It reads nothing else: no other
 *    conversation, no contacts, no files.
 *    It runs two programs that ship with every Mac and nothing else: /usr/bin/osascript (to hand a text to
 *    Messages) and /usr/bin/sqlite3 (to read new texts, read-only). Reading texts needs "Full Disk Access" for
 *    Terminal (System Settings, Privacy & Security). The first real text needs Peter's own go.
 *    A TEXT IS ONLY CALLED SENT WHEN THE MAC'S OWN MESSAGE RECORD SAYS IT LEFT (Dec 30, 2026). Messages accepts a
 *    text even when the iPhone is not passing texts to this Mac, and writes the failure into its record afterwards.
 *    So after each hand-off the helper looks that one text up (its sent and error marks only, never its words) for
 *    up to a minute and tells the site: it left, it did not leave, or the record does not say.
 *
 * 3. Guest cards (--live --cards; Dec 29, 2026). Only does anything when the SITE says guest cards are switched on,
 *    which is locked off until Peter's go. It hands each guest card the site gives it to the Mail app on this Mac,
 *    which sends it from his own work email to that community's leasing office. Same program as for texts
 *    (/usr/bin/osascript); the address, subject and words are plain arguments. No card goes in a round in which a
 *    renter's new text came in or new texts could not be read. Without --cards this helper knows nothing of Mail.
 *
 * Needs: Node 18 or newer. No packages to install.
 *
 * Set up (Peter does these himself; nobody else ever sees the key):
 *   1. On the site, open /apartments/admin, "Texting robot", and press "Make a key for my Mac". Copy the key.
 *   2. In Terminal on the Mac:   nano ~/.ldr-robot-key     paste the key, save, close.
 *   3. Then:                     chmod 600 ~/.ldr-robot-key
 *
 * Use:
 *   node apartments-robot-mac-helper.mjs                 ask once, show what is waiting (practice)
 *   node apartments-robot-mac-helper.mjs --watch         keep asking once a minute (practice; Ctrl-C to stop)
 *   node apartments-robot-mac-helper.mjs reply +12105550100 "yes"
 *                                                        pretend a practice renter texted back (555-01xx numbers only)
 *   node apartments-robot-mac-helper.mjs --live          LIVE: keep asking every 15 seconds and send (Ctrl-C to stop)
 *   node apartments-robot-mac-helper.mjs --live --once   LIVE: one round, then stop
 *   node apartments-robot-mac-helper.mjs --live --cards  LIVE, and guest cards through Mail too (once Peter says go)
 *   node apartments-robot-mac-helper.mjs left +12105551234
 *                                                        say whether the newest text from this Mac to that number left
 *                                                        (a check of the record; it reads no words and sends nothing)
 *
 * The site's address can be changed with LDR_SITE (for testing). The key can also come from LDR_ROBOT_KEY.
 */
import { execFile } from "node:child_process";
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const SITE = (process.env.LDR_SITE || "https://lifestyledesignrealty.com").replace(/\/+$/, "");
const DOOR = `${SITE}/api/apartments/robot/mac`;
const KEY_FILE = join(homedir(), ".ldr-robot-key");
const PRACTICE_NUMBER = /^\+1\d{3}55501\d{2}$/;

function fail(message) { console.error(message); process.exit(1); }

function readKey() {
  const fromEnv = (process.env.LDR_ROBOT_KEY || "").trim();
  if (fromEnv) return fromEnv;
  let text;
  try {
    const mode = statSync(KEY_FILE).mode & 0o077;
    if (mode !== 0) console.error(`Heads up: ${KEY_FILE} can be read by other accounts on this Mac. Fix it with:  chmod 600 ~/.ldr-robot-key`);
    text = readFileSync(KEY_FILE, "utf8").trim();
  } catch { fail(`No key found. Make one on /apartments/admin ("Texting robot") and save it in ${KEY_FILE}`); }
  return text;
}

// The key is only ever sent to the site itself, over https (plain http is allowed for a test on this same computer).
if (!/^https:\/\//.test(SITE) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(SITE)) fail("The site address must start with https://");
const KEY = readKey();
if (!/^ldr_mac_[a-f0-9]{64}$/.test(KEY)) fail("That does not look like a key from the site. Make a new one on /apartments/admin and save it again.");

async function call(body) {
  let response;
  try {
    response = await fetch(DOOR, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` }, body: JSON.stringify(body), redirect: "error" });
  } catch { return { ok: false, error: "The site could not be reached. Check the internet and try again." }; }
  let json = null;
  try { json = await response.json(); } catch { /* not JSON */ }
  if (response.status === 401) return { ok: false, error: "The site did not accept the key. Make a new one on /apartments/admin and save it again." };
  if (response.status === 429) return { ok: false, error: "Too many calls for now. Try again later." };
  if (!response.ok || !json || json.ok !== true) return { ok: false, error: `The site answered with a problem (${response.status}${json && json.error ? `: ${json.error}` : ""}).` };
  return json;
}

const phoneLabel = (e164) => String(e164).replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");
const clock = () => new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** Asks once. Shows each practice text and tells the site it was shown. Sends nothing. */
async function round() {
  const answer = await call({ do: "next" });
  if (!answer.ok) { console.error(answer.error); return false; }
  if (answer.mode === "off") { console.log(`${clock()}  The robot is off on the site. Nothing to do.`); return true; }
  // Without --live this helper only ever shows practice texts. A live answer is not touched.
  if (answer.mode === "live" || answer.practice !== true) { console.log(`${clock()}  The robot is live on the site. This is the practice helper: nothing was shown or sent. Start it with --live to send.`); return true; }
  const texts = Array.isArray(answer.texts) ? answer.texts : [];
  if (!texts.length) { console.log(`${clock()}  Nothing is waiting.`); return true; }
  const shown = [];
  const failed = [];
  for (const text of texts) {
    // Belt and braces: this helper only ever shows a text marked practice, to a made-up number.
    if (answer.practice !== true || !PRACTICE_NUMBER.test(String(text.to))) { failed.push(text.id); continue; }
    console.log("");
    console.log(`PRACTICE, NOT SENT  ->  ${text.name} at ${phoneLabel(text.to)} (a made-up number)`);
    console.log(`  ${String(text.body).replace(/\n/g, "\n  ")}`);
    shown.push(text.id);
  }
  const report = await call({ do: "report", shown, failed, received: [] });
  if (!report.ok) { console.error(report.error); return false; }
  console.log("");
  console.log(`${clock()}  Showed ${shown.length} practice text${shown.length === 1 ? "" : "s"}. Nothing was sent.`);
  return true;
}

/** Pretends a practice renter texted back, so the robot's answer can be seen on the Robot tab. */
async function pretendReply(phone, words) {
  if (!PRACTICE_NUMBER.test(phone || "")) fail("Only a practice renter's made-up number works here (like +12105550100). A real number is never used.");
  if (!words || !words.trim()) fail('Say what they text back, in quotes. Example:  reply +12105550100 "yes"');
  const report = await call({ do: "report", shown: [], failed: [], received: [{ phoneE164: phone, body: words.trim().slice(0, 1000), ref: `pretend-${randomUUID()}` }] });
  if (!report.ok) fail(report.error);
  console.log(report.received === 1 ? "Done. Look at the Robot tab to see the robot's answer. Nothing was sent." : "The site did not take that. Is that practice renter still on the Robot tab, and is practice on?");
}

/* ── LIVE: hand texts to Messages, read new texts from the named numbers ── */

const LOCAL_TEST = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(SITE);
// The two programs, by their full paths. Stand-ins can be named only when the "site" is a test on this same computer.
const OSASCRIPT = (LOCAL_TEST && process.env.LDR_ROBOT_OSASCRIPT) || "/usr/bin/osascript";
const SQLITE3 = (LOCAL_TEST && process.env.LDR_ROBOT_SQLITE) || "/usr/bin/sqlite3";
const HOME = (LOCAL_TEST && process.env.LDR_ROBOT_HOME) || homedir();
const CHAT_DB = join(HOME, "Library", "Messages", "chat.db");
const STATE_FILE = join(HOME, ".ldr-robot-state.json");
const US_NUMBER = /^\+1\d{10}$/;
const LIVE_EVERY_MS = 15_000;
// How long the Mac's message record is watched after a hand-off. Shorter only for a test on this same computer.
const CHECK_FOR_MS = LOCAL_TEST && /^\d{1,5}$/.test(process.env.LDR_ROBOT_CHECK_MS || "") ? Number(process.env.LDR_ROBOT_CHECK_MS) : 60_000;
const CHECK_EVERY_MS = Math.min(3_000, Math.max(20, Math.floor(CHECK_FOR_MS / 5)));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs one of the two programs with its arguments as a list. Never through a shell, so nothing in a text can be run as a command. */
const run = (program, args) => new Promise((resolve) => {
  execFile(program, args, { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => resolve({ ok: !error, out: String(stdout ?? "") }));
});

/**
 * What this Mac remembers between rounds: which texts it has handed to Messages (so the same text is never sent
 * twice, even if the site hands it out again) and the last incoming text it has read.
 */
function readState() {
  try {
    const data = JSON.parse(readFileSync(STATE_FILE, "utf8"));
    const sent = data && typeof data.sent === "object" && data.sent ? data.sent : {};
    const cards = data && typeof data.cards === "object" && data.cards ? data.cards : {};
    const unsure = data && typeof data.unsure === "object" && data.unsure ? data.unsure : {};
    return { sent, cards, unsure, lastRow: Number.isInteger(data.lastRow) ? data.lastRow : null, phoneTextAt: Number.isInteger(data.phoneTextAt) ? data.phoneTextAt : null };
  } catch { return { sent: {}, cards: {}, unsure: {}, lastRow: null, phoneTextAt: null }; }
}
function writeState(state) {
  const ids = Object.keys(state.sent).map(Number).sort((a, b) => a - b);
  for (const id of ids.slice(0, Math.max(0, ids.length - 2000))) delete state.sent[id];
  for (const id of Object.keys(state.unsure ?? {})) if (state.sent[id] !== "unsure") delete state.unsure[id];
  const cardIds = Object.keys(state.cards ?? {}).map(Number).sort((a, b) => a - b);
  for (const id of cardIds.slice(0, Math.max(0, cardIds.length - 2000))) delete state.cards[id];
  const temp = `${STATE_FILE}.tmp`;
  writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
  renameSync(temp, STATE_FILE);
}

// The text and the number are handed to the script as arguments, never pasted into it.
const SEND_SCRIPT = [
  "on run {targetPhone, messageText}",
  'tell application "Messages"',
  "set smsService to 1st account whose service type = SMS",
  "send messageText to participant targetPhone of smsService",
  "end tell",
  "end run",
];
async function handToMessages(to, body) {
  const args = [];
  for (const line of SEND_SCRIPT) args.push("-e", line);
  return (await run(OSASCRIPT, [...args, to, body])).ok;
}

/* ── did it leave? The Mac's own message record says (queue item 31, Dec 30 2026) ── */

/** The newest row in the Mac's message record, or null when it cannot be read. */
async function newestRow() {
  const newest = await run(SQLITE3, ["-readonly", "-json", CHAT_DB, "SELECT COALESCE(MAX(ROWID), 0) AS newest FROM message;"]);
  let row = null;
  try { row = JSON.parse(newest.out || "[]")[0]; } catch { /* unreadable */ }
  return newest.ok && row && Number.isInteger(row.newest) ? row.newest : null;
}

/**
 * One look at the newest text from this Mac to one number that is newer than `after`: "sent" when the record says
 * it left, "failed" when the record holds an error for it, null when there is no such text yet or the record does
 * not say. Only the sent, delivered and error marks are read. Never a word of any text.
 */
async function lookUpSend(to, after) {
  if (!US_NUMBER.test(to) || !Number.isInteger(after)) return null;
  const question = `SELECT m.ROWID AS row, m.is_sent AS sent, m.is_delivered AS delivered, m.error AS error FROM message m LEFT JOIN handle h ON h.ROWID = m.handle_id LEFT JOIN chat_message_join j ON j.message_id = m.ROWID LEFT JOIN chat c ON c.ROWID = j.chat_id WHERE m.is_from_me = 1 AND m.ROWID > ${Number(after)} AND (h.id = '${to}' OR c.chat_identifier = '${to}') ORDER BY m.ROWID DESC LIMIT 1;`;
  const answer = await run(SQLITE3, ["-readonly", "-json", CHAT_DB, question]);
  if (!answer.ok) return null;
  let row = null;
  try { row = JSON.parse(answer.out || "[]")[0]; } catch { return null; }
  if (!row || !Number.isInteger(row.row)) return null;
  if (Number.isInteger(row.error) && row.error > 0) return "failed";
  if (row.sent === 1 || row.delivered === 1) return "sent";
  return null;
}

/** Watches the record for up to a minute after a hand-off: "sent", "failed", or "unknown" when it never says. */
async function didItLeave(to, after) {
  if (after === null) return "unknown";
  const until = Date.now() + CHECK_FOR_MS;
  for (;;) {
    const seen = await lookUpSend(to, after);
    if (seen) return seen;
    if (Date.now() >= until) return "unknown";
    await pause(CHECK_EVERY_MS);
  }
}

/**
 * When a phone text (not an iMessage) last came in on this Mac, in milliseconds, or null. One number, no words, no
 * sender. The site shows Peter a line when a whole day goes by with none: his phone has likely stopped passing
 * texts to this Mac.
 */
async function lastPhoneText() {
  const answer = await run(SQLITE3, ["-readonly", "-json", CHAT_DB, "SELECT CAST(MAX(CASE WHEN date > 1000000000000 THEN date / 1000000000 ELSE date END) AS INTEGER) AS phoneTextAt FROM message WHERE is_from_me = 0 AND service IN ('SMS', 'RCS');"]);
  let row = null;
  try { row = JSON.parse(answer.out || "[]")[0]; } catch { return null; }
  // The Mac counts seconds from Jan 1, 2001.
  return answer.ok && row && Number.isInteger(row.phoneTextAt) && row.phoneTextAt > 0 ? (row.phoneTextAt + 978_307_200) * 1000 : null;
}

// A guest card for a leasing office, through the Mail app. The addresses, the subject and the words are arguments, never pasted into the script.
const MAIL_SCRIPT = [
  "on run {toAddress, fromAddress, subjectLine, bodyText}",
  'tell application "Mail"',
  "set newMessage to make new outgoing message with properties {subject:subjectLine, content:bodyText, visible:false, sender:fromAddress}",
  "tell newMessage to make new to recipient at end of to recipients with properties {address:toAddress}",
  "send newMessage",
  "end tell",
  "end run",
];
const PLAIN_EMAIL = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)+$/;
async function handToMail(to, from, subject, body) {
  const args = [];
  for (const line of MAIL_SCRIPT) args.push("-e", line);
  return (await run(OSASCRIPT, [...args, to, from, subject, body])).ok;
}

/**
 * Guest cards the site handed out. Each goes to Mail once: one already handed over is only reported again, and one
 * that was started and never finished is NOT tried again (nobody knows if it went; Peter decides).
 */
async function sendCards(cards, state) {
  const cardsSent = [];
  const cardsFailed = [];
  for (const card of cards) {
    if (!card || !Number.isInteger(card.id)) continue;
    const [to, from, subject, body] = [String(card.to ?? ""), String(card.from ?? ""), typeof card.subject === "string" ? card.subject : "", typeof card.body === "string" ? card.body : ""];
    if (!PLAIN_EMAIL.test(to) || !PLAIN_EMAIL.test(from) || to.length > 254 || !subject.trim() || subject.length > 300 || /[\r\n]/.test(subject) || !body.trim() || body.length > 20_000) { cardsFailed.push(card.id); continue; }
    const before = state.cards[card.id];
    if (before === "sent") { cardsSent.push(card.id); continue; }
    if (before === "sending") { cardsFailed.push(card.id); console.log(`${clock()}  A guest card to ${to} may or may not have gone earlier. It was NOT sent again. Check Mail's Sent box.`); continue; }
    state.cards[card.id] = "sending";
    writeState(state);
    if (await handToMail(to, from, subject, body)) {
      state.cards[card.id] = "sent";
      writeState(state);
      cardsSent.push(card.id);
      console.log(`${clock()}  Guest card sent to ${to}.`);
    } else {
      delete state.cards[card.id];
      writeState(state);
      cardsFailed.push(card.id);
      console.log(`${clock()}  Mail did not take a guest card to ${to}. It was not sent.`);
    }
  }
  return { cardsSent, cardsFailed };
}

/**
 * The words of a text whose `text` column is empty. On current macOS most incoming texts keep their words only in
 * `attributedBody` (Apple's archived string), so without this nearly every reply, a STOP included, would be missed
 * (found on Peter's Mac Dec 28 2026: 1,786 of 1,884 incoming iMessages in 14 days had no `text`). The words sit
 * after the class name NSString: a few bytes ending in "+", then the length (one byte; or 0x81 and two bytes; or 0x82 and four),
 * then the words as UTF-8. Anything that does not look exactly like that gives "", which the helper reports as a
 * text it could not read. Nothing is guessed.
 */
function wordsFromArchive(hex) {
  if (typeof hex !== "string" || !hex || hex.length % 2 || /[^0-9a-fA-F]/.test(hex) || hex.length > 400_000) return "";
  const bytes = Buffer.from(hex, "hex");
  // Each place the class name stands is tried in turn; the first that is followed by a well-formed string wins.
  for (let at = bytes.indexOf("NSString", 0, "latin1"); at >= 0; at = bytes.indexOf("NSString", at + 1, "latin1")) {
    // The "+" that opens the words comes within a few bytes of the name (five on every Mac seen so far).
    const plus = bytes.indexOf(0x2b, at + 8);
    if (plus < 0 || plus > at + 8 + 8) continue;
    let place = plus + 1;
    if (place >= bytes.length) continue;
    let length = bytes[place];
    place += 1;
    if (length === 0x81) { if (place + 2 > bytes.length) continue; length = bytes.readUInt16LE(place); place += 2; }
    else if (length === 0x82) { if (place + 4 > bytes.length) continue; length = bytes.readUInt32LE(place); place += 4; }
    else if (length >= 0x80) continue;
    if (!length || place + length > bytes.length) continue;
    const words = bytes.subarray(place, place + length).toString("utf8");
    // The object-replacement mark stands for a photo or a file; a text that is only that has no words.
    if (words.includes("\uFFFD")) continue;
    return words.replace(/\uFFFC/g, "").trim() ? words.replace(/\uFFFC/g, "") : "";
  }
  return "";
}

/** New texts from the named numbers only. The numbers are checked to be plain US numbers before they go near the question. */
async function readNewTexts(listen, state) {
  const numbers = listen.filter((number) => US_NUMBER.test(number) && !PRACTICE_NUMBER.test(number)).slice(0, 500);
  if (state.lastRow === null) {
    // First live round: start from the newest text there is, so nothing from before is ever read.
    const newest = await newestRow();
    if (newest === null) return { ok: false, texts: [] };
    state.lastRow = newest;
    writeState(state);
    return { ok: true, texts: [] };
  }
  if (!numbers.length) return { ok: true, texts: [] };
  const question = `SELECT m.ROWID AS row, m.guid AS guid, h.id AS phone, m.text AS body, CASE WHEN m.text IS NULL OR m.text = '' THEN hex(m.attributedBody) END AS archive, m.associated_message_type AS kind FROM message m JOIN handle h ON h.ROWID = m.handle_id WHERE m.is_from_me = 0 AND m.ROWID > ${Number(state.lastRow)} AND h.id IN (${numbers.map((number) => `'${number}'`).join(",")}) ORDER BY m.ROWID LIMIT 50;`;
  const answer = await run(SQLITE3, ["-readonly", "-json", CHAT_DB, question]);
  if (!answer.ok) return { ok: false, texts: [] };
  let rows = [];
  try { rows = JSON.parse(answer.out || "[]"); } catch { return { ok: false, texts: [] }; }
  const texts = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !Number.isInteger(row.row) || !numbers.includes(row.phone)) continue;
    // A tapback ("Liked ...") is not something they wrote: it is passed on as a text with no words.
    const tapback = Number.isInteger(row.kind) && row.kind !== 0;
    const plain = typeof row.body === "string" ? row.body.trim() : "";
    const body = tapback ? "" : (plain || wordsFromArchive(row.archive).trim()).slice(0, 1000);
    const ref = `imsg-${String(row.guid || row.row).replace(/[^A-Za-z0-9_\-:.]/g, "")}`.slice(0, 80);
    texts.push({ row: row.row, phoneE164: row.phone, body, ref });
  }
  return { ok: true, texts };
}

/**
 * One live round. New texts are read BEFORE anything is sent, and nothing is sent when they cannot be read: a
 * renter's STOP has to be seen first. A text for someone who has just written is held back (the site throws it
 * away and the robot answers what they said instead). Returns false when the site could not be reached.
 */
async function liveRound(withCards = false) {
  const state = readState();
  // What the last live round saw rides along; nothing on the Mac is read before the site says it is live.
  const ask = { do: "next", live: true, ...(withCards ? { cards: true } : {}), ...(Number.isInteger(state.phoneTextAt) ? { phoneTextAt: state.phoneTextAt } : {}) };
  const answer = await call(ask);
  if (!answer.ok) { console.error(`${clock()}  ${answer.error}`); return false; }
  if (answer.mode !== "live" || answer.practice !== false) { console.log(`${clock()}  The robot is not live on the site. Nothing was sent.`); return true; }
  const texts = Array.isArray(answer.texts) ? answer.texts : [];
  const incoming = await readNewTexts(Array.isArray(answer.listen) ? answer.listen.map(String) : [], state);
  if (!incoming.ok) {
    console.log(`${clock()}  New texts could not be read, so NOTHING was sent (a STOP has to be seen first). Give Terminal "Full Disk Access" in System Settings, Privacy & Security.`);
    return true;
  }
  const phoneTextAt = await lastPhoneText();
  if (phoneTextAt !== null && phoneTextAt !== state.phoneTextAt) { state.phoneTextAt = phoneTextAt; writeState(state); }
  const wrote = new Set(incoming.texts.map((text) => text.phoneE164));
  const sent = [];
  const failed = [];
  const held = [];
  const notLeft = [];
  const unsure = [];
  // What the record said about one text, written down before the site is told.
  const settle = (text, outcome) => {
    if (outcome === "sent") {
      state.sent[text.id] = "sent"; delete state.unsure[text.id]; writeState(state); sent.push(text.id);
      console.log(`${clock()}  Sent to ${text.name} at ${phoneLabel(text.to)}.`);
    } else if (outcome === "failed") {
      // The record says it did not leave, so trying again later cannot double it.
      delete state.sent[text.id]; delete state.unsure[text.id]; writeState(state); notLeft.push(text.id);
      console.log(`${clock()}  A text to ${phoneLabel(text.to)} did NOT leave this Mac. On the iPhone: Settings, Apps, Messages, Text Message Forwarding, turn on this Mac.`);
    }
  };
  for (const text of texts) {
    const body = typeof text.body === "string" ? text.body : "";
    if (!Number.isInteger(text.id) || !US_NUMBER.test(String(text.to)) || PRACTICE_NUMBER.test(String(text.to)) || !body.trim() || body.length > 1000) { if (Number.isInteger(text.id)) failed.push(text.id); continue; }
    const before = state.sent[text.id];
    // Already handed to Messages on an earlier round: never a second time. Tell the site again that it went.
    if (before === "sent") { sent.push(text.id); continue; }
    // Started and never finished (the Mac slept or the helper stopped mid-send): nobody knows if it went, so it is not sent again. Peter decides.
    if (before === "sending") { failed.push(text.id); console.log(`${clock()}  A text to ${phoneLabel(text.to)} may or may not have gone earlier. It was NOT sent again. Check Messages.`); continue; }
    if (before === "unsure") {
      // Handed over earlier and the record did not say. Look once more: by now it may.
      const note = state.unsure[text.id] ?? {};
      const later = Number.isInteger(note.after) ? await lookUpSend(String(text.to), note.after) : null;
      if (later) { settle(text, later); continue; }
      // The site has not heard yet that this one is unsure: say so again and send nothing.
      if (note.told !== true) { unsure.push(text.id); continue; }
      // The site heard, so this hand-out is Peter's own "Send it" after he looked at his phone. It goes below.
    }
    // They have just written: this text is out of date. It is not sent.
    if (wrote.has(String(text.to))) { held.push(text.id); console.log(`${clock()}  ${text.name} just texted, so a text to them was held back.`); continue; }
    const after = await newestRow();
    state.sent[text.id] = "sending";
    delete state.unsure[text.id];
    writeState(state);
    if (!(await handToMessages(String(text.to), body))) {
      delete state.sent[text.id];
      writeState(state);
      failed.push(text.id);
      console.log(`${clock()}  Messages did not take a text to ${phoneLabel(text.to)}. It was not sent.`);
      continue;
    }
    // Messages took it. That is not "sent": its own record says whether it left.
    const outcome = await didItLeave(String(text.to), after);
    if (outcome !== "unknown") { settle(text, outcome); continue; }
    state.sent[text.id] = "unsure";
    state.unsure[text.id] = { after, told: false };
    writeState(state);
    unsure.push(text.id);
    console.log(`${clock()}  A text to ${phoneLabel(text.to)} was handed to Messages, but its record does not say whether it left. It is NOT called sent. Check your phone.`);
  }
  const readable = incoming.texts.filter((text) => text.body);
  if (incoming.texts.length > readable.length) console.log(`${clock()}  A text came in that this helper could not read (a photo or a tapback). Look at your phone.`);
  // Guest cards, only when asked for with --cards. None goes in a round in which a renter wrote: the site reads their text first (it may be a STOP).
  const offered = withCards && Array.isArray(answer.cards) ? answer.cards : [];
  if (offered.length && incoming.texts.length) console.log(`${clock()}  A renter just texted, so no guest card went this round.`);
  const { cardsSent, cardsFailed } = offered.length && !incoming.texts.length ? await sendCards(offered, state) : { cardsSent: [], cardsFailed: [] };
  if (!sent.length && !failed.length && !held.length && !notLeft.length && !unsure.length && !incoming.texts.length && !cardsSent.length && !cardsFailed.length) return true;
  const report = await call({ do: "report", sent, failed, held, ...(notLeft.length ? { notLeft } : {}), ...(unsure.length ? { unsure } : {}), received: readable.map(({ phoneE164, body, ref }) => ({ phoneE164, body, ref })), ...(withCards ? { cardsSent, cardsFailed } : {}) });
  if (!report.ok) { console.error(`${clock()}  ${report.error}`); return false; }
  // The site has heard which texts are unsure. If it hands one out again, that is Peter's own tap.
  if (unsure.length) { for (const id of unsure) if (state.unsure[id]) state.unsure[id].told = true; writeState(state); }
  // Only once the site has them: move past the texts that were read, so none is lost if the site was down.
  if (incoming.texts.length) { state.lastRow = Math.max(state.lastRow ?? 0, ...incoming.texts.map((text) => text.row)); writeState(state); }
  if (readable.length) console.log(`${clock()}  Passed ${readable.length} new text${readable.length === 1 ? "" : "s"} to the site.`);
  return true;
}

const [command, ...rest] = process.argv.slice(2);
if (command === "reply") await pretendReply(rest[0], rest.slice(1).join(" "));
else if (command === "left") {
  // A check of the record for one number. Reads the sent and error marks of one text; no words; sends nothing; calls nobody.
  if (rest.length !== 1 || !US_NUMBER.test(rest[0])) fail("Use:  left +12105551234");
  const seen = await lookUpSend(rest[0], 0);
  console.log(seen === "sent" ? "The newest text from this Mac to that number LEFT." : seen === "failed" ? "The newest text from this Mac to that number did NOT leave." : "The record shows no text from this Mac to that number, or does not say whether it left.");
}
else if (command === "--live") {
  if (rest.length > 2 || new Set(rest).size !== rest.length || rest.some((flag) => flag !== "--once" && flag !== "--cards")) fail("Use:  --live   or   --live --once   (add --cards for guest cards)");
  const withCards = rest.includes("--cards");
  if (rest.includes("--once")) process.exit((await liveRound(withCards)) ? 0 : 1);
  console.log(`LIVE helper running. It sends the texts the site hands out, from this Mac's Messages app${withCards ? ", and guest cards from its Mail app" : ""}. Ctrl-C to stop.`);
  for (;;) { await liveRound(withCards); await new Promise((resolve) => setTimeout(resolve, LIVE_EVERY_MS)); }
} else if (command === "--watch") {
  console.log("Practice helper running. It shows approved practice texts and sends nothing. Ctrl-C to stop.");
  for (;;) { await round(); await new Promise((resolve) => setTimeout(resolve, 60_000)); }
} else if (command === undefined) process.exit((await round()) ? 0 : 1);
else fail('Use:  node apartments-robot-mac-helper.mjs   |   --watch   |   reply +12105550100 "yes"   |   --live   |   left +12105551234');
