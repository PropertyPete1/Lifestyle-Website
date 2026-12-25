/**
 * Looks at the Robot tab and the owner's robot switch in a test browser (no server, no database, no phone,
 * nothing sent). The answers are not canned: the robot's real rules and desk run over a made-up conversation
 * list kept in memory here, so what the page shows is what the robot would really write.
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-robot-preview.mts <out dir>
 */
import { chromium } from "playwright";
import superjson from "superjson";
import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "../shared/apartments";
import { ROBOT_HOURS, ROBOT_MAX_NUDGES, ROBOT_MAX_STARTS_PER_DAY } from "../shared/apartmentsRobot";
import { deskView, type RobotMode } from "../shared/apartmentsRobotDesk";
import { officeSummary } from "../shared/apartmentsOffice";
import { deskAct, openRobotThread, robotHeart, robotReceive, runRobotRound, startSandbox, type RobotStore } from "../server/apartmentsRobotDesk";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const COMMUNITIES = [
  { handle: "a".repeat(16), id: 1, name: "The Arbors at Stone Oak", escortOnly: false },
  { handle: "b".repeat(16), id: 2, name: "Casa Bonita on the Riverwalk Extension Apartments", escortOnly: true },
  { handle: "c".repeat(16), id: 3, name: "Medina Valley Flats", escortOnly: false },
];

function world() {
  const threads = new Map<number, ApartmentRobotThread>();
  const messages: ApartmentRobotMessage[] = [];
  let nextThread = 1, nextMessage = 1;
  // Noon Central today, so the robot is inside its hours whenever this runs; every step moves the clock a minute.
  let clock = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date())}T18:00:00Z`).getTime();
  const state = { mode: "off" as RobotMode };
  const now = () => new Date((clock += 60_000));
  const store: RobotStore = {
    mode: async () => state.mode,
    thread: async (id) => threads.get(id) ?? null,
    threadByPhone: async (phone) => [...threads.values()].find((row) => row.phoneE164 === phone) ?? null,
    insertThread: async (values) => {
      const id = nextThread++;
      const at = new Date(clock);
      threads.set(id, { id, inquiryId: values.inquiryId ?? null, locatorTeamId: null, name: values.name, phoneE164: values.phoneE164, sandbox: values.sandbox ?? false, stage: "new", paused: false, optedOutAt: null, lastInAt: null, lastOutAt: null, nudges: 0, listPicks: null, listToken: null,
        tourCommunityId: null, tourCommunity: null, tourEscortOnly: false, tourGuestCardSent: false, tourWhen: null, tourAt: null, waitingOn: null, nextCheckAt: values.nextCheckAt ?? at, createdAt: at, updatedAt: at });
      return id;
    },
    updateThread: async (id, change) => { const row = threads.get(id); if (row) threads.set(id, { ...row, ...change, updatedAt: new Date(clock) }); },
    due: async (at, limit) => [...threads.values()].filter((row) => !row.paused && row.nextCheckAt <= at).slice(0, limit),
    lead: async () => ({ consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null }),
    lines: async (threadId) => messages.filter((line) => line.threadId === threadId),
    addLines: async (threadId, lines, at) => { for (const line of lines) messages.push({ ...line, id: nextMessage++, threadId, createdAt: at, settledAt: null }); },
    closeNotes: async (threadId, which) => { for (const line of messages) if (line.threadId === threadId && line.direction === "note" && line.status === "open" && ("id" in which ? line.id === which.id : line.kind === which.kind)) line.status = "done"; },
    pickList: async () => ({ handles: COMMUNITIES.map((c) => c.handle), names: COMMUNITIES.map((c) => c.name) }),
    community: async (handle) => COMMUNITIES.find((c) => c.handle === handle) ?? null,
    shift: async (threadId, ms) => {
      const row = threads.get(threadId)!;
      const back = (date: Date | null) => (date ? new Date(date.getTime() - ms) : null);
      threads.set(threadId, { ...row, lastInAt: back(row.lastInAt), lastOutAt: back(row.lastOutAt), tourAt: back(row.tourAt) });
      for (const line of messages) if (line.threadId === threadId) line.createdAt = new Date(line.createdAt.getTime() - ms);
    },
    removeThread: async (threadId) => { threads.delete(threadId); for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i].threadId === threadId) messages.splice(i, 1); },
  };
  const names = new Map(COMMUNITIES.map((c) => [c.handle, c.name]));
  const desk = () => {
    const list = [...threads.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).map((row) => deskView(row, messages.filter((line) => line.threadId === row.id), names));
    return { mode: state.mode, rules: { from: ROBOT_HOURS.from, until: ROBOT_HOURS.until, startsPerDay: ROBOT_MAX_STARTS_PER_DAY, nudges: ROBOT_MAX_NUDGES }, needsYou: list.reduce((sum, thread) => sum + thread.needsYou, 0), threads: list };
  };
  return { store, state, now, desk, messages };
}

const problems: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
for (const width of [1440, 1024, 390]) {
  const w = world();
  let robotTab = true;
  const seen = new Set<string>();
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => problems.push(`${width}: ${error.message}`));
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
    const posted = JSON.parse(route.request().postData() || "{}") as Record<string, { json?: any }>;
    const answers = [];
    for (const [index, path] of paths.entries()) {
      seen.add(path);
      const input = (url.searchParams.has("batch") ? posted[String(index)] : (posted as { json?: any }))?.json ?? {};
      const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });
      const refused = (message: string, code = "BAD_REQUEST") => ({ error: superjson.serialize({ message, code: -32600, data: { code, httpStatus: 400 } }) });
      const result = (done: { ok: boolean; problem?: string }) => (done.ok ? ok({ ok: true }) : refused(done.problem ?? "No."));
      if (path === "apartments.locator.me") answers.push(ok({ name: "Peter Allen", firstName: "Peter", email: "peter@lifestyledesignrealty.com", phoneE164: "+12105550100", fubLinked: true, teamLead: false, broker: false, books: false, robot: robotTab, linkPath: "/apartments/u/peter" }));
      else if (path === "apartments.locator.catalog") answers.push(ok({ apartments: [], total: 0, withoutPay: 0 }));
      else if (path === "apartments.locator.office") answers.push(ok({ scope: "mine", ...officeSummary({ lists: [], leads: [], leases: [] }) }));
      else if (path === "apartments.robot.desk") answers.push(ok(w.desk()));
      else if (path === "apartments.robot.practiceRenter") answers.push(result(await startSandbox(w.store, input.name, w.now())));
      else if (path === "apartments.robot.practiceReply") answers.push(result(await robotReceive(w.store, input.id, input.text, w.now())));
      else if (path === "apartments.robot.practiceHeart") answers.push(result(await robotHeart(w.store, input.id, input.handle, w.now())));
      else if (path === "apartments.robot.act") answers.push(result(await deskAct(w.store, input.id, input.action.do === "tour_time" ? { do: "tour_time", at: new Date(input.action.at) } : input.action, w.now())));
      else if (path === "apartments.admin.robot") answers.push(ok({ mode: w.state.mode, modes: ["off", "practice"] }));
      else if (path === "apartments.admin.setRobot") { w.state.mode = input.mode === "practice" ? "practice" : "off"; answers.push(ok({ mode: w.state.mode })); }
      else if (path === "apartments.admin.billingKeys") answers.push(ok({ secretKey: null, webhookSecret: null, open: false, webhookPath: "/api/apartments/billing/webhook" }));
      else if (path === "apartments.admin.subscriberPay") answers.push(ok({ teamPay: true }));
      else if (path === "apartments.admin.licenseQueue") answers.push(ok({ source: "Texas Real Estate Commission", waiting: [] }));
      else if (path === "apartments.admin.campaign") answers.push(ok({ on: false, connected: true, counts: {}, standingTags: {}, sendTags: { keep: "keep", winback: "win back" }, unsubscribePath: "/apartments/unsubscribe" }));
      else answers.push(ok([]));
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? answers : answers[0]) });
  });
  const shot = async (label: string) => {
    await page.waitForTimeout(250);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${width} ${label}: page is ${wide}px wider than the screen`);
    await page.screenshot({ path: `${out}/robot-${width}-${label}.png`, fullPage: true });
  };
  const expectThat = (ok: boolean, label: string) => { if (!ok) problems.push(`${width}: ${label}`); };
  const openTab = async () => { await page.goto(`${base}/apartments/team`, { waitUntil: "networkidle" }); await page.getByRole("tab", { name: "Robot", exact: true }).click(); };

  // Someone who is not Peter or a team lead has no Robot tab.
  robotTab = false;
  await page.goto(`${base}/apartments/team`, { waitUntil: "networkidle" });
  await page.waitForSelector('[role="tab"]');
  expectThat((await page.getByRole("tab", { name: "Robot", exact: true }).count()) === 0, "a plain agent should have no Robot tab");
  robotTab = true;

  // Off: the tab says so and offers nothing to do.
  await openTab();
  await page.waitForSelector('[data-robot="off"]');
  expectThat((await page.locator('[data-robot-add="true"]').count()) === 0, "no practice renter can be added while the robot is off");
  await shot("off");

  // The owner's switch.
  await page.goto(`${base}/apartments/admin`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-robot-setting="off"]');
  await page.locator('[data-robot-setting="off"]').scrollIntoViewIfNeeded();
  await page.click('[data-robot-setting-toggle="true"]');
  await page.waitForSelector('[data-robot-setting="practice"]');
  await shot("owner-switch");

  // A real form lead arrives (made up here) and the robot's round runs: its hello shows as a practice bubble, with no reply box.
  await openRobotThread(w.store, { inquiryId: 41, locatorTeamId: null, name: "Jamie Rivera-Montgomery de la Fuente", phoneE164: "+12105551234" }, w.now());
  await runRobotRound(w.store, w.now());
  await openTab();
  await page.waitForSelector('[data-robot="practice"]');
  await page.waitForSelector('[data-robot-thread="1"] [data-robot-line="out"]');
  expectThat((await page.locator('[data-robot-thread="1"] [data-robot-reply-box]').count()) === 0, "a real lead must have no box to type a reply into");
  expectThat((await page.locator('[data-robot-thread="1"] [data-robot-skip-day]').count()) === 0, "a real lead's clock cannot be moved");

  // A practice renter: hello, yes, a list, a heart, the guest card stop, a tour time, the confirmation.
  await page.fill("#robot-practice-name", "Test Renter");
  await page.click('[data-robot-add="true"] button[type="submit"]');
  const t = '[data-robot-thread="2"]';
  await page.waitForSelector(`${t} [data-robot-line="out"]`);
  await page.click(`${t} [data-robot-quick="Are you a bot?"]`);
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} [data-robot-line="out"]`).length === 2, t);
  expectThat((await page.locator(t).innerText()).includes("automated assistant"), "asked if it is a bot, it should say it is automated");
  await page.click(`${t} [data-robot-quick="Yes"]`);
  await page.waitForSelector(`${t} [data-robot-list="true"]`);
  await shot("list");
  await page.click(`${t} [data-robot-heart="${"a".repeat(16)}"]`);
  await page.waitForSelector(`${t} [data-robot-note="open"]`);
  await page.waitForSelector(`${t} [data-robot-tour="true"]`);
  const tomorrow = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await page.fill(`${t} [data-robot-tour-time="true"]`, `${tomorrow}T14:00`);
  await page.click(`${t} [data-robot-tour-save="true"]`);
  await page.waitForTimeout(400);
  expectThat(!(await page.locator(t).innerText()).includes("You're set"), "the tour must not be confirmed before the guest card is sent");
  await shot("guest-card-stop");
  await page.click(`${t} [data-robot-guest-card="true"]`);
  await page.waitForSelector(`${t}[data-robot-stage="tour_set"]`);
  const text = await page.locator(t).innerText();
  expectThat(text.includes("You're set: The Arbors at Stone Oak") && text.includes("2 PM"), "the tour confirmation should name the community and say 2 PM Central");
  await shot("tour-set");

  // A second practice renter at the escort-only complex, then STOP: nothing more can be done to that conversation.
  await page.fill("#robot-practice-name", "Second Tester");
  await page.click('[data-robot-add="true"] button[type="submit"]');
  const u = '[data-robot-thread="3"]';
  await page.waitForSelector(`${u} [data-robot-line="out"]`);
  await page.click(`${u} [data-robot-quick="Yes"]`);
  await page.waitForSelector(`${u} [data-robot-list="true"]`);
  await page.click(`${u} [data-robot-heart="${"b".repeat(16)}"]`);
  await page.waitForSelector(`${u} [data-robot-note="open"]`);
  expectThat((await page.locator(u).innerText()).includes("only if you go with them"), "Peter should be told an escort-only complex is his");
  await page.click(`${u} [data-robot-skip-day="true"]`);
  await page.waitForTimeout(300);
  await page.click(`${u} [data-robot-pause="true"]`);
  await page.waitForSelector(`${u} [data-robot-resume="true"]`);
  await page.click(`${u} [data-robot-quick="STOP"]`);
  await page.waitForSelector(`${u}[data-robot-stage="stopped"]`);
  expectThat((await page.locator(`${u} [data-robot-reply-box], ${u} [data-robot-take], ${u} [data-robot-pause], ${u} [data-robot-resume], ${u} [data-robot-heart]`).count()) === 0, "after STOP there should be nothing left to press but Remove");
  await shot("after-stop");

  for (const line of w.messages) if (/\d\s?%|\$\s?\d|commission|bonus/i.test(`${line.body} ${line.why ?? ""}`)) problems.push(`${width}: a line holds a pay figure: ${line.body}`);
  for (const line of w.messages) if (line.direction === "out" && line.status !== "practice") problems.push(`${width}: a text is not a practice line: ${line.status}`);
  const strays = [...seen].filter((path) => !/^apartments\.(locator|robot|admin)\./.test(path));
  if (strays.length) problems.push(`${width}: asked for ${strays.join(", ")}`);
  await page.close();
}
await browser.close();
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "OK: no page errors, nothing wider than the screen, every text a practice line");
process.exit(problems.length ? 1 : 0);
