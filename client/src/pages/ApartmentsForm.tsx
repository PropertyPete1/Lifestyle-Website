import { useState } from "react";
import { Link, useParams } from "wouter";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { isFormToken, type LeadFormField } from "@shared/apartmentsForms";
import { TREC_CONSUMER_NOTICE_URL, renterNoticeLine, type RenterNotices } from "@shared/apartmentsSubscription";

/**
 * A locator's lead form as a renter sees it (Dec 21, 2026): /apartments/f/<token>.
 * Name, mobile, email and the consent line are always here; the rest are the
 * locator's own questions. Whoever fills it in lands in Follow Up Boss under
 * that locator. Built for a phone: one column, big targets.
 */

const selectClass = "mt-1 min-h-12 w-full rounded-xl border border-input bg-card px-3 text-base text-foreground";

function Question({ field, value, onChange }: { field: LeadFormField; value: string; onChange: (value: string) => void }) {
  const id = `lf-${field.id}`;
  const label = <Label htmlFor={id}>{field.label}{field.required ? "" : " (optional)"}</Label>;
  if (field.kind === "choice") return <div>{label}<select id={id} required={field.required} className={selectClass} value={value} onChange={(event) => onChange(event.target.value)}><option value="">Select</option>{field.options.map((option) => <option key={option}>{option}</option>)}</select></div>;
  if (field.kind === "yesno") return <fieldset><legend className="text-sm font-medium text-foreground">{field.label}{field.required ? "" : " (optional)"}</legend><div className="mt-1 grid grid-cols-2 gap-2">{["Yes", "No"].map((option) => <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(value === option && !field.required ? "" : option)} className={`min-h-12 rounded-xl border text-base font-medium ${value === option ? "border-gold bg-gold text-primary-foreground" : "border-input bg-card text-foreground"}`} data-yesno={`${field.id}-${option}`}>{option}</button>)}</div></fieldset>;
  if (field.kind === "date") return <div>{label}<Input id={id} type="date" required={field.required} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 min-h-12 text-base" /></div>;
  if (field.kind === "budget") return <div>{label}<Input id={id} inputMode="numeric" placeholder="$" required={field.required} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 min-h-12 text-base" /></div>;
  return <div>{label}<Input id={id} required={field.required} maxLength={500} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 min-h-12 text-base" /></div>;
}

/** `notices` is set on an outside agent's form: the page then carries their brokerage's name and notices, not ours. */
function Shell({ children, notices = null }: { children: React.ReactNode; notices?: RenterNotices | null }) {
  return <main className="deals-light min-h-screen max-w-full overflow-x-clip bg-background" data-apartments-form="true">
    <header className="border-b border-border/70 px-4 py-4 sm:px-6">{notices
      ? <p className="break-words font-serif text-xl font-semibold text-foreground" data-form-broker="true">{notices.brokerage ?? notices.agent}</p>
      : <Link href="/apartments" className="font-serif text-xl font-semibold text-foreground">Lifestyle Design Realty</Link>}</header>
    <section className="mx-auto max-w-xl px-4 pb-16 pt-8 sm:px-6">{children}</section>
    {notices && <footer className="border-t border-border/60 px-5 py-8 text-center text-[11px] leading-relaxed text-muted-foreground" data-form-broker-footer="true">
      <p className="break-words">{renterNoticeLine(notices)}</p>
      <p className="mt-2">{notices.iabsUrl && <><a className="underline" href={notices.iabsUrl} target="_blank" rel="noreferrer noopener">Information About Brokerage Services</a> · </>}<a className="underline" href={TREC_CONSUMER_NOTICE_URL} target="_blank" rel="noreferrer">Consumer Protection Notice</a></p>
    </footer>}
  </main>;
}

export default function ApartmentsForm() {
  const params = useParams<{ token: string }>();
  const token = isFormToken(params.token ?? "") ? params.token! : null;
  const form = trpc.apartments.form.useQuery({ token: token ?? "" }, { enabled: Boolean(token), retry: false, staleTime: Infinity, refetchOnWindowFocus: false });
  const [contact, setContact] = useState({ name: "", phone: "", email: "", website: "" });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [agreed, setAgreed] = useState(false);
  const [sent, setSent] = useState<string | null | undefined>(undefined);
  const submit = trpc.apartments.inquire.useMutation({
    onSuccess: (result) => { setSent("locatorFirstName" in result ? result.locatorFirstName ?? null : null); window.scrollTo({ top: 0 }); },
    onError: (error) => toast.error(error.message || "That did not send. Check the form and try again."),
  });

  if (!token || form.isError || (form.data && !form.data.open)) return <Shell>
    <h1 className="font-serif text-3xl font-semibold text-foreground" data-form-closed="true">This form is closed</h1>
    <p className="mt-3 text-base text-muted-foreground">Ask your locator for a new link, or look through apartments yourself.</p>
    <Link href="/apartments" className="mt-5 inline-flex min-h-12 items-center rounded-xl bg-gold px-6 text-base font-semibold text-primary-foreground">See apartments</Link>
  </Shell>;
  if (form.isLoading || !form.data || !form.data.open) return <Shell><p className="text-sm text-muted-foreground">Loading…</p></Shell>;
  const data = form.data;

  const notices = data.notices ?? null;
  if (sent !== undefined) return <Shell notices={notices}>
    <h1 className="font-serif text-3xl font-semibold text-foreground" data-form-sent="true">Got it. Thank you.</h1>
    <p className="mt-3 text-base text-muted-foreground">{sent ?? data.locatorFirstName} will reach out shortly with places that fit.</p>
    {/* An outside agent's client is not sent on to our own apartment search. */}
    {!notices && <Link href="/apartments" className="mt-5 inline-flex min-h-12 items-center rounded-xl border border-border px-6 text-base font-medium text-foreground">Look at apartments meanwhile</Link>}
  </Shell>;

  const missingYesNo = data.fields.find((field) => field.kind === "yesno" && field.required && !answers[field.id]);
  return <Shell notices={notices}>
    <p className="eyebrow text-gold" data-form-with="true">{notices ? `With ${data.locatorFirstName}${notices.brokerage ? ` at ${notices.brokerage}` : ""}` : `With ${data.locatorFirstName} at Lifestyle Design Realty`}</p>
    <h1 className="mt-1 font-serif text-3xl font-semibold leading-tight text-foreground sm:text-4xl">{data.title}</h1>
    {data.intro && <p className="mt-3 text-base text-muted-foreground">{data.intro}</p>}
    <form className="mt-6 space-y-4" onSubmit={(event) => {
      event.preventDefault();
      if (missingYesNo) { toast.error(`Please answer: ${missingYesNo.label}`); return; }
      submit.mutate({ name: contact.name.trim(), phone: contact.phone.trim(), email: contact.email.trim() || undefined, answers, needs: [], consent: true, website: contact.website || undefined, form: token });
    }}>
      <div><Label htmlFor="lf-name">Your name</Label><Input id="lf-name" required minLength={2} maxLength={190} autoComplete="name" value={contact.name} onChange={(event) => setContact({ ...contact, name: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
      <div><Label htmlFor="lf-phone">Mobile number</Label><Input id="lf-phone" required type="tel" inputMode="tel" autoComplete="tel" value={contact.phone} onChange={(event) => setContact({ ...contact, phone: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
      <div><Label htmlFor="lf-email">Email (optional)</Label><Input id="lf-email" type="email" inputMode="email" autoComplete="email" value={contact.email} onChange={(event) => setContact({ ...contact, email: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
      {data.fields.map((field) => <Question key={field.id} field={field} value={answers[field.id] ?? ""} onChange={(value) => setAnswers((current) => ({ ...current, [field.id]: value }))} />)}
      <div className="hidden" aria-hidden="true"><label>Website<input tabIndex={-1} autoComplete="off" value={contact.website} onChange={(event) => setContact({ ...contact, website: event.target.value })} /></label></div>
      <label className="flex items-start gap-3 text-xs leading-relaxed text-muted-foreground"><input type="checkbox" required className="mt-0.5 h-5 w-5 shrink-0" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} data-form-consent="true" /><span>{data.consentText}</span></label>
      <Button type="submit" disabled={submit.isPending} className="min-h-14 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{submit.isPending ? "Sending…" : "Send"}</Button>
    </form>
  </Shell>;
}
