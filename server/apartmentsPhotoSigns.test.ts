import { readFileSync } from "node:fs";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import {
  SIGN_CHARS_KEPT, SIGN_MAX_TRIES, SIGN_WORDS_KEPT, keepSignWords, photoOkForRenters, signCounts, signCountsLine, signGivesAway, signReadOrder, signTimeLeftLine, signTermsFor, signTokens,
} from "../shared/apartmentsPhotoSigns";
import { SIGN_ROUND_BUDGET_MS, SIGN_ROUND_LIMIT, SIGN_RSS_STOP_MB, pictureForReading, runSignPass, type SignPassDeps, type SignPhoto } from "./apartmentsPhotoSigns";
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

  it("a round runs for most of the five minutes between the scheduler's calls, and never two at once", () => {
    expect(SIGN_ROUND_BUDGET_MS).toBeGreaterThanOrEqual(4 * 60_000);
    expect(SIGN_ROUND_BUDGET_MS).toBeLessThan(5 * 60_000);
    expect(SIGN_ROUND_LIMIT).toBeGreaterThanOrEqual(30);
    const pass = readFileSync(new URL("./apartmentsPhotoSigns.ts", import.meta.url), "utf8");
    expect(pass).toContain('if (roundRunning) return { skipped: "busy" };');
    expect(pass).toContain("signReadOrder(rows, named).slice(0, limit)");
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
