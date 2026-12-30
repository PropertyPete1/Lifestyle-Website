import { useState } from "react";
import { toast } from "sonner";
import { Bot, Heart, Mail, Pause, Play, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { MAC_LINE_LABELS } from "@shared/apartmentsRobotMac";
import { LIVE_LINE_LABELS, SEND_MODE_LABELS } from "@shared/apartmentsRobotSend";
import { CARD_MODE_LABELS } from "@shared/apartmentsRobotCards";

/**
 * Robot (Dec 24, 2026): the texting robot's practice desk, for Peter and team leads. It shows every conversation,
 * each text the robot WOULD send with its reason, and the things that need a person.
 *
 * Nothing on this tab sends a text. The robot is in practice: it writes, nothing leaves the site. A reply can be
 * typed in only for a made-up practice renter. "Approve for my Mac" (practice renters only) is a rehearsal of the
 * approval step: the helper on Peter's Mac shows the text and reports "shown"; it has no way to send.
 */

type Desk = inferRouterOutputs<AppRouter>["apartments"]["robot"]["desk"];
type Thread = Desk["threads"][number];
type Line = Thread["lines"][number];

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
const hourLabel = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "AM" : "PM"}`;
const QUICK_REPLIES = ["Yes", "Saturday at 2", "Who is this?", "Are you a bot?", "Call me", "STOP"] as const;

type LineDo = "approve" | "drop" | "take_back";
function LineRow({ line, onDone, onLine, practiceRenter, live, busy }: { line: Line; onDone: (id: number) => void; onLine: (id: number, what: LineDo) => void; practiceRenter: boolean; live: boolean; busy: boolean }) {
  if (line.direction === "note") {
    const open = line.status === "open";
    return <li className={`rounded-xl border px-3 py-2 text-sm ${open ? "border-gold/70 bg-secondary" : "border-border bg-card text-muted-foreground"}`} data-robot-line="note" data-robot-note={line.status}>
      <p className="flex items-start gap-2"><TriangleAlert className={`mt-0.5 h-4 w-4 shrink-0 ${open ? "text-gold" : "text-muted-foreground"}`} /><span className="min-w-0 break-words"><b className="font-semibold text-foreground">{line.kind === "guest_card" ? "Guest card" : "For you"}:</b> {line.body}</span></p>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 pl-6 text-xs text-muted-foreground"><span>{when(line.at)}</span>{open && line.kind !== "guest_card" && <button type="button" disabled={busy} onClick={() => onDone(line.id)} className="min-h-9 rounded-full border border-border bg-card px-3 text-sm text-foreground" data-robot-note-done="true">Done</button>}</div>
    </li>;
  }
  const out = line.direction === "out";
  const dropped = line.status === "dropped";
  // Live, a real renter: a text that went is a solid bubble; one that has not gone is dashed like a practice line.
  const real = live && !practiceRenter;
  const sent = line.status === "sent";
  const label = out ? (real ? LIVE_LINE_LABELS[line.status] : undefined) ?? MAC_LINE_LABELS[line.status] ?? "Practice, not sent" : "From the renter";
  const small = "min-h-9 rounded-full border border-border bg-card px-3 text-sm text-foreground disabled:opacity-50";
  return <li className={`flex ${out ? "justify-end" : "justify-start"}`} data-robot-line={out ? "out" : "in"} data-robot-line-status={line.status}>
    <div className={`max-w-[88%] min-w-0 rounded-2xl px-3 py-2 text-sm ${out ? `border ${sent ? "border-solid" : "border-dashed"} bg-card ${dropped ? "border-border text-muted-foreground" : line.status === "approved" ? "border-gold bg-secondary text-foreground" : "border-gold/70 text-foreground"}` : "bg-secondary text-foreground"}`}>
      <p className={`whitespace-pre-wrap break-words ${dropped ? "line-through" : ""}`}>{line.body}</p>
      <p className="mt-1 text-xs text-muted-foreground" data-robot-line-label="true">{label} · {when(line.at)}</p>
      {line.why && <p className="mt-0.5 break-words text-xs text-muted-foreground">Why: {line.why}</p>}
      {/* Only a made-up practice renter's text can be approved for the Mac; the server refuses any other. */}
      {out && practiceRenter && line.status === "practice" && <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => onLine(line.id, "approve")} className={`${small} border-gold/70 font-medium`} data-robot-approve={line.id}>Approve for my Mac</button>
        <button type="button" disabled={busy} onClick={() => onLine(line.id, "drop")} className={small} data-robot-drop={line.id}>Throw away</button>
      </div>}
      {/* Live, a real renter: "Send it" starts the text's wait and the Mac sends it; the server checks every rule again when the Mac asks. */}
      {out && real && line.status === "draft" && <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => onLine(line.id, "approve")} className={`${small} border-gold/70 font-medium`} data-robot-send={line.id}>Send it</button>
        <button type="button" disabled={busy} onClick={() => onLine(line.id, "drop")} className={small} data-robot-drop={line.id}>Throw away</button>
      </div>}
      {out && real && line.status === "approved" && <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => onLine(line.id, "take_back")} className={small} data-robot-take-back={line.id}>Take it back</button>
        <button type="button" disabled={busy} onClick={() => onLine(line.id, "drop")} className={small} data-robot-drop={line.id}>Throw away</button>
      </div>}
      {out && practiceRenter && line.status === "approved" && <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => onLine(line.id, "take_back")} className={small} data-robot-take-back={line.id}>Take it back</button>
        <button type="button" disabled={busy} onClick={() => onLine(line.id, "drop")} className={small} data-robot-drop={line.id}>Throw away</button>
      </div>}
    </div>
  </li>;
}

/**
 * Guest cards the robot wrote for the communities on this renter's list (Dec 29, 2026). The site emails nothing:
 * "Send it" approves a card and the script in Peter's own Gmail picks it up and sends it (queue item 22). Shown only when cards exist,
 * and none exist until the cards switch on the apartments admin page is turned on.
 */
function GuestCards({ cards, busy, onCard }: { cards: Thread["cards"]; busy: boolean; onCard: (id: number, what: LineDo) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!cards.length) return null;
  const small = "min-h-9 rounded-full border border-border bg-card px-3 text-sm text-foreground disabled:opacity-50";
  return <div className="mt-3" data-robot-cards={cards.length}>
    <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground"><Mail className="h-3.5 w-3.5" />Guest cards</p>
    <ul className="mt-1 space-y-2">
      {cards.map((card) => <li key={card.id} className={`min-w-0 rounded-xl border px-3 py-2 text-sm ${card.status === "sent" ? "border-border bg-card" : card.status === "dropped" ? "border-border bg-card text-muted-foreground" : card.status === "no_address" ? "border-dashed border-border bg-card" : "border-dashed border-gold/70 bg-card"}`} data-robot-card={card.id} data-robot-card-status={card.status}>
        <p className="break-words font-semibold text-foreground">{card.community}</p>
        <p className="break-all text-xs text-muted-foreground">{card.to ? `To ${card.to}` : "No leasing email on file"}</p>
        <p className="mt-0.5 text-xs text-muted-foreground" data-robot-card-label="true">{card.label} · {when(card.at)}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {card.status === "draft" && <button type="button" disabled={busy} onClick={() => onCard(card.id, "approve")} className={`${small} border-gold/70 font-medium`} data-robot-card-send={card.id}>Send it</button>}
          {card.status === "approved" && <button type="button" disabled={busy} onClick={() => onCard(card.id, "take_back")} className={small} data-robot-card-take-back={card.id}>Take it back</button>}
          {(card.status === "draft" || card.status === "approved") && <button type="button" disabled={busy} onClick={() => onCard(card.id, "drop")} className={small} data-robot-card-drop={card.id}>Throw away</button>}
          <button type="button" onClick={() => setOpen(open === card.id ? null : card.id)} className={small} aria-expanded={open === card.id} data-robot-card-read={card.id}>{open === card.id ? "Hide the card" : "Read the card"}</button>
        </div>
        {open === card.id && <div className="mt-2 rounded-lg border border-border bg-secondary px-3 py-2" data-robot-card-text="true">
          <p className="break-words text-xs font-semibold text-foreground">{card.subject}</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-xs text-foreground">{card.body}</p>
        </div>}
      </li>)}
    </ul>
  </div>;
}

/** What is typed on a conversation and not yet saved. Kept by the desk, not by the card: a card moves
 *  between "Needs you" and "Everyone else" when the desk is read again, and a card that moves is built
 *  anew, so a time or a reply typed on it would be lost. */
type Draft = { reply: string; tourAt: string };
const NO_DRAFT: Draft = { reply: "", tourAt: "" };

function Conversation({ thread, refresh, live, draft, onDraft }: { thread: Thread; refresh: () => void; live: boolean; draft: Draft; onDraft: (change: Partial<Draft>) => void }) {
  const reply = draft.reply;
  const tourAt = draft.tourAt;
  const setReply = (value: string) => onDraft({ reply: value });
  const setTourAt = (value: string) => onDraft({ tourAt: value });
  const onError = (error: { message?: string }) => toast.error(error.message || "That did not save.");
  const act = trpc.apartments.robot.act.useMutation({ onSuccess: refresh, onError });
  const send = trpc.apartments.robot.practiceReply.useMutation({ onSuccess: () => { setReply(""); refresh(); }, onError });
  const heart = trpc.apartments.robot.practiceHeart.useMutation({ onSuccess: refresh, onError });
  const lineDo = trpc.apartments.robot.line.useMutation({ onSuccess: refresh, onError });
  const cardDo = trpc.apartments.robot.card.useMutation({ onSuccess: refresh, onError });
  const busy = act.isPending || send.isPending || heart.isPending || lineDo.isPending || cardDo.isPending;
  const run = (action: Parameters<typeof act.mutate>[0]["action"]) => act.mutate({ id: thread.id, action });
  const pill = "min-h-10 rounded-full border border-border bg-card px-3 text-sm text-foreground disabled:opacity-50";
  const withPeter = thread.stage === "with_peter";

  return <article className="min-w-0 rounded-2xl border border-border bg-card p-4" data-robot-thread={thread.id} data-robot-stage={thread.stage}>
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h3 className="break-words font-serif text-lg font-semibold text-foreground">{thread.name}{thread.sandbox && <span className="ml-2 rounded-full border border-gold/70 px-2 py-0.5 align-middle text-[11px] font-semibold uppercase tracking-wide text-gold" data-robot-practice-renter="true">Practice renter</span>}</h3>
        <p className="text-xs text-muted-foreground">{thread.sandbox ? "Made-up number" : thread.phone} · started {when(thread.startedAt)}</p>
      </div>
      <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${thread.stopped ? "bg-destructive/10 text-destructive" : withPeter ? "bg-gold text-primary-foreground" : "bg-secondary text-foreground"}`} data-robot-stage-label="true">{thread.paused && !thread.stopped ? "Paused" : thread.stageLabel}</span>
    </header>
    {thread.waitingOn && <p className="mt-2 break-words text-sm text-muted-foreground" data-robot-waiting="true">Robot: {thread.waitingOn}</p>}
    {thread.tour && <p className="mt-2 break-words text-sm text-foreground" data-robot-tour="true">Tour: <b className="font-semibold">{thread.tour.community}</b>{thread.tour.escortOnly ? " · you take them yourself" : ""} · {thread.tour.when ?? "no time yet"} · guest card {thread.tour.guestCardSent ? "sent" : "not sent yet"}</p>}

    <ul className="mt-3 space-y-2" data-robot-lines={thread.lines.length}>
      {thread.lines.map((line) => <LineRow key={line.id} line={line} busy={busy} live={live} practiceRenter={thread.sandbox} onDone={(id) => run({ do: "note_done", id })} onLine={(id, what) => lineDo.mutate({ id, do: what })} />)}
      {thread.lines.length === 0 && <li className="text-sm text-muted-foreground">Nothing written yet. The robot looks every few minutes.</li>}
    </ul>

    {thread.list.length > 0 && <div className="mt-3" data-robot-list="true">
      <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">On their list{thread.sandbox && !thread.stopped ? " · tap a heart to try a tour" : ""}</p>
      <ul className="mt-1 flex flex-wrap gap-2">
        {thread.list.map((item) => <li key={item.handle} className="min-w-0">{thread.sandbox && !thread.stopped
          ? <button type="button" disabled={busy} onClick={() => heart.mutate({ id: thread.id, handle: item.handle })} className={`${pill} inline-flex max-w-full items-center gap-1`} data-robot-heart={item.handle}><Heart className="h-4 w-4 shrink-0 text-gold" /><span className="truncate">{item.name}</span></button>
          : <span className="inline-block max-w-full truncate rounded-full border border-border px-3 py-1 text-sm text-foreground">{item.name}</span>}</li>)}
      </ul>
    </div>}

    <GuestCards cards={thread.cards} busy={busy} onCard={(id, what) => cardDo.mutate({ id, do: what })} />

    {thread.sandbox && !thread.stopped && <form className="mt-3" onSubmit={(event) => { event.preventDefault(); if (reply.trim()) send.mutate({ id: thread.id, text: reply.trim() }); }} data-robot-reply-box="true">
      <label className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground" htmlFor={`robot-reply-${thread.id}`}>Type what the renter texts back</label>
      <div className="mt-1 flex gap-2"><Input id={`robot-reply-${thread.id}`} value={reply} onChange={(event) => setReply(event.target.value)} maxLength={1000} placeholder="yes, stop, call me…" className="min-h-11 min-w-0 flex-1 text-base" /><Button type="submit" disabled={busy || !reply.trim()} className="min-h-11 shrink-0 bg-gold px-4 text-primary-foreground hover:bg-gold/90">Try it</Button></div>
      <div className="mt-2 flex flex-wrap gap-2">{QUICK_REPLIES.map((text) => <button key={text} type="button" disabled={busy} onClick={() => send.mutate({ id: thread.id, text })} className={pill} data-robot-quick={text}>{text}</button>)}</div>
    </form>}

    {thread.tour && !thread.stopped && <div className="mt-3 flex flex-wrap items-end gap-2" data-robot-tour-tools="true">
      {!thread.tour.guestCardSent && <button type="button" disabled={busy} onClick={() => run({ do: "guest_card_sent" })} className={pill} data-robot-guest-card="true">Guest card sent</button>}
      <label className="min-w-0 text-xs text-muted-foreground">Tour time (Central)<input type="datetime-local" value={tourAt} onChange={(event) => setTourAt(event.target.value)} className="mt-1 block min-h-10 w-full max-w-[15rem] rounded-xl border border-input bg-card px-2 text-sm text-foreground" data-robot-tour-time="true" /></label>
      <button type="button" disabled={busy || !tourAt} onClick={() => { const at = centralToDate(tourAt); if (at) run({ do: "tour_time", at: at.toISOString() }); }} className={pill} data-robot-tour-save="true">Save time</button>
    </div>}

    <div className="mt-3 flex flex-wrap gap-2 border-t border-border/60 pt-3" data-robot-actions="true">
      {!thread.stopped && (thread.paused
        ? <button type="button" disabled={busy} onClick={() => run({ do: "resume" })} className={`${pill} inline-flex items-center gap-1`} data-robot-resume="true"><Play className="h-4 w-4" />Let the robot go on</button>
        : <button type="button" disabled={busy} onClick={() => run({ do: "pause" })} className={`${pill} inline-flex items-center gap-1`} data-robot-pause="true"><Pause className="h-4 w-4" />Pause</button>)}
      {!thread.stopped && (withPeter
        ? <button type="button" disabled={busy} onClick={() => run({ do: "hand_back" })} className={pill} data-robot-hand-back="true">Give it back to the robot</button>
        : <button type="button" disabled={busy} onClick={() => run({ do: "take" })} className={pill} data-robot-take="true">I'll take this one</button>)}
      {thread.sandbox && !thread.stopped && <button type="button" disabled={busy} onClick={() => run({ do: "skip_day" })} className={pill} data-robot-skip-day="true">Skip ahead one day</button>}
      {thread.sandbox && <button type="button" disabled={busy} onClick={() => run({ do: "remove" })} className={pill} data-robot-remove="true">Remove</button>}
    </div>
  </article>;
}

/** A "datetime-local" value is read as Central time, whatever zone the browser is in. */
function centralToDate(value: string): Date | null {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return null;
  const [, y, m, d, h, min] = match.map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  // What Central shows for that instant tells us how far off the guess is (5 or 6 hours).
  const shown = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess));
  const part = (type: string) => Number(shown.find((item) => item.type === type)?.value);
  const offset = guess - Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
  return new Date(guess + offset);
}

export function Robot() {
  const utils = trpc.useUtils();
  const desk = trpc.apartments.robot.desk.useQuery(undefined, { staleTime: 10_000, retry: false });
  const refresh = () => { void utils.apartments.robot.desk.invalidate(); };
  const [name, setName] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const draftOf = (id: Thread["id"]) => drafts[String(id)] ?? NO_DRAFT;
  const draftFor = (id: Thread["id"]) => (change: Partial<Draft>) => setDrafts((all) => ({ ...all, [String(id)]: { ...(all[String(id)] ?? NO_DRAFT), ...change } }));
  const add = trpc.apartments.robot.practiceRenter.useMutation({ onSuccess: () => { setName(""); toast.success("Practice renter added."); refresh(); }, onError: (error) => toast.error(error.message || "That did not save.") });

  if (desk.isLoading) return <p className="mt-6 text-sm text-muted-foreground">Loading the robot's desk…</p>;
  if (desk.isError || !desk.data) return <p className="mt-6 rounded-2xl border border-border bg-card px-5 py-6 text-center text-sm text-foreground" data-robot="failed">{desk.error?.message || "The robot's desk did not load. Pull down to refresh."}</p>;
  const data = desk.data;
  const off = data.mode === "off";
  const live = data.mode === "live";
  const mine = data.threads.filter((thread) => thread.needsYou > 0);
  const rest = data.threads.filter((thread) => thread.needsYou === 0);

  return <div className="mt-4" data-robot={data.mode}>
    <div className={`flex items-start gap-3 rounded-2xl border px-4 py-3 ${off ? "border-border bg-card" : "border-gold/70 bg-secondary"}`} data-robot-banner={data.mode}>
      <Bot className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
      <div className="min-w-0 text-sm text-foreground">
        <p className="font-semibold">{off ? "The robot is off." : live ? `Live: ${SEND_MODE_LABELS[data.send]}.` : "Practice: the robot writes, nothing is sent."}</p>
        <p className="mt-0.5 text-muted-foreground">{off
          ? "It reads nothing and writes nothing. Peter turns practice on from the apartments admin page."
          : live
          ? `${data.send === "auto" ? "Texts go out from your Mac on their own, 1 to 2 minutes after a renter who is texting, 5 to 10 minutes otherwise." : data.send === "approve" ? "Every text waits here for your tap. \"Send it\" starts its wait and your Mac sends it." : "Texts are written and none can go out until a way of sending is picked on the apartments admin page."} A solid bubble went from your phone; a dashed one has not gone. Its rules: ${hourLabel(data.rules.from)} to ${hourLabel(data.rules.until)} Central, at most ${data.rules.startsPerDay} texts it starts to one person a day, ${data.rules.nudges} nudges, then it hands over to Peter. STOP always ends it. Your Mac has to be on, with its helper running.`
          : `No text leaves this site and no phone is connected. Each dashed bubble is what the robot would have texted, with its reason. Its rules: ${hourLabel(data.rules.from)} to ${hourLabel(data.rules.until)} Central, at most ${data.rules.startsPerDay} texts it starts to one person a day, ${data.rules.nudges} nudges, then it goes quiet and hands over to Peter. STOP always ends it.`}</p>
        {!off && <p className="mt-1 text-muted-foreground" data-robot-mac={data.mac.connected ? (data.mac.seenAt ? "seen" : "key") : "none"}>{data.mac.connected
          ? (data.mac.seenAt ? `Your Mac's helper last asked ${when(data.mac.seenAt)}.` : "A key for your Mac is made, but the helper has not asked yet.")
          : "Your Mac is not connected. Peter can make its key on the apartments admin page."}{live ? "" : " On a practice renter you can approve a text for the Mac: the helper shows it there and still sends nothing."}</p>}
        {live && data.cardMode !== "off" && <p className="mt-1 text-muted-foreground" data-robot-card-mode={data.cardMode}>Guest cards: {CARD_MODE_LABELS[data.cardMode]}. When a list goes out, each community on it gets a card from your own Gmail. This site emails nothing itself.</p>}
        {live && data.cardMode !== "off" && data.cardsNotice && <p role="status" className="mt-2 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-foreground" data-robot-cards-notice="true"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /><span className="min-w-0 break-words">{data.cardsNotice}</span></p>}
      </div>
    </div>

    {data.watch?.notice && <p role="status" className="mt-3 flex items-start gap-2 rounded-2xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-foreground" data-robot-watch={data.watch.state}><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /><span className="min-w-0 break-words">{data.watch.notice}</span></p>}

    {!off && <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (name.trim().length >= 2) add.mutate({ name: name.trim() }); }} data-robot-add="true">
      <label className="min-w-0 flex-1 text-xs font-semibold uppercase tracking-widest text-muted-foreground" htmlFor="robot-practice-name">Try it on a made-up renter
        <Input id="robot-practice-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="A name, like Test Renter" className="mt-1 min-h-11 text-base font-normal normal-case tracking-normal" /></label>
      <Button type="submit" disabled={add.isPending || name.trim().length < 2} className="min-h-11 shrink-0 bg-gold px-4 text-primary-foreground hover:bg-gold/90">Add practice renter</Button>
    </form>}

    {data.threads.length === 0 && <p className="mt-6 rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground" data-robot-empty="true">{off ? "No conversations. Nothing happens here while the robot is off." : "No conversations yet. Add a practice renter above, or wait for the next renter who fills in a form."}</p>}

    {mine.length > 0 && <section className="mt-6" aria-label="Needs you">
      <h2 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">Needs you · {data.needsYou}</h2>
      <div className="mt-2 grid gap-4 xl:grid-cols-2">{mine.map((thread) => <Conversation key={thread.id} thread={thread} refresh={refresh} live={live} draft={draftOf(thread.id)} onDraft={draftFor(thread.id)} />)}</div>
    </section>}
    {rest.length > 0 && <section className="mt-6" aria-label="Conversations">
      <h2 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">{mine.length > 0 ? "Everyone else" : "Conversations"} · {rest.length}</h2>
      <div className="mt-2 grid gap-4 xl:grid-cols-2">{rest.map((thread) => <Conversation key={thread.id} thread={thread} refresh={refresh} live={live} draft={draftOf(thread.id)} onDraft={draftFor(thread.id)} />)}</div>
    </section>}
  </div>;
}
