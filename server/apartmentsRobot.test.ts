import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APARTMENTS_CONSENT_TEXT } from "../shared/apartments";
import { needsFromAnswers } from "./apartmentsRobotLive";
import {
  ASKED_WANTS_WHY, NOTHING_KNOWN, PETER_VOICE, ROBOT_MAX_NUDGES, ROBOT_MAX_STARTS_PER_DAY, centralHour, escortOnly, mergeKnown, missingWants, readReply, readWants, robotMayText, robotNextStep, robotOnReply, robotPickList, robotTexts, wantsQuestion, withinRobotHours,
  type RobotAction, type RobotCandidate, type RobotLead, type RobotThread,
} from "../shared/apartmentsRobot";

/* Made-up renters and communities only. Nothing here can send: the rules only write drafts. */
const NOON = new Date("2026-12-28T18:00:00Z"); // noon Central, a Monday
const hours = (n: number, from: Date = NOON) => new Date(from.getTime() + n * 60 * 60 * 1000);
const lead = (over: Partial<RobotLead> = {}): RobotLead => ({ name: "Jamie Rivera", phoneE164: "+12105550123", consentText: APARTMENTS_CONSENT_TEXT, source: "form", subscriberId: null, optedOutAt: null, ...over });
const thread = (over: Partial<RobotThread> = {}): RobotThread => ({ lead: lead(), stage: "new", lastOutAt: null, lastInAt: null, nudges: 0, startsToday: 0, listUrl: null, listCount: 0, tour: null, ...over });
const texts = (actions: RobotAction[]) => actions.flatMap((action) => (action.kind === "text" ? [action.body] : []));
const kinds = (actions: RobotAction[]) => actions.map((action) => action.kind);

describe("who the robot may text", () => {
  it("only someone who filled in our own form, agreed to texts, has a US number and has not said stop", () => {
    expect(robotMayText(lead())).toEqual({ ok: true });
    expect(robotMayText(lead({ source: "typed_in" }))).toMatchObject({ ok: false });
    expect(robotMayText(lead({ source: "crm" }))).toMatchObject({ ok: false });
    expect(robotMayText(lead({ consentText: null }))).toMatchObject({ ok: false });
    expect(robotMayText(lead({ consentText: "I agree to be emailed." }))).toMatchObject({ ok: false });
    expect(robotMayText(lead({ phoneE164: null }))).toMatchObject({ ok: false });
    expect(robotMayText(lead({ phoneE164: "+442071234567" }))).toMatchObject({ ok: false });
    expect(robotMayText(lead({ optedOutAt: NOON }))).toEqual({ ok: false, why: "They said stop." });
    // An outside agent's lead is never the robot's.
    expect(robotMayText(lead({ subscriberId: 4 }))).toMatchObject({ ok: false });
  });

  it("keeps to 9 AM to 8 PM Central, in winter and in summer", () => {
    expect(centralHour(NOON)).toBe(12);
    expect([new Date("2026-12-28T14:59:00Z"), new Date("2026-12-28T15:00:00Z"), new Date("2026-12-29T01:59:00Z"), new Date("2026-12-29T02:00:00Z")].map(withinRobotHours)).toEqual([false, true, true, false]);
    expect([new Date("2026-07-06T13:59:00Z"), new Date("2026-07-06T14:00:00Z"), new Date("2026-07-07T00:59:00Z"), new Date("2026-07-07T01:00:00Z")].map(withinRobotHours)).toEqual([false, true, true, false]);
  });
});

describe("reading a renter's text", () => {
  it("hears stop said many ways", () => {
    for (const text of ["STOP", "stop.", " Stop! ", "StopAll", "unsubscribe", "Cancel", "END", "quit", "opt out", "Please stop", "stop texting me", "Stop messaging me please", "do not text me", "don't text this number", "Dont contact me again", "take me off your list", "remove me from this", "leave me alone", "wrong number", "no more texts", "not interested", "I'm not interested thanks", "stop it"]) expect(readReply(text), text).toBe("stop");
  });

  it("does not take an ordinary sentence for stop", () => {
    expect(readReply("Can I stop by tomorrow to see it?")).toBe("tour");
    expect(readReply("Is there a bus stop close to it")).toBe("other");
    expect(readReply("I'm not interested in the first one, what else is there")).toBe("other");
    expect(readReply("Does the lease end in June?")).toBe("other");
    expect(readReply("can I cancel the tour and pick another day")).toBe("tour");
  });

  it("tells the other things apart, and leaves what it does not understand for Peter", () => {
    expect(["are you a bot?", "Is this a real person", "is this AI", "am I talking to a human"].map(readReply)).toEqual(["bot", "bot", "bot", "bot"]);
    expect(["who is this", "Who's this?", "who are you"].map(readReply)).toEqual(["who", "who", "who"]);
    expect(["call me", "Can you call me after 5", "give me a call"].map(readReply)).toEqual(["call", "call", "call"]);
    expect(["I want to tour the second one", "can we visit Saturday", "when can I see it"].map(readReply)).toEqual(["tour", "tour", "tour"]);
    expect(["Yes", "yeah that works", "ok", "Sure!"].map(readReply)).toEqual(["yes", "yes", "yes", "yes"]);
    expect(["no", "Nope", "not now"].map(readReply)).toEqual(["no", "no", "no"]);
    expect(["START", "help", "", "Do they take a 70 lb dog?", "what's the deposit"].map(readReply)).toEqual(["start", "help", "other", "other", "other"]);
  });
});

describe("what the robot says", () => {
  it("texts the way Peter does, says who it is from and how to stop in the first text, and never claims to be a person", () => {
    const hello = robotTexts.hello(lead());
    expect(hello).toBe("Hi Jamie, it's Peter with Lifestyle Design Realty. Got your apartment request. How soon are you looking to move?");
    // Peter, Dec 28 2026: the link sits on a line of its own, then "let me know which ones you like so I can set up a tour".
    expect(robotTexts.list(lead(), { url: "https://example.com/l", count: 5, fits: true })).toBe("Jamie, here are 5 I'd look at based on what you told me:\n\nhttps://example.com/l\n\nTell me which ones you like and I'll confirm pricing and set up the tours.");
    expect(robotTexts.list(lead(), { url: "https://example.com/l", count: 1 })).toBe("Jamie, here is one I'd look at:\n\nhttps://example.com/l\n\nTell me which you like and I'll confirm pricing and set up a tour.");
    expect(robotTexts.nudge(lead(), { url: "https://example.com/l" })).toBe("Hey Jamie, any of these catch your eye?\n\nhttps://example.com/l");
    // How it works: free to them, who pays him, his name on the application, and what that pays for. No amount of pay, and only the 2 hours he offers.
    const how = robotTexts.howItWorks();
    for (const part of ["My help is free to you", "The apartment pays me when you lease", "tell them Peter Allen with Lifestyle Design Realty sent you and put my name as your referral on the application", "free movers or cleaning (2 hours)", "at the places marked on your list"]) expect(how).toContain(part);
    expect(how).not.toMatch(/commission|bonus|%|\$|\d{2,}|real person|human/i);
    expect(how.length).toBeLessThanOrEqual(320);
    // Asked straight out, it says it is automated. That line does not change with the voice.
    expect(robotTexts.bot()).toBe("I'm an automated assistant for Peter Allen at Lifestyle Design Realty. Peter is a real person and reads these. Want him to call you?");
    const others = [hello, robotTexts.list(lead(), { url: "https://example.com/l", count: 3 }), robotTexts.nudge(lead(), { url: "https://example.com/l" }), robotTexts.nudge(lead(), { url: null }), robotTexts.who(), robotTexts.callComing(), robotTexts.stopped(), robotTexts.restarted(), robotTexts.help(), robotTexts.askTourTime(lead(), "Elm Row"), robotTexts.escortTimes(lead(), { community: "Elm Row", times: [] }), robotTexts.tourSet({ community: "Elm Row", when: "Saturday at 10 AM" }), robotTexts.afterTour(lead(), "Elm Row"), robotTexts.passedToAgent()];
    for (const text of others) expect(text).not.toMatch(/real person|human|not a (ro)?bot|not automated|no bot|typing this myself/i);
    // Short, the way a person texts: nothing over one long text, no "Dear", no exclamation pile.
    for (const text of others) { expect(text.length).toBeLessThanOrEqual(200); expect(text).not.toMatch(/Dear |!!|Thank you for/); }
    // Peter, Dec 28 2026: a personal text. Nothing the robot sends says "Reply STOP", "opt out" or "unsubscribe"; a renter who says stop is still never texted again (tested below).
    for (const text of others) expect(text).not.toMatch(/reply stop|\bSTOP\b|opt.?out|unsubscrib|reply start|\bSTART\b/i);
    expect(robotTexts.bot()).toContain("I'm an automated assistant for Peter Allen");
    expect(robotTexts.who()).toBe("It's Peter Allen with Lifestyle Design Realty. I'm a licensed Texas agent and I help with apartments and tours. Want me to call you?");
    expect(robotTexts.stopped()).toBe("Got it, I won't text you again. Take care.");
    expect(robotTexts.escortTimes(lead(), { community: "Elm Row", times: ["Sat 10 AM", "Sat 2 PM", "Sun 1 PM"] })).toBe("Jamie, I'll take you through Elm Row myself. Which works: Sat 10 AM, Sat 2 PM or Sun 1 PM?");
  });

  it("never puts pay in a text: no text is ever given a pay number, and none is over two text lengths", () => {
    const all = [robotTexts.hello(lead()), robotTexts.list(lead(), { url: "https://example.com/apartments/l/abc", count: 5 }), robotTexts.nudge(lead(), { url: "https://example.com/apartments/l/abc" }), robotTexts.nudge(lead(), { url: null }), robotTexts.who(), robotTexts.bot(), robotTexts.callComing(), robotTexts.stopped(), robotTexts.restarted(), robotTexts.help(), robotTexts.askTourTime(lead(), "Elm Row"), robotTexts.escortTimes(lead(), { community: "Elm Row", times: [] }), robotTexts.tourSet({ community: "Elm Row", when: "Saturday at 10 AM" }), robotTexts.afterTour(lead(), "Elm Row"), robotTexts.passedToAgent()];
    for (const text of all) { expect(text).not.toMatch(/commission|bonus|escort|%|\$|pays|locator/i); expect(text.length).toBeLessThanOrEqual(320); }
    // The file that writes them takes no pay field in any text function.
    const source = readFileSync(new URL("../shared/apartmentsRobot.ts", import.meta.url), "utf8");
    const writers = source.slice(source.indexOf("export const robotTexts"), source.indexOf("/* ── which communities go on a list"));
    expect(writers).not.toMatch(/percent|flat|commission|bonus/i);
    // And nothing in the rules can send: no network, no phone service, no mail.
    expect(source).not.toMatch(/fetch\(|twilio|sendSms|nodemailer|osascript|XMLHttpRequest/i);
  });
});

describe("which communities go on its list", () => {
  const c = (handle: string, over: Partial<RobotCandidate> = {}): RobotCandidate => ({ handle, name: handle, sendPercent: null, escortPercent: null, flat: null, paysLocators: null, hasPhotos: false, ...over });
  it("puts paying complexes first, best send pay first, and keeps the rest after them", () => {
    const picked = robotPickList([c("none"), c("no", { paysLocators: "no", sendPercent: 150 }), c("fifty", { sendPercent: 50 }), c("escort", { escortPercent: 125 }), c("hundred", { sendPercent: 100, paysLocators: "yes" }), c("flat", { flat: 400 }), c("photos", { hasPhotos: true })], 10);
    expect(picked).toEqual(["hundred", "fifty", "flat", "escort", "photos", "none", "no"]);
    expect(robotPickList([c("a", { sendPercent: 100 }), c("b", { sendPercent: 100 }), c("c", { sendPercent: 100 })], 2)).toEqual(["a", "b"]);
  });
  it("knows a complex that pays only when the agent goes along", () => {
    expect(escortOnly({ sendPercent: null, escortPercent: 125, flat: null })).toBe(true);
    expect(escortOnly({ sendPercent: 0, escortPercent: 100, flat: null })).toBe(true);
    expect(escortOnly({ sendPercent: 75, escortPercent: 125, flat: null })).toBe(false);
    expect(escortOnly({ sendPercent: null, escortPercent: null, flat: null })).toBe(false);
    expect(escortOnly({ sendPercent: null, escortPercent: 100, flat: 300 })).toBe(false);
  });
});

describe("the robot's next step", () => {
  it("a renter who marked a second-chance need gets a hello with no list offered, and goes straight to Peter", () => {
    const step = robotNextStep(thread({ lead: lead({ needs: ["broken lease", "low credit"] }) }), NOON);
    expect(step.stage).toBe("with_peter");
    expect(step.actions).toHaveLength(2);
    expect(step.actions[0]).toMatchObject({ kind: "text", mode: "draft", body: "Hi Jamie, it's Peter with Lifestyle Design Realty. Got your apartment request. I'll pull the places that fit your situation and text you shortly." });
    expect(JSON.stringify(step.actions[0])).not.toMatch(/send a few|STOP|opt out/i);
    expect(step.actions[1]).toMatchObject({ kind: "tell_peter" });
    expect((step.actions[1] as { body: string }).body).toContain("broken lease, low credit");
    expect(step.actions.some((action) => action.kind === "make_list")).toBe(false);
    // No need marked: the usual hello.
    expect(robotNextStep(thread({ lead: lead({ needs: [] }) }), NOON).stage).toBe("hello_sent");
    expect(needsFromAnswers(JSON.stringify({ needs: ["brokenLease", "lowCredit", "made up", 7] }))).toEqual(["broken lease", "low credit"]);
    for (const bad of [null, "", "not json", "{}", '{"needs":"felony"}']) expect(needsFromAnswers(bad)).toEqual([]);
  });

  it("says hello once to a new lead, as a draft", () => {
    const step = robotNextStep(thread(), NOON);
    expect(step.stage).toBe("hello_sent");
    expect(step.actions).toEqual([{ kind: "text", mode: "draft", body: robotTexts.hello(lead()), why: "First hello after the form. It asks how soon they are moving.", counts: true }]);
  });

  it("texts nobody it may not, nobody outside its hours, and nobody past the daily count", () => {
    for (const blocked of [thread({ lead: lead({ source: "crm" }) }), thread({ lead: lead({ optedOutAt: NOON }) }), thread({ lead: lead({ subscriberId: 2 }) }), thread({ stage: "stopped" }), thread({ stage: "with_peter" }), thread({ startsToday: ROBOT_MAX_STARTS_PER_DAY })]) expect(kinds(robotNextStep(blocked, NOON).actions)).toEqual(["wait"]);
    expect(kinds(robotNextStep(thread(), new Date("2026-12-29T03:30:00Z")).actions)).toEqual(["wait"]);
    expect(robotNextStep(thread(), new Date("2026-12-29T03:30:00Z")).stage).toBe("new");
  });

  it("nudges after a day of silence, twice at most, then hands the lead to Peter and goes quiet", () => {
    const sent = thread({ stage: "list_sent", lastOutAt: hours(-5), listUrl: "https://example.com/l/abc", listCount: 5 });
    expect(kinds(robotNextStep(sent, NOON).actions)).toEqual(["wait"]);
    const quiet = { ...sent, lastOutAt: hours(-25) };
    expect(texts(robotNextStep(quiet, NOON).actions)).toEqual([robotTexts.nudge(lead(), { url: "https://example.com/l/abc" })]);
    // They wrote after our last text: no nudge on top of their own message.
    expect(kinds(robotNextStep({ ...quiet, lastInAt: hours(-2) }, NOON).actions)).toEqual(["wait"]);
    const done = robotNextStep({ ...quiet, nudges: ROBOT_MAX_NUDGES }, NOON);
    expect(done.stage).toBe("with_peter");
    expect(kinds(done.actions)).toEqual(["tell_peter"]);
  });

  it("never confirms a tour before the guest card is out, and follows up the day after the tour", () => {
    const wanted = thread({ stage: "tour_wanted", tour: { community: "Elm Row", escortOnly: false, guestCardSent: false, when: "Saturday at 10 AM", at: hours(48) } });
    const first = robotNextStep(wanted, NOON);
    expect(kinds(first.actions)).toEqual(["guest_card", "wait"]);
    expect(texts(first.actions)).toEqual([]);
    const carded = { ...wanted, tour: { ...wanted.tour!, guestCardSent: true } };
    expect(robotNextStep(carded, NOON)).toMatchObject({ stage: "tour_set", actions: [{ kind: "text", mode: "draft", body: "You're set: Elm Row, Saturday at 10 AM. Bring a photo ID. Text me if anything changes." }] });
    const set = { ...carded, stage: "tour_set" as const };
    expect(kinds(robotNextStep(set, hours(50)).actions)).toEqual(["wait"]);
    expect(robotNextStep(set, hours(48 + 24))).toMatchObject({ stage: "followed_up", actions: [{ kind: "text", body: robotTexts.afterTour(lead(), "Elm Row") }] });
    // An escort-only tour is Peter's: the robot does not confirm it.
    expect(kinds(robotNextStep({ ...carded, tour: { ...carded.tour!, escortOnly: true } }, NOON).actions)).toEqual(["wait"]);
  });
});

describe("when the renter texts", () => {
  it("stops for good on stop, at any stage and any hour, and answers nothing after it but START", () => {
    for (const stage of ["new", "hello_sent", "list_sent", "tour_wanted", "tour_set", "followed_up", "with_peter"] as const) {
      const step = robotOnReply(thread({ stage }), "Stop texting me");
      expect(step).toMatchObject({ stage: "stopped", optOut: true });
      expect(texts(step.actions)).toEqual([robotTexts.stopped()]);
    }
    const stopped = thread({ stage: "stopped", lead: lead({ optedOutAt: NOON }) });
    expect(robotOnReply(stopped, "are you still there?")).toEqual({ stage: "stopped", actions: [{ kind: "wait", why: "They said stop. No answer is sent.", until: null }] });
    expect(robotOnReply(stopped, "yes")).toMatchObject({ stage: "stopped" });
    expect(robotOnReply(stopped, "START")).toMatchObject({ stage: "hello_sent", optIn: true });
  });

  it("says it is automated when asked, says whose assistant it is, and gets Peter for a call", () => {
    expect(texts(robotOnReply(thread({ stage: "list_sent" }), "is this a bot?").actions)).toEqual([robotTexts.bot()]);
    expect(texts(robotOnReply(thread({ stage: "list_sent" }), "who is this").actions)).toEqual([robotTexts.who()]);
    const call = robotOnReply(thread({ stage: "list_sent" }), "can you call me");
    expect(call.stage).toBe("with_peter");
    expect(kinds(call.actions)).toEqual(["text", "tell_peter"]);
  });

  it("has the conversation Peter has: when are you moving, then what are you looking for, and only then the list", () => {
    // 1. The hello asked when. Their answer gets the second question: beds and baths, where, and the budget.
    const first = robotOnReply(thread({ stage: "hello_sent" }), "Next month");
    expect(first.stage).toBe("hello_sent");
    expect(texts(first.actions)).toEqual(["Perfect. How many beds and baths, what part of town, and what's your max rent?"]);
    expect(first.actions[0]).toMatchObject({ counts: false });
    expect((first.actions[0] as { why: string }).why.startsWith(ASKED_WANTS_WHY)).toBe(true);
    expect((first.actions[0] as { why: string }).why).toContain("Moving: next month.");
    expect(first.actions.some((action) => action.kind === "make_list")).toBe(false);
    // 2. They answer that: now the list is made, from what they said.
    const asked = thread({ stage: "hello_sent", askedWants: true, known: readWants(["Next month"]) });
    expect(robotOnReply(asked, "2 bed 2 bath, north side, under 1600")).toEqual({ stage: "list_sent", actions: [{ kind: "make_list" }] });
    // Asked once only: an answer that says nothing more still gets a list rather than the same question again.
    expect(robotOnReply(asked, "whatever you got")).toEqual({ stage: "list_sent", actions: [{ kind: "make_list" }] });
    // A plain "yes" to the hello (they did not say when) gets one question that also asks when.
    expect(texts(robotOnReply(thread({ stage: "hello_sent" }), "Yes please").actions)).toEqual(["Perfect. How soon are you moving, how many beds and baths, what part of town, and what's your max rent?"]);
    // Only what is still missing is asked.
    expect(texts(robotOnReply(thread({ stage: "hello_sent" }), "ASAP, need a 2 bed under 1500").actions)).toEqual(["Perfect. What part of town?"]);
    // Someone who says everything at once gets their list at once.
    expect(robotOnReply(thread({ stage: "hello_sent" }), "next month. 2 bed downtown, under 1500")).toEqual({ stage: "list_sent", actions: [{ kind: "make_list" }] });
    // Far out: still helped (the robot's time costs nothing), with a softer line and a flag for Peter.
    const far = robotOnReply(thread({ stage: "hello_sent" }), "probably next year");
    expect(texts(far.actions)).toEqual(["No rush then. How many beds and baths, what part of town, and what's your max rent?"]);
    expect((far.actions[0] as { why: string }).why).toContain("(far out, low priority)");
    // A question of their own that says nothing about what they want goes to Peter, never a guess.
    for (const ask of ["Do they take a 70 lb dog?", "what's the deposit", "is this section 8 friendly"]) expect(robotOnReply(thread({ stage: "hello_sent" }), ask).stage).toBe("with_peter");
    // After a list, a bare yes is not something the robot can be sure of.
    expect(robotOnReply(thread({ stage: "tour_set" }), "yes").stage).toBe("with_peter");
    expect(robotOnReply(thread({ stage: "list_sent" }), "yes").stage).toBe("with_peter");
  });

  it("does not ask again for what the form already said", () => {
    const dated = { ...NOTHING_KNOWN, move: "2027-02-01" };
    const hello = robotNextStep(thread({ known: dated }), NOON);
    expect(hello.stage).toBe("hello_sent");
    expect(texts(hello.actions)).toEqual(["Hi Jamie, it's Peter with Lifestyle Design Realty. Got your apartment request. How many beds and baths, what part of town, and what's your max rent?"]);
    expect((hello.actions[0] as { why: string }).why.startsWith(ASKED_WANTS_WHY)).toBe(true);
    const budgeted = robotNextStep(thread({ known: { ...dated, budget: 1500 } }), NOON);
    expect(texts(budgeted.actions)).toEqual(["Hi Jamie, it's Peter with Lifestyle Design Realty. Got your apartment request. How many beds and baths and what part of town?"]);
    const all = robotNextStep(thread({ known: { move: "2027-02-01", farOut: false, beds: "2", baths: null, area: "Stone Oak", budget: 1500 } }), NOON);
    expect(all.stage).toBe("list_sent");
    expect(all.actions.map((action) => action.kind)).toEqual(["text", "make_list"]);
    expect(texts(all.actions)).toEqual(["Hi Jamie, it's Peter with Lifestyle Design Realty. Got your apartment request. Pulling a few for you now."]);
    // When they asked about one place on the form, the hello says so instead of sounding like it never read the form.
    expect(robotTexts.hello(lead({ askedAbout: "The Oaks" }))).toBe("Hi Jamie, it's Peter with Lifestyle Design Realty. Got your request about The Oaks. How soon are you looking to move?");
    // The nudge fits where the conversation stands.
    expect(robotTexts.nudge(lead(), { url: null })).toBe("Hey Jamie, still looking for a place? How soon are you moving?");
    expect(robotTexts.nudge(lead(), { url: null, askedWants: true })).toBe("Hey Jamie, still looking for a place? Tell me beds, area and budget and I'll send you a list.");
  });

  it("reads what a renter wants only from plain words, and leaves the rest to be asked", () => {
    expect(readWants(["Yes please. 2 bed in San Antonio under 1500, moving Feb 1"])).toEqual({ move: "feb 1", farOut: false, beds: "2", baths: null, area: "Yes please. 2 bed in San Antonio under 1500, moving Feb 1", budget: 1500 });
    expect(readWants(["two bedroom two bath near the medical center, budget is $1,650, in 3 weeks"])).toMatchObject({ move: "in 3 weeks", beds: "2", baths: "2", budget: 1650 });
    expect(readWants(["studio is fine, 1.2k max, asap"])).toMatchObject({ move: "asap", beds: "studio", budget: 1200, area: null });
    expect(readWants(["3br 2.5 bath 78258 1800 a month"])).toMatchObject({ beds: "3", baths: "2.5", budget: 1800, area: "3br 2.5 bath 78258 1800 a month" });
    // Newest first: a later text wins, and an older one fills what the later one left out.
    expect(readWants(["actually make it 1 bed", "2 bed under 1500"])).toMatchObject({ beds: "1", budget: 1500 });
    // When they move, and when that is far out.
    for (const [words, move, far] of [["end of the month", "end of the month", false], ["when my lease is up in March", "when my lease is up", false], ["2 months", "2 months", false], ["in about 8 months", "8 months", true], ["not for another year", "not for another year", true], ["just looking", "just looking", true], ["March", "march", false]] as const) {
      expect(readWants([words])).toMatchObject({ move, farOut: far });
    }
    // Nothing is guessed from words that are not about an apartment.
    expect(readWants(["yes", "call me at 210 555 0142", "I'm at 1500 Main St", "we have 2 dogs", "I may bring my mom", "under 30 minutes from work", "around 5 pm", ""])).toEqual(NOTHING_KNOWN);
    expect(missingWants(NOTHING_KNOWN)).toEqual(["move", "beds", "area", "budget"]);
    expect(wantsQuestion(["budget"])).toBe("What's your max rent?");
    expect(wantsQuestion(["beds", "area"])).toBe("How many beds and baths and what part of town?");
    expect(mergeKnown({ ...NOTHING_KNOWN, move: "2027-02-01", budget: 1400 }, readWants(["2 bed, up to 1600"]))).toMatchObject({ move: "2027-02-01", beds: "2", budget: 1600 });
  });

  it("asks for a time and calls for the guest card on a tour; an escort-only complex goes to Peter with his open times", () => {
    const loved = thread({ stage: "list_sent", tour: { community: "Elm Row", escortOnly: false, guestCardSent: false, when: null, at: null } });
    const step = robotOnReply(loved, "I'd like to tour it");
    expect(step.stage).toBe("tour_wanted");
    expect(step.actions).toEqual([{ kind: "text", mode: "draft", body: robotTexts.askTourTime(lead(), "Elm Row"), why: "They want a tour.", counts: false }, { kind: "guest_card", community: "Elm Row" }]);
    const escort = robotOnReply({ ...loved, tour: { ...loved.tour!, escortOnly: true } }, "can I see it this weekend", ["Sat 10 AM", "Sat 2 PM", "Sun 1 PM", "Mon 9 AM"]);
    expect(texts(escort.actions)).toEqual(["Jamie, I'll take you through Elm Row myself. Which works: Sat 10 AM, Sat 2 PM or Sun 1 PM?"]);
    expect(escort.actions[1]).toMatchObject({ kind: "tell_peter", why: "Escort only." });
    // The reason is for the office only; what the renter reads says nothing about pay.
    expect(texts(escort.actions).join(" ")).not.toMatch(/pays|escort/i);
    expect(robotOnReply(thread({ stage: "list_sent" }), "I want a tour").stage).toBe("with_peter");
  });

  it("hands anything it does not understand to Peter with one holding line, and never answers for someone it may not text", () => {
    const step = robotOnReply(thread({ stage: "list_sent" }), "Do they take a 70 lb dog?");
    expect(step.stage).toBe("with_peter");
    expect(step.actions).toEqual([{ kind: "text", mode: "draft", body: robotTexts.passedToAgent(), why: "The robot did not understand this text.", counts: false }, { kind: "tell_peter", body: 'Jamie Rivera texted: "Do they take a 70 lb dog?"', why: "The robot did not understand this text." }]);
    expect(kinds(robotOnReply(thread({ stage: "with_peter" }), "hello?").actions)).toEqual(["tell_peter"]);
    expect(kinds(robotOnReply(thread({ lead: lead({ source: "crm" }) }), "hi").actions)).toEqual(["tell_peter"]);
    expect(PETER_VOICE.brokerage).toBe("Lifestyle Design Realty");
  });
});
