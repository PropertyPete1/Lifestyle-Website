import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ApartmentSubscriber } from "../drizzle/schema";
import { TREC_CONSUMER_NOTICE_URL, renterNoticeLine, tidyNoticeUrl } from "../shared/apartmentsSubscription";
import { subscriberNotices } from "./apartmentsSubscriberOffice";
import { presentSubscriber, saveNoticeLink, type SubscriberStore } from "./apartmentsSubscribers";

/* Made-up people only. The pages an outside agent's client sees carry that agent's brokerage, never ours. */
const NOW = new Date("2026-12-24T18:00:00Z");
const sub = (over: Partial<ApartmentSubscriber> = {}) => ({
  id: 5, name: "Jo Rivers", email: "jo@example.com", phoneE164: "+15125550142", brokerageName: " Hill Country Homes ", brokerageLicense: "9001234", brokerName: "Dana Cole", brokerPhone: "512-555-0100", brokerEmail: "dana@hch.example",
  brokerAddressLine: "100 Main St", brokerCityLine: "Austin, TX 78701", brokerIabsUrl: "https://hch.example/iabs.pdf", status: "active", periodEndsAt: new Date(NOW.getTime() + 86_400_000), pastDueSince: null, licenseNumber: "712345", licenseState: "active",
  trialStartedAt: null, emailOptOutAt: null, crmKind: "none", crmKeyCipher: null, crmKeyLast4: null, createdAt: NOW, updatedAt: NOW, ...over,
}) as ApartmentSubscriber;

describe("the link to their brokerage's IABS form", () => {
  it("keeps a plain https address and nothing else", () => {
    expect(tidyNoticeUrl(" https://hch.example/iabs.pdf ")).toBe("https://hch.example/iabs.pdf");
    expect(tidyNoticeUrl("hch.example/iabs")).toBe("https://hch.example/iabs");
    for (const bad of ["http://hch.example/iabs", "javascript:alert(1)", "data:text/html,hi", "https://user:pw@hch.example/", "https://hch.example:8443/x", "https://localhost/x", "ftp://hch.example/x", "not a link", "", null, `https://hch.example/${"x".repeat(600)}`]) expect(tidyNoticeUrl(bad)).toBe("");
  });

  it("saves a good link, takes it away when blank, and refuses anything else without saving", async () => {
    const saved: Array<Record<string, unknown>> = [];
    const store = { update: async (_id: number, change: Record<string, unknown>) => { saved.push(change); } } as unknown as SubscriberStore;
    expect(await saveNoticeLink(store, 5, "https://hch.example/iabs.pdf")).toEqual({ ok: true, iabsUrl: "https://hch.example/iabs.pdf" });
    expect(await saveNoticeLink(store, 5, "  ")).toEqual({ ok: true, iabsUrl: null });
    expect(saved).toEqual([{ brokerIabsUrl: "https://hch.example/iabs.pdf" }, { brokerIabsUrl: null }]);
    expect(await saveNoticeLink(store, 5, "javascript:alert(1)")).toMatchObject({ ok: false });
    expect(saved).toHaveLength(2);
  });

  it("shows on their own account page", () => {
    expect(presentSubscriber(sub(), NOW).iabsUrl).toBe("https://hch.example/iabs.pdf");
    expect(presentSubscriber(sub({ brokerIabsUrl: null }), NOW).iabsUrl).toBeNull();
  });
});

describe("what their client's page says about who is serving them", () => {
  it("names the agent, their brokerage, its license number and their own notice link", () => {
    const notices = subscriberNotices(sub());
    expect(notices).toEqual({ agent: "Jo Rivers", brokerage: "Hill Country Homes", license: "9001234", iabsUrl: "https://hch.example/iabs.pdf" });
    expect(renterNoticeLine(notices)).toBe("Rents, specials and availability change often and are set by each community. Apartment locating is free to renters. You are working with Jo Rivers of Hill Country Homes, Texas brokerage license #9001234. Equal housing opportunity.");
  });

  it("with no brokerage filled in yet it names the agent alone, and a link that is not a plain https address is never shown", () => {
    const bare = subscriberNotices(sub({ brokerageName: null, brokerageLicense: null, brokerIabsUrl: "javascript:alert(1)" }));
    expect(bare).toEqual({ agent: "Jo Rivers", brokerage: null, license: null, iabsUrl: null });
    expect(renterNoticeLine(bare)).toContain("You are working with Jo Rivers. Equal housing opportunity.");
  });

  it("never names Lifestyle Design Realty or carries anything else about the account", () => {
    const wire = JSON.stringify(subscriberNotices(sub())) + renterNoticeLine(subscriberNotices(sub()));
    expect(wire).not.toMatch(/Lifestyle Design/i);
    for (const hidden of ["jo@example.com", "5125550142", "712345", "dana@hch.example", "100 Main St"]) expect(wire).not.toContain(hidden);
  });

  it("the Consumer Protection Notice is the state's own form", () => {
    expect(new URL(TREC_CONSUMER_NOTICE_URL).hostname).toBe("www.trec.texas.gov");
  });
});

describe("where it is wired", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  it("a subscriber's list and form hand the page their notices; the team's hand it none", () => {
    const router = read("./apartmentsRouter.ts");
    expect(router).toContain("notices: who.subscriber ? subscriberNotices(who.subscriber) : null");
    expect(router).toContain("notices: subscriber ? subscriberNotices(subscriber) : null");
  });
  it("the renter's page swaps our header and footer for theirs when notices come", () => {
    const page = read("../client/src/pages/Apartments.tsx");
    // `ours` is false on an outside agent's own search page, so ours never shows there even while it loads (item 14).
    expect(page).toContain("{notices ? <BrokerHeader notices={notices} /> : ours && !params.embed && <ApartmentsHeader />}");
    expect(page).toContain("{notices ? <BrokerFooter notices={notices} /> : ours && <ApartmentsFooter />}");
    const broker = page.slice(page.indexOf("function BrokerHeader"), page.indexOf("function Photo"));
    expect(broker).not.toMatch(/SITE\.|Lifestyle Design Realty<|href="\/"|\/apartments\/team/);
    const form = read("../client/src/pages/ApartmentsForm.tsx");
    expect(form).toContain("<Shell notices={notices}>");
  });
});
