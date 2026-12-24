/**
 * LDR Leasing Tools (Dec 21, 2026), ported from Steven's "Leasing Document
 * Generator" (docs/assets/apartments/ldr_leasing_tools.html): Guest Card,
 * Lease Confirmation, Apartment Invoice and Lease Listing Invoice.
 *
 * The wording of each document is Steven's, kept as he wrote it. Everything
 * here is pure so the documents, numbers and checks can be tested; the page
 * (client/src/components/apartments/LeasingTools.tsx) only fills in fields.
 */

export const LEASING_KINDS = ["guest_card", "lease_confirmation", "apartment_invoice", "listing_invoice"] as const;
export type LeasingKind = (typeof LEASING_KINDS)[number];

export const LEASING_KIND_LABELS: Record<LeasingKind, string> = {
  guest_card: "Guest card",
  lease_confirmation: "Lease confirmation",
  apartment_invoice: "Apartment invoice",
  listing_invoice: "Lease listing invoice",
};

/** What each tool is for, in Steven's words. */
export const LEASING_KIND_HELP: Record<LeasingKind, string> = {
  guest_card: "Register your prospect with the community before the tour. Email the card to leasing staff to protect your commission.",
  lease_confirmation: "Email to leasing staff to fill in and return. Blank fields appear as fill-in lines. Once returned, complete it to keep your confirmed record.",
  apartment_invoice: "Complete the Lease Confirmation first. Lease details carry over. Add the invoice number and handle any new community credentialing.",
  listing_invoice: "Invoice your lease listing client directly. Billed to the property owner. Matches our QuickBooks invoice format.",
};

/** The brokerage details printed on the documents, as in Steven's file. */
export const LDR_LEASING = {
  brand: "LIFESTYLE DESIGN REALTY",
  legalName: "Lifestyle Design Realty, LLC",
  poBox: "P.O. Box 26031",
  cityLine: "Austin, TX 78755",
  phone: "512-921-1502",
  email: "steven@lifestyledesignrealty.com",
  ein: "EIN 99-1495874",
  listingEmail: "broker@lifestyledesignrealty.com",
  listingPhone: "(512) 939-8880",
  payTerms: "Due on Receipt",
  guestCardIntro: "This guest card registers the prospect below as a client of Lifestyle Design Realty. All leasing activity for this prospect must be coordinated with the referring agent. Commission protections apply per the community’s referral agreement.",
  guestCardNoticeTitle: "Commission Protection Notice",
  guestCardNotice: "Lifestyle Design Realty has registered this prospect and is entitled to the agreed referral commission upon lease execution. Please confirm receipt by contacting the agent above.",
  agentLine: "Lifestyle Design Realty • TX Licensed Brokerage",
  confirmationSignature: "By signing below, the leasing representative confirms the lease details above are accurate and acknowledges the referral commission agreement with Lifestyle Design Realty.",
  vendorNoteTitle: "Vendor Credentialing Note",
  vendorAction: "LDR is already a compliant vendor. The GM or AM at the property must invite or approve LDR — not leasing staff. Notify Steven so he can contact them directly.",
  listingNote: "Attached is our W-9 for your records. We greatly appreciate your partnership and look forward to continuing to work together.",
} as const;

export const UNIT_TYPES = ["Studio", "1 Bedroom", "2 Bedroom", "3 Bedroom", "2 Bed + Den", "3 Bed + Den", "Townhome"] as const;
export const VENDOR_PORTALS = ["Rent Cafe", "Net Vendor", "OPS Technology", "Other / Unknown"] as const;

export const PAY_METHODS = ["ach", "zelle", "check", "portal"] as const;
export type PayMethod = (typeof PAY_METHODS)[number];
export const PAY_METHOD_LABELS: Record<PayMethod, string> = {
  ach: "ACH (contact broker for bank info)",
  zelle: `Zelle (${LDR_LEASING.email})`,
  check: `Check (${LDR_LEASING.poBox}, ${LDR_LEASING.cityLine})`,
  portal: "Via vendor portal (community system)",
};
/** The "Remit To" line for each method, as Steven's invoice prints it. */
export const PAY_METHOD_REMIT: Record<PayMethod, string[]> = {
  ach: [`ACH payment available. Contact broker at ${LDR_LEASING.phone} or ${LDR_LEASING.email} for bank information.`],
  zelle: [`Payment can be made via Zelle to ${LDR_LEASING.email}`],
  check: [`Checks payable to ${LDR_LEASING.legalName}`, `${LDR_LEASING.poBox}, ${LDR_LEASING.cityLine}`],
  portal: ["Payment to be processed through the community vendor portal."],
};

export type LeasingAgent = { name: string; email: string; phone: string };
export type LeasingClient = { id: string | null; name: string; email: string; phone: string };

export type GuestCardFields = {
  community: string;
  leasingContact: string;
  leasingEmail: string;
  moveIn: string;
  budget: string;
  unitType: string;
  notes: string;
};

export type CommissionBasis = "gross" | "ner";

export type LeaseConfirmationFields = {
  community: string;
  management: string;
  managerName: string;
  billingAddress: string;
  leasingEmail: string;
  moveIn: string;
  unit: string;
  rent: string;
  ner: string;
  term: string;
  basis: CommissionBasis;
  percent: string;
  amount: string;
};

export type ApartmentInvoiceFields = {
  number: string;
  date: string;
  firstInvoice: boolean;
  portal: string;
  stevenNotified: boolean;
  payMethod: PayMethod | "";
  remitNote: string;
  inFub: boolean;
  certified: boolean;
  sendTo: string;
};

export type ListingInvoiceFields = {
  ownerName: string;
  ownerEmail: string;
  number: string;
  date: string;
  address: string;
  amount: string;
  zelle: boolean;
  ach: boolean;
  poBox: boolean;
  note: string;
};

export const blankGuestCard: GuestCardFields = { community: "", leasingContact: "", leasingEmail: "", moveIn: "", budget: "", unitType: "", notes: "" };
export const blankLeaseConfirmation: LeaseConfirmationFields = { community: "", management: "", managerName: "", billingAddress: "", leasingEmail: "", moveIn: "", unit: "", rent: "", ner: "", term: "", basis: "gross", percent: "", amount: "" };
export const blankApartmentInvoice = (today: string): ApartmentInvoiceFields => ({ number: "", date: today, firstInvoice: false, portal: "", stevenNotified: false, payMethod: "", remitNote: "", inFub: false, certified: false, sendTo: "" });
export const blankListingInvoice = (today: string): ListingInvoiceFields => ({ ownerName: "", ownerEmail: "", number: "", date: today, address: "", amount: "", zelle: true, ach: false, poBox: true, note: LDR_LEASING.listingNote });

/* ── numbers and dates ─────────────────────────────────────────────── */

export function toNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const cleaned = String(value).replace(/[$,\s]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** "1,800.00": two decimals with thousands separators, 0.00 for anything unreadable. */
export function money2(value: string | number | null | undefined): string {
  const n = toNumber(value) ?? 0;
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function parts(iso: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? [y, mo, d] : null;
}
/** "2026-12-21" → "Dec 21, 2026". Anything else is returned as typed. */
export function longDate(iso: string): string {
  const p = parts(iso);
  return p ? `${MONTHS[p[1] - 1]} ${p[2]}, ${p[0]}` : iso.trim();
}
/** "2026-12-21" → "12/21/2026" (the QuickBooks-style invoice date). */
export function mdyDate(iso: string): string {
  const p = parts(iso);
  return p ? `${String(p[1]).padStart(2, "0")}/${String(p[2]).padStart(2, "0")}/${p[0]}` : iso.trim();
}
/** Today in Central time as YYYY-MM-DD. */
export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/* ── commission ────────────────────────────────────────────────────── */

/** The rent the percent applies to: monthly rent, or net effective rent. */
export function commissionBase(fields: Pick<LeaseConfirmationFields, "rent" | "ner" | "basis">): number | null {
  return toNumber(fields.basis === "ner" ? fields.ner : fields.rent);
}

/** Percent of the base, to the cent. Null when either is missing. */
export function commissionAmount(fields: Pick<LeaseConfirmationFields, "rent" | "ner" | "basis" | "percent">): number | null {
  const base = commissionBase(fields);
  const percent = toNumber(fields.percent);
  if (base === null || percent === null || base <= 0 || percent <= 0) return null;
  return Math.round(base * percent) / 100;
}

/** True when a typed amount and the percent disagree by more than two cents ("verify before emailing"). */
export function commissionMismatch(fields: Pick<LeaseConfirmationFields, "rent" | "ner" | "basis" | "percent" | "amount">): boolean {
  const expected = commissionAmount(fields);
  const entered = toNumber(fields.amount);
  if (expected === null || entered === null || entered <= 0) return false;
  return Math.abs(expected - entered) > 0.02;
}

export const basisLabel = (basis: CommissionBasis) => (basis === "ner" ? "NER" : "Gross Rent");

/**
 * What a community's pay on file puts in the lease confirmation to start
 * with: the percent (escort when the locator went with the client and an
 * escort percent is on file) and the basis. A flat fee goes in as the amount.
 */
export function confirmationPayPrefill(pay: { percent: number | null; escortPercent?: number | null; flat: number | null; basis?: string | null }, escorted = false): Pick<LeaseConfirmationFields, "basis" | "percent" | "amount"> {
  const percent = escorted && pay.escortPercent ? pay.escortPercent : pay.percent ?? pay.escortPercent ?? null;
  return {
    basis: pay.basis === "net_effective" ? "ner" : "gross",
    percent: pay.flat === null && percent !== null ? String(percent) : "",
    amount: pay.flat !== null ? pay.flat.toFixed(2) : "",
  };
}

/* ── invoice numbers ───────────────────────────────────────────────── */

/** "Trey Guess" → "TG". Letters only, two at most, "LDR" initials never empty. */
export function agentInitials(name: string): string {
  const words = name.replace(/[^A-Za-z\s'-]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length === 0) return "XX";
  const first = words[0][0];
  const last = words.length > 1 ? words[words.length - 1][0] : words[0][1] ?? "X";
  return `${first}${last}`.toUpperCase();
}

/**
 * The next apartment invoice number for a locator: LDR-TG-0001, counting up
 * from the highest number that locator has already used. Each locator has
 * their own run so two people invoicing on the same day never collide.
 */
export function nextInvoiceNumber(agentName: string, used: Array<string | null | undefined>): string {
  const prefix = `LDR-${agentInitials(agentName)}-`;
  let highest = 0;
  for (const value of used) {
    if (!value || !value.toUpperCase().startsWith(prefix)) continue;
    const n = Number(value.slice(prefix.length));
    if (Number.isInteger(n) && n > highest) highest = n;
  }
  return `${prefix}${String(highest + 1).padStart(4, "0")}`;
}

/* ── checks before sending ─────────────────────────────────────────── */

/** Why a document should not go out yet. Empty means good to send. */
export function leasingBlockers(kind: LeasingKind, input: { agent: LeasingAgent; client: LeasingClient; guest?: GuestCardFields; confirmation?: LeaseConfirmationFields; invoice?: ApartmentInvoiceFields; listing?: ListingInvoiceFields }): string[] {
  const out: string[] = [];
  if (!input.agent.name.trim()) out.push("Add your name.");
  if (kind === "guest_card") {
    if (!input.client.name.trim()) out.push("Add the client's name.");
    if (!input.guest?.community.trim()) out.push("Add the community.");
  }
  if (kind === "lease_confirmation") {
    if (!input.client.name.trim()) out.push("Add the client's name.");
    if (!input.confirmation?.community.trim()) out.push("Add the community.");
  }
  if (kind === "apartment_invoice") {
    const lease = input.confirmation;
    const invoice = input.invoice;
    if (!input.client.name.trim()) out.push("Add the client's name.");
    if (!lease?.community.trim()) out.push("Add the community.");
    if (!invoice?.number.trim()) out.push("Add the invoice number.");
    if (!lease || (toNumber(lease.amount) ?? 0) <= 0) out.push("Add the commission amount.");
    if (lease && commissionMismatch(lease)) out.push("The percent and the dollar amount do not match. Check them.");
    if (invoice?.firstInvoice && !invoice.stevenNotified) out.push("Notify Steven before emailing this invoice.");
    if (!invoice?.inFub) out.push("Confirm the lease doc is in the FUB deal room first.");
    if (!invoice?.certified) out.push("Certify that all information is accurate before emailing.");
  }
  if (kind === "listing_invoice") {
    const listing = input.listing;
    if (!listing?.ownerName.trim()) out.push("Add the owner's name.");
    if (!listing?.number.trim()) out.push("Add the invoice number.");
    if (!listing?.address.trim()) out.push("Add the property address.");
    if (!listing || (toNumber(listing.amount) ?? 0) <= 0) out.push("Add the commission amount.");
  }
  return out;
}

/* ── the documents as plain text (email body and Copy) ─────────────── */

const dash = (value: string | null | undefined) => (value && value.trim() ? value.trim() : "—");
const blankLine = "______________";
const orBlank = (value: string) => (value.trim() ? value.trim() : blankLine);
const lines = (rows: Array<string | null | false | undefined>) => rows.filter((row): row is string => typeof row === "string").join("\n");
const footer = (agentName: string) => `${LDR_LEASING.legalName} • ${LDR_LEASING.ein} • ${dash(agentName)}`;
const letterhead = `${LDR_LEASING.brand}\n${LDR_LEASING.poBox} • ${LDR_LEASING.cityLine}\n${LDR_LEASING.phone} • ${LDR_LEASING.email}`;

/**
 * The brokerage a guest card is printed for. Lifestyle Design Realty by default; an outside agent on the
 * subscription gets their own broker's name and details instead (built by guestCardBrokerage in
 * shared/apartmentsSubscription.ts), so a community never gets a card that claims the client for the wrong broker.
 */
export type GuestCardBrokerage = {
  /** Three lines at the top: name, address, phone and email. */
  letterhead: string;
  intro: string;
  noticeTitle: string;
  notice: string;
  /** Under the agent's name. */
  agentLine: string;
  /** "Registered By: …" */
  registeredBy: string;
  /** The last line, before the agent's name. */
  footerName: string;
};
export const LDR_GUEST_CARD: GuestCardBrokerage = {
  letterhead, intro: LDR_LEASING.guestCardIntro, noticeTitle: LDR_LEASING.guestCardNoticeTitle, notice: LDR_LEASING.guestCardNotice,
  agentLine: LDR_LEASING.agentLine, registeredBy: "LDR", footerName: `${LDR_LEASING.legalName} • ${LDR_LEASING.ein}`,
};

export function guestCardText(agent: LeasingAgent, client: LeasingClient, guest: GuestCardFields, today: string, brokerage: GuestCardBrokerage = LDR_GUEST_CARD): string {
  const budget = toNumber(guest.budget);
  return lines([
    brokerage.letterhead,
    "",
    `GUEST CARD`,
    `Community: ${dash(guest.community)}`,
    `Date: ${longDate(today)}`,
    "",
    brokerage.intro,
    "",
    "REFERRING AGENT",
    dash(agent.name),
    agent.email.trim() || null,
    agent.phone.trim() || null,
    brokerage.agentLine,
    "",
    "PROSPECT / CLIENT",
    dash(client.name),
    client.email.trim() || null,
    client.phone.trim() || null,
    "",
    `Community: ${dash(guest.community)}`,
    `Leasing Contact: ${dash(guest.leasingContact)}`,
    `Unit Type: ${dash(guest.unitType)}`,
    `Desired Move-In: ${guest.moveIn ? longDate(guest.moveIn) : "—"}`,
    `Monthly Budget: ${budget !== null && budget > 0 ? `$${budget.toLocaleString("en-US")}` : "—"}`,
    `Registered By: ${brokerage.registeredBy}`,
    guest.notes.trim() ? `\nNotes: ${guest.notes.trim()}` : null,
    "",
    brokerage.noticeTitle,
    brokerage.notice,
    "",
    `${brokerage.footerName} • ${dash(agent.name)}`,
  ]);
}

export function leaseConfirmationText(agent: LeasingAgent, client: LeasingClient, lease: LeaseConfirmationFields, today: string): string {
  const hasPercent = lease.percent.trim() !== "";
  return lines([
    letterhead,
    "",
    "LEASE CONFIRMATION",
    `Community: ${dash(lease.community)}`,
    `Date: ${longDate(today)}`,
    "",
    "REFERRING AGENT",
    dash(agent.name),
    agent.email.trim() || null,
    agent.phone.trim() || null,
    "",
    "CLIENT / RESIDENT",
    dash(client.name),
    "",
    "CONFIRMED LEASE DETAILS",
    `Move-In Date: ${lease.moveIn ? longDate(lease.moveIn) : blankLine}`,
    `Unit Number: ${orBlank(lease.unit)}`,
    `Monthly Rent: ${lease.rent.trim() ? `$${money2(lease.rent)}` : blankLine}`,
    `Net Effective Rent (NER): ${lease.ner.trim() ? `$${money2(lease.ner)}` : blankLine}`,
    `Lease Term: ${lease.term.trim() ? `${lease.term.trim()} months` : blankLine}`,
    `Payment Terms: ${LDR_LEASING.payTerms}`,
    "",
    "COMMISSION AGREEMENT",
    `Commission Based On: ${hasPercent ? basisLabel(lease.basis) : blankLine}`,
    `Commission Rate: ${hasPercent ? `${lease.percent.trim()}%` : blankLine}`,
    `Commission Amount: ${lease.amount.trim() ? `$${money2(lease.amount)}` : blankLine}`,
    "",
    "PROPERTY MANAGEMENT",
    `Management Company: ${orBlank(lease.management)}`,
    `Contact: ${orBlank(lease.managerName)}`,
    "",
    "CONFIRMATION & SIGNATURE",
    LDR_LEASING.confirmationSignature,
    "",
    `Leasing Staff Signature: ${blankLine}`,
    `Printed Name & Title: ${blankLine}`,
    `Date: ${blankLine}`,
    `Management Company: ${blankLine}`,
    "",
    `${LDR_LEASING.legalName} • ${LDR_LEASING.ein} • Agent: ${dash(agent.name)}`,
  ]);
}

/** The "Remit To" lines on the apartment invoice. */
export function remitLines(invoice: Pick<ApartmentInvoiceFields, "payMethod" | "remitNote">): string[] {
  return [...(invoice.payMethod ? PAY_METHOD_REMIT[invoice.payMethod] : []), ...(invoice.remitNote.trim() ? [invoice.remitNote.trim()] : [])];
}

/** The vendor note printed when this is the first invoice to a community. */
export function vendorNote(invoice: Pick<ApartmentInvoiceFields, "firstInvoice" | "portal">): string | null {
  if (!invoice.firstInvoice) return null;
  return `LDR is already a compliant vendor. The GM or AM at this community needs to invite or approve LDR in ${invoice.portal.trim() || "their vendor portal"}. Contact Steven Van Orden at ${LDR_LEASING.phone}.`;
}

export function apartmentInvoiceText(agent: LeasingAgent, client: LeasingClient, lease: LeaseConfirmationFields, invoice: ApartmentInvoiceFields): string {
  const remit = remitLines(invoice);
  const vendor = vendorNote(invoice);
  return lines([
    letterhead,
    "",
    `INVOICE # ${dash(invoice.number)}`,
    `Date: ${invoice.date ? longDate(invoice.date) : "—"}`,
    "",
    "BILL TO",
    dash(lease.management),
    lease.managerName.trim() ? `Attn: ${lease.managerName.trim()}` : null,
    lease.billingAddress.trim() || null,
    "",
    "REFERRING AGENT",
    dash(agent.name),
    agent.email.trim() || null,
    agent.phone.trim() || null,
    "",
    `Resident: ${dash(client.name)}`,
    `Unit: ${dash(lease.unit)}`,
    `Move-In: ${lease.moveIn ? longDate(lease.moveIn) : "—"}`,
    `Term: ${lease.term.trim() ? `${lease.term.trim()} mo` : "—"}`,
    "",
    `Leasing commission — ${dash(lease.community)}, Unit ${dash(lease.unit)}`,
    `Rent: $${money2(lease.rent)} | NER: $${money2(lease.ner)} | ${lease.percent.trim() || "0"}% of ${basisLabel(lease.basis)}`,
    `Amount: $${money2(lease.amount)}`,
    "",
    `Payment Terms: ${LDR_LEASING.payTerms}`,
    `Total Due: $${money2(lease.amount)}`,
    remit.length ? `\nREMIT TO\n${remit.join("\n")}` : null,
    vendor ? `\n${LDR_LEASING.vendorNoteTitle}\n${vendor}` : null,
    "",
    footer(agent.name),
  ]);
}

/** The payment lines on the lease listing invoice. */
export function listingPaymentLines(listing: Pick<ListingInvoiceFields, "zelle" | "ach" | "poBox">): string[] {
  return [
    ...(listing.zelle ? ["Payment can be made via Zelle to Steven@lifestyledesignrealty.com"] : []),
    ...(listing.ach ? [`ACH payment available — contact broker at ${LDR_LEASING.phone} or ${LDR_LEASING.email} for bank information`] : []),
    ...(listing.poBox ? [`Checks payable to ${LDR_LEASING.legalName} • ${LDR_LEASING.poBox}, ${LDR_LEASING.cityLine}`] : []),
  ];
}

export function listingInvoiceText(listing: ListingInvoiceFields): string {
  const pay = listingPaymentLines(listing);
  const amount = money2(listing.amount);
  return lines([
    "INVOICE",
    LDR_LEASING.legalName,
    LDR_LEASING.poBox,
    LDR_LEASING.cityLine,
    LDR_LEASING.listingEmail,
    LDR_LEASING.listingPhone,
    "",
    `Bill to: ${dash(listing.ownerName)}`,
    `Ship to: ${dash(listing.ownerName)}`,
    "",
    `Invoice no.: ${dash(listing.number)}`,
    `Terms: ${LDR_LEASING.payTerms}`,
    `Invoice date: ${listing.date ? mdyDate(listing.date) : "—"}`,
    "",
    `1. Residential Lease Invoice — ${dash(listing.address)}`,
    `Qty 1 | Rate $${amount} | Amount $${amount}`,
    "",
    `Total: $${amount}`,
    pay.length ? `\n${pay.join("\n")}` : null,
    listing.note.trim() ? `\nNote to customer\n${listing.note.trim()}` : null,
    "",
    `${LDR_LEASING.legalName} • ${LDR_LEASING.ein} • ${LDR_LEASING.poBox}, ${LDR_LEASING.cityLine}`,
  ]);
}

/* ── sending ───────────────────────────────────────────────────────── */

export function leasingSubject(kind: LeasingKind, input: { clientName: string; community?: string; number?: string; address?: string; /** A subscriber's own brokerage, for their guest card. Ours when left out. */ brokerage?: string | null }): string {
  const client = input.clientName.trim();
  const community = input.community?.trim();
  if (kind === "guest_card") return `Guest Card: ${client || "prospect"}${community ? ` at ${community}` : ""} (${input.brokerage?.trim() || "Lifestyle Design Realty"})`;
  if (kind === "lease_confirmation") return `Lease Confirmation: ${client || "resident"}${community ? ` at ${community}` : ""} (Lifestyle Design Realty)`;
  if (kind === "apartment_invoice") return `Invoice ${input.number?.trim() || ""}${community ? `: ${community}` : ""}${client ? `, ${client}` : ""} (Lifestyle Design Realty)`.replace(/\s+/g, " ");
  return `Invoice ${input.number?.trim() || ""}${input.address?.trim() ? `: ${input.address.trim()}` : ""} (Lifestyle Design Realty, LLC)`.replace(/\s+/g, " ");
}

/**
 * A mailto: link that opens the phone's mail app with the document filled in.
 * Mail apps cut very long links, so a body past the limit is shortened with a
 * line saying the PDF is attached; the full text is always in the PDF.
 */
export const MAILTO_BODY_LIMIT = 1800;
export function mailtoHref(input: { to?: string | null; subject: string; body: string }): string {
  const to = (input.to ?? "").trim();
  const valid = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to) ? to : "";
  const body = input.body.length > MAILTO_BODY_LIMIT ? `${input.body.slice(0, MAILTO_BODY_LIMIT).replace(/\s+\S*$/, "")}\n\n[Full document attached as a PDF.]` : input.body;
  return `mailto:${encodeURIComponent(valid).replace(/%40/g, "@")}?subject=${encodeURIComponent(input.subject)}&body=${encodeURIComponent(body)}`;
}

/* ── saving ────────────────────────────────────────────────────────── */

/** Everything a saved document holds, so it opens again exactly as it was. */
export type LeasingPayload = {
  agent: LeasingAgent;
  client: LeasingClient;
  guest?: GuestCardFields;
  confirmation?: LeaseConfirmationFields;
  invoice?: ApartmentInvoiceFields;
  listing?: ListingInvoiceFields;
};

export const LEASING_PAYLOAD_MAX = 20_000;

/** Reads a stored payload; anything unreadable comes back as null rather than throwing. */
export function parseLeasingPayload(raw: string | null | undefined): LeasingPayload | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<LeasingPayload>;
    if (!value || typeof value !== "object" || !value.agent || !value.client) return null;
    return value as LeasingPayload;
  } catch {
    return null;
  }
}

/** The one-line summary shown in the saved-documents list. */
export function leasingSummary(kind: LeasingKind, payload: LeasingPayload): string {
  if (kind === "guest_card") return [payload.client.name, payload.guest?.community].filter(Boolean).join(" · ");
  if (kind === "lease_confirmation") return [payload.client.name, payload.confirmation?.community, payload.confirmation?.unit ? `Unit ${payload.confirmation.unit}` : ""].filter(Boolean).join(" · ");
  if (kind === "apartment_invoice") return [payload.invoice?.number, payload.client.name, payload.confirmation?.community, payload.confirmation?.amount ? `$${money2(payload.confirmation.amount)}` : ""].filter(Boolean).join(" · ");
  return [payload.listing?.number, payload.listing?.ownerName, payload.listing?.address, payload.listing?.amount ? `$${money2(payload.listing.amount)}` : ""].filter(Boolean).join(" · ");
}
