import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ApartmentSubscriber } from "../drizzle/schema";
import { AGENT_PAGE_CLOSED, agentEmbedSnippet, agentPagePath, agentPageProblems, agentSearchPath, slugCandidates, slugFromName, validAgentSlug } from "../shared/apartmentsAgentPage";
import { agentPageOpen, ensurePageSlug, presentAgentPage, subscriberForPage, type PageStore } from "./apartmentsAgentPage";
import { agentPageRedirect } from "./apartmentsRoutes";
import { buildInquiryNote } from "./apartmentsService";

/*
 * An outside agent's own apartment search link (queue item 14). Made-up people only; no database, no call out.
 * The page is theirs while their office is open, their license is verified and My brokerage is complete.
 * Otherwise it is closed, and a closed page never hands a renter to anyone else.
 */
const NOW = new Date("2026-12-28T18:00:00Z");
const DAY = 86_400_000;
const sub = (over: Partial<ApartmentSubscriber> = {}) => ({
  id: 5, name: "Jo Rivers", email: "jo@example.com", phoneE164: "+15125550142", brokerageName: "Hill Country Homes", brokerageLicense: "9001234", brokerName: "Dana Cole", brokerPhone: "512-555-0100", brokerEmail: "dana@hch.example",
  brokerAddressLine: "100 Main St", brokerCityLine: "Austin, TX 78701", brokerIabsUrl: null, status: "active", periodEndsAt: new Date(NOW.getTime() + DAY), pastDueSince: null, licenseNumber: "712345", licenseState: "active",
  trialStartedAt: null, emailOptOutAt: null, crmKind: "none", crmKeyCipher: null, crmKeyLast4: null, pageSlug: null, createdAt: NOW, updatedAt: NOW, ...over,
}) as ApartmentSubscriber;

/** A made-up table of accounts. `lose` makes the next claim of that name fail, as when someone else took it in the same moment. */
function world(rows: ApartmentSubscriber[], lose: string[] = []) {
  const claims: Array<{ id: number; slug: string }> = [];
  const store: PageStore = {
    bySlug: async (slug) => rows.find((row) => row.pageSlug === slug) ?? null,
    claimSlug: async (id, slug) => {
      claims.push({ id, slug });
      if (lose.includes(slug) || rows.some((row) => row.pageSlug === slug)) return false;
      const row = rows.find((entry) => entry.id === id);
      if (!row || row.pageSlug) return false;
      row.pageSlug = slug;
      return true;
    },
  };
  return { store, rows, claims };
}

describe("the name in an agent's link", () => {
  it("is made from their own name, in plain letters", () => {
    expect(slugFromName("Jo Rivers")).toBe("jo-rivers");
    expect(slugFromName("  María-José O'Neil Jr. ")).toBe("maria-jose-oneil-jr");
    expect(slugFromName("Bob  &  Sons, LLC")).toBe("bob-sons-llc");
    expect(slugFromName("李")).toBe("agent");
    expect(slugFromName("x".repeat(200)).length).toBeLessThanOrEqual(48);
    expect(slugCandidates("Jo Rivers", 3)).toEqual(["jo-rivers", "jo-rivers-2", "jo-rivers-3"]);
    for (const slug of slugCandidates(`${"long name ".repeat(30)}`)) expect(validAgentSlug(slug)).toBe(slug);
  });

  it("takes only a plain name from an address", () => {
    expect(validAgentSlug(" Jo-Rivers ")).toBe("jo-rivers");
    for (const bad of ["", "a", "jo rivers", "jo--rivers", "-jo", "jo-", "jo/rivers", "../team", "jo?x=1", "<script>", "x".repeat(61), null, undefined, 5, {}]) expect(validAgentSlug(bad)).toBeNull();
  });

  it("gives the address to post, where it lands, and the code for their website", () => {
    expect(agentPagePath("jo-rivers")).toBe("/apartments/with/jo-rivers");
    expect(agentSearchPath("jo-rivers")).toBe("/apartments?p=jo-rivers");
    expect(agentEmbedSnippet("https://lifestyledesignrealty.com/", "jo-rivers")).toBe('<iframe src="https://lifestyledesignrealty.com/apartments?p=jo-rivers&embed=1" title="Apartment search" loading="lazy" style="width:100%;height:900px;border:0;" allow="geolocation"></iframe>');
  });

  it("sends a link nobody could own to a closed page, never to the brokerage's own search", () => {
    expect(agentPageRedirect("Jo-Rivers")).toBe("/apartments?p=jo-rivers");
    for (const bad of ["", "a", "jo rivers", "../team", "%3Cscript%3E", undefined]) {
      expect(agentPageRedirect(bad)).toBe("/apartments?p=closed");
      expect(agentPageRedirect(bad)).not.toBe("/apartments");
    }
  });
});

describe("when an agent's page is open", () => {
  const STATUSES: Array<{ label: string; over: Partial<ApartmentSubscriber>; open: boolean }> = [
    { label: "never subscribed", over: { status: "none", periodEndsAt: null }, open: false },
    { label: "in the free trial", over: { status: "trialing", periodEndsAt: new Date(NOW.getTime() + 3 * DAY) }, open: true },
    { label: "trial ran out", over: { status: "trialing", periodEndsAt: new Date(NOW.getTime() - DAY) }, open: false },
    { label: "paid", over: { status: "active", periodEndsAt: new Date(NOW.getTime() + 20 * DAY) }, open: true },
    { label: "payment failed 2 days ago", over: { status: "past_due", pastDueSince: new Date(NOW.getTime() - 2 * DAY) }, open: true },
    { label: "payment failed 9 days ago", over: { status: "past_due", pastDueSince: new Date(NOW.getTime() - 9 * DAY) }, open: false },
    { label: "canceled, paid days left", over: { status: "canceled", periodEndsAt: new Date(NOW.getTime() + 5 * DAY) }, open: true },
    { label: "canceled and run out", over: { status: "canceled", periodEndsAt: new Date(NOW.getTime() - DAY) }, open: false },
  ];
  const LICENSES = [["active", true], ["approved", true], ["unchecked", false], ["review", false], ["declined", false], ["inactive", false]] as const;

  it("needs an open office AND a verified license AND a complete brokerage, in every one of 96 situations", () => {
    let open = 0;
    for (const status of STATUSES) for (const [licenseState, verified] of LICENSES) for (const complete of [true, false]) {
      const row = sub({ ...status.over, licenseState, brokerageLicense: complete ? "9001234" : null });
      const expected = status.open && verified && complete;
      expect(agentPageOpen(row, NOW), `${status.label} / ${licenseState} / brokerage ${complete ? "complete" : "missing"}`).toBe(expected);
      if (expected) open += 1;
    }
    expect(open).toBe(8);
  });

  it("tells the agent what is still needed, in plain words", () => {
    expect(agentPageProblems({ officeOpen: true, licenseVerified: true, brokerageComplete: true })).toEqual([]);
    expect(agentPageProblems({ officeOpen: false, licenseVerified: false, brokerageComplete: false })).toHaveLength(3);
    const page = presentAgentPage(sub({ status: "none", periodEndsAt: null, brokerName: null, pageSlug: "jo-rivers" }), "https://example.test", NOW);
    expect(page).toMatchObject({ open: false, url: null, embedCode: null });
    expect(page.problems.join(" ")).toMatch(/free trial or subscribe/);
    expect(page.problems.join(" ")).toMatch(/My brokerage/);
  });

  it("shows the link and the website code only while the page is open", () => {
    const page = presentAgentPage(sub({ pageSlug: "jo-rivers" }), "https://example.test/", NOW);
    expect(page).toEqual({ open: true, problems: [], url: "https://example.test/apartments/with/jo-rivers", embedCode: agentEmbedSnippet("https://example.test", "jo-rivers") });
    // Everything in order but the name has not been made yet: nothing to copy, and nothing is said to be missing.
    expect(presentAgentPage(sub(), "https://example.test", NOW)).toEqual({ open: false, problems: [], url: null, embedCode: null });
    // Nothing about the account rides along: no id, no key, no email.
    expect(Object.keys(page).sort()).toEqual(["embedCode", "open", "problems", "url"]);
  });
});

describe("giving a page its name", () => {
  it("uses their name the first time the page may open, and the next free one when it is taken", async () => {
    const first = world([sub({ id: 5 })]);
    expect((await ensurePageSlug(first.store, first.rows[0], NOW)).pageSlug).toBe("jo-rivers");
    const second = world([sub({ id: 5, pageSlug: "jo-rivers" }), sub({ id: 6, pageSlug: "jo-rivers-2" }), sub({ id: 7 })]);
    expect((await ensurePageSlug(second.store, second.rows[2], NOW)).pageSlug).toBe("jo-rivers-3");
  });

  it("never changes a name once it is made, so a posted link keeps working", async () => {
    const w = world([sub({ id: 5, name: "Jo Rivers-Cole", pageSlug: "jo-rivers" })]);
    expect((await ensurePageSlug(w.store, w.rows[0], NOW)).pageSlug).toBe("jo-rivers");
    expect(w.claims).toEqual([]);
  });

  it("makes nothing for an account whose page may not open", async () => {
    for (const over of [{ status: "none" as const, periodEndsAt: null }, { licenseState: "review" as const }, { brokerName: null }]) {
      const w = world([sub(over)]);
      expect((await ensurePageSlug(w.store, w.rows[0], NOW)).pageSlug).toBeNull();
      expect(w.claims).toEqual([]);
    }
  });

  it("moves to the next name when someone else took it in the same moment", async () => {
    const w = world([sub({ id: 5 })], ["jo-rivers"]);
    expect((await ensurePageSlug(w.store, w.rows[0], NOW)).pageSlug).toBe("jo-rivers-2");
    expect(w.claims.map((claim) => claim.slug)).toEqual(["jo-rivers", "jo-rivers-2"]);
  });
});

describe("whose page an address is", () => {
  it("is that agent's while their page is open", async () => {
    const w = world([sub({ id: 5, pageSlug: "jo-rivers" }), sub({ id: 6, name: "Sam Lee", pageSlug: "sam-lee" })]);
    expect((await subscriberForPage(w.store, "jo-rivers", NOW))?.id).toBe(5);
    expect((await subscriberForPage(w.store, " SAM-LEE ", NOW))?.id).toBe(6);
  });

  it("is nobody's when the name is unknown, badly formed, or the page has closed", async () => {
    const w = world([
      sub({ id: 5, pageSlug: "ended", status: "canceled", periodEndsAt: new Date(NOW.getTime() - DAY) }),
      sub({ id: 6, pageSlug: "inactive", licenseState: "inactive" }),
      sub({ id: 7, pageSlug: "half", brokerageName: null }),
      sub({ id: 8, pageSlug: "late", status: "past_due", pastDueSince: new Date(NOW.getTime() - 8 * DAY) }),
    ]);
    for (const typed of ["ended", "inactive", "half", "late", "nobody", "closed", "", "../team", null, undefined, 7]) expect(await subscriberForPage(w.store, typed, NOW), String(typed)).toBeNull();
  });

  it("closes by itself the day the office does, and opens again when they come back", async () => {
    const row = sub({ id: 5, pageSlug: "jo-rivers", status: "trialing", periodEndsAt: new Date(NOW.getTime() + DAY) });
    const w = world([row]);
    expect(await subscriberForPage(w.store, "jo-rivers", NOW)).not.toBeNull();
    expect(await subscriberForPage(w.store, "jo-rivers", new Date(NOW.getTime() + 2 * DAY))).toBeNull();
    row.status = "active"; row.periodEndsAt = new Date(NOW.getTime() + 30 * DAY);
    expect(await subscriberForPage(w.store, "jo-rivers", new Date(NOW.getTime() + 2 * DAY))).not.toBeNull();
  });
});

describe("what a closed page says", () => {
  it("names nobody and blames nobody", () => {
    const text = `${AGENT_PAGE_CLOSED.title} ${AGENT_PAGE_CLOSED.sub}`;
    expect(text).not.toMatch(/Lifestyle|subscri|paid|payment|license/i);
  });
});

describe("the lead from an agent's page", () => {
  it("is marked as coming from their own search link in the note that goes to their CRM", () => {
    const note = buildInquiryNote({ communityName: "Oak Park, San Antonio", moveInDate: null, budget: 1500, beds: "2", areas: null, message: null, secondChance: [], locatorName: "Jo Rivers", via: "agent-page", formTitle: null, formAnswers: [] });
    expect(note).toMatch(/My apartment search link/);
    expect(note).not.toMatch(/commission|bonus|%/i);
  });
});

/* The routes themselves, read as text: the order of the steps is the promise. */
describe("the renter's routes on an agent's page", () => {
  const router = readFileSync(new URL("./apartmentsRouter.ts", import.meta.url), "utf8");
  const between = (from: string, to: string) => { const start = router.indexOf(from); const end = router.indexOf(to, start + from.length); expect(start, from).toBeGreaterThan(-1); expect(end, to).toBeGreaterThan(start); return router.slice(start, end); };

  it("decides an agent's page before any team link or remembered link is looked at, and never falls through", () => {
    const who = between("async function attribution(", "/** Leases live in");
    const page = who.indexOf("input.p !== undefined");
    expect(page).toBeGreaterThan(-1);
    expect(page).toBeLessThan(who.indexOf("agentPageSlugFromRequest(req"));
    // Inside that branch the answer is returned whatever was found: there is no path on to the team's link.
    const branch = who.slice(page, who.indexOf("agentPageSlugFromRequest(req"));
    expect(branch).toMatch(/return \{ agent: null, subscriber, via: "agent-page" as const/);
    expect(branch.match(/\breturn\b/g)).toHaveLength(1);
  });

  it("lists nothing and names nobody on a closed page", () => {
    const catalog = between("  catalog: publicProcedure", "  community: publicProcedure");
    const closed = catalog.indexOf('who.via === "agent-page" && !who.subscriber');
    expect(closed).toBeGreaterThan(-1);
    expect(closed).toBeLessThan(catalog.indexOf("db.select().from(apartmentCommunities)"));
    expect(catalog.slice(closed, catalog.indexOf("\n", closed))).toMatch(/closed: true as const, apartments: \[\], .*locator: null, list: null, consentText: "", notices: null/);
  });

  it("takes the brokerage's own free movers offer off everything an agent's renter receives, the one-community view too", () => {
    const catalog = between("  catalog: publicProcedure", "  community: publicProcedure");
    const community = between("  community: publicProcedure", "  form: publicProcedure");
    expect(catalog).toMatch(/forRenter\(who\.subscriber \? forSubscriberClient\(apartment\) : apartment\)/);
    expect(community).toMatch(/p: pageInput/);
    expect(community).toMatch(/forRenter\(who\?\.subscriber \? forSubscriberClient\(apartment\) : apartment\)/);
    expect(community).toMatch(/who\?\.via === "agent-page" && !who\.subscriber\) throw/);
  });

  it("saves no renter from a closed page, and an open page's renter goes to that agent only", () => {
    const inquire = between("  inquire: publicProcedure", "  /** Team only:");
    const refuse = inquire.indexOf('who.via === "agent-page" && !who.subscriber) throw');
    const insert = inquire.indexOf("db.insert(apartmentInquiries)");
    const theirs = inquire.indexOf("if (who.subscriber) {");
    const ours = inquire.indexOf("await sendToFub(");
    const robot = inquire.indexOf("openRobotThreadFor(");
    expect(refuse).toBeGreaterThan(-1);
    expect(refuse).toBeLessThan(insert);
    // Their lead is sent with their own key and the route returns before our Follow Up Boss or the texting robot is reached.
    expect(theirs).toBeGreaterThan(insert);
    expect(theirs).toBeLessThan(ours);
    expect(inquire.slice(theirs, ours)).toMatch(/sendSubscriberLead\(who\.subscriber/);
    expect(inquire.slice(theirs, ours)).toMatch(/return \{ ok: true as const, locatorFirstName: subscriberOwner\(who\.subscriber\)\.firstName \};\s*\}/);
    expect(robot).toBeGreaterThan(ours);
    expect(inquire).toMatch(/subscriberId: who\.subscriber\?\.id \?\? null/);
    expect(inquire).toMatch(/locatorTeamId: who\.agent\?\.teamId \?\? null/);
  });

  it("is not linked from the public pages and stays out of search engines until the owner's go", () => {
    expect(readFileSync(new URL("../client/public/robots.txt", import.meta.url), "utf8")).toMatch(/Disallow: \/apartments/);
    const renter = readFileSync(new URL("../client/src/pages/Apartments.tsx", import.meta.url), "utf8");
    expect(renter).not.toMatch(/href=[^>]*apartments\/(with|agents|office)/);
  });
});

describe("the renter's page itself, on an agent's link", () => {
  const page = readFileSync(new URL("../client/src/pages/Apartments.tsx", import.meta.url), "utf8");
  it("never shows the brokerage's own header, footer or free movers filter there", () => {
    expect(page).toMatch(/const ours = !params\.p;/);
    expect(page).toMatch(/notices \? <BrokerHeader notices=\{notices\} \/> : ours && !params\.embed && <ApartmentsHeader \/>/);
    expect(page).toMatch(/notices \? <BrokerFooter notices=\{notices\} \/> : ours && <ApartmentsFooter \/>/);
    expect(page).toMatch(/\{ours && !notices && <button type="button" aria-pressed=\{Boolean\(filters\.perk\)\}/);
  });
  it("drops a team link and a list token when the address names an agent's page", () => {
    expect(page).toMatch(/a: page === undefined && /);
    expect(page).toMatch(/list: page === undefined \? token\("list"\) : undefined/);
  });
});
