/**
 * Looks at /apartments/office (an outside agent's office) in a test browser. No server, no database, nothing sent.
 * The answers are not typed in by hand: they come from the real office rules (server/apartmentsSubscriberOffice.ts)
 * run over made-up rows kept in memory, so the page is checked against what the server would really say.
 * Run: npx vite --port 5199 &  then  npx tsx scripts/apartments-office-preview.mts <out dir>
 */
import { chromium } from "playwright";
import superjson from "superjson";
import type { ApartmentClientList, ApartmentCommunity, ApartmentInquiry, ApartmentLeadForm, ApartmentLease, ApartmentLeasingDoc, ApartmentSubscriber } from "../drizzle/schema";
import {
  OfficeError, createOfficeList, officeCatalog, officeDashboard, officeDocs, officeForms, officeLeads, officeLeases, officeLists, officeMe, officeNextInvoiceNumber, ownPayHistory, revokeOfficeList, saveOfficeDoc, saveOfficeForm, saveOwnPay, setOfficeFormActive, signOfficeLease, stepOfficeLease, updateOfficeLease, fellThroughOfficeLease,
  type OfficeDeps, type OfficeStore, type OwnPay,
} from "../server/apartmentsSubscriberOffice";

const out = process.argv[2] ?? ".";
const base = process.env.PREVIEW_URL ?? "http://localhost:5199";
const NOW = new Date();
const day = 24 * 60 * 60 * 1000;
const handle = (n: number) => n.toString(16).padStart(16, "0");

const sub = (overrides: Partial<ApartmentSubscriber> = {}) => ({
  id: 1, name: "Jo Rivers", email: "jo@example.com", phoneE164: "+15125550142", brokerageName: "Hill Country Homes & Very Long Brokerage Name Realty Group", brokerageLicense: "9001234", brokerName: "Dana Cole", brokerPhone: "512-555-0100",
  brokerEmail: "dana@hillcountryhomes.example", brokerAddressLine: "100 Main St, Suite 4", brokerCityLine: "Austin, TX 78701", status: "trialing", periodEndsAt: new Date(NOW.getTime() + 5 * day), pastDueSince: null, billingCustomerId: null,
  billingSubscriptionId: null, crmKind: "none", crmKeyCipher: null, crmKeyLast4: null, crmConnectedAt: null, licenseNumber: "712345", termsAgreedAt: NOW, trialStartedAt: NOW, billingEventAt: null, licenseState: "active", licenseCheckedAt: NOW, licenseNote: null, licenseHolderName: null, licenseExpiresOn: null, emailOptOutAt: null, emailToken: null, campaignPersonId: null, campaignTag: null, campaignSyncedAt: null, createdAt: NOW, updatedAt: NOW, ...overrides,
}) as ApartmentSubscriber;

const NAMES = ["The Arbors at Stone Oak", "Casa Bonita", "Medina Valley Flats", "Riverwalk Lofts on the Museum Reach Very Long Name", "Alamo Heights Terrace", "Creekside Villas", "Pearl District Residences", "Westover Hills Pointe", "Mission Trail Commons", "Cibolo Canyon Ranch", "Olmos Park Place", "Huebner Oaks"];
const communities = NAMES.map((name, index) => ({
  id: index + 1, handle: handle(index + 1), name, managementCompany: index % 2 ? "Greystar" : "Lincoln Property Company", address: `${1200 + index * 37} Example Pkwy`, city: "San Antonio", state: "TX", zip: "78258", market: "san-antonio",
  areaLabel: ["Stone Oak", "Downtown", "Medical Center"][index % 3], lat: null, lng: null, websiteUrl: null, phone: "210-555-0100", yearBuilt: 2008 + index, bedsMin: index % 3 === 0 ? 0 : 1, bedsMax: 3, rentMin: 980 + index * 55, rentMax: 2100 + index * 40,
  sqftMin: null, sqftMax: null, amenities: null, petPolicy: null, specials: index % 3 === 0 ? "Lease today and get 6 weeks free on select homes" : null, specialsUpdatedAt: null, acceptsBrokenLease: index === 2, acceptsEviction: false,
  acceptsLowCredit: index === 2, incomeRestricted: false, acceptsFelony: false, acceptsMisdemeanor: false, acceptsForeclosure: false, acceptsBankruptcy: false, secondChanceNotes: null, leasingContactName: "Lee Leasing",
  leasingContactEmail: "leasing@community.example", leasingContactPhone: "210-555-0177", commissionPercent: 100 + index, commissionEscortPercent: null, commissionFlat: null, commissionBonus: 200, commissionBasis: "market_rent",
  commissionNotes: "TEAM-ONLY-NOTE", commissionSetByTeamId: 7, commissionSetByName: "TEAM-SETTER", commissionSetAt: NOW, commissionConfirmed: true, paysLocators: "yes", commissionConfirmedOn: "2026-12-20", sourceKey: null, source: "bulk",
  sourceUrl: null, lastSyncAt: null, status: "live", createdAt: NOW, updatedAt: NOW,
})) as unknown as ApartmentCommunity[];

function memory() {
  const pay: Array<OwnPay & { subscriberId: number }> = [];
  const lists: ApartmentClientList[] = [];
  const forms: ApartmentLeadForm[] = [];
  const docs: ApartmentLeasingDoc[] = [];
  const leases: ApartmentLease[] = [];
  const leads = [{ id: 1, communityId: 2, floorplanId: null, locatorTeamId: null, subscriberId: 1, leadFormId: null, clientListId: null, name: "Riley Renter", phoneE164: "+12105550123", email: "riley@example.com", moveInDate: null, budget: 1500, beds: "2", areas: "Stone Oak", message: "Looking to move in March with one dog.", answers: null, consentText: null, sourceCode: null, fubStatus: "skipped", fubPersonId: null, fubAttempts: 0, fubError: null, createdAt: NOW }] as ApartmentInquiry[];
  let id = 10;
  const store: OfficeStore = {
    liveCommunities: async () => communities, communityByHandle: async (h) => communities.find((row) => row.handle === h) ?? null, communitiesByIds: async (ids) => communities.filter((row) => ids.includes(row.id)),
    extras: async () => ({ floorplans: new Map(), photos: new Map() }),
    payFor: async (s) => pay.filter((row) => row.subscriberId === s),
    savePay: async (s, c, values) => { const at = pay.findIndex((row) => row.subscriberId === s && row.communityId === c); const row = { subscriberId: s, communityId: c, ...values, updatedAt: new Date() }; if (at >= 0) pay[at] = row; else pay.push(row); },
    clearPay: async (s, c) => { const at = pay.findIndex((row) => row.subscriberId === s && row.communityId === c); if (at >= 0) pay.splice(at, 1); },
    insertList: async (values) => { lists.unshift({ ...values, id: ++id, loved: null, lastLovedAt: null, openedAt: null, openCount: 0, expiresAt: null, revokedAt: null, createdAt: new Date(), updatedAt: new Date() }); return id; },
    lists: async () => lists, list: async (n) => lists.find((row) => row.id === n) ?? null, revokeList: async (n, at) => { lists.find((row) => row.id === n)!.revokedAt = at; },
    leads: async () => leads,
    forms: async () => forms, form: async (n) => forms.find((row) => row.id === n) ?? null,
    insertForm: async (values) => { forms.unshift({ ...values, id: ++id, active: true, openCount: 0, submitCount: 0, createdAt: new Date(), updatedAt: new Date() }); return id; },
    updateForm: async (n, change) => { Object.assign(forms.find((row) => row.id === n)!, change); },
    docs: async () => docs, doc: async (n) => docs.find((row) => row.id === n) ?? null,
    insertDoc: async (values) => { docs.unshift({ sentTo: null, sentAt: null, ...values, id: ++id, createdAt: new Date() }); return id; },
    updateDoc: async (n, change) => { Object.assign(docs.find((row) => row.id === n)!, change); },
    leases: async () => leases, lease: async (n) => leases.find((row) => row.id === n) ?? null,
    insertLease: async (values) => { leases.unshift({ ...values, id: ++id, signedAt: new Date(), confirmationSentAt: null, invoiceSentAt: null, invoiceNumber: null, paidAt: null, paidCents: null, enteredInQbAt: null, enteredInQbByName: null, cancelledAt: null, cancelledByName: null, fubDealId: null, fubStage: null, fubStatus: "pending", fubError: null, fubAttempts: 0, fubSyncedAt: null, createdAt: new Date(), updatedAt: new Date() }); return id; },
    updateLease: async (n, change) => { Object.assign(leases.find((row) => row.id === n)!, change); },
  };
  return store;
}

const problems: string[] = [];
const note = (width: number, label: string, text: string) => problems.push(`${width} ${label}: ${text}`);

async function serve(page: import("playwright").Page, width: number, who: ApartmentSubscriber, teamPay: boolean, seen: Set<string>) {
  const deps: OfficeDeps = { store: memory(), teamPay: async () => teamPay };
  const answer = async (path: string, input: any): Promise<unknown> => {
    switch (path) {
      case "apartments.office.me": return officeMe(who);
      case "apartments.office.catalog": return officeCatalog(deps, who, input ?? {});
      case "apartments.office.office": return officeDashboard(deps, who);
      case "apartments.office.history": return ownPayHistory(deps, who, input.handle);
      case "apartments.office.setCommission": return saveOwnPay(deps, who, input);
      case "apartments.office.searchClients": return { people: [], scope: "none", note: "Connect your Follow Up Boss on your account page to search your clients here. Until then, type the client's details in." };
      case "apartments.office.createList": return createOfficeList(deps, who, input);
      case "apartments.office.lists": return officeLists(deps, who);
      case "apartments.office.revokeList": return revokeOfficeList(deps, who, input.id);
      case "apartments.office.inquiries": return officeLeads(deps, who);
      case "apartments.office.forms": return officeForms(deps, who);
      case "apartments.office.saveForm": return saveOfficeForm(deps, who, input);
      case "apartments.office.setFormActive": return setOfficeFormActive(deps, who, input);
      case "apartments.office.docs": return officeDocs(deps, who);
      case "apartments.office.saveDoc": return saveOfficeDoc(deps, who, input);
      case "apartments.office.nextInvoiceNumber": return officeNextInvoiceNumber(deps, who);
      case "apartments.office.leases": return officeLeases(deps, who);
      case "apartments.office.leaseSigned": return signOfficeLease(deps, who, input);
      case "apartments.office.updateLease": return updateOfficeLease(deps, who, input);
      case "apartments.office.leaseStep": return stepOfficeLease(deps, who, input);
      case "apartments.office.leaseFellThrough": return fellThroughOfficeLease(deps, who, { back: false, ...input });
      default: throw new Error(`no such route for a subscriber: ${path}`);
    }
  };
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const paths = url.pathname.replace(/^.*\/api\/trpc\//, "").split(",");
    const batch = url.searchParams.has("batch");
    const raw = route.request().method() === "GET" ? url.searchParams.get("input") : route.request().postData();
    const parsed = raw ? JSON.parse(raw) : {};
    const answers = [];
    for (let index = 0; index < paths.length; index += 1) {
      const path = paths[index];
      seen.add(path);
      const packed = batch ? parsed[index] : parsed;
      const input = packed && "json" in packed ? superjson.deserialize(packed) : undefined;
      try {
        const data = await answer(path, input);
        const text = JSON.stringify(data);
        if (!teamPay && /TEAM-ONLY-NOTE|TEAM-SETTER/.test(text)) note(width, path, "the team's pay went out with the switch off");
        if (/TEAM-SETTER/.test(text)) note(width, path, "who on the team set the pay went out");
        answers.push({ result: { data: superjson.serialize(data) } });
      } catch (error) {
        const code = error instanceof OfficeError ? ({ closed: "FORBIDDEN", not_found: "NOT_FOUND", bad_request: "BAD_REQUEST" } as const)[error.kind] : "NOT_FOUND";
        if (!(error instanceof OfficeError)) note(width, path, (error as Error).message);
        answers.push({ error: superjson.serialize({ message: (error as Error).message, code: -32000, data: { code, httpStatus: 400, path } }) });
      }
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(batch ? answers : answers[0]) });
  });
}

for (const width of [1440, 1024, 390]) {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const seen = new Set<string>();
  page.on("pageerror", (error) => note(width, "page error", error.message));
  // 1024 runs with the owner's switch on, so both ways of showing pay are looked at.
  const teamPay = width === 1024;
  await serve(page, width, sub(), teamPay, seen);
  const shot = async (label: string) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) note(width, label, `page is ${wide}px wider than the screen`);
    await page.screenshot({ path: `${out}/office-${width}-${label}.png`, fullPage: false });
  };
  const absent = async (label: string, selector: string) => { if (await page.locator(selector).count()) note(width, label, `should not be on a subscriber's screen: ${selector}`); };
  const text = async () => (await page.locator("body").innerText());

  await page.goto(`${base}/apartments/office`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-office-hello="subscriber"]');
  await page.waitForSelector(width >= 1024 ? "[data-locator-row]" : "[data-locator-card]");
  await shot("home");
  const tabs = await page.locator('[role="tab"]').allInnerTexts();
  if (tabs.join(",") !== "Communities,Tools,Leases,Lists,Leads,Forms") note(width, "tabs", `got ${tabs.join(",")}`);
  await absent("home", '[data-locator-link="true"]'); await absent("home", '[data-embed-code="true"]'); await absent("home", "[data-office-scope]"); await absent("home", "[data-free-movers]");
  if (/\bEdit\b|Add\b.*community|Load pay|Books|Whole team/.test((await page.locator("section").first().innerText()))) note(width, "home", "a team-only control is showing");
  const home = await text();
  if (!teamPay && /10\d%|\$200/.test(home)) note(width, "home", "a pay number shows with the switch off");
  if (teamPay && !/111%/.test(home)) note(width, "home", "the team's pay should show with the switch on");

  // Their own pay on one community.
  if (width >= 1024) await page.locator("[data-locator-row]").first().getByRole("button", { name: "Pay" }).click(); else await page.locator("[data-locator-card]").first().getByRole("button", { name: "Pay" }).click();
  await page.waitForSelector('[data-own-pay-note="true"]');
  await absent("pay sheet", '[data-report-pay-open="true"]');
  await page.fill("#pay-percent", "85"); await page.fill("#pay-bonus", "150");
  await shot("my-pay");
  await page.getByRole("button", { name: "Save pay" }).click();
  await page.waitForSelector('[data-own-pay-note="true"]', { state: "detached" });
  await page.waitForFunction(() => /85%/.test(document.body.innerText));

  // Tick two, send a list.
  if (width >= 1024) { for (const index of [0, 1]) await page.locator("[data-locator-row] input[type=checkbox]").nth(index).check(); }
  else { for (const index of [0, 1]) await page.locator("[data-locator-card]").nth(index).getByRole("button", { name: "Pick" }).click(); }
  await page.getByRole("button", { name: /Send 2 to a client/ }).click();
  await page.waitForSelector("#list-client-name, [id^=list-client]");
  await page.locator("[id^=list-client] input, input[id^=list-client]").first().fill("Ana Client");
  await page.keyboard.press("Tab");
  await shot("send-list");
  await page.getByRole("button", { name: "Make the list" }).click();
  await page.waitForSelector('[data-list-ready="true"]', { timeout: 8000 }).catch(async () => { note(width, "send list", `the list was not made: ${(await text()).slice(-400)}`); });
  const ready = await text();
  if (/Lifestyle Design Realty/.test(ready)) note(width, "send list", "the text to their client names our brokerage");
  if (!/Jo with Hill Country Homes/.test(ready)) note(width, "send list", "the text to their client should be from them and their brokerage");
  await shot("list-ready");
  await page.keyboard.press("Escape");
  await page.locator('[aria-label="Close"], button:has-text("Close")').first().click({ timeout: 2000 }).catch(() => undefined);

  for (const [tab, selector] of [["Lists", '[data-lists="true"]'], ["Leads", '[data-leads="true"]']] as const) {
    await page.getByRole("tab", { name: tab }).click();
    await page.waitForSelector(selector);
    await shot(tab.toLowerCase());
  }
  if (!/Only here: not in your Follow Up Boss/.test(await text())) note(width, "leads", "a lead that went nowhere should say so");
  await page.getByRole("tab", { name: "Forms" }).click();
  await page.waitForFunction(() => /form/i.test(document.body.innerText));
  await shot("forms");

  // Leases: signed, moved in, details, invoiced, paid. Kept in their office; no Follow Up Boss line, no team-only button.
  await page.getByRole("tab", { name: "Leases" }).click();
  await page.waitForSelector('[data-leases-empty="true"]');
  await page.click('[data-lease-add="true"]');
  await page.waitForSelector('[data-lease-signed-form="true"]');
  await page.locator("[id^=lease-client] input, input[id^=lease-client]").first().fill("Ana Client");
  await page.keyboard.press("Tab");
  const phone = page.locator('[data-lease-signed-form="true"] input[type=tel]').first();
  if (await phone.count()) await phone.fill("512-555-0199"); else note(width, "leases", "no phone box on the signed sheet");
  await page.fill("#lease-community", "Casa Bonita");
  await page.getByRole("button", { name: "Save the lease" }).click();
  await page.waitForSelector('[data-lease-stage="approved"]', { timeout: 8000 }).catch(async () => note(width, "leases", `the lease did not save: ${(await text()).slice(-300)}`));
  await shot("lease-signed");
  // "This lease fell through": asks once on the page, moves the lease under its own heading, and "Put it back" undoes it.
  await page.click('[data-lease-fell="true"]');
  await page.waitForSelector('[data-lease-fell-sheet="true"]');
  await shot("lease-fell-ask");
  await page.click('[data-lease-fell-yes="true"]');
  await page.waitForSelector('[data-lease-show="fell"]', { timeout: 8000 }).catch(async () => note(width, "leases", `fell through did not save: ${(await text()).slice(-300)}`));
  await page.click('[data-lease-show="fell"]');
  await page.waitForSelector('[data-lease-stage="fell_through"]');
  if (await page.locator('[data-money="owed"]').count() && !/\$0/.test(await page.locator('[data-money="owed"]').innerText())) note(width, "leases", "a lease that fell through is still in the money board");
  if (/Follow Up Boss/.test(await page.locator('[data-lease-stage="fell_through"]').innerText())) note(width, "leases", "an outside agent's fell-through card names Follow Up Boss");
  await shot("lease-fell");
  await page.click('[data-lease-back="true"]');
  await page.waitForSelector('[data-lease-stage="approved"]', { timeout: 8000 }).catch(async () => note(width, "leases", "put it back did not bring the lease back"));
  await page.click('[data-lease-step="moved-in"]');
  await page.waitForSelector('[data-lease-stage="moved_in"]');
  await page.getByRole("button", { name: "Fill in the details" }).click();
  await page.locator('input[type=date]').last().fill("2027-01-15");
  for (const [label, value] of [["rent", "1800"], ["commission", "1350"]] as const) await page.locator(`input[id*=${label}]`).last().fill(value);
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.waitForSelector('[data-lease-stage="ready_to_invoice"]', { timeout: 8000 }).catch(async () => note(width, "leases", `details did not move it on: ${(await text()).slice(-300)}`));
  await page.click('[data-lease-step="invoiced"]');
  await page.waitForSelector('[data-lease-stage="invoice_out"]');
  await shot("lease-owed");
  const leasesText = await text();
  if (/Follow Up Boss|Entered in QB|Report this pay|Whole team|Lease confirmation|Invoice it/.test(leasesText.slice(leasesText.indexOf("Client signed a lease")))) note(width, "leases", "a team-only line or button is on a subscriber's lease");
  if (!/\$1,350/.test(leasesText)) note(width, "leases", "the money board should show what they are owed");

  // Tools: the guest card only (how their brokerage is paid is not filled in yet), printed for their brokerage.
  await page.getByRole("tab", { name: "Tools" }).click();
  await page.waitForSelector('[data-leasing-tools="picker"]');
  const kinds = await page.locator("[data-leasing-kind]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-leasing-kind")));
  if (kinds.join(",") !== "guest_card") note(width, "tools", `got ${kinds.join(",")}`);
  if (!(await page.locator('[data-leasing-subscriber-note="guest-card-only"]').count())) note(width, "tools", "should say how to open the lease confirmation and the invoices");
  await shot("tools");
  await page.click('[data-leasing-kind="guest_card"]');
  await page.waitForSelector('[data-leasing-tools="guest_card"]');
  await page.locator("[id^=lt-client] input, input[id^=lt-client]").first().fill("Ana Client");
  await page.fill("#lt-gc-community", "Casa Bonita");
  await page.getByRole("button", { name: "Preview and send" }).click();
  await page.waitForSelector('[data-leasing-doc="guest_card"]');
  const card = await page.locator('[data-leasing-doc="guest_card"]').first().innerText();
  if (/LIFESTYLE DESIGN|Lifestyle Design|LDR|PO Box|EIN/i.test(card)) note(width, "guest card", "our brokerage is on their guest card");
  for (const must of ["HILL COUNTRY HOMES", "TX Licensed Brokerage #9001234", "Broker: Dana Cole", "client of Hill Country Homes"]) if (!card.includes(must)) note(width, "guest card", `missing: ${must}`);
  await shot("guest-card");

  const strays = [...seen].filter((path) => !path.startsWith("apartments.office."));
  if (strays.length) note(width, "routes", `the page asked for something outside the subscriber's own routes: ${strays.join(", ")}`);
  await browser.close();
}

// "How my brokerage is paid" is filled in: the lease confirmation and both invoices open, printed for THEIR brokerage.
for (const width of [1440, 1024, 390]) {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const seen = new Set<string>();
  page.on("pageerror", (error) => note(width, "page error", error.message));
  await serve(page, width, sub({ brokerLegalName: "Hill Country Homes Realty Group, LLC", brokerTaxId: "12-3456789", brokerPayBy: "check", brokerPayNote: "Reference the invoice number in the memo." }), false, seen);
  const shot = async (label: string) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) note(width, label, `page is ${wide}px wider than the screen`);
    await page.screenshot({ path: `${out}/office-${width}-${label}.png`, fullPage: false });
  };
  const OURS = /lifestyle design|LDR|steven|van orden|26031|99-1495874|512-921-1502|939-8880|zelle|\bACH\b|W-9|FUB|Follow Up Boss/i;
  const printed = async (kind: string, label: string, musts: string[], keep = false) => {
    await page.getByRole("button", { name: "Preview and send" }).click();
    await page.waitForSelector(`[data-leasing-doc="${kind}"]`);
    const doc = page.locator(`[data-leasing-doc="${kind}"]`).first();
    const words = await doc.innerText();
    if (OURS.test(words)) note(width, label, `our brokerage is on their document: ${OURS.exec(words)?.[0]}`);
    for (const must of musts) if (!words.includes(must)) note(width, label, `missing: ${must}`);
    const spill = await doc.evaluate((node) => node.scrollWidth - node.clientWidth);
    if (spill > 1) note(width, label, `the document is ${spill}px wider than its paper`);
    const blockers = await page.locator("[data-leasing-blockers]").count() ? await page.locator("[data-leasing-blockers]").innerText() : "";
    if (blockers) note(width, label, `stopped by: ${blockers.replace(/\n/g, " | ")}`);
    const mail = await page.locator('[data-leasing-email="true"]').isDisabled();
    if (mail) note(width, label, "the Email button is off");
    await shot(label);
    // The sheet scrolls; look at the foot of the document too.
    await doc.evaluate((node) => node.scrollIntoView({ block: "end" }));
    await shot(`${label}-foot`);
    if (keep) { await page.getByRole("button", { name: "Copy text" }).click(); await page.waitForTimeout(400); }
    await page.locator('[aria-label="Close"], button:has-text("Close")').first().click({ timeout: 2000 }).catch(() => page.keyboard.press("Escape"));
    await page.waitForSelector(`[data-leasing-doc="${kind}"]`, { state: "hidden", timeout: 3000 }).catch(() => undefined);
  };

  await page.goto(`${base}/apartments/office`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-office-hello="subscriber"]');
  await page.getByRole("tab", { name: "Tools" }).click();
  await page.waitForSelector('[data-leasing-tools="picker"]');
  const kinds = await page.locator("[data-leasing-kind]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-leasing-kind")));
  if (kinds.join(",") !== "guest_card,lease_confirmation,apartment_invoice,listing_invoice") note(width, "tools (all four)", `got ${kinds.join(",")}`);
  const picker = await page.locator('[data-leasing-tools="picker"]').innerText();
  if (OURS.test(picker) || /QuickBooks/.test(picker)) note(width, "tools (all four)", "the picker speaks of our brokerage or our books");
  await shot("tools-all-four");

  await page.click('[data-leasing-kind="lease_confirmation"]');
  await page.waitForSelector('[data-leasing-tools="lease_confirmation"]');
  await page.locator("[id^=lt-client] input, input[id^=lt-client]").first().fill("Ana Client");
  await page.fill("#lt-lc-community", "Casa Bonita"); await page.fill("#lt-lc-mgmt", "Greystar"); await page.fill("#lt-lc-movein", "2027-01-15"); await page.fill("#lt-lc-unit", "214B");
  await page.fill("#lt-lc-rent", "1800"); await page.fill("#lt-lc-term", "12"); await page.fill("#lt-lc-percent", "75"); await page.click('[data-leasing-calc="true"]');
  await shot("lease-confirmation-form");
  await printed("lease_confirmation", "lease-confirmation", ["HILL COUNTRY HOMES", "100 Main St, Suite 4 • Austin, TX 78701", "referral commission agreement with Hill Country Homes & Very Long Brokerage Name Realty Group.", "Hill Country Homes Realty Group, LLC • EIN 12-3456789 • TX Brokerage License #9001234 • Agent: Jo Rivers", "$1,350.00"]);

  await page.getByRole("button", { name: "Invoice it" }).click();
  await page.waitForSelector('[data-leasing-tools="apartment_invoice"]');
  await page.waitForFunction(() => (document.querySelector("#lt-inv-number") as HTMLInputElement | null)?.value === "JR-0001", undefined, { timeout: 5000 }).catch(async () => note(width, "invoice", `the number should be JR-0001, got "${await page.inputValue("#lt-inv-number")}"`));
  if (await page.locator("#lt-inv-fub, #lt-inv-steven").count()) note(width, "invoice", "Steven's stops are on an outside agent's invoice");
  if ((await page.inputValue("#lt-inv-pay")) !== "check") note(width, "invoice", "the invoice should start on the way they said they are paid (check)");
  const options = await page.locator("#lt-inv-pay option").allInnerTexts();
  if (OURS.test(options.join(" ")) || options.length !== 4) note(width, "invoice", `pay choices: ${options.join(" / ")}`);
  await page.check("#lt-inv-first");
  await page.waitForSelector('[data-leasing-vendor="true"]');
  if (OURS.test(await page.locator('[data-leasing-vendor="true"]').innerText())) note(width, "invoice", "the vendor box speaks of our brokerage");
  if (await page.locator("#lt-inv-steven").count()) note(width, "invoice", "the Steven tick shows on the first invoice");
  await page.selectOption("#lt-inv-portal", "Rent Cafe");
  await page.check("#lt-inv-cert");
  await shot("invoice-form");
  await printed("apartment_invoice", "invoice", ["HILL COUNTRY HOMES", "JR-0001", "Checks payable to Hill Country Homes Realty Group, LLC", "100 Main St, Suite 4, Austin, TX 78701", "Reference the invoice number in the memo.", "invite or approve Hill Country Homes & Very Long Brokerage Name Realty Group in Rent Cafe. Contact Dana Cole at 512-555-0100.", "EIN 12-3456789 • TX Brokerage License #9001234 • Jo Rivers"], true);
  // An account number typed into the notes stops the document.
  await page.fill("#lt-inv-note", "Routing 111000025 account 000123456789");
  await page.getByRole("button", { name: "Preview and send" }).click();
  await page.waitForSelector("[data-leasing-blockers]");
  if (!/Account and routing numbers do not go on this site/.test(await page.locator("[data-leasing-blockers]").innerText())) note(width, "invoice", "an account number in the notes should stop it");
  if (!(await page.locator('[data-leasing-email="true"]').isDisabled())) note(width, "invoice", "Email should be off with an account number in the notes");
  await shot("invoice-account-number-stopped");
  await page.locator('[aria-label="Close"], button:has-text("Close")').first().click({ timeout: 2000 }).catch(() => page.keyboard.press("Escape"));

  await page.getByRole("button", { name: "All tools" }).click();
  await page.waitForSelector('[data-leasing-tools="picker"]');
  const savedKinds = await page.locator("[data-leasing-saved] li").allInnerTexts();
  if (!savedKinds.some((line) => /JR-0001/.test(line))) note(width, "saved", `the invoice should be in Saved: ${savedKinds.join(" | ")}`);
  await page.click('[data-leasing-kind="listing_invoice"]');
  await page.waitForSelector('[data-leasing-tools="listing_invoice"]');
  await page.fill("#lt-ll-owner", "Pat Owner"); await page.fill("#lt-ll-number", "7"); await page.fill("#lt-ll-address", "136 Caterpillar"); await page.fill("#lt-ll-amount", "1725");
  if (await page.locator("#lt-ll-zelle").count()) note(width, "listing invoice", "a Zelle tick is on an outside agent's listing invoice");
  const form = await page.locator('[data-leasing-tools="listing_invoice"]').innerText();
  const note_ = await page.locator('textarea[aria-label="Note to customer"]').inputValue();
  if (OURS.test(form) || OURS.test(note_)) note(width, "listing invoice", "the form speaks of our brokerage");
  await page.check("#lt-ll-ach");
  await shot("listing-invoice-form");
  await printed("listing_invoice", "listing-invoice", ["Hill Country Homes Realty Group, LLC", "100 Main St, Suite 4", "dana@hillcountryhomes.example", "Checks payable to Hill Country Homes Realty Group, LLC • 100 Main St, Suite 4, Austin, TX 78701", "For other ways to pay, contact Dana Cole", "$1,725.00"]);

  // The Leases tab offers the documents beside the steps; the steps stay theirs to tap.
  await page.getByRole("tab", { name: "Leases" }).click();
  await page.click('[data-lease-add="true"]');
  await page.waitForSelector('[data-lease-signed-form="true"]');
  await page.locator("[id^=lease-client] input, input[id^=lease-client]").first().fill("Ana Client");
  await page.keyboard.press("Tab");
  await page.locator('[data-lease-signed-form="true"] input[type=tel]').first().fill("512-555-0199");
  await page.fill("#lease-community", "Casa Bonita");
  await page.getByRole("button", { name: "Save the lease" }).click();
  await page.waitForSelector('[data-lease-stage="approved"]');
  if (!(await page.locator('[data-lease-tool="lease_confirmation"]').count()) || !(await page.locator('[data-lease-step="moved-in"]').count())) note(width, "leases (documents open)", "both the step and the lease confirmation button should show");
  await shot("lease-with-documents");
  await page.click('[data-lease-tool="lease_confirmation"]');
  await page.waitForSelector('[data-leasing-tools="lease_confirmation"]');
  if ((await page.inputValue("#lt-lc-community")) !== "Casa Bonita") note(width, "leases (documents open)", "the lease confirmation should open with the lease's community");

  const strays = [...seen].filter((path) => !path.startsWith("apartments.office."));
  if (strays.length) note(width, "routes (documents)", `the page asked for something outside the subscriber's own routes: ${strays.join(", ")}`);
  await browser.close();
}

// A shut office, a brokerage not filled in, and nobody signed in.
{
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => note(390, "page error", error.message));
  await serve(page, 390, sub({ status: "canceled", periodEndsAt: new Date(NOW.getTime() - day) }), false, new Set());
  await page.goto(`${base}/apartments/office`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-office-account="true"]');
  if (!/Your office is not open/.test(await page.locator("body").innerText())) note(390, "shut office", "should say the office is not open");
  if (await page.locator("[data-locator-card], [data-locator-row]").count()) note(390, "shut office", "communities are showing");
  await page.screenshot({ path: `${out}/office-390-shut.png` });
  await page.unrouteAll();
  await serve(page, 390, sub({ brokerName: null }), false, new Set());
  await page.goto(`${base}/apartments/office`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-office-hello="subscriber"]');
  await page.getByRole("tab", { name: "Tools" }).click();
  await page.waitForSelector('[data-leasing-tools="needs-brokerage"]');
  await page.screenshot({ path: `${out}/office-390-needs-brokerage.png` });
  await browser.close();
}
console.log(problems.length ? `PROBLEMS\n${problems.join("\n")}` : "OK: no page errors, nothing wider than the screen, nothing of the team's on a subscriber's screen");
