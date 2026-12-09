import { useState } from "react";
import { Link } from "wouter";
import FormError from "@/components/FormError";
import { EMAIL_HINT, humanizeSubmitError, isUsableEmail, isUsablePhone, PHONE_HINT } from "@shared/formErrors";
import { trpc } from "@/lib/trpc";
import { getVisitorId } from "@/lib/visitor";
import { markLeadCaptured } from "@/lib/leadSession";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CalendarClock, Check, CheckCircle2 } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SITE } from "@shared/site";
import { callSlotLabel, upcomingCallSlots } from "@shared/callSlots";
import { cn } from "@/lib/utils";

/**
 * THE primary site conversion point. Dec 9, 2026 (Peter: "change the website back ... I want serious people"): the
 * full form again. Name, phone and email are all required, plus what they want and when. The Nov 3 one-box
 * "drop your number, we'll text you" version brought sign-ups that never answered. Apartment search is one of the
 * choices now. Posts to FUB tagged "Website - Get Started".
 */
export const GET_STARTED_LOOKING_TO = [
  "Buy a home",
  "Buy new construction",
  "Sell my home",
  "Find an apartment",
  "Lease out my property",
] as const;
export const GET_STARTED_TIMELINES = ["ASAP", "1-3 months", "3-6 months", "6+ months", "Just browsing"] as const;

export default function GetStartedForm({ compact = false }: { compact?: boolean }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [lookingTo, setLookingTo] = useState("");
  const [timeline, setTimeline] = useState("");
  const [consent, setConsent] = useState(false);
  const [done, setDone] = useState(false);
  const [callLink, setCallLink] = useState<{ leadId: number; token: string } | null>(null);

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const submit = trpc.leads.submit.useMutation({
    onSuccess: (res) => {
      setDone(true);
      if (res && "callToken" in res && res.callToken && res.leadId) setCallLink({ leadId: res.leadId, token: res.callToken });
      markLeadCaptured(); // suppresses the exit-intent nudge for the rest of the session
    },
    onError: (err) => setSubmitError(humanizeSubmitError(err)),
  });

  if (done) {
    return (
      <div data-lead-converted className="flex flex-col items-center text-center py-12 gap-3">
        <CheckCircle2 className="h-10 w-10 text-gold" />
        <h3 className="font-serif text-2xl">Thank You</h3>
        <p className="text-sm text-muted-foreground max-w-sm">
          Your request is in. One of our agents will reach out — we typically respond within 30 minutes.
        </p>
        {callLink && <CallTimePicker leadId={callLink.leadId} token={callLink.token} />}
      </div>
    );
  }

  /** Extracted so the failure banner's "Try again" can re-send the same data. */
  const doSubmit = () => {
    // See LeadForm: one lead per submission is enforced here, not just by the
    // disabled button, so a duplicate can't reach FUB.
    if (submit.isPending) return;
    setSubmitError(null);
    submit.mutate({
      name: name.trim(),
      email: email.trim(),
      phone,
      sourceTag: "Website - Get Started",
      answers: { goal: lookingTo, timeline },
      tcpaConsent: true,
      visitorId: getVisitorId() || undefined,
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setFieldError(null);
    if (!name.trim()) {
      setFieldError("Please add your name so we know who to reach out to.");
      return;
    }
    if (!isUsablePhone(phone)) {
      setFieldError(PHONE_HINT);
      return;
    }
    if (!isUsableEmail(email)) {
      setFieldError(EMAIL_HINT);
      return;
    }
    if (!lookingTo || !timeline) {
      setFieldError("Please tell us what you're looking for and your timeline.");
      return;
    }
    if (!consent) {
      setFieldError("Please agree to the consent terms to continue.");
      return;
    }
    doSubmit();
  };

  return (
    <form onSubmit={handleSubmit} data-get-started-full-form="true" className="space-y-4 text-left">
      <div className={cn("gap-4", compact ? "space-y-3" : "grid sm:grid-cols-2")}>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="gs-name" className="text-xs uppercase tracking-widest text-muted-foreground">Full name *</Label>
          <Input id="gs-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required className="h-12 bg-secondary/60 border-border text-base" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="gs-phone" className="text-xs uppercase tracking-widest text-muted-foreground">Phone *</Label>
          <Input
            id="gs-phone"
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            placeholder="(210) 555-0123"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
            aria-invalid={fieldError === PHONE_HINT || undefined}
            aria-describedby={fieldError === PHONE_HINT ? "gs-phone-error" : undefined}
            className="h-12 bg-secondary/60 border-border text-base"
          />
          {fieldError === PHONE_HINT && (
            <p id="gs-phone-error" role="alert" className="text-[11px] text-destructive">{PHONE_HINT}</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="gs-email" className="text-xs uppercase tracking-widest text-muted-foreground">Email *</Label>
          <Input
            id="gs-email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            aria-invalid={fieldError === EMAIL_HINT || undefined}
            aria-describedby={fieldError === EMAIL_HINT ? "gs-email-error" : undefined}
            className="h-12 bg-secondary/60 border-border text-base"
          />
          {fieldError === EMAIL_HINT && (
            <p id="gs-email-error" role="alert" className="text-[11px] text-destructive">{EMAIL_HINT}</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs uppercase tracking-widest text-muted-foreground">I'm Looking To *</Label>
          <Select value={lookingTo} onValueChange={setLookingTo}>
            <SelectTrigger aria-label="I'm looking to" className="h-12 w-full bg-secondary/60 border-border text-base">
              <SelectValue placeholder="Select..." />
            </SelectTrigger>
            <SelectContent>
              {GET_STARTED_LOOKING_TO.map((o) => (
                <SelectItem key={o} value={o}>{o}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs uppercase tracking-widest text-muted-foreground">Timeline *</Label>
          <Select value={timeline} onValueChange={setTimeline}>
            <SelectTrigger aria-label="Timeline" className="h-12 w-full bg-secondary/60 border-border text-base">
              <SelectValue placeholder="Select..." />
            </SelectTrigger>
            <SelectContent>
              {GET_STARTED_TIMELINES.map((o) => (
                <SelectItem key={o} value={o}>{o}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* TCPA consent, required on every lead form */}
      <div className="flex items-start gap-3 pt-1">
        <Checkbox id="gs-consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5" />
        <label htmlFor="gs-consent" className="text-[11px] leading-relaxed text-muted-foreground cursor-pointer">
          {SITE.tcpaConsent}{" "}
          <Link href="/privacy" className="underline underline-offset-2 hover:text-gold">Privacy Policy</Link>{" "}
          and <Link href="/terms" className="underline underline-offset-2 hover:text-gold">Terms</Link>.
        </label>
      </div>

      {fieldError && fieldError !== PHONE_HINT && fieldError !== EMAIL_HINT && (
        <p role="alert" className="text-[11px] text-destructive">{fieldError}</p>
      )}
      {submitError && (
        <FormError message={submitError} onRetry={doSubmit} retrying={submit.isPending} />
      )}

      <Button
        type="submit"
        disabled={submit.isPending}
        className="glow-gold min-h-12 w-full bg-gold text-primary-foreground hover:bg-gold/90 font-serif text-[19px] font-normal normal-case tracking-normal px-8 py-6 rounded-none">
        {submit.isPending ? "Submitting..." : "Get Started"}
      </Button>
    </form>
  );
}

/**
 * Dec 5, 2026 (Peter: "get it done"): optional call-time picker shown after the number is in. Number first, always;
 * this is the same "what's a good time for a quick call" question the texts ask, one step sooner. The pick lands on
 * the FUB contact as a note and a Call task for whoever holds the lead.
 */
function CallTimePicker({ leadId, token }: { leadId: number; token: string }) {
  const [slots] = useState(() => upcomingCallSlots());
  const [picked, setPicked] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pick = trpc.leads.pickCallTime.useMutation({
    onError: (err) => { setPicked(null); setError(humanizeSubmitError(err)); },
  });

  if (slots.length === 0) return null;

  if (picked && pick.isSuccess) {
    return (
      <div data-call-time-picked className="mt-4 flex items-center gap-2 text-sm text-foreground">
        <Check className="h-4 w-4 text-gold" /> You're set for {callSlotLabel(picked)}. We'll call you then.
      </div>
    );
  }

  return (
    <div data-call-time-picker className="mt-6 w-full max-w-sm border-t border-border pt-6">
      <p className="flex items-center justify-center gap-2 font-serif text-lg text-foreground">
        <CalendarClock className="h-5 w-5 text-gold" /> Want to pick a time for a quick call?
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        {slots.map((slot) => (
          <button
            key={slot.toISOString()}
            type="button"
            disabled={pick.isPending}
            onClick={() => { setError(null); setPicked(slot); pick.mutate({ leadId, token, slot: slot.toISOString() }); }}
            className={cn(
              "min-h-11 border border-border bg-secondary/60 px-3 text-sm transition-colors hover:border-gold hover:text-gold disabled:opacity-60",
              picked?.getTime() === slot.getTime() && "border-gold text-gold",
            )}>
            {callSlotLabel(slot)}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 text-[11px] text-destructive">{error}</p>}
      <p className="mt-3 text-[11px] text-muted-foreground">Central time. Or skip it, and we'll reach out.</p>
    </div>
  );
}
