import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import FormError from "@/components/FormError";
import { EMAIL_HINT, humanizeSubmitError, isUsableEmail, isUsablePhone, PHONE_HINT } from "@shared/formErrors";
import { trpc } from "@/lib/trpc";
import { SITE } from "@shared/site";
import { markLeadCaptured } from "@/lib/leadSession";
import { getVisitorId } from "@/lib/visitor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CheckCircle2, MessageSquareText } from "lucide-react";

export interface QualifyingField {
  key: string;
  label: string;
  options: string[];
}

interface LeadFormProps {
  sourceTag: string;
  heading?: string;
  submitLabel?: string;
  showMessage?: boolean;
  messageLabel?: string;
  qualifying?: QualifyingField[];
  /** extra static answers merged into the payload (e.g. listing address) */
  extraAnswers?: Record<string, unknown>;
  compact?: boolean;
  onSuccess?: () => void;
  /**
   * Nov 3, 2026 (Peter: "make our social links text them too"): first name and number only. The email box and the
   * consent checkbox go; consent is the sentence under the button, and the thank-you says a text is coming.
   */
  textMe?: boolean;
  /** Dec 9, 2026 (Peter: "I want serious people"): the email box is required, not optional. */
  emailRequired?: boolean;
}

/**
 * Universal lead capture form. Every lead form on the site uses this:
 * TCPA consent (required), qualifying questions, FUB sync via server.
 */
export default function LeadForm({
  sourceTag,
  heading,
  submitLabel = "Submit",
  showMessage = false,
  messageLabel = "Message",
  qualifying = [],
  extraAnswers,
  compact = false,
  onSuccess,
  textMe = false,
  emailRequired = false,
}: LeadFormProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [done, setDone] = useState(false);

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const submit = trpc.leads.submit.useMutation({
    onSuccess: () => {
      setDone(true);
      markLeadCaptured();
      if (!textMe) toast.success("Thank you — we typically respond within 30 minutes.");
      onSuccess?.();
    },
    onError: (err) => setSubmitError(humanizeSubmitError(err)),
  });

  if (done && textMe) {
    return (
      <div data-lead-converted className="flex flex-col items-center text-center py-10 gap-3">
        <MessageSquareText className="h-10 w-10 text-gold" />
        <h3 className="font-serif text-2xl">Check your texts.</h3>
        <p className="text-sm text-muted-foreground max-w-sm">
          We'll text you in the next few minutes — we typically respond within 30 minutes.
        </p>
      </div>
    );
  }
  if (done) {
    return (
      <div data-lead-converted className="flex flex-col items-center text-center py-10 gap-3">
        <CheckCircle2 className="h-10 w-10 text-gold" />
        <h3 className="font-serif text-2xl">Thank You</h3>
        <p className="text-sm text-muted-foreground max-w-sm">
          Your request has been received. A member of Lifestyle Design Realty will reach out — we typically respond within 30 minutes.
        </p>
      </div>
    );
  }

  /** Extracted so the failure banner's "Try again" can re-send the same data. */
  const doSubmit = () => {
    // The disabled submit button already absorbs real double-taps, but that
    // makes "one lead per submission" a property of a DOM attribute rather than
    // of this function. A duplicate here is a duplicate contact in FUB, so the
    // in-flight check lives with the send.
    if (submit.isPending) return;
    setSubmitError(null);
    submit.mutate({
      name,
      email,
      phone,
      message: message || undefined,
      sourceTag,
      answers: { ...answers, ...extraAnswers, ...(textMe ? { textMe: "Yes - asked to be texted from the website" } : {}) },
      tcpaConsent: true,
      visitorId: getVisitorId() || undefined,
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setFieldError(null);
    if (!consent && !textMe) {
      // Inline + persistent, not a toast: the checkbox is below the fold on
      // mobile, so a disappearing toast left the submit looking dead.
      setFieldError("Please agree to the consent terms to continue.");
      return;
    }
    // Catch the server's phone rule here so the visitor gets a message pointing
    // at the field instead of a round-trip rejection.
    if (!isUsablePhone(phone)) {
      setFieldError(PHONE_HINT);
      return;
    }
    if (emailRequired && !textMe && !isUsableEmail(email)) {
      setFieldError(EMAIL_HINT);
      return;
    }
    if (emailRequired && qualifying.some((q) => !answers[q.key])) {
      setFieldError("Please pick what you're interested in.");
      return;
    }
    doSubmit();
  };

  return (
    <form onSubmit={handleSubmit} data-lead-text-me={textMe ? "true" : undefined} className="space-y-4 text-left">
      {heading && <h3 className="font-serif text-2xl md:text-3xl mb-2">{heading}</h3>}
      <div className={compact ? "space-y-3" : "grid sm:grid-cols-2 gap-4"}>
        <div className="space-y-1.5">
          <Label htmlFor={`${sourceTag}-name`} className="text-xs uppercase tracking-widest text-muted-foreground">{textMe ? "First name *" : "Full Name *"}</Label>
          <Input id={`${sourceTag}-name`} autoComplete={textMe ? "given-name" : undefined} value={name} onChange={(e) => setName(e.target.value)} required className="bg-secondary/60 border-border" />
        </div>
        {!textMe && <div className="space-y-1.5">
          <Label htmlFor={`${sourceTag}-email`} className="text-xs uppercase tracking-widest text-muted-foreground">Email {emailRequired ? "*" : <span className="normal-case tracking-normal">(optional)</span>}</Label>
          <Input id={`${sourceTag}-email`} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required={emailRequired || undefined} className="bg-secondary/60 border-border" />
        </div>}
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={`${sourceTag}-phone`} className="text-xs uppercase tracking-widest text-muted-foreground">{textMe ? "Your mobile number *" : "Phone *"}</Label>
          <Input
            id={`${sourceTag}-phone`}
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
            aria-invalid={fieldError === PHONE_HINT || undefined}
            aria-describedby={fieldError === PHONE_HINT ? `${sourceTag}-phone-error` : undefined}
            className="bg-secondary/60 border-border"
          />
          {fieldError === PHONE_HINT && (
            <p id={`${sourceTag}-phone-error`} role="alert" className="text-[11px] text-destructive">{PHONE_HINT}</p>
          )}
        </div>
      </div>

      {qualifying.length > 0 && (
        <div className={compact ? "space-y-3" : "grid sm:grid-cols-2 gap-4"}>
          {qualifying.map((q) => (
            <div key={q.key} className="space-y-1.5">
              <Label className="text-xs uppercase tracking-widest text-muted-foreground">{q.label}</Label>
              <Select
                value={answers[q.key] ?? ""}
                onValueChange={(v) => setAnswers((a) => ({ ...a, [q.key]: v }))}>
                <SelectTrigger className="bg-secondary/60 border-border w-full">
                  <SelectValue placeholder="Select..." />
                </SelectTrigger>
                <SelectContent>
                  {q.options.map((o) => (
                    <SelectItem key={o} value={o}>{o}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
        </div>
      )}

      {showMessage && (
        <div className="space-y-1.5">
          <Label htmlFor={`${sourceTag}-msg`} className="text-xs uppercase tracking-widest text-muted-foreground">{messageLabel}</Label>
          <Textarea id={`${sourceTag}-msg`} value={message} onChange={(e) => setMessage(e.target.value)} rows={4} className="bg-secondary/60 border-border" />
        </div>
      )}

      {/* TCPA consent — required on every lead form (the text-me form carries it as the sentence under the button) */}
      {!textMe && <div className="flex items-start gap-3 pt-1">
        <Checkbox
          id={`${sourceTag}-consent`}
          checked={consent}
          onCheckedChange={(v) => setConsent(v === true)}
          className="mt-0.5"
        />
        <label htmlFor={`${sourceTag}-consent`} className="text-[11px] leading-relaxed text-muted-foreground cursor-pointer">
          {SITE.tcpaConsent}{" "}
          <Link href="/privacy" className="underline underline-offset-2 hover:text-gold">Privacy Policy</Link>{" "}
          and <Link href="/terms" className="underline underline-offset-2 hover:text-gold">Terms</Link>.
        </label>
      </div>}

      {fieldError && fieldError !== PHONE_HINT && (
        <p role="alert" className="text-[11px] text-destructive">{fieldError}</p>
      )}
      {submitError && (
        <FormError message={submitError} onRetry={doSubmit} retrying={submit.isPending} />
      )}

      <Button
        type="submit"
        disabled={submit.isPending}
        className="min-h-12 w-full sm:w-auto bg-gold text-primary-foreground hover:bg-gold/90 font-serif text-[19px] font-normal normal-case tracking-normal px-8 py-5 rounded-none">
        {submit.isPending ? (textMe ? "Sending..." : "Submitting...") : submitLabel}
      </Button>
      {textMe && (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          By tapping the button you agree to get a text from Lifestyle Design Realty at this number. Message and data rates may apply.
          Reply STOP anytime. See our{" "}
          <Link href="/privacy" className="underline underline-offset-2 hover:text-gold">Privacy Policy</Link>{" "}
          and <Link href="/terms" className="underline underline-offset-2 hover:text-gold">Terms</Link>.
        </p>
      )}
    </form>
  );
}
