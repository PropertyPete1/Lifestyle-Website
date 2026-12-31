/**
 * Looks at the GUEST CARD screens in a test browser (queue item 16, Dec 29, 2026): the owner's "Guest cards by
 * themselves" section, locked as it is on the real site and then as it would look once opened, and the Robot tab
 * with a made-up renter whose list went: a card waiting for a tap, a card with no address, read the card, Send it,
 * Take it back, sent, Throw away. No server, no database, no Mac, no Mail: NO EMAIL IS SENT. The real card rules
 * run over a made-up conversation kept in memory, and "the Mac" is this script calling the door's own functions.
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-robot-cards-preview.mts <out dir>
 */
import { chromium } from "playwright";
import superjson from "superjson";
import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { APARTMENTS_CONSENT_TEXT } from "../shared/apartments";
import { ROBOT_HOURS, ROBOT_MAX_NUDGES, ROBOT_MAX_STARTS_PER_DAY } from "../shared/apartmentsRobot";
import { deskView, type RobotMode } from "../shared/apartmentsRobotDesk";
import { officeSummary } from "../shared/apartmentsOffice";
import { CLOSED_WEEK, TOUR_HOURS } from "../shared/apartmentsRobotTimes";
import { type SendMode } from "../shared/apartmentsRobotSend";
import { deskAct, openRobotThread, robotReceive, runRobotRound, type RobotStore } from "../server/apartmentsRobotDesk";
import type { MacStore } from "../server/apartmentsRobotMac";
import { approveLive, dropLive, handOutLive, takeBackLive, takeReportLive } from "../server/apartmentsRobotSend";
import type { ApartmentRobotCard } from "../drizzle/schema";
import { CARD_LABELS, CARD_MODES, type CardCommunity, type CardMode } from "../shared/apartmentsRobotCards";
import { afterTextsSent, approveCard, cardView, dropCard, takeBackCard, type CardStore } from "../server/apartmentsRobotCards";
import { handleGmailCall, hashGmailKey } from "../server/apartmentsRobotGmail";
import { gmailCardsNotice, gmailSenderLine, readPairingLine, type GmailSender } from "../shared/apartmentsRobotGmail";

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
  const state = { mode: "live" as RobotMode, send: "approve" as SendMode, cards: "approve" as CardMode, ready: false, gmailHash: null as string | null, gmailSeenAt: null as string | null, gmailAs: null as string | null };
  const OWNER = "peter@lifestyledesignrealty.com";
  /** A made-up key for the made-up Gmail script. Nothing here reaches Google. */
  const GMAIL_KEY = `ldr_gmail_${"7".repeat(64)}`;
  const sender = (): GmailSender => ({ paired: Boolean(state.gmailHash), seenAt: state.gmailSeenAt, as: state.gmailAs });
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
  const cards: ApartmentRobotCard[] = [];
  let nextCard = 1;
  // Made-up communities: one with a (long) leasing address, one with none on file.
  const COMMUNITIES: CardCommunity[] = [
    { id: 1, handle: OAKS, name: NAMES.get(OAKS)!, live: true, leasingContactName: "Dana Lee", leasingContactEmail: "leasing.office@thearborsatstoneoak-apartments.example" },
    { id: 2, handle: LONG, name: NAMES.get(LONG)!, live: true, leasingContactName: null, leasingContactEmail: null },
  ];
  const cardStore: CardStore = {
    mode: async () => (state.ready ? state.cards : "off"),
    agent: async () => ({ name: "Peter Allen", email: "peter@lifestyledesignrealty.com", phone: "(210) 555-0100" }),
    client: async (thread) => ({ name: thread.name, phoneE164: thread.phoneE164, email: "jamie@example.com", moveInDate: "2027-02-01", budget: 1500, beds: "2" }),
    communities: async (handles) => handles.map((handle) => COMMUNITIES.find((item) => item.handle === handle)).filter((item): item is CardCommunity => Boolean(item)),
    cards: async (threadId) => cards.filter((card) => card.threadId === threadId),
    card: async (id) => cards.find((card) => card.id === id) ?? null,
    approved: async (limit) => cards.filter((card) => card.status === "approved").slice(0, limit),
    insert: async (threadId, rows, at) => { for (const row of rows) cards.push({ id: nextCard++, threadId, createdAt: at, handedAt: null, sentAt: null, ...row }); },
    set: async (id, change) => { Object.assign(cards.find((card) => card.id === id)!, change); },
    sentToday: async () => cards.filter((card) => card.status === "sent").length,
    toursWithCardOut: async () => [],
  };
  const desk = () => {
    const list = [...threads.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).map((row) => ({ ...deskView(row, messages.filter((line) => line.threadId === row.id), NAMES), cards: cards.filter((card) => card.threadId === row.id).map((card) => ({ ...cardView(card), label: CARD_LABELS[card.status] })) }));
    return { mode: state.mode, mac: { connected: true, seenAt: now().toISOString() }, send: state.mode === "live" ? state.send : ("off" as const), rules: { from: ROBOT_HOURS.from, until: ROBOT_HOURS.until, startsPerDay: ROBOT_MAX_STARTS_PER_DAY, nudges: ROBOT_MAX_NUDGES }, needsYou: list.reduce((sum, thread) => sum + thread.needsYou, 0), threads: list, cardMode: state.ready ? state.cards : ("off" as const), cardsNotice: state.ready ? gmailCardsNotice({ waiting: cards.filter((card) => card.status === "approved").length, sender: sender(), owner: OWNER, mac: { connected: true, seenAt: now() }, now: now() }) : null };
  };
  /** What the Mac would do: ask, and say every text it was handed went. Nothing is sent anywhere. */
  const deps = { desk: store, mac, cards: cardStore };
  const macRound = async () => {
    const handed = await handOutLive({ desk: store, mac }, now());
    const sent = handed.texts.map((text) => text.id);
    if (sent.length) { await takeReportLive({ desk: store, mac }, { do: "report", sent, failed: [], held: [], notLeft: [], unsure: [], received: [] }, now(), robotReceive); await afterTextsSent(deps, sent, now()); }
    return handed.texts.length;
  };
  /** What the script in his Gmail would do, through the site's real door: ask for cards and say each one went. No email is sent anywhere. */
  const gmailDoor = (body: unknown) => handleGmailCall({ ...deps, keyHash: state.gmailHash, macStatus: async () => ({ connected: true, seenAt: now() }), seen: async (when, as) => { state.gmailSeenAt = when.toISOString(); state.gmailAs = as; } }, GMAIL_KEY, JSON.stringify(body), now());
  const mailRound = async () => {
    const handed = ((await gmailDoor({ do: "next", as: OWNER })).json.cards ?? []) as { id: number; to: string; from: string }[];
    if (handed.length) await gmailDoor({ do: "report", as: OWNER, sent: handed.map((card) => card.id) });
    return handed;
  };
  const gmailStatus = () => ({ ...sender(), owner: OWNER, line: gmailSenderLine(sender(), OWNER, now()), doorPath: "/api/apartments/robot/cards" });
  const pairLine = `ldr-gmail-pair-${hashGmailKey(GMAIL_KEY)}`;
  return { store, mac, deps, state, clock, now, desk, messages, cards, macRound, mailRound, gmailStatus, pairLine, GMAIL_KEY };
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
      const cardCounts = { modes: CARD_MODES, ready: w.state.ready, paying: 128, withEmail: 9 };
      if (path === "apartments.locator.me") answers.push(ok({ name: "Peter Allen", firstName: "Peter", email: "peter@lifestyledesignrealty.com", phoneE164: "+12105550100", fubLinked: true, teamLead: false, broker: false, books: false, robot: true, linkPath: "/apartments/u/peter" }));
      else if (path === "apartments.locator.catalog") answers.push(ok({ apartments: [], total: 0, withoutPay: 0 }));
      else if (path === "apartments.locator.office") answers.push(ok({ scope: "mine", ...officeSummary({ lists: [], leads: [], leases: [] }) }));
      else if (path === "apartments.robot.desk") answers.push(ok(w.desk()));
      else if (path === "apartments.robot.act") answers.push(result(await deskAct(w.store, input.id, input.action, w.now())));
      else if (path === "apartments.robot.line") answers.push(result(input.do === "approve" ? await approveLive(both, input.id, w.now()) : input.do === "drop" ? await dropLive(both, input.id, w.now()) : await takeBackLive(both, input.id, w.now())));
      else if (path === "apartments.robot.card") answers.push(result(input.do === "approve" ? await approveCard(w.deps, input.id, w.now()) : input.do === "drop" ? await dropCard(w.deps, input.id, w.now()) : await takeBackCard(w.deps, input.id, w.now())));
      else if (path === "apartments.admin.robot") answers.push(ok({ mode: w.state.mode, modes: ["off", "practice"], liveBuilt: true, send: w.state.send, sendModes: ["off", "approve", "auto"] }));
      else if (path === "apartments.admin.robotCards") answers.push(ok({ mode: w.state.ready ? w.state.cards : "off", ...cardCounts }));
      else if (path === "apartments.admin.setRobotCards") {
        // The real route's rule: while the lock is shut, only "off" is taken.
        if (input.mode !== "off" && !w.state.ready) answers.push(refused("Guest cards cannot go out by themselves yet. This waits for Peter's go."));
        else { w.state.cards = input.mode; answers.push(ok({ mode: w.state.cards })); }
      }
      else if (path === "apartments.admin.robotGmail") answers.push(ok(w.gmailStatus()));
      else if (path === "apartments.admin.pairRobotGmail") {
        // The real route's rule: only the pairing line is taken; the key itself is refused.
        const read = readPairingLine(input.line);
        if (!read.ok) answers.push(refused(read.problem));
        else { Object.assign(w.state, { gmailHash: read.keyHash, gmailSeenAt: null, gmailAs: null }); answers.push(ok(w.gmailStatus())); }
      }
      else if (path === "apartments.admin.unpairRobotGmail") { Object.assign(w.state, { gmailHash: null, gmailSeenAt: null, gmailAs: null }); answers.push(ok(w.gmailStatus())); }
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
    await page.screenshot({ path: `${out}/robot-cards-${width}-${label}.png`, fullPage: true });
  };
  const expectThat = (ok: boolean, label: string) => { if (!ok) problems.push(`${width}: ${label}`); };
  const openTab = async () => { await page.goto(`${base}/apartments/team`, { waitUntil: "networkidle" }); await page.getByRole("tab", { name: "Robot", exact: true }).click(); await page.waitForSelector("[data-robot]"); };
  const ownerSection = async (state: string) => { await page.goto(`${base}/apartments/admin`, { waitUntil: "networkidle" }); await page.waitForSelector(`[data-robot-cards-setting="${state}"]`); await page.locator("[data-robot-cards-setting]").scrollIntoViewIfNeeded(); };

  // The owner's page as it is on the real site: built, switched off, nothing to press.
  await ownerSection("locked");
  const locked = await page.locator("[data-robot-cards-setting]").innerText();
  expectThat(locked.includes("9 of 128 paying communities have a leasing email on file"), "the owner's section should say how many communities have a leasing email");
  expectThat(locked.includes("built and switched off") && (await page.locator("[data-robot-cards-mode]").count()) === 0, "while locked there must be no button that turns cards on");
  await shot("owner-locked");

  // A made-up renter's hello and list go out while the lock is shut: no card is written and the Robot tab shows none.
  /** The robot writes, Peter's tap approves, the wait passes and "the Mac" says it went. */
  const sendWaiting = async (thread: number) => {
    for (const line of w.messages.filter((item) => item.threadId === thread && item.direction === "out" && item.status === "draft")) await approveLive({ desk: w.store, mac: w.mac }, line.id, w.now());
    w.clock.at += 11 * 60_000;
    for (let round = 0; round < 3; round += 1) await w.macRound();
  };
  /** A made-up renter fills in the form and the conversation runs until their list has gone. */
  const renterWithList = async (name: string, phoneE164: string) => {
    const thread = (await openRobotThread(w.store, { inquiryId: 5, locatorTeamId: null, name, phoneE164 }, w.now()))!;
    await runRobotRound(w.store, w.now());
    await sendWaiting(thread);
    for (const said of ["Next month", "2 bed 2 bath near Stone Oak, under 1500. Good credit, no evictions"]) { w.clock.at += 60_000; await robotReceive(w.store, thread, said, w.now()); await sendWaiting(thread); }
    expectThat(Boolean((await w.store.thread(thread))!.listToken), `${name} should have been sent a list by now`);
    return thread;
  };
  const before = await renterWithList("Sam Okafor", "+12108881234");
  expectThat(w.cards.length === 0, "with the lock shut, a list that went must write no card");
  await openTab();
  await page.waitForSelector(`[data-robot-thread="${before}"]`);
  expectThat((await page.locator("[data-robot-cards]").count()) === 0 && (await page.locator("[data-robot-card-mode]").count()) === 0, "with the lock shut the Robot tab must show nothing about guest cards");

  // From here on: how it looks once Peter has said go (the lock opened and "I approve each guest card" picked).
  w.state.ready = true;
  await ownerSection("approve");
  expectThat((await page.locator('[data-robot-cards-mode="approve"][aria-pressed="true"]').count()) === 1, "once opened, the owner's section should show which way is picked");
  // His Gmail: not connected yet; the key itself is refused; the pairing line connects it; "Disconnect" asks first.
  const gmailBlock = page.locator("[data-robot-gmail]");
  expectThat((await gmailBlock.innerText()).includes("Not connected yet"), "before pairing the owner's page should say his Gmail is not connected");
  expectThat(!/Mail app|--cards/.test(await page.locator("[data-robot-cards-setting]").innerText()), "the owner's section must not name the Mail app or a helper flag");
  await page.fill("#robot-gmail-line", w.GMAIL_KEY);
  await page.click("[data-robot-gmail-pair]");
  await page.waitForTimeout(300);
  expectThat(w.state.gmailHash === null && (await page.locator('[data-robot-gmail="none"]').count()) === 1, "the key itself must be refused and nothing stored");
  await page.fill("#robot-gmail-line", w.pairLine);
  await page.click("[data-robot-gmail-pair]");
  await page.waitForSelector('[data-robot-gmail="paired"]');
  expectThat((await gmailBlock.innerText()).includes("has not asked yet"), "once paired the owner's page should say the script has not asked yet");
  await page.click('[data-robot-gmail-unpair="ask"]');
  await page.waitForSelector('[data-robot-gmail-unpair="sure"]');
  await shot("owner-gmail-disconnect");
  await page.click('[data-robot-gmail-unpair="yes"]');
  await page.waitForSelector('[data-robot-gmail="none"]');
  await shot("owner-open");
  await page.click('[data-robot-cards-mode="auto"]');
  await page.waitForSelector('[data-robot-cards-mode="auto"][aria-pressed="true"]');
  await page.click('[data-robot-cards-mode="approve"]');
  await page.waitForSelector('[data-robot-cards-mode="approve"][aria-pressed="true"]');

  // The next renter's list goes out: one card waits for a tap, one has nowhere to go, and Peter gets a note.
  const id = await renterWithList("Jamie Rivera-Castellanos", "+12107771234");
  const t = `[data-robot-thread="${id}"]`;
  expectThat(w.cards.map((card) => card.status).join(",") === "draft,no_address", `a list that went should write one waiting card and one with no address (got ${w.cards.map((card) => card.status).join(",") || "none"})`);
  await openTab();
  await page.waitForSelector(`${t} [data-robot-card-send]`);
  const first = w.cards[0].id;
  expectThat((await page.locator('[data-robot-card-mode="approve"]').innerText()).includes("I approve each guest card"), "the banner should say how guest cards go");
  expectThat((await page.locator(`${t} [data-robot-card-status="no_address"]`).innerText()).includes("No leasing email on file"), "a card with no address should say so and have no Send button");
  expectThat((await page.locator(`${t} [data-robot-card-status="no_address"] [data-robot-card-send]`).count()) === 0, "a card with no address must not be sendable");
  expectThat((await page.locator(t).innerText()).includes("wait for your tap"), "Peter's note should say the cards wait for his tap");
  await page.click(`${t} [data-robot-card-read="${first}"]`);
  await page.waitForSelector(`${t} [data-robot-card-text]`);
  const text = await page.locator(`${t} [data-robot-card-text]`).innerText();
  expectThat(text.includes("GUEST CARD") && text.includes("Jamie Rivera-Castellanos") && text.includes("Peter Allen"), "the card should open and read as Steven's guest card");
  await shot("waiting");

  // "Send it", "Take it back", "Send it"; then the script in his Gmail says it went.
  await page.click(`${t} [data-robot-card-send="${first}"]`);
  await page.waitForSelector(`${t} [data-robot-card-take-back="${first}"]`);
  expectThat((await page.locator(`${t} [data-robot-card="${first}"]`).innerText()).includes("Approved. Going out from your Gmail."), "an approved card should say it is going out");
  // His Gmail is not connected yet: the Robot tab says the card is stuck, in one line.
  await openTab();
  await page.waitForSelector("[data-robot-cards-notice]");
  expectThat((await page.locator("[data-robot-cards-notice]").innerText()).includes("1 guest card is approved and waiting. Your Gmail is not connected yet"), "an approved card with no Gmail connected should be called out");
  expectThat((await w.mailRound()).length === 0, "an unpaired script must be handed nothing");
  await shot("stuck");
  Object.assign(w.state, { gmailHash: readPairingLine(w.pairLine).ok ? (readPairingLine(w.pairLine) as { keyHash: string }).keyHash : null });
  await page.click(`${t} [data-robot-card-take-back="${first}"]`);
  await page.waitForSelector(`${t} [data-robot-card-send="${first}"]`);
  await page.click(`${t} [data-robot-card-send="${first}"]`);
  await page.waitForSelector(`${t} [data-robot-card-take-back="${first}"]`);
  await shot("approved");
  const mailed = await w.mailRound();
  expectThat(mailed.length === 1 && mailed[0].to === "leasing.office@thearborsatstoneoak-apartments.example" && mailed[0].from === "peter@lifestyledesignrealty.com", "his Gmail should be handed the one approved card, to the one leasing address, from Peter's address");
  await openTab();
  await page.waitForSelector(`${t} [data-robot-card-status="sent"]`);
  expectThat((await page.locator("[data-robot-cards-notice]").count()) === 0, "with nothing stuck the Robot tab should say nothing about waiting cards");
  expectThat((await page.locator(`${t} [data-robot-card="${first}"]`).innerText()).includes("Sent from your email"), "a card that went should say so");
  expectThat((await page.locator(`${t} [data-robot-card="${first}"] [data-robot-card-send], ${t} [data-robot-card="${first}"] [data-robot-card-drop]`).count()) === 0, "a card that went has nothing left to press but Read");
  await shot("sent");
  expectThat((await w.mailRound()).length === 0, "a card is handed to his Gmail once");

  for (const card of w.cards) if (/\d\s?%|bonus|escort/i.test(`${card.body} ${card.subject} ${card.why ?? ""}`)) problems.push(`${width}: a card holds a pay figure`);
  expectThat(w.cards.filter((card) => card.status === "sent").length === 1, "exactly one card should have 'gone' in this walkthrough");
  await page.close();
}
await browser.close();
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "OK: guest card screens show no page errors, nothing wider than the screen, no email sent (his Gmail is this script)");
process.exit(problems.length ? 1 : 0);
