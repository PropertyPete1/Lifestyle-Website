import { beforeEach, describe, expect, it } from "vitest";
import { DAILY_BATCH_LIMIT, REFRESH_PARALLEL_MAX, SiteVisitError, looksLikeBotCheck, runDailySiteBatch, fetchPhoto, photoStorageKey, politeGet, preparePhoto, refreshState, resetRefreshes, startRefresh, visitSite, type RefreshResult, type SiteDeps } from "./apartmentsSiteImport";
import { SITE_USER_AGENT } from "./apartmentsSiteParse";

// A pretend community site. Nothing here touches the network.
type Page = { status?: number; type?: string; body?: string | Buffer; location?: string };
function site(pages: Record<string, Page>, addresses: Record<string, string[]> = {}) {
  const seen: Array<{ url: string; agent: string | null }> = [];
  const fetcher = (async (input: URL | string, init?: RequestInit) => {
    const url = input.toString();
    seen.push({ url, agent: new Headers(init?.headers).get("user-agent") });
    const page = pages[url];
    if (!page) return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
    if (page.location) return new Response(null, { status: page.status ?? 302, headers: { location: page.location } });
    return new Response(page.body ?? "", { status: page.status ?? 200, headers: { "content-type": page.type ?? "text/html; charset=utf-8" } });
  }) as typeof fetch;
  const deps: SiteDeps = { fetcher, resolve: async (host) => addresses[host] ?? ["93.184.216.34"], wait: async () => undefined };
  return { deps, seen };
}

const HOME = `<a href="/floor-plans">Floor Plans</a><a href="/gallery">Gallery</a><a href="/specials">Specials</a><a href="/admin/floorplans-old">Old</a>
<img src="/media/front-exterior.jpg" alt="Front exterior"><p>Welcome home.</p>`;
const PLANS = `<li>A1 | 1 Bed | 1 Bath | 650 Sq Ft | $1,200</li>`;
const SPECIALS = `<p>Lease this week and get 4 weeks free.</p>`;

describe("a polite visit", () => {
  it("reads robots.txt first, then the home page and its floor plan, gallery and specials pages, as our named bot", async () => {
    const { deps, seen } = site({
      "https://www.elmrow-sample.com/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /admin/" },
      "https://www.elmrow-sample.com/": { body: HOME },
      "https://www.elmrow-sample.com/floor-plans": { body: PLANS },
      "https://www.elmrow-sample.com/gallery": { body: `<img src="/media/pool.jpg" alt="Pool">` },
      "https://www.elmrow-sample.com/specials": { body: SPECIALS },
    });
    const visit = await visitSite("https://www.elmrow-sample.com/", deps);
    expect(seen.map((entry) => entry.url)).toEqual(["https://www.elmrow-sample.com/robots.txt", "https://www.elmrow-sample.com/", "https://www.elmrow-sample.com/floor-plans", "https://www.elmrow-sample.com/gallery", "https://www.elmrow-sample.com/specials"]);
    expect(seen.every((entry) => entry.agent === SITE_USER_AGENT)).toBe(true);
    expect(visit.reading.floorplans).toEqual([{ name: "A1", beds: 1, baths: "1", sqft: 650, rentMin: 1200, rentMax: null, availableFrom: null, availableCount: null, availableNow: false }]);
    expect(visit.reading.special).toBe("Lease this week and get 4 weeks free.");
    expect(visit.reading.photos.map((photo) => photo.url)).toEqual(["https://www.elmrow-sample.com/media/front-exterior.jpg", "https://www.elmrow-sample.com/media/pool.jpg"]);
    expect(visit.pages).toHaveLength(4);
  });

  it("takes nothing when robots.txt says no, and skips single pages it forbids", async () => {
    const blocked = site({ "https://www.elmrow-sample.com/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /" }, "https://www.elmrow-sample.com/": { body: HOME } });
    await expect(visitSite("https://www.elmrow-sample.com/", blocked.deps)).rejects.toMatchObject({ reason: "blocked_by_robots" });
    expect(blocked.seen.map((entry) => entry.url)).toEqual(["https://www.elmrow-sample.com/robots.txt"]);

    const partial = site({ "https://www.elmrow-sample.com/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /gallery" }, "https://www.elmrow-sample.com/": { body: HOME }, "https://www.elmrow-sample.com/floor-plans": { body: PLANS }, "https://www.elmrow-sample.com/specials": { body: SPECIALS } });
    const visit = await visitSite("https://www.elmrow-sample.com/", partial.deps);
    expect(partial.seen.map((entry) => entry.url)).not.toContain("https://www.elmrow-sample.com/gallery");
    expect(visit.skipped).toEqual(["https://www.elmrow-sample.com/gallery"]);
  });

  it("does not read a site whose robots.txt is broken, and reads one that has none", async () => {
    const broken = site({ "https://www.elmrow-sample.com/robots.txt": { status: 503, body: "" }, "https://www.elmrow-sample.com/": { body: HOME } });
    await expect(visitSite("https://www.elmrow-sample.com/", broken.deps)).rejects.toMatchObject({ reason: "unavailable" });
    const none = site({ "https://www.elmrow-sample.com/": { body: `<p>Two months free on select homes.</p>` } });
    expect((await visitSite("https://www.elmrow-sample.com/", none.deps)).reading.special).toBe("Two months free on select homes.");
  });

  it("keeps going when a secondary page is missing, and fails when the home page is", async () => {
    const { deps } = site({ "https://www.elmrow-sample.com/": { body: HOME }, "https://www.elmrow-sample.com/floor-plans": { body: PLANS } });
    const visit = await visitSite("https://www.elmrow-sample.com/", deps);
    expect(visit.pages).toHaveLength(2);
    expect(visit.skipped).toEqual(["https://www.elmrow-sample.com/gallery", "https://www.elmrow-sample.com/specials"]);
    await expect(visitSite("https://www.gone-sample.com/", site({}).deps)).rejects.toMatchObject({ reason: "unavailable" });
    await expect(visitSite("https://www.elmrow-sample.com/", site({ "https://www.elmrow-sample.com/": { type: "application/pdf", body: "%PDF" } }).deps)).rejects.toMatchObject({ reason: "not_a_page" });
  });
});

describe("safety", () => {
  it("refuses addresses that are not a public https site before any request is made", async () => {
    for (const bad of ["http://www.elmrow-sample.com/", "https://127.0.0.1/", "https://localhost/", "https://files.internal/x", "nonsense"]) {
      const { deps, seen } = site({});
      await expect(visitSite(bad, deps)).rejects.toMatchObject({ reason: "unsafe_address" });
      expect(seen).toHaveLength(0);
    }
  });

  it("refuses a public-looking name that points at a private address", async () => {
    const { deps, seen } = site({ "https://www.sneaky-sample.com/": { body: HOME } }, { "www.sneaky-sample.com": ["10.0.0.7"] });
    await expect(visitSite("https://www.sneaky-sample.com/", deps)).rejects.toMatchObject({ reason: "unsafe_address" });
    expect(seen).toHaveLength(0);
    const mixed = site({}, { "www.mixed-sample.com": ["93.184.216.34", "169.254.169.254"] });
    await expect(politeGet("https://www.mixed-sample.com/", { accept: "text/html", maxBytes: 1000, timeoutMs: 1000 }, mixed.deps)).rejects.toMatchObject({ reason: "unsafe_address" });
  });

  it("follows a redirect inside the site, and stops one that leaves it or points somewhere private", async () => {
    const inside = site({ "https://elmrow-sample.com/": { location: "https://www.elmrow-sample.com/" }, "https://www.elmrow-sample.com/": { body: SPECIALS } });
    expect((await visitSite("https://elmrow-sample.com/", inside.deps)).pages).toEqual(["https://www.elmrow-sample.com/"]);
    const away = site({ "https://www.elmrow-sample.com/": { location: "https://other-sample.com/landing" } });
    await expect(visitSite("https://www.elmrow-sample.com/", away.deps)).rejects.toMatchObject({ reason: "left_the_site" });
    const inward = site({ "https://www.elmrow-sample.com/": { location: "https://10.0.0.5/" } });
    await expect(visitSite("https://www.elmrow-sample.com/", inward.deps)).rejects.toBeInstanceOf(SiteVisitError);
    const loop = site({ "https://www.elmrow-sample.com/": { location: "https://www.elmrow-sample.com/" } });
    await expect(visitSite("https://www.elmrow-sample.com/", loop.deps)).rejects.toMatchObject({ reason: "unavailable" });
  });

  it("stops reading a page that is too large", async () => {
    const { deps } = site({ "https://www.elmrow-sample.com/": { body: "x".repeat(5000) } });
    await expect(politeGet("https://www.elmrow-sample.com/", { accept: "text/html", maxBytes: 1000, timeoutMs: 1000 }, deps)).rejects.toMatchObject({ reason: "too_large" });
  });
});

describe("a page that checks its visitors are people", () => {
  const CHECK = `<html><head><title>Just a moment...</title></head><body>Enable JavaScript and cookies to continue</body></html>`;

  it("is told apart from a plain refusal, and is never asked twice or answered", async () => {
    const checked = site({ "https://www.elmrow-sample.com/robots.txt": { status: 403, body: CHECK }, "https://www.elmrow-sample.com/": { status: 403, body: CHECK } });
    await expect(visitSite("https://www.elmrow-sample.com/", checked.deps)).rejects.toMatchObject({ reason: "bot_check" });
    // robots.txt once, the home page once, and nothing after that: no second try, no other page, no other address.
    expect(checked.seen.map((entry) => entry.url)).toEqual(["https://www.elmrow-sample.com/robots.txt", "https://www.elmrow-sample.com/"]);
    expect(checked.seen.every((entry) => entry.agent === SITE_USER_AGENT)).toBe(true);

    const refused = site({ "https://www.elmrow-sample.com/": { status: 403, body: "<html><body>Forbidden</body></html>" } });
    await expect(visitSite("https://www.elmrow-sample.com/", refused.deps)).rejects.toMatchObject({ reason: "unavailable" });
    const gone = site({});
    await expect(visitSite("https://www.elmrow-sample.com/", gone.deps)).rejects.toMatchObject({ reason: "unavailable" });
  });

  it("is recognised by the host's own header or by the words on the refusal, only on a refusal", () => {
    const none = { get: () => null };
    expect(looksLikeBotCheck(403, { get: (name) => (name === "cf-mitigated" ? "challenge" : null) }, "")).toBe(true);
    expect(looksLikeBotCheck(403, none, "<title>Just a moment...</title>")).toBe(true);
    expect(looksLikeBotCheck(429, none, "Please complete the CAPTCHA")).toBe(true);
    expect(looksLikeBotCheck(503, none, "Checking your browser before accessing")).toBe(true);
    expect(looksLikeBotCheck(403, none, "Forbidden")).toBe(false);
    expect(looksLikeBotCheck(404, none, "Just a moment...")).toBe(false);
    // A page that opened is never called a check, whatever it says.
    expect(looksLikeBotCheck(200, none, "Just a moment... our pool is worth the wait")).toBe(false);
  });

  it("has no code that answers, waits out or gets around a check", async () => {
    const { readFileSync } = await import("fs");
    const code = ["server/apartmentsSiteImport.ts", "server/apartmentsSiteParse.ts"].map((file) => readFileSync(file, "utf8")).join("\n");
    for (const banned of [/puppeteer|playwright|selenium|headless/i, /cf_clearance|__cf_bm|set-cookie/i, /["']cookie["']\s*:/i, /Mozilla\/5\.0|Chrome\/\d|Safari\/\d|Googlebot/i, /proxy/i, /archive\.org|webcache|cachedview/i]) expect(code).not.toMatch(banned);
    // One user agent, ours, by name.
    expect(code.match(/"user-agent"\s*:/g)).toHaveLength(1);
  });
});

describe("photos", () => {
  it("takes only real image files of a sensible size", async () => {
    const big = Buffer.alloc(20_000, 1);
    const { deps } = site({
      "https://cdn.sample-photos.com/a.jpg": { type: "image/jpeg", body: big },
      "https://cdn.sample-photos.com/tiny.jpg": { type: "image/jpeg", body: Buffer.alloc(500, 1) },
      "https://cdn.sample-photos.com/page.jpg": { type: "text/html", body: "<html>".repeat(4000) },
      "https://cdn.sample-photos.com/drawing.jpg": { type: "image/svg+xml", body: big },
      "https://cdn.sample-photos.com/plain-download.jpg": { type: "binary/octet-stream", body: big },
    });
    // An image host that labels a picture as a plain download: taken here, and judged as a picture when it is prepared.
    expect((await fetchPhoto({ url: "https://cdn.sample-photos.com/plain-download.jpg", caption: null, kind: "other" }, deps))?.length).toBe(20_000);
    expect(await preparePhoto(big)).toBeNull();
    expect((await fetchPhoto({ url: "https://cdn.sample-photos.com/a.jpg", caption: null, kind: "other" }, deps))?.length).toBe(20_000);
    for (const name of ["tiny.jpg", "page.jpg", "drawing.jpg", "missing.jpg"]) expect(await fetchPhoto({ url: `https://cdn.sample-photos.com/${name}`, caption: null, kind: "other" }, deps)).toBeNull();
    expect(await fetchPhoto({ url: "https://10.0.0.5/a.jpg", caption: null, kind: "other" }, deps)).toBeNull();
  });

  it("keeps the whole picture, shrinks it to 2000 px and drops ones that are too small or the wrong shape", async () => {
    const sharp = (await import("sharp")).default;
    const make = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: { r: 120, g: 140, b: 160 } } }).jpeg().toBuffer();
    const wide = await preparePhoto(await make(3000, 2000));
    expect(wide && [wide.width, wide.height]).toEqual([2000, 1333]);
    const exact = await preparePhoto(await make(1200, 800));
    expect(exact && [exact.width, exact.height]).toEqual([1200, 800]);
    expect(await preparePhoto(await make(600, 400))).toBeNull();
    expect(await preparePhoto(await make(2400, 400))).toBeNull();
    expect(await preparePhoto(Buffer.from("not an image"))).toBeNull();
  });

  it("stores each photo under its community with a stable name", () => {
    const key = photoStorageKey(42, "https://cdn.sample-photos.com/a.jpg");
    expect(key).toMatch(/^apartments\/photos\/42\/[a-f0-9]{24}\.webp$/);
    expect(photoStorageKey(42, "https://cdn.sample-photos.com/a.jpg")).toBe(key);
    expect(photoStorageKey(42, "https://cdn.sample-photos.com/b.jpg")).not.toBe(key);
  });
});

describe("the Refresh button", () => {
  beforeEach(() => resetRefreshes());
  const done: RefreshResult = { ok: true, pages: 3, floorplans: 4, photosAdded: 6, photosKept: 0, special: null, specialChanged: false };

  it("starts one visit per community, reports while it runs and when it ends", async () => {
    let finish: (result: RefreshResult) => void = () => undefined;
    const run = () => new Promise<RefreshResult>((resolve) => { finish = resolve; });
    expect(startRefresh(7, run)).toEqual({ started: true });
    expect(startRefresh(7, run)).toEqual({ started: false, reason: "already_running" });
    expect(refreshState(7)).toEqual({ running: true, result: null });
    finish(done);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refreshState(7)).toEqual({ running: false, result: done });
    expect(refreshState(8)).toEqual({ running: false, result: null });
  });

  it("runs two at once at most, and turns a crash into a plain message", async () => {
    const never = () => new Promise<RefreshResult>(() => undefined);
    for (let id = 1; id <= REFRESH_PARALLEL_MAX; id += 1) expect(startRefresh(id, never)).toEqual({ started: true });
    expect(startRefresh(99, never)).toEqual({ started: false, reason: "busy" });
    resetRefreshes();
    startRefresh(5, async () => { throw new Error("boom"); });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refreshState(5)).toMatchObject({ running: false, result: { ok: false, reason: "unavailable" } });
  });
});

describe("the daily check", () => {
  const ok: RefreshResult = { ok: true, pages: 2, floorplans: 3, photosAdded: 0, photosKept: 4, special: null, specialChanged: false };
  const rows = (n: number) => Array.from({ length: n }, (_, index) => ({ id: index + 1, name: `Community ${index + 1}` }));

  it("reads due communities in order, one at a time, and counts what worked and what did not", async () => {
    const read: number[] = [];
    const result = await runDailySiteBatch({
      due: async () => rows(3), claim: async () => true, wait: async () => undefined, clock: () => 0,
      refresh: async (id) => { read.push(id); return id === 2 ? { ok: false, reason: "blocked_by_robots", message: "no" } : ok; },
    });
    expect(read).toEqual([1, 2, 3]);
    expect(result).toEqual({ checked: 3, ok: 2, failed: [{ name: "Community 2", reason: "blocked_by_robots" }], stoppedForTime: false, waiting: 0 });
  });

  it("stops starting new sites once the time is spent and leaves the rest for the next call", async () => {
    let now = 0;
    const read: number[] = [];
    const result = await runDailySiteBatch({ due: async () => rows(5), claim: async () => true, wait: async () => undefined, clock: () => now, budgetMs: 20_000, refresh: async (id) => { read.push(id); now += 12_000; return ok; } });
    expect(read).toEqual([1, 2]);
    expect(result).toMatchObject({ checked: 2, ok: 2, stoppedForTime: true, waiting: 3 });
  });

  it("never reads a site another call already claimed, and never more than the limit in one call", async () => {
    const read: number[] = [];
    const claimed = await runDailySiteBatch({ due: async () => rows(3), claim: async (id) => id !== 2, wait: async () => undefined, clock: () => 0, refresh: async (id) => { read.push(id); return ok; } });
    expect(read).toEqual([1, 3]);
    expect(claimed).toMatchObject({ checked: 2, ok: 2, waiting: 0 });
    const many = await runDailySiteBatch({ due: async () => rows(DAILY_BATCH_LIMIT + 4), claim: async () => true, wait: async () => undefined, clock: () => 0, refresh: async () => ok });
    expect(many).toMatchObject({ checked: DAILY_BATCH_LIMIT, waiting: 4, stoppedForTime: false });
  });

  it("counts a crash as a failed read and carries on, and does nothing when nothing is due", async () => {
    const result = await runDailySiteBatch({ due: async () => rows(2), claim: async () => true, wait: async () => undefined, clock: () => 0, refresh: async (id) => { if (id === 1) throw new Error("boom"); return ok; } });
    expect(result).toEqual({ checked: 2, ok: 1, failed: [{ name: "Community 1", reason: "unavailable" }], stoppedForTime: false, waiting: 0 });
    expect(await runDailySiteBatch({ due: async () => [], claim: async () => true, refresh: async () => ok })).toEqual({ checked: 0, ok: 0, failed: [], stoppedForTime: false, waiting: 0 });
  });
});
