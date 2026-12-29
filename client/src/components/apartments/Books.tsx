import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Download, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { useOffice } from "@/components/apartments/officeApi";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { BROKER_FILTERS, BROKER_FILTER_LABELS, brokerCsv, brokerMatches, brokerRows, brokerSummary, type BrokerFilter } from "@shared/apartmentsBroker";
import { LEASE_CANCELLED_LABEL, LEASE_STAGE_LABELS, centsLabel } from "@shared/apartmentsLeaseFlow";
import { invoiceDaysOut, invoiceOverdue } from "@shared/apartmentsMoney";
import { centralToday, dayLabel } from "@shared/apartmentsPayReport";

/**
 * Books (Dec 24, 2026). Peter, Dec 23: "Steven should have his own... apartment view, and he can see all the
 * invoices and everything. And everything's nice and organized on Steven's screen."
 *
 * Every agent's leases and invoices in one table, totals per agent and for the brokerage, and the Follow Up Boss
 * pipeline the sync found. Only the broker and team leads get this tab, and the server refuses anyone else; an
 * agent sees their own money on the Leases tab. "Entered in QB" is the broker's button alone.
 */

type BookLease = inferRouterOutputs<AppRouter>["apartments"]["locator"]["books"]["leases"][number];

const money = (cents: number) => (cents > 0 ? centsLabel(cents) : "$0");
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }) : "");
const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

function PipelineLine() {
  const { api } = useOffice();
  const pipeline = api.leasePipeline.useQuery(undefined, { staleTime: 5 * 60_000, retry: false });
  const state = pipeline.isLoading ? "loading" : pipeline.data?.ok ? "ok" : "problem";
  return <p className={`flex items-start gap-2 rounded-xl border bg-card px-4 py-3 text-sm ${state === "problem" ? "border-destructive/60 text-foreground" : "border-border text-foreground"}`} data-books-pipeline={state}>
    {state === "ok" ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-gold" /> : state === "problem" ? <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /> : null}
    <span className="min-w-0 break-words">{pipeline.isLoading ? "Checking which Follow Up Boss pipeline is in use…" : pipeline.data?.line ?? "Could not check Follow Up Boss just now. Leases are still saved here."}</span>
  </p>;
}

export function Books() {
  const { api, officeUtils } = useOffice();
  const books = api.books.useQuery(undefined, { staleTime: 15_000, retry: false });
  const refresh = () => { void officeUtils.books.invalidate(); void officeUtils.leases.invalidate(); };
  const qb = api.leaseEnteredInQb.useMutation({ onSuccess: () => { toast.success("Marked as entered in QuickBooks."); refresh(); }, onError: (error) => toast.error(error.message || "That did not save.") });
  const [filter, setFilter] = useState<BrokerFilter>("all");
  const [agent, setAgent] = useState<number | null>(null);
  const all = books.data?.leases ?? [];
  const canEnterQb = books.data?.canEnterQb ?? false;
  const summary = useMemo(() => brokerSummary(all), [all]);
  const rows = useMemo(() => brokerRows(all, { filter, locatorId: agent }), [all, filter, agent]);
  const scoped = agent === null ? all : all.filter((lease) => lease.locatorId === agent);
  const total = summary.total;

  const download = () => {
    const url = URL.createObjectURL(new Blob([brokerCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = `ldr-apartment-invoices-${centralToday()}.csv`;
    document.body.appendChild(link); link.click(); link.remove();
    URL.revokeObjectURL(url);
  };

  const tiles = [
    { key: "ready", label: "Ready to invoice", cents: total.board.readyCents, sub: count(total.board.ready, "lease", "leases"), alert: false },
    { key: "owed", label: "Owed", cents: total.board.owedCents, sub: count(total.board.owed, "invoice out", "invoices out"), alert: false },
    { key: "overdue", label: "Overdue", cents: total.board.overdueCents, sub: total.board.overdue === 0 ? "none past 30 days" : `${total.board.overdue} past 30 days`, alert: total.board.overdue > 0 },
    { key: "paid-month", label: "Paid this month", cents: total.board.paidThisMonthCents, sub: count(total.board.paidThisMonth, "lease", "leases"), alert: false },
    { key: "paid-year", label: "Paid this year", cents: total.paidThisYearCents, sub: count(total.paidThisYear, "lease", "leases"), alert: false },
    { key: "not-in-qb", label: "Not in QuickBooks", cents: total.notInQbCents, sub: total.notInQb === 0 ? "all entered" : `${total.notInQb} paid, not entered`, alert: false },
  ];
  const th = "whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";
  const td = "px-3 py-2 align-top text-sm text-foreground";
  const num = "whitespace-nowrap px-3 py-2 text-right align-top text-sm tabular-nums text-foreground";

  const stageWords = (lease: BookLease) => (lease.cancelledAt ? LEASE_CANCELLED_LABEL : LEASE_STAGE_LABELS[lease.stage]);
  const qbCell = (lease: BookLease) => lease.cancelledAt ? <span className="text-muted-foreground">—</span> : lease.stage === "entered_qb" ? <span className="whitespace-nowrap text-muted-foreground" data-books-qb="yes">Yes{lease.enteredInQbAt ? ` · ${day(lease.enteredInQbAt)}` : ""}</span>
    : lease.stage !== "paid" ? <span className="text-muted-foreground">—</span>
    : canEnterQb ? <Button type="button" className="min-h-9 whitespace-nowrap bg-gold px-3 text-sm text-primary-foreground hover:bg-gold/90" disabled={qb.isPending} onClick={() => qb.mutate({ id: lease.id, done: true })} data-books-qb="button">Entered in QB</Button>
    : <span className="whitespace-nowrap text-foreground" data-books-qb="no">Not yet</span>;
  const invoiceLine = (lease: BookLease) => {
    const out = invoiceDaysOut(lease);
    if (out === null) return null;
    return <span className={invoiceOverdue(lease) ? "font-semibold text-destructive" : "text-muted-foreground"}>{out === 0 ? "today" : count(out, "day", "days")}{invoiceOverdue(lease) ? ", overdue" : ""}</span>;
  };

  if (books.isLoading) return <p className="mt-6 text-sm text-muted-foreground">Loading the books…</p>;
  if (books.isError) return <p className="mt-6 rounded-2xl border border-border bg-card px-5 py-6 text-center text-sm text-foreground" data-books="failed">{books.error.message || "The books did not load. Pull down to refresh."}</p>;

  return <div className="mt-4" data-books="ready">
    <p className="text-sm text-muted-foreground">Every agent's leases and invoices in one place. Agents see only their own, on the Leases tab.{canEnterQb ? "" : " Only the broker marks a lease as entered in QuickBooks."}</p>
    <div className="mt-3"><PipelineLine /></div>

    <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-books-totals="true">
      {tiles.map((tile) => <div key={tile.key} className={`min-w-0 rounded-2xl border bg-card px-4 py-3 ${tile.alert ? "border-destructive/60" : "border-border"}`} data-books-total={tile.key}>
        <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{tile.label}</dt>
        <dd className={`mt-0.5 break-words font-serif text-2xl font-semibold ${tile.alert ? "text-destructive" : "text-foreground"}`}>{money(tile.cents)}</dd>
        <dd className="text-xs text-muted-foreground">{tile.sub}</dd>
      </div>)}
    </dl>

    {all.length === 0 && <p className="mt-6 rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground" data-books-empty="true">No leases yet. When an agent taps “Client signed a lease”, it shows here.</p>}

    {summary.agents.length > 0 && <section className="mt-6" aria-label="By agent">
      <h2 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">By agent{agent !== null ? " · tap the agent again to show everyone" : " · tap an agent to see only theirs"}</h2>
      <div className="mt-2 overflow-x-auto rounded-2xl border border-border bg-card">
        <table className="w-full min-w-[720px] border-collapse" data-books-agents="true">
          <thead><tr className="border-b border-border"><th className={th}>Agent</th><th className={`${th} text-right`}>Leases</th><th className={`${th} text-right`}>Ready</th><th className={`${th} text-right`}>Owed</th><th className={`${th} text-right`}>Overdue</th><th className={`${th} text-right`}>Paid this month</th><th className={`${th} text-right`}>Paid this year</th><th className={`${th} text-right`}>Not in QB</th></tr></thead>
          <tbody>
            {summary.agents.map((row) => <tr key={row.locatorId} className={`border-b border-border/60 ${agent === row.locatorId ? "bg-secondary" : ""}`} data-books-agent={row.locatorId}>
              <td className={td}><button type="button" aria-pressed={agent === row.locatorId} onClick={() => setAgent(agent === row.locatorId ? null : row.locatorId)} className="min-h-9 text-left font-medium text-foreground underline decoration-gold/60 underline-offset-4">{row.name}</button></td>
              <td className={num}>{row.leases}</td><td className={num}>{money(row.board.readyCents)}</td><td className={num}>{money(row.board.owedCents)}</td>
              <td className={`${num} ${row.board.overdue > 0 ? "font-semibold text-destructive" : ""}`}>{money(row.board.overdueCents)}</td>
              <td className={num}>{money(row.board.paidThisMonthCents)}</td><td className={num}>{money(row.paidThisYearCents)}</td><td className={num}>{row.notInQb}</td>
            </tr>)}
            <tr className="font-semibold" data-books-agent="total">
              <td className={td}>Brokerage</td><td className={num}>{total.leases}</td><td className={num}>{money(total.board.readyCents)}</td><td className={num}>{money(total.board.owedCents)}</td>
              <td className={`${num} ${total.board.overdue > 0 ? "text-destructive" : ""}`}>{money(total.board.overdueCents)}</td>
              <td className={num}>{money(total.board.paidThisMonthCents)}</td><td className={num}>{money(total.paidThisYearCents)}</td><td className={num}>{total.notInQb}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>}

    {all.length > 0 && <section className="mt-6" aria-label="Leases and invoices">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {BROKER_FILTERS.map((name) => <button key={name} type="button" aria-pressed={filter === name} onClick={() => setFilter(name)} className={`min-h-10 rounded-full border px-3 text-sm ${filter === name ? "border-gold bg-gold text-primary-foreground" : "border-gold/60 bg-card text-foreground"}`} data-books-filter={name}>{BROKER_FILTER_LABELS[name]} ({scoped.filter((lease) => brokerMatches(lease, name)).length})</button>)}
        </div>
        <Button type="button" variant="outline" className="min-h-10" disabled={rows.length === 0} onClick={download} data-books-download="true"><Download className="mr-1.5 h-4 w-4" />Download ({rows.length})</Button>
      </div>
      {agent !== null && <p className="mt-2 text-sm text-foreground">Showing {summary.agents.find((row) => row.locatorId === agent)?.name ?? "one agent"} only. <button type="button" onClick={() => setAgent(null)} className="min-h-8 text-gold underline">Show everyone</button></p>}
      {rows.length === 0 && <p className="mt-4 rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">Nothing here. Pick another filter.</p>}

      {rows.length > 0 && <div className="mt-3 hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <table className="w-full min-w-[1080px] border-collapse" data-books-table="true">
          <thead><tr className="border-b border-border"><th className={th}>Agent</th><th className={th}>Client</th><th className={th}>Community</th><th className={th}>Stage</th><th className={th}>Move-in</th><th className={`${th} text-right`}>Rent</th><th className={`${th} text-right`}>Commission</th><th className={th}>Invoice</th><th className={`${th} text-right`}>Paid</th><th className={th}>QuickBooks</th></tr></thead>
          <tbody>{rows.map((lease) => <tr key={lease.id} className="border-b border-border/60 last:border-b-0" data-books-row={lease.id} data-books-stage={lease.stage}>
            <td className={td}>{lease.locatorName ?? "Unknown agent"}</td>
            <td className={`${td} font-medium`}>{lease.clientName}</td>
            <td className={td}>{lease.communityName}{lease.unit ? <span className="text-muted-foreground"> #{lease.unit}</span> : null}</td>
            <td className={td}><span className="whitespace-nowrap">{stageWords(lease)}</span>{!lease.followUpBoss.inStep && <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground" data-books-fub="behind"><TriangleAlert className="h-3 w-3 shrink-0 text-gold" />{lease.cancelledAt ? "Still in Follow Up Boss" : "Not in Follow Up Boss yet"}</span>}</td>
            <td className={`${td} whitespace-nowrap`}>{dayLabel(lease.moveInDate) || "—"}</td>
            <td className={num}>{centsLabel(lease.rentCents)}</td>
            <td className={num}>{centsLabel(lease.commissionCents)}</td>
            <td className={td}>{lease.invoiceSentAt ? <><span className="whitespace-nowrap">{lease.invoiceNumber ?? "Sent"} · {day(lease.invoiceSentAt)}</span><span className="block text-xs">{invoiceLine(lease)}</span></> : <span className="text-muted-foreground">—</span>}</td>
            <td className={num}>{lease.paidAt ? <>{centsLabel(lease.paidCents ?? lease.commissionCents)}<span className="block text-xs text-muted-foreground">{day(lease.paidAt)}</span></> : <span className="text-muted-foreground">—</span>}</td>
            <td className={td}>{qbCell(lease)}</td>
          </tr>)}</tbody>
        </table>
      </div>}

      {/* A phone gets one card per lease with the same facts. */}
      <ul className="mt-3 grid gap-3 md:hidden" data-books-cards="true">{rows.map((lease) => <li key={lease.id} className="rounded-2xl border border-border bg-card p-4" data-books-card={lease.id}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0"><h3 className="break-words font-serif text-lg font-semibold leading-tight text-foreground">{lease.clientName}</h3><p className="break-words text-sm text-foreground">{lease.communityName}{lease.unit ? ` #${lease.unit}` : ""}</p></div>
          <span className="shrink-0 rounded-full border border-gold/70 px-3 py-1 text-xs font-semibold text-foreground">{stageWords(lease)}</span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{lease.locatorName ?? "Unknown agent"} · Commission {centsLabel(lease.commissionCents)}{lease.moveInDate ? ` · Move-in ${dayLabel(lease.moveInDate, false)}` : ""}</p>
        {lease.invoiceSentAt && <p className="mt-1 text-sm text-foreground">Invoice {lease.invoiceNumber ?? ""} sent {day(lease.invoiceSentAt)}{invoiceDaysOut(lease) !== null ? <> · {invoiceLine(lease)}</> : null}</p>}
        {lease.paidAt && <p className="mt-1 text-sm text-foreground">{centsLabel(lease.paidCents ?? lease.commissionCents)} received {day(lease.paidAt)}</p>}
        {(lease.stage === "paid" || lease.stage === "entered_qb") && <div className="mt-2 flex items-center gap-2 text-sm"><span className="text-muted-foreground">QuickBooks:</span>{qbCell(lease)}</div>}
      </li>)}</ul>
    </section>}
  </div>;
}
