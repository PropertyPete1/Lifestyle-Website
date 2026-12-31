import type { ApartmentRobotMessage, ApartmentRobotThread } from "../drizzle/schema";
import { ROBOT_PRACTICE_LINK, parsePicks, type DeskChange, type DeskLine, type DeskSavedLine, type RobotMode } from "../shared/apartmentsRobotDesk";
import { MAC_APPROVAL_GOOD_FOR_MS, MAC_HAND_OUT_AGAIN_MS, MAC_HAND_OUT_LIMIT } from "../shared/apartmentsRobotMac";
import {
  ROBOT_LIVE_WORD, afterSent, approveLiveProblem, dropLiveProblem, holdReason, isActivelyTexting, leadProblem, isRealRenter, isStopConfirmation, liveWordMatches, notBeforeFrom, pickWait, sentStartsToday, settleLive,
  type MacLiveCall, type SendMode,
} from "../shared/apartmentsRobotSend";
import { PHONE_FINE, PHONE_RETRY_MS, afterLeft, afterNotLeft, afterProbe, phoneHandOutLimit, phoneHeld, withPhoneText, type PhoneState } from "../shared/apartmentsRobotPhone";
import type { DeskResult, RobotStore } from "./apartmentsRobotDesk";
import type { MacStore, MacText } from "./apartmentsRobotMac";

/**
 * The texting robot's real-send side on the site (queue item 11, started Dec 28, 2026).
 *
 * THE SITE STILL SENDS NOTHING ITSELF. A text reaches a renter only when the helper on Peter's Mac asks this
 * site for approved texts and hands them to his Messages app. This file keeps the site's half of that:
 *  - in live, a text the robot writes for a REAL renter is a draft (waits for Peter's tap) or, when he has
 *    picked "send on its own", approved with a random wait;
 *  - the conversation moves on only when the Mac reports the text really went;
 *  - every rule is checked again at the moment a text is handed to the Mac.
 * None of it runs unless the robot's mode is "live", which only Peter can turn on (and only while `ROBOT_LIVE_BUILT`
 * in shared/apartmentsRobotDesk.ts is true). This file never calls out and runs no program; a test holds it to that.
 */

export type LiveExtras = {
  /** How texts go: off, each one waits for Peter's tap, or on their own. */
  send: () => Promise<SendMode>;
  /** 0 up to 1. Left out = Math.random. Tests hand in their own. */
  random?: () => number;
  setLine: (id: number, change: Partial<Pick<ApartmentRobotMessage, "status" | "settledAt" | "handedAt" | "notBefore" | "body">>) => Promise<void>;
  /** Makes the renter's real list from the picked communities and gives back its address. Left out or null = it could not be made. */
  makeList?: (row: ApartmentRobotThread, handles: string[]) => Promise<{ token: string; url: string } | null>;
  /** What the site knows about Peter's phone passing texts to his Mac (queue item 31). Left out = always fine, as before. */
  phone?: { read: () => Promise<PhoneState>; write: (state: PhoneState) => Promise<void> };
};

const problem = (text: string): DeskResult => ({ ok: false, problem: text });
const DAY = 24 * 60 * 60 * 1000;
const waiting = (line: Pick<DeskSavedLine, "direction" | "kind" | "status">) => line.direction === "out" && line.kind === "text" && (line.status === "draft" || line.status === "approved");
const inMacsHands = (line: Pick<DeskSavedLine, "handedAt">, now: Date) => Boolean(line.handedAt) && now.getTime() - line.handedAt!.getTime() < MAC_HAND_OUT_AGAIN_MS;

/** True when a conversation has a text that has not gone yet. While one waits the robot writes nothing more on its own. */
export const hasWaitingText = (lines: readonly DeskSavedLine[]) => lines.some(waiting);

/**
 * Puts the real list's address into a list text. Null when the list could not be made (the text then must not
 * go: a renter never gets a text with no link in it).
 */
async function withListLink(store: RobotStore, row: ApartmentRobotThread, body: string, picks: string[]): Promise<{ body: string; token: string | null } | null> {
  if (!body.includes(ROBOT_PRACTICE_LINK)) return { body, token: null };
  const made = picks.length ? await store.live?.makeList?.(row, picks) : null;
  if (!made || !/^https:\/\/\S+$/.test(made.url)) return null;
  return { body: body.split(ROBOT_PRACTICE_LINK).join(made.url), token: made.token };
}

/**
 * Writes one settled step for a real renter in live. Texts become drafts or (when texts go on their own)
 * approved with a random wait; the conversation's move rides on the text and is applied when it went.
 */
export async function writeLive(
  store: RobotStore, row: ApartmentRobotThread, settled: { change: DeskChange; lines: DeskLine[] }, now: Date, from: "clock" | "reply", before: readonly DeskSavedLine[],
): Promise<number> {
  const send: SendMode = (await store.live?.send()) ?? "off";
  const lastWait = [...before].reverse().find((line) => line.direction === "out" && line.kind === "text" && typeof line.waitMs === "number")?.waitMs ?? null;
  const waitMs = pickWait(isActivelyTexting(from, before, now), lastWait, store.live?.random);
  const live = settleLive(row, settled, { send, now, waitMs, stopConfirmation: Boolean(settled.change.optedOutAt) });
  // On its own, a list text needs its real link before it is approved; with a tap, the link is made at the tap.
  if (send === "auto") {
    for (const line of live.lines) {
      if (line.status !== "approved" || !line.body.includes(ROBOT_PRACTICE_LINK)) continue;
      const linked = await withListLink(store, row, line.body, parsePicks(live.change.listPicks ?? row.listPicks));
      if (linked) { line.body = linked.body; if (linked.token) live.change.listToken = linked.token; continue; }
      // No list, no text: it goes to Peter instead.
      // The list text goes, and so does any text written to follow it ("how it works" means nothing without a list).
      const at = live.lines.indexOf(line);
      live.lines = [...live.lines.filter((item, index) => item !== line && !(index > at && item.direction === "out" && item.kind === "text")), { direction: "note", kind: "tell_peter", body: `${row.name} is ready for a list, but the list could not be made. Send them one by hand.`, why: "The list link could not be made.", status: "open", counts: false, notBefore: null, waitMs: null, onSent: null, settledAt: null }];
      live.change.stage = "with_peter";
      live.change.waitingOn = null;
    }
  }
  if (live.lines.length) await store.addLines(row.id, live.lines, now);
  await store.updateThread(row.id, live.change);
  return live.lines.length;
}

/**
 * Throws away every text of a conversation that has not gone yet (but for one the Mac holds right now, which
 * may be going out this second). Used when the renter writes first, and when Peter takes the conversation.
 */
export async function dropWaiting(store: RobotStore, threadId: number, now: Date): Promise<number> {
  if (!store.live) return 0;
  let dropped = 0;
  for (const line of await store.lines(threadId)) {
    if (!waiting(line) || inMacsHands(line, now)) continue;
    await store.live.setLine(line.id, { status: "dropped", settledAt: now, handedAt: null });
    dropped += 1;
  }
  return dropped;
}

/* ── Peter's taps on a real renter's text ──────────────────────────── */

export type LiveDeps = { desk: RobotStore; mac: MacStore };

async function lineAndThread(mac: MacStore, lineId: number) {
  const line = await mac.line(lineId);
  const thread = line ? await mac.thread(line.threadId) : null;
  return line && thread ? { line, thread } : null;
}

/** "Send it": the text is approved and its random wait starts now. The Mac sends it once the wait is over. */
export async function approveLive(deps: LiveDeps, lineId: number, now: Date): Promise<DeskResult> {
  const found = await lineAndThread(deps.mac, lineId);
  if (!found || !deps.desk.live) return problem("That text is gone.");
  const { line, thread } = found;
  const why = approveLiveProblem(await deps.mac.mode(), await deps.desk.live.send(), thread, await deps.desk.lead(thread), line);
  if (why) return problem(why);
  const linked = await withListLink(deps.desk, thread, line.body, parsePicks(thread.listPicks));
  if (!linked) return problem("The list could not be made, so this text has no link to send. Send them a list by hand.");
  if (linked.token) await deps.desk.updateThread(thread.id, { listToken: linked.token });
  const waitMs = line.waitMs ?? pickWait(false, null, deps.desk.live.random);
  await deps.desk.live.setLine(lineId, { status: "approved", settledAt: now, handedAt: null, notBefore: notBeforeFrom(now, waitMs, isStopConfirmation(thread, line)), body: linked.body });
  await deps.desk.updateThread(thread.id, { waitingOn: "A text is on its way." });
  return { ok: true };
}

/** "Throw away": the text never goes, and the conversation stays exactly where it was. */
export async function dropLive(deps: LiveDeps, lineId: number, now: Date): Promise<DeskResult> {
  const found = await lineAndThread(deps.mac, lineId);
  if (!found || !deps.desk.live) return problem("That text is gone.");
  const why = dropLiveProblem(found.thread, found.line, now);
  if (why) return problem(why);
  await deps.desk.live.setLine(lineId, { status: "dropped", settledAt: now, handedAt: null });
  // Only the desk's own bookkeeping changes: why it waits, and that it looks again tomorrow rather than writing the same text right back.
  await deps.desk.updateThread(found.thread.id, { waitingOn: "You threw a text away. Nothing went out.", nextCheckAt: new Date(now.getTime() + DAY) });
  return { ok: true };
}

/** "Take it back": an approval is undone before the Mac has the text. It waits for a tap again. */
export async function takeBackLive(deps: LiveDeps, lineId: number, now: Date): Promise<DeskResult> {
  const found = await lineAndThread(deps.mac, lineId);
  if (!found || !deps.desk.live) return problem("That text is gone.");
  if (found.line.status !== "approved") return problem("That text is not on its way.");
  const why = dropLiveProblem(found.thread, found.line, now);
  if (why) return problem(why);
  await deps.desk.live.setLine(lineId, { status: "draft", settledAt: null, handedAt: null, notBefore: null });
  await deps.desk.updateThread(found.thread.id, { waitingOn: "A text is waiting for your tap." });
  return { ok: true };
}

/* ── the owner's switch ────────────────────────────────────────────── */

export type SwitchDeps = {
  /** Whether live is finished being built (`ROBOT_LIVE_BUILT`). Handed in so the rule can be tested both ways. */
  built: boolean;
  set: (mode: RobotMode) => Promise<void>;
  /** Clears what the robot wrote to real renters while practising and sets those conversations back to new. */
  wipePractice: (now: Date) => Promise<number>;
};

/**
 * Peter's switch on the owner's page: off, practice or live. Live is refused until it is all built, and then
 * only with the word typed into the box. Turning live on first clears the practice lines written to real
 * renters, so nobody's conversation starts in the middle of a rehearsal. Nothing here sends anything.
 */
export async function switchRobot(deps: SwitchDeps, input: { mode: RobotMode; word?: string }, now: Date): Promise<{ ok: true; wiped: number } | { ok: false; problem: string }> {
  if (input.mode !== "live") { await deps.set(input.mode); return { ok: true, wiped: 0 }; }
  if (!deps.built) return { ok: false, problem: "Live is not finished being built yet. The robot can only practise for now." };
  if (!liveWordMatches(input.word ?? "")) return { ok: false, problem: `Type ${ROBOT_LIVE_WORD} in the box to turn live on.` };
  const wiped = await deps.wipePractice(now);
  await deps.set("live");
  return { ok: true, wiped };
}

/* ── the Mac asks, the Mac reports ─────────────────────────────────── */

export type MacLiveHandOut = { mode: "live"; practice: false; texts: MacText[]; /** Numbers with an open robot conversation: the only numbers the helper may read texts from. */ listen: string[] };

/**
 * What the Mac is given in live: approved texts of real renters whose wait is over, every rule checked again
 * right now. One text per conversation a call, oldest first. A text that can never go (they said stop, their
 * form entry is gone) is thrown away here rather than left waiting.
 */
export async function handOutLive(deps: LiveDeps, now: Date, phoneTextAt: number | null = null): Promise<MacLiveHandOut> {
  const texts: MacText[] = [];
  const mode = await deps.mac.mode();
  if (mode !== "live" || !deps.desk.live) return { mode: "live", practice: false, texts, listen: [] };
  const send: SendMode = await deps.desk.live.send();
  // His phone (queue item 31): when texts are known not to be leaving, the others are held and one is tried every ten minutes.
  let phone = (await deps.desk.live.phone?.read()) ?? PHONE_FINE;
  const heard = withPhoneText(phone, phoneTextAt, now);
  if (heard && deps.desk.live.phone) { phone = heard; await deps.desk.live.phone.write(phone); }
  const limit = phoneHandOutLimit(phone, now, MAC_HAND_OUT_LIMIT);
  const listen = send === "off" ? [] : (await deps.mac.listenTo?.(500)) ?? [];
  const seen = new Set<number>();
  for (const line of await deps.mac.approved(50)) {
    if (seen.has(line.threadId)) continue;
    seen.add(line.threadId);
    const thread = await deps.mac.thread(line.threadId);
    if (!thread || !isRealRenter(thread)) continue;
    // An approval that sat too long goes back to waiting for a tap; an old text is never sent unread.
    if (now.getTime() - (line.settledAt ?? line.createdAt).getTime() > MAC_APPROVAL_GOOD_FOR_MS) {
      await deps.desk.live.setLine(line.id, { status: "draft", settledAt: null, handedAt: null, notBefore: null });
      await deps.desk.updateThread(thread.id, { waitingOn: "A text waited too long to go by itself. It needs your tap." });
      continue;
    }
    const lead = await deps.desk.lead(thread);
    const reason = holdReason({ mode, send, thread, lead, line, now, sentStartsToday: sentStartsToday(await deps.desk.lines(thread.id), now) });
    if (reason === null) {
      if (texts.length >= limit) continue;
      await deps.mac.setLine(line.id, { handedAt: now });
      texts.push({ id: line.id, to: thread.phoneE164, name: thread.name, body: line.body });
    } else if (reason === "They said stop." || leadProblem(thread, lead) !== null) {
      // It can never go: thrown away rather than left waiting.
      await deps.desk.live.setLine(line.id, { status: "dropped", settledAt: now, handedAt: null });
    }
  }
  if (texts.length && phoneHeld(phone) && deps.desk.live.phone) await deps.desk.live.phone.write(afterProbe(phone, now));
  return { mode: "live", practice: false, texts, listen };
}

export type MacLiveReportResult = { mode: "live"; sent: number; failed: number; held: number; notLeft: number; unsure: number; received: number; ignored: number };

/**
 * What the Mac reports in live. "Sent" is taken only for a text this site handed out and still holds as
 * approved; that is the one moment a conversation moves on. A text received is read only from a number that
 * has a real robot conversation, once.
 */
export async function takeReportLive(deps: LiveDeps, report: Extract<MacLiveCall, { do: "report" }>, now: Date, receive: (store: RobotStore, threadId: number, text: string, now: Date) => Promise<DeskResult>): Promise<MacLiveReportResult> {
  const result: MacLiveReportResult = { mode: "live", sent: 0, failed: 0, held: 0, notLeft: 0, unsure: 0, received: 0, ignored: 0 };
  if ((await deps.mac.mode()) !== "live" || !deps.desk.live) { result.ignored = report.sent.length + report.failed.length + report.held.length + report.notLeft.length + report.unsure.length + report.received.length; return result; }
  const phoneBefore = (await deps.desk.live.phone?.read()) ?? PHONE_FINE;
  let phone = phoneBefore;
  const handed = async (id: number) => {
    const found = await lineAndThread(deps.mac, id);
    return found && found.line.direction === "out" && found.line.status === "approved" && found.line.handedAt && isRealRenter(found.thread) ? found : null;
  };
  for (const id of report.sent) {
    const found = await handed(id);
    if (!found) { result.ignored += 1; continue; }
    await deps.desk.live.setLine(id, { status: "sent", settledAt: now });
    await deps.desk.updateThread(found.thread.id, afterSent(found.line.onSent, now));
    phone = afterLeft(phone);
    result.sent += 1;
  }
  // Messages took the text, but its own record says it did not leave (the phone is not passing texts). Nothing
  // went, so nothing moves and nothing counts against the day: it stays approved and is tried again by itself.
  for (const id of report.notLeft) {
    const found = await handed(id);
    if (!found) { result.ignored += 1; continue; }
    await deps.desk.live.setLine(id, { handedAt: null, notBefore: new Date(now.getTime() + PHONE_RETRY_MS) });
    await deps.desk.updateThread(found.thread.id, { waitingOn: "A text did not leave your Mac. It will be tried again." });
    phone = afterNotLeft(phone, now);
    result.notLeft += 1;
  }
  // Messages took the text and the record does not say whether it left. Never called sent, never sent again by itself: Peter looks.
  for (const id of report.unsure) {
    const found = await handed(id);
    if (!found) { result.ignored += 1; continue; }
    await deps.desk.live.setLine(id, { status: "draft", settledAt: null, handedAt: null, notBefore: null });
    await deps.desk.updateThread(found.thread.id, { waitingOn: "Your Mac could not tell if a text left. It needs your look." });
    await deps.mac.addNote(found.thread.id, "Your Mac handed a text to Messages but could not tell if it left. Look at this conversation on your phone. If the text is not there, tap Send it again. If it is there, throw this one away.", "The Mac's own message record did not say whether the text left.", now);
    result.unsure += 1;
  }
  if (phone !== phoneBefore && deps.desk.live.phone) await deps.desk.live.phone.write(phone);
  for (const id of report.failed) {
    const found = await handed(id);
    if (!found) { result.ignored += 1; continue; }
    await deps.desk.live.setLine(id, { status: "draft", settledAt: null, handedAt: null, notBefore: null });
    await deps.desk.updateThread(found.thread.id, { waitingOn: "Your Mac could not send a text. It needs your tap." });
    await deps.mac.addNote(found.thread.id, "Your Mac could not send one of the texts. It is back to waiting for your tap. Check that Messages is open and your iPhone is connected.", "The helper on the Mac reported a problem.", now);
    result.failed += 1;
  }
  // The Mac held a text back because that renter had just written: it is out of date, so it is thrown away. The robot answers their text below.
  for (const id of report.held) {
    const found = await handed(id);
    if (!found) { result.ignored += 1; continue; }
    await deps.desk.live.setLine(id, { status: "dropped", settledAt: now, handedAt: null });
    result.held += 1;
  }
  for (const text of report.received) {
    const thread = await deps.mac.threadByPhone(text.phoneE164);
    if (!thread || !isRealRenter(thread) || (await deps.mac.hasRef(text.ref))) { result.ignored += 1; continue; }
    const read = await receive(deps.desk, thread.id, text.body, now);
    if (!read.ok) { result.ignored += 1; continue; }
    await deps.mac.stampRef(thread.id, text.ref);
    result.received += 1;
  }
  return result;
}
