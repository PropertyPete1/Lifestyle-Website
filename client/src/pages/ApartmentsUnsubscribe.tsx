import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { OFFICE_NAME } from "@shared/apartmentsOffice";

/**
 * Stops the monthly email to an outside agent (Dec 24, 2026): /apartments/unsubscribe. No sign-in. With the token
 * from their own link it is one tap; without one they type the address the email goes to. The answer is the
 * same whether or not that address has an account.
 */
export default function ApartmentsUnsubscribe() {
  const token = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("t");
  const [email, setEmail] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const stop = trpc.apartments.subscriber.unsubscribe.useMutation({
    onSuccess: (result) => { if (result.ok) { setDone(result.message); setProblem(null); } else setProblem(result.message); },
    onError: () => setProblem("That did not go through. Check your connection and try again."),
  });
  return <main className="deals-light min-h-screen max-w-full overflow-x-clip bg-background" data-apartments-unsubscribe={done ? "done" : "ask"}>
    <header className="border-b border-border/70 px-4 py-4 sm:px-6"><p className="text-[11px] font-semibold uppercase tracking-widest text-gold">Monthly email</p><p className="font-serif text-xl font-semibold text-foreground">{OFFICE_NAME}</p></header>
    <section className="mx-auto max-w-xl px-4 pb-16 pt-8 sm:px-6">
      <h1 className="font-serif text-3xl font-semibold leading-tight text-foreground">{done ? "You are unsubscribed" : "Stop the monthly email"}</h1>
      {done ? <p className="mt-3 text-base text-muted-foreground" role="status">{done}</p> : <form className="mt-4 space-y-4" onSubmit={(event) => { event.preventDefault(); stop.mutate(token ? { token } : { email }); }}>
        {token ? <p className="text-base text-muted-foreground">One tap and we stop emailing you. Your account, if you have one, stays as it is.</p> : <>
          <p className="text-base text-muted-foreground">Type the address the email goes to. We stop for good. Your account, if you have one, stays as it is.</p>
          <div><Label htmlFor="un-email">Email</Label><Input id="un-email" required type="email" inputMode="email" autoComplete="email" maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 min-h-12 text-base" /></div>
        </>}
        {problem && <p className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-foreground" role="alert">{problem}</p>}
        <Button type="submit" disabled={stop.isPending} className="min-h-14 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{stop.isPending ? "Stopping…" : "Unsubscribe"}</Button>
      </form>}
    </section>
  </main>;
}
