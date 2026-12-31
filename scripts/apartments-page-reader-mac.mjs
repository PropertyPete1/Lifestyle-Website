#!/usr/bin/env node
/**
 * The page reader for Peter's Mac (Dec 30, 2026). Peter: "Your job is to find a workaround ... No assuming ever."
 *
 * WHAT IT DOES. Many paying communities fill in their floor-plan page with the page's own script, so the site's
 * reader (which reads the page as sent) finds no floor plans, rents or openings there. Once a day this program
 * asks the site which of those communities to look at, opens each one's own public website in the Chrome that is
 * already on this Mac, reads the words a visitor would see on the home page and the floor-plan page, and sends
 * those words to the site. The site turns them into floor plans.
 *
 * WHAT IT NEVER DOES.
 *   - It never gets past a "prove you are a person" page. If a page shows one (or the site answers "not allowed"),
 *     it reads nothing, clicks nothing, tells the site "check", and that community is left alone for 30 days.
 *   - It obeys each site's robots.txt, the same way the site's own reader does.
 *   - It signs in nowhere, fills in nothing, presses no buttons, and sends nothing to any community.
 *   - It opens only the community's own site (and, on a management company's site, only pages under that
 *     community's own address), at most two pages per community, one community at a time, with a pause between.
 *   - It never prints the key. The key is the one the texting robot already uses (~/.ldr-robot-key).
 *
 * Needs: Node 18 or newer, Google Chrome, and the "playwright-core" package beside this file
 * (in this folder:  npm i playwright-core ). It downloads no browser: it drives the Chrome already installed.
 *
 * Use:
 *   node apartments-page-reader-mac.mjs            read every community the site lists today, then stop
 *   node apartments-page-reader-mac.mjs --dry      open the pages and show the counts, but send nothing to the site
 *   node apartments-page-reader-mac.mjs --max 5    stop after five communities
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SITE = (process.env.LDR_SITE || "https://lifestyledesignrealty.com").replace(/\/+$/, "");
const DOOR = `${SITE}/api/apartments/robot/reader`;
const KEY_FILE = join(homedir(), ".ldr-robot-key");
const BOT_NAME = "LifestyleDesignRealtyBot";
const DRY = process.argv.includes("--dry");
const MAX = (() => { const i = process.argv.indexOf("--max"); const n = i >= 0 ? Number(process.argv[i + 1]) : NaN; return Number.isInteger(n) && n > 0 ? n : 200; })();
const TEXT_MAX = 80_000;
/** The site's door takes 300 KB a call; a report is kept under this so a long page is cut, never refused whole. */
const BODY_MAX_BYTES = 280_000;
const PAGE_TIMEOUT_MS = 35_000;
const GAP_MS = 2_500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = () => new Date().toISOString().replace("T", " ").slice(0, 19);
const say = (line) => console.log(`${stamp()}  ${line}`);

function readKey() {
  const fromEnv = (process.env.LDR_ROBOT_KEY || "").trim();
  let key = fromEnv;
  if (!key) { try { key = readFileSync(KEY_FILE, "utf8").trim(); } catch { key = ""; } }
  if (!/^ldr_mac_[a-f0-9]{64}$/.test(key)) throw new Error("no key: the texting robot's key file (~/.ldr-robot-key) is missing or not a key");
  return key;
}

async function door(key, body) {
  const response = await fetch(DOOR, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  let json = null;
  try { json = await response.json(); } catch { /* not json */ }
  if (!response.ok || !json || json.ok !== true) throw new Error(`the site answered ${response.status}${json && json.error ? ` (${json.error})` : ""}`);
  return json;
}

/** Cuts the longest page's words until the whole report fits the door. The start of a page is kept: floor plans come before the footer. */
export function fitPages(pages, maxBytes = BODY_MAX_BYTES, extra = {}) {
  const fitted = pages.map((page) => ({ url: page.url, text: String(page.text || "") }));
  const size = () => Buffer.byteLength(JSON.stringify({ ...extra, pages: fitted }), "utf8");
  for (let round = 0; round < 60 && size() > maxBytes; round += 1) {
    const longest = fitted.reduce((best, page) => (page.text.length > best.text.length ? page : best), fitted[0]);
    if (!longest || longest.text.length < 200) break;
    longest.text = longest.text.slice(0, Math.floor(longest.text.length * 0.85));
  }
  return fitted;
}

/* ── robots.txt, read the way the site's own reader reads it ───────── */

/** Whether robots.txt lets our reader open a path: the group naming our bot if there is one, otherwise "*"; the longest matching rule wins, Allow beats Disallow on a tie. No file, or an empty one, allows. */
export function robotsAllows(robotsTxt, path, bot = BOT_NAME) {
  if (!robotsTxt) return true;
  const groups = [];
  let current = null, lastWasAgent = false;
  for (const raw of String(robotsTxt).split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const match = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    const field = match[1].toLowerCase(), value = match[2].trim();
    if (field === "user-agent") {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((field === "allow" || field === "disallow") && current) { current.rules.push({ allow: field === "allow", path: value }); lastWasAgent = false; } else lastWasAgent = false;
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && bot.toLowerCase().includes(a)));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  let best = null;
  for (const rule of rules) {
    if (!rule.path) continue;
    const pattern = new RegExp(`^${rule.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$")}`);
    if (!pattern.test(path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow && !best.allow)) best = rule;
  }
  return best ? best.allow : true;
}

async function fetchRobots(home) {
  try {
    const response = await fetch(new URL("/robots.txt", home), { headers: { "User-Agent": `${BOT_NAME}/1.0 (+https://lifestyledesignrealty.com; apartment locating; one visit per community)`, Accept: "text/plain" }, redirect: "follow", signal: AbortSignal.timeout(12_000) });
    // A robots file the server could not give us is read as "do not read": the cautious reading (same as the site's reader).
    if (response.status >= 500) return { blocked: true, text: null };
    if (response.status !== 200 || !(response.headers.get("content-type") || "").includes("text")) return { blocked: false, text: null };
    return { blocked: false, text: (await response.text()).slice(0, 200_000) };
  } catch { return { blocked: false, text: null }; }
}

/* ── which pages are the community's own ───────────────────────────── */

const bare = (host) => host.toLowerCase().replace(/^www\./, "");
/** Same site always; on a management company's site, only at or under the community's own address. */
export function pageBelongs(home, page) {
  if (page.protocol !== "https:" || bare(page.hostname) !== bare(home.hostname)) return false;
  const base = home.pathname.replace(/\/+$/, "").toLowerCase();
  if (!base) return true;
  const path = page.pathname.replace(/\/+$/, "").toLowerCase();
  return path === base || path.startsWith(`${base}/`);
}

/** The community's own floor-plan page, from the links on its home page. Only a link that says floor plans, availability or pricing counts. */
export function pickPlansLink(home, links) {
  let best = null;
  for (const [href, label] of links) {
    let url;
    try { url = new URL(href); } catch { continue; }
    url.hash = "";
    if (!pageBelongs(home, url)) continue;
    if (url.pathname.replace(/\/+$/, "") === home.pathname.replace(/\/+$/, "") && url.search === home.search) continue;
    if (/\.(?:pdf|jpe?g|png|webp|zip)$/i.test(url.pathname)) continue;
    const words = `${decodeURIComponent(url.pathname)} ${label}`.toLowerCase();
    const score = /floor[\s_-]*plans?/.test(words) ? 3 : /availab|pricing|\brates\b/.test(words) ? 2 : 0;
    if (score > 0 && (!best || score > best.score)) best = { url, score };
  }
  return best ? best.url : null;
}

const PERSON_CHECK = /verify (?:that )?you(?:'| a)?re (?:a )?human|are you a robot|captcha|checking your browser|press (?:and|&) hold|unusual traffic|access denied|request blocked|attention required|security check/i;
const CHECK_FRAMES = 'iframe[src*="captcha" i], iframe[src*="challenge" i], iframe[title*="challenge" i], #challenge-form, #px-captcha, .g-recaptcha[data-sitekey]:not([data-size="invisible"])';

/** Opens one page and reads what it shows. Clicks nothing. Returns { check: true } at a person check. */
async function showPage(context, address) {
  const page = await context.newPage();
  try {
    const response = await page.goto(address, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
    await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
    await sleep(3_000);
    const status = response ? response.status() : 0;
    const text = await page.evaluate(() => (document.body ? document.body.innerText : ""));
    const frames = await page.locator(CHECK_FRAMES).count().catch(() => 0);
    if (status === 401 || status === 403 || status === 429 || PERSON_CHECK.test(text.slice(0, 4000)) || (frames > 0 && text.length < 1500)) return { check: true };
    if (status >= 400 || status === 0) return { unavailable: true };
    const links = await page.evaluate(() => Array.from(document.querySelectorAll("a[href]")).slice(0, 2000).map((a) => [a.href, (a.textContent || "").trim().slice(0, 60)]));
    return { url: page.url(), text: text.slice(0, TEXT_MAX), links };
  } finally { await page.close().catch(() => {}); }
}

async function readCommunity(browser, community) {
  let home;
  try { home = new URL(community.url); } catch { return { skip: "unavailable" }; }
  const robots = await fetchRobots(home);
  if (robots.blocked || !robotsAllows(robots.text, `${home.pathname}${home.search}`)) return { skip: "robots" };
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  try {
    const first = await showPage(context, home.toString());
    if (first.check) return { skip: "check" };
    if (first.unavailable) return { skip: "unavailable" };
    const landed = new URL(first.url);
    // A home page that moved to another site is not ours to read.
    if (!pageBelongs(home, landed)) return { skip: "unavailable" };
    const pages = [{ url: first.url, text: first.text }];
    const plansUrl = pickPlansLink(home, first.links);
    if (plansUrl && robotsAllows(robots.text, `${plansUrl.pathname}${plansUrl.search}`)) {
      await sleep(1_200);
      const second = await showPage(context, plansUrl.toString());
      if (second.check) return { skip: "check" };
      if (!second.unavailable && pageBelongs(home, new URL(second.url))) pages.push({ url: second.url, text: second.text });
    }
    return { pages };
  } finally { await context.close().catch(() => {}); }
}

async function main() {
  const key = readKey();
  const { chromium } = await import("playwright-core");
  const asked = await door(key, { do: "list" });
  const listed = asked.communities || [];
  const list = listed.slice(0, MAX);
  say(`${list.length} communities to read today${DRY ? " (dry run: nothing is sent to the site)" : ""}`);
  // The site hands out a community only after its own reader has been let in there in the last few days.
  if (asked.waiting > 0) say(`${asked.waiting} more are held back until the site's own daily reader has been let in at their page (up to a day after a deploy; a page that never lets it in is never opened here)`);
  if (!list.length) return;
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const totals = { read: 0, plans: 0, rents: 0, open: 0, check: 0, robots: 0, unavailable: 0, empty: 0, failed: 0 };
  try {
    for (const community of list) {
      try {
        const result = await readCommunity(browser, community);
        if (result.skip) {
          totals[result.skip] += 1;
          if (!DRY) await door(key, { do: "skip", id: community.id, why: result.skip });
          say(`#${community.id}  skipped: ${result.skip === "check" ? "the page asks visitors to prove they are a person" : result.skip === "robots" ? "its robots.txt asks not to be read" : "the page would not open"}`);
        } else if (DRY) {
          totals.read += 1;
          say(`#${community.id}  opened ${result.pages.length} page(s), ${result.pages.reduce((n, p) => n + p.text.length, 0)} characters shown`);
        } else {
          const answer = await door(key, { do: "read", id: community.id, pages: fitPages(result.pages, BODY_MAX_BYTES, { do: "read", id: community.id }) });
          totals.read += 1;
          if (answer.skipped === "check") totals.check += 1;
          else if (answer.plans > 0) { totals.plans += 1; if (answer.rents > 0) totals.rents += 1; if (answer.open > 0) totals.open += 1; } else totals.empty += 1;
          say(`#${community.id}  ${answer.plans} floor plans, ${answer.rents ?? 0} with a rent, ${answer.open ?? 0} with openings`);
        }
      } catch (error) {
        totals.failed += 1;
        say(`#${community.id}  failed: ${String(error && error.message ? error.message : error).split("\n")[0].slice(0, 140).replace(/ldr_mac_[a-f0-9]+/g, "ldr_mac_…")}`);
      }
      await sleep(GAP_MS);
    }
  } finally { await browser.close().catch(() => {}); }
  say(`done: ${totals.read} read (${totals.plans} gave floor plans, ${totals.rents} with rents, ${totals.open} with openings, ${totals.empty} showed none); skipped ${totals.check} at a person check, ${totals.robots} by robots.txt, ${totals.unavailable} would not open; ${totals.failed} failed`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() || "")) {
  main().catch((error) => { say(`stopped: ${String(error && error.message ? error.message : error).split("\n")[0].replace(/ldr_mac_[a-f0-9]+/g, "ldr_mac_…")}`); process.exitCode = 1; });
}
