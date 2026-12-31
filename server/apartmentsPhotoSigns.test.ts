import { readFileSync } from "node:fs";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import {
  SIGN_CHARS_KEPT, SIGN_MAX_TRIES, SIGN_ROUNDS_KEPT, SIGN_WORDS_KEPT, addSignRound, keepSignWords, photoOkForRenters, readSignRounds, signCounts, signCountsLine, signGivesAway, signReadOrder, signRoundsLine, signTimeLeftLine, signTermsFor, signTokens,
  type SignRound,
} from "../shared/apartmentsPhotoSigns";
import {
  SIGN_CALL_ANSWER_MS, SIGN_FIRST_MS, SIGN_IDLE_MS, SIGN_MIN_WINDOW_MS, SIGN_READY_FIRST_CUTS, SIGN_ROUND_LIMIT, SIGN_RSS_STOP_MB, SIGN_TYPICAL_MS, behindTheCutOff, emptySignNotes, pictureForReading, readyPhotoFirst, resetSignCheckForTests, runSignPass,
  signCheckInCall, signStartBudget, typicalPhotoMs, type SignPassDeps, type SignPassOptions, type SignPhoto,
} from "./apartmentsPhotoSigns";
import { photoOpenTo } from "./apartmentsRoutes";

/* Made-up communities and made-up pictures only. No website is opened and nothing is sent anywhere. */
const RIDGE = { name: "Sample Ridge on Medical", address: "5300 Example Dr" };
const word = (text: string, confidence = 90) => ({ text, confidence });
const READ = new Date("2026-12-30T20:00:00Z");

describe("what is kept from one reading of a photo", () => {
  it("keeps the sure-enough words once each, lowercase, and drops noise", () => {
    expect(keepSignWords([word("SAMPLE"), word("Ridge"), word("sample"), word("5300"), word("|"), word("a"), word("blurry", 20), word("Now-Leasing!")])).toBe("sample ridge 5300 now leasing");
    expect(keepSignWords([])).toBe("");
    expect(keepSignWords([word("x".repeat(60)), word("ok")])).toBe("ok");
    const many = Array.from({ length: 400 }, (_, index) => word(`word${index}`));
    const kept = keepSignWords(many);
    expect(kept.split(" ").length).toBeLessThanOrEqual(SIGN_WORDS_KEPT);
    expect(kept.length).toBeLessThanOrEqual(SIGN_CHARS_KEPT);
    expect(signTokens("O'Connor & Sons — 12th")).toEqual(["oconnor", "sons", "12th"]);
  });
});

describe("what gives a community away", () => {
  it("looks for the distinctive words of the name and the street number, never the plain ones", () => {
    expect(signTermsFor(RIDGE)).toEqual({ words: ["sample", "ridge", "medical"], numbers: ["5300"], joined: "sampleridgeonmedical" });
    expect(signTermsFor({ name: "The Apartments at 1800 Broadway", address: "1800 Broadway" })).toEqual({ words: ["broadway"], numbers: ["1800"], joined: "at1800broadway" });
    // A short name has only its short words to go on.
    expect(signTermsFor({ name: "The Elm", address: "3 Shooting Club Road" })).toEqual({ words: ["elm"], numbers: [], joined: null });
    expect(signTermsFor({ name: "Azul", address: null }).words).toEqual(["azul"]);
    expect(signTermsFor({ name: null })).toEqual({ words: [], numbers: [], joined: null });
  });

  it("holds a photo for a word of the name, the street number, a phone number or a web address", () => {
    expect(signGivesAway("sample ridge on medical", RIDGE)).toBe("name");
    expect(signGivesAway("welcome to ridge", RIDGE)).toBe("name");
    // The name run together, as on a banner with a web address.
    expect(signGivesAway("sampleridgeonmedical", RIDGE)).toBe("name");
    expect(signGivesAway("visit medicalliving today", RIDGE)).toBe("name");
    expect(signGivesAway("building 5300", RIDGE)).toBe("number");
    expect(signGivesAway("now leasing 210 555 0142", RIDGE)).toBe("phone");
    expect(signGivesAway("call 2105550142", RIDGE)).toBe("phone");
    expect(signGivesAway("www greatliving", RIDGE)).toBe("web");
    expect(signGivesAway("greatliving com", RIDGE)).toBe("web");
  });

  it("lets a photo through when its words say nothing about who it is", () => {
    for (const words of ["", null, "pool rules no diving", "welcome home", "leasing office", "fitness center open 24 hours", "exit", "building 12", "530", "apartments now leasing", "ridgeline"]) expect(signGivesAway(words, RIDGE), String(words)).toBeNull();
    // Another community's street number means nothing here, and a short word is matched whole only.
    expect(signGivesAway("5300", { name: "Casa Bonita", address: "100 Other St" })).toBeNull();
    expect(signGivesAway("elmwood", { name: "The Elm", address: null })).toBeNull();
    expect(signGivesAway("the elm", { name: "The Elm", address: null })).toBe("name");
  });
});

describe("whether a renter may be given a photo", () => {
  const clean = { signWords: "pool rules", signReadAt: READ };
  const sign = { signWords: "sample ridge", signReadAt: READ };
  const unread = { signWords: null, signReadAt: null };

  it("with names hidden: only a photo that has been read and gives nothing away", () => {
    expect(photoOkForRenters(true, clean, RIDGE)).toBe(true);
    expect(photoOkForRenters(true, { signWords: "", signReadAt: READ }, RIDGE)).toBe(true);
    expect(photoOkForRenters(true, sign, RIDGE)).toBe(false);
    // Not read yet is the safe side: held back.
    expect(photoOkForRenters(true, unread, RIDGE)).toBe(false);
    expect(photoOkForRenters(true, { signWords: "pool rules", signReadAt: null }, RIDGE)).toBe(false);
  });

  it("with names shown by the owner's switch, every photo is fine", () => {
    for (const photo of [clean, sign, unread]) expect(photoOkForRenters(false, photo, RIDGE)).toBe(true);
  });

  it("the photo address answers everyone for a clean photo, a signed-in agent only for a held one, and nobody else", async () => {
    const asked: string[] = [];
    const ask = (photo: typeof clean, hidden: boolean, agent: boolean) => photoOpenTo({ photo, community: RIDGE, namesHidden: async () => { asked.push("setting"); return hidden; }, isAgent: async () => { asked.push("agent"); return agent; } });
    // A clean photo: neither the setting nor the sign-in is looked at.
    expect(await ask(clean, true, false)).toBe("everyone");
    expect(asked).toEqual([]);
    expect(await ask(sign, true, false)).toBe("nobody");
    expect(await ask(unread, true, false)).toBe("nobody");
    expect(await ask(sign, true, true)).toBe("agents");
    expect(await ask(unread, true, true)).toBe("agents");
    // Names switched on: the sign-in is not needed.
    asked.length = 0;
    expect(await ask(sign, false, false)).toBe("everyone");
    expect(asked).toEqual(["setting"]);
  });
});

describe("where the check stands, for the owner's page", () => {
  it("counts photos read, held, waiting and unreadable, and communities left with no photo or without their first one", () => {
    const communities = new Map([[1, RIDGE], [2, { name: "Casa Bonita", address: "100 Other St" }], [3, { name: "The Elm", address: null }], [4, { name: "Quiet Court", address: null }]]);
    const photo = (communityId: number, signWords: string | null, read = true, signTries = 0) => ({ communityId, signWords, signReadAt: read ? READ : null, signTries });
    const counts = signCounts([
      photo(1, "sample ridge"), photo(1, "pool"), photo(1, null, false),          // first photo held, one clean, one waiting
      photo(2, ""), photo(2, "call 210 555 0142"),                                  // clean first, one held for a phone number
      photo(3, null, false), photo(3, null, false, SIGN_MAX_TRIES),                 // nothing a renter can see yet
      photo(4, "quiet court"),                                                      // its only photo shows the name
      photo(99, "sample"),                                                          // a community that is not live is not counted
    ], communities, new Date(READ.getTime() + 2 * 60 * 60 * 1000));
    // Community 3 has nothing for renters and a photo still waiting, so one can come back; community 4's only photo is held, so none can.
    expect(counts).toEqual({ photos: 8, read: 5, held: 3, waiting: 2, unreadable: 1, communitiesWithNone: 2, firstPhotoHeld: 2, communitiesWaiting: 1, readLastHour: 0 });
    const line = signCountsLine(counts);
    expect(line).toBe("5 of 8 photos have been checked for signs. 3 show a name, a street number, a phone number or a web address and are kept from renters. 2 are still waiting to be checked and are kept from renters until then. 1 could not be read and stays kept from renters. 2 communities' first photos were one of those. 2 communities have no photo renters can see right now. None was checked in the last hour, so there is no pace to go by yet.");
    // Counts only: no community's name and no word that was read.
    expect(line).not.toMatch(/sample|ridge|casa|bonita|elm|quiet|court|5300|555/i);
    const none = { photos: 0, read: 0, held: 0, waiting: 0, unreadable: 0, communitiesWithNone: 0, firstPhotoHeld: 0, communitiesWaiting: 0, readLastHour: 0 };
    expect(signCountsLine(none)).toBe("No photos to check yet.");
    expect(signCountsLine({ ...none, photos: 4, read: 4 })).toBe("4 of 4 photos have been checked for signs. None of the checked ones gives a community away.");
  });

  it("says how long is left from the last hour's pace, as an estimate, and nothing once all are checked", () => {
    const base = { photos: 1388, read: 100, held: 2, waiting: 1286, unreadable: 0, communitiesWithNone: 60, firstPhotoHeld: 2, communitiesWaiting: 58, readLastHour: 0 };
    expect(signTimeLeftLine({ ...base, waiting: 0 })).toBeNull();
    expect(signTimeLeftLine(base)).toBe("None was checked in the last hour, so there is no pace to go by yet.");
    expect(signTimeLeftLine({ ...base, readLastHour: 100 })).toBe("At the last hour's pace (100 checked), every community has a photo back in about 35 minutes and every photo is checked in about 13 hours.");
    expect(signTimeLeftLine({ ...base, readLastHour: 20 })).toBe("At the last hour's pace (20 checked), every community has a photo back in about 3 hours and every photo is checked in about 3 days.");
    expect(signTimeLeftLine({ ...base, readLastHour: 100, communitiesWaiting: 0 })).toBe("At the last hour's pace (100 checked), every photo is checked in about 13 hours.");
    // Only photos checked in the hour before "now" set the pace.
    const communities = new Map([[1, RIDGE]]);
    const now = new Date(READ.getTime() + 30 * 60 * 1000);
    const read = (minutesAgo: number) => ({ communityId: 1, signWords: "pool", signReadAt: new Date(now.getTime() - minutesAgo * 60 * 1000), signTries: 0 });
    expect(signCounts([read(5), read(59), read(61), { communityId: 1, signWords: null, signReadAt: null, signTries: 0 }], communities, now).readLastHour).toBe(2);
  });

  it("the order photos are checked in: a community with no photo for renters first, one photo per community in turn, failed ones behind", () => {
    const communities = new Map([[1, RIDGE], [2, { name: "Casa Bonita", address: "100 Other St" }], [3, { name: "The Elm", address: null }]]);
    const row = (id: number, communityId: number, signWords: string | null, read: boolean, signTries = 0) => ({ id, communityId, signWords, signReadAt: read ? READ : null, signTries });
    // In showing order (each community's first photo, then its second, ...).
    const photos = [
      row(10, 1, "sample ridge", true),   // community 1: first photo read and HELD (it shows the name) ...
      row(20, 2, "pool", true),           // community 2: first photo read and clean: it has a photo back
      row(30, 3, null, false, 1),         // community 3: first photo failed once
      row(11, 1, null, false),            // ... so community 1's second photo is next in line for it
      row(21, 2, null, false),
      row(31, 3, null, false),
      row(12, 1, null, false),
      row(22, 2, null, false),
      row(32, 3, null, false, SIGN_MAX_TRIES), // out of tries: never in the order
    ];
    // Communities 1 and 3 have nothing for renters: their untried photos first (one each in turn), then the one that failed before; community 2, which has a photo back, last.
    expect(signReadOrder(photos, communities)).toEqual([11, 31, 12, 30, 21, 22]);
    // Once community 1 has a clean photo it waits its turn with the rest.
    const later = photos.map((photo) => (photo.id === 11 ? { ...photo, signWords: "pool", signReadAt: READ } : photo));
    expect(signReadOrder(later, communities)).toEqual([31, 30, 12, 21, 22]);
    // A photo of a community that cannot be named is never a "photo back".
    expect(signReadOrder([row(1, 77, "pool", true), row(2, 77, null, false), row(3, 2, null, false)], new Map([[2, { name: "Casa Bonita", address: null }]]))).toEqual([2, 3]);
    expect(signReadOrder([], communities)).toEqual([]);
  });

  it("the check runs inside the scheduler's calls and never behind their answer, one round at a time", () => {
    // The host's scheduler gives up on a call at 30 s; the handler answers by 26 s; the check gives back before that.
    expect(SIGN_CALL_ANSWER_MS).toBeLessThanOrEqual(24_000);
    expect(SIGN_MIN_WINDOW_MS).toBeLessThan(SIGN_CALL_ANSWER_MS);
    expect(SIGN_ROUND_LIMIT).toBeGreaterThanOrEqual(30);
    const pass = readFileSync(new URL("./apartmentsPhotoSigns.ts", import.meta.url), "utf8");
    expect(pass).toContain('if (current) return { skipped: "busy" };');
    expect(pass).toContain("signReadOrder(rows, named)");
    const handler = readFileSync(new URL("./scheduledDealsHandler.ts", import.meta.url), "utf8");
    // Both calls WAIT for the check; nothing starts it and walks away.
    expect(handler).not.toMatch(/void import\("\.\/apartmentsPhotoSigns"\)/);
    expect(handler.match(/signCheckInCall\(/g)).toHaveLength(2);
    expect(handler).not.toContain("runDueSignPass");
    // On the Builder Deals photo call the drain is finished and answered for first; the check only gets what is left.
    const photos = handler.slice(handler.indexOf('if (job === "photos")'), handler.indexOf('if (job === "activity")'));
    expect(photos.indexOf("runScheduledDealPhotoDrain()")).toBeGreaterThan(0);
    expect(photos.indexOf("signCheckInCall(")).toBeGreaterThan(photos.indexOf("runScheduledDealPhotoDrain()"));
    expect(photos).toContain("SIGN_CALL_ANSWER_MS - (Date.now() - began)");
    expect(photos).toContain("return res.json({ ok: true, result });");
    // The apartments call waits for the check at any hour, also when no community's site is due to be read.
    expect(handler).toContain('{ await signs; return res.json({ ok: true, result: { skipped: "outside_apartment_hours_chicago" } }); }');
    expect(handler).toMatch(/Promise\.all\(\[answerWithin\(refreshDueApartmentSites\(\)[^\n]*, signs\]\)/);
  });
});

/* ── the pass, with a stand-in reader and stand-in storage ─────────── */

function passWorld(options: { photos?: number; unreadable?: number[]; msPerPhoto?: number; rssMb?: () => number } = {}) {
  const rows = Array.from({ length: options.photos ?? 5 }, (_, index) => ({ id: index + 1, storageKey: `apartments/photos/${index + 1}.webp`, signTries: 0, signWords: null as string | null, signReadAt: null as Date | null }));
  let clock = 1_000_000;
  const asked: number[] = [];
  const deps: SignPassDeps = {
    next: async (limit) => rows.filter((row) => !row.signReadAt && row.signTries < SIGN_MAX_TRIES).sort((a, b) => a.signTries - b.signTries || a.id - b.id).slice(0, limit).map((row): SignPhoto => ({ id: row.id, storageKey: row.storageKey, signTries: row.signTries })),
    read: async (storageKey) => Buffer.from(storageKey),
    words: async (bytes) => {
      const id = Number(/(\d+)\.webp$/.exec(bytes.toString())![1]);
      asked.push(id);
      clock += options.msPerPhoto ?? 3_000;
      if (options.unreadable?.includes(id)) throw new Error("ocr_unavailable");
      return [word(id === 2 ? "Sample" : "pool"), word("Ridge", id === 2 ? 95 : 10)];
    },
    saveRead: async (id, signWords, at) => { Object.assign(rows.find((row) => row.id === id)!, { signWords, signReadAt: at }); },
    saveFailed: async (id, tries) => { rows.find((row) => row.id === id)!.signTries = tries; },
    clock: () => clock,
    rss: () => (options.rssMb?.() ?? 200) * 1024 * 1024,
  };
  return { rows, deps, asked };
}

describe("the reading pass", () => {
  it("reads photos in order, keeps the words on each, and says when nothing is left", async () => {
    const w = passWorld({ photos: 3 });
    expect(await runSignPass(w.deps)).toEqual({ read: 3, failed: 0, left: false, stopped: "done" });
    expect(w.asked).toEqual([1, 2, 3]);
    expect(w.rows.map((row) => row.signWords)).toEqual(["pool", "sample ridge", "pool"]);
    expect(w.rows.every((row) => row.signReadAt instanceof Date)).toBe(true);
    // Every photo is read once: a second round finds nothing to do.
    expect(await runSignPass(w.deps)).toEqual({ read: 0, failed: 0, left: false, stopped: "done" });
    expect(w.asked).toHaveLength(3);
  });

  it("stops when its time is up or its count is reached, and the next round picks up where it stopped", async () => {
    const w = passWorld({ photos: 8, msPerPhoto: 4_000 });
    expect(await runSignPass(w.deps, { budgetMs: 10_000, limit: 30 })).toEqual({ read: 3, failed: 0, left: true, stopped: "time" });
    expect(await runSignPass(w.deps, { budgetMs: 60_000, limit: 2 })).toEqual({ read: 2, failed: 0, left: true, stopped: "limit" });
    expect(await runSignPass(w.deps, { budgetMs: 60_000, limit: 30 })).toEqual({ read: 3, failed: 0, left: false, stopped: "done" });
    expect(w.asked).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("starts no photo while the process is short of memory", async () => {
    let mb = SIGN_RSS_STOP_MB + 40;
    const w = passWorld({ photos: 3, rssMb: () => mb });
    expect(await runSignPass(w.deps)).toEqual({ read: 0, failed: 0, left: true, stopped: "memory" });
    expect(w.asked).toEqual([]);
    mb = 200;
    expect((await runSignPass(w.deps)).read).toBe(3);
  });

  it("a photo that cannot be read is tried three times behind the others, then left held back; it never stops the rest", async () => {
    const w = passWorld({ photos: 3, unreadable: [1] });
    expect(await runSignPass(w.deps)).toEqual({ read: 2, failed: 1, left: false, stopped: "done" });
    expect(await runSignPass(w.deps)).toMatchObject({ read: 0, failed: 1 });
    expect(await runSignPass(w.deps)).toMatchObject({ read: 0, failed: 1 });
    expect(w.rows[0]).toMatchObject({ signTries: SIGN_MAX_TRIES, signReadAt: null });
    // Out of tries: not asked for again, and still not shown to a renter.
    expect(await runSignPass(w.deps)).toEqual({ read: 0, failed: 0, left: false, stopped: "done" });
    expect(w.asked.filter((id) => id === 1)).toHaveLength(3);
    expect(photoOkForRenters(true, w.rows[0], RIDGE)).toBe(false);
  });

  it("never throws, even when the list of photos cannot be read", async () => {
    const w = passWorld();
    expect(await runSignPass({ ...w.deps, next: async () => { throw new Error("database down"); } })).toEqual({ read: 0, failed: 0, left: false, stopped: "done" });
  });
});

/* ── inside a scheduler call (queue item 36) ───────────────────────── */

describe("the check inside a scheduler call", () => {
  it("a photo cut off by the end of the call keeps its tries and steps behind the others; one that fails while the call is open loses one", async () => {
    // 9 s a photo, the call answers at 24 s: the third photo starts at 18 s and fails at 27 s, after the answer.
    const cut = passWorld({ photos: 3, unreadable: [3], msPerPhoto: 9_000 });
    const notes = emptySignNotes();
    expect(await runSignPass(cut.deps, { answerByMs: 24_000, budgetMs: 20_000, notes })).toEqual({ read: 2, failed: 0, left: true, stopped: "done" });
    expect(notes).toMatchObject({ cut: 1, cutIds: [3] });
    expect(cut.rows[2]).toMatchObject({ signTries: 0, signReadAt: null });
    // It goes again, first in line, and this time it is read.
    cut.rows[2].storageKey = "apartments/photos/33.webp";
    expect(await runSignPass(cut.deps, { answerByMs: 24_000, budgetMs: 20_000 })).toMatchObject({ read: 1, failed: 0 });

    // A photo slower than a whole call fails after the answer every time: it never loses a try for that ...
    const slow = passWorld({ photos: 1, unreadable: [1], msPerPhoto: 30_000 });
    for (let round = 0; round < 5; round += 1) expect(await runSignPass(slow.deps, { answerByMs: 24_000, budgetMs: 20_000 })).toMatchObject({ read: 0, failed: 0, left: true });
    expect(slow.rows[0].signTries).toBe(0);
    // ... and it cannot hold up the line: once cut off it goes behind the photos that never were, in their own order.
    expect(behindTheCutOff([7, 3, 9, 4], new Map([[7, 2], [9, 1]]))).toEqual([3, 4, 9, 7]);
    expect(behindTheCutOff([7, 3, 9], new Map())).toEqual([7, 3, 9]);
    const pass = readFileSync(new URL("./apartmentsPhotoSigns.ts", import.meta.url), "utf8");
    expect(pass).toContain("readyPhotoFirst(behindTheCutOff(signReadOrder(rows, named)), readyId).slice(0, limit)");
    // Queue item 37: the cut-off photo whose picture is still ready goes FIRST next round, so that picture is not thrown
    // away by the next photo in line (which made every photo be cut off in turn on a host slower than a call).
    expect(readyPhotoFirst([3, 4, 9, 7], 7, new Map([[7, 1]]))).toEqual([7, 3, 4, 9]);
    expect(readyPhotoFirst([3, 4, 9], 9, new Map())).toEqual([9, 3, 4]);
    // Cut off again with its picture ready, it waits behind the others: one photo can still not hold up the line.
    expect(SIGN_READY_FIRST_CUTS).toBe(1);
    expect(readyPhotoFirst([3, 4, 9, 7], 7, new Map([[7, 2]]))).toEqual([3, 4, 9, 7]);
    // A ready picture of a photo that is not waiting any more (read, given up on, taken down) moves nothing; neither does none.
    expect(readyPhotoFirst([3, 4, 9], 12, new Map())).toEqual([3, 4, 9]);
    expect(readyPhotoFirst([3, 4, 9], null, new Map())).toEqual([3, 4, 9]);
    expect(readyPhotoFirst([], 3, new Map())).toEqual([]);
    // The picture already fetched and resized for a cut-off photo is used again, so its next go is the reading alone.
    expect(pass).toContain("if (ready?.key === storageKey) return ready.picture;");

    // A failure while the call is still open is a real try wherever the photo started.
    const quick = passWorld({ photos: 3, unreadable: [3], msPerPhoto: 2_000 });
    expect(await runSignPass(quick.deps, { answerByMs: 24_000, budgetMs: 20_000 })).toMatchObject({ read: 2, failed: 1 });
    expect(quick.rows[2].signTries).toBe(1);
    // The owner's button waits for its round, so nothing is ever cut off there.
    const pressed = passWorld({ photos: 1, unreadable: [1], msPerPhoto: 40_000 });
    expect(await runSignPass(pressed.deps, { budgetMs: 22_000 })).toMatchObject({ failed: 1 });
  });

  it("times each photo, and leaves out one that finished after the answer", async () => {
    const w = passWorld({ photos: 3, msPerPhoto: 9_000 });
    const notes = emptySignNotes();
    await runSignPass(w.deps, { answerByMs: 20_000, budgetMs: 19_000, notes });
    // Three were read (the third started at 18 s and ended at 27 s), but only the two that ended inside the call are timed.
    expect(w.rows.filter((row) => row.signReadAt)).toHaveLength(3);
    expect(notes).toMatchObject({ readMs: 18_000, slowestMs: 9_000, cut: 0 });
  });

  it("starts no photo that is not expected to finish before the answer", () => {
    expect(typicalPhotoMs([])).toBe(SIGN_TYPICAL_MS);
    expect(typicalPhotoMs([30_000, 4_000, 9_000, 6_000])).toBe(9_000);
    expect(signStartBudget(24_000, 9_000)).toBe(14_000);
    // Photos slower than the whole call: the first one may still start, so the check can never stand still.
    expect(signStartBudget(24_000, 40_000)).toBe(SIGN_FIRST_MS);
  });

  it("gives back within the call's time, skips with no time or nothing waiting, and waits for a round left from an earlier call", async () => {
    resetSignCheckForTests();
    const asked: SignPassOptions[] = [];
    const run = async (options: SignPassOptions) => { asked.push(options); return { read: 2, failed: 0, left: true, stopped: "time" as const }; };
    expect(await signCheckInCall(SIGN_MIN_WINDOW_MS - 1, run)).toEqual({ skipped: "no_time" });
    expect(await signCheckInCall(-2_000, run)).toEqual({ skipped: "no_time" });
    expect(asked).toHaveLength(0);

    expect(await signCheckInCall(24_000, run)).toMatchObject({ read: 2 });
    expect(asked[0]).toMatchObject({ answerByMs: 24_000, budgetMs: signStartBudget(24_000, SIGN_TYPICAL_MS), limit: SIGN_ROUND_LIMIT });

    // Slow photos were timed here: the next round stops starting them sooner.
    resetSignCheckForTests({ recentMs: [15_000] });
    await signCheckInCall(24_000, run);
    expect(asked[1].budgetMs).toBe(8_000);

    // Nothing was waiting at the last look: the scheduler's calls cost nothing for a while.
    resetSignCheckForTests({ idleUntil: Date.now() + SIGN_IDLE_MS });
    expect(await signCheckInCall(24_000, run)).toEqual({ skipped: "nothing_waiting" });
    expect(asked).toHaveLength(2);

    // A round that never ends: the call still gets its answer in time.
    resetSignCheckForTests();
    const began = Date.now();
    expect(await signCheckInCall(SIGN_MIN_WINDOW_MS, () => new Promise(() => undefined))).toEqual({ partial: true });
    expect(Date.now() - began).toBeLessThan(SIGN_MIN_WINDOW_MS + 2_000);

    // A round from an earlier call is still on its last photo: this call stays open for it, then starts its own with what is left.
    let finish: () => void = () => undefined;
    resetSignCheckForTests({ current: new Promise<void>((resolve) => { finish = () => { resetSignCheckForTests(); resolve(); }; }) });
    let clock = 0;
    const waiting = signCheckInCall(24_000, run, () => clock);
    await Promise.resolve();
    expect(asked).toHaveLength(2);
    clock = 6_000; finish();
    expect(await waiting).toMatchObject({ read: 2 });
    expect(asked[2].answerByMs).toBe(18_000);
    // ... and when too little is left after the wait, it starts nothing.
    resetSignCheckForTests({ current: new Promise<void>((resolve) => { finish = () => { resetSignCheckForTests(); resolve(); }; }) });
    clock = 0;
    const late = signCheckInCall(24_000, run, () => clock);
    await Promise.resolve();
    clock = 20_000; finish();
    expect(await late).toEqual({ skipped: "busy" });
    expect(asked).toHaveLength(3);
    resetSignCheckForTests();
  }, 20_000);

  it("keeps how the last rounds went as counts and seconds, and says it in plain words", () => {
    const round = (over: Partial<SignRound> = {}): SignRound => ({ at: "2026-12-31T15:00:00.000Z", read: 2, failed: 0, cut: 0, listMs: 800, fetchMs: 3_000, resizeMs: 1_000, readMs: 14_000, ...over });
    expect(signRoundsLine([])).toBeNull();
    expect(signRoundsLine([round()])).toBe("The last round checked 2 photos: about 9 seconds a photo (1.5 to fetch our copy, 0.5 to resize it, 7 to read it), and about 0.8 seconds a round to find what is next.");
    const three = signRoundsLine([round(), round({ cut: 1 }), round({ read: 0, failed: 1, fetchMs: 0, resizeMs: 0, readMs: 0 })])!;
    expect(three).toMatch(/^The last 3 rounds checked 4 photos: about 9 seconds a photo/);
    expect(three).toContain("1 was still being read when the scheduler's call ended; it goes again and it is not held against it.");
    expect(three).toContain("1 could not be read that time.");
    expect(signRoundsLine([round({ read: 0, cut: 2, fetchMs: 0, resizeMs: 0, readMs: 0 })])).toMatch(/^The last round did not finish a photo\. 2 were still being read/);
    // A round that touched nothing is not kept; the newest twelve are.
    expect(addSignRound([round()], round({ read: 0 }))).toHaveLength(1);
    let kept: SignRound[] = [];
    for (let index = 0; index < 20; index += 1) kept = addSignRound(kept, round({ at: new Date(Date.UTC(2026, 11, 31, 15, index)).toISOString() }));
    expect(kept).toHaveLength(SIGN_ROUNDS_KEPT);
    expect(kept[0].at).toBe("2026-12-31T15:19:00.000Z");
    // A broken or made-up setting reads as nothing, and never as text for the page.
    expect(readSignRounds("not json")).toEqual([]);
    expect(readSignRounds(JSON.stringify([{ at: "never", read: 1 }, "x", null, { at: "2026-12-31T15:00:00.000Z", read: "9", readMs: -4, note: "Sample Ridge" }]))).toEqual([{ at: "2026-12-31T15:00:00.000Z", read: 0, failed: 0, cut: 0, listMs: 0, fetchMs: 0, resizeMs: 0, readMs: 0 }]);
    for (const line of [three, signRoundsLine([round()])!]) expect(line).not.toMatch(/\$|%|https?:|Sample|Ridge/);
  });
});

/* ── the real reader, on made-up pictures (no network: the English data ships in server/ocr) ── */

const picture = (top: string, bottom = "") => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="1600" height="1000" fill="#6f8f6a"/><rect width="1600" height="420" fill="#9cc3e6"/><rect x="420" y="430" width="760" height="260" fill="#4a3b2a"/><text x="800" y="545" font-family="DejaVu Sans, Arial, sans-serif" font-size="64" font-weight="700" fill="#f3ead2" text-anchor="middle">${top}</text><text x="800" y="640" font-family="DejaVu Sans, Arial, sans-serif" font-size="46" fill="#f3ead2" text-anchor="middle">${bottom}</text></svg>`)).webp({ quality: 82 }).toBuffer();

describe("the real sign reader on stand-in pictures", () => {
  afterAll(async () => { await (await import("./dealsPhotos")).closeDealPhotoOcrWorker().catch(() => undefined); });

  it("reads an entrance sign and a phone banner, and finds no words in a picture without any", async () => {
    const { recognizeDealPhotoWords } = await import("./dealsPhotos");
    const reading = async (bytes: Buffer) => keepSignWords(await recognizeDealPhotoWords(await pictureForReading(bytes)));
    const sign = await reading(await picture("SAMPLE RIDGE", "5300"));
    expect(signGivesAway(sign, RIDGE)).toBe("name");
    expect(photoOkForRenters(true, { signWords: sign, signReadAt: READ }, RIDGE)).toBe(false);
    expect(signGivesAway(await reading(await picture("NOW LEASING", "210-555-0142")), { name: "Casa Bonita", address: "100 Other St" })).toBe("phone");
    const plain = await reading(await picture("", ""));
    expect(signGivesAway(plain, RIDGE)).toBeNull();
    expect(photoOkForRenters(true, { signWords: plain, signReadAt: READ }, RIDGE)).toBe(true);
  }, 90_000);
});

/* ── every door a photo leaves by ──────────────────────────────────── */

describe("where the rule is applied", () => {
  const source = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

  it("both renter routes ask for the sign check and no office route does", () => {
    const router = source("./apartmentsRouter.ts");
    const calls = router.match(/await extrasFor\([^;]*;/g) ?? [];
    expect(calls).toHaveLength(3);
    // The renter's list and the renter's one-community view.
    expect(calls.filter((call) => call.includes("namesHidden:"))).toHaveLength(2);
    expect(router).toMatch(/catalog: publicProcedure[\s\S]{0,2200}extrasFor\(db, chosen\.map\(\(row\) => row\.id\), \{ namesHidden:/);
    expect(router).toMatch(/community: publicProcedure[\s\S]{0,900}extrasFor\(db, \[row\.id\], \{ namesHidden:/);
    // A sent list names its communities, and its photos still follow the site's own switch.
    expect(router.match(/namesHidden: who\??\.list \? \(await revealMode\(\)\) === "hidden" : reveal === "hidden"/g)).toHaveLength(2);
    // The agent office's catalog hands over every photo.
    expect(calls.find((call) => !call.includes("namesHidden:"))).toContain("rows.map((row) => row.id)");
    // The photo address itself is guarded, so a held photo's number is no use to a renter.
    const routes = source("./apartmentsRoutes.ts");
    expect(routes).toMatch(/const open = await photoOpenTo\(/);
    expect(routes).toMatch(/if \(open === "nobody"\) return res\.status\(404\)\.end\(\);/);
    expect(routes).toMatch(/open === "agents" \? "private, no-store"/);
  });

  it("the rules and the pass open no website, send nothing, delete no photo and never touch a pay field", () => {
    const rules = source("../shared/apartmentsPhotoSigns.ts");
    const pass = source("./apartmentsPhotoSigns.ts");
    expect(rules).not.toMatch(/\bfetch\(|https?:\/\/|^import /m);
    for (const text of [rules, pass]) expect(text).not.toMatch(/commission|bonus|escortPercent|sendPercent|sendEmail|twilio|\.delete\(|storageDelete|active: false/i);
    // The only thing the pass downloads is our own copy, through our own storage.
    expect(pass.match(/\bfetch\(/g)).toHaveLength(1);
    expect(pass).toMatch(/fetch\(await storageGetSignedUrl\(storageKey\)/);
    expect(pass).not.toMatch(/sourceUrl|websiteUrl|politeGet|visitSite/);
  });
});
