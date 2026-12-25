import {
  apartmentInvoiceText, blankApartmentInvoice, blankGuestCard, blankLeaseConfirmation, blankListingInvoice, guestCardText, leaseConfirmationText, leasingBlockers, leasingSubject,
  listingInvoiceText, listingPaymentLines, nextInvoiceNumber, remitLines, vendorNote, PAY_METHODS, type ApartmentInvoiceFields, type LeaseConfirmationFields,
} from "../../shared/apartmentsLeasing";

/** The team's documents for a fixed set of made-up inputs, called with no brokerage (ours). */
export function teamDocCases(): Record<string, unknown> {
  const agent = { name: "Trey Guess", email: "trey@example.com", phone: "210-555-0101" };
  const client = { id: "77", name: "Jamie Rivera", email: "jamie@example.com", phone: "210-555-0199" };
  const today = "2026-12-24";
  const guest = { ...blankGuestCard, community: "Elm Row", leasingContact: "Dana", leasingEmail: "leasing@elmrow.example", moveIn: "2027-01-15", budget: "1800", unitType: "1 Bedroom", notes: "One cat.\nSecond floor." };
  const lease: LeaseConfirmationFields = { ...blankLeaseConfirmation, community: "Elm Row", management: "Greystar", managerName: "Pat Lee", billingAddress: "1 Elm Row\nSan Antonio TX 78205", leasingEmail: "leasing@elmrow.example", moveIn: "2027-01-15", unit: "214B", rent: "1800", ner: "1650", term: "12", basis: "gross", percent: "75", amount: "1350" };
  const invoice = (over: Partial<ApartmentInvoiceFields>): ApartmentInvoiceFields => ({ ...blankApartmentInvoice(today), number: "LDR-TG-0004", ...over });
  const listing = { ...blankListingInvoice(today), ownerName: "Pat Owner", ownerEmail: "pat@example.com", number: "1041", address: "136 Caterpillar", amount: "1725" };
  const out: Record<string, unknown> = {
    guestCard: guestCardText(agent, client, guest, today),
    guestCardBlank: guestCardText({ name: "", email: "", phone: "" }, { id: null, name: "", email: "", phone: "" }, blankGuestCard, today),
    leaseConfirmation: leaseConfirmationText(agent, client, lease, today),
    leaseConfirmationBlank: leaseConfirmationText(agent, client, { ...blankLeaseConfirmation, community: "Elm Row" }, today),
    leaseConfirmationNer: leaseConfirmationText(agent, client, { ...lease, basis: "ner" }, today),
    invoicePlain: apartmentInvoiceText(agent, client, lease, invoice({})),
    invoiceFirst: apartmentInvoiceText(agent, client, lease, invoice({ firstInvoice: true, portal: "Rent Cafe", remitNote: "Reference invoice # in memo." })),
    invoiceFirstNoPortal: apartmentInvoiceText(agent, client, lease, invoice({ firstInvoice: true })),
    listing: listingInvoiceText(listing),
    listingAllPay: listingInvoiceText({ ...listing, zelle: true, ach: true, poBox: true }),
    listingNoPay: listingInvoiceText({ ...listing, zelle: false, ach: false, poBox: false, note: "" }),
    listingPayLines: listingPaymentLines({ zelle: true, ach: true, poBox: true }),
    blankListingNote: blankListingInvoice(today).note,
    vendorNote: vendorNote({ firstInvoice: true, portal: "" }),
    numbers: [nextInvoiceNumber("Trey Guess", []), nextInvoiceNumber("Trey Guess", ["LDR-TG-0001", "LDR-TG-0007", "LDR-PA-0042", null, "1041", "ldr-tg-0003"]), nextInvoiceNumber("Cher", ["LDR-CH-0002"])],
    subjects: [
      leasingSubject("guest_card", { clientName: "Jamie Rivera", community: "Elm Row" }), leasingSubject("lease_confirmation", { clientName: "Jamie Rivera", community: "Elm Row" }),
      leasingSubject("apartment_invoice", { clientName: "Jamie Rivera", community: "Elm Row", number: "LDR-TG-0004" }), leasingSubject("listing_invoice", { clientName: "", number: "1041", address: "136 Caterpillar" }),
    ],
    blockers: [
      leasingBlockers("apartment_invoice", { agent, client, confirmation: lease, invoice: invoice({}) }),
      leasingBlockers("apartment_invoice", { agent, client, confirmation: lease, invoice: invoice({ inFub: true, certified: true, firstInvoice: true }) }),
      leasingBlockers("lease_confirmation", { agent, client: { ...client, name: "" }, confirmation: blankLeaseConfirmation }),
      leasingBlockers("listing_invoice", { agent, client, listing: blankListingInvoice(today) }),
    ],
  };
  for (const method of PAY_METHODS) {
    out[`remit_${method}`] = remitLines({ payMethod: method, remitNote: "" });
    out[`invoice_${method}`] = apartmentInvoiceText(agent, client, lease, invoice({ payMethod: method }));
  }
  return out;
}
