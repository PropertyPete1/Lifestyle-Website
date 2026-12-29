import { useState } from "react";
import { toast } from "sonner";
import { Check, FileText, Plus, Receipt, RotateCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet } from "@/components/apartments/Sheet";
import { ClientPicker, type PickedClient } from "@/components/apartments/ClientPicker";
import { CommunityField, type LeasingStart } from "@/components/apartments/LeasingTools";
import type { ReportPayStart } from "@/components/apartments/ReportPay";
import { trpc } from "@/lib/trpc";
import { useOffice } from "@/components/apartments/officeApi";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import type { LocatorApartment } from "@shared/apartments";
import { LEASE_CANCELLED_LABEL, LEASE_STAGES, LEASE_STAGE_LABELS, centsLabel, type LeaseStage } from "@shared/apartmentsLeaseFlow";
import { invoiceDaysOut, invoiceOverdue, moneyBoard } from "@shared/apartmentsMoney";
import { percentFromLease } from "@shared/apartmentsPayReport";

/**
 * Leases (Dec 24, 2026). Peter, Dec 23: "As soon as a client signs the lease, it should go automatically in Follow
 * Up Boss's deals section... It should automatically update Follow Up Boss's deal section of where they are."
 * An agent taps "Client signed a lease" here; from then on the lease moves by itself as they email the lease
 * confirmation and the invoice from Tools, and its Follow Up Boss deal follows. Nobody opens Follow Up Boss.
 */

type Lease = inferRouterOutputs<AppRouter>["apartments"]["locator"]["leases"][number];

const dollars = (cents: number | null) => (cents ? (cents / 100).toFixed(2) : "");
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }) : null);
const moveInLabel = (value: string | null) => (value ? new Date(`${value}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : null);
/** The five steps an agent sees; "in QuickBooks" is the broker's and shows as a tick on the last one. */
const TRACK: LeaseStage[] = ["approved", "moved_in", "ready_to_invoice", "invoice_out", "paid"];
const TRACK_SHORT: Record<LeaseStage, string> = { approved: "Signed", moved_in: "Moved in", ready_to_invoice: "Ready", invoice_out: "Invoiced", paid: "Paid", entered_qb: "Paid" };

function Track({ stage }: { stage: LeaseStage }) {
  const at = Math.min(LEASE_STAGES.indexOf(stage), TRACK.length - 1);
  return <ol className="mt-3 grid grid-cols-5 gap-1" aria-label={`Stage: ${LEASE_STAGE_LABELS[stage]}`} data-lease-track={stage}>
    {TRACK.map((step, index) => <li key={step} className="min-w-0">
      <span className={`block h-1.5 rounded-full ${index <= at ? "bg-gold" : "bg-secondary"}`} />
      <span className={`mt-1 block truncate text-[11px] ${index === at ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{TRACK_SHORT[step]}</span>
    </li>)}
  </ol>;
}

function SignedSheet({ communities, onClose, onSaved }: { communities: LocatorApartment[]; onClose: () => void; onSaved: () => void }) {
  const { api, subscriber } = useOffice();
  const [client, setClient] = useState<PickedClient>({ id: null, name: "", email: "", phone: "" });
  const [community, setCommunity] = useState<{ name: string; handle: string | null }>({ name: "", handle: null });
  const [form, setForm] = useState({ unit: "", moveIn: "", rent: "", commission: "" });
  const save = api.leaseSigned.useMutation({
    onSuccess: (lease) => { toast.success(subscriber ? "Lease saved." : lease.followUpBoss.inStep ? "Lease saved. It is in Follow Up Boss." : "Lease saved. Follow Up Boss will catch up."); onSaved(); onClose(); },
    onError: (error) => toast.error(error.message || "That did not save."),
  });
  return <Sheet title="Client signed a lease" onClose={onClose}>
    <form className="space-y-3" data-lease-signed-form="true" onSubmit={(event) => {
      event.preventDefault();
      if (community.name.trim().length < 2) { toast.error("Add the community."); return; }
      save.mutate({ clientName: client.name.trim(), clientPhone: client.phone.trim() || null, clientEmail: client.email.trim() || null, fubPersonId: client.id, communityHandle: community.handle, communityName: community.name.trim(), unit: form.unit.trim() || null, moveInDate: form.moveIn || null, rent: form.rent.trim() || null, commission: form.commission.trim() || null });
    }}>
      <ClientPicker value={client} onChange={setClient} idPrefix="lease-client" />
      <CommunityField id="lease-community" value={community.name} communities={communities} onType={(name) => setCommunity({ name, handle: null })} onPick={(apartment) => setCommunity({ name: apartment.named.name, handle: apartment.handle })} />
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="lease-unit">Unit</Label><Input id="lease-unit" placeholder="214B" value={form.unit} onChange={(event) => setForm({ ...form, unit: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
        <div><Label htmlFor="lease-movein">Move-in date</Label><Input id="lease-movein" type="date" value={form.moveIn} onChange={(event) => setForm({ ...form, moveIn: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
        <div><Label htmlFor="lease-rent">Monthly rent ($)</Label><Input id="lease-rent" inputMode="decimal" placeholder="1800" value={form.rent} onChange={(event) => setForm({ ...form, rent: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
        <div><Label htmlFor="lease-commission">Commission ($)</Label><Input id="lease-commission" inputMode="decimal" placeholder="1350" value={form.commission} onChange={(event) => setForm({ ...form, commission: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
      </div>
      <p className="text-xs text-muted-foreground">Only the client and the community are needed now. The rest can wait until the office confirms it.</p>
      <Button type="submit" disabled={save.isPending} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{save.isPending ? "Saving…" : "Save the lease"}</Button>
    </form>
  </Sheet>;
}

function DetailsSheet({ lease, onClose, onSaved }: { lease: Lease; onClose: () => void; onSaved: () => void }) {
  const { api } = useOffice();
  const [form, setForm] = useState({ unit: lease.unit ?? "", moveIn: lease.moveInDate ?? "", rent: dollars(lease.rentCents), commission: dollars(lease.commissionCents) });
  const save = api.updateLease.useMutation({ onSuccess: () => { toast.success("Saved"); onSaved(); onClose(); }, onError: (error) => toast.error(error.message || "That did not save.") });
  return <Sheet title={`${lease.clientName} · ${lease.communityName}`} onClose={onClose}>
    <form className="space-y-3" data-lease-details-form="true" onSubmit={(event) => { event.preventDefault(); save.mutate({ id: lease.id, unit: form.unit.trim() || null, moveInDate: form.moveIn || null, rent: form.rent.trim() || null, commission: form.commission.trim() || null }); }}>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="lease-edit-unit">Unit</Label><Input id="lease-edit-unit" value={form.unit} onChange={(event) => setForm({ ...form, unit: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
        <div><Label htmlFor="lease-edit-movein">Move-in date</Label><Input id="lease-edit-movein" type="date" value={form.moveIn} onChange={(event) => setForm({ ...form, moveIn: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
        <div><Label htmlFor="lease-edit-rent">Monthly rent ($)</Label><Input id="lease-edit-rent" inputMode="decimal" value={form.rent} onChange={(event) => setForm({ ...form, rent: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
        <div><Label htmlFor="lease-edit-commission">Commission ($)</Label><Input id="lease-edit-commission" inputMode="decimal" value={form.commission} onChange={(event) => setForm({ ...form, commission: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
      </div>
      <p className="text-xs text-muted-foreground">Once they have moved in and all three are filled (rent, commission, move-in date), the lease is ready to invoice.</p>
      <Button type="submit" disabled={save.isPending} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{save.isPending ? "Saving…" : "Save"}</Button>
    </form>
  </Sheet>;
}

function PaidSheet({ lease, onClose, onSaved }: { lease: Lease; onClose: () => void; onSaved: () => void }) {
  const { api } = useOffice();
  const [amount, setAmount] = useState(dollars(lease.commissionCents));
  const save = api.leaseStep.useMutation({ onSuccess: () => { toast.success("Payment recorded"); onSaved(); onClose(); }, onError: (error) => toast.error(error.message || "That did not save.") });
  return <Sheet title="Record the payment" onClose={onClose}>
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); save.mutate({ id: lease.id, step: "paid", done: true, paid: amount.trim() || null }); }}>
      <p className="text-sm text-foreground">{lease.communityName} paid for {lease.clientName}{lease.invoiceNumber ? ` (invoice ${lease.invoiceNumber})` : ""}.</p>
      <div><Label htmlFor="lease-paid-amount">Amount received ($)</Label><Input id="lease-paid-amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} className="mt-1 min-h-12 text-base" /></div>
      <Button type="submit" disabled={save.isPending} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{save.isPending ? "Saving…" : "Mark as paid"}</Button>
    </form>
  </Sheet>;
}

/**
 * "This lease fell through" asks once, on the page itself (a browser's own pop-up does nothing in some app windows).
 * It says in plain words what happens: the lease is kept, the money and reminders drop it, and its deal leaves Follow Up Boss.
 */
function FellThroughSheet({ lease, onClose, onSaved }: { lease: Lease; onClose: () => void; onSaved: () => void }) {
  const { api, subscriber } = useOffice();
  const save = api.leaseFellThrough.useMutation({
    onSuccess: (after) => { toast.success(subscriber || after.followUpBoss.inStep ? "Marked as fell through." : "Marked as fell through. Follow Up Boss will catch up."); onSaved(); onClose(); },
    onError: (error) => toast.error(error.message || "That did not save."),
  });
  return <Sheet title="This lease fell through?" onClose={onClose}>
    <div className="space-y-3" data-lease-fell-sheet="true">
      <p className="text-sm text-foreground">{lease.clientName} at {lease.communityName}.</p>
      <p className="text-sm text-muted-foreground">{subscriber ? "The lease is kept under “Fell through” and leaves your money board and reminders. You can put it back." : "The lease is kept under “Fell through” and leaves the money board and reminders. Its deal is taken out of Follow Up Boss; nothing else on the client changes there. You can put it back."}</p>
      <Button type="button" disabled={save.isPending} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90" onClick={() => save.mutate({ id: lease.id })} data-lease-fell-yes="true">{save.isPending ? "Saving…" : "Yes, it fell through"}</Button>
      <Button type="button" variant="outline" className="min-h-12 w-full text-base" onClick={onClose}>No, keep it</Button>
    </div>
  </Sheet>;
}

/** A lease that fell through: what it was, when it was marked, where its Follow Up Boss deal stands, and the way back. */
function FellCard({ lease, busy, onBack, onRetry }: { lease: Lease; busy: boolean; onBack: () => void; onRetry: () => void }) {
  const { subscriber } = useOffice();
  const facts = [lease.unit ? `Unit ${lease.unit}` : null, moveInLabel(lease.moveInDate) ? `Move-in was ${moveInLabel(lease.moveInDate)}` : null, `Was: ${LEASE_STAGE_LABELS[lease.stage].toLowerCase()}`].filter(Boolean);
  return <li className="rounded-2xl border border-border bg-card p-4" data-lease={lease.id} data-lease-stage="fell_through">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="break-words font-serif text-lg font-semibold leading-tight text-foreground">{lease.clientName}</h3>
        <p className="break-words text-sm text-foreground">{lease.communityName}</p>
      </div>
      <span className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted-foreground">{LEASE_CANCELLED_LABEL}</span>
    </div>
    <p className="mt-1 text-sm text-muted-foreground">{facts.join(" · ")}{lease.locatorName && !lease.mine ? ` · ${lease.locatorName}` : ""}</p>
    <p className="mt-2 text-sm text-foreground">Marked {day(lease.cancelledAt)}{lease.cancelledByName ? ` by ${lease.cancelledByName}` : ""}. It is not in the money board.</p>
    <div className="mt-3 flex flex-wrap gap-2"><Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={onBack} data-lease-back="true">Put it back</Button></div>
    <div className="mt-3 border-t border-border pt-2 text-xs">
      {subscriber ? <span className="text-muted-foreground" data-lease-fub="none">Kept in your office</span> : lease.followUpBoss.inStep
        ? <span className="text-muted-foreground" data-lease-fub="out">{lease.followUpBoss.stageName}</span>
        : <span className="inline-flex min-w-0 items-start gap-1.5 text-foreground" data-lease-fub="behind"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" /><span className="min-w-0 break-words">Its deal is still in Follow Up Boss{lease.followUpBoss.problem ? `: ${lease.followUpBoss.problem}` : "."}</span>
          <button type="button" disabled={busy} onClick={onRetry} className="inline-flex min-h-8 shrink-0 items-center gap-1 text-gold underline"><RotateCw className="h-3.5 w-3.5" />Try again</button></span>}
    </div>
  </li>;
}

function LeaseCard({ lease, broker, busy, onTool, onDetails, onPaid, onStep, onQb, onRetry, onReportPay, onFell }: {
  lease: Lease; broker: boolean; busy: boolean; onFell: () => void; onTool: (kind: "lease_confirmation" | "apartment_invoice") => void; onDetails: () => void; onPaid: () => void; onReportPay: (() => void) | null;
  onStep: (step: "confirmation_sent" | "invoice_sent" | "paid", done: boolean) => void; onQb: (done: boolean) => void; onRetry: () => void;
}) {
  /* An outside agent's lease lives here only: no Follow Up Boss line, and the steps are marked by hand (making their lease confirmation or invoice in Tools does not move the lease; they tap the step). */
  const { subscriber, documents } = useOffice();
  const gold = "min-h-11 bg-gold text-primary-foreground hover:bg-gold/90";
  const facts = [lease.unit ? `Unit ${lease.unit}` : null, moveInLabel(lease.moveInDate) ? `Move-in ${moveInLabel(lease.moveInDate)}` : null, lease.rentCents ? `${centsLabel(lease.rentCents)}/mo` : null, lease.commissionCents ? `Commission ${centsLabel(lease.commissionCents)}` : null].filter(Boolean);
  /* The last step taken, so a wrong tap can be taken back. */
  const undo: { label: string; run: () => void } | null = lease.stage === "entered_qb" ? (broker ? { label: "Not in QuickBooks yet", run: () => onQb(false) } : null)
    : lease.stage === "paid" ? { label: "Not paid yet", run: () => onStep("paid", false) }
    : lease.stage === "invoice_out" ? { label: "Invoice not sent yet", run: () => onStep("invoice_sent", false) }
    : lease.stage === "moved_in" || lease.stage === "ready_to_invoice" ? { label: "Not moved in yet", run: () => onStep("confirmation_sent", false) } : null;
  return <li className="rounded-2xl border border-border bg-card p-4" data-lease={lease.id} data-lease-stage={lease.stage}>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="break-words font-serif text-lg font-semibold leading-tight text-foreground">{lease.clientName}</h3>
        <p className="break-words text-sm text-foreground">{lease.communityName}</p>
      </div>
      <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${lease.stage === "paid" || lease.stage === "entered_qb" ? "bg-gold text-primary-foreground" : "border border-gold/70 text-foreground"}`}>{LEASE_STAGE_LABELS[lease.stage]}</span>
    </div>
    <p className="mt-1 text-sm text-muted-foreground">{facts.join(" · ") || "No details yet"}{lease.locatorName && !lease.mine ? ` · ${lease.locatorName}` : ""}</p>
    <Track stage={lease.stage} />
    {lease.nextStep && <p className="mt-3 text-sm text-foreground" data-lease-next="true"><span className="font-semibold">Next:</span> {lease.stage === "moved_in" && lease.missing.length ? `Add the ${lease.missing.length > 1 ? `${lease.missing.slice(0, -1).join(", ")} and ${lease.missing[lease.missing.length - 1]}` : lease.missing[0]}.` : lease.nextStep}</p>}
    {lease.stage === "invoice_out" && <p className={`mt-1 text-xs ${invoiceOverdue(lease) ? "font-semibold text-destructive" : "text-muted-foreground"}`} data-lease-overdue={invoiceOverdue(lease)}>Invoice {lease.invoiceNumber ?? ""} sent {day(lease.invoiceSentAt)}{invoiceOverdue(lease) ? `, ${invoiceDaysOut(lease)} days ago. Overdue: call the office.` : "."}</p>}
    {(lease.stage === "paid" || lease.stage === "entered_qb") && <p className="mt-3 text-sm text-foreground">{centsLabel(lease.paidCents)} received {day(lease.paidAt)}.{lease.stage === "entered_qb" ? " In QuickBooks." : ""}</p>}

    <div className="mt-3 flex flex-wrap gap-2">
      {lease.stage === "approved" && subscriber && <Button type="button" className={gold} disabled={busy} onClick={() => onStep("confirmation_sent", true)} data-lease-step="moved-in"><Check className="mr-1.5 h-4 w-4" />They moved in</Button>}
      {lease.stage === "approved" && subscriber && documents && <Button type="button" variant="outline" className="min-h-11" onClick={() => onTool("lease_confirmation")} data-lease-tool="lease_confirmation"><FileText className="mr-1.5 h-4 w-4" />Lease confirmation</Button>}
      {lease.stage === "approved" && !subscriber && <>
        <Button type="button" className={gold} onClick={() => onTool("lease_confirmation")}><FileText className="mr-1.5 h-4 w-4" />Lease confirmation</Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => onStep("confirmation_sent", true)}>Already sent it</Button>
      </>}
      {lease.stage === "moved_in" && <Button type="button" className={gold} onClick={onDetails}>Fill in the details</Button>}
      {lease.stage === "ready_to_invoice" && subscriber && <Button type="button" className={gold} disabled={busy} onClick={() => onStep("invoice_sent", true)} data-lease-step="invoiced"><Receipt className="mr-1.5 h-4 w-4" />I sent the invoice</Button>}
      {lease.stage === "ready_to_invoice" && subscriber && documents && <Button type="button" variant="outline" className="min-h-11" onClick={() => onTool("apartment_invoice")} data-lease-tool="apartment_invoice"><Receipt className="mr-1.5 h-4 w-4" />Make the invoice</Button>}
      {lease.stage === "ready_to_invoice" && !subscriber && <>
        <Button type="button" className={gold} onClick={() => onTool("apartment_invoice")}><Receipt className="mr-1.5 h-4 w-4" />Invoice it</Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => onStep("invoice_sent", true)}>Already sent it</Button>
      </>}
      {lease.stage === "invoice_out" && <Button type="button" className={gold} onClick={onPaid}><Check className="mr-1.5 h-4 w-4" />Record the payment</Button>}
      {lease.stage === "paid" && broker && <Button type="button" className={gold} disabled={busy} onClick={() => onQb(true)} data-lease-qb="true">Entered in QB</Button>}
      {lease.stage !== "moved_in" && lease.stage !== "entered_qb" && <Button type="button" variant="outline" className="min-h-11" onClick={onDetails}>Details</Button>}
    </div>

    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border pt-2 text-xs">
      {subscriber ? <span className="text-muted-foreground" data-lease-fub="none">Kept in your office</span> : lease.followUpBoss.inStep
        ? <span className="text-muted-foreground" data-lease-fub="in-step">In Follow Up Boss: {lease.followUpBoss.stageName}</span>
        : <span className="inline-flex min-w-0 items-start gap-1.5 text-foreground" data-lease-fub="behind"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" /><span className="min-w-0 break-words">Not in Follow Up Boss yet{lease.followUpBoss.problem ? `: ${lease.followUpBoss.problem}` : "."}</span>
          <button type="button" disabled={busy} onClick={onRetry} className="inline-flex min-h-8 shrink-0 items-center gap-1 text-gold underline"><RotateCw className="h-3.5 w-3.5" />Try again</button></span>}
      <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {onReportPay && <button type="button" onClick={onReportPay} className="min-h-8 text-gold underline" data-lease-report-pay="true">Report this pay</button>}
        {lease.stage !== "paid" && lease.stage !== "entered_qb" && <button type="button" disabled={busy} onClick={onFell} className="min-h-8 text-muted-foreground underline" data-lease-fell="true">This lease fell through</button>}
        {undo && <button type="button" disabled={busy} onClick={() => { if (window.confirm(`${undo.label}? This moves the lease back one step.`)) undo.run(); }} className="min-h-8 text-muted-foreground underline" data-lease-undo="true">Undo: {undo.label.charAt(0).toLowerCase() + undo.label.slice(1)}</button>}
      </span>
    </div>
  </li>;
}

export function Leases({ communities, broker, onTool, onReportPay }: { communities: LocatorApartment[]; broker: boolean; onTool: (start: LeasingStart) => void; onReportPay: (start: ReportPayStart) => void }) {
  const { api, officeUtils, subscriber } = useOffice();
  const leases = api.leases.useQuery(undefined, { staleTime: 15_000 });
  const refresh = () => { void officeUtils.leases.invalidate(); };
  const [adding, setAdding] = useState(false);
  const [details, setDetails] = useState<Lease | null>(null);
  const [paying, setPaying] = useState<Lease | null>(null);
  const [falling, setFalling] = useState<Lease | null>(null);
  const [show, setShow] = useState<"open" | "paid" | "fell">("open");
  const onError = (error: { message: string }) => toast.error(error.message || "That did not save.");
  const step = api.leaseStep.useMutation({ onSuccess: refresh, onError });
  const qb = api.leaseEnteredInQb.useMutation({ onSuccess: refresh, onError });
  const retry = api.retryLease.useMutation({ onSuccess: (lease) => { if (lease.followUpBoss.inStep) toast.success("Follow Up Boss is up to date."); else toast.error(lease.followUpBoss.problem ?? "Follow Up Boss did not take it. Try again later."); refresh(); }, onError });
  const back = api.leaseFellThrough.useMutation({ onSuccess: () => { toast.success("The lease is back."); refresh(); }, onError });
  const busy = step.isPending || qb.isPending || retry.isPending || back.isPending;
  const all = leases.data ?? [];
  /* A lease that fell through sits under its own heading, never with the open or the paid ones. */
  const fell = all.filter((lease) => lease.cancelledAt);
  const live = all.filter((lease) => !lease.cancelledAt);
  const done = (lease: Lease) => lease.stage === "paid" || lease.stage === "entered_qb";
  const open = live.filter((lease) => !done(lease));
  const view = show === "fell" && fell.length === 0 ? "open" : show;
  const shown = view === "open" ? open : view === "paid" ? live.filter(done) : fell;
  /* The money board: this agent's own by default; a team lead or the broker can switch to everyone's. */
  const [team, setTeam] = useState(false);
  const others = all.some((lease) => !lease.mine);
  const board = moneyBoard(team ? all : all.filter((lease) => lease.mine));
  const tiles = [
    { key: "ready", label: "Ready to invoice", cents: board.readyCents, sub: board.ready === 1 ? "1 lease" : `${board.ready} leases`, alert: false },
    { key: "owed", label: "Owed to you", cents: board.owedCents, sub: board.owed === 1 ? "1 invoice out" : `${board.owed} invoices out`, alert: false },
    { key: "overdue", label: "Overdue", cents: board.overdueCents, sub: board.overdue === 0 ? "none past 30 days" : board.overdue === 1 ? "1 past 30 days" : `${board.overdue} past 30 days`, alert: board.overdue > 0 },
    { key: "paid", label: "Paid this month", cents: board.paidThisMonthCents, sub: board.paidThisMonth === 1 ? "1 lease" : `${board.paidThisMonth} leases`, alert: false },
  ];
  const openTool = (lease: Lease, kind: "lease_confirmation" | "apartment_invoice") => onTool({
    kind, handle: lease.communityHandle,
    lease: { client: { id: lease.clientId, name: lease.clientName, email: lease.clientEmail ?? "", phone: lease.clientPhone ?? "" }, community: lease.communityName, unit: lease.unit ?? "", moveIn: lease.moveInDate ?? "", rent: dollars(lease.rentCents), amount: dollars(lease.commissionCents) },
  });

  /* "Report this pay" on a lease at a community we have on the site. A paid lease offers the percent it worked out to; nothing is filled in until the agent taps it. */
  const reportPay = (lease: Lease) => {
    if (!lease.communityHandle || subscriber) return null;
    const handle = lease.communityHandle;
    const paid = lease.paidAt ? lease.paidCents ?? lease.commissionCents : null;
    const percent = percentFromLease(lease.rentCents, paid);
    return () => onReportPay({
      handle, name: lease.communityName, apartment: communities.find((apartment) => apartment.handle === handle) ?? null,
      suggestion: percent !== null && paid ? { percent, line: `${lease.clientName}'s lease paid ${centsLabel(paid)} on ${centsLabel(lease.rentCents)} rent. That is ${percent}%.` } : null,
    });
  };

  return <div className="mt-4" data-leases="true">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 text-sm text-muted-foreground">{subscriber ? "Tap the button when a client signs. Mark each step as it happens and the money board keeps count of what you are owed." : "Tap the button when a client signs. The lease moves along as you email the lease confirmation and the invoice, and Follow Up Boss keeps up by itself."}</p>
      <Button type="button" className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90 sm:w-auto" onClick={() => setAdding(true)} data-lease-add="true"><Plus className="mr-1.5 h-5 w-5" />Client signed a lease</Button>
    </div>
    {all.length > 0 && <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-money-board={team ? "team" : "mine"}>
      {tiles.map((tile) => <div key={tile.key} className={`rounded-2xl border bg-card px-4 py-3 ${tile.alert ? "border-destructive/60" : "border-border"}`} data-money={tile.key}>
        <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{tile.key === "owed" && team ? "Owed" : tile.label}</dt>
        <dd className={`mt-0.5 font-serif text-2xl font-semibold ${tile.alert ? "text-destructive" : "text-foreground"}`}>{tile.cents > 0 ? centsLabel(tile.cents) : "$0"}</dd>
        <dd className="text-xs text-muted-foreground">{tile.sub}</dd>
      </div>)}
    </dl>}
    {all.length > 0 && <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex rounded-xl border border-border bg-card p-1" role="group" aria-label="Which leases">
        {(fell.length ? ["open", "paid", "fell"] as const : ["open", "paid"] as const).map((name) => <button key={name} type="button" aria-pressed={view === name} onClick={() => setShow(name)} data-lease-show={name} className={`min-h-10 rounded-lg px-3 text-sm font-medium sm:px-4 ${view === name ? "bg-gold text-primary-foreground" : "text-foreground"}`}>{name === "open" ? `Open (${open.length})` : name === "paid" ? `Paid (${live.length - open.length})` : `${LEASE_CANCELLED_LABEL} (${fell.length})`}</button>)}
      </div>
      {others && <div className="flex rounded-xl border border-border bg-card p-1" role="group" aria-label="Whose money">
        {([false, true] as const).map((value) => <button key={String(value)} type="button" aria-pressed={team === value} onClick={() => setTeam(value)} className={`min-h-10 rounded-lg px-4 text-sm font-medium ${team === value ? "bg-gold text-primary-foreground" : "text-foreground"}`}>{value ? "Whole team" : "Mine"}</button>)}
      </div>}
    </div>}
    {leases.isLoading && <p className="mt-6 text-sm text-muted-foreground">Loading leases…</p>}
    {leases.isError && <p className="mt-6 rounded-2xl border border-border bg-card px-5 py-6 text-center text-sm text-foreground">Leases did not load. Pull down to refresh.</p>}
    {leases.data && all.length === 0 && <p className="mt-6 rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground" data-leases-empty="true">{subscriber ? "No leases yet. When a client signs, tap “Client signed a lease” and it is tracked here until you are paid." : "No leases yet. When a client signs, tap “Client signed a lease” and it goes into Follow Up Boss for you."}</p>}
    {all.length > 0 && shown.length === 0 && <p className="mt-6 rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">{view === "open" ? (live.length > open.length ? "Nothing open. Every lease is paid." : "Nothing open.") : "Nothing paid yet."}</p>}
    <ul className="mt-4 grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">{shown.map((lease) => lease.cancelledAt
      ? <FellCard key={lease.id} lease={lease} busy={busy} onBack={() => back.mutate({ id: lease.id, back: true })} onRetry={() => retry.mutate({ id: lease.id })} />
      : <LeaseCard key={lease.id} onFell={() => setFalling(lease)} lease={lease} broker={broker} busy={busy} onTool={(kind) => openTool(lease, kind)} onDetails={() => setDetails(lease)} onPaid={() => setPaying(lease)} onReportPay={reportPay(lease)}
      onStep={(name, value) => step.mutate({ id: lease.id, step: name, done: value })} onQb={(value) => qb.mutate({ id: lease.id, done: value })} onRetry={() => retry.mutate({ id: lease.id })} />)}</ul>

    {adding && <SignedSheet communities={communities} onClose={() => setAdding(false)} onSaved={refresh} />}
    {details && <DetailsSheet lease={details} onClose={() => setDetails(null)} onSaved={refresh} />}
    {falling && <FellThroughSheet lease={falling} onClose={() => setFalling(null)} onSaved={refresh} />}
    {paying && <PaidSheet lease={paying} onClose={() => setPaying(null)} onSaved={refresh} />}
  </div>;
}
