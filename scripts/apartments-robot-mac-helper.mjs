#!/usr/bin/env node
/**
 * The texting robot's helper for Peter's Mac. PRACTICE VERSION (Dec 24, 2026).
 *
 * THIS SCRIPT CANNOT SEND A TEXT. It does not open Messages, does not read Messages, and runs no other program.
 * It asks the site for the practice texts Peter approved on the Robot tab (made-up practice renters only),
 * prints each one so he can see what WOULD go out, and tells the site "shown". That is all. Real sending is
 * not written yet and waits for Peter's own go.
 *
 * Needs: Node 18 or newer. No packages to install.
 *
 * Set up (Peter does these himself; nobody else ever sees the key):
 *   1. On the site, open /apartments/admin, "Texting robot", and press "Make a key for my Mac". Copy the key.
 *   2. In Terminal on the Mac:   nano ~/.ldr-robot-key     paste the key, save, close.
 *   3. Then:                     chmod 600 ~/.ldr-robot-key
 *
 * Use:
 *   node apartments-robot-mac-helper.mjs                 ask once, show what is waiting
 *   node apartments-robot-mac-helper.mjs --watch         keep asking once a minute (Ctrl-C to stop)
 *   node apartments-robot-mac-helper.mjs reply +12105550100 "yes"
 *                                                        pretend a practice renter texted back (555-01xx numbers only)
 *
 * The site's address can be changed with LDR_SITE (for testing). The key can also come from LDR_ROBOT_KEY.
 */
import { readFileSync, statSync } from "node:fs";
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

const [command, ...rest] = process.argv.slice(2);
if (command === "reply") await pretendReply(rest[0], rest.slice(1).join(" "));
else if (command === "--watch") {
  console.log("Practice helper running. It shows approved practice texts and sends nothing. Ctrl-C to stop.");
  for (;;) { await round(); await new Promise((resolve) => setTimeout(resolve, 60_000)); }
} else if (command === undefined) process.exit((await round()) ? 0 : 1);
else fail('Use:  node apartments-robot-mac-helper.mjs   |   --watch   |   reply +12105550100 "yes"');
