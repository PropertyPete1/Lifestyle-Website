import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet } from "@/components/apartments/Sheet";
import { trpc } from "@/lib/trpc";
import { useOffice } from "@/components/apartments/officeApi";
import { commissionLabel, type LocatorApartment } from "@shared/apartments";
import { centralToday, dayLabel, payReportProblems, planPayReport, type PayReport } from "@shared/apartmentsPayReport";

/**
 * "Report this pay" (Dec 24, 2026). Peter, Dec 23: 'a "report this pay" button that corrects a complex's pay with
 * a date'. Opens with the pay on file already typed in, so the agent changes only the number that is wrong, picks
 * the day they learned it and taps once. The sheet says what will change before anything is saved. An older
 * report never writes over newer pay; it goes in the history. Agents only: a renter never sees any of this.
 */

export type ReportPayStart = {
  handle: string;
  name: string;
  /** The community as the office has it, when it is loaded; the pay on file comes from here. */
  apartment: LocatorApartment | null;
  /** From a paid lease: the percent it worked out to, offered with one tap and never filled in by itself. */
  suggestion?: { percent: number; line: string } | null;
};

const digits = (value: string) => { const n = Number(value.replace(/[^0-9]/g, "")); return value.trim() && n > 0 ? n : null; };

export function ReportPaySheet({ start, onClose, onSaved }: { start: ReportPayStart; onClose: () => void; onSaved: () => void }) {
  const { api } = useOffice();
  const pay = start.apartment?.commission ?? null;
  const today = centralToday();
  const [form, setForm] = useState({ percent: pay?.percent?.toString() ?? "", escort: pay?.escortPercent?.toString() ?? "", flat: pay?.flat?.toString() ?? "", bonus: pay?.bonus?.toString() ?? "", asOf: today, stopped: false, note: "" });
  const save = api.reportPay.useMutation({
    onSuccess: (result) => {
      if (result.applied) toast.success(result.changes.length ? "Pay updated. Thanks for reporting it." : "Pay confirmed. Nothing changed.");
      else toast.success("Saved in the history. Newer pay stays on file.");
      onSaved(); onClose();
    },
    onError: (error) => toast.error(error.message || "That did not save."),
  });
  const report: PayReport = { percent: form.stopped ? null : digits(form.percent), escortPercent: form.stopped ? null : digits(form.escort), flat: form.stopped ? null : digits(form.flat), bonus: form.stopped ? null : digits(form.bonus), asOf: form.asOf, stopped: form.stopped, note: form.note.trim() || null };
  const problems = payReportProblems(report, today);
  const plan = pay && problems.length === 0 ? planPayReport({ percent: pay.percent, escortPercent: pay.escortPercent, flat: pay.flat, bonus: pay.bonus, basis: pay.basis, paysLocators: pay.paysLocators, confirmedOn: pay.confirmedOn }, report) : null;
  const field = "mt-1 min-h-12 text-base";

  return <Sheet title={`Report pay: ${start.name}`} onClose={onClose}>
    <form className="space-y-3" data-report-pay-form="true" onSubmit={(event) => {
      event.preventDefault();
      if (problems.length) { toast.error(problems[0]); return; }
      save.mutate({ handle: start.handle, percent: report.percent, escortPercent: report.escortPercent, flat: report.flat, bonus: report.bonus, stopped: report.stopped, asOf: report.asOf, note: report.note });
    }}>
      <p className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground" data-report-on-file="true">
        <span className="font-semibold">On file:</span> {pay ? (pay.paysLocators === "no" ? "Marked as not paying locators" : commissionLabel(pay)) : "Not loaded"}{pay?.confirmedOn ? ` · confirmed ${dayLabel(pay.confirmedOn)}` : pay ? " · not confirmed" : ""}
      </p>
      {start.suggestion && !form.stopped && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gold/60 bg-card px-3 py-2 text-sm text-foreground" data-report-suggestion="true">
        <span className="min-w-0">{start.suggestion.line}</span>
        <Button type="button" variant="outline" className="min-h-10 shrink-0" onClick={() => setForm({ ...form, percent: String(start.suggestion!.percent), flat: "" })}>Use {start.suggestion.percent}%</Button>
      </div>}
      <p className="text-sm text-muted-foreground">Change only what is wrong. Leave the rest as it is.</p>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="report-percent">Send %</Label><Input id="report-percent" inputMode="numeric" disabled={form.stopped} value={form.stopped ? "" : form.percent} onChange={(event) => setForm({ ...form, percent: event.target.value })} className={field} /></div>
        <div><Label htmlFor="report-escort">Escort %</Label><Input id="report-escort" inputMode="numeric" disabled={form.stopped} placeholder="Same as send" value={form.stopped ? "" : form.escort} onChange={(event) => setForm({ ...form, escort: event.target.value })} className={field} /></div>
        <div><Label htmlFor="report-flat">Flat $</Label><Input id="report-flat" inputMode="numeric" disabled={form.stopped} value={form.stopped ? "" : form.flat} onChange={(event) => setForm({ ...form, flat: event.target.value })} className={field} /></div>
        <div><Label htmlFor="report-bonus">Bonus $</Label><Input id="report-bonus" inputMode="numeric" disabled={form.stopped} value={form.stopped ? "" : form.bonus} onChange={(event) => setForm({ ...form, bonus: event.target.value })} className={field} /></div>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={form.stopped} onChange={(event) => setForm({ ...form, stopped: event.target.checked })} className="h-5 w-5 shrink-0 accent-[var(--gold)]" data-report-stopped="true" />They stopped paying locators</label>
      <div><Label htmlFor="report-asof">Day you learned this</Label><Input id="report-asof" type="date" max={today} value={form.asOf} onChange={(event) => setForm({ ...form, asOf: event.target.value })} className={field} /></div>
      <div><Label htmlFor="report-note">What happened (optional)</Label><textarea id="report-note" rows={2} maxLength={500} placeholder="The office manager told me, the check came in short…" value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 text-base" /></div>

      <div className="rounded-xl border border-border bg-card px-3 py-2 text-sm" aria-live="polite" data-report-preview={problems.length ? "problem" : plan && !plan.applies ? "history-only" : plan && plan.changes.length === 0 ? "same" : "change"}>
        {problems.length > 0 && <p className="text-muted-foreground">{problems[0]}</p>}
        {problems.length === 0 && plan && !plan.applies && <p className="text-foreground">Newer pay is already on file (confirmed {dayLabel(pay?.confirmedOn)}). Your report will be kept in the history and will not change it.</p>}
        {problems.length === 0 && plan && plan.applies && plan.changes.length === 0 && <p className="text-foreground">No change. This confirms the pay on file as of {dayLabel(form.asOf)}.</p>}
        {problems.length === 0 && plan && plan.applies && plan.changes.length > 0 && <>
          <p className="font-semibold text-foreground">This will change, as of {dayLabel(form.asOf)}:</p>
          <ul className="mt-1 list-disc pl-5 text-foreground">{plan.changes.map((line) => <li key={line}>{line}</li>)}</ul>
        </>}
        {problems.length === 0 && !plan && <p className="text-foreground">This becomes the pay on file as of {dayLabel(form.asOf)}, unless newer pay is already there.</p>}
      </div>
      <Button type="submit" disabled={save.isPending} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{save.isPending ? "Saving…" : "Report this pay"}</Button>
      <p className="text-xs text-muted-foreground">Your name and the day go in the history. Only the team sees pay.</p>
    </form>
  </Sheet>;
}
