import { useEffect, useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { OFFICE_NAME } from "@shared/apartmentsOffice";
import { BROKER_PAY_BY_LABELS, brokerBillingProblems, brokerBillingRefusals, brokerProfileProblems, documentBrokerage, guestCardBrokerage, type BrokerBilling, type BrokerProfile } from "@shared/apartmentsSubscription";
import { OUTSIDE_PAY_METHODS } from "@shared/apartmentsLeasing";

/**
 * The door for agents outside the brokerage (Dec 24, 2026): /apartments/agents. Sign up or sign in with a texted
 * code, then their own account: where the subscription stands and "My brokerage", the details that print on
 * their guest cards. Not linked from anywhere until Peter says go.
 *
 * Nothing on this page shows a community or what one pays.
 */

type Mode = "signup" | "signin";
type Account = inferRouterOutputs<AppRouter>["apartments"]["subscriber"]["me"]["account"];
const field = "mt-1 min-h-12 text-base";

/* What an outside agent gets, on the sign-up page. Each line is a screen that exists in their office. */
const SIGNUP_GETS = [
  "Second-chance filters: broken lease, eviction, low credit and more",
  "Send a client a list in one tap. They tap a heart on the ones they like.",
  "Guest cards, lease confirmations and invoices with your brokerage on them",
  "Your own apartment search link for your socials and your website, with your brokerage on it",
  "Your own lead form and link. Every lead is yours.",
  "A lease tracker that shows what you are owed",
  "Connects to your Follow Up Boss",
];

function Shell({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) {
  return <main className="deals-light min-h-screen max-w-full overflow-x-clip bg-background" data-apartments-agents="true">
    <header className="border-b border-border/70 px-4 py-4 sm:px-6">
      <p className="text-[11px] font-semibold uppercase tracking-widest text-gold">Agent office</p>
      <p className="font-serif text-xl font-semibold text-foreground">{OFFICE_NAME}</p>
    </header>
    <section className={`mx-auto px-4 pb-16 pt-8 sm:px-6 ${wide ? "max-w-3xl" : "max-w-xl"}`}>{children}</section>
  </main>;
}

function Problems({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  return <ul className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-foreground" role="alert" data-problems={lines.length}>{lines.map((line) => <li key={line}>{line}</li>)}</ul>;
}

/* ── signed out: sign up or sign in ────────────────────────────────── */

function Door({ onIn }: { onIn: () => void }) {
  const plan = trpc.apartments.subscriber.plan.useQuery(undefined, { staleTime: Infinity, refetchOnWindowFocus: false });
  const [mode, setMode] = useState<Mode>("signup");
  const [form, setForm] = useState({ name: "", email: "", phone: "", license: "" });
  const [agreed, setAgreed] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [team, setTeam] = useState(false);

  const payload = () => ({ mode, phone: form.phone.trim(), signUp: mode === "signup" ? { name: form.name, email: form.email, license: form.license, agreed } : undefined });
  const refused = (result: { message: string; problems: string[]; goTo: string | null }) => {
    setProblems(result.problems.length ? result.problems : [result.message]);
    setTeam(result.goTo === "team");
    if (result.goTo === "signin" || result.goTo === "signup") { setMode(result.goTo); setSentTo(null); setCode(""); }
  };
  const send = trpc.apartments.subscriber.sendCode.useMutation({
    onSuccess: (result) => { if (result.ok) { setProblems([]); setTeam(false); setSentTo(result.displayPhone); setCode(""); } else refused(result); },
    onError: () => setProblems(["That did not go through. Check your connection and try again."]),
  });
  const check = trpc.apartments.subscriber.checkCode.useMutation({
    onSuccess: (result) => { if (result.ok) { toast.success(result.created ? "Your account is made." : "You are signed in."); onIn(); } else refused(result); },
    onError: () => setProblems(["That did not go through. Check your connection and try again."]),
  });
  const swap = (next: Mode) => { setMode(next); setProblems([]); setTeam(false); setSentTo(null); setCode(""); };

  return <Shell>
    <h1 className="font-serif text-3xl font-semibold leading-tight text-foreground sm:text-4xl">{mode === "signup" ? "Your own apartment locating office" : "Welcome back"}</h1>
    {mode === "signup" && plan.data && <p className="mt-3 text-base text-muted-foreground" data-plan-line="true">For {plan.data.state} agents with an active license. {plan.data.trialDays} days free, then {plan.data.priceLabel} a {plan.data.every}. Cancel any time.</p>}
    {mode === "signup" && sentTo === null && <ul className="mt-4 space-y-2 rounded-2xl border border-border bg-card p-4 text-sm text-foreground" data-plan-gets="true">
      {[...(plan.data?.teamPay === false ? [] : ["What each community pays locators, best pay first"]), ...SIGNUP_GETS].map((line) => <li key={line} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" /><span className="min-w-0">{line}</span></li>)}
    </ul>}
    {mode === "signin" && <p className="mt-3 text-base text-muted-foreground">Type the mobile number on your account. We text you a code.</p>}

    <div className="mt-6 grid grid-cols-2 gap-2" role="tablist" aria-label="Sign up or sign in">
      {(["signup", "signin"] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={mode === item} onClick={() => swap(item)} data-mode={item}
        className={`min-h-12 rounded-xl border text-base font-medium ${mode === item ? "border-gold bg-gold text-primary-foreground" : "border-input bg-card text-foreground"}`}>{item === "signup" ? "Sign up" : "Sign in"}</button>)}
    </div>

    {sentTo === null ? <form className="mt-5 space-y-4" onSubmit={(event) => { event.preventDefault(); send.mutate(payload()); }} data-step="details">
      {mode === "signup" && <>
        <div><Label htmlFor="ag-name">Your name</Label><Input id="ag-name" required minLength={2} maxLength={190} autoComplete="name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className={field} /></div>
        <div><Label htmlFor="ag-email">Email</Label><Input id="ag-email" required type="email" inputMode="email" autoComplete="email" maxLength={320} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} className={field} /></div>
      </>}
      <div><Label htmlFor="ag-phone">Mobile number</Label><Input id="ag-phone" required type="tel" inputMode="tel" autoComplete="tel" maxLength={30} value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} className={field} /></div>
      {mode === "signup" && <>
        <div><Label htmlFor="ag-license">{plan.data?.state ?? "Texas"} license number</Label><Input id="ag-license" required inputMode="numeric" maxLength={20} value={form.license} onChange={(event) => setForm({ ...form, license: event.target.value })} className={field} /><p className="mt-1 text-xs text-muted-foreground">Your own license, and your name above as it is on the license. We check it against the state's public records.</p></div>
        <label className="flex items-start gap-3 text-xs leading-relaxed text-muted-foreground"><input type="checkbox" required className="mt-0.5 h-5 w-5 shrink-0" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} data-terms="true" /><span>{plan.data?.termsText}</span></label>
      </>}
      <Problems lines={problems} />
      {team && <a href="/apartments/team" className="inline-block text-sm text-gold underline">Go to the team's agent office</a>}
      <Button type="submit" disabled={send.isPending} className="min-h-14 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{send.isPending ? "Sending…" : "Text me a code"}</Button>
    </form> : <form className="mt-5 space-y-4" onSubmit={(event) => { event.preventDefault(); check.mutate({ ...payload(), code }); }} data-step="code">
      <p className="text-base text-foreground">We texted a code to <b>{sentTo}</b>.</p>
      <div><Label htmlFor="ag-code">Code</Label><Input id="ag-code" required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={12} value={code} onChange={(event) => setCode(event.target.value)} className={`${field} tracking-widest`} /></div>
      <Problems lines={problems} />
      <Button type="submit" disabled={check.isPending} className="min-h-14 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{check.isPending ? "Checking…" : mode === "signup" ? "Make my account" : "Sign in"}</Button>
      <div className="flex flex-wrap justify-between gap-3 text-sm">
        <button type="button" className="min-h-11 text-gold underline" disabled={send.isPending} onClick={() => send.mutate(payload())}>Text a new code</button>
        <button type="button" className="min-h-11 text-muted-foreground underline" onClick={() => { setSentTo(null); setProblems([]); }}>Change the number</button>
      </div>
    </form>}
  </Shell>;
}

/* ── signed in: the account ────────────────────────────────────────── */

const BROKER_FIELDS: Array<{ key: keyof BrokerProfile; label: string; hint?: string; type?: string; mode?: "numeric" | "tel" | "email" }> = [
  { key: "brokerageName", label: "Brokerage name", hint: "As the public knows it" },
  { key: "brokerageLicense", label: "Brokerage Texas license number", mode: "numeric" },
  { key: "brokerName", label: "Broker's name", hint: "Who a community calls about the commission" },
  { key: "brokerPhone", label: "Broker's phone", type: "tel", mode: "tel" },
  { key: "brokerEmail", label: "Broker's email", type: "email", mode: "email" },
  { key: "addressLine", label: "Mailing address", hint: "Street or P.O. box" },
  { key: "cityLine", label: "City, state and ZIP" },
];

/** Their brokerage's own IABS link: it goes at the foot of every list and form their clients open, where ours would be. */
function NoticeLink({ account, onSaved }: { account: NonNullable<Account>; onSaved: () => void }) {
  const [url, setUrl] = useState(account.iabsUrl ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { setUrl(account.iabsUrl ?? ""); }, [account.iabsUrl]);
  const save = trpc.apartments.subscriber.saveNoticeLink.useMutation({
    onSuccess: (result) => { if (result.ok) { setProblem(null); toast.success(result.iabsUrl ? "Saved. Your clients see your brokerage's notice." : "Removed."); onSaved(); } else setProblem(result.message); },
    onError: () => setProblem("That did not save. Try again."),
  });
  return <form className="mt-6 border-t border-border pt-5" onSubmit={(event) => { event.preventDefault(); save.mutate({ iabsUrl: url }); }} data-notice-link={account.iabsUrl ? "saved" : "none"}>
    <Label htmlFor="br-iabs">Link to your brokerage's IABS form</Label>
    <Input id="br-iabs" type="url" inputMode="url" maxLength={500} placeholder="https://" value={url} onChange={(event) => setUrl(event.target.value)} className={field} />
    <p className="mt-1 text-xs text-muted-foreground">Information About Brokerage Services. It shows at the foot of every list and form your clients open, with your brokerage's name and license number. Ask your broker for the link if you do not have it.</p>
    {problem && <div className="mt-2"><Problems lines={[problem]} /></div>}
    <Button type="submit" variant="outline" disabled={save.isPending || url.trim() === (account.iabsUrl ?? "")} className="mt-3 min-h-12 px-6 text-base">{save.isPending ? "Saving…" : "Save link"}</Button>
  </form>;
}

/**
 * How their brokerage is paid: what the lease confirmation and the two invoices print under "Remit To". Three
 * choices and no bank details. Those three documents stay shut in their office until this is filled in.
 */
function HowPaid({ account, onSaved }: { account: NonNullable<Account>; onSaved: () => void }) {
  const [billing, setBilling] = useState<BrokerBilling>(account.billing);
  const [saved, setSaved] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { setBilling(account.billing); setSaved(true); }, [account.billing]);
  const save = trpc.apartments.subscriber.saveBilling.useMutation({
    onSuccess: (result) => { if (!result.ok) { setProblem(result.message); return; } setProblem(null); setSaved(true); toast.success(result.problems.length ? "Saved. Pick how your brokerage is paid to finish." : "Saved. Your lease confirmation and invoices are ready."); onSaved(); },
    onError: (error) => toast.error(error.message || "That did not save. Try again."),
  });
  const change = (next: Partial<BrokerBilling>) => { setBilling({ ...billing, ...next }); setSaved(false); setProblem(null); };
  const missing = brokerBillingProblems(billing);
  const refused = brokerBillingRefusals(billing);
  const brokerMissing = brokerProfileProblems(account.broker).length > 0;
  const ready = !brokerMissing && missing.length === 0 ? documentBrokerage(account.broker, billing) : null;
  const first = ready?.payMethods[0];
  return <form className="mt-6 border-t border-border pt-5" onSubmit={(event) => { event.preventDefault(); save.mutate(billing); }} data-how-paid={account.billingProblems.length ? "missing" : "ready"}>
    <h3 className="font-serif text-xl font-semibold text-foreground">How my brokerage is paid</h3>
    <p className="mt-1 text-sm text-muted-foreground">This prints on your lease confirmation and your invoices, so the community pays your brokerage. We never ask for a bank account or routing number; do not type one here.</p>
    <fieldset className="mt-4 space-y-2"><legend className="text-sm font-medium text-foreground">The community pays my brokerage by</legend>
      {OUTSIDE_PAY_METHODS.map((method) => <label key={method} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-border bg-background px-4 py-2 text-base text-foreground has-[:checked]:border-gold">
        <input type="radio" name="pay-by" value={method} checked={billing.payBy === method} onChange={() => change({ payBy: method })} className="h-5 w-5 shrink-0 accent-[#b8973a]" />{BROKER_PAY_BY_LABELS[method]}
      </label>)}
    </fieldset>
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2"><Label htmlFor="bp-legal">Brokerage's legal name, if different (optional)</Label><Input id="bp-legal" maxLength={160} placeholder={account.broker.brokerageName ? `${account.broker.brokerageName}, LLC` : "Smith Realty Group, LLC"} value={billing.legalName} onChange={(event) => change({ legalName: event.target.value })} className={field} /><p className="mt-1 text-xs text-muted-foreground">The name a check is made out to.</p></div>
      <div><Label htmlFor="bp-tax">Brokerage's EIN (optional)</Label><Input id="bp-tax" inputMode="numeric" autoComplete="off" maxLength={14} placeholder="12-3456789" value={billing.taxId} onChange={(event) => change({ taxId: event.target.value })} className={field} /><p className="mt-1 text-xs text-muted-foreground">Prints at the foot of your documents. Never a Social Security number.</p></div>
      <div><Label htmlFor="bp-note">One more line under "Remit To" (optional)</Label><Input id="bp-note" maxLength={200} placeholder="Reference the invoice number in the memo." value={billing.payNote} onChange={(event) => change({ payNote: event.target.value })} className={field} /></div>
    </div>
    <div className="mt-3 space-y-3">
      {(problem || refused.length > 0) && <Problems lines={problem ? [problem] : refused} />}
      {!billing.payBy && <p className="text-sm text-muted-foreground" data-how-paid-needed="true">Still needed before a lease confirmation or an invoice can go out: pick how your brokerage is paid.</p>}
      {brokerMissing && <p className="text-sm text-muted-foreground">Finish My brokerage above as well; these documents print it.</p>}
      {first && <div className="max-w-full overflow-hidden rounded-lg border border-[#e2dfd6] bg-white p-4 text-[#1a1a1a]" data-remit-preview="true"><div className="text-[9px] font-semibold uppercase tracking-[0.08em] text-[#7a7a72]">Remit To, as your invoice will print it</div>{first.remit.map((line) => <div key={line} className="break-words text-[12px]">{line}</div>)}<div className="mt-2 break-words border-t border-[#e2dfd6] pt-2 text-[10px] text-[#777]">{ready.docFooter}</div></div>}
      <Button type="submit" variant="outline" disabled={save.isPending || saved} className="min-h-12 px-6 text-base">{save.isPending ? "Saving…" : saved ? "Saved" : "Save how we are paid"}</Button>
    </div>
  </form>;
}

function MyBrokerage({ account, onSaved }: { account: NonNullable<Account>; onSaved: () => void }) {
  const [profile, setProfile] = useState<BrokerProfile>(account.broker);
  const [saved, setSaved] = useState(true);
  useEffect(() => { setProfile(account.broker); setSaved(true); }, [account.broker]);
  const save = trpc.apartments.subscriber.saveBrokerage.useMutation({
    onSuccess: (result) => { setSaved(true); toast.success(result.brokerProblems.length ? "Saved. A few things are still missing." : "Saved. Your guest cards are ready."); onSaved(); },
    onError: (error) => toast.error(error.message || "That did not save. Try again."),
  });
  const missing = brokerProfileProblems(profile);
  const card = missing.length ? null : guestCardBrokerage(profile);

  return <section className="mt-8 rounded-2xl border border-border bg-card p-5" data-my-brokerage="true">
    <h2 className="font-serif text-2xl font-semibold text-foreground">My brokerage</h2>
    <p className="mt-1 text-sm text-muted-foreground">These details print on every guest card you send, so the community registers your client to your brokerage.</p>
    <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); save.mutate(profile); }}>
      {BROKER_FIELDS.map((item) => <div key={item.key} className={item.key === "brokerageName" || item.key === "addressLine" ? "sm:col-span-2" : ""}>
        <Label htmlFor={`br-${item.key}`}>{item.label}</Label>
        <Input id={`br-${item.key}`} type={item.type ?? "text"} inputMode={item.mode} maxLength={200} placeholder={item.hint} value={profile[item.key]} onChange={(event) => { setProfile({ ...profile, [item.key]: event.target.value }); setSaved(false); }} className={field} />
      </div>)}
      <div className="sm:col-span-2 space-y-3">
        {missing.length > 0 && <div data-brokerage-missing={missing.length}><p className="text-sm font-medium text-foreground">Still needed before a guest card can go out:</p><ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">{missing.map((line) => <li key={line}>{line}</li>)}</ul></div>}
        <Button type="submit" disabled={save.isPending || saved} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90 sm:w-auto sm:px-8">{save.isPending ? "Saving…" : saved ? "Saved" : "Save"}</Button>
      </div>
    </form>
    <NoticeLink account={account} onSaved={onSaved} />
    <HowPaid account={account} onSaved={onSaved} />
    {card && <div className="mt-5" data-card-preview="true">
      <p className="text-sm font-medium text-foreground">The top of your guest card will read:</p>
      <div className="mt-2 max-w-full overflow-hidden rounded-lg border border-[#e2dfd6] bg-white p-4 text-[#1a1a1a]">
        {card.letterhead.split("\n").map((line, index) => <div key={line} className={index === 0 ? "break-words font-serif text-[15px] font-bold tracking-[0.12em]" : "break-words text-[11px] text-[#666]"}>{line}</div>)}
        <p className="mt-3 border-t border-[#e2dfd6] pt-3 text-[11px] leading-relaxed text-[#666]">{card.intro}</p>
        <p className="mt-2 text-[11px] text-[#444]">{card.agentLine}</p>
      </div>
    </div>}
  </section>;
}

/** Their own apartment search link: the address to post, and the search for their own website. */
function MyLink({ account }: { account: NonNullable<Account> }) {
  const [copied, setCopied] = useState<"link" | "code" | null>(null);
  const { page } = account;
  const copy = (what: "link" | "code", text: string) => {
    void navigator.clipboard?.writeText(text).then(() => { setCopied(what); window.setTimeout(() => setCopied(null), 2500); }).catch(() => toast.error("That did not copy. Press and hold the link to copy it."));
  };
  return <section className="mt-8 rounded-2xl border border-border bg-card p-5" data-my-link={page.open ? "open" : "closed"}>
    <h2 className="font-serif text-2xl font-semibold text-foreground">My apartment search link</h2>
    <p className="mt-1 text-sm text-muted-foreground">Your own apartment search, with your name and your brokerage on it. Post it on your socials or put it on your website. Everyone who asks about a place through it is your lead{account.crm.connected ? " and goes into your Follow Up Boss" : ""}.</p>
    {page.open && page.url && page.embedCode ? <>
      <p className="mt-4 break-all rounded-xl border border-border bg-background px-4 py-3 text-base font-medium text-foreground" data-my-link-url="true">{page.url.replace(/^https?:\/\//, "")}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <Button type="button" onClick={() => copy("link", page.url!)} className="min-h-12 bg-gold px-6 text-base font-semibold text-primary-foreground hover:bg-gold/90" data-my-link-copy="true">{copied === "link" ? "Copied" : "Copy my link"}</Button>
        <Button type="button" variant="outline" onClick={() => copy("code", page.embedCode!)} className="min-h-12 px-6 text-base" data-my-link-embed="true">{copied === "code" ? "Copied" : "Copy search for my website"}</Button>
        <a href={page.url} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center px-2 text-sm text-gold underline" data-my-link-open="true">See my page</a>
      </div>
      {!account.crm.connected && <p className="mt-3 text-xs text-muted-foreground">Your leads show on the Leads tab in your office. Connect your Follow Up Boss below and they go there too.</p>}
      {!account.iabsUrl && <p className="mt-1 text-xs text-muted-foreground">Add your brokerage's IABS link under My brokerage and it shows at the foot of your page.</p>}
    </> : <div className="mt-4" data-my-link-needs={page.problems.length}>
      <p className="text-sm font-medium text-foreground">Your link opens once:</p>
      <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">{page.problems.map((line) => <li key={line}>{line}</li>)}</ul>
    </div>}
  </section>;
}

function MyCrm({ account, onChanged }: { account: NonNullable<Account>; onChanged: () => void }) {
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const connect = trpc.apartments.subscriber.connectCrm.useMutation({
    onSuccess: (result) => { setKey(""); if (result.ok) { setProblem(null); toast.success("Follow Up Boss is connected."); onChanged(); } else setProblem(result.message); },
    onError: () => { setKey(""); setProblem("That did not go through. Check your connection and try again."); },
  });
  const disconnect = trpc.apartments.subscriber.disconnectCrm.useMutation({ onSuccess: () => { toast.success("Disconnected. Your key is off this site."); onChanged(); } });
  return <section className="mt-8 rounded-2xl border border-border bg-card p-5" data-my-crm={account.crm.connected ? "connected" : "none"}>
    <h2 className="font-serif text-2xl font-semibold text-foreground">My CRM</h2>
    <p className="mt-1 text-sm text-muted-foreground">Connect your own Follow Up Boss so your clients are already here when you type a name. Nobody else sees them.</p>
    {account.crm.connected ? <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 break-words text-base font-medium text-foreground">Follow Up Boss is connected{account.crm.last4 ? ` · key ends ${account.crm.last4}` : ""}</p>
      <button type="button" className="min-h-11 text-sm text-muted-foreground underline" disabled={disconnect.isPending} onClick={() => disconnect.mutate()} data-crm-disconnect="true">Disconnect</button>
    </div> : <form className="mt-4 space-y-3" onSubmit={(event) => { event.preventDefault(); connect.mutate({ key }); }}>
      <div><Label htmlFor="crm-key">Follow Up Boss API key</Label><Input id="crm-key" required type="password" autoComplete="off" spellCheck={false} maxLength={400} value={key} onChange={(event) => setKey(event.target.value)} className={field} /></div>
      <p className="text-xs text-muted-foreground">In Follow Up Boss: Admin, then API, then copy your key. We check it once, lock it away and never show it again. You can disconnect any time.</p>
      {problem && <Problems lines={[problem]} />}
      <Button type="submit" disabled={connect.isPending || !key.trim()} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90 sm:w-auto sm:px-8">{connect.isPending ? "Checking…" : "Connect"}</Button>
    </form>}
  </section>;
}

function MonthlyEmail({ account, onChanged }: { account: NonNullable<Account>; onChanged: () => void }) {
  const stop = trpc.apartments.subscriber.stopMonthlyEmail.useMutation({ onSuccess: () => { toast.success("Done. The monthly email has stopped."); onChanged(); }, onError: () => toast.error("That did not go through. Try again.") });
  return <section className="mt-8 rounded-2xl border border-border bg-card p-5" data-monthly-email={account.monthlyEmail ? "on" : "off"}>
    <h2 className="font-serif text-2xl font-semibold text-foreground">Monthly email</h2>
    {account.monthlyEmail ? <>
      <p className="mt-1 text-sm text-muted-foreground">About once a month we email you what is new in the tool. No more than that.</p>
      <button type="button" className="mt-2 min-h-11 text-sm text-muted-foreground underline" disabled={stop.isPending} onClick={() => stop.mutate()} data-stop-email="true">{stop.isPending ? "Stopping…" : "Stop the monthly email"}</button>
    </> : <p className="mt-1 text-sm text-muted-foreground">You unsubscribed. We will not send it again.</p>}
  </section>;
}

function AccountHome({ account, paymentsOpen, hasBilling, refresh }: { account: NonNullable<Account>; paymentsOpen: boolean; hasBilling: boolean; refresh: () => void }) {
  const signOut = trpc.apartments.subscriber.signOut.useMutation({ onSuccess: refresh });
  const [problem, setProblem] = useState<string | null>(null);
  const go = { onSuccess: (result: { ok: true; url: string } | { ok: false; message: string }) => { if (result.ok) window.location.assign(result.url); else setProblem(result.message); }, onError: () => setProblem("That did not go through. Check your connection and try again.") };
  const checkout = trpc.apartments.subscriber.startCheckout.useMutation(go);
  const portal = trpc.apartments.subscriber.billingPortal.useMutation(go);
  const { access } = account;
  // Back from the payment page: the payment company tells the site a moment later, so look again a few times.
  const justPaid = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("paid") === "1";
  useEffect(() => {
    if (!justPaid || access.open) return;
    const timers = [2000, 5000, 10000, 20000].map((ms) => window.setTimeout(refresh, ms));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [justPaid, access.open]);
  return <Shell wide>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="break-words font-serif text-3xl font-semibold leading-tight text-foreground">Hi, {account.firstName}</h1>
        <p className="mt-1 break-words text-sm text-muted-foreground">{account.email} · {account.phoneDisplay}{account.licenseNumber ? ` · License ${account.licenseNumber}` : ""}</p>
      </div>
      <button type="button" className="min-h-11 text-sm text-muted-foreground underline" disabled={signOut.isPending} onClick={() => signOut.mutate()} data-sign-out="true">Sign out</button>
    </div>

    <section className={`mt-6 rounded-2xl border p-5 ${access.open ? "border-gold/50 bg-gold/5" : "border-border bg-card"}`} data-subscription={access.reason}>
      <p className="text-[11px] font-semibold uppercase tracking-widest text-gold">Subscription</p>
      <p className="mt-1 text-lg font-semibold text-foreground">{justPaid && !access.open ? "Thank you. Setting up your office…" : access.line}</p>
      {access.open && <a href="/apartments/office" className="mt-4 inline-flex min-h-12 items-center justify-center rounded-xl bg-gold px-8 text-base font-semibold text-primary-foreground" data-open-office="true">Open my office</a>}
      {!access.open && !justPaid && <>
        <p className="mt-2 text-sm text-muted-foreground">{account.trialAvailable ? `${account.plan.trialDays} days free, then ${account.plan.priceLabel} a ${account.plan.every}. Your card is taken at the start and not charged until the trial ends. Cancel any time.` : `${account.plan.priceLabel} a ${account.plan.every}. Cancel any time.`}</p>
        <p className="mt-3 text-sm text-foreground" data-license={account.license.state}>{account.license.line}</p>
        <Button type="button" disabled={!paymentsOpen || !account.license.verified || checkout.isPending} onClick={() => { setProblem(null); checkout.mutate(); }} className="mt-4 min-h-12 bg-gold px-8 text-base font-semibold text-primary-foreground hover:bg-gold/90" data-subscribe={paymentsOpen ? "open" : "soon"}>{checkout.isPending ? "Opening…" : account.trialAvailable ? "Start my free trial" : "Subscribe"}</Button>
        {paymentsOpen ? <p className="mt-2 text-xs text-muted-foreground">You type your card on our payment company's secure page, not here.</p>
          : <p className="mt-2 text-xs text-muted-foreground">Payments are not open yet. Fill in your brokerage below so you are ready the day they are.</p>}
      </>}
      {access.open && !account.license.verified && <p className="mt-3 text-sm text-foreground" data-license={account.license.state}>{account.license.line}</p>}
      {hasBilling && <button type="button" className="mt-3 block min-h-11 text-sm text-gold underline" disabled={portal.isPending} onClick={() => { setProblem(null); portal.mutate(); }} data-billing-portal="true">{portal.isPending ? "Opening…" : "Change my card or cancel"}</button>}
      {problem && <div className="mt-3"><Problems lines={[problem]} /></div>}
    </section>

    <MyLink account={account} />
    <MyBrokerage account={account} onSaved={refresh} />
    <MyCrm account={account} onChanged={refresh} />
    <MonthlyEmail account={account} onChanged={refresh} />
  </Shell>;
}

export default function ApartmentsAgents() {
  const utils = trpc.useUtils();
  const me = trpc.apartments.subscriber.me.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const refresh = () => { void utils.apartments.subscriber.me.invalidate(); };
  if (me.isLoading) return <Shell><p className="text-sm text-muted-foreground">Loading…</p></Shell>;
  if (me.data?.signedIn && me.data.account) return <AccountHome account={me.data.account} paymentsOpen={me.data.paymentsOpen} hasBilling={me.data.hasBilling} refresh={refresh} />;
  return <Door onIn={refresh} />;
}
