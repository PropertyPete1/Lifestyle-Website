/**
 * Looks at the LIVE screens of the texting robot in a test browser: the Robot tab with a real-looking (made-up)
 * renter in live, and the owner's "Real texting from your phone" section. No server, no database, no phone, no
 * Mac: NOTHING IS SENT. The robot's real live rules run over a made-up conversation kept in memory here, and
 * "the Mac" is this script calling the same two functions the Mac's door calls.
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-robot-live-preview.mts <out dir>
 */
import { chromium } from "playwright";
import superjson from "superjson";
import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "../shared/apartments";
import { ROBOT_HOURS, ROBOT_MAX_NUDGES, ROBOT_MAX_STARTS_PER_DAY } from "../shared/apartmentsRobot";
import { deskView, type RobotMode } from "../shared/apartmentsRobotDesk";
import { officeSummary } from "../shared/apartmentsOffice";
import { CLOSED_WEEK, TOUR_HOURS } from "../shared/apartmentsRobotTimes";
import { SEND_MODES, type SendMode } from "../shared/apartmentsRobotSend";
import { macWatch } from "../shared/apartmentsRobotWatch";
import { PHONE_FINE, afterNotLeft, phoneNotice, watchWithPhone, type PhoneState } from "../shared/apartmentsRobotPhone";
import { deskAct, openRobotThread, robotReceive, runRobotRound, type RobotStore } from "../server/apartmentsRobotDesk";
import type { MacStore } from "../server/apartmentsRobotMac";
import { approveLive, dropLive, handOutLive, switchRobot, takeBackLive, takeReportLive } from "../server/apartmentsRobotSend";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const OAKS = "a".repeat(16);
const LONG = "b".repeat(16);
const NAMES = new Map([[OAKS, "The Arbors at Stone Oak"], [LONG, "Casa Bonita on the Riverwalk Extension Apartments"]]);

function world() {
  const threads = new Map<number, ApartmentRobotThread>();
  const messages: ApartmentRobotMessage[] = [];
  let nextThread = 1, nextMessage = 1;
  // Noon Central today, so the robot is inside its hours whenever this runs.
  const noon = new Date(); noon.setUTCHours(18, 0, 0, 0);
  const clock = { at: noon.getTime() };
  const now = () => new Date(clock.at);
  const state = { mode: "practice" as RobotMode, send: "off" as SendMode };
  const store: RobotStore = {
    mode: async () => state.mode,
    thread: async (id) => threads.get(id) ?? null,
    threadByPhone: async (phone) => [...threads.values()].find((row) => row.phoneE164 === phone) ?? null,
    insertThread: async (values) => {
      const id = nextThread++;
      threads.set(id, { id, inquiryId: values.inquiryId ?? null, locatorTeamId: null, name: values.name, phoneE164: values.phoneE164, sandbox: values.sandbox ?? false, stage: "new", paused: false, optedOutAt: null, lastInAt: null, lastOutAt: null, nudges: 0, listPicks: null, listToken: null, tourCommunityId: null, tourCommunity: null, tourEscortOnly: false, tourGuestCardSent: false, tourWhen: null, tourAt: null, waitingOn: null, nextCheckAt: now(), createdAt: now(), updatedAt: now() });
      return id;
    },
    updateThread: async (id, change) => { const row = threads.get(id); if (row) threads.set(id, { ...row, ...change, updatedAt: now() }); },
    due: async (at, limit) => [...threads.values()].filter((row) => !row.paused && row.nextCheckAt <= at).slice(0, limit),
    lead: async () => ({ consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null }),
    lines: async (threadId) => messages.filter((line) => line.threadId === threadId),
    addLines: async (threadId, lines, at) => { for (const line of lines) messages.push({ handedAt: null, macRef: null, notBefore: null, waitMs: null, onSent: null, ...line, id: nextMessage++, threadId, createdAt: at, settledAt: line.settledAt ?? (line.status === "practice" || line.status === "received" ? at : null) }); },
    closeNotes: async (threadId, which) => { for (const line of messages) if (line.threadId === threadId && line.direction === "note" && line.status === "open" && ("id" in which ? line.id === which.id : line.kind === which.kind)) line.status = "done"; },
    pickList: async () => ({ handles: [OAKS, LONG], names: [...NAMES.values()] }),
    community: async (handle) => (NAMES.has(handle) ? { id: 1, name: NAMES.get(handle)!, escortOnly: false } : null),
    shift: async () => undefined,
    removeThread: async () => undefined,
    live: {
      send: async () => state.send,
      setLine: async (id, change) => { Object.assign(messages.find((line) => line.id === id)!, change); },
      makeList: async () => ({ token: "t".repeat(48), url: `https://lifestyledesignrealty.com/apartments?list=${"t".repeat(48)}` }),
    },
  };
  const mac: MacStore = {
    mode: async () => state.mode,
    line: async (id) => messages.find((line) => line.id === id) ?? null,
    thread: store.thread,
    threadByPhone: store.threadByPhone,
    approved: async (limit) => messages.filter((line) => line.status === "approved" && line.direction === "out").slice(0, limit),
    setLine: async (id, change) => { Object.assign(messages.find((line) => line.id === id)!, change); },
    addNote: async (threadId, body, why, at) => { messages.push({ id: nextMessage++, threadId, direction: "note", kind: "tell_peter", body, why, status: "open", counts: false, createdAt: at, settledAt: null, handedAt: null, macRef: null, notBefore: null, waitMs: null, onSent: null }); },
    hasRef: async (ref) => messages.some((line) => line.macRef === ref),
    stampRef: async () => undefined,
    listenTo: async () => [...threads.values()].map((row) => row.phoneE164),
    wipeReal: async () => 0,
  };
  // How long ago "the Mac" last asked. 0 = just now; the walkthrough makes it go quiet to look at the notice.
  const macQuiet = { minutes: 0 };
  const macStatus = () => ({ connected: true, seenAt: new Date(clock.at - macQuiet.minutes * 60_000).toISOString() });
  // What the site knows about his phone passing texts to the Mac (queue item 31). The walkthrough makes two texts "not leave" to look at the line.
  const phone = { state: PHONE_FINE as PhoneState };
  const watch = () => {
    const send = state.mode === "live" ? state.send : ("off" as const);
    return watchWithPhone(macWatch({ mode: state.mode, send, mac: macStatus(), threads: [...threads.values()], lines: messages, now: now() }), phoneNotice({ mode: state.mode, send, state: phone.state, now: now() }));
  };
  const desk = () => {
    const list = [...threads.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).map((row) => ({ ...deskView(row, messages.filter((line) => line.threadId === row.id), NAMES), cards: [] }));
    return { mode: state.mode, mac: macStatus(), watch: watch(), send: state.mode === "live" ? state.send : ("off" as const), rules: { from: ROBOT_HOURS.from, until: ROBOT_HOURS.until, startsPerDay: ROBOT_MAX_STARTS_PER_DAY, nudges: ROBOT_MAX_NUDGES }, needsYou: list.reduce((sum, thread) => sum + thread.needsYou, 0), threads: list, cardMode: "off" as const };
  };
  /** What the Mac would do: ask, and say every text it was handed went. Nothing is sent anywhere. */
  const macRound = async () => {
    const handed = await handOutLive({ desk: store, mac }, now());
    if (handed.texts.length) await takeReportLive({ desk: store, mac }, { do: "report", sent: handed.texts.map((text) => text.id), failed: [], held: [], notLeft: [], unsure: [], received: [] }, now(), robotReceive);
    return handed.texts.length;
  };
  return { store, mac, state, clock, now, desk, messages, macRound, macQuiet, watch, phone };
}

const problems: string[] = [];
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
for (const width of [1440, 1024, 390]) {
  const w = world();
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => problems.push(`${width}: ${error.message}`));
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
    const posted = JSON.parse(route.request().postData() || "{}") as Record<string, { json?: any }>;
    const answers = [];
    for (const [index, path] of paths.entries()) {
      const input = (url.searchParams.has("batch") ? posted[String(index)] : (posted as { json?: any }))?.json ?? {};
      const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });
      const refused = (message: string) => ({ error: superjson.serialize({ message, code: -32600, data: { code: "BAD_REQUEST", httpStatus: 400 } }) });
      const result = (done: { ok: boolean; problem?: string }) => (done.ok ? ok({ ok: true }) : refused(done.problem ?? "No."));
      const both = { desk: w.store, mac: w.mac };
      if (path === "apartments.locator.me") answers.push(ok({ name: "Peter Allen", firstName: "Peter", email: "peter@lifestyledesignrealty.com", phoneE164: "+12105550100", fubLinked: true, teamLead: false, broker: false, books: false, robot: true, linkPath: "/apartments/u/peter" }));
      else if (path === "apartments.locator.catalog") answers.push(ok({ apartments: [], total: 0, withoutPay: 0 }));
      else if (path === "apartments.locator.office") answers.push(ok({ scope: "mine", ...officeSummary({ lists: [], leads: [], leases: [] }), sheetNotice: null, robotNotice: w.watch().notice }));
      else if (path === "apartments.robot.desk") answers.push(ok(w.desk()));
      else if (path === "apartments.robot.act") answers.push(result(await deskAct(w.store, input.id, input.action, w.now())));
      else if (path === "apartments.robot.line") answers.push(result(input.do === "approve" ? await approveLive(both, input.id, w.now()) : input.do === "drop" ? await dropLive(both, input.id, w.now()) : await takeBackLive(both, input.id, w.now())));
      else if (path === "apartments.admin.robot") answers.push(ok({ mode: w.state.mode, modes: ["off", "practice"], liveBuilt: true, send: w.state.send, sendModes: SEND_MODES }));
      else if (path === "apartments.admin.setRobot") { w.state.mode = input.mode; answers.push(ok({ mode: w.state.mode })); }
      else if (path === "apartments.admin.setRobotSend") { w.state.send = input.send; answers.push(ok({ send: w.state.send })); }
      else if (path === "apartments.admin.setRobotLive") {
        // The real switch, told that live is built (on the real site that flag decides).
        const done = await switchRobot({ built: true, set: async (mode) => { w.state.mode = mode; }, wipePractice: async () => 0 }, { mode: "live", word: input.word }, w.now());
        answers.push(done.ok ? ok({ mode: w.state.mode, wiped: done.wiped }) : refused(done.problem));
      }
      else if (path === "apartments.admin.robotCards") answers.push(ok({ mode: "off", modes: ["off", "approve", "auto"], ready: false, paying: 128, withEmail: 0 }));
      else if (path === "apartments.admin.robotHours") answers.push(ok({ week: CLOSED_WEEK, limits: TOUR_HOURS, example: [] }));
      else if (path === "apartments.admin.robotMac") answers.push(ok({ connected: true, seenAt: w.now().toISOString() }));
      else if (path === "apartments.admin.billingKeys") answers.push(ok({ secretKey: null, webhookSecret: null, open: false, webhookPath: "/api/apartments/billing/webhook" }));
      else if (path === "apartments.admin.subscriberPay") answers.push(ok({ teamPay: true }));
      else if (path === "apartments.admin.licenseQueue") answers.push(ok({ source: "Texas Real Estate Commission", waiting: [] }));
      else if (path === "apartments.admin.campaign") answers.push(ok({ on: false, connected: true, counts: {}, standingTags: {}, sendTags: { keep: "keep", winback: "win back" }, unsubscribePath: "/apartments/unsubscribe" }));
      else if (path === "apartments.admin.sheetSync") answers.push(ok({ on: false, state: { day: null, at: null, status: "never", message: "It has not looked yet.", counts: null, reasons: [], tries: 0, lastRows: null, loadedAt: null, notes: [] }, tab: "Commissions", brake: { lostPayPercent: 10, changedPercent: 50, lostRowsPercent: 50 } }));
      else answers.push(ok([]));
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? answers : answers[0]) });
  });
  const shot = async (label: string) => {
    await page.waitForTimeout(250);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${width} ${label}: page is ${wide}px wider than the screen`);
    await page.screenshot({ path: `${out}/robot-live-${width}-${label}.png`, fullPage: true });
  };
  const expectThat = (ok: boolean, label: string) => { if (!ok) problems.push(`${width}: ${label}`); };
  const openTab = async () => { await page.goto(`${base}/apartments/team`, { waitUntil: "networkidle" }); await page.getByRole("tab", { name: "Robot", exact: true }).click(); await page.waitForSelector("[data-robot]"); };

  // The owner's page: pick how texts go, a wrong word is refused, the right word turns live on.
  await page.goto(`${base}/apartments/admin`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-robot-live="off"]');
  expectThat((await page.locator('[data-robot-live="not-built"]').count()) === 0, "with live built the 'still being built' line should be gone");
  await page.locator('[data-robot-live="off"]').scrollIntoViewIfNeeded();
  await shot("owner-before");
  await page.click('[data-robot-send-mode="approve"]');
  await page.waitForSelector('[data-robot-send-mode="approve"][aria-pressed="true"]');
  await page.fill("#robot-live-word", "live");
  await page.click('[data-robot-live-on="true"]');
  await page.waitForTimeout(400);
  expectThat(w.state.mode !== "live", "a wrong word must not turn live on");
  await page.fill("#robot-live-word", "LIVE");
  await page.click('[data-robot-live-on="true"]');
  await page.waitForSelector('[data-robot-live="on"]');
  expectThat(w.state.mode === "live", "the typed word should turn live on");
  expectThat((await page.locator("#robot-live-word").count()) === 0, "once live is on the box to type the word should be gone");
  await page.locator('[data-robot-live="on"]').scrollIntoViewIfNeeded();
  await shot("owner-live");

  // A real-looking (made-up) renter fills in a form: the hello is a draft waiting for Peter's tap.
  const id = (await openRobotThread(w.store, { inquiryId: 5, locatorTeamId: null, name: "Jamie Rivera-Castellanos", phoneE164: "+12107771234" }, w.now()))!;
  await runRobotRound(w.store, w.now());
  await openTab();
  const t = `[data-robot-thread="${id}"]`;
  await page.waitForSelector(`${t} [data-robot-send]`);
  expectThat((await page.locator('[data-robot-banner="live"]').innerText()).includes("Live: I approve each text."), "the banner should say live and how texts go");
  expectThat((await page.locator(`${t} [data-robot-line-label]`).first().innerText()).includes("Waiting for your tap. Not sent."), "a draft should say it is waiting for a tap");
  expectThat((await page.locator(`${t} [data-robot-reply-box]`).count()) === 0, "a real renter must have no box to type a reply into");
  await shot("draft");

  // "Send it": approved, on its way; "Take it back" undoes it; "Send it" again.
  await page.click(`${t} [data-robot-send]`);
  await page.waitForSelector(`${t} [data-robot-take-back]`);
  expectThat((await page.locator(t).innerText()).includes("Approved. Going out from your Mac."), "an approved text should say it is going out");
  expectThat((await w.macRound()) === 0, "nothing is handed to the Mac before the text's wait is over");
  await page.click(`${t} [data-robot-take-back]`);
  await page.waitForSelector(`${t} [data-robot-send]`);
  await page.click(`${t} [data-robot-send]`);
  await page.waitForSelector(`${t} [data-robot-take-back]`);
  await shot("approved");

  // The wait passes and the Mac reports it went: a solid bubble, no buttons left on it.
  w.clock.at += 11 * 60_000;

  // The Mac goes quiet while that text is ready (queue item 20): Peter is told at the top of his office and on the Robot tab.
  await page.goto(`${base}/apartments/team`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-office-dashboard="ready"]');
  expectThat((await page.locator("[data-office-robot-notice]").count()) === 0, "no notice while the Mac is asking");
  w.macQuiet.minutes = 45;
  await page.goto(`${base}/apartments/team`, { waitUntil: "networkidle" });
  await page.waitForSelector("[data-office-robot-notice]");
  const officeNotice = await page.locator("[data-office-robot-notice]").innerText();
  expectThat(officeNotice.includes("1 text is waiting to go out, and your Mac has not asked since"), `the office should say a text is waiting on the Mac (it says: ${officeNotice})`);
  expectThat(!/Jamie|Rivera|7771234|\$/.test(officeNotice), "the notice must not name the renter, their number or a figure");
  await shot("mac-quiet-office");
  await page.click("[data-office-robot-notice]");
  await page.waitForSelector('[data-robot-watch="texts_waiting"]');
  expectThat((await page.locator("[data-robot-watch]").innerText()) === officeNotice, "the Robot tab should say the same line");
  await shot("mac-quiet-robot");
  w.macQuiet.minutes = 0;
  await openTab();
  expectThat((await page.locator("[data-robot-watch]").count()) === 0, "the line goes away when the Mac asks again");

  expectThat((await w.macRound()) === 1, "after the wait the hello should be handed to the Mac once");
  await openTab();
  await page.waitForSelector(`${t} [data-robot-line-status="sent"]`);
  expectThat((await page.locator(t).innerText()).includes("Sent from your phone"), "a text that went should say so");
  expectThat((await page.locator(`${t} [data-robot-send], ${t} [data-robot-take-back], ${t} [data-robot-drop]`).count()) === 0, "a text that went has nothing left to press");
  // Nothing is waiting now, but with the Mac quiet a reply would go unread: a second line says so in texting hours.
  w.macQuiet.minutes = 45;
  await openTab();
  await page.waitForSelector('[data-robot-watch="not_listening"]');
  expectThat((await page.locator("[data-robot-watch]").innerText()).includes("Replies from renters are not being read."), "a quiet Mac with nothing waiting should say replies are not being read");
  await shot("mac-quiet-replies");
  w.macQuiet.minutes = 0;

  // His phone stops passing texts to the Mac (queue item 31): two texts in a row did not leave. The Mac itself is asking on time.
  w.phone.state = afterNotLeft(afterNotLeft(PHONE_FINE, w.now()), w.now());
  await openTab();
  await page.waitForSelector('[data-robot-watch="phone"]');
  const phoneLine = await page.locator("[data-robot-watch]").innerText();
  expectThat(phoneLine.includes("Your phone is not passing texts to this Mac.") && phoneLine.includes("Text Message Forwarding"), "two texts that did not leave should tell Peter his phone is not passing texts, and how to turn it on");
  expectThat(!/\+1\d{10}|\$\d/.test(phoneLine), "the phone line holds no number and no figure");
  await shot("phone-not-passing-texts");
  w.phone.state = PHONE_FINE;
  await openTab();
  expectThat((await page.locator("[data-robot-watch]").count()) === 0, "the phone line goes away once a text leaves");

  // They answer; the list text is a new draft with the long community name. "Throw away" leaves the conversation where it was.
  w.clock.at += 2 * 60_000;
  await robotReceive(w.store, id, "Yes please, 2 bedrooms near Stone Oak", w.now());
  await openTab();
  await page.waitForSelector(`${t} [data-robot-send]`);
  await shot("reply-and-draft");
  const stage = (await w.store.thread(id))!.stage;
  await page.click(`${t} [data-robot-drop]`);
  await page.waitForSelector(`${t} [data-robot-line-status="dropped"]`);
  expectThat((await w.store.thread(id))!.stage === stage, "'Throw away' must not move the conversation");
  expectThat((await page.locator(t).innerText()).includes("Thrown away. Not sent."), "a thrown-away text should say it was not sent");
  await shot("thrown-away");

  // On its own: the answer to their next text is approved by itself.
  w.state.send = "auto";
  w.clock.at += 60_000;
  await robotReceive(w.store, id, "is this a bot?", w.now());
  await openTab();
  await page.waitForSelector(`${t} [data-robot-take-back]`);
  expectThat((await page.locator('[data-robot-banner="live"]').innerText()).includes("Live: Send on its own."), "the banner should say texts go on their own");
  expectThat((await page.locator(t).innerText()).includes("I'm an automated assistant for Peter Allen"), "asked if it is a bot, it says it is automated");
  await shot("auto");

  for (const line of w.messages) if (/\d\s?%|\$\s?\d|commission|bonus/i.test(`${line.body} ${line.why ?? ""}`)) problems.push(`${width}: a line holds a pay figure: ${line.body}`);
  expectThat(w.messages.filter((line) => line.status === "sent").length === 1, "exactly one text should have gone in this walkthrough");
  await page.close();
}
await browser.close();
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "OK: live screens show no page errors, nothing wider than the screen, nothing sent (the Mac is this script)");
process.exit(problems.length ? 1 : 0);
