import { describe, expect, it } from "vitest";
import {
  LDR_LEASING, MAILTO_BODY_LIMIT, agentInitials, apartmentInvoiceText, blankApartmentInvoice, blankGuestCard, blankLeaseConfirmation, blankListingInvoice, commissionAmount, commissionMismatch,
  confirmationPayPrefill, guestCardText, leaseConfirmationText, leasingBlockers, leasingSubject, leasingSummary, listingInvoiceText, listingPaymentLines, longDate, mailtoHref, mdyDate, money2,
  nextInvoiceNumber, parseLeasingPayload, remitLines, todayIso, toNumber, vendorNote,
} from "../shared/apartmentsLeasing";

const agent = { name: "Trey Guess", email: "trey@lifestyledesignrealty.com", phone: "(210) 555-0100" };
const client = { id: "77", name: "Jamie Rivera", email: "jamie@example.com", phone: "(512) 555-0142" };
const lease = { ...blankLeaseConfirmation, community: "The Standard at Stone Oak", management: "Example Residential", managerName: "Dana Cole", billingAddress: "100 Example Pkwy\nSan Antonio TX 78258", moveIn: "2027-01-15", unit: "214B", rent: "1800", ner: "1650", term: "12", basis: "gross" as const, percent: "75", amount: "1350.00" };

describe("leasing numbers and dates", () => {
  it("reads money typed with a dollar sign or commas", () => {
    expect(toNumber("$1,800.50")).toBe(1800.5);
    expect(toNumber("")).toBeNull();
    expect(toNumber("abc")).toBeNull();
    expect(money2("1800")).toBe("1,800.00");
    expect(money2("")).toBe("0.00");
    expect(money2("x")).toBe("0.00");
  });

  it("prints dates the two ways Steven's documents do", () => {
    expect(longDate("2026-12-21")).toBe("Dec 21, 2026");
    expect(mdyDate("2026-01-05")).toBe("01/05/2026");
    expect(longDate("soon")).toBe("soon");
    expect(todayIso(new Date("2026-12-22T03:00:00Z"))).toBe("2026-12-21");
  });
});

describe("commission on the lease confirmation", () => {
  it("is the percent of the monthly rent, or of the net effective rent", () => {
    expect(commissionAmount(lease)).toBe(1350);
    expect(commissionAmount({ ...lease, basis: "ner" })).toBe(1237.5);
    expect(commissionAmount({ ...lease, rent: "1333", percent: "62.5" })).toBe(833.13);
    expect(commissionAmount({ ...lease, percent: "" })).toBeNull();
    expect(commissionAmount({ ...lease, basis: "ner", ner: "" })).toBeNull();
  });

  it("flags a dollar amount that does not match the percent, past two cents", () => {
    expect(commissionMismatch(lease)).toBe(false);
    expect(commissionMismatch({ ...lease, amount: "1350.02" })).toBe(false);
    expect(commissionMismatch({ ...lease, amount: "1400" })).toBe(true);
    expect(commissionMismatch({ ...lease, amount: "" })).toBe(false);
    expect(commissionMismatch({ ...lease, percent: "" })).toBe(false);
  });

  it("starts from the community's pay on file", () => {
    expect(confirmationPayPrefill({ percent: 100, escortPercent: 125, flat: null, basis: "net_effective" })).toEqual({ basis: "ner", percent: "100", amount: "" });
    expect(confirmationPayPrefill({ percent: 100, escortPercent: 125, flat: null, basis: "gross" }, true)).toEqual({ basis: "gross", percent: "125", amount: "" });
    expect(confirmationPayPrefill({ percent: null, escortPercent: 50, flat: null })).toEqual({ basis: "gross", percent: "50", amount: "" });
    expect(confirmationPayPrefill({ percent: 100, flat: 500, basis: "unknown" })).toEqual({ basis: "gross", percent: "", amount: "500.00" });
    expect(confirmationPayPrefill({ percent: null, flat: null })).toEqual({ basis: "gross", percent: "", amount: "" });
  });
});

describe("invoice numbers", () => {
  it("uses the locator's initials", () => {
    expect(agentInitials("Trey Guess")).toBe("TG");
    expect(agentInitials("Laila Maria Santos")).toBe("LS");
    expect(agentInitials("Cher")).toBe("CH");
    expect(agentInitials("  ")).toBe("XX");
  });

  it("counts up from that locator's highest number and ignores everyone else's", () => {
    expect(nextInvoiceNumber("Trey Guess", [])).toBe("LDR-TG-0001");
    expect(nextInvoiceNumber("Trey Guess", ["LDR-TG-0001", "LDR-TG-0007", "LDR-PA-0042", null, "1041", "ldr-tg-0003"])).toBe("LDR-TG-0008");
    expect(nextInvoiceNumber("Trey Guess", ["LDR-TG-abc"])).toBe("LDR-TG-0001");
  });
});

describe("the documents as text", () => {
  it("writes the guest card with Steven's notice and the prospect's details", () => {
    const text = guestCardText(agent, client, { ...blankGuestCard, community: "The Standard at Stone Oak", leasingContact: "Dana Cole", moveIn: "2027-01-15", budget: "1800", unitType: "1 Bedroom", notes: "One cat" }, "2026-12-21");
    expect(text).toContain("GUEST CARD");
    expect(text).toContain("Community: The Standard at Stone Oak");
    expect(text).toContain("Date: Dec 21, 2026");
    expect(text).toContain(LDR_LEASING.guestCardIntro);
    expect(text).toContain("Jamie Rivera\njamie@example.com\n(512) 555-0142");
    expect(text).toContain("Desired Move-In: Jan 15, 2027");
    expect(text).toContain("Monthly Budget: $1,800");
    expect(text).toContain("Notes: One cat");
    expect(text).toContain(LDR_LEASING.guestCardNotice);
    expect(text.endsWith("Lifestyle Design Realty, LLC • EIN 99-1495874 • Trey Guess")).toBe(true);
  });

  it("leaves a fill-in line for anything the leasing office still has to confirm", () => {
    const blank = leaseConfirmationText(agent, client, { ...blankLeaseConfirmation, community: "The Standard at Stone Oak" }, "2026-12-21");
    expect(blank).toContain("Move-In Date: ______________");
    expect(blank).toContain("Monthly Rent: ______________");
    expect(blank).toContain("Commission Based On: ______________");
    expect(blank).toContain("Payment Terms: Due on Receipt");
    const filled = leaseConfirmationText(agent, client, lease, "2026-12-21");
    expect(filled).toContain("Move-In Date: Jan 15, 2027");
    expect(filled).toContain("Monthly Rent: $1,800.00");
    expect(filled).toContain("Lease Term: 12 months");
    expect(filled).toContain("Commission Based On: Gross Rent");
    expect(filled).toContain("Commission Rate: 75%");
    expect(filled).toContain("Commission Amount: $1,350.00");
    expect(filled).toContain(LDR_LEASING.confirmationSignature);
  });

  it("builds the apartment invoice from the lease confirmation", () => {
    const invoice = { ...blankApartmentInvoice("2026-12-21"), number: "LDR-TG-0001", payMethod: "check" as const, remitNote: "Reference invoice # in memo.", firstInvoice: true, portal: "Rent Cafe" };
    const text = apartmentInvoiceText(agent, client, lease, invoice);
    expect(text).toContain("INVOICE # LDR-TG-0001");
    expect(text).toContain("BILL TO\nExample Residential\nAttn: Dana Cole\n100 Example Pkwy\nSan Antonio TX 78258");
    expect(text).toContain("Leasing commission — The Standard at Stone Oak, Unit 214B");
    expect(text).toContain("Rent: $1,800.00 | NER: $1,650.00 | 75% of Gross Rent");
    expect(text).toContain("Total Due: $1,350.00");
    expect(text).toContain("REMIT TO\nChecks payable to Lifestyle Design Realty, LLC\nP.O. Box 26031, Austin, TX 78755\nReference invoice # in memo.");
    expect(text).toContain("invite or approve LDR in Rent Cafe");
    expect(remitLines({ payMethod: "", remitNote: "" })).toEqual([]);
    expect(vendorNote({ firstInvoice: false, portal: "Rent Cafe" })).toBeNull();
    expect(vendorNote({ firstInvoice: true, portal: "" })).toContain("their vendor portal");
  });

  it("builds the lease listing invoice in the QuickBooks layout", () => {
    const listing = { ...blankListingInvoice("2026-12-21"), ownerName: "Pat Owner", number: "1041", address: "136 Caterpillar", amount: "1725" };
    const text = listingInvoiceText(listing);
    expect(text).toContain("Bill to: Pat Owner");
    expect(text).toContain("Invoice date: 12/21/2026");
    expect(text).toContain("1. Residential Lease Invoice — 136 Caterpillar");
    expect(text).toContain("Total: $1,725.00");
    expect(text).toContain(LDR_LEASING.listingNote);
    expect(listingPaymentLines(listing)).toHaveLength(2);
    expect(listingPaymentLines({ zelle: true, ach: true, poBox: true })).toHaveLength(3);
    expect(listingPaymentLines({ zelle: false, ach: false, poBox: false })).toEqual([]);
  });
});

describe("checks before a document goes out", () => {
  const base = { agent, client };
  it("lets a guest card go with a client and a community", () => {
    expect(leasingBlockers("guest_card", { ...base, guest: { ...blankGuestCard, community: "Elm Row" } })).toEqual([]);
    expect(leasingBlockers("guest_card", { agent, client: { ...client, name: " " }, guest: blankGuestCard })).toEqual(["Add the client's name.", "Add the community."]);
  });

  it("holds an invoice until Steven's three checks are done", () => {
    const invoice = { ...blankApartmentInvoice("2026-12-21"), number: "LDR-TG-0001" };
    expect(leasingBlockers("apartment_invoice", { ...base, confirmation: lease, invoice })).toEqual(["Confirm the lease doc is in the FUB deal room first.", "Certify that all information is accurate before emailing."]);
    expect(leasingBlockers("apartment_invoice", { ...base, confirmation: lease, invoice: { ...invoice, inFub: true, certified: true, firstInvoice: true } })).toEqual(["Notify Steven before emailing this invoice."]);
    expect(leasingBlockers("apartment_invoice", { ...base, confirmation: lease, invoice: { ...invoice, inFub: true, certified: true, firstInvoice: true, stevenNotified: true } })).toEqual([]);
    expect(leasingBlockers("apartment_invoice", { ...base, confirmation: { ...lease, amount: "1500" }, invoice: { ...invoice, inFub: true, certified: true } })).toEqual(["The percent and the dollar amount do not match. Check them."]);
    expect(leasingBlockers("apartment_invoice", { ...base, confirmation: { ...lease, amount: "" }, invoice: { ...invoice, number: "", inFub: true, certified: true } })).toEqual(["Add the invoice number.", "Add the commission amount."]);
  });

  it("needs an owner, a number, an address and an amount on a listing invoice", () => {
    expect(leasingBlockers("listing_invoice", { ...base, listing: blankListingInvoice("2026-12-21") })).toHaveLength(4);
    expect(leasingBlockers("listing_invoice", { ...base, listing: { ...blankListingInvoice("2026-12-21"), ownerName: "Pat", number: "1041", address: "136 Caterpillar", amount: "1725" } })).toEqual([]);
  });
});

describe("sending and saving", () => {
  it("writes a subject for each document", () => {
    expect(leasingSubject("guest_card", { clientName: "Jamie Rivera", community: "Elm Row" })).toBe("Guest Card: Jamie Rivera at Elm Row (Lifestyle Design Realty)");
    expect(leasingSubject("lease_confirmation", { clientName: "", community: "" })).toBe("Lease Confirmation: resident (Lifestyle Design Realty)");
    expect(leasingSubject("apartment_invoice", { clientName: "Jamie Rivera", community: "Elm Row", number: "LDR-TG-0001" })).toBe("Invoice LDR-TG-0001: Elm Row, Jamie Rivera (Lifestyle Design Realty)");
    expect(leasingSubject("listing_invoice", { clientName: "", number: "1041", address: "136 Caterpillar" })).toBe("Invoice 1041: 136 Caterpillar (Lifestyle Design Realty, LLC)");
  });

  it("builds a mail link that a phone opens, and never puts a bad address in it", () => {
    const href = mailtoHref({ to: "leasing@elmrow.com", subject: "Guest Card: A & B", body: "Line one\nLine two" });
    expect(href).toBe("mailto:leasing@elmrow.com?subject=Guest%20Card%3A%20A%20%26%20B&body=Line%20one%0ALine%20two");
    expect(mailtoHref({ to: "not an email", subject: "s", body: "b" }).startsWith("mailto:?subject=")).toBe(true);
    expect(mailtoHref({ to: "a@b.com,evil@x.com", subject: "s", body: "b" }).startsWith("mailto:?subject=")).toBe(true);
    const long = decodeURIComponent(mailtoHref({ to: null, subject: "s", body: "word ".repeat(1000) }).split("&body=")[1]);
    expect(long.length).toBeLessThan(MAILTO_BODY_LIMIT + 60);
    expect(long.endsWith("[Full document attached as a PDF.]")).toBe(true);
  });

  it("reads a saved document back, and shrugs off anything unreadable", () => {
    const payload = { agent, client, confirmation: lease, invoice: { ...blankApartmentInvoice("2026-12-21"), number: "LDR-TG-0001" } };
    expect(parseLeasingPayload(JSON.stringify(payload))).toEqual(payload);
    expect(parseLeasingPayload("not json")).toBeNull();
    expect(parseLeasingPayload(JSON.stringify({ agent }))).toBeNull();
    expect(parseLeasingPayload(null)).toBeNull();
    expect(leasingSummary("apartment_invoice", payload)).toBe("LDR-TG-0001 · Jamie Rivera · The Standard at Stone Oak · $1,350.00");
    expect(leasingSummary("guest_card", { agent, client, guest: { ...blankGuestCard, community: "Elm Row" } })).toBe("Jamie Rivera · Elm Row");
    expect(leasingSummary("listing_invoice", { agent, client, listing: { ...blankListingInvoice("2026-12-21"), ownerName: "Pat Owner", number: "1041", address: "136 Caterpillar", amount: "1725" } })).toBe("1041 · Pat Owner · 136 Caterpillar · $1,725.00");
  });
});
