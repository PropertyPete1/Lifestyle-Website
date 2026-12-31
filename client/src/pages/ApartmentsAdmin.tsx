import { useEffect, useState } from "react";
import { WEEK_DAYS, WEEK_DAY_NAMES, type OpenWeek } from "@shared/apartmentsRobotTimes";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { OFFICE_NAME } from "@shared/apartmentsOffice";
import { ROBOT_LIVE_WORD, SEND_MODE_LABELS } from "@shared/apartmentsRobotSend";
import { CARD_MODE_LABELS } from "@shared/apartmentsRobotCards";

/**
 * Peter's own screen for the subscription's payment keys (Dec 24, 2026): /apartments/admin. Site admins only;
 * the server refuses everyone else. He pastes his two Stripe keys here himself. They are locked away on save
 * and never shown again; this screen only ever shows whether each is saved and how it ends.
 */
export default function ApartmentsAdmin() {
  const utils = trpc.useUtils();
  const status = trpc.apartments.admin.billingKeys.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const check = trpc.apartments.admin.checkBilling.useMutation();
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const save = trpc.apartments.admin.saveBillingKeys.useMutation({
    onSuccess: (result) => { setSecretKey(""); setWebhookSecret(""); if (result.ok) { setProblem(null); toast.success("Saved and locked away."); void utils.apartments.admin.billingKeys.invalidate(); } else setProblem(result.message); },
    onError: () => { setSecretKey(""); setWebhookSecret(""); setProblem("That did not save. Try again."); },
  });
  const pay = trpc.apartments.admin.subscriberPay.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const setPay = trpc.apartments.admin.setSubscriberPay.useMutation({
    onSuccess: (result) => { toast.success(result.teamPay ? "Licensed outside agents with an open office now see the team's pay numbers." : "Outside agents no longer see the team's pay numbers."); void utils.apartments.admin.subscriberPay.invalidate(); },
    onError: () => toast.error("That did not save. Try again."),
  });
  const queue = trpc.apartments.admin.licenseQueue.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const decide = trpc.apartments.admin.decideLicense.useMutation({
    onSuccess: (result) => { toast.success(result.state === "approved" ? "Approved. They can start their free trial." : "Declined. Their trial stays off."); void utils.apartments.admin.licenseQueue.invalidate(); },
    onError: () => toast.error("That did not save. Try again."),
  });
  const robot = trpc.apartments.admin.robot.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const setRobot = trpc.apartments.admin.setRobot.useMutation({
    onSuccess: (result) => { toast.success(result.mode === "practice" ? "Practice is on. The robot writes what it would say; nothing is sent." : "The robot is off."); void utils.apartments.admin.robot.invalidate(); },
    onError: () => toast.error("That did not save. Try again."),
  });
  // Live (real sending). The server refuses it until it is all built, and then only with the word typed in.
  const [liveWord, setLiveWord] = useState("");
  const setRobotSend = trpc.apartments.admin.setRobotSend.useMutation({
    onSuccess: (result) => { toast.success(`How texts go: ${SEND_MODE_LABELS[result.send]}.`); void utils.apartments.admin.robot.invalidate(); },
    onError: () => toast.error("That did not save. Try again."),
  });
  const setRobotLive = trpc.apartments.admin.setRobotLive.useMutation({
    onSuccess: () => { setLiveWord(""); toast.success("The robot is live."); void utils.apartments.admin.robot.invalidate(); },
    onError: (error) => toast.error(error.message || "That did not save. Try again."),
  });
  const cards = trpc.apartments.admin.robotCards.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const setCards = trpc.apartments.admin.setRobotCards.useMutation({
    onSuccess: (result) => { toast.success(`Guest cards: ${CARD_MODE_LABELS[result.mode]}.`); void utils.apartments.admin.robotCards.invalidate(); },
    onError: (error) => toast.error(error.message || "That did not save."),
  });
  const gmail = trpc.apartments.admin.robotGmail.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [pairLine, setPairLine] = useState("");
  const [askUnpair, setAskUnpair] = useState(false);
  const pairGmail = trpc.apartments.admin.pairRobotGmail.useMutation({
    onSuccess: () => { setPairLine(""); toast.success("Your Gmail is connected for guest cards."); void utils.apartments.admin.robotGmail.invalidate(); },
    onError: (error) => toast.error(error.message || "That did not save."),
  });
  const unpairGmail = trpc.apartments.admin.unpairRobotGmail.useMutation({
    onSuccess: () => { setAskUnpair(false); toast.success("Disconnected. No guest card can go."); void utils.apartments.admin.robotGmail.invalidate(); },
    onError: (error) => toast.error(error.message || "That did not save."),
  });
  const hours = trpc.apartments.admin.robotHours.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [week, setWeek] = useState<OpenWeek | null>(null);
  useEffect(() => { if (hours.data && !week) setWeek(hours.data.week); }, [hours.data, week]);
  const saveHours = trpc.apartments.admin.setRobotHours.useMutation({
    onSuccess: (result) => { setWeek(result.week); toast.success("Saved."); void utils.apartments.admin.robotHours.invalidate(); },
    onError: (error) => toast.error(error.message || "That did not save. Try again."),
  });
  const hourName = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "AM" : "PM"}`;
  const mac = trpc.apartments.admin.robotMac.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  /* The Mac's key is on this screen once, right after it is made, and is gone on reload. It is never stored in the browser. */
  const [macKey, setMacKey] = useState<string | null>(null);
  const makeMacKey = trpc.apartments.admin.makeRobotMacKey.useMutation({
    onSuccess: (result) => { setMacKey(result.key); void utils.apartments.admin.robotMac.invalidate(); },
    onError: () => toast.error("That did not work. Try again."),
  });
  const removeMacKey = trpc.apartments.admin.removeRobotMacKey.useMutation({
    onSuccess: () => { setMacKey(null); toast.success("The key is removed. The Mac can no longer ask."); void utils.apartments.admin.robotMac.invalidate(); },
    onError: () => toast.error("That did not work. Try again."),
  });
  const wipeRobot = trpc.apartments.admin.wipeRobotPractice.useMutation({
    onSuccess: (result) => toast.success(result.conversations === 0 ? "There was nothing to clear." : `Cleared. ${result.conversations} conversation${result.conversations === 1 ? "" : "s"} set back to new.`),
    onError: () => toast.error("That did not work. Try again."),
  });
  const campaign = trpc.apartments.admin.campaign.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const setCampaign = trpc.apartments.admin.setCampaign.useMutation({
    onSuccess: (result) => { toast.success(result.on ? "On. Sign-ups now go to Follow Up Boss with their tags." : "Off. Nothing more is sent to Follow Up Boss."); void utils.apartments.admin.campaign.invalidate(); },
    onError: () => toast.error("That did not save. Try again."),
  });
  const sheet = trpc.apartments.admin.sheetSync.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  /* What the last press of "Check the sheet" or "Load it now" answered. Counts and row notes only; it is gone on reload. */
  const [sheetLook, setSheetLook] = useState<{ status: string; message: string; reasons: string[]; notes: string[] } | null>(null);
  const setSheet = trpc.apartments.admin.setSheetSync.useMutation({
    onSuccess: (result) => { toast.success(result.on ? "On. The site reads your sheet every morning." : "Off. The site no longer reads your sheet."); void utils.apartments.admin.sheetSync.invalidate(); },
    onError: () => toast.error("That did not save. Try again."),
  });
  const checkSheet = trpc.apartments.admin.checkSheet.useMutation({
    onSuccess: (result) => setSheetLook(result),
    onError: () => toast.error("That did not work. Try again."),
  });
  const loadSheet = trpc.apartments.admin.loadSheet.useMutation({
    onSuccess: (result) => { setSheetLook(result.look); void utils.apartments.admin.sheetSync.invalidate(); },
    onError: () => toast.error("That did not work. Try again."),
  });
  /* Map pins: paying communities with an address and no spot on the map. Counts only. */
  const pins = trpc.apartments.admin.mapPins.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [pinsSaid, setPinsSaid] = useState<string | null>(null);
  const placePins = trpc.apartments.admin.placeMapPins.useMutation({
    onSuccess: (result) => { setPinsSaid(result.message); void utils.apartments.admin.mapPins.invalidate(); },
    onError: () => toast.error("That did not work. Try again in a minute."),
  });
  /* Photos: paying communities with none, and why. Names and counts only. */
  const gapsAsked = trpc.apartments.admin.photoGaps.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  // An answer that is not the list (an older server during a deploy) is shown as "could not be loaded", never as a broken page.
  const gapsData = gapsAsked.data && Array.isArray(gapsAsked.data.groups) ? gapsAsked.data : undefined;
  const gaps = { data: gapsData, isError: gapsAsked.isError || (gapsAsked.isSuccess && !gapsData) };
  /* The sign check: how many photos have been read for words, and how many are kept from renters. Counts only. */
  const signs = trpc.apartments.admin.photoSigns.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [signsSaid, setSignsSaid] = useState<string | null>(null);
  const readSigns = trpc.apartments.admin.readPhotoSigns.useMutation({
    onSuccess: (result) => {
      setSignsSaid(result.round.busy ? "A round is already running. Look again in a minute." : `Checked ${result.round.read} more${result.round.failed ? `; ${result.round.failed} could not be read this time` : ""}. ${result.round.left ? "More are waiting." : "Nothing is waiting."}`);
      utils.apartments.admin.photoSigns.setData(undefined, result.status);
    },
    onError: () => toast.error("That did not work. Try again in a minute."),
  });
  /* Floor plans read by the Mac from pages a real browser has to open. Counts only. */
  const reader = trpc.apartments.admin.reader.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const readerLines = reader.data && Array.isArray(reader.data.lines) ? reader.data.lines.filter((line): line is string => typeof line === "string") : null;
  const sheetWhen = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }) : null);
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

    <div className="mt-5 rounded-2xl border border-border bg-card p-4" data-billing-check="true">
      <p className="text-sm text-muted-foreground">This asks Stripe whether everything is set up right: the account, the bank, the messages back to this site, and a checkout page that is opened and closed again. Nobody is charged.</p>
      <Button type="button" disabled={check.isPending || !data.secretKey} onClick={() => check.mutate()} className="mt-3 min-h-12 bg-gold px-6 text-base font-semibold text-primary-foreground hover:bg-gold/90" data-billing-check-go="true">{check.isPending ? "Asking Stripe…" : "Check Stripe (charges nobody)"}</Button>
      {check.data && <ul className="mt-4 space-y-2" data-billing-check-result={check.data.allOk ? "ok" : "problem"}>
        {check.data.lines.map((line) => <li key={line.what} className="flex items-start gap-3 text-sm" data-billing-line={line.ok === true ? "ok" : line.ok === false ? "problem" : "note"}>
          <span aria-hidden="true" className={line.ok === true ? "mt-0.5 font-bold text-emerald-600" : line.ok === false ? "mt-0.5 font-bold text-destructive" : "mt-0.5 font-bold text-muted-foreground"}>{line.ok === true ? "✓" : line.ok === false ? "✕" : "•"}</span>
          <span className="min-w-0"><span className="font-medium text-foreground">{line.what}</span><span className="block break-words text-muted-foreground">{line.detail}</span></span>
        </li>)}
      </ul>}
      {check.error && <p className="mt-3 text-sm text-destructive" role="alert">The check did not run. Try again in a minute.</p>}
    </div>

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

    <section className="mt-12 border-t border-border pt-8" data-license-queue={queue.data ? queue.data.waiting.length : "loading"}>
      <h2 className="font-serif text-2xl font-semibold leading-tight text-foreground">Needs your OK</h2>
      <p className="mt-2 text-base text-muted-foreground">Every outside agent's license is checked against the state's public records when they sign up, and again each month. Most pass on their own. The ones below could not be settled by the check. Until you answer, they cannot start a trial and never see your team's pay numbers.</p>
      {queue.data && queue.data.waiting.length === 0 && <p className="mt-4 text-lg font-semibold text-foreground">Nobody is waiting.</p>}
      <ul className="mt-4 space-y-3">{(queue.data?.waiting ?? []).map((item) => <li key={item.id} className="rounded-2xl border border-border bg-card p-4" data-license-case={item.state}>
        <p className="break-words text-lg font-semibold text-foreground">{item.name}</p>
        <p className="mt-0.5 break-words text-sm text-muted-foreground">{item.email} · {item.phoneDisplay}</p>
        <p className="mt-2 text-base text-foreground">License typed: <b>{item.licenseNumber ?? "none"}</b></p>
        <p className="mt-1 break-words text-sm text-foreground">{item.note ?? "Not looked up yet."}</p>
        <p className="mt-1 text-xs text-muted-foreground">You can look the number up yourself on the Texas Real Estate Commission's license holder search.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" disabled={decide.isPending} className="min-h-12 bg-gold px-6 text-base font-semibold text-primary-foreground hover:bg-gold/90" onClick={() => decide.mutate({ id: item.id, approve: true })} data-license-approve="true">Approve</Button>
          <Button type="button" variant="outline" disabled={decide.isPending} className="min-h-12 px-6 text-base" onClick={() => { if (window.confirm(`Decline ${item.name}? They will not be able to start a trial.`)) decide.mutate({ id: item.id, approve: false }); }} data-license-decline="true">Decline</Button>
        </div>
      </li>)}</ul>
      {queue.data && <p className="mt-3 text-xs text-muted-foreground">Checked against: {queue.data.source}.</p>}
    </section>

    <section className="mt-12 border-t border-border pt-8" data-subscriber-pay={pay.data ? (pay.data.teamPay ? "on" : "off") : "loading"}>
      <h2 className="font-serif text-2xl font-semibold leading-tight text-foreground">What outside agents see</h2>
      <p className="mt-2 text-base text-muted-foreground">Your own agents always see the pay numbers. An outside agent sees them only with an active license that passed the check (or your OK above) and an open office: the 7-day free trial or a paid month. Nobody else ever does. This switch turns the numbers off for every outside agent at once.</p>
      <p className="mt-4 text-lg font-semibold text-foreground">{pay.data ? (pay.data.teamPay ? "On: licensed outside agents with an open office see the team's pay numbers." : "Off: outside agents see only the pay they type in themselves.") : "Loading…"}</p>
      {pay.data && <Button type="button" variant="outline" disabled={setPay.isPending} className="mt-3 min-h-12 px-6 text-base" onClick={() => { if (pay.data.teamPay || window.confirm("Show every outside agent what each community pays your team?")) setPay.mutate({ teamPay: !pay.data.teamPay }); }} data-subscriber-pay-toggle="true">{setPay.isPending ? "Saving…" : pay.data.teamPay ? "Turn it off" : "Turn it on"}</Button>}
      <p className="mt-3 text-xs text-muted-foreground">Either way they never see who on your team set a number, your team's clients, lists, leads, leases or books.</p>
    </section>

    <section className="mt-12 border-t border-border pt-8" data-robot-setting={robot.data ? robot.data.mode : "loading"}>
      <h2 className="font-serif text-2xl font-semibold leading-tight text-foreground">Texting robot</h2>
      <p className="mt-2 text-base text-muted-foreground">{robot.data?.liveBuilt
        ? "The robot is off until you turn it on. Practice lets it write what it would text each new renter from your forms, so you can read it on the Robot tab of the agent office and try it on made-up renters; nothing is sent. Real texting is the box further down: it stays off until you type the word yourself, and this site never sends a text by itself. Only the helper on your own Mac can, through your Messages app."
        : "The robot cannot send a text yet: no phone is connected and there is no setting here that sends. Practice lets it write what it would text each new renter from your forms, so you can read it on the Robot tab of the agent office and try it on made-up renters. The first real text waits for your own go."}</p>
      <p className="mt-4 text-lg font-semibold text-foreground">{robot.data ? (robot.data.mode === "live" ? `Live: ${SEND_MODE_LABELS[robot.data.send]}.` : robot.data.mode === "practice" ? "Practice: it writes, nothing is sent." : "Off: it reads nothing and writes nothing.") : "Loading…"}</p>
      {robot.data && <Button type="button" variant="outline" disabled={setRobot.isPending} className="mt-3 min-h-12 px-6 text-base" onClick={() => setRobot.mutate({ mode: robot.data.mode === "off" ? "practice" : "off" })} data-robot-setting-toggle="true">{setRobot.isPending ? "Saving…" : robot.data.mode === "off" ? "Turn practice on" : "Turn it off"}</Button>}
      {robot.data && !robot.data.liveBuilt && <p className="mt-4 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground" data-robot-live="not-built">Real texting from your phone is still being built. It cannot be turned on from here yet, and it will stay off until it is finished and you say go.</p>}
      {robot.data && robot.data.liveBuilt && <div className="mt-6 rounded-xl border border-gold/70 bg-secondary px-4 py-4" data-robot-live={robot.data.mode === "live" ? "on" : "off"}>
        <h3 className="text-lg font-semibold text-foreground">Real texting from your phone</h3>
        <p className="mt-1 text-sm text-muted-foreground">Live means the helper on your Mac sends the robot's texts through your Messages app, from your number, to renters who filled in your own forms and agreed to texts. Pick how texts go first. Both ways are off until you pick one.</p>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="How texts go">
          {robot.data.sendModes.map((mode) => <Button key={mode} type="button" variant={robot.data.send === mode ? "default" : "outline"} disabled={setRobotSend.isPending} className="min-h-12 px-4 text-base" onClick={() => setRobotSend.mutate({ send: mode })} data-robot-send-mode={mode} aria-pressed={robot.data.send === mode}>{SEND_MODE_LABELS[mode]}</Button>)}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">"I approve each text": every text waits on the Robot tab for your tap. "Send on its own": texts go 1 to 2 minutes after a renter who is texting and 5 to 10 minutes otherwise; anything the robot is not sure of still comes to you.</p>
        {robot.data.mode !== "live" && <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); setRobotLive.mutate({ word: liveWord }); }}>
          <div className="min-w-0 flex-1"><Label htmlFor="robot-live-word">To turn live on, type {ROBOT_LIVE_WORD} here</Label>
            <Input id="robot-live-word" value={liveWord} onChange={(event) => setLiveWord(event.target.value)} maxLength={20} autoComplete="off" className="mt-1 min-h-12 text-base" /></div>
          <Button type="submit" disabled={setRobotLive.isPending || !liveWord.trim()} className="min-h-12 shrink-0 px-6 text-base" data-robot-live-on="true">{setRobotLive.isPending ? "Turning on…" : "Turn live on"}</Button>
        </form>}
        {robot.data.mode !== "live" && <p className="mt-2 text-xs text-muted-foreground">Turning live on clears what the robot wrote to real renters while practising, so every conversation starts fresh.</p>}
      </div>}
      <p className="mt-3 text-xs text-muted-foreground">It takes only renters who filled in one of your own forms with no other agent's link. Another agent's leads and outside agents' leads are never its.</p>

      <div className="mt-8" data-robot-mac-setting={mac.data ? (mac.data.connected ? "connected" : "none") : "loading"}>
        <h3 className="font-serif text-xl font-semibold text-foreground">Your Mac (practice)</h3>
        <p className="mt-2 text-base text-muted-foreground">A small helper on your Mac asks this site what is waiting. Run plainly, it is the practice helper: it shows the practice texts you approved on the Robot tab, sends nothing, does not open Messages, and is only ever given made-up practice renters.{robot.data?.liveBuilt ? " Run with --live, and only while the robot is live here, it hands approved texts to your Messages app and reads replies from renters who have a robot conversation. It reads nothing else on your Mac." : " A real renter's number never leaves this site."}</p>
        <p className="mt-3 text-lg font-semibold text-foreground">{mac.data ? (mac.data.connected ? (mac.data.seenAt ? `A key is made. Your Mac last asked ${new Date(mac.data.seenAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })}.` : "A key is made. Your Mac has not asked yet.") : "No key yet.") : "Loading…"}</p>
        {macKey && <div className="mt-3 rounded-2xl border border-gold/70 bg-secondary p-4" data-robot-mac-key="shown">
          <p className="text-sm font-semibold text-foreground">Your Mac's key. Copy it now: it is shown this one time only.</p>
          <p className="mt-2 select-all break-all rounded-xl border border-border bg-card px-3 py-2 font-mono text-sm text-foreground" data-robot-mac-key-text="true">{macKey}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="min-h-11 px-4" onClick={() => { void navigator.clipboard.writeText(macKey).then(() => toast.success("Copied."), () => toast.error("Select the key and copy it by hand.")); }}>Copy</Button>
            <Button type="button" variant="outline" className="min-h-11 px-4" onClick={() => setMacKey(null)}>I saved it. Hide it.</Button>
          </div>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>On your Mac, open Terminal and type <span className="font-mono text-foreground">nano ~/.ldr-robot-key</span>. Paste the key, save and close.</li>
            <li>Type <span className="font-mono text-foreground">chmod 600 ~/.ldr-robot-key</span> so only you can read it.</li>
            <li>Run the practice helper (the file apartments-robot-mac-helper.mjs). It shows what is waiting and sends nothing.</li>
            {robot.data?.liveBuilt && <li>For real texting, later and only on your go: on your iPhone turn on Text Message Forwarding for this Mac; on the Mac give Terminal "Full Disk Access" (System Settings, Privacy &amp; Security) so replies can be read; keep the Mac awake; then run the helper with <span className="font-mono text-foreground">--live</span> at the end. If it cannot read replies it sends nothing.</li>}
          </ol>
          <p className="mt-2 text-xs text-muted-foreground">Do not paste this key into a chat, an email or a text. If it gets out, make a new one here and the old one stops working.</p>
        </div>}
        {mac.data && <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={makeMacKey.isPending} className="min-h-12 px-6 text-base" onClick={() => { if (!mac.data.connected || window.confirm("Make a new key? The key on your Mac now will stop working.")) makeMacKey.mutate(); }} data-robot-mac-make="true">{makeMacKey.isPending ? "Making…" : mac.data.connected ? "Make a new key" : "Make a key for my Mac"}</Button>
          {mac.data.connected && <Button type="button" variant="outline" disabled={removeMacKey.isPending} className="min-h-12 px-6 text-base" onClick={() => { if (window.confirm("Remove the key? Your Mac will no longer be able to ask.")) removeMacKey.mutate(); }} data-robot-mac-remove="true">Remove the key</Button>}
        </div>}
      </div>

      <div className="mt-8" data-robot-cards-setting={cards.data ? (cards.data.ready ? cards.data.mode : "locked") : "loading"}>
        <h3 className="font-serif text-xl font-semibold leading-tight text-foreground">Guest cards by themselves</h3>
        <p className="mt-2 text-base text-muted-foreground">When the robot's list reaches a renter, it can write a guest card for every community on that list and send each one to that community's leasing office, so they know the client came through you before anyone calls or walks in. The card is the same one in Tools. This site emails nothing itself: each card goes from your own Gmail, and the leasing office's reply comes back to your Gmail.</p>
        {cards.data && <p className="mt-3 text-sm text-foreground" data-robot-cards-count="true">{cards.data.withEmail} of {cards.data.paying} paying communities have a leasing email on file. A card can only go where there is one; the Robot tab lists the ones it could not send.</p>}
        {cards.data && !cards.data.ready && <p className="mt-3 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground" data-robot-cards-locked="true">This is built and switched off. A guest card gives a client's name and number to a leasing office, so the first one waits for your go. Nothing goes out and no card is written until then.</p>}
        {cards.data && cards.data.ready && <>
          <p className="mt-4 text-lg font-semibold text-foreground">{CARD_MODE_LABELS[cards.data.mode]}.</p>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="How guest cards go">
            {cards.data.modes.map((mode) => <Button key={mode} type="button" variant={cards.data.mode === mode ? "default" : "outline"} disabled={setCards.isPending} className="min-h-12 px-4 text-base" onClick={() => setCards.mutate({ mode })} data-robot-cards-mode={mode} aria-pressed={cards.data.mode === mode}>{CARD_MODE_LABELS[mode]}</Button>)}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Cards only go while the robot is live, 9 AM to 8 PM Central, at most 25 a day, never for a renter who said stop, and only while your Mac is reading texts (a stop comes in as a text).</p>
        </>}
        {gmail.data && <div className="mt-5 rounded-xl border border-border bg-card px-4 py-4" data-robot-gmail={gmail.data.paired ? "paired" : "none"}>
          <p className="text-base font-semibold text-foreground">Your Gmail</p>
          <p className="mt-1 text-sm text-muted-foreground">A small script in your own Google account asks this site for approved cards every five minutes and sends each one as you{gmail.data.owner ? ` (${gmail.data.owner})` : ""}. It can only send; it cannot read your mail. Nobody types a password. It makes its own key and keeps it; the line it prints is only a print of that key and opens nothing by itself.</p>
          <p className="mt-3 text-sm text-foreground" data-robot-gmail-line="true">{gmail.data.line}</p>
          <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (pairLine.trim()) pairGmail.mutate({ line: pairLine }); }}>
            <div className="min-w-0 flex-1 basis-64"><Label htmlFor="robot-gmail-line">{gmail.data.paired ? "Connect a new script (the old one stops working)" : "The line the script printed"}</Label>
              <Input id="robot-gmail-line" value={pairLine} onChange={(event) => setPairLine(event.target.value)} maxLength={200} autoComplete="off" spellCheck={false} placeholder="ldr-gmail-pair-…" className="mt-1 min-h-12 text-base" /></div>
            <Button type="submit" variant="outline" disabled={pairGmail.isPending || !pairLine.trim()} className="min-h-12 px-6 text-base" data-robot-gmail-pair="true">{pairGmail.isPending ? "Connecting…" : "Connect"}</Button>
          </form>
          {gmail.data.paired && !askUnpair && <Button type="button" variant="outline" className="mt-3 min-h-12 px-6 text-base" onClick={() => setAskUnpair(true)} data-robot-gmail-unpair="ask">Disconnect</Button>}
          {gmail.data.paired && askUnpair && <div className="mt-3 flex flex-wrap items-center gap-2" data-robot-gmail-unpair="sure">
            <span className="text-sm text-foreground">Disconnect? No guest card can go until a script is connected again.</span>
            <Button type="button" variant="destructive" disabled={unpairGmail.isPending} className="min-h-12 px-6 text-base" onClick={() => unpairGmail.mutate()} data-robot-gmail-unpair="yes">Yes, disconnect</Button>
            <Button type="button" variant="outline" className="min-h-12 px-6 text-base" onClick={() => setAskUnpair(false)}>Keep it</Button>
          </div>}
        </div>}
      </div>

      <div className="mt-8" data-robot-hours={hours.data ? "ready" : "loading"}>
        <h3 className="font-serif text-xl font-semibold text-foreground">Your open hours for tours</h3>
        <p className="mt-2 text-base text-muted-foreground">Some complexes pay only when you go with the client. For those the robot offers the renter up to three times from the hours below, and tells you which ones it offered. These are your usual hours, not your calendar: you still set the real time yourself. Leave every day off and it offers none.</p>
        {week && hours.data && <ul className="mt-3 space-y-2">
          {WEEK_DAYS.map((day) => { const open = week[day]; const pick = "min-h-11 rounded-xl border border-input bg-card px-2 text-base text-foreground"; return <li key={day} className="flex flex-wrap items-center gap-2" data-robot-hours-day={day}>
            <label className="flex min-h-11 w-36 items-center gap-2 text-base text-foreground"><input type="checkbox" className="h-5 w-5" checked={Boolean(open)} onChange={(event) => setWeek({ ...week, [day]: event.target.checked ? { from: 10, until: 17 } : null })} />{WEEK_DAY_NAMES[day]}</label>
            {open ? <>
              <select aria-label={`${WEEK_DAY_NAMES[day]} from`} className={pick} value={open.from} onChange={(event) => { const from = Number(event.target.value); setWeek({ ...week, [day]: { from, until: Math.max(open.until, from + 1) } }); }}>{Array.from({ length: hours.data.limits.until - hours.data.limits.from }, (_, i) => hours.data.limits.from + i).map((hour) => <option key={hour} value={hour}>{hourName(hour)}</option>)}</select>
              <span className="text-sm text-muted-foreground">to</span>
              <select aria-label={`${WEEK_DAY_NAMES[day]} until`} className={pick} value={open.until} onChange={(event) => setWeek({ ...week, [day]: { from: open.from, until: Number(event.target.value) } })}>{Array.from({ length: hours.data.limits.until - open.from }, (_, i) => open.from + 1 + i).map((hour) => <option key={hour} value={hour}>{hourName(hour)}</option>)}</select>
            </> : <span className="text-sm text-muted-foreground">Not open</span>}
          </li>; })}
        </ul>}
        {week && <Button type="button" variant="outline" disabled={saveHours.isPending} className="mt-3 min-h-12 px-6 text-base" onClick={() => saveHours.mutate({ week })} data-robot-hours-save="true">{saveHours.isPending ? "Saving…" : "Save my hours"}</Button>}
        {hours.data && <p className="mt-3 text-sm text-muted-foreground" data-robot-hours-example="true">{hours.data.example.length ? `Asked today, the robot would offer: ${hours.data.example.join(", ")}.` : "Nothing saved yet, so the robot offers no times and says you will text one."}</p>}
      </div>

      <div className="mt-8" data-robot-wipe="true">
        <h3 className="font-serif text-xl font-semibold text-foreground">Start real renters' practice over</h3>
        <p className="mt-2 text-base text-muted-foreground">Clears everything the robot wrote to real renters while practising and sets those conversations back to new. Practice renters stay. Anyone who said stop is left exactly as they are. While practice is on, the robot will write a new hello for each of them.</p>
        <Button type="button" variant="outline" disabled={wipeRobot.isPending} className="mt-3 min-h-12 px-6 text-base" onClick={() => { if (window.confirm("Clear the robot's practice lines for every real renter?")) wipeRobot.mutate(); }} data-robot-wipe-button="true">{wipeRobot.isPending ? "Clearing…" : "Clear practice lines"}</Button>
      </div>
    </section>

    <section className="mt-12 border-t border-border pt-8" data-sheet-sync={sheet.data ? (sheet.data.on ? "on" : "off") : "loading"}>
      <h2 className="font-serif text-2xl font-semibold leading-tight text-foreground">Commission sheet</h2>
      <p className="mt-2 text-base text-muted-foreground">When this is on, the site reads the {sheet.data?.tab ?? "Commissions"} tab of your sheet by itself every morning at 5:30, so what you type there shows in the agent office the same day. It only reads. It never writes to your sheet and never opens another tab. The sheet must stay shared as "Anyone with the link can view".</p>
      <p className="mt-4 text-lg font-semibold text-foreground">{sheet.data ? (sheet.data.on ? "On: your sheet is read every morning." : "Off: the site does not read your sheet.") : "Loading…"}</p>
      {sheet.data && <p className="mt-1 break-words text-base text-foreground" data-sheet-last={sheet.data.state.status}>{sheet.data.state.status === "never" ? "It has not looked yet." : `Last look, ${sheetWhen(sheet.data.state.at)}: ${sheet.data.state.message}`}</p>}
      {sheet.data && sheet.data.state.status === "held" && <div className="mt-3 rounded-2xl border border-destructive/40 bg-destructive/5 p-4" role="alert" data-sheet-held="true">
        <p className="text-base font-semibold text-foreground">Needs your OK</p>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-foreground">{sheet.data.state.reasons.map((reason) => <li key={reason} className="break-words">{reason}</li>)}</ul>
        <p className="mt-2 text-sm text-muted-foreground">Nothing was changed. Open your sheet and look. If the sheet is right, load it anyway. If it is wrong, fix the sheet; tomorrow morning's read will pick it up.</p>
        <Button type="button" variant="outline" disabled={loadSheet.isPending} className="mt-3 min-h-12 px-6 text-base" onClick={() => { if (window.confirm("Load the sheet as it is now, even though it was held?")) loadSheet.mutate({ force: true }); }} data-sheet-force="true">{loadSheet.isPending ? "Loading…" : "The sheet is right. Load it anyway"}</Button>
      </div>}
      {sheet.data && <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={setSheet.isPending} className="min-h-12 px-6 text-base" onClick={() => { if (sheet.data.on || window.confirm("Have the site read your commission sheet every morning?")) setSheet.mutate({ on: !sheet.data.on }); }} data-sheet-toggle="true">{setSheet.isPending ? "Saving…" : sheet.data.on ? "Turn it off" : "Turn it on"}</Button>
        <Button type="button" variant="outline" disabled={checkSheet.isPending || loadSheet.isPending} className="min-h-12 px-6 text-base" onClick={() => checkSheet.mutate()} data-sheet-check="true">{checkSheet.isPending ? "Looking…" : "Check the sheet (changes nothing)"}</Button>
        <Button type="button" variant="outline" disabled={checkSheet.isPending || loadSheet.isPending} className="min-h-12 px-6 text-base" onClick={() => loadSheet.mutate({ force: false })} data-sheet-load="true">{loadSheet.isPending ? "Loading…" : "Load it now"}</Button>
      </div>}
      {sheetLook && <div className="mt-3 rounded-2xl border border-border bg-card p-4" data-sheet-look={sheetLook.status}>
        <p className="break-words text-base font-semibold text-foreground">{sheetLook.message}</p>
        {sheetLook.reasons.length > 0 && <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-foreground">{sheetLook.reasons.map((reason) => <li key={reason} className="break-words">{reason}</li>)}</ul>}
        {sheetLook.notes.length > 0 && <><p className="mt-2 text-sm font-medium text-foreground">Rows to look at in the sheet</p><ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{sheetLook.notes.map((note) => <li key={note} className="break-words">{note}</li>)}</ul></>}
      </div>}
      {sheet.data && !sheetLook && sheet.data.state.notes.length > 0 && <><p className="mt-3 text-sm font-medium text-foreground">Rows to look at in the sheet</p><ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{sheet.data.state.notes.map((note) => <li key={note} className="break-words">{note}</li>)}</ul></>}
      <p className="mt-3 text-xs text-muted-foreground">Pay an agent typed or reported in the office stays until you change that complex's row in the sheet. A read that would take the pay off many complexes, or change most of them at once, changes nothing and waits here for you.</p>
    </section>

    <section className="mt-12 border-t border-border pt-8" data-map-pins={pins.data ? String(pins.data.without) : "loading"}>
      <h2 className="font-serif text-2xl font-semibold leading-tight text-foreground">Map pins</h2>
      <p className="mt-2 text-base text-muted-foreground">A paying community with no spot on the map is missing from the renter's map. This looks up its street address and puts it there. It looks up {pins.data?.batch ?? 25} at a time, only when you press, and only fills an empty spot. It never moves a pin that is already there.</p>
      <p className="mt-4 break-words text-lg font-semibold text-foreground" data-map-pins-count="true">{pins.data ? `${pins.data.withPin} of ${pins.data.paying} paying communities are on the map. ${pins.data.without} are not.` : "Loading…"}</p>
      {pins.data && pins.data.noStreet > 0 && <p className="mt-1 break-words text-sm text-foreground">{pins.data.noStreet} of those have no street number on file, so there is nothing to look up. Add the address in the sheet or the agent office.</p>}
      {pins.data && <Button type="button" variant="outline" disabled={placePins.isPending || pins.data.ready === 0} className="mt-3 min-h-12 px-6 text-base" onClick={() => placePins.mutate()} data-map-pins-go="true">{placePins.isPending ? "Looking…" : pins.data.ready === 0 ? "Nothing to look up" : `Put ${Math.min(pins.data.ready, pins.data.batch)} on the map`}</Button>}
      {(pinsSaid ?? pins.data?.message) && <p className="mt-3 break-words text-base text-foreground" data-map-pins-said="true">{pinsSaid ?? pins.data?.message}</p>}
      <p className="mt-3 text-xs text-muted-foreground">A pin is kept only when the answer is that exact street address. If the answer is only close, the community stays off the map and is tried again in 30 days.</p>
    </section>

    <section className="mt-12 border-t border-border pt-8" data-photo-gaps={gaps.data ? String(gaps.data.without) : "loading"}>
      <h2 className="font-serif text-2xl font-semibold leading-tight text-foreground">Photos</h2>
      <p className="mt-2 text-base text-muted-foreground">Each paying community's own page is read once a day and its photos are copied here. This lists the paying communities that still have no photo, and why. A page that checks its visitors are people is never worked around: it is listed, and another page of theirs is looked for.</p>
      <p className="mt-4 break-words text-lg font-semibold text-foreground" data-photo-gaps-count="true">{gaps.data ? `${gaps.data.withPhotos} of ${gaps.data.paying} paying communities have photos. ${gaps.data.without} have none.` : gaps.isError ? "This list could not be loaded. Reload the page." : "Loading…"}</p>
      {gaps.data && gaps.data.byHand > 0 && <p className="mt-1 break-words text-sm text-foreground">{gaps.data.byHand} of those cannot be filled by the daily read as things stand. Nothing for you to do: the daily build works through them, and each group below says how.</p>}
      {signs.data && typeof signs.data.line === "string" && <div className="mt-5 rounded-2xl border border-border bg-card p-4" data-photo-signs={String(signs.data.counts.waiting)}>
        <p className="break-words text-base font-semibold text-foreground">Signs in photos</p>
        <p className="mt-1 break-words text-sm text-muted-foreground">While renters see no names, a photo reaches them only after it has been checked for words and shows no name, street number, phone number or web address. Agents in the office see every photo. It keeps checking by itself all day, a few photos every couple of minutes, and a community with no photo for renters yet goes first.</p>
        <p className="mt-3 break-words text-base text-foreground" data-photo-signs-line="true">{signs.data.line}</p>
        {typeof signs.data.pace === "string" && signs.data.pace && <p className="mt-2 break-words text-sm text-muted-foreground" data-photo-signs-pace="true">{signs.data.pace}</p>}
        {!signs.data.namesHidden && <p className="mt-1 break-words text-sm text-muted-foreground">Names are switched on for renters right now, so every photo is shown.</p>}
        {signs.data.counts.waiting > 0 && <button type="button" disabled={readSigns.isPending} onClick={() => readSigns.mutate()} className="mt-4 min-h-12 rounded-full border border-border bg-background px-5 text-base font-semibold text-foreground disabled:opacity-60" data-photo-signs-read="true">{readSigns.isPending ? "Checking…" : "Check 10 more now"}</button>}
        {signsSaid && <p className="mt-2 break-words text-sm text-foreground" role="status" data-photo-signs-said="true">{signsSaid}</p>}
      </div>}
      {gaps.data?.groups.map((group) => <div key={group.key} className="mt-5 rounded-2xl border border-border bg-card p-4" data-photo-gap-group={group.key}>
        <p className="break-words text-base font-semibold text-foreground">{group.title} · {group.names.length}</p>
        <p className="mt-1 break-words text-sm text-muted-foreground">{group.help}</p>
        <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm text-foreground sm:grid-cols-2">{group.names.map((name, index) => <li key={`${name}-${index}`} className="min-w-0 break-words">{name}</li>)}</ul>
      </div>)}
    </section>

    <section className="mt-12 border-t border-border pt-8" data-page-reader={readerLines ? String(readerLines.length) : "loading"}>
      <h2 className="font-serif text-2xl font-semibold leading-tight text-foreground">Floor plans from your Mac</h2>
      <p className="mt-2 text-base text-muted-foreground">Some communities' floor plan pages only fill in inside a real browser, so the site's own daily reader finds no floor plans there. Once a day your Mac opens those same public pages, reads the words a visitor sees and sends them here. It signs in nowhere and clicks nothing. A page that checks its visitors are people, or asks not to be read, is never opened this way.</p>
      {readerLines ? <ul className="mt-4 space-y-2" data-page-reader-lines="true">{readerLines.map((line, index) => <li key={line} className={`break-words text-foreground ${index === 0 ? "text-lg font-semibold" : "text-base"}`}>{line}</li>)}</ul> : <p className="mt-4 break-words text-lg font-semibold text-foreground">{reader.isError ? "This could not be loaded. Reload the page." : "Loading…"}</p>}
      <p className="mt-3 text-xs text-muted-foreground">It writes floor plans, rents and openings only. Pay, photos, contacts and anything typed by hand are never touched. The day the site's own reader can read a page itself, its floor plans replace these.</p>
    </section>

    <section className="mt-12 border-t border-border pt-8" data-campaign={campaign.data ? (campaign.data.on ? "on" : "off") : "loading"}>
      <h2 className="font-serif text-2xl font-semibold leading-tight text-foreground">Monthly email to outside agents</h2>
      <p className="mt-2 text-base text-muted-foreground">This site sends no email. When this is on, each outside agent who signs up becomes a contact in your Follow Up Boss with a tag that says where they stand, and once a month a second tag that tells Follow Up Boss to send their email from your work address. Leave it off until you have approved the two emails and set up the automation.</p>
      <p className="mt-4 text-lg font-semibold text-foreground">{campaign.data ? (campaign.data.on ? "On: sign-ups go to Follow Up Boss with their tags." : "Off: nothing goes to Follow Up Boss.") : "Loading…"}</p>
      {campaign.data && !campaign.data.connected && <p className="mt-1 text-sm text-foreground">This site has no Follow Up Boss connection saved, so nothing can be handed over yet.</p>}
      {campaign.data && <Button type="button" variant="outline" disabled={setCampaign.isPending} className="mt-3 min-h-12 px-6 text-base" onClick={() => { if (campaign.data.on || window.confirm("Turn this on only after you approved both emails and set up the automation in Follow Up Boss. Turn it on now?")) setCampaign.mutate({ on: !campaign.data.on }); }} data-campaign-toggle="true">{setCampaign.isPending ? "Saving…" : campaign.data.on ? "Turn it off" : "Turn it on"}</Button>}
      {campaign.data && <>
        <p className="mt-5 text-sm font-medium text-foreground">Tags the site uses</p>
        <ul className="mt-1 space-y-1 text-sm text-muted-foreground">
          {Object.entries(campaign.data.standingTags).map(([key, tag]) => <li key={key} className="flex flex-wrap justify-between gap-2"><span className="break-words">{tag}</span><span>{campaign.data.counts[key] ?? 0} now</span></li>)}
          <li className="break-words pt-2">Send now, paid agents: <b className="text-foreground">{campaign.data.sendTags.keep}</b></li>
          <li className="break-words">Send now, trial ended or canceled: <b className="text-foreground">{campaign.data.sendTags.winback}</b></li>
        </ul>
        <p className="mt-3 break-all text-xs text-muted-foreground">Unsubscribe page (works without signing in): {window.location.origin}{campaign.data.unsubscribePath}</p>
      </>}
    </section>
  </>);
}
