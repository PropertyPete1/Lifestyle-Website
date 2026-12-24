import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { OFFICE_NAME } from "@shared/apartmentsOffice";

/**
 * Peter's own screen for the subscription's payment keys (Dec 24, 2026): /apartments/admin. Site admins only;
 * the server refuses everyone else. He pastes his two Stripe keys here himself. They are locked away on save
 * and never shown again; this screen only ever shows whether each is saved and how it ends.
 */
export default function ApartmentsAdmin() {
  const utils = trpc.useUtils();
  const status = trpc.apartments.admin.billingKeys.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const save = trpc.apartments.admin.saveBillingKeys.useMutation({
    onSuccess: (result) => { setSecretKey(""); setWebhookSecret(""); if (result.ok) { setProblem(null); toast.success("Saved and locked away."); void utils.apartments.admin.billingKeys.invalidate(); } else setProblem(result.message); },
    onError: () => { setSecretKey(""); setWebhookSecret(""); setProblem("That did not save. Try again."); },
  });
  const pay = trpc.apartments.admin.subscriberPay.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const setPay = trpc.apartments.admin.setSubscriberPay.useMutation({
    onSuccess: (result) => { toast.success(result.teamPay ? "Outside agents now see the team's pay numbers." : "Outside agents no longer see the team's pay numbers."); void utils.apartments.admin.subscriberPay.invalidate(); },
    onError: () => toast.error("That did not save. Try again."),
  });
  const shell = (children: React.ReactNode) => <main className="deals-light min-h-screen max-w-full overflow-x-clip bg-background" data-apartments-admin="true">
    <header className="border-b border-border/70 px-4 py-4 sm:px-6"><p className="text-[11px] font-semibold uppercase tracking-widest text-gold">Owner settings</p><p className="font-serif text-xl font-semibold text-foreground">{OFFICE_NAME}</p></header>
    <section className="mx-auto max-w-2xl px-4 pb-16 pt-8 sm:px-6">{children}</section>
  </main>;
  if (status.isLoading) return shell(<p className="text-sm text-muted-foreground">Loading…</p>);
  if (status.isError || !status.data) return shell(<><h1 className="font-serif text-3xl font-semibold text-foreground">Owner only</h1><p className="mt-3 text-base text-muted-foreground">Sign in to the site as an admin to open this page.</p></>);
  const data = status.data;
  const endpoint = `${window.location.origin}${data.webhookPath}`;
  const row = (label: string, value: string | null) => <li className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 py-2 text-base"><span className="text-foreground">{label}</span><span className={value ? "font-medium text-foreground" : "text-muted-foreground"} data-key-state={value ? "saved" : "missing"}>{value ? `Saved · ${value}` : "Not saved yet"}</span></li>;
  return shell(<>
    <h1 className="font-serif text-3xl font-semibold leading-tight text-foreground">Subscription payments</h1>
    <p className="mt-2 text-base text-muted-foreground" data-payments={data.open ? "open" : "closed"}>{data.open ? "Payments are open. Outside agents can start their free trial." : "Payments are closed until both keys below are saved."}</p>
    <ul className="mt-5">{row("Stripe secret key", data.secretKey)}{row("Webhook signing secret", data.webhookSecret)}</ul>

    <ol className="mt-6 list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
      <li>In Stripe, open Developers, then API keys. Copy the secret key and paste it below.</li>
      <li>In Stripe, open Developers, then Webhooks, and add an endpoint with this address: <span className="break-all font-medium text-foreground" data-webhook-url="true">{endpoint}</span></li>
      <li>Pick these events: checkout.session.completed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted.</li>
      <li>Copy that endpoint's signing secret and paste it below.</li>
      <li>In Stripe, turn on the customer portal (Settings, Billing, Customer portal) so agents can change their card or cancel.</li>
    </ol>

    <form className="mt-6 space-y-4" onSubmit={(event) => { event.preventDefault(); save.mutate({ secretKey: secretKey || null, webhookSecret: webhookSecret || null }); }}>
      <div><Label htmlFor="bk-secret">Stripe secret key</Label><Input id="bk-secret" type="password" autoComplete="off" spellCheck={false} maxLength={400} placeholder="Starts with sk_" value={secretKey} onChange={(event) => setSecretKey(event.target.value)} className="mt-1 min-h-12 text-base" /></div>
      <div><Label htmlFor="bk-webhook">Webhook signing secret</Label><Input id="bk-webhook" type="password" autoComplete="off" spellCheck={false} maxLength={400} placeholder="Starts with whsec_" value={webhookSecret} onChange={(event) => setWebhookSecret(event.target.value)} className="mt-1 min-h-12 text-base" /></div>
      {problem && <p className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-foreground" role="alert">{problem}</p>}
      <Button type="submit" disabled={save.isPending || (!secretKey.trim() && !webhookSecret.trim())} className="min-h-12 bg-gold px-8 text-base font-semibold text-primary-foreground hover:bg-gold/90">{save.isPending ? "Saving…" : "Save"}</Button>
      <p className="text-xs text-muted-foreground">Keys are locked away when saved and are never shown again. To change one, paste the new one. Use Stripe's test keys first.</p>
    </form>

    <section className="mt-12 border-t border-border pt-8" data-subscriber-pay={pay.data ? (pay.data.teamPay ? "on" : "off") : "loading"}>
      <h2 className="font-serif text-2xl font-semibold leading-tight text-foreground">What outside agents see</h2>
      <p className="mt-2 text-base text-muted-foreground">Outside agents always see every live community, its details, specials and photos. This switch decides whether they also see the pay numbers your team gathered.</p>
      <p className="mt-4 text-lg font-semibold text-foreground">{pay.data ? (pay.data.teamPay ? "On: they see the team's pay numbers." : "Off: they see only the pay they type in themselves.") : "Loading…"}</p>
      {pay.data && <Button type="button" variant="outline" disabled={setPay.isPending} className="mt-3 min-h-12 px-6 text-base" onClick={() => { if (pay.data.teamPay || window.confirm("Show every outside agent what each community pays your team?")) setPay.mutate({ teamPay: !pay.data.teamPay }); }} data-subscriber-pay-toggle="true">{setPay.isPending ? "Saving…" : pay.data.teamPay ? "Turn it off" : "Turn it on"}</Button>}
      <p className="mt-3 text-xs text-muted-foreground">Either way they never see who on your team set a number, your team's clients, lists, leads, leases or books.</p>
    </section>
  </>);
}
