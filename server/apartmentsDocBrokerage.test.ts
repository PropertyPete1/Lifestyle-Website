import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_NUMBER_MESSAGE, LDR_DOCUMENTS, LDR_GUEST_CARD, LEASING_KIND_HELP_OUTSIDE, apartmentInvoiceText, blankApartmentInvoice, blankLeaseConfirmation, blankListingInvoice, guestCardText, blankGuestCard, holdsAccountNumber,
  leaseConfirmationText, leasingBlockers, leasingSubject, listingInvoiceText, listingPaymentLines, nextInvoiceNumber, remitLines, vendorNote, type ApartmentInvoiceFields, type LeaseConfirmationFields,
} from "../shared/apartmentsLeasing";
import {
  blankBrokerBilling, brokerBillingFromRow, brokerBillingProblems, brokerBillingRefusals, cleanBrokerBilling, documentBrokerage, tidyTaxId, type BrokerBilling, type BrokerProfile,
} from "../shared/apartmentsSubscription";
import { saveBrokerBilling, type SubscriberStore } from "./apartmentsSubscribers";
import { teamDocCases } from "./fixtures/apartmentsTeamDocCases";

/* Made-up brokerages, agents and clients only. */
const profile: BrokerProfile = { brokerageName: "Hill Country Homes", brokerageLicense: "9001234", brokerName: "Dana Broker", brokerPhone: "512-555-0100", brokerEmail: "dana@hillcountryhomes.example", addressLine: "100 Main St", cityLine: "Austin, TX 78701" };
const billing: BrokerBilling = { legalName: "Hill Country Homes, LLC", taxId: "12-3456789", payBy: "check", payNote: "Reference the invoice number in the memo." };
const agent = { name: "Jo Rivers", email: "jo@example.com", phone: "512-555-0101" };
const client = { id: null, name: "Ana Client", email: "ana@example.com", phone: "512-555-0199" };
const today = "2026-12-24";
const lease: LeaseConfirmationFields = { ...blankLeaseConfirmation, community: "Elm Row", management: "Greystar", managerName: "Pat Lee", billingAddress: "1 Elm Row\nSan Antonio TX 78205", moveIn: "2027-01-15", unit: "214B", rent: "1800", ner: "1650", term: "12", percent: "75", amount: "1350" };
const invoice = (over: Partial<ApartmentInvoiceFields> = {}): ApartmentInvoiceFields => ({ ...blankApartmentInvoice(today), number: "JR-0001", ...over });
/** Anything of Lifestyle Design Realty's that must never print on an outside agent's document. */
const OURS = /lifestyle|LDR|steven|van orden|26031|78755|99-1495874|512-921-1502|939-8880|zelle|\bACH\b|W-9|bank/i;

describe("the team's documents", () => {
  it("print exactly what they printed before they could carry another brokerage", () => {
    const before = JSON.parse(readFileSync(new URL("./fixtures/apartmentsTeamDocs.json", import.meta.url), "utf8"));
    expect(teamDocCases()).toEqual(before);
  });

  it("are the same whether our brokerage is passed in or left out", () => {
    expect(leaseConfirmationText(agent, client, lease, today, LDR_DOCUMENTS)).toBe(leaseConfirmationText(agent, client, lease, today));
    expect(apartmentInvoiceText(agent, client, lease, invoice({ payMethod: "zelle", firstInvoice: true }), LDR_DOCUMENTS)).toBe(apartmentInvoiceText(agent, client, lease, invoice({ payMethod: "zelle", firstInvoice: true })));
    expect(listingInvoiceText(blankListingInvoice(today), LDR_DOCUMENTS)).toBe(listingInvoiceText(blankListingInvoice(today)));
    expect(guestCardText(agent, client, blankGuestCard, today, LDR_DOCUMENTS)).toBe(guestCardText(agent, client, blankGuestCard, today, LDR_GUEST_CARD));
    expect(LDR_DOCUMENTS.payMethods.map((method) => method.key)).toEqual(["ach", "zelle", "check", "portal"]);
  });
});

describe("an outside agent's documents", () => {
  const theirs = documentBrokerage(profile, billing);
  const texts = () => ({
    confirmation: leaseConfirmationText(agent, client, lease, today, theirs),
    confirmationBlank: leaseConfirmationText(agent, client, { ...blankLeaseConfirmation, community: "Elm Row" }, today, theirs),
    ...Object.fromEntries(theirs.payMethods.map((method) => [`invoice_${method.key}`, apartmentInvoiceText(agent, client, lease, invoice({ payMethod: method.key, firstInvoice: true, portal: "Rent Cafe" }), theirs)])),
    // A method only our brokerage offers, sent by hand: nothing of ours may print.
    invoiceZelle: apartmentInvoiceText(agent, client, lease, invoice({ payMethod: "zelle" }), theirs),
    invoiceAch: apartmentInvoiceText(agent, client, lease, invoice({ payMethod: "ach" }), theirs),
    listing: listingInvoiceText({ ...blankListingInvoice(today, theirs), ownerName: "Pat Owner", number: "7", address: "136 Caterpillar", amount: "1725", zelle: true, ach: true, poBox: true }, theirs),
  });

  it("never carry our name, address, tax number, phone, Zelle, ACH or Steven's steps", () => {
    for (const [name, text] of Object.entries(texts())) expect(text, name).not.toMatch(OURS);
    for (const value of [theirs.vendorAction, theirs.vendorNote, theirs.listingNote, ...theirs.payMethods.flatMap((method) => [method.label, ...method.remit]), ...theirs.listingPay.flatMap((entry) => [entry.label, entry.line]), ...Object.values(LEASING_KIND_HELP_OUTSIDE)]) expect(value).not.toMatch(OURS);
    expect(leasingSubject("lease_confirmation", { clientName: "Ana Client", community: "Elm Row", brokerage: theirs.name })).toBe("Lease Confirmation: Ana Client at Elm Row (Hill Country Homes)");
    expect(leasingSubject("apartment_invoice", { clientName: "Ana Client", community: "Elm Row", number: "JR-0001", brokerage: theirs.name })).toBe("Invoice JR-0001: Elm Row, Ana Client (Hill Country Homes)");
    expect(leasingSubject("listing_invoice", { clientName: "", number: "7", address: "136 Caterpillar", brokerage: theirs.name, legalName: theirs.legalName })).toBe("Invoice 7: 136 Caterpillar (Hill Country Homes, LLC)");
  });

  it("carry their own brokerage: letterhead, legal name, license, tax number and broker", () => {
    const all = texts();
    expect(all.confirmation.startsWith("HILL COUNTRY HOMES\n100 Main St • Austin, TX 78701\n512-555-0100 • dana@hillcountryhomes.example")).toBe(true);
    expect(all.confirmation).toContain("acknowledges the referral commission agreement with Hill Country Homes.");
    expect(all.confirmation).toContain("Hill Country Homes, LLC • EIN 12-3456789 • TX Brokerage License #9001234 • Agent: Jo Rivers");
    expect(all.invoice_check).toContain("REMIT TO\nChecks payable to Hill Country Homes, LLC\n100 Main St, Austin, TX 78701\nReference the invoice number in the memo.");
    expect(all.invoice_portal).toContain("REMIT TO\nPayment to be processed through the community vendor portal.");
    expect(all.invoice_broker).toContain("REMIT TO\nFor payment instructions, contact Dana Broker at 512-555-0100 or dana@hillcountryhomes.example.");
    expect(all.invoice_check).toContain("Vendor Credentialing Note\nHill Country Homes needs to be approved as a vendor. The GM or AM at this community can invite or approve Hill Country Homes in Rent Cafe. Contact Dana Broker at 512-555-0100.");
    expect(all.invoiceZelle).not.toContain("REMIT TO");
    expect(all.listing).toContain("INVOICE\nHill Country Homes, LLC\n100 Main St\nAustin, TX 78701\ndana@hillcountryhomes.example\n512-555-0100");
    expect(all.listing).toContain("Checks payable to Hill Country Homes, LLC • 100 Main St, Austin, TX 78701\nFor other ways to pay, contact Dana Broker");
    expect(all.listing.endsWith("Hill Country Homes, LLC • EIN 12-3456789 • 100 Main St, Austin, TX 78701")).toBe(true);
    expect(theirs.listingMark).toBeNull();
    expect(theirs.ours).toBe(false);
  });

  it("leave the tax number and the legal name out when none was given, and start on the way they said they are paid", () => {
    const plain = documentBrokerage(profile, { ...blankBrokerBilling, payBy: "broker" });
    expect(plain.docFooter).toBe("Hill Country Homes • TX Brokerage License #9001234");
    expect(plain.legalName).toBe("Hill Country Homes");
    expect(plain.payMethods.map((method) => method.key)).toEqual(["broker", "check", "portal"]);
    expect(theirs.payMethods.map((method) => method.key)).toEqual(["check", "portal", "broker"]);
    expect(documentBrokerage(profile, { ...billing, payBy: "portal" }).payMethods[0].key).toBe("portal");
    expect(listingPaymentLines({ zelle: true, ach: false, poBox: false }, theirs)).toEqual([]);
    expect(remitLines({ payMethod: "zelle", remitNote: "" }, theirs)).toEqual([]);
    expect(vendorNote({ firstInvoice: true, portal: "" }, theirs)).toContain("in their vendor portal.");
  });

  it("keep only the accuracy tick of the stops on the invoice, and number invoices with the agent's own initials", () => {
    const base = { agent, client, confirmation: lease };
    expect(leasingBlockers("apartment_invoice", { ...base, invoice: invoice({ firstInvoice: true }) }, theirs)).toEqual(["Certify that all information is accurate before emailing."]);
    expect(leasingBlockers("apartment_invoice", { ...base, invoice: invoice({ firstInvoice: true, certified: true }) }, theirs)).toEqual([]);
    // Ours still stops for Steven and the deal room.
    expect(leasingBlockers("apartment_invoice", { ...base, invoice: invoice({ firstInvoice: true, certified: true }) })).toEqual(["Notify Steven before emailing this invoice.", "Confirm the lease doc is in the FUB deal room first."]);
    expect(nextInvoiceNumber("Jo Rivers", [], theirs.invoiceLead)).toBe("JR-0001");
    expect(nextInvoiceNumber("Jo Rivers", ["JR-0001", "jr-0004", "LDR-JR-0009", "JRX-0020", null], theirs.invoiceLead)).toBe("JR-0005");
  });

  it("stop a document that has an account number typed into its notes", () => {
    expect(["Routing 111000025", "acct 0012 3456 789", "1234-5678-90"].map(holdsAccountNumber)).toEqual([true, true, true]);
    expect(["Reference invoice JR-0004 in the memo.", "Net 30. Suite 200, floor 3.", "", "ZIP 78701"].map(holdsAccountNumber)).toEqual([false, false, false, false]);
    expect(leasingBlockers("apartment_invoice", { agent, client, confirmation: lease, invoice: invoice({ certified: true, remitNote: "Wire to 111000025" }) }, theirs)).toEqual([ACCOUNT_NUMBER_MESSAGE]);
    expect(leasingBlockers("listing_invoice", { agent, client, listing: { ...blankListingInvoice(today, theirs), ownerName: "Pat", number: "7", address: "136 Caterpillar", amount: "1725", note: "Account 000123456789" } }, theirs)).toEqual([ACCOUNT_NUMBER_MESSAGE]);
  });
});

describe("how an outside agent's brokerage is paid", () => {
  it("reads an EIN and nothing else as a tax number", () => {
    expect(["12-3456789", "123456789", " EIN 12-3456789 ", "ein: 123456789"].map(tidyTaxId)).toEqual(["12-3456789", "12-3456789", "12-3456789", "12-3456789"]);
    // The shape of a Social Security number, letters, too short, too long.
    expect(["123-45-6789", "12-34567", "1234567890", "none", ""].map(tidyTaxId)).toEqual(["", "", "", "", ""]);
  });

  it("refuses a number that is not an EIN and any line holding an account number; needs the way they are paid", () => {
    expect(brokerBillingProblems(billing)).toEqual([]);
    expect(brokerBillingProblems(blankBrokerBilling)).toEqual(["Pick how your brokerage is paid."]);
    expect(brokerBillingRefusals({ ...billing, taxId: "123-45-6789" })).toHaveLength(1);
    expect(brokerBillingRefusals({ ...billing, payNote: "ACH routing 111000025 acct 000123456789" })).toHaveLength(1);
    expect(brokerBillingRefusals({ ...billing, legalName: "Pay 000123456789" })).toHaveLength(1);
    expect(cleanBrokerBilling({ legalName: "  Hill   Country Homes, LLC ", taxId: "123456789", payBy: "wire" as never, payNote: " Memo:  invoice number " })).toEqual({ legalName: "Hill Country Homes, LLC", taxId: "12-3456789", payBy: "", payNote: "Memo: invoice number" });
    expect(brokerBillingFromRow({ brokerLegalName: null, brokerTaxId: null, brokerPayBy: null, brokerPayNote: null })).toEqual(blankBrokerBilling);
    expect(brokerBillingFromRow({ brokerLegalName: "A, LLC", brokerTaxId: "12-3456789", brokerPayBy: "portal", brokerPayNote: null })).toEqual({ legalName: "A, LLC", taxId: "12-3456789", payBy: "portal", payNote: "" });
    // Even a bad line that reached the builder some other way never prints.
    expect(documentBrokerage(profile, { ...billing, payNote: "acct 000123456789" }).payMethods.flatMap((method) => method.remit).join(" ")).not.toContain("000123456789");
  });

  it("stores nothing when it is refused, and what was typed, tidied, when it is not", async () => {
    const changes: Array<Record<string, unknown>> = [];
    const store = { update: async (_id: number, change: Record<string, unknown>) => { changes.push(change); } } as unknown as SubscriberStore;
    expect(await saveBrokerBilling(store, 1, { ...billing, taxId: "123-45-6789" })).toMatchObject({ ok: false });
    expect(await saveBrokerBilling(store, 1, { ...billing, payNote: "Routing 111000025" })).toMatchObject({ ok: false });
    expect(changes).toEqual([]);
    expect(await saveBrokerBilling(store, 1, { legalName: "", taxId: "", payBy: "", payNote: "" })).toEqual({ ok: true, billing: blankBrokerBilling, problems: ["Pick how your brokerage is paid."] });
    expect(await saveBrokerBilling(store, 1, { ...billing, taxId: "123456789" })).toMatchObject({ ok: true, problems: [] });
    expect(changes).toEqual([
      { brokerLegalName: null, brokerTaxId: null, brokerPayBy: null, brokerPayNote: null },
      { brokerLegalName: "Hill Country Homes, LLC", brokerTaxId: "12-3456789", brokerPayBy: "check", brokerPayNote: "Reference the invoice number in the memo." },
    ]);
  });
});
