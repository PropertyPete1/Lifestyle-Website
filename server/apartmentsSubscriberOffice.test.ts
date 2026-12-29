import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ApartmentClientList, ApartmentCommunity, ApartmentInquiry, ApartmentLeadForm, ApartmentLease, ApartmentLeasingDoc, ApartmentSubscriber } from "../drizzle/schema";
import { sealCrmKey } from "./apartmentsSecrets";
import { sendSubscriberLead, sendSubscriberNote } from "./apartmentsSubscriberLeads";
import {
  OFFICE_MAX_FORMS, OfficeError, SUBSCRIBER_TEAM_ID, createOfficeList, officeCatalog, officeDashboard, officeDocs, officeForms, officeLeads, officeLeases, officeLists, officeMe, ownPayHistory, revokeOfficeList,
  saveOfficeDoc, officeDocKinds, officeNextInvoiceNumber, saveOfficeForm, saveOwnPay, setOfficeFormActive, signOfficeLease, stepOfficeLease, updateOfficeLease, fellThroughOfficeLease, subscriberConsentText, subscriberListMessage, subscriberOwner, seesTeamPay, teamPayOn, type OfficeDeps, type OfficeStore, type OwnPay,
} from "./apartmentsSubscriberOffice";

/* Made-up agents, clients, communities and keys only. Nothing leaves the test. */
const NOW = new Date("2026-12-24T18:00:00Z");
const SECRET = "a-test-server-secret-of-good-length";
const KEY = "fka_madeUpKeyForTests0000000000wxyz";
const inDays = (days: number) => new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000);
const H = (n: number) => n.toString(16).padStart(16, "0");

function subscriber(id: number, overrides: Partial<ApartmentSubscriber> = {}): ApartmentSubscriber {
  return {
    id, name: id === 1 ? "Jo Rivers" : "Sam Other", email: `agent${id}@example.com`, phoneE164: `+1512555010${id}`, brokerageName: "Hill Country Homes", brokerageLicense: "9001234", brokerName: "Dana Broker", brokerPhone: "512-555-0100",
    brokerEmail: "dana@hillcountryhomes.example", brokerAddressLine: "100 Main St", brokerCityLine: "Austin, TX 78701", status: "active", periodEndsAt: inDays(20), pastDueSince: null, billingCustomerId: null, billingSubscriptionId: null,
    crmKind: "none", crmKeyCipher: null, crmKeyLast4: null, crmConnectedAt: null, licenseNumber: "712345", termsAgreedAt: NOW, trialStartedAt: null, billingEventAt: null, licenseState: "active", licenseCheckedAt: NOW, licenseNote: null, licenseHolderName: null, licenseExpiresOn: null, emailOptOutAt: null, emailToken: null, campaignPersonId: null, campaignTag: null, campaignSyncedAt: null, createdAt: NOW, updatedAt: NOW, ...overrides,
  };
}

function community(id: number, overrides: Partial<ApartmentCommunity> = {}): ApartmentCommunity {
  return {
    id, handle: H(id), name: `Community ${String.fromCharCode(64 + id)}`, managementCompany: "Mgmt Co", address: `${id} Oak St`, city: "San Antonio", state: "TX", zip: "78201", market: "san-antonio", areaLabel: "Stone Oak", lat: null, lng: null,
    websiteUrl: null, phone: null, yearBuilt: null, bedsMin: 1, bedsMax: 2, rentMin: 1200, rentMax: 1800, sqftMin: null, sqftMax: null, amenities: null, petPolicy: null, specials: null, specialsUpdatedAt: null,
    acceptsBrokenLease: false, acceptsEviction: false, acceptsLowCredit: false, incomeRestricted: false, acceptsFelony: false, acceptsMisdemeanor: false, acceptsForeclosure: false, acceptsBankruptcy: false, secondChanceNotes: null,
    leasingContactName: "Lee Leasing", leasingContactEmail: "lee@community.example", leasingContactPhone: null, commissionPercent: 137, commissionEscortPercent: null, commissionFlat: null, commissionBonus: 263, commissionBasis: "market_rent",
    commissionNotes: "ZZTEAMNOTE", commissionSetByTeamId: 4417, commissionSetByName: "ZZSETTER", commissionSetAt: NOW, commissionConfirmed: true, paysLocators: "yes", commissionConfirmedOn: "2026-12-21", sourceKey: null, source: "bulk",
    sourceUrl: null, lastSyncAt: null, status: "live", createdAt: NOW, updatedAt: NOW, ...overrides,
  } as ApartmentCommunity;
}

/**
 * A store that hands back EVERY row whoever asks, the way a sloppy query would. The office functions have to
 * hold the line on their own: anything that is not the asking subscriber's must still never come out.
 */
function world(options: { teamPay?: boolean } = {}) {
  const communities = [community(1), community(2, { commissionPercent: null, commissionBonus: null, paysLocators: null, commissionNotes: null }), community(3, { status: "draft" }), community(4, { status: "paused" })];
  const pay: Array<OwnPay & { subscriberId: number }> = [];
  const lists: ApartmentClientList[] = [];
  const leads: ApartmentInquiry[] = [];
  const forms: ApartmentLeadForm[] = [];
  const docs: ApartmentLeasingDoc[] = [];
  const leases: ApartmentLease[] = [];
  let nextId = 100;
  let tokens = 0;
  const store: OfficeStore = {
    liveCommunities: async () => communities,
    communityByHandle: async (handle) => communities.find((row) => row.handle === handle) ?? null,
    communitiesByIds: async (ids) => communities.filter((row) => ids.includes(row.id)),
    extras: async () => ({ floorplans: new Map(), photos: new Map() }),
    payFor: async (subscriberId) => pay.filter((row) => row.subscriberId === subscriberId),
    savePay: async (subscriberId, communityId, values) => { const at = pay.findIndex((row) => row.subscriberId === subscriberId && row.communityId === communityId); const row = { subscriberId, communityId, ...values, updatedAt: NOW }; if (at >= 0) pay[at] = row; else pay.push(row); },
    clearPay: async (subscriberId, communityId) => { const at = pay.findIndex((row) => row.subscriberId === subscriberId && row.communityId === communityId); if (at >= 0) pay.splice(at, 1); },
    insertList: async (values) => { const id = nextId++; lists.push({ ...values, id, loved: null, lastLovedAt: null, openedAt: null, openCount: 0, expiresAt: null, revokedAt: null, createdAt: NOW, updatedAt: NOW }); return id; },
    lists: async () => lists,
    list: async (id) => lists.find((row) => row.id === id) ?? null,
    revokeList: async (id, at) => { lists.find((row) => row.id === id)!.revokedAt = at; },
    leads: async () => leads,
    forms: async () => forms,
    form: async (id) => forms.find((row) => row.id === id) ?? null,
    insertForm: async (values) => { const id = nextId++; forms.push({ ...values, id, active: true, openCount: 0, submitCount: 0, createdAt: NOW, updatedAt: NOW }); return id; },
    updateForm: async (id, change) => { Object.assign(forms.find((row) => row.id === id)!, change); },
    docs: async () => docs,
    doc: async (id) => docs.find((row) => row.id === id) ?? null,
    insertDoc: async (values) => { const id = nextId++; docs.push({ sentTo: null, sentAt: null, ...values, id, createdAt: NOW }); return id; },
    updateDoc: async (id, change) => { Object.assign(docs.find((row) => row.id === id)!, change); },
    leases: async () => leases,
    lease: async (id) => leases.find((row) => row.id === id) ?? null,
    insertLease: async (values) => {
      const id = nextId++;
      leases.push({ ...values, id, signedAt: NOW, confirmationSentAt: null, invoiceSentAt: null, invoiceNumber: null, paidAt: null, paidCents: null, enteredInQbAt: null, enteredInQbByName: null, cancelledAt: null, cancelledByName: null, fubDealId: null, fubStage: null, fubStatus: "pending", fubError: null, fubAttempts: 0, fubSyncedAt: null, createdAt: NOW, updatedAt: NOW });
      return id;
    },
    updateLease: async (id, change) => { Object.assign(leases.find((row) => row.id === id)!, change); },
  };
  const deps: OfficeDeps = { store, teamPay: async () => options.teamPay ?? false, now: () => NOW, newToken: () => (++tokens).toString(16).padStart(48, "a") };
  const lead = (id: number, subscriberId: number | null, name: string): ApartmentInquiry => ({
    id, communityId: 1, floorplanId: null, locatorTeamId: subscriberId === null ? 7 : null, subscriberId, leadFormId: null, clientListId: null, name, phoneE164: "+15125550188", email: null, moveInDate: null, budget: null, beds: null, areas: null,
    message: null, answers: null, consentText: null, sourceCode: null, fubStatus: "synced", fubPersonId: null, fubAttempts: 1, fubError: null, createdAt: NOW,
  });
  return { deps, store, communities, pay, lists, leads, forms, docs, leases, lead };
}

const jo = subscriber(1);
const sam = subscriber(2);
const refusal = async (work: () => Promise<unknown> | unknown) => { try { await work(); return null; } catch (error) { return error instanceof OfficeError ? error.kind : "other"; } };
/** Jo with "How my brokerage is paid" filled in: the lease confirmation and the invoices are open. */
const paidJo = subscriber(1, { brokerLegalName: "Hill Country Homes, LLC", brokerTaxId: "12-3456789", brokerPayBy: "portal", brokerPayNote: null });
const leaseDoc = (invoice: { number?: string; remitNote?: string } = {}) => ({
  agent: { name: "Jo Rivers", email: "agent1@example.com", phone: "512-555-0101" }, client: { id: null, name: "Ana Client", email: "Ana@Example.com", phone: "512-555-0199" },
  confirmation: { community: "Community A", management: "Mgmt Co", managerName: "", billingAddress: "", leasingEmail: "", moveIn: "2027-01-15", unit: "214B", rent: "1800", ner: "", term: "12", basis: "gross", percent: "75", amount: "1350" },
  ...(invoice.number ? { invoice: { number: invoice.number, date: "2026-12-24", firstInvoice: false, portal: "", stevenNotified: false, payMethod: "portal", remitNote: invoice.remitNote ?? "", inFub: false, certified: true, sendTo: "" } } : {}),
});
const guestCard = (name = "Ana Client") => ({ agent: { name: "Jo Rivers", email: "agent1@example.com", phone: "512-555-0101" }, client: { id: null, name, email: "ana@example.com", phone: "512-555-0199" }, guest: { community: "Community A", leasingContact: "", leasingEmail: "", moveIn: "", budget: "", unitType: "", notes: "" } });

describe("the owner's switch", () => {
  it("is on unless Peter turned it off (his Dec 24 decision)", () => {
    expect([undefined, null, "", "on"].map(teamPayOn)).toEqual([true, true, true, true]);
    expect(teamPayOn("off")).toBe(false);
  });

  it("lets the team's pay through only for a verified license with an open office, the free trial included", () => {
    const open = { status: "trialing" as const, periodEndsAt: inDays(3), pastDueSince: null };
    expect(seesTeamPay({ ...open, licenseState: "active" }, true, NOW)).toBe(true);
    expect(seesTeamPay({ ...open, licenseState: "approved" }, true, NOW)).toBe(true);
    for (const licenseState of ["unchecked", "review", "declined", "inactive"] as const) expect(seesTeamPay({ ...open, licenseState }, true, NOW)).toBe(false);
    // The switch off shuts it for everyone; a shut office never sees it.
    expect(seesTeamPay({ ...open, licenseState: "active" }, false, NOW)).toBe(false);
    expect(seesTeamPay({ status: "trialing", periodEndsAt: inDays(-1), pastDueSince: null, licenseState: "active" }, true, NOW)).toBe(false);
    expect(seesTeamPay({ status: "none", periodEndsAt: null, pastDueSince: null, licenseState: "active" }, true, NOW)).toBe(false);
  });
});

describe("a shut office", () => {
  it("opens nothing: every office function refuses a subscriber whose subscription has run out", async () => {
    const w = world();
    for (const shut of [subscriber(1, { status: "none", periodEndsAt: null }), subscriber(1, { status: "canceled", periodEndsAt: inDays(-1) }), subscriber(1, { status: "trialing", periodEndsAt: inDays(-1) }), subscriber(1, { status: "past_due", pastDueSince: inDays(-8) })]) {
      const tries = [
        () => officeMe(shut, NOW), () => officeCatalog(w.deps, shut), () => saveOwnPay(w.deps, shut, { handle: H(1), percent: 50, escortPercent: null, flat: null, bonus: null, basis: "unknown", notes: null, confirmed: false }),
        () => ownPayHistory(w.deps, shut, H(1)), () => createOfficeList(w.deps, shut, { clientName: "Ana Client", picks: [H(1)] }), () => officeLists(w.deps, shut), () => revokeOfficeList(w.deps, shut, 1), () => officeDashboard(w.deps, shut),
        () => officeLeads(w.deps, shut), () => officeForms(w.deps, shut), () => saveOfficeForm(w.deps, shut, { title: "My form", fields: [] }), () => setOfficeFormActive(w.deps, shut, { id: 1, active: false }), () => officeDocs(w.deps, shut),
        () => saveOfficeDoc(w.deps, shut, { kind: "guest_card", payload: guestCard() }), () => officeLeases(w.deps, shut), () => signOfficeLease(w.deps, shut, { clientName: "Ana Client", clientPhone: "512-555-0199", communityName: "Community A" }),
        () => updateOfficeLease(w.deps, shut, { id: 1 }), () => stepOfficeLease(w.deps, shut, { id: 1, step: "paid", done: true }),
      ];
      for (const attempt of tries) expect(await refusal(attempt)).toBe("closed");
    }
    expect([w.pay.length, w.lists.length, w.forms.length, w.docs.length, w.leases.length]).toEqual([0, 0, 0, 0, 0]);
  });

  it("stays open through a trial, the paid-for days after a cancel and the grace days", async () => {
    const w = world();
    for (const open of [subscriber(1, { status: "trialing", periodEndsAt: inDays(3) }), subscriber(1, { status: "canceled", periodEndsAt: inDays(3) }), subscriber(1, { status: "past_due", pastDueSince: inDays(-2) })]) expect((await officeCatalog(w.deps, open, { include: "all" })).apartments.length).toBe(2);
  });
});

describe("communities and pay", () => {
  it("shows live communities only, and with the switch off no pay but their own", async () => {
    const w = world();
    const all = await officeCatalog(w.deps, jo, { include: "all" });
    expect(all.apartments.map((apartment) => apartment.named.name)).toEqual(["Community A", "Community B"]);
    expect(all).toMatchObject({ total: 2, withoutPay: 2, teamPay: false });
    const json = JSON.stringify(all);
    for (const value of ["137", "263", "ZZTEAMNOTE", "ZZSETTER", "4417", "2026-12-21"]) expect(json).not.toContain(value);
    // "Pay on file" is their own pay: none yet, so the short list is empty rather than a hint at who pays the team.
    expect((await officeCatalog(w.deps, jo)).apartments).toEqual([]);
  });

  it("with the switch on, the team's numbers show and the short list is the paying ones", async () => {
    const w = world({ teamPay: true });
    const paying = await officeCatalog(w.deps, jo);
    expect(paying.apartments.map((apartment) => [apartment.named.name, apartment.payFrom, apartment.commission.percent])).toEqual([["Community A", "team", 137]]);
    expect(paying).toMatchObject({ total: 2, withoutPay: 1, teamPay: true });
    expect(JSON.stringify(paying)).not.toContain("ZZSETTER");
  });

  it("switch on, but the license is not verified: an open office still gets none of the team's numbers", async () => {
    const w = world({ teamPay: true });
    for (const licenseState of ["unchecked", "review", "declined", "inactive"] as const) {
      const waiting = subscriber(1, { licenseState });
      const all = await officeCatalog(w.deps, waiting, { include: "all" });
      expect(all).toMatchObject({ total: 2, teamPay: false });
      const json = JSON.stringify(all);
      for (const value of ["137", "263", "ZZTEAMNOTE", "ZZSETTER", "4417", "2026-12-21"]) expect(json).not.toContain(value);
      expect((await officeCatalog(w.deps, waiting)).apartments).toEqual([]);
      // Typing in their own pay hands back their own numbers only.
      const saved = await saveOwnPay(w.deps, waiting, { handle: H(1), percent: 61, escortPercent: null, flat: null, bonus: null, basis: "unknown", notes: null, confirmed: false });
      expect(saved).toMatchObject({ payFrom: "mine", commission: { percent: 61, bonus: null } });
      expect(JSON.stringify(saved)).not.toContain("137");
      await saveOwnPay(w.deps, waiting, { handle: H(1), percent: null, escortPercent: null, flat: null, bonus: null, basis: "unknown", notes: null, confirmed: false });
    }
  });

  it("saves pay they typed in on their own row, shows it to them alone and never touches the team's", async () => {
    const w = world();
    const before = JSON.stringify(w.communities);
    const saved = await saveOwnPay(w.deps, jo, { handle: H(2), percent: 80, escortPercent: 100, flat: null, bonus: 50, basis: "market_rent", notes: " Ask for Kim ", confirmed: true });
    expect(saved).toMatchObject({ payFrom: "mine", commission: { percent: 80, escortPercent: 100, bonus: 50, notes: "Ask for Kim", confirmedOn: "2026-12-24", setByName: "You" } });
    expect(JSON.stringify(w.communities)).toBe(before);
    expect(w.pay).toHaveLength(1);
    expect(w.pay[0]).toMatchObject({ subscriberId: 1, communityId: 2 });
    expect((await officeCatalog(w.deps, jo)).apartments.map((apartment) => apartment.named.name)).toEqual(["Community B"]);
    expect((await ownPayHistory(w.deps, jo, H(2))).map((entry) => [entry.percent, entry.setByName])).toEqual([[80, "You"]]);
    // Another subscriber sees none of it.
    expect((await officeCatalog(w.deps, sam)).apartments).toEqual([]);
    expect(await ownPayHistory(w.deps, sam, H(2))).toEqual([]);
    // All blank takes their row away again.
    await saveOwnPay(w.deps, jo, { handle: H(2), percent: null, escortPercent: null, flat: null, bonus: null, basis: "unknown", notes: "  ", confirmed: false });
    expect(w.pay).toHaveLength(0);
  });

  it("refuses pay on a draft, a paused community or one that is not there", async () => {
    const w = world();
    for (const handle of [H(3), H(4), H(99)]) expect(await refusal(() => saveOwnPay(w.deps, jo, { handle, percent: 50, escortPercent: null, flat: null, bonus: null, basis: "unknown", notes: null, confirmed: false }))).toBe("not_found");
    expect(await refusal(() => ownPayHistory(w.deps, jo, H(3)))).toBe("not_found");
  });
});

describe("who they are", () => {
  it("is never a team lead, the broker or someone with the books, and has their own guest card", () => {
    expect(officeMe(jo, NOW)).toMatchObject({ name: "Jo Rivers", firstName: "Jo", teamLead: false, broker: false, books: false, linkPath: null, subscriber: true, fubLinked: false, brokerProblems: [] });
    const card = officeMe(jo, NOW).guestCard!;
    expect(card.registeredBy).toBe("Hill Country Homes");
    expect(JSON.stringify(card)).not.toMatch(/Lifestyle Design|LDR/);
    // No guest card until My brokerage is complete.
    expect(officeMe(subscriber(1, { brokerageLicense: null }), NOW)).toMatchObject({ guestCard: null, brokerProblems: ["Add your brokerage's Texas license number (digits only)."] });
  });

  it("speaks to renters in their own name and brokerage, never ours", () => {
    expect(subscriberOwner(jo)).toEqual({ name: "Jo Rivers", firstName: "Jo", brokerage: "Hill Country Homes" });
    const texts = [subscriberConsentText(jo), subscriberListMessage({ clientName: "Ana Client", sub: jo, url: "{link}", count: 3 }), subscriberConsentText(subscriber(1, { brokerageName: null })), subscriberListMessage({ clientName: "", sub: subscriber(1, { brokerageName: null }), url: "{link}", count: 1 })];
    for (const text of texts) expect(text).not.toMatch(/Lifestyle Design|LDR/);
    expect(texts[0]).toContain("Jo Rivers of Hill Country Homes may call and text me");
    expect(texts[1]).toBe("Hi Ana, it's Jo with Hill Country Homes. I picked 3 apartments for you. Tap the heart on the ones you like and I'll set up tours: {link}");
    expect(texts[3]).toBe("Hi there, it's Jo. I picked an apartment for you. Tap the heart on the ones you like and I'll set up tours: {link}");
  });
});

describe("lists", () => {
  it("makes a list that is theirs: their id, the team id nobody has, live picks only", async () => {
    const w = world();
    const made = await createOfficeList(w.deps, jo, { clientName: "Ana Client", clientPhone: "512-555-0199", picks: [H(1), H(3), H(1), H(2)] });
    expect(made).toMatchObject({ count: 2, dropped: 1, clientPhoneDigits: "5125550199" });
    expect(made.message).toContain("Jo with Hill Country Homes");
    expect(w.lists[0]).toMatchObject({ subscriberId: 1, locatorTeamId: SUBSCRIBER_TEAM_ID, clientName: "Ana Client", clientPhoneE164: "+15125550199", picks: JSON.stringify([H(1), H(2)]) });
    expect(SUBSCRIBER_TEAM_ID).toBe(0);
    expect(await refusal(() => createOfficeList(w.deps, jo, { clientName: "Ana Client", picks: [H(3)] }))).toBe("bad_request");
    expect(await refusal(() => createOfficeList(w.deps, jo, { clientName: "Ana Client", clientPhone: "12", picks: [H(1)] }))).toBe("bad_request");
  });

  it("shows a subscriber their own lists only, and only they can turn one off", async () => {
    const w = world();
    await createOfficeList(w.deps, jo, { clientName: "Ana Client", picks: [H(1)] });
    await createOfficeList(w.deps, sam, { clientName: "Sam's Client", picks: [H(2)] });
    // A team member's list in the same table.
    w.lists.push({ ...w.lists[0], id: 900, token: "t".repeat(48), subscriberId: null, locatorTeamId: 7, clientName: "Team Client" });
    expect((await officeLists(w.deps, jo)).map((list) => list.clientName)).toEqual(["Ana Client"]);
    expect((await officeLists(w.deps, sam)).map((list) => list.clientName)).toEqual(["Sam's Client"]);
    expect(await officeDashboard(w.deps, jo)).toMatchObject({ listsSent: 1, clients: 1 });
    for (const id of [w.lists[1].id, 900, 12345]) expect(await refusal(() => revokeOfficeList(w.deps, jo, id))).toBe("not_found");
    expect(w.lists.every((list) => list.revokedAt === null)).toBe(true);
    await revokeOfficeList(w.deps, jo, w.lists[0].id);
    expect(w.lists[0].revokedAt).toEqual(NOW);
  });
});

describe("leads", () => {
  it("are their own: never another subscriber's, never the team's", async () => {
    const w = world();
    w.leads.push(w.lead(1, 1, "Jo's Renter"), w.lead(2, 2, "Sam's Renter"), w.lead(3, null, "Team Renter"));
    expect((await officeLeads(w.deps, jo)).map((lead) => lead.name)).toEqual(["Jo's Renter"]);
    expect((await officeLeads(w.deps, sam)).map((lead) => lead.name)).toEqual(["Sam's Renter"]);
    const dashboard = await officeDashboard(w.deps, jo);
    expect(dashboard).toMatchObject({ scope: "mine", newLeads: 1 });
    expect(JSON.stringify(dashboard)).not.toMatch(/Sam's|Team Renter/);
  });
});

describe("lead forms", () => {
  it("are theirs alone to see, change and pause", async () => {
    const w = world();
    const made = await saveOfficeForm(w.deps, jo, { title: "Find my apartment", intro: "Tell me what you need.", fields: [{ id: "q1", label: "Pets?", kind: "yesno", required: false, options: [] }] });
    expect(made.path).toMatch(/^\/apartments\/f\/[a-f0-9]{48}$/);
    expect(w.forms[0]).toMatchObject({ subscriberId: 1, ownerTeamId: SUBSCRIBER_TEAM_ID, active: true });
    w.forms.push({ ...w.forms[0], id: 901, token: "f".repeat(48), subscriberId: null, ownerTeamId: 7, title: "Team form" });
    expect((await officeForms(w.deps, jo)).forms.map((form) => form.title)).toEqual(["Find my apartment"]);
    expect((await officeForms(w.deps, sam)).forms).toEqual([]);
    for (const id of [made.id, 901]) {
      expect(await refusal(() => saveOfficeForm(w.deps, sam, { id, title: "Taken over", fields: [] }))).toBe("not_found");
      expect(await refusal(() => setOfficeFormActive(w.deps, sam, { id, active: false }))).toBe("not_found");
    }
    expect(await refusal(() => setOfficeFormActive(w.deps, jo, { id: 901, active: false }))).toBe("not_found");
    expect(w.forms.map((form) => [form.title, form.active])).toEqual([["Find my apartment", true], ["Team form", true]]);
    await setOfficeFormActive(w.deps, jo, { id: made.id, active: false });
    expect(w.forms[0].active).toBe(false);
  });

  it("stops at the form limit and refuses questions that cannot be read", async () => {
    const w = world();
    for (let n = 0; n < OFFICE_MAX_FORMS; n += 1) await saveOfficeForm(w.deps, jo, { title: `Form ${n}`, fields: [] });
    expect(await refusal(() => saveOfficeForm(w.deps, jo, { title: "One more", fields: [] }))).toBe("bad_request");
    expect(await refusal(() => saveOfficeForm(world().deps, jo, { title: "Bad", fields: [{ nonsense: true }] }))).toBe("bad_request");
  });
});

describe("documents", () => {
  it("saves a guest card as theirs and opens it again for them only", async () => {
    const w = world();
    const saved = await saveOfficeDoc(w.deps, jo, { kind: "guest_card", communityHandle: H(1), payload: guestCard(), sentTo: "lee@community.example", markSent: true });
    expect(saved.lease).toBeNull();
    expect(w.docs[0]).toMatchObject({ subscriberId: 1, locatorTeamId: SUBSCRIBER_TEAM_ID, kind: "guest_card", communityId: 1, clientName: "Ana Client", sentTo: "lee@community.example", sentAt: NOW, invoiceNumber: null });
    w.docs.push({ ...w.docs[0], id: 902, subscriberId: null, locatorTeamId: 7 });
    expect((await officeDocs(w.deps, jo)).map((doc) => [doc.id, doc.communityHandle])).toEqual([[saved.id, H(1)]]);
    expect(await officeDocs(w.deps, sam)).toEqual([]);
    for (const id of [saved.id, 902]) expect(await refusal(() => saveOfficeDoc(w.deps, sam, { id, kind: "guest_card", payload: guestCard("Changed") }))).toBe("not_found");
    expect(await refusal(() => saveOfficeDoc(w.deps, jo, { id: 902, kind: "guest_card", payload: guestCard("Changed") }))).toBe("not_found");
    expect(w.docs.map((doc) => doc.clientName)).toEqual(["Ana Client", "Ana Client"]);
  });

  it("keeps the lease confirmation and the invoices shut until they said how their brokerage is paid, and needs their brokerage for a guest card", async () => {
    const w = world();
    for (const kind of ["lease_confirmation", "apartment_invoice", "listing_invoice"] as const) expect(await refusal(() => saveOfficeDoc(w.deps, jo, { kind, payload: guestCard() }))).toBe("bad_request");
    expect(await refusal(() => saveOfficeDoc(w.deps, subscriber(1, { brokerName: null }), { kind: "guest_card", payload: guestCard() }))).toBe("bad_request");
    // Paid details alone are not enough: My brokerage has to be complete too.
    expect(await refusal(() => saveOfficeDoc(w.deps, subscriber(1, { brokerName: null, brokerPayBy: "check" }), { kind: "lease_confirmation", payload: leaseDoc() }))).toBe("bad_request");
    expect(w.docs).toHaveLength(0);
    expect(officeDocKinds(jo)).toEqual(["guest_card"]);
    expect(officeMe(jo, NOW).documents).toBeNull();
    expect(officeDocKinds(subscriber(1, { brokerPayBy: "wire" }))).toEqual(["guest_card"]);
    // A stored tax number that is not an EIN (it cannot be saved that way) is dropped, never printed.
    expect(officeMe(subscriber(1, { brokerPayBy: "check", brokerTaxId: "123-45-6789" }), NOW).documents?.docFooter).toBe("Hill Country Homes • TX Brokerage License #9001234");
  });

  it("opens all four once their brokerage and how it is paid are on file, printing theirs and never ours", async () => {
    const w = world();
    expect(officeDocKinds(paidJo)).toEqual(["guest_card", "lease_confirmation", "apartment_invoice", "listing_invoice"]);
    const documents = officeMe(paidJo, NOW).documents!;
    expect(documents).toMatchObject({ name: "Hill Country Homes", legalName: "Hill Country Homes, LLC", ours: false, invoiceLead: "", docFooter: "Hill Country Homes, LLC • EIN 12-3456789 • TX Brokerage License #9001234" });
    expect(documents.payMethods.map((method) => method.key)).toEqual(["portal", "check", "broker"]);
    expect(JSON.stringify(documents)).not.toMatch(/lifestyle|LDR|steven|26031|99-1495874|512-921-1502|zelle/i);

    const confirmation = await saveOfficeDoc(w.deps, paidJo, { kind: "lease_confirmation", communityHandle: H(1), payload: leaseDoc(), sentTo: "lee@community.example", markSent: true });
    // Their lease stays theirs to step by hand: nothing here touches a lease or Follow Up Boss.
    expect(confirmation.lease).toBeNull();
    expect(w.leases).toHaveLength(0);
    expect(await officeNextInvoiceNumber(w.deps, paidJo)).toEqual({ number: "JR-0001" });
    await saveOfficeDoc(w.deps, paidJo, { kind: "apartment_invoice", communityHandle: H(1), payload: leaseDoc({ number: "JR-0001" }) });
    await saveOfficeDoc(w.deps, paidJo, { kind: "listing_invoice", communityHandle: H(1), payload: { agent: leaseDoc().agent, client: { id: null, name: "", email: "", phone: "" }, listing: { ownerName: "Pat Owner", ownerEmail: "Pat@Example.com", number: "7", date: "2026-12-24", address: "136 Caterpillar", amount: "1725", zelle: true, ach: false, poBox: true, note: "" } } });
    expect(w.docs.map((doc) => [doc.kind, doc.subscriberId, doc.locatorTeamId, doc.communityId, doc.clientName, doc.clientEmail, doc.invoiceNumber])).toEqual([
      ["lease_confirmation", 1, SUBSCRIBER_TEAM_ID, 1, "Ana Client", "ana@example.com", null], ["apartment_invoice", 1, SUBSCRIBER_TEAM_ID, 1, "Ana Client", "ana@example.com", "JR-0001"], ["listing_invoice", 1, SUBSCRIBER_TEAM_ID, null, "Pat Owner", "pat@example.com", "7"],
    ]);
    expect(await officeNextInvoiceNumber(w.deps, paidJo)).toEqual({ number: "JR-0002" });
    expect((await officeDocs(w.deps, paidJo)).map((doc) => doc.kind).sort()).toEqual(["apartment_invoice", "lease_confirmation", "listing_invoice"]);
    expect(await officeDocs(w.deps, sam)).toEqual([]);
  });

  it("never repeats one of their invoice numbers, never looks at another office's, and keeps no account number", async () => {
    const w = world();
    const paidSam = subscriber(2, { brokerPayBy: "check" });
    await saveOfficeDoc(w.deps, paidJo, { kind: "apartment_invoice", payload: leaseDoc({ number: "JR-0001" }) });
    expect(await refusal(() => saveOfficeDoc(w.deps, paidJo, { kind: "apartment_invoice", payload: leaseDoc({ number: "jr-0001" }) }))).toBe("bad_request");
    // The team's "LDR-" numbers and another office's numbers are not theirs: the same number there does not block, and is not counted.
    w.docs.push({ ...w.docs[0], id: 903, subscriberId: null, locatorTeamId: 7, invoiceNumber: "JR-0044" });
    await saveOfficeDoc(w.deps, paidSam, { kind: "apartment_invoice", payload: leaseDoc({ number: "JR-0001" }) });
    expect(await officeNextInvoiceNumber(w.deps, paidJo)).toEqual({ number: "JR-0002" });
    expect(await officeNextInvoiceNumber(w.deps, paidSam)).toEqual({ number: "SO-0001" });
    const before = w.docs.length;
    expect(await refusal(() => saveOfficeDoc(w.deps, paidJo, { kind: "apartment_invoice", payload: leaseDoc({ number: "JR-0002", remitNote: "Routing 111000025 account 000123456789" }) }))).toBe("bad_request");
    expect(w.docs).toHaveLength(before);
    expect(JSON.stringify(w.docs)).not.toContain("111000025");
    const shut = subscriber(1, { brokerPayBy: "check", status: "canceled", periodEndsAt: inDays(-1) });
    expect(await refusal(() => officeNextInvoiceNumber(w.deps, shut))).toBe("closed");
    expect(await refusal(() => saveOfficeDoc(w.deps, shut, { kind: "lease_confirmation", payload: leaseDoc() }))).toBe("closed");
  });
});

describe("leases", () => {
  it("tracks a lease from signed to paid in their office, with no Follow Up Boss deal behind it", async () => {
    const w = world();
    const signed = await signOfficeLease(w.deps, jo, { clientName: "Ana Client", clientPhone: "512-555-0199", communityHandle: H(1), communityName: "Community A" });
    expect(signed).toMatchObject({ stage: "approved", communityHandle: H(1), mine: true, locatorName: null, followUpBoss: { inStep: true, stageName: null, problem: null } });
    expect(w.leases[0]).toMatchObject({ subscriberId: 1, locatorTeamId: SUBSCRIBER_TEAM_ID, communityId: 1, fubStatus: "pending", fubAttempts: 0, fubDealId: null });
    expect((await stepOfficeLease(w.deps, jo, { id: signed.id, step: "confirmation_sent", done: true })).stage).toBe("moved_in");
    expect((await updateOfficeLease(w.deps, jo, { id: signed.id, unit: "214B", moveInDate: "2027-01-15", rent: "1,800", commission: "1350.50" }))).toMatchObject({ stage: "ready_to_invoice", rentCents: 180000, commissionCents: 135050 });
    expect((await stepOfficeLease(w.deps, jo, { id: signed.id, step: "invoice_sent", done: true })).stage).toBe("invoice_out");
    expect(await stepOfficeLease(w.deps, jo, { id: signed.id, step: "paid", done: true })).toMatchObject({ stage: "paid", paidCents: 135050 });
    // One step back when it was tapped by mistake.
    expect(await stepOfficeLease(w.deps, jo, { id: signed.id, step: "paid", done: false })).toMatchObject({ stage: "invoice_out", paidCents: null });
    // Nothing ever marks it as in the brokerage's QuickBooks or touches a deal.
    expect(w.leases[0]).toMatchObject({ enteredInQbAt: null, fubDealId: null, fubStage: null, fubAttempts: 0 });
  });

  it("are theirs alone: not another subscriber's, not the team's", async () => {
    const w = world();
    const mine = await signOfficeLease(w.deps, jo, { clientName: "Ana Client", clientEmail: "ANA@example.com", communityName: "Somewhere Else" });
    expect(w.leases[0]).toMatchObject({ clientEmail: "ana@example.com", communityId: null });
    w.leases.push({ ...w.leases[0], id: 903, subscriberId: null, locatorTeamId: 7, clientName: "Team Client" });
    expect((await officeLeases(w.deps, jo)).map((lease) => lease.clientName)).toEqual(["Ana Client"]);
    expect(await officeLeases(w.deps, sam)).toEqual([]);
    for (const id of [mine.id, 903]) {
      expect(await refusal(() => updateOfficeLease(w.deps, sam, { id, rent: "1" }))).toBe("not_found");
      expect(await refusal(() => stepOfficeLease(w.deps, sam, { id, step: "paid", done: true }))).toBe("not_found");
    }
    expect(await refusal(() => stepOfficeLease(w.deps, jo, { id: 903, step: "paid", done: true }))).toBe("not_found");
    expect(w.leases.map((lease) => [lease.paidAt, lease.rentCents])).toEqual([[null, null], [null, null]]);
    expect(await refusal(() => signOfficeLease(w.deps, jo, { clientName: "No Contact", communityName: "Community A" }))).toBe("bad_request");
    // A move-in day coming up shows on their own dashboard only.
    await updateOfficeLease(w.deps, jo, { id: mine.id, moveInDate: "2026-12-30" });
    expect((await officeDashboard(w.deps, jo)).moves).toBe(1);
    expect((await officeDashboard(w.deps, sam)).moves).toBe(0);
  });

  it("\"this lease fell through\": kept and marked in their office only, locked until put back, never another agent's", async () => {
    const w = world();
    const mine = await signOfficeLease(w.deps, jo, { clientName: "Ana Client", clientPhone: "512-555-0199", communityName: "Community A", moveInDate: "2026-12-30" });
    expect((await officeDashboard(w.deps, jo)).moves).toBe(1);
    expect(await refusal(() => fellThroughOfficeLease(w.deps, sam, { id: mine.id, back: false }))).toBe("not_found");
    const fell = await fellThroughOfficeLease(w.deps, jo, { id: mine.id, back: false });
    expect(fell).toMatchObject({ stage: "approved", nextStep: null, cancelledByName: jo.name, followUpBoss: { inStep: true } });
    expect(fell.cancelledAt).not.toBeNull();
    // Out of the reminders; no deal, no Follow Up Boss call, nothing counted as an attempt.
    expect((await officeDashboard(w.deps, jo)).moves).toBe(0);
    expect(w.leases[0]).toMatchObject({ fubDealId: null, fubStage: null, fubAttempts: 0 });
    expect(await refusal(() => stepOfficeLease(w.deps, jo, { id: mine.id, step: "paid", done: true }))).toBe("bad_request");
    expect(await refusal(() => updateOfficeLease(w.deps, jo, { id: mine.id, rent: "1" }))).toBe("bad_request");
    expect(await refusal(() => fellThroughOfficeLease(w.deps, jo, { id: mine.id, back: false }))).toBe("bad_request");
    expect(await fellThroughOfficeLease(w.deps, jo, { id: mine.id, back: true })).toMatchObject({ cancelledAt: null, cancelledByName: null, stage: "approved" });
    expect((await officeDashboard(w.deps, jo)).moves).toBe(1);
    // A paid lease did not fall through.
    await stepOfficeLease(w.deps, jo, { id: mine.id, step: "paid", done: true });
    expect(await refusal(() => fellThroughOfficeLease(w.deps, jo, { id: mine.id, back: false }))).toBe("bad_request");
  });
});

describe("their leads go into their own Follow Up Boss", () => {
  const connected = subscriber(1, { crmKind: "follow_up_boss", crmKeyCipher: sealCrmKey(KEY, SECRET), crmKeyLast4: "wxyz" });
  const lead = { name: "Ana Maria Client", phone: "+15125550199", email: "ana@example.com", note: "Community A, San Antonio" };
  const recorder = (status = 200, body: unknown = { person: { id: 5512 } }) => {
    const calls: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];
    const fetcher = (async (url: string, init: RequestInit) => { calls.push({ url: String(url), auth: String((init.headers as Record<string, string>).Authorization), body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
    return { calls, fetcher };
  };
  const theirAuth = `Basic ${Buffer.from(`${KEY}:`).toString("base64")}`;

  it("sends with their key and never the site's", async () => {
    const before = process.env.FUB_API_KEY;
    process.env.FUB_API_KEY = "fka_theSitesOwnKeyMustNeverBeUsedHere";
    try {
      const r = recorder();
      expect(await sendSubscriberLead(connected, lead, { secret: SECRET, fetcher: r.fetcher, now: NOW })).toEqual({ status: "synced", personId: "5512" });
      expect(r.calls).toHaveLength(1);
      expect(r.calls[0].url).toBe("https://api.followupboss.com/v1/events");
      expect(r.calls[0].auth).toBe(theirAuth);
      expect(r.calls[0].body).toMatchObject({ source: "Lifestyle Design Locators", message: "Community A, San Antonio", person: { firstName: "Ana", lastName: "Maria Client", phones: [{ value: "+15125550199" }], tags: ["Apartment Search"] } });
      expect(JSON.stringify(r.calls)).not.toContain(Buffer.from("fka_theSitesOwnKeyMustNeverBeUsedHere:").toString("base64"));
    } finally { if (before === undefined) delete process.env.FUB_API_KEY; else process.env.FUB_API_KEY = before; }
  });

  it("sends nothing anywhere with no key, a key that no longer opens or a shut office", async () => {
    const r = recorder();
    expect(await sendSubscriberLead(jo, lead, { secret: SECRET, fetcher: r.fetcher, now: NOW })).toEqual({ status: "skipped" });
    expect(await sendSubscriberLead(connected, lead, { secret: "a-different-server-secret-entirely", fetcher: r.fetcher, now: NOW })).toEqual({ status: "skipped" });
    expect(await sendSubscriberLead({ ...connected, status: "canceled", periodEndsAt: inDays(-1) }, lead, { secret: SECRET, fetcher: r.fetcher, now: NOW })).toEqual({ status: "skipped" });
    expect(await sendSubscriberNote(jo, { personId: "55", subject: "Loved an apartment", body: "x" }, { secret: SECRET, fetcher: r.fetcher, now: NOW })).toEqual({ ok: false });
    expect(r.calls).toHaveLength(0);
  });

  it("says failed, with no more than the status number, when their Follow Up Boss refuses or is down", async () => {
    const refused = recorder(401, { errorMessage: "secret words from the other side" });
    expect(await sendSubscriberLead(connected, lead, { secret: SECRET, fetcher: refused.fetcher, now: NOW })).toEqual({ status: "failed", error: "Follow Up Boss answered 401" });
    const down = (async () => { throw new Error(`could not connect with ${KEY}`); }) as unknown as typeof fetch;
    expect(await sendSubscriberLead(connected, lead, { secret: SECRET, fetcher: down, now: NOW })).toEqual({ status: "failed", error: "Follow Up Boss could not be reached" });
  });

  it("puts a loved-apartment line on their own contact, with their key", async () => {
    const r = recorder(200, {});
    expect(await sendSubscriberNote(connected, { personId: "5512", subject: "Loved an apartment", body: "Ana tapped Love it" }, { secret: SECRET, fetcher: r.fetcher, now: NOW })).toEqual({ ok: true });
    expect(r.calls[0]).toMatchObject({ url: "https://api.followupboss.com/v1/notes", auth: theirAuth, body: { personId: 5512, subject: "Loved an apartment" } });
    expect(await sendSubscriberNote(connected, { personId: "not-a-number", subject: "x", body: "y" }, { secret: SECRET, fetcher: r.fetcher, now: NOW })).toEqual({ ok: false });
    expect(r.calls).toHaveLength(1);
  });
});

describe("the two sides stay apart in the code", () => {
  const team = readFileSync(new URL("./apartmentsRouter.ts", import.meta.url), "utf8");
  const officeRoutes = readFileSync(new URL("./apartmentsSubscriberOfficeRouter.ts", import.meta.url), "utf8");
  const leadsSource = readFileSync(new URL("./apartmentsSubscriberLeads.ts", import.meta.url), "utf8");
  const TABLES = [["apartmentClientLists", "lists"], ["apartmentInquiries", "leads"], ["apartmentLeadForms", "forms"], ["apartmentLeasingDocs", "docs"], ["apartmentLeases", "leases"]] as const;
  const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

  it("every read of lists, leads, forms, documents and leases on the team's side leaves subscribers' rows out", () => {
    const teamSide = team.slice(team.indexOf("  locator: router({"), team.indexOf("  admin: router({"));
    expect(teamSide.length).toBeGreaterThan(10_000);
    for (const [table, key] of TABLES) {
      const reads = count(teamSide, new RegExp(`\\.from\\(${table}\\)`, "g"));
      expect(reads).toBeGreaterThan(0);
      // One "team's rows only" clause for every read, so a new read without one fails here.
      expect([table, count(teamSide, new RegExp(`teamRows\\.${key}\\b`, "g"))]).toEqual([table, reads]);
    }
    for (const [table] of TABLES) expect(team).toMatch(new RegExp(`isNull\\(${table}\\.subscriberId\\)`));
    // The lease helpers above the routes too.
    const helpers = team.slice(team.indexOf("function leaseDeps"), team.indexOf("const moneyInput"));
    expect(count(helpers, /\.from\(apartmentLeases\)/g)).toBe(count(helpers, /teamRows\.leases\b/g));
  });

  it("the office routes never go through the team's door, its Follow Up Boss key or its pay", () => {
    for (const word of ["requireLocator", "isLiveDealSession", "searchFubPeople(", "sendToFub", "sendFubNote", "FUB_API_KEY", "toLocatorApartment", "apartmentCommissionHistory", "apartmentTeamLeads", "commitBulkCommissions", "liveLeaseFubApi", "syncLease", "openLease", "changeLease", "leaseFromDoc", "enteredInQb"]) expect(officeRoutes).not.toContain(word);
    expect(leadsSource).not.toContain("process.env");
    for (const word of ["sendToFub", "sendFubNote("]) expect(leadsSource).not.toContain(word);
    // Every office route starts by finding the signed-in subscriber.
    const routes = officeRoutes.slice(officeRoutes.indexOf("export const apartmentsOfficeRouter"));
    expect(count(routes, /publicProcedure/g)).toBe(count(routes, /await office\(ctx\.req, ctx\.res\)/g));
    expect(count(routes, /publicProcedure/g)).toBeGreaterThan(16);
  });

  it("a renter on an outside agent's list or form is that agent's: never sent into our Follow Up Boss", () => {
    const inquire = team.slice(team.indexOf("  inquire: publicProcedure"), team.indexOf("  /** Team only: everything below"));
    expect(inquire.indexOf("if (who.subscriber) {")).toBeGreaterThan(0);
    // The subscriber branch returns before the site's own send is reached.
    expect(inquire.indexOf("if (who.subscriber) {")).toBeLessThan(inquire.indexOf("await sendToFub("));
    expect(inquire.slice(inquire.indexOf("if (who.subscriber) {"), inquire.indexOf("await sendToFub(")).includes("return { ok: true as const")).toBe(true);
    const love = team.slice(team.indexOf("  love: publicProcedure"), team.indexOf("  inquire: publicProcedure"));
    expect(love).toContain("list.subscriberId !== null");
    expect(love).toContain("sendSubscriberNote(");
  });
});
