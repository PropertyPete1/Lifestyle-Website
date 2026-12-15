import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { clientLinkTokenInUrl, forgetClientLinkToken, initialGateState, keepClientLinkToken, readGateParams, rememberClientLinkToken, stripTransientGateParams, type GateDealsState } from "../client/src/lib/dealsGate";
import { countdownLabel } from "../client/src/lib/dealsMine";
import type { GateSheetViewProps } from "../client/src/components/deals/GateSheet";
import type { GatedCatalogProps, GatedCommunity, GatedLead } from "../client/src/components/deals/GatedCatalog";

/**
 * The agent-facing pieces rendered to static markup: the gate as an agent's
 * client sees it, the full list with its private details and save hearts, and
 * the agent tools (client links and activity) on /deals/team.
 */
(globalThis as { React?: typeof React }).React = React;
const { GateSheetView } = await import("../client/src/components/deals/GateSheet");
const { GatedCatalog } = await import("../client/src/components/deals/GatedCatalog");
const { AgentTools, clientMessage, emailMessage, clientStatus, confirmAndRemove, confirmAndRevoke, linkRemovable, smsHref, absoluteLink, gmailComposeHref, emailAppHref } = await import("../client/src/components/deals/AgentTools");
const { clientLinkState } = await import("../client/src/components/builder-deals/ClientLinksSection");
const { createElement } = React;
const decode = (value: string) => value.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

const NOW = Date.UTC(2026, 9, 19, 12, 0, 0);
// Nov 17, 2026: the page reads the real clock, and the fixtures' 29-day links ran out today, so two tests began to
// fail on their own. The clock is held at the fixtures' day; only Date is faked, timers run as usual.
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterAll(() => { vi.useRealTimers(); });
const TOKEN = "Abc123_-".repeat(4);

describe("the gate for an agent's client", () => {
  const noop = () => undefined;
  function render(state: GateDealsState, overrides: Partial<GateSheetViewProps> = {}) {
    const props: GateSheetViewProps = {
      gate: initialGateState(readGateParams(`?c=${TOKEN}`), state), state: state as GateSheetViewProps["state"], phone: "(210) 555-0202", code: "", choice: null,
      onPhone: noop, onCode: noop, onChoice: noop, onContinue: noop, onConfirmAgent: noop, onGo: noop, onResend: noop, onChangeNumber: noop, onCopyLink: noop, onClose: noop, ...overrides,
    };
    return decode(renderToStaticMarkup(createElement(GateSheetView, props)));
  }

  it("keeps the client link token through the URL helpers and drops a malformed one", () => {
    expect(readGateParams(`?c=${TOKEN}&src=sl1`)).toMatchObject({ c: TOKEN, src: "sl1" });
    expect(readGateParams("?c=too-short").c).toBeUndefined();
    expect(readGateParams(`?c=${"x".repeat(80)}`).c).toBeUndefined();
    expect(stripTransientGateParams(`http://localhost/deals?c=${TOKEN}&expired=1&gate=1`)).toBe(`/deals?c=${TOKEN}`);
  });

  it("names the agent, skips the realtor question and lets Continue go on the phone alone", () => {
    const html = render({ pending: null, consentText: "By tapping Continue, you agree.", clientLink: { state: "live", agentName: "Tiffany Agent", clientFirstName: "Maria" } } as GateDealsState);
    expect(html).toContain("Shared by Tiffany Agent");
    expect(html).toContain("Maria, your list is ready.");
    expect(html).toContain("Tiffany Agent shared this week's new-build deals with you.");
    expect(html).not.toContain("Are you a realtor, or working with one?");
    expect(html).not.toContain("No, just me");
    expect(html).not.toContain("Continue with Google");
    // Nov 1, 2026 (Peter): the agent already named the client, so the link asks for the mobile number only.
    expect(html).not.toContain('id="deals-name"');
    expect(html).not.toContain('id="deals-email"');
    expect(html).toContain('id="deals-phone"');
    // Continue is enabled with no choice made: the link answered the question.
    const continueButton = html.match(/<button[^>]*>(?:(?!<\/button>).)*Continue(?:(?!<\/button>).)*<\/button>/)?.[0] ?? "";
    expect(continueButton).not.toContain('disabled=""');
    // Consent copy still renders for the agent's client.
    expect(html).toContain("By tapping Continue");
  });

  it("an agent's own page link names the agent, asks no agent question, and still needs name and email (Oct 28)", () => {
    expect(readGateParams("?a=tiffany-agent").a).toBe("tiffany-agent");
    expect(readGateParams("?a=Bad_Name!").a).toBeUndefined();
    const state = { pending: null, clientLink: null, consentText: "consent", agentPage: { agentName: "Tiffany Agent", firstName: "Tiffany" } } as GateDealsState;
    const html = render(state);
    expect(html).toContain("Tiffany Agent · Lifestyle Design Realty");
    expect(html).toContain("and Tiffany will send you the address, builder and community privately");
    expect(html).not.toContain("Are you a realtor, or working with one?");
    expect(html).toContain('id="deals-name"');
    const continueButton = (markup: string) => markup.match(/<button[^>]*>(?:(?!<\/button>).)*Continue(?:(?!<\/button>).)*<\/button>/)?.[0] ?? "";
    expect(continueButton(html)).toContain('disabled=""');
    expect(continueButton(render(state, { name: "Jordan Ellis", email: "jordan@example.com" }))).not.toContain('disabled=""');
  });

  it("asks the realtor question as before when there is no client link", () => {
    const html = render({ pending: null, clientLink: null, consentText: "consent" } as GateDealsState);
    expect(html).toContain("Are you a realtor, or working with one?");
    expect(html).toContain("Get this home's details.");
    // Upfront about what signing up means: working with LDR, and an agent reaching out.
    expect(html).toContain("Add your name, email and number, and one of our agents will send you the address, builder and community privately, help confirm it's still available, and set up a tour when you're ready.");
    expect(html).toContain("Lifestyle Design Realty agents: enter your own mobile number to open your agent tools.");
    const continueButton = html.match(/<button[^>]*>(?:(?!<\/button>).)*Continue(?:(?!<\/button>).)*<\/button>/)?.[0] ?? "";
    expect(continueButton).toContain('disabled=""');
  });
});

const lead: GatedLead = { display: "Maria Lopez", expiresAt: new Date(NOW + 70 * 3600_000).toISOString(), name: "Maria Lopez", timeline: null, teamPreview: false, agentClient: true };
const communities: GatedCommunity[] = [{
  label: "Southeast demo area | Half-acre lots", area: "Southeast demo area", reelUrl: null, areaMap: null, driveTimes: [], updatedAt: "2026-10-18T12:00:00.000Z", incentive: null,
  details: { builderName: "Demo Builder", communityName: "Demo Lakes", address: "100 Demo Lakes Blvd, San Antonio, TX", salesLine: "(210) 555-0999", builderPage: null },
  homes: [
    { card: "a".repeat(20), kind: "quick_move_in", beds: "4", baths: "3", sqft: 2500, price: 489990, photos: ["/deals/mine/img/1"], details: { address: "118 Demo Lakes Blvd", planName: "Brandon", builderPage: null } },
    { card: "b".repeat(20), kind: "quick_move_in", beds: "3", baths: "2", sqft: 1800, price: 389000, photos: [], details: { address: "120 Demo Lakes Blvd", planName: "Evan", builderPage: "https://builder.example/evan" } },
  ],
}];
function renderList(overrides: Partial<GatedCatalogProps> = {}) {
  return decode(renderToStaticMarkup(createElement(Router, { ssrPath: "/deals/mine" }, createElement(GatedCatalog, { lead, communities, now: NOW, saved: ["a".repeat(20)], onSave: () => undefined, agent: { name: "Tiffany Agent", firstName: "Tiffany", phone: "(210) 555-0101" }, ...overrides }))));
}

describe("the full list for an agent's client", () => {
  it("shows the builder, community, address and plan, the agent's note and a heart per home with the saved state", () => {
    const html = renderList();
    expect(html).toContain("Shared by Tiffany Agent");
    expect(html).toContain("Demo Builder · Demo Lakes");
    expect(html).toContain("100 Demo Lakes Blvd, San Antonio, TX");
    expect(html).toContain("Sales office: (210) 555-0999");
    // Nov 5, 2026: the address is a Google Maps link.
    expect(html).toContain("Brandon · <a href=");
    expect(html).toContain('query=118%20Demo%20Lakes%20Blvd" target="_blank" rel="noreferrer" data-deals-maps-link="true"');
    expect(html).toContain(">118 Demo Lakes Blvd</a>");
    expect(html).toContain("Shared with you by Tiffany Agent.");
    expect(html).toContain("Tiffany hears about it right away");
    expect(html).toContain("Text Tiffany at (210) 555-0101");
    // The action row wraps on a narrow phone instead of clipping the request button.
    expect(html).toContain("mt-6 flex flex-wrap items-stretch gap-3");
    expect(html.match(/data-deals-save="saved"/g)?.length).toBe(1);
    expect(html.match(/data-deals-save="unsaved"/g)?.length).toBe(1);
    expect(html.match(/Tour this home with us/g)?.length).toBe(2);
    expect(html).toContain('href="https://builder.example/evan"');
    // No name prompt for a buyer who already has a name.
    expect(html).not.toContain("Add your name so we know who to text.");
  });

  it("renders a reel buyer's list exactly as before: no details, no agent note, hearts still available", () => {
    const stripped = communities.map((community) => ({ ...community, details: undefined, homes: community.homes.map((home) => ({ ...home, details: undefined })) }));
    const html = renderList({ lead: { ...lead, agentClient: false, name: null }, communities: stripped, agent: null, saved: [] });
    expect(html).toContain("Private buyer list");
    expect(html).not.toContain("Demo Builder");
    expect(html).not.toContain("Demo Lakes");
    expect(html).not.toContain("Shared with you by");
    expect(html.match(/data-deals-save="unsaved"/g)?.length).toBe(2);
    expect(html).toContain("Add your name so we know who to text.");
  });
});

describe("agent tools on /deals/team", () => {
  const workspace = {
    agent: { name: "Tiffany Agent", email: "tiffany@example.com", fubLinked: true },
    clients: [
      { id: 1, clientName: "Maria Lopez", clientPhone: "(210) 555-0202", clientPhoneDigits: "2105550202", note: "Wants 4 beds", path: `/deals?c=${TOKEN}`, createdAt: new Date(NOW - 86_400_000).toISOString(), expiresAt: new Date(NOW + 29 * 86_400_000).toISOString(), revoked: false, openedAt: new Date(NOW - 3_600_000).toISOString(), openCount: 2, verifiedAt: new Date(NOW - 1_800_000).toISOString(), accessExpiresAt: new Date(NOW + 60 * 3_600_000).toISOString(), lastViewedAt: new Date(NOW - 600_000).toISOString(), saves: [{ card: "a".repeat(20), description: "118 Demo Lakes Blvd (Brandon)", price: 489990, communityLabel: "Demo Lakes (Southeast demo area)", savedAt: new Date(NOW - 900_000).toISOString() }], requests: [{ kind: "tour" as const, description: "120 Demo Lakes Blvd (Evan)", preferredAt: new Date(NOW + 86_400_000).toISOString(), createdAt: new Date(NOW - 800_000).toISOString() }] },
      { id: 2, clientName: "Sam Reyes", clientPhone: null, note: null, path: "/deals?c=other", createdAt: new Date(NOW - 7_200_000).toISOString(), expiresAt: new Date(NOW + 29 * 86_400_000).toISOString(), revoked: false, openedAt: null, openCount: 0, verifiedAt: null, accessExpiresAt: null, lastViewedAt: null, saves: [], requests: [] },
      { id: 3, clientName: "Old Link", clientPhone: null, note: null, path: "/deals?c=old", createdAt: new Date(NOW - 40 * 86_400_000).toISOString(), expiresAt: new Date(NOW - 86_400_000).toISOString(), revoked: false, openedAt: null, openCount: 0, verifiedAt: null, accessExpiresAt: null, lastViewedAt: null, saves: [], requests: [] },
    ],
  };
  const noop = () => undefined;
  const renderTools = (overrides: Partial<Parameters<typeof AgentTools>[0]> = {}) => decode(renderToStaticMarkup(createElement(AgentTools, { workspace, onCreate: noop, onRevoke: noop, onCopy: noop, origin: "https://lifestyledesignrealty.com", ...overrides })));

  it("offers Turn back on for a turned-off link and Remove for any dead one, never on a live link (Oct 29, Peter)", () => {
    const off = { ...workspace.clients[1]!, id: 5, clientName: "James", revoked: true };
    const html = renderTools({ workspace: { ...workspace, clients: [...workspace.clients, off] }, onRestore: noop, onRemove: noop });
    // James (turned off): both; Old Link (expired unused): Remove only; Maria and Sam (live): neither.
    expect(html.match(/data-deals-restore-link="true"/g)?.length).toBe(1);
    expect(html.match(/data-deals-remove-link="true"/g)?.length).toBe(2);
    expect(html).toContain("Remove James from your list");
    expect(html).toContain("Remove Old Link from your list");
    expect(html).not.toContain("Remove Maria Lopez from your list");
    // Without the handlers (an older page), nothing new shows.
    expect(renderTools({ workspace: { ...workspace, clients: [...workspace.clients, off] } })).not.toContain("data-deals-remove-link");
    expect(linkRemovable(off)).toBe(true);
    expect(linkRemovable(workspace.clients[0]!)).toBe(false);
    const asked: string[] = [];
    const removed: number[] = [];
    expect(confirmAndRemove(off, (message) => { asked.push(message); return false; }, (id) => removed.push(id))).toBe(false);
    expect(asked[0]).toContain("James: Remove this client from your list?");
    expect(confirmAndRemove(off, () => true, (id) => removed.push(id))).toBe(true);
    expect(removed).toEqual([5]);
  });

  it("gives the agent their bio link to copy, and marks the buyers who signed up through it (Oct 28)", () => {
    const copied: string[] = [];
    const assigned = [{ leadId: 11, name: "Jordan Ellis", phone: "(210) 555-0404", phoneDigits: "2105550404", fubUrl: null, viaAgent: null, viaPage: true, lastViewedAt: null, saves: [], requests: [] }];
    const html = decode(renderToStaticMarkup(createElement(AgentTools, { workspace: { ...workspace, pagePath: "/deals/u/tiffany-agent", assigned }, onCreate: noop, onRevoke: noop, onCopy: (url: string) => copied.push(url), origin: "https://lifestyledesignrealty.com" })));
    expect(html).toContain("Your bio link:");
    expect(html).toContain("lifestyledesignrealty.com/deals/u/tiffany-agent");
    expect(html).toContain("data-deals-page-copy");
    expect(html).toContain("signed up through your bio link");
    expect(html).not.toContain("Open in Follow Up Boss");
    expect(renderTools()).not.toContain("Your bio link");
  });

  it("shows the buyers FUB assigns to the agent, with their saved homes and a way into FUB (Oct 28, 2026)", () => {
    const assigned = [{ leadId: 9, name: "Reel Buyer", phone: "(210) 555-0404", phoneDigits: "2105550404", fubUrl: "https://app.followupboss.com/2/people/view/501", viaAgent: "Other Agent", lastViewedAt: new Date(NOW - 600_000).toISOString(), saves: [{ card: "b".repeat(20), description: "9 Demo Way (Ash)", price: 399990, communityLabel: "Demo Park (North demo area)", savedAt: new Date(NOW - 500_000).toISOString() }], requests: [] }];
    const html = renderToStaticMarkup(createElement(AgentTools, { workspace: { ...workspace, assigned }, onCreate: noop, onRevoke: noop, onCopy: noop, origin: "https://lifestyledesignrealty.com" }));
    const text = decode(html);
    expect(text).toContain("Your clients (4)");
    expect(text).toContain("Assigned to you in Follow Up Boss (1)");
    expect(text).toContain("Reel Buyer");
    expect(text).toContain("came in through Other Agent's link");
    expect(text).toContain("9 Demo Way (Ash) · $399,990 · Demo Park (North demo area)");
    expect(text).toContain('href="https://app.followupboss.com/2/people/view/501"');
    expect(text).toContain('href="sms:+12105550404?&body="');
    // Folded, the one-line summary counts the assigned buyers' saves too.
    const folded = decode(renderToStaticMarkup(createElement(AgentTools, { workspace: { ...workspace, assigned }, defaultClientsOpen: false, onCreate: noop, onRevoke: noop, onCopy: noop })));
    expect(folded).toContain("2 saved homes");
    // An agent with no links but assigned buyers still gets the row.
    const onlyAssigned = decode(renderToStaticMarkup(createElement(AgentTools, { workspace: { ...workspace, clients: [], assigned }, defaultClientsOpen: false, onCreate: noop, onRevoke: noop, onCopy: noop })));
    expect(onlyAssigned).toContain("Your clients (1)");
    expect(renderTools()).not.toContain("Assigned to you");
  });

  it("opens the Gmail app on a phone and keeps the browser draft on a computer (Nov 17)", () => {
    const web = gmailComposeHref({ clientName: "Maria", agentName: "Tiffany Agent", url: "https://lifestyledesignrealty.com/deals?c=x", agentEmail: "tiffany@lifestyledesignrealty.com" });
    const iphone = emailAppHref(web, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1")!;
    expect(iphone.startsWith("googlegmail://co?subject=")).toBe(true);
    expect(decodeURIComponent(iphone)).toContain("https://lifestyledesignrealty.com/deals?c=x");
    expect(decodeURIComponent(iphone)).toContain("Your private list of new-build deals");
    // An iPad reports itself as a Mac; its touch screen gives it away.
    expect(emailAppHref(web, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", 5)).toMatch(/^googlegmail:/);
    expect(emailAppHref(web, "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36")).toMatch(/^mailto:\?subject=/);
    expect(emailAppHref(web, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36", 0)).toBeNull();
    expect(emailAppHref("not a url", "iPhone")).toBeNull();
  });

  it("Email it opens Gmail in the agent's Lifestyle account (Oct 28, Peter: confirm Google with their Lifestyle Gmail)", () => {
    const lifestyle = gmailComposeHref({ clientName: "Maria", agentName: "Tiffany Agent", url: "https://lifestyledesignrealty.com/deals?c=x", agentEmail: "Tiffany@LifestyleDesignRealty.com" });
    expect(lifestyle.startsWith("https://mail.google.com/mail/u/tiffany%40lifestyledesignrealty.com/?view=cm&fs=1&tf=1&su=")).toBe(true);
    expect(decodeURIComponent(lifestyle)).toContain("https://lifestyledesignrealty.com/deals?c=x");
    // A personal address on file is never picked for them: Google's own account comes up instead.
    expect(gmailComposeHref({ clientName: "Maria", agentName: "Tiffany Agent", url: "u", agentEmail: "tiffany@gmail.com" })).toMatch(/^https:\/\/mail\.google\.com\/mail\/u\/0\//);
  });

  it("Email it writes a real email, not the text message: paragraphs, numbered steps, and Gmail's signature under Truly (Dec 15)", () => {
    const body = emailMessage({ clientName: "Maria Lopez", agentName: "Tiffany Agent", url: "https://lifestyledesignrealty.com/deals?c=x" });
    const lines = body.split("\n");
    expect(lines[0]).toBe("Hi Maria,");
    // The link sits on its own line with a blank line on each side.
    const at = lines.indexOf("https://lifestyledesignrealty.com/deals?c=x");
    expect(at).toBeGreaterThan(0);
    expect(lines[at - 1]).toBe("");
    expect(lines[at + 1]).toBe("");
    expect(body).toContain("    1. Tap any home");
    expect(body).toContain("    3. I will set up the tours");
    // No typed name or brokerage line: the agent's Gmail signature goes under "Truly,".
    expect(body.trimEnd().endsWith("Truly,")).toBe(true);
    expect(body).not.toContain("Tiffany Agent");
    expect(body).not.toContain("Text me with questions");
    expect(body).not.toMatch(/\u2014|realtor|school|safe/i);
    expect(emailMessage({ clientName: "Maria", agentName: "T", url: "u", pickCount: 3 })).toContain("I picked 3 new-build homes for you.");
    expect(emailMessage({ clientName: "Maria", agentName: "T", url: "u", pickCount: 1 })).toContain("I picked 1 new-build home for you.");
    expect(emailMessage({ clientName: "", agentName: "T", url: "u", listCount: 1240, listSummary: "Kyle, under $400K" })).toContain("Hi there,\n\nI put together 1,240 new-build homes for you (Kyle, under $400K).");
    // The draft Gmail opens carries the same message.
    const web = gmailComposeHref({ clientName: "Maria", agentName: "Tiffany Agent", url: "https://lifestyledesignrealty.com/deals?c=x", agentEmail: "tiffany@lifestyledesignrealty.com" });
    expect(new URL(web).searchParams.get("body")).toBe(emailMessage({ clientName: "Maria", agentName: "Tiffany Agent", url: "https://lifestyledesignrealty.com/deals?c=x" }));
  });

  it("an agent with no client links yet gets no empty Your clients row (Oct 28: dead space)", () => {
    const empty = renderTools({ workspace: { ...workspace, clients: [] }, defaultClientsOpen: false });
    expect(empty).not.toContain('data-deals-clients-toggle="true"');
    expect(empty).toContain("Send the list to a client");
    const some = renderTools({ defaultClientsOpen: false });
    expect(some).toContain('data-deals-clients-toggle="true"');
  });

  it("lists each client with their status, saves and requests, and a text/copy pair per live link", () => {
    const html = renderTools();
    expect(html).toContain("Agent tools · Tiffany Agent");
    expect(html).toContain("Send the list to a client");
    expect(html).toContain("Type a name, get a private link");
    // Oct 27: name only up front; the mobile and the note fold away.
    expect(html).not.toContain('id="deals-client-phone"');
    expect(html).toContain('data-deals-more-fields="true"');
    expect(html.match(/data-deals-client="true"/g)?.length).toBe(3);
    expect(html).toContain("Verified Oct 19, 6:30 AM · list open until Oct 21, 7:00 PM");
    expect(html).toContain("Not opened yet");
    expect(html).toContain("Link expired before they used it");
    expect(html).toContain("Saved homes");
    expect(html).toContain("118 Demo Lakes Blvd (Brandon) · $489,990 · Demo Lakes (Southeast demo area)");
    expect(html).toContain("Tour: 120 Demo Lakes Blvd (Evan)");
    expect(html).toContain("Note: Wants 4 beds");
    // Maria's number was typed by the agent, so her Text it logs the send in FUB first (a button that opens the sheet);
    // Sam's has no number, so it is a plain sms: link with no address.
    expect(html).toContain('data-deals-text-it="true"');
    expect(html).toContain('href="sms:?&body=');
    expect(html).not.toContain('href="sms:+12105550202');
    // Oct 27: Email it opens the agent's mail app with the same message (the agent adds the address).
    expect(html).toContain('data-deals-email-it="true"');
    // Oct 28: Email it opens a Gmail draft in the agent's Lifestyle Google account (Peter: "make click email go to Gmail").
    expect(html).toMatch(/href="https:\/\/mail\.google\.com\/mail\/u\/[^/"]+\/\?view=cm&(?:amp;)?fs=1&(?:amp;)?tf=1&(?:amp;)?su=Your%20private%20list%20of%20new-build%20deals&(?:amp;)?body=Hi%20(?:Maria|Sam)/);
    expect(html).not.toContain("mailto:");
    // The expired, never-used link offers nothing to send.
    expect(html.match(/ Text it</g)?.length).toBe(2);
    expect(html).not.toContain("Follow Up Boss user");
  });

  it("warns an agent whose team row has no FUB user, and shows the created link with the suggested text", () => {
    const html = renderTools({ workspace: { ...workspace, agent: { ...workspace.agent, fubLinked: false }, clients: [] }, created: { id: 9, path: `/deals?c=${TOKEN}`, expiresAt: new Date(NOW + 30 * 86_400_000).toISOString(), clientName: "Maria Lopez", clientPhoneDigits: "2105550202" } });
    expect(html).toContain("without a Follow Up Boss user");
    expect(html).toContain("No client links yet. Send your first one above.");
    // The created link comes back from the server with the client's normalized number, so Text it is addressed.
    expect(html).toContain("Maria's link is ready. Text it or copy it.");
    expect(html).toContain(`https://lifestyledesignrealty.com/deals?c=${TOKEN}`);
    expect(html).toContain('data-deals-text-it="true"');
    expect(html).not.toContain('href="sms:+12105550202');
    const url = absoluteLink(`/deals?c=${TOKEN}`, "https://lifestyledesignrealty.com");
    expect(url).toBe(`https://lifestyledesignrealty.com/deals?c=${TOKEN}`);
    const message = clientMessage({ clientName: "Maria Lopez", agentName: "Tiffany Agent", url });
    expect(message).toBe(`Hi Maria, here's your private list of new-build deals from Tiffany at Lifestyle Design Realty: ${url}. Tap any home for photos and pricing. Text me with questions.`);
    expect(message.length).toBeLessThanOrEqual(320);
    expect(smsHref(message, "2105550202")).toBe(`sms:+12105550202?&body=${encodeURIComponent(message)}`);
    // A number typed with the country code is not doubled.
    expect(smsHref(message, "12105550202")).toBe(`sms:+12105550202?&body=${encodeURIComponent(message)}`);
    expect(smsHref(message)).toBe(`sms:?&body=${encodeURIComponent(message)}`);
  });

  it("derives one status per link for agents and admin alike", () => {
    expect(clientStatus(workspace.clients[1]!, NOW)).toEqual({ label: "Not opened yet", tone: "muted" });
    expect(clientStatus({ ...workspace.clients[1]!, openedAt: new Date(NOW - 60_000).toISOString() }, NOW).label).toMatch(/^Opened .* not verified yet$/);
    expect(clientStatus({ ...workspace.clients[0]!, accessExpiresAt: null }, NOW).label).toContain("access lapsed, the same link renews it");
    expect(clientStatus({ ...workspace.clients[0]!, movedAway: true }, NOW).label).toBe("Now connected through another agent's link");
    expect(clientStatus({ ...workspace.clients[1]!, revoked: true }, NOW)).toEqual({ label: "Link turned off", tone: "muted" });
    expect(clientLinkState({ revokedAt: null, verifiedAt: null, openedAt: null, expiresAt: new Date(NOW + 1000) }, NOW)).toBe("sent");
    expect(clientLinkState({ revokedAt: null, verifiedAt: null, openedAt: new Date(NOW), expiresAt: new Date(NOW + 1000) }, NOW)).toBe("opened");
    expect(clientLinkState({ revokedAt: null, verifiedAt: new Date(NOW), openedAt: new Date(NOW), expiresAt: new Date(NOW - 1000) }, NOW)).toBe("verified");
    expect(clientLinkState({ revokedAt: new Date(NOW), verifiedAt: new Date(NOW), openedAt: null, expiresAt: new Date(NOW + 1000) }, NOW)).toBe("revoked");
    expect(clientLinkState({ revokedAt: null, verifiedAt: null, openedAt: null, expiresAt: new Date(NOW - 1000) }, NOW)).toBe("expired");
  });
});

describe("round 2: links survive the routine detours", () => {
  const noop = () => undefined;
  const view = (state: GateDealsState, gateSearch = "", overrides: Record<string, unknown> = {}) => decode(renderToStaticMarkup(createElement(GateSheetView, {
    gate: initialGateState(readGateParams(gateSearch), state), state: state as never, phone: "(210) 555-0202", code: "", choice: null,
    onPhone: noop, onCode: noop, onChoice: noop, onContinue: noop, onConfirmAgent: noop, onGo: noop, onResend: noop, onChangeNumber: noop, onCopyLink: noop, onClose: noop, ...overrides,
  })));

  it("posts the token with the code so a wrong code comes back to the agent's gate", () => {
    const html = view({ pending: { displayPhone: "(210) •••-0202", expiresAt: new Date(NOW + 600_000).toISOString() } } as GateDealsState, "", { clientToken: TOKEN });
    expect(html).toContain(`<input type="hidden" name="c" value="${TOKEN}"/>`);
    expect(view({ pending: { displayPhone: "x", expiresAt: "y" } } as GateDealsState)).not.toContain('name="c"');
  });

  it("shows a dead link as dead, naming the agent, with no phone form and no realtor question", () => {
    const html = view({ pending: null, clientLink: { state: "dead", agentName: "Tiffany Agent" } } as GateDealsState);
    expect(html).toContain("This link has expired.");
    expect(html).toContain("Ask Tiffany Agent to send you a new one.");
    expect(html).not.toContain("Are you a realtor");
    expect(html).not.toContain('id="deals-phone"');
    expect(view({ pending: null, clientLink: { state: "dead", agentName: null } } as GateDealsState)).toContain("Ask your agent to send you a new one.");
  });

  it("keeps the token for the tab when a redirect drops it, and survives storage that throws", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
    expect(rememberClientLinkToken(`?c=${TOKEN}`, storage)).toBe(TOKEN);
    expect(rememberClientLinkToken("?expired=1", storage)).toBe(TOKEN);
    expect(rememberClientLinkToken("?c=bad", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })).toBeUndefined();
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
    expect(rememberClientLinkToken(`?c=${TOKEN}`, broken)).toBe(TOKEN);
    expect(rememberClientLinkToken("", broken)).toBeUndefined();
    expect(() => forgetClientLinkToken(broken)).not.toThrow();
  });

  it("lets a reel link or a dead kept token free the tab, and keeps a token the server found", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
    expect(rememberClientLinkToken(`?c=${TOKEN}`, storage)).toBe(TOKEN);
    // A reel link in the same tab is a fresh start: no agent gate, and the kept token is gone.
    expect(rememberClientLinkToken("?src=sl5", storage)).toBeUndefined();
    expect(rememberClientLinkToken("", storage)).toBeUndefined();
    keepClientLinkToken(TOKEN, storage);
    expect(rememberClientLinkToken("", storage)).toBe(TOKEN);
    forgetClientLinkToken(storage);
    expect(rememberClientLinkToken("", storage)).toBeUndefined();
    expect(clientLinkTokenInUrl(`?expired=1&c=${TOKEN}`)).toBe(true);
    expect(clientLinkTokenInUrl("?expired=1")).toBe(false);
  });

  it("tells a client whose access ended to reopen their agent's list, or to ask for a new link when it is dead", () => {
    const expiredGate = (state: GateDealsState) => view(state, `?expired=1&c=${TOKEN}`);
    const live = expiredGate({ pending: null, clientLink: { state: "live", agentName: "Tiffany Agent", clientFirstName: "Maria" } } as GateDealsState);
    expect(live).toContain("Your list access ended.");
    expect(live).toContain("reopen the list Tiffany Agent shared with you");
    expect(live).toContain("Reopen my list");
    expect(live).not.toContain("Get a new link now");
    const dead = expiredGate({ pending: null, clientLink: { state: "dead", agentName: "Tiffany Agent" } } as GateDealsState);
    expect(dead).toContain("Ask Tiffany Agent to send you a new one.");
    expect(dead).not.toContain("Reopen my list");
    const reel = expiredGate({ pending: null, clientLink: null } as GateDealsState);
    expect(reel).toContain("Your list has expired.");
    expect(reel).toContain("Comment HOME on one of our videos again, or reach out to us");
    expect(reel).not.toContain("Get a new link now");
  });

  it("reads a week-long window in days and keeps the clock under two days", () => {
    expect(countdownLabel(new Date(NOW + 7 * 86_400_000 - 1000).toISOString(), NOW)).toBe("6d 23h");
    expect(countdownLabel(new Date(NOW + 47 * 3_600_000).toISOString(), NOW)).toBe("47:00:00");
  });

  it("asks before turning a link off and only revokes on yes", () => {
    const asked: string[] = [];
    const revoked: number[] = [];
    expect(confirmAndRevoke({ id: 4, clientName: "Maria Lopez" }, (message) => { asked.push(message); return false; }, (id) => revoked.push(id))).toBe(false);
    expect(revoked).toEqual([]);
    expect(asked[0]).toContain("Maria Lopez: Turn off this link?");
    expect(confirmAndRevoke({ id: 4, clientName: "Maria Lopez" }, () => true, (id) => revoked.push(id))).toBe(true);
    expect(revoked).toEqual([4]);
  });
});
