import { useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet } from "@/components/apartments/Sheet";
import { trpc } from "@/lib/trpc";
import { useOffice } from "@/components/apartments/officeApi";
import { LEAD_FORM_KINDS, LEAD_FORM_KIND_LABELS, LEAD_FORM_MAX_FIELDS, cleanFields, type LeadFormField, type LeadFormKind } from "@shared/apartmentsForms";

/**
 * Lead forms on the locator page (Dec 21, 2026, Peter: "I like the new lead
 * form thingy"). A locator writes their own questions, gets a link for their
 * socials, and whoever fills it in is their lead: in the Leads tab and in
 * Follow Up Boss under their name. Name, mobile, email and the consent line
 * are always on the form.
 */

type Draft = { id: number | null; title: string; intro: string; fields: Array<LeadFormField & { optionsText: string }> };
const selectClass = "mt-1 min-h-12 w-full rounded-xl border border-input bg-card px-3 text-base text-foreground";
const toDraftFields = (fields: LeadFormField[]) => fields.map((field) => ({ ...field, optionsText: field.options.join("\n") }));

function FormSheet({ initial, onClose, onSaved }: { initial: Draft; onClose: () => void; onSaved: () => void }) {
  const { api } = useOffice();
  const [draft, setDraftState] = useState<Draft>(initial);
  // Problems show above the Save button, not as a toast: on a phone a toast sits on top of the button.
  const [problem, setProblem] = useState<string | null>(null);
  const setDraft: typeof setDraftState = (next) => { setProblem(null); setDraftState(next); };
  const save = api.saveForm.useMutation({ onSuccess: () => { toast.success("Form saved."); onSaved(); onClose(); }, onError: (error) => setProblem(error.message) });
  const setField = (index: number, patch: Partial<Draft["fields"][number]>) => setDraft((current) => ({ ...current, fields: current.fields.map((field, at) => (at === index ? { ...field, ...patch } : field)) }));
  const move = (index: number, by: number) => setDraft((current) => { const next = [...current.fields]; const to = index + by; if (to < 0 || to >= next.length) return current; [next[index], next[to]] = [next[to], next[index]]; return { ...current, fields: next }; });
  return <Sheet title={draft.id ? "Edit form" : "New form"} onClose={onClose} wide>
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      const fields = draft.fields.map((field) => ({ id: field.id, label: field.label, kind: field.kind, required: field.required, options: field.optionsText.split("\n") }));
      const checked = cleanFields(fields);
      if (!checked.ok) { setProblem(checked.error); return; }
      save.mutate({ id: draft.id, title: draft.title.trim(), intro: draft.intro.trim() || null, fields: checked.fields });
    }}>
      <div><Label htmlFor="form-title">Title</Label><Input id="form-title" required minLength={2} maxLength={190} placeholder="Find your next apartment" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
      <div><Label htmlFor="form-intro">One line under the title (optional)</Label><Input id="form-intro" maxLength={500} placeholder="Tell me what you need and I'll send places that fit. Free." value={draft.intro} onChange={(event) => setDraft({ ...draft, intro: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
      <p className="rounded-xl bg-secondary px-3 py-2 text-xs text-muted-foreground">Name, mobile, email and the consent line are always on the form. Add your own questions below.</p>
      <ol className="space-y-3" data-form-questions={draft.fields.length}>{draft.fields.map((field, index) => <li key={`${field.id}-${index}`} className="space-y-3 rounded-2xl border border-border bg-card p-4">
        <div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Question {index + 1}</span>
          <span className="flex gap-1">
            <button type="button" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)} className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
            <button type="button" aria-label="Move down" disabled={index === draft.fields.length - 1} onClick={() => move(index, 1)} className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
            <button type="button" aria-label="Remove question" onClick={() => setDraft({ ...draft, fields: draft.fields.filter((_, at) => at !== index) })} className="flex h-11 w-11 items-center justify-center rounded-lg text-destructive hover:bg-destructive/10"><Trash2 className="h-4 w-4" /></button>
          </span>
        </div>
        <div><Label htmlFor={`form-q-${index}`}>Question</Label><Input id={`form-q-${index}`} required maxLength={120} value={field.label} onChange={(event) => setField(index, { label: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
        <div className="grid grid-cols-2 items-end gap-3">
          <div><Label htmlFor={`form-k-${index}`}>Answer type</Label><select id={`form-k-${index}`} className={selectClass} value={field.kind} onChange={(event) => setField(index, { kind: event.target.value as LeadFormKind })}>{LEAD_FORM_KINDS.map((kind) => <option key={kind} value={kind}>{LEAD_FORM_KIND_LABELS[kind]}</option>)}</select></div>
          <label className="flex min-h-12 items-center gap-3 text-sm text-foreground"><input type="checkbox" className="h-5 w-5" checked={field.required} onChange={(event) => setField(index, { required: event.target.checked })} />Must answer</label>
        </div>
        {field.kind === "choice" && <div><Label htmlFor={`form-o-${index}`}>Choices, one per line</Label><textarea id={`form-o-${index}`} rows={4} className="mt-1 w-full rounded-xl border border-input bg-card p-3 text-base text-foreground" value={field.optionsText} onChange={(event) => setField(index, { optionsText: event.target.value })} /></div>}
      </li>)}</ol>
      {draft.fields.length < LEAD_FORM_MAX_FIELDS && <Button type="button" variant="outline" className="min-h-12 w-full" onClick={() => setDraft({ ...draft, fields: [...draft.fields, { id: "", label: "", kind: "text", required: false, options: [], optionsText: "" }] })}><Plus className="mr-1 h-4 w-4" />Add a question</Button>}
      {problem && <p role="alert" className="rounded-xl border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive" data-form-problem="true">{problem}</p>}
      <Button type="submit" disabled={save.isPending} className="min-h-14 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{save.isPending ? "Saving…" : "Save form"}</Button>
    </form>
  </Sheet>;
}

export function LeadForms() {
  const { api, officeUtils } = useOffice();
  const forms = api.forms.useQuery(undefined, { staleTime: 15_000 });
  const [editing, setEditing] = useState<Draft | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const setActive = api.setFormActive.useMutation({ onSuccess: () => void officeUtils.forms.invalidate(), onError: (error) => toast.error(error.message) });
  const copy = async (path: string) => { const url = `${window.location.origin}${path}`; try { await navigator.clipboard.writeText(url); setCopied(path); window.setTimeout(() => setCopied(null), 1800); } catch { toast.error("Copy did not work. Press and hold the link instead."); } };
  if (forms.isLoading) return <p className="mt-6 text-sm text-muted-foreground">Loading forms…</p>;
  const list = forms.data?.forms ?? [];
  return <div className="mt-4" data-lead-forms={list.length}>
    <div className="flex items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">Your own questions, your own link. Whoever fills it in is your lead.</p>
      <Button type="button" className="min-h-11 shrink-0 bg-gold text-primary-foreground hover:bg-gold/90" onClick={() => setEditing({ id: null, title: "", intro: "", fields: toDraftFields(forms.data?.starter ?? []) })} data-new-form="true"><Plus className="mr-1 h-4 w-4" />New form</Button>
    </div>
    {list.length === 0 && <p className="mt-4 rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">No forms yet. Tap New form: it starts with five common questions you can change.</p>}
    <ul className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">{list.map((form) => <li key={form.id} className={`min-w-0 rounded-2xl border bg-card p-4 ${form.active ? "border-border" : "border-border opacity-70"}`} data-lead-form={form.id}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="break-words font-serif text-lg font-semibold text-foreground">{form.title}</h3><p className="text-xs text-muted-foreground">{form.fields.length} question{form.fields.length === 1 ? "" : "s"} · {form.opened} opened · {form.submitted} filled in{form.ownerName && !form.mine ? ` · ${form.ownerName}` : ""}</p></div>
        {!form.active && <span className="shrink-0 rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Paused</span>}
      </div>
      <button type="button" onClick={() => void copy(form.path)} className="mt-3 flex min-h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-gold/60 px-3 text-left text-sm text-foreground" data-form-link={form.path}><Copy className="h-4 w-4 shrink-0 text-gold" /><span className="min-w-0 truncate">{copied === form.path ? "Copied" : `${window.location.host}${form.path}`}</span></button>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <a href={form.path} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border text-sm font-medium text-foreground">Open</a>
        {form.mine ? <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditing({ id: form.id, title: form.title, intro: form.intro ?? "", fields: toDraftFields(form.fields) })}><Pencil className="mr-1 h-4 w-4" />Edit</Button> : <span />}
        <Button type="button" variant="outline" className="min-h-11" disabled={setActive.isPending} onClick={() => setActive.mutate({ id: form.id, active: !form.active })}>{form.active ? "Pause" : "Turn on"}</Button>
      </div>
    </li>)}</ul>
    {editing && <FormSheet initial={editing} onClose={() => setEditing(null)} onSaved={() => void officeUtils.forms.invalidate()} />}
  </div>;
}
