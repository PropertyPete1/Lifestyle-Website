import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { ArrowLeft, Copy, FileText, Mail, Printer, Receipt, TriangleAlert, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet } from "@/components/apartments/Sheet";
import { ClientPicker } from "@/components/apartments/ClientPicker";
import { trpc } from "@/lib/trpc";
import { useOffice } from "@/components/apartments/officeApi";
import type { LocatorApartment } from "@shared/apartments";
import {
  LDR_LEASING, LEASING_KIND_HELP, LEASING_KIND_HELP_OUTSIDE, LEASING_KIND_LABELS, LEASING_KINDS, UNIT_TYPES, VENDOR_PORTALS,
  apartmentInvoiceText, basisLabel, blankApartmentInvoice, blankGuestCard, blankLeaseConfirmation, blankListingInvoice, commissionAmount, commissionMismatch,
  confirmationPayPrefill, guestCardText, leaseConfirmationText, leasingBlockers, leasingSubject, listingInvoiceText, listingPaymentLines, longDate, mailtoHref, mdyDate,
  money2, remitLines, todayIso, toNumber, vendorNote,
  type ApartmentInvoiceFields, type GuestCardFields, type LeaseConfirmationFields, type LeasingAgent, type LeasingClient, type LeasingKind, type LeasingPayload, type ListingInvoiceFields, type PayMethod,
  LDR_GUEST_CARD, LDR_DOCUMENTS, type AnyPayMethod, type DocumentBrokerage, type GuestCardBrokerage,
} from "@shared/apartmentsLeasing";

/**
 * Leasing tools for locators (Dec 21, 2026): Steven's guest card, lease
 * confirmation and two invoices, built for a phone. Peter: agents send a
 * guest card from their phone on the way to an apartment, so the client comes
 * from Follow Up Boss by typing a couple of letters, the community and the
 * locator fill themselves in, and sending is one big button.
 */

/** Where a tool starts from. `lease` fills the client and the lease details when the tool is opened from the Leases tab. */
export type LeasingStart = { kind: LeasingKind; handle: string | null; lease?: { client: LeasingClient; community: string; unit: string; moveIn: string; rent: string; amount: string } };
type Me = { name: string; email: string | null; phoneE164: string | null };

const selectClass = "mt-1 min-h-12 w-full rounded-xl border border-input bg-card px-3 text-base text-foreground";
const areaClass = "mt-1 w-full rounded-xl border border-input bg-card p-3 text-base text-foreground";
const KIND_ICONS: Record<LeasingKind, typeof FileText> = { guest_card: UserCheck, lease_confirmation: FileText, apartment_invoice: Receipt, listing_invoice: Receipt };

function prettyPhone(e164: string | null): string {
  const digits = (e164 ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : e164 ?? "";
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return <div><Label htmlFor={id}>{label}</Label>{children}</div>;
}
function Text({ id, label, value, onChange, ...rest }: { id: string; label: string; value: string; onChange: (value: string) => void } & Omit<React.ComponentProps<typeof Input>, "onChange" | "value" | "id">) {
  return <Field id={id} label={label}><Input id={id} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 min-h-12 text-base" {...rest} /></Field>;
}
function Check({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label htmlFor={id} className="flex min-h-11 items-center gap-3 text-sm text-foreground"><input id={id} type="checkbox" className="h-5 w-5 shrink-0 accent-[var(--gold,#8a6a1f)]" checked={checked} onChange={(event) => onChange(event.target.checked)} />{label}</label>;
}
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return <fieldset className="space-y-3 rounded-2xl border border-border bg-card p-4"><legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</legend>{children}</fieldset>;
}

/** Type a community's name and pick it: the leasing contact, management and pay fill in. Typing one that is not listed works too. */
export function CommunityField({ id, value, communities, onType, onPick }: { id: string; value: string; communities: LocatorApartment[]; onType: (name: string) => void; onPick: (apartment: LocatorApartment) => void }) {
  const [open, setOpen] = useState(false);
  const term = value.trim().toLowerCase();
  const matches = useMemo(() => (term.length < 2 ? [] : communities.filter((apartment) => `${apartment.named.name} ${apartment.named.address}`.toLowerCase().includes(term)).slice(0, 6)), [communities, term]);
  const exact = matches.length === 1 && matches[0].named.name.toLowerCase() === term;
  return <div className="relative">
    <Label htmlFor={id}>Community</Label>
    <Input id={id} autoComplete="off" value={value} placeholder="Start typing the community" className="mt-1 min-h-12 text-base" onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 150)} onChange={(event) => onType(event.target.value)} />
    {open && matches.length > 0 && !exact && <ul role="listbox" className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-card shadow-lg" data-community-matches={matches.length}>
      {matches.map((apartment) => <li key={apartment.handle}><button type="button" role="option" aria-selected="false" className="flex min-h-12 w-full flex-col items-start px-4 py-2 text-left hover:bg-secondary" onMouseDown={(event) => event.preventDefault()} onClick={() => { onPick(apartment); setOpen(false); }}>
        <span className="text-base font-medium text-foreground">{apartment.named.name}</span>
        <span className="text-xs text-muted-foreground">{[apartment.named.address, apartment.city].filter(Boolean).join(", ")}</span>
      </button></li>)}
    </ul>}
  </div>;
}

/* ── the documents as they print ───────────────────────────────────── */

const paper = "bg-white text-[#1a1a1a]";
const kicker = "text-[9px] font-semibold uppercase tracking-[0.08em] text-[#7a7a72]";
const shown = (value: string | null | undefined) => (value && value.trim() ? value.trim() : "—");

function Letterhead({ title, children, lines }: { title: string; children: React.ReactNode; /** A subscriber's own brokerage: name, address, phone and email. Ours when left out. */ lines?: string[] }) {
  const [brand, ...rest] = lines ?? [LDR_LEASING.brand, `${LDR_LEASING.poBox} • ${LDR_LEASING.cityLine}`, `${LDR_LEASING.phone} • ${LDR_LEASING.email}`];
  /* On a phone the two halves stack, so a long brokerage name wraps at its words and is never cut mid-word. */
  return <div className="flex flex-col gap-2 border-b-2 border-[#1a1a1a] pb-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4 print:flex-row print:items-start print:justify-between print:gap-4">
    <div className="min-w-0 sm:flex-1 print:flex-1">
      <div className="break-words font-serif text-[15px] font-bold tracking-[0.12em]">{brand}</div>
      {rest.map((line) => <div key={line} className="break-words text-[10px] text-[#666]">{line}</div>)}
    </div>
    <div className="sm:max-w-[58%] sm:shrink-0 sm:text-right print:max-w-[58%] print:shrink-0 print:text-right"><div className="font-serif text-[17px] font-bold tracking-[0.06em]">{title}</div><div className="text-[10.5px] leading-relaxed text-[#444]">{children}</div></div>
  </div>;
}
function Block({ title, name, rows }: { title: string; name: string; rows: Array<string | null | undefined> }) {
  return <div><div className={kicker}>{title}</div><div className="text-[13px] font-semibold">{shown(name)}</div>{rows.filter((row) => row && row.trim()).map((row) => <div key={row} className="whitespace-pre-line text-[11px] text-[#444]">{row}</div>)}</div>;
}
function Chip({ label, value }: { label: string; value: string }) {
  return <div className="rounded border border-[#e2dfd6] bg-[#faf9f6] px-2 py-1.5"><div className={kicker}>{label}</div><div className="text-[12px] font-medium">{shown(value)}</div></div>;
}
function Line({ label, value }: { label: string; value: string }) {
  return <div className="flex items-end justify-between gap-3 border-b border-dotted border-[#cfcabd] py-1.5 text-[11.5px]"><span className="text-[#555]">{label}</span>{value.trim() ? <span className="font-medium">{value}</span> : <span className="inline-block h-4 w-36 border-b border-[#1a1a1a]" aria-label="blank to fill in" />}</div>;
}
const DocFooter = ({ children }: { children: React.ReactNode }) => <div className="mt-4 border-t border-[#e2dfd6] pt-2 text-center text-[9.5px] text-[#777]">{children}</div>;

export function LeasingDocument({ kind, payload, today, brokerage, documents }: { kind: LeasingKind; payload: LeasingPayload; today: string; /** A subscriber's own brokerage on the guest card. Ours when left out. */ brokerage?: GuestCardBrokerage | null; /** Their brokerage on the lease confirmation and the two invoices. Ours when left out. */ documents?: DocumentBrokerage | null }) {
  const { agent, client } = payload;
  const doc = documents ?? LDR_DOCUMENTS;
  const head = documents ? documents.letterhead.split("\n") : undefined;
  if (kind === "guest_card") {
    const guest = payload.guest ?? blankGuestCard;
    const budget = toNumber(guest.budget);
    return <div className={`${paper} p-5`} data-leasing-doc="guest_card">
      <Letterhead title="GUEST CARD" lines={brokerage ? brokerage.letterhead.split("\n") : undefined}>Community: <b>{shown(guest.community)}</b><br />Date: <b>{longDate(today)}</b></Letterhead>
      <p className="mt-3 border-b border-[#e2dfd6] pb-3 text-[10px] leading-relaxed text-[#666]">{(brokerage ?? LDR_GUEST_CARD).intro}</p>
      <div className="mt-3 grid grid-cols-2 gap-4">
        <Block title="Referring Agent" name={agent.name} rows={[agent.email, agent.phone, (brokerage ?? LDR_GUEST_CARD).agentLine]} />
        <Block title="Prospect / Client" name={client.name} rows={[client.email, client.phone]} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Chip label="Community" value={guest.community} /><Chip label="Leasing Contact" value={guest.leasingContact} /><Chip label="Unit Type" value={guest.unitType} />
        <Chip label="Desired Move-In" value={guest.moveIn ? longDate(guest.moveIn) : ""} /><Chip label="Monthly Budget" value={budget !== null && budget > 0 ? `$${budget.toLocaleString("en-US")}` : ""} /><Chip label="Registered By" value={(brokerage ?? LDR_GUEST_CARD).registeredBy} />
      </div>
      {guest.notes.trim() && <div className="mt-3 rounded border border-[#e2dfd6] bg-[#faf9f6] px-2.5 py-2 text-[11px] text-[#444]"><div className={kicker}>Notes</div><div className="whitespace-pre-line">{guest.notes.trim()}</div></div>}
      <div className="mt-3 rounded border border-[#c9b37a] bg-[#fbf7ea] px-3 py-2 text-[11px] leading-relaxed"><strong className="block">{(brokerage ?? LDR_GUEST_CARD).noticeTitle}</strong>{(brokerage ?? LDR_GUEST_CARD).notice}</div>
      <DocFooter>{(brokerage ?? LDR_GUEST_CARD).footerName} • {shown(agent.name)}</DocFooter>
    </div>;
  }
  if (kind === "lease_confirmation") {
    const lease = payload.confirmation ?? blankLeaseConfirmation;
    const hasPercent = lease.percent.trim() !== "";
    return <div className={`${paper} p-5`} data-leasing-doc="lease_confirmation">
      <Letterhead title="LEASE CONFIRMATION" lines={head}>Community: <b>{shown(lease.community)}</b><br />Date: <b>{longDate(today)}</b></Letterhead>
      <div className="mt-3 grid grid-cols-2 gap-4"><Block title="Referring Agent" name={agent.name} rows={[agent.email, agent.phone]} /><Block title="Client / Resident" name={client.name} rows={[]} /></div>
      <div className="mt-3"><div className={kicker}>Confirmed Lease Details</div>
        <Line label="Move-In Date" value={lease.moveIn ? longDate(lease.moveIn) : ""} /><Line label="Unit Number" value={lease.unit} /><Line label="Monthly Rent" value={lease.rent.trim() ? `$${money2(lease.rent)}` : ""} />
        <Line label="Net Effective Rent (NER)" value={lease.ner.trim() ? `$${money2(lease.ner)}` : ""} /><Line label="Lease Term" value={lease.term.trim() ? `${lease.term.trim()} months` : ""} /><Line label="Payment Terms" value={doc.payTerms} />
      </div>
      <div className="mt-3"><div className={kicker}>Commission Agreement</div>
        <Line label="Commission Based On" value={hasPercent ? basisLabel(lease.basis) : ""} /><Line label="Commission Rate" value={hasPercent ? `${lease.percent.trim()}%` : ""} /><Line label="Commission Amount" value={lease.amount.trim() ? `$${money2(lease.amount)}` : ""} />
      </div>
      <div className="mt-3"><div className={kicker}>Property Management</div><Line label="Management Company" value={lease.management} /><Line label="Contact" value={lease.managerName} /></div>
      <div className="mt-3"><div className={kicker}>Confirmation &amp; Signature</div>
        <p className="mt-1 text-[10.5px] leading-relaxed text-[#555]">{doc.confirmationSignature}</p>
        <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-7 text-[9.5px] text-[#666]">{["Leasing Staff Signature", "Printed Name & Title", "Date", "Management Company"].map((label) => <div key={label} className="border-t border-[#1a1a1a] pt-1">{label}</div>)}</div>
      </div>
      <DocFooter>{doc.docFooter} • Agent: {shown(agent.name)}</DocFooter>
    </div>;
  }
  if (kind === "apartment_invoice") {
    const lease = payload.confirmation ?? blankLeaseConfirmation;
    const invoice = payload.invoice ?? blankApartmentInvoice(today);
    const remit = remitLines(invoice, doc);
    const vendor = vendorNote(invoice, doc);
    return <div className={`${paper} p-5`} data-leasing-doc="apartment_invoice">
      <Letterhead title="INVOICE" lines={head}><span className="whitespace-nowrap"># <b>{shown(invoice.number)}</b></span><br /><span className="whitespace-nowrap">Date: <b>{invoice.date ? longDate(invoice.date) : "—"}</b></span></Letterhead>
      <div className="mt-3 grid grid-cols-2 gap-4">
        <Block title="Bill To" name={lease.management} rows={[lease.managerName.trim() ? `Attn: ${lease.managerName.trim()}` : null, lease.billingAddress]} />
        <Block title="Referring Agent" name={agent.name} rows={[agent.email, agent.phone]} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4"><Chip label="Resident" value={client.name} /><Chip label="Unit" value={lease.unit} /><Chip label="Move-In" value={lease.moveIn ? longDate(lease.moveIn) : ""} /><Chip label="Term" value={lease.term.trim() ? `${lease.term.trim()} mo` : ""} /></div>
      <table className="mt-3 w-full border-collapse text-[11.5px]">
        <thead><tr className="border-b-2 border-[#1a1a1a] text-left text-[9.5px] uppercase tracking-wide text-[#666]"><th className="py-1.5">Description</th><th className="py-1.5 text-right">Amount</th></tr></thead>
        <tbody><tr className="border-b border-[#e2dfd6] align-top"><td className="py-2">Leasing commission — {shown(lease.community)}, Unit {shown(lease.unit)}<div className="text-[10px] text-[#666]">Rent: ${money2(lease.rent)} | NER: ${money2(lease.ner)} | {lease.percent.trim() || "0"}% of {basisLabel(lease.basis)}</div></td><td className="py-2 text-right font-medium">${money2(lease.amount)}</td></tr></tbody>
      </table>
      <div className="mt-2 ml-auto w-56 text-[11.5px]"><div className="flex justify-between py-1"><span className="text-[#555]">Payment Terms</span><span>{doc.payTerms}</span></div><div className="flex justify-between border-t-2 border-[#1a1a1a] py-1.5 text-[13px] font-bold"><span>Total Due</span><span data-invoice-total="true">${money2(lease.amount)}</span></div></div>
      {remit.length > 0 && <div className="mt-3 rounded border border-[#e2dfd6] bg-[#faf9f6] px-3 py-2 text-[11px]"><div className={kicker}>Remit To</div>{remit.map((row) => <div key={row} className="whitespace-pre-line">{row}</div>)}</div>}
      {vendor && <div className="mt-3 rounded border border-[#c9b37a] bg-[#fbf7ea] px-3 py-2 text-[11px] leading-relaxed"><strong className="block">{doc.vendorNoteTitle}</strong>{vendor}</div>}
      <DocFooter>{doc.docFooter} • {shown(agent.name)}</DocFooter>
    </div>;
  }
  const listing = payload.listing ?? blankListingInvoice(today);
  const pay = listingPaymentLines(listing, doc);
  const amount = money2(listing.amount);
  return <div className={`${paper} p-5`} data-leasing-doc="listing_invoice">
    <div className="flex items-start justify-between gap-4">
      <div><div className="text-[20px] font-light tracking-[0.14em] text-[#555]">INVOICE</div><div className="mt-1 break-words text-[13px] font-semibold">{doc.listingHeader[0]}</div><div className="text-[10.5px] leading-relaxed text-[#555]">{doc.listingHeader.slice(1).map((row) => <div key={row} className="break-words">{row}</div>)}</div></div>
      {doc.listingMark && <div className="border border-[#1a1a1a] px-3 py-2 text-center font-serif"><div className="text-[11px] font-bold tracking-[0.14em]">{doc.listingMark[0]}</div><div className="my-1 h-px bg-[#1a1a1a]" /><div className="text-[10px] tracking-[0.3em]">{doc.listingMark[1]}</div></div>}
    </div>
    <div className="mt-4 grid grid-cols-2 gap-4 bg-[#f3f1ea] px-3 py-2"><div><div className={kicker}>Bill to</div><div className="text-[12.5px] font-semibold">{shown(listing.ownerName)}</div></div><div><div className={kicker}>Ship to</div><div className="text-[12.5px] font-semibold">{shown(listing.ownerName)}</div></div></div>
    <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]"><div><div className={kicker}>Invoice no.</div>{shown(listing.number)}</div><div><div className={kicker}>Terms</div>{doc.payTerms}</div><div><div className={kicker}>Invoice date</div>{listing.date ? mdyDate(listing.date) : "—"}</div></div>
    <table className="mt-3 w-full border-collapse text-[11px]">
      <thead><tr className="border-b-2 border-[#1a1a1a] text-left text-[9.5px] uppercase tracking-wide text-[#666]"><th className="py-1.5 pr-1">#</th><th className="py-1.5 pr-1.5">Product or service</th><th className="py-1.5 pr-1.5">Description</th><th className="px-1 py-1.5 text-center">Qty</th><th className="py-1.5 pl-1.5 text-right">Rate</th><th className="py-1.5 pl-1.5 text-right">Amount</th></tr></thead>
      <tbody><tr className="border-b border-[#e2dfd6] align-top"><td className="py-2 pr-1">1.</td><td className="py-2 pr-1.5 font-semibold">Residential Lease Invoice</td><td className="py-2 pr-1.5">{shown(listing.address)}</td><td className="px-1 py-2 text-center">1</td><td className="py-2 pl-1.5 text-right">${amount}</td><td className="py-2 pl-1.5 text-right">${amount}</td></tr></tbody>
    </table>
    <div className="mt-2 ml-auto flex w-48 justify-between border-t-2 border-[#1a1a1a] py-1.5 text-[13px] font-bold"><span>Total</span><span data-invoice-total="true">${amount}</span></div>
    {pay.length > 0 && <div className="mt-3 text-[11px] leading-relaxed text-[#444]">{pay.map((row) => <div key={row}>{row}</div>)}</div>}
    {listing.note.trim() && <div className="mt-3"><div className={kicker}>Note to customer</div><div className="whitespace-pre-line text-[11px] text-[#444]">{listing.note.trim()}</div></div>}
    <DocFooter>{doc.listingFooter}</DocFooter>
  </div>;
}

/** Prints only the document: everything else on the page is hidden while the print dialog is open. */
function PrintRoot({ children }: { children: React.ReactNode }) {
  return createPortal(<div id="leasing-print-root">
    <style>{"@media screen{#leasing-print-root{display:none}}@media print{body.leasing-printing>*:not(#leasing-print-root){display:none!important}body.leasing-printing #leasing-print-root{display:block!important}@page{margin:12mm}}"}</style>
    {children}
  </div>, document.body);
}

/* ── the tool ──────────────────────────────────────────────────────── */

export function LeasingTools({ me, communities, start, onStarted }: { me: Me; communities: LocatorApartment[]; start: LeasingStart | null; onStarted: () => void }) {
  const { api, officeUtils, subscriber, guestCard, documents } = useOffice();
  /* An outside agent gets the guest card once My brokerage is complete, and the other three once "How my brokerage is paid" is too. Every one prints their own brokerage. */
  const kinds: readonly LeasingKind[] = subscriber && !documents ? ["guest_card"] : LEASING_KINDS;
  const brokerage = documents ?? LDR_DOCUMENTS;
  const help = subscriber ? LEASING_KIND_HELP_OUTSIDE : LEASING_KIND_HELP;
  const today = todayIso();
  const [kind, setKind] = useState<LeasingKind | null>(null);
  const [agent, setAgent] = useState<LeasingAgent>({ name: me.name, email: me.email ?? "", phone: prettyPhone(me.phoneE164) });
  const [client, setClient] = useState<LeasingClient>({ id: null, name: "", email: "", phone: "" });
  const [guest, setGuest] = useState<GuestCardFields>(blankGuestCard);
  const [lease, setLease] = useState<LeaseConfirmationFields>(blankLeaseConfirmation);
  const [invoice, setInvoice] = useState<ApartmentInvoiceFields>(blankApartmentInvoice(today));
  const [listing, setListing] = useState<ListingInvoiceFields>(blankListingInvoice(today, documents ?? undefined));
  const [handle, setHandle] = useState<string | null>(null);
  const [escorted, setEscorted] = useState(false);
  const [docIds, setDocIds] = useState<Partial<Record<LeasingKind, number>>>({});
  const [editAgent, setEditAgent] = useState(false);
  const [preview, setPreview] = useState(false);
  const docs = api.docs.useQuery(undefined, { staleTime: 30_000, retry: false });
  const nextNumber = api.nextInvoiceNumber.useQuery(undefined, { enabled: kind === "apartment_invoice" && !invoice.number, staleTime: 0, retry: false });
  const save = api.saveDoc.useMutation();
  const community = communities.find((apartment) => apartment.handle === handle) ?? null;
  /* A new invoice. An outside agent's starts on the way their brokerage said it is paid. */
  const freshInvoice = (sendTo: string): ApartmentInvoiceFields => ({ ...blankApartmentInvoice(today), sendTo, payMethod: documents ? documents.payMethods[0]?.key ?? "" : "" });

  useEffect(() => { if (kind === "apartment_invoice" && !invoice.number && nextNumber.data?.number) setInvoice((current) => (current.number ? current : { ...current, number: nextNumber.data.number })); }, [kind, invoice.number, nextNumber.data]);

  const pickCommunity = (apartment: LocatorApartment, withEscort = escorted) => {
    setHandle(apartment.handle);
    const contact = apartment.leasingContact;
    setGuest((current) => ({ ...current, community: apartment.named.name, leasingContact: contact.name ?? current.leasingContact, leasingEmail: contact.email ?? current.leasingEmail }));
    setLease((current) => ({
      ...current, community: apartment.named.name, management: apartment.named.managementCompany ?? current.management, managerName: current.managerName || contact.name || "",
      billingAddress: current.billingAddress || [apartment.named.address, [apartment.city, "TX", apartment.named.zip].filter(Boolean).join(" ")].filter(Boolean).join("\n"),
      leasingEmail: contact.email ?? current.leasingEmail, ...confirmationPayPrefill(apartment.commission, withEscort),
    }));
  };
  const typeCommunity = (name: string) => { setHandle(null); setGuest((current) => ({ ...current, community: name })); setLease((current) => ({ ...current, community: name })); };

  useEffect(() => {
    if (!start) return;
    setKind(start.kind);
    const apartment = start.handle ? communities.find((entry) => entry.handle === start.handle) : null;
    if (apartment) pickCommunity(apartment);
    const from = start.lease;
    if (from) {
      setClient(from.client);
      if (!apartment) typeCommunity(from.community);
      // What the lease already has wins over the pay on file: it is what was agreed for this client.
      setLease((current) => ({ ...current, community: current.community || from.community, unit: from.unit || current.unit, moveIn: from.moveIn || current.moveIn, rent: from.rent || current.rent, amount: from.amount || current.amount }));
      if (start.kind === "apartment_invoice") { setDocIds((current) => ({ ...current, apartment_invoice: undefined })); setInvoice((current) => (freshInvoice(current.sendTo))); }
    }
    onStarted();
    window.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  const payload: LeasingPayload = { agent, client, guest, confirmation: lease, invoice, listing };
  const blockers = kind ? leasingBlockers(kind, payload, brokerage) : [];
  const mismatch = commissionMismatch(lease);
  const text = kind === "guest_card" ? guestCardText(agent, client, guest, today, guestCard ?? undefined) : kind === "lease_confirmation" ? leaseConfirmationText(agent, client, lease, today, brokerage) : kind === "apartment_invoice" ? apartmentInvoiceText(agent, client, lease, invoice, brokerage) : kind === "listing_invoice" ? listingInvoiceText(listing, brokerage) : "";
  const sendTo = kind === "guest_card" ? guest.leasingEmail : kind === "lease_confirmation" ? lease.leasingEmail : kind === "apartment_invoice" ? invoice.sendTo || lease.leasingEmail : listing.ownerEmail;
  const subject = kind ? leasingSubject(kind, { clientName: client.name, community: kind === "guest_card" ? guest.community : lease.community, number: kind === "listing_invoice" ? listing.number : invoice.number, address: listing.address, brokerage: guestCard?.registeredBy, legalName: documents?.legalName }) : "";

  const persist = async (markSent: boolean): Promise<boolean> => {
    if (!kind) return false;
    const slim: LeasingPayload = kind === "guest_card" ? { agent, client, guest } : kind === "lease_confirmation" ? { agent, client, confirmation: lease } : kind === "apartment_invoice" ? { agent, client, confirmation: lease, invoice } : { agent, client: { id: null, name: "", email: "", phone: "" }, listing };
    try {
      const result = await save.mutateAsync({ id: docIds[kind] ?? null, kind, communityHandle: kind === "listing_invoice" ? null : handle, payload: slim as unknown as Record<string, unknown>, sentTo: sendTo || null, markSent });
      setDocIds((current) => ({ ...current, [kind]: result.id }));
      void officeUtils.docs.invalidate();
      if (result.lease) {
        void officeUtils.leases.invalidate();
        if (markSent) toast.success(result.lease.inFollowUpBoss ? `Lease: ${result.lease.stageLabel}. Follow Up Boss is up to date.` : `Lease: ${result.lease.stageLabel}. Follow Up Boss will catch up; see the Leases tab.`);
      }
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not save. Try again.");
      return false;
    }
  };
  const email = async () => { if (await persist(true)) window.location.href = mailtoHref({ to: sendTo, subject, body: text }); };
  const print = async () => {
    await persist(false);
    document.body.classList.add("leasing-printing");
    const done = () => { document.body.classList.remove("leasing-printing"); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.setTimeout(() => { window.print(); window.setTimeout(done, 1500); }, 50);
  };
  const copyText = async () => { try { await navigator.clipboard.writeText(text); toast.success("Copied."); } catch { toast.error("Copy did not work. Use Save PDF."); } await persist(false); };

  const reopen = (doc: NonNullable<typeof docs.data>[number]) => {
    const saved = doc.payload;
    setAgent(saved.agent); if (doc.kind !== "listing_invoice") setClient(saved.client);
    if (saved.guest) setGuest(saved.guest); if (saved.confirmation) setLease(saved.confirmation); if (saved.invoice) setInvoice(saved.invoice); if (saved.listing) setListing(saved.listing);
    setHandle(doc.communityHandle); setDocIds((current) => (doc.mine ? { ...current, [doc.kind]: doc.id } : current)); setKind(doc.kind); window.scrollTo({ top: 0 });
  };
  const startNew = (next: LeasingKind) => { setDocIds((current) => ({ ...current, [next]: undefined })); if (next === "apartment_invoice") setInvoice((current) => (freshInvoice(current.sendTo)));
    // Their own closing note, never ours (ours says a W-9 is attached), when the page opened before their brokerage had loaded.
    if (next === "listing_invoice" && documents) setListing((current) => (current.note === LDR_LEASING.listingNote ? { ...current, note: documents.listingNote } : current));
    setKind(next); window.scrollTo({ top: 0 }); };

  if (subscriber && !guestCard) return <div className="mt-4 rounded-2xl border border-gold/60 bg-card px-5 py-6 text-sm text-foreground" data-leasing-tools="needs-brokerage">
    <p className="font-serif text-lg font-semibold">Add your brokerage first</p>
    <p className="mt-1 text-muted-foreground">Your guest card prints your own brokerage's name, license number and broker. Fill in My brokerage on your account page, then come back.</p>
    <a href="/apartments/agents" className="mt-4 inline-flex min-h-12 items-center justify-center rounded-xl bg-gold px-5 text-base font-semibold text-primary-foreground">Go to my account</a>
  </div>;

  if (!kind) return <div className="mt-4" data-leasing-tools="picker">
    {subscriber && (documents
      ? <p className="mb-3 text-sm text-muted-foreground" data-leasing-subscriber-note="all">Every document prints {guestCard?.registeredBy}. After you send a lease confirmation or an invoice, mark that step on the Leases tab.</p>
      : <p className="mb-3 rounded-xl border border-gold/60 bg-card px-4 py-3 text-sm text-foreground" data-leasing-subscriber-note="guest-card-only">Your guest card prints {guestCard?.registeredBy}. To open the lease confirmation and the invoices, fill in <a href="/apartments/agents" className="font-semibold text-gold underline">How my brokerage is paid</a> on your account page.</p>)}
    <div className="grid gap-3 sm:grid-cols-2">{kinds.map((entry) => { const Icon = KIND_ICONS[entry]; return <button key={entry} type="button" onClick={() => startNew(entry)} className="flex min-h-20 items-start gap-3 rounded-2xl border border-border bg-card p-4 text-left hover:border-gold" data-leasing-kind={entry}>
      <Icon className="mt-0.5 h-6 w-6 shrink-0 text-gold" /><span><span className="block font-serif text-lg font-semibold text-foreground">{LEASING_KIND_LABELS[entry]}</span><span className="mt-0.5 block text-sm text-muted-foreground">{help[entry]}</span></span>
    </button>; })}</div>
    <h3 className="mt-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Saved</h3>
    {docs.isLoading && <p className="mt-2 text-sm text-muted-foreground">Loading…</p>}
    {docs.data && docs.data.length === 0 && <p className="mt-2 rounded-2xl border border-border bg-card px-5 py-6 text-center text-sm text-muted-foreground">Nothing saved yet. A document saves itself when you email, copy or print it.</p>}
    <ul className="mt-2 space-y-2" data-leasing-saved={docs.data?.length ?? 0}>{(docs.data ?? []).map((doc) => <li key={doc.id}><button type="button" onClick={() => reopen(doc)} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2 text-left hover:border-gold">
      <span className="min-w-0"><span className="block text-xs font-semibold uppercase tracking-wide text-gold">{LEASING_KIND_LABELS[doc.kind]}</span><span className="block truncate text-sm text-foreground">{doc.summary || "Untitled"}</span></span>
      <span className="shrink-0 text-right text-xs text-muted-foreground">{doc.sentAt ? "Sent " : ""}{new Date(doc.sentAt ?? doc.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" })}{doc.locatorName && !doc.mine ? <><br />{doc.locatorName}</> : null}</span>
    </button></li>)}</ul>
  </div>;

  const agentSummary = [agent.name, agent.phone, agent.email].filter(Boolean).join(" · ");
  return <div className="mt-4 pb-24" data-leasing-tools={kind}>
    <button type="button" onClick={() => setKind(null)} className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground underline"><ArrowLeft className="h-4 w-4" />All tools</button>
    <h2 className="mt-1 font-serif text-2xl font-semibold text-foreground">{LEASING_KIND_LABELS[kind]}</h2>
    <p className="mt-1 text-sm text-muted-foreground">{help[kind]}</p>

    <div className="mt-4 space-y-4 lg:max-w-2xl">
      <Group title="You">
        {!editAgent ? <div className="flex items-center justify-between gap-3"><p className="min-w-0 break-words text-sm text-foreground" data-leasing-agent="true">{agentSummary || "Add your name"}</p><button type="button" className="min-h-11 shrink-0 text-sm text-gold underline" onClick={() => setEditAgent(true)}>Edit</button></div> : <>
          <Text id="lt-agent-name" label="Your name" value={agent.name} onChange={(name) => setAgent({ ...agent, name })} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Text id="lt-agent-email" label="Your email" type="email" value={agent.email} onChange={(value) => setAgent({ ...agent, email: value })} />{kind !== "listing_invoice" && <Text id="lt-agent-phone" label="Your mobile" type="tel" value={agent.phone} onChange={(phone) => setAgent({ ...agent, phone })} />}</div>
        </>}
      </Group>

      {kind !== "listing_invoice" && <Group title="Client"><ClientPicker value={client} onChange={setClient} idPrefix="lt-client" required={false} /></Group>}

      {kind === "guest_card" && <Group title="Community and prospect">
        <CommunityField id="lt-gc-community" value={guest.community} communities={communities} onType={typeCommunity} onPick={pickCommunity} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Text id="lt-gc-contact" label="Leasing contact" value={guest.leasingContact} onChange={(leasingContact) => setGuest({ ...guest, leasingContact })} /><Text id="lt-gc-email" label="Leasing office email" type="email" inputMode="email" value={guest.leasingEmail} onChange={(leasingEmail) => setGuest({ ...guest, leasingEmail })} /></div>
        <div className="grid grid-cols-2 gap-3"><Text id="lt-gc-movein" label="Move-in date" type="date" value={guest.moveIn} onChange={(moveIn) => setGuest({ ...guest, moveIn })} /><Text id="lt-gc-budget" label="Monthly budget ($)" inputMode="numeric" placeholder="1800" value={guest.budget} onChange={(budget) => setGuest({ ...guest, budget })} /></div>
        <Field id="lt-gc-unit" label="Unit type"><select id="lt-gc-unit" className={selectClass} value={guest.unitType} onChange={(event) => setGuest({ ...guest, unitType: event.target.value })}><option value="">Select</option>{UNIT_TYPES.map((unit) => <option key={unit}>{unit}</option>)}</select></Field>
        <Field id="lt-gc-notes" label="Notes (optional)"><textarea id="lt-gc-notes" rows={3} className={areaClass} placeholder="Pet info, floor preference, accessibility needs" value={guest.notes} onChange={(event) => setGuest({ ...guest, notes: event.target.value })} /></Field>
      </Group>}

      {(kind === "lease_confirmation" || kind === "apartment_invoice") && <>
        <Group title="Community">
          <CommunityField id="lt-lc-community" value={lease.community} communities={communities} onType={typeCommunity} onPick={pickCommunity} />
          <Text id="lt-lc-mgmt" label="Management company" placeholder="e.g. Greystar" value={lease.management} onChange={(management) => setLease({ ...lease, management })} />
          <Text id="lt-lc-manager" label="Attn: general or leasing manager" value={lease.managerName} onChange={(managerName) => setLease({ ...lease, managerName })} />
          <Field id="lt-lc-address" label="Billing address"><textarea id="lt-lc-address" rows={2} className={areaClass} placeholder={"Street\nCity, State ZIP"} value={lease.billingAddress} onChange={(event) => setLease({ ...lease, billingAddress: event.target.value })} /></Field>
          <Text id="lt-lc-email" label="Leasing office email" type="email" inputMode="email" value={lease.leasingEmail} onChange={(leasingEmail) => setLease({ ...lease, leasingEmail })} />
        </Group>
        <Group title="Confirmed lease details">
          <div className="grid grid-cols-2 gap-3"><Text id="lt-lc-movein" label="Move-in date" type="date" value={lease.moveIn} onChange={(moveIn) => setLease({ ...lease, moveIn })} /><Text id="lt-lc-unit" label="Unit number" placeholder="214B" value={lease.unit} onChange={(unit) => setLease({ ...lease, unit })} /></div>
          <div className="grid grid-cols-2 gap-3"><Text id="lt-lc-rent" label="Monthly rent ($)" inputMode="decimal" placeholder="1800.00" value={lease.rent} onChange={(rent) => setLease({ ...lease, rent })} /><Text id="lt-lc-ner" label="Net effective rent ($)" inputMode="decimal" placeholder="1750.00" value={lease.ner} onChange={(ner) => setLease({ ...lease, ner })} /></div>
          <div className="grid grid-cols-2 gap-3"><Text id="lt-lc-term" label="Lease term (months)" inputMode="numeric" placeholder="12" value={lease.term} onChange={(term) => setLease({ ...lease, term })} /><Text id="lt-lc-terms" label="Payment terms" value={brokerage.payTerms} onChange={() => undefined} readOnly /></div>
        </Group>
        <Group title="Commission">
          {community && community.commission.escortPercent !== null && community.commission.escortPercent !== community.commission.percent && <Check id="lt-lc-escorted" label={`I escorted the client (${community.commission.escortPercent}% instead of ${community.commission.percent ?? 0}%)`} checked={escorted} onChange={(value) => { setEscorted(value); setLease((current) => ({ ...current, ...confirmationPayPrefill(community.commission, value), amount: "" })); }} />}
          <Field id="lt-lc-basis" label="Commission based on"><select id="lt-lc-basis" className={selectClass} value={lease.basis} onChange={(event) => setLease({ ...lease, basis: event.target.value as LeaseConfirmationFields["basis"] })}><option value="gross">Gross rent (monthly rent)</option><option value="ner">NER (net effective rent)</option></select></Field>
          <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
            <Text id="lt-lc-percent" label="Commission %" inputMode="decimal" placeholder="75" value={lease.percent} onChange={(percent) => setLease({ ...lease, percent })} />
            <Text id="lt-lc-amount" label="Commission $" inputMode="decimal" placeholder="1350.00" value={lease.amount} onChange={(amount) => setLease({ ...lease, amount })} />
            <Button type="button" variant="outline" className="min-h-12" data-leasing-calc="true" onClick={() => { const amount = commissionAmount(lease); if (amount === null) toast.error("Add the rent and the percent first."); else setLease({ ...lease, amount: amount.toFixed(2) }); }}>Calc</Button>
          </div>
          {mismatch && <p className="flex items-start gap-2 rounded-xl border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive" data-leasing-mismatch="true"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />% and $ do not match. Verify before emailing.</p>}
        </Group>
      </>}

      {kind === "apartment_invoice" && <>
        <Group title="Invoice details"><div className="grid grid-cols-2 gap-3"><Text id="lt-inv-number" label="Invoice #" placeholder={`${brokerage.invoiceLead}0001`} value={invoice.number} onChange={(number) => setInvoice({ ...invoice, number })} /><Text id="lt-inv-date" label="Invoice date" type="date" value={invoice.date} onChange={(date) => setInvoice({ ...invoice, date })} /></div><Text id="lt-inv-to" label="Send invoice to (email)" type="email" inputMode="email" placeholder={lease.leasingEmail || "manager@community.com"} value={invoice.sendTo} onChange={(sendTo) => setInvoice({ ...invoice, sendTo })} /></Group>
        <Group title="Vendor credentialing">
          <Check id="lt-inv-first" label="First invoice to this community" checked={invoice.firstInvoice} onChange={(firstInvoice) => setInvoice({ ...invoice, firstInvoice })} />
          {invoice.firstInvoice && <div className="space-y-3 rounded-xl border border-gold/60 bg-gold/10 p-3 text-sm text-foreground" data-leasing-vendor="true"><p><strong>Action required.</strong> {brokerage.vendorAction}</p>
            <Field id="lt-inv-portal" label="Vendor portal"><select id="lt-inv-portal" className={selectClass} value={invoice.portal} onChange={(event) => setInvoice({ ...invoice, portal: event.target.value })}><option value="">Select</option>{VENDOR_PORTALS.map((portal) => <option key={portal}>{portal}</option>)}</select></Field>
            {brokerage.ours && <Check id="lt-inv-steven" label="Steven has been notified to contact the GM or AM" checked={invoice.stevenNotified} onChange={(stevenNotified) => setInvoice({ ...invoice, stevenNotified })} />}</div>}
        </Group>
        <Group title="Payment method">
          <Field id="lt-inv-pay" label="Preferred remit method"><select id="lt-inv-pay" className={selectClass} value={invoice.payMethod} onChange={(event) => setInvoice({ ...invoice, payMethod: event.target.value as AnyPayMethod | "" })}><option value="">Select method</option>{brokerage.payMethods.map((method) => <option key={method.key} value={method.key}>{method.label}</option>)}</select></Field>
          <Field id="lt-inv-note" label="Additional notes (optional)"><textarea id="lt-inv-note" rows={2} className={areaClass} placeholder="e.g. Reference invoice # in memo." value={invoice.remitNote} onChange={(event) => setInvoice({ ...invoice, remitNote: event.target.value })} /></Field>
        </Group>
        <Group title="Before emailing">{brokerage.ours && <Check id="lt-inv-fub" label="Lease confirmation uploaded to FUB deal room" checked={invoice.inFub} onChange={(inFub) => setInvoice({ ...invoice, inFub })} />}<Check id="lt-inv-cert" label="All information is accurate and complete" checked={invoice.certified} onChange={(certified) => setInvoice({ ...invoice, certified })} /></Group>
      </>}

      {kind === "listing_invoice" && <>
        <Group title="Bill to (owner / client)"><Text id="lt-ll-owner" label="Client / owner name" value={listing.ownerName} onChange={(ownerName) => setListing({ ...listing, ownerName })} /><Text id="lt-ll-email" label="Client email" type="email" inputMode="email" placeholder="optional" value={listing.ownerEmail} onChange={(ownerEmail) => setListing({ ...listing, ownerEmail })} /></Group>
        <Group title="Invoice details"><div className="grid grid-cols-2 gap-3"><Text id="lt-ll-number" label="Invoice #" placeholder="1041" value={listing.number} onChange={(number) => setListing({ ...listing, number })} /><Text id="lt-ll-date" label="Invoice date" type="date" value={listing.date} onChange={(date) => setListing({ ...listing, date })} /></div></Group>
        <Group title="Service and property"><Text id="lt-ll-address" label="Property address (description)" placeholder="e.g. 136 Caterpillar" value={listing.address} onChange={(address) => setListing({ ...listing, address })} /><Text id="lt-ll-amount" label="Commission amount ($)" inputMode="decimal" placeholder="1725.00" value={listing.amount} onChange={(amount) => setListing({ ...listing, amount })} /></Group>
        <Group title="Payment instructions">{brokerage.listingPay.map((entry) => <Check key={entry.key} id={`lt-ll-${entry.key === "poBox" ? "po" : entry.key}`} label={entry.label} checked={listing[entry.key]} onChange={(value) => setListing({ ...listing, [entry.key]: value })} />)}</Group>
        <Group title="Note to customer"><textarea aria-label="Note to customer" rows={3} className={areaClass} value={listing.note} onChange={(event) => setListing({ ...listing, note: event.target.value })} /></Group>
      </>}
    </div>

    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-4 py-3 backdrop-blur" data-leasing-bar="true">
      <div className="mx-auto flex max-w-[1600px] items-center gap-3">
        {kind === "lease_confirmation" && <Button type="button" variant="outline" className="min-h-12 shrink-0" onClick={() => startNew("apartment_invoice")}>Invoice it</Button>}
        <Button type="button" className="min-h-12 flex-1 bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90" onClick={() => setPreview(true)}>Preview and send</Button>
      </div>
    </div>

    {preview && <Sheet title={LEASING_KIND_LABELS[kind]} onClose={() => setPreview(false)} wide>
      {blockers.length > 0 && <ul className="mb-3 space-y-1 rounded-xl border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive" data-leasing-blockers={blockers.length}>{blockers.map((blocker) => <li key={blocker} className="flex items-start gap-2"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />{blocker}</li>)}</ul>}
      <div className="overflow-hidden rounded-xl border border-border shadow-sm"><LeasingDocument kind={kind} payload={payload} today={today} brokerage={guestCard} documents={documents} /></div>
      <div className="mt-4 space-y-2">
        <Button type="button" disabled={blockers.length > 0 || save.isPending} className="min-h-14 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90" onClick={() => void email()} data-leasing-email="true"><Mail className="mr-2 h-5 w-5" />Email {sendTo ? `to ${sendTo}` : "it"}</Button>
        <div className="grid grid-cols-2 gap-2"><Button type="button" variant="outline" className="min-h-12" onClick={() => void print()}><Printer className="mr-2 h-4 w-4" />Save PDF</Button><Button type="button" variant="outline" className="min-h-12" onClick={() => void copyText()}><Copy className="mr-2 h-4 w-4" />Copy text</Button></div>
        <p className="text-xs text-muted-foreground">Email opens your mail app with the document typed in. To attach the PDF as well, tap Save PDF first, then attach it in the email.</p>
      </div>
      <PrintRoot><LeasingDocument kind={kind} payload={payload} today={today} brokerage={guestCard} documents={documents} /></PrintRoot>
    </Sheet>}
  </div>;
}
