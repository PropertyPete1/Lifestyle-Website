import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  licenseLine, licenseNeedsOwner, licenseRecheckChange, licenseRecheckDue, licenseRefusal, licenseRowFrom, licenseVerdict, licenseVerified, matchLicenseName, nameTokens, trecDay, trecStatusKind,
  type LicenseState, type TrecRecord,
} from "../shared/apartmentsLicense";
import { fetchTrecRecords, makeLicenseChecker, recheckLicense, trecQueryUrl, TREC_DATASET_URL } from "./apartmentsLicense";

/* Made-up people and made-up license numbers only. No test here reaches the state's site: every answer is handed in. */
const TODAY = "2026-12-24";
const NOW = new Date("2026-12-24T18:00:00Z");
const record = (over: Partial<TrecRecord> = {}): TrecRecord => ({ license_type: "Sales Agent", license_number: "712345-SA", full_name: "JOANNA MARIE RIVERS", first_name: "JOANNA", middle_name: "MARIE", last_name: "RIVERS", suffix: "", status: "Active", license_expiration_date: "01/31/2028", ...over });
const company = (): TrecRecord => ({ license_type: "Broker Company", license_number: "712345-BB", full_name: "RIVERS REALTY LLC", first_name: "", last_name: "", status: "Active", license_expiration_date: "12/31/2028" });

describe("reading a name", () => {
  it("drops capitals, accents, punctuation and a suffix", () => {
    expect(nameTokens("  José  O'Neil-Smith, Jr. ")).toEqual(["JOSE", "O", "NEIL", "SMITH"]);
    expect(nameTokens(null)).toEqual([]);
  });

  it("same: first and last name equal; a middle name and a suffix do not count", () => {
    expect(matchLicenseName("Joanna Rivers", record())).toBe("same");
    expect(matchLicenseName("joanna m. rivers jr", record())).toBe("same");
    expect(matchLicenseName("Ana De La Cruz", record({ first_name: "ANA", last_name: "DE LA CRUZ", full_name: "ANA DE LA CRUZ" }))).toBe("same");
    // The split names are sometimes blank: the full name is read instead.
    expect(matchLicenseName("Joanna Rivers", { first_name: "", last_name: "", full_name: "JOANNA MARIE RIVERS" })).toBe("same");
  });

  it("close: a short first name, or one half of a two-part last name. Never treated as the same", () => {
    expect(matchLicenseName("Jo Rivers", record())).toBe("close");
    expect(matchLicenseName("J Rivers", record())).toBe("close");
    expect(matchLicenseName("Joanna Smith", record({ last_name: "RIVERS SMITH", full_name: "JOANNA RIVERS SMITH" }))).toBe("close");
  });

  it("different: another person, or one word only", () => {
    expect(matchLicenseName("Sam Rivers", record())).toBe("different");
    expect(matchLicenseName("Joanna Stone", record())).toBe("different");
    expect(matchLicenseName("Rivers", record())).toBe("different");
    expect(matchLicenseName("", record())).toBe("different");
  });
});

describe("the state's words", () => {
  it("sorts every status into active, not active, probation or unknown", () => {
    expect(["Active", "Current and Active"].map(trecStatusKind)).toEqual(["active", "active"]);
    expect(["Inactive", "Expired more than 6 months", "Expired less than 6 months", "Revoked", "Suspended", "Relinquished", "Deceased", "Probation - Inactive"].map(trecStatusKind)).toEqual(Array(8).fill("inactive"));
    expect(trecStatusKind("Probation - Active")).toBe("probation");
    expect([undefined, "", "Pending review"].map(trecStatusKind)).toEqual(["unknown", "unknown", "unknown"]);
  });

  it("reads the state's dates", () => {
    expect([trecDay("01/31/2028"), trecDay("1/5/2028"), trecDay("20280131"), trecDay("2028-01-31T00:00:00"), trecDay(""), trecDay("soon")]).toEqual(["2028-01-31", "2028-01-05", "2028-01-31", "2028-01-31", null, null]);
  });
});

describe("what the records mean for a sign-up", () => {
  it("active, a person, the same name: goes ahead", () => {
    expect(licenseVerdict("712345", "Joanna Rivers", [record()], TODAY)).toEqual({ kind: "active", holderName: "JOANNA MARIE RIVERS", expiresOn: "2028-01-31", statusWords: "Active" });
  });

  it("not on file", () => {
    expect(licenseVerdict("712345", "Joanna Rivers", [], TODAY)).toEqual({ kind: "not_found" });
    // A longer number that only starts with the same digits is someone else's.
    expect(licenseVerdict("71234", "Joanna Rivers", [record()], TODAY)).toEqual({ kind: "not_found" });
  });

  it("not active, in the state's own words, whatever the name", () => {
    for (const status of ["Inactive", "Expired more than 6 months", "Suspended", "Revoked"]) {
      expect(licenseVerdict("712345", "Joanna Rivers", [record({ status })], TODAY)).toMatchObject({ kind: "inactive", statusWords: status });
      expect(licenseVerdict("712345", "Somebody Else", [record({ status })], TODAY)).toMatchObject({ kind: "inactive" });
    }
  });

  it("a company's license is not a person's", () => {
    expect(licenseVerdict("712345", "Joanna Rivers", [company()], TODAY)).toEqual({ kind: "company", holderName: "RIVERS REALTY LLC" });
  });

  it("on file twice (agent, then broker): the active record counts", () => {
    const both = [record({ license_number: "712345-SA", status: "Inactive" }), record({ license_number: "712345-B", license_type: "Broker Individual", status: "Active" })];
    expect(licenseVerdict("712345", "Joanna Rivers", both, TODAY).kind).toBe("active");
  });

  it("goes to the owner when a machine cannot settle it", () => {
    expect(licenseVerdict("712345", "Joanna Rivers", null, TODAY)).toMatchObject({ kind: "review", why: "source_down" });
    expect(licenseVerdict("712345", "Jo Rivers", [record()], TODAY)).toMatchObject({ kind: "review", why: "name_close", holderName: "JOANNA MARIE RIVERS" });
    expect(licenseVerdict("712345", "Sam Stone", [record()], TODAY)).toMatchObject({ kind: "review", why: "name_different" });
    expect(licenseVerdict("712345", "Joanna Rivers", [record({ status: "Probation - Active" })], TODAY)).toMatchObject({ kind: "review", why: "probation" });
    expect(licenseVerdict("712345", "Joanna Rivers", [record({ status: "Pending" })], TODAY)).toMatchObject({ kind: "review", why: "unknown_status" });
    expect(licenseVerdict("712345", "Joanna Rivers", [record({ license_expiration_date: "11/30/2026" })], TODAY)).toMatchObject({ kind: "review", why: "past_expiration" });
  });

  it("only a refusal stops a sign-up; a review does not", () => {
    expect(licenseRefusal("712345", { kind: "active", holderName: "X", expiresOn: null, statusWords: "Active" })).toBeNull();
    expect(licenseRefusal("712345", { kind: "review", why: "source_down", holderName: null, expiresOn: null, statusWords: null })).toBeNull();
    expect(licenseRefusal("712345", { kind: "not_found" })).toContain("712345");
  });
});

describe("what goes on the account", () => {
  const states: LicenseState[] = ["unchecked", "active", "review", "approved", "declined", "inactive"];
  it("only the state's yes or Peter's yes counts as verified", () => {
    expect(states.map((licenseState) => licenseVerified({ licenseState }))).toEqual([false, true, false, true, false, false]);
    expect(licenseVerified({ licenseState: null })).toBe(false);
    expect(states.map((licenseState) => licenseNeedsOwner({ licenseState }))).toEqual([true, false, true, false, false, true]);
  });

  it("says where it stands in one plain line, for every state", () => {
    for (const licenseState of states) expect(licenseLine({ licenseState, licenseNumber: "712345" })).toContain("712345");
    expect(licenseLine({ licenseState: "inactive", licenseNumber: "712345" })).toMatch(/not active/);
    expect(licenseLine({ licenseState: "review", licenseNumber: null })).toMatch(/confirming license by hand/);
  });

  it("writes what the records said for Peter's list", () => {
    const row = licenseRowFrom({ kind: "review", why: "name_close", holderName: "JOANNA MARIE RIVERS", expiresOn: "2028-01-31", statusWords: "Active" }, NOW);
    expect(row).toMatchObject({ licenseState: "review", licenseCheckedAt: NOW, licenseHolderName: "JOANNA MARIE RIVERS", licenseExpiresOn: "2028-01-31" });
    expect(row.licenseNote).toBe("The name is close to the one on the license, but not the same. On the license: JOANNA MARIE RIVERS. Status: Active. Expires 2028-01-31.");
    expect(licenseRowFrom({ kind: "not_found" }, NOW)).toMatchObject({ licenseState: "inactive", licenseNote: "The number is not in the state's records." });
  });
});

describe("looking again", () => {
  const days = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);
  const base = { licenseState: "active" as LicenseState, licenseCheckedAt: days(1), status: "trialing", trialStartedAt: days(1) };

  it("is due when never checked, after a month, and when the trial has turned into a paid month", () => {
    expect(licenseRecheckDue(base, NOW, 7)).toBe(false);
    expect(licenseRecheckDue({ ...base, licenseCheckedAt: null }, NOW, 7)).toBe(true);
    expect(licenseRecheckDue({ ...base, licenseCheckedAt: days(30) }, NOW, 7)).toBe(true);
    expect(licenseRecheckDue({ ...base, licenseCheckedAt: days(29) }, NOW, 7)).toBe(false);
    // Checked at sign-up 8 days ago, the trial ended yesterday and the first month is paid: look again.
    expect(licenseRecheckDue({ licenseState: "active", licenseCheckedAt: days(8), status: "active", trialStartedAt: days(8) }, NOW, 7)).toBe(true);
    // Looked at since the trial ended: not again until the month is up.
    expect(licenseRecheckDue({ licenseState: "active", licenseCheckedAt: days(0.5), status: "active", trialStartedAt: days(8) }, NOW, 7)).toBe(false);
    // Still in the trial.
    expect(licenseRecheckDue({ licenseState: "active", licenseCheckedAt: days(3), status: "trialing", trialStartedAt: days(3) }, NOW, 7)).toBe(false);
  });

  it("a waiting account is looked up again after an hour; a declined one never", () => {
    expect(licenseRecheckDue({ ...base, licenseState: "review", licenseCheckedAt: days(0.1) }, NOW, 7)).toBe(true);
    expect(licenseRecheckDue({ ...base, licenseState: "review", licenseCheckedAt: new Date(NOW.getTime() - 10 * 60_000) }, NOW, 7)).toBe(false);
    expect(licenseRecheckDue({ ...base, licenseState: "inactive", licenseCheckedAt: days(1) }, NOW, 7)).toBe(true);
    expect(licenseRecheckDue({ ...base, licenseState: "declined", licenseCheckedAt: null }, NOW, 7)).toBe(false);
  });

  it("a license that went inactive shuts a cleared account, even one Peter approved", () => {
    const gone = { kind: "inactive" as const, holderName: "JOANNA RIVERS", expiresOn: "2026-11-30", statusWords: "Expired less than 6 months" };
    for (const licenseState of ["active", "approved"] as const) expect(licenseRecheckChange({ licenseState }, gone, NOW)).toMatchObject({ licenseState: "inactive", licenseCheckedAt: NOW });
    expect(licenseRecheckChange({ licenseState: "approved" }, { kind: "not_found" }, NOW)).toMatchObject({ licenseState: "inactive" });
  });

  it("records that cannot be reached change nothing", () => {
    for (const licenseState of ["active", "approved", "review", "inactive"] as const) expect(licenseRecheckChange({ licenseState }, { kind: "review", why: "source_down", holderName: null, expiresOn: null, statusWords: null }, NOW)).toBeNull();
  });

  it("a clean yes clears a waiting account; Peter's OK on a name stands; a name that stops matching on a state-cleared account goes to him", () => {
    expect(licenseRecheckChange({ licenseState: "review" }, { kind: "active", holderName: "JOANNA RIVERS", expiresOn: null, statusWords: "Active" }, NOW)).toMatchObject({ licenseState: "active" });
    const close = { kind: "review" as const, why: "name_close" as const, holderName: "JOANNA RIVERS", expiresOn: null, statusWords: "Active" };
    expect(licenseRecheckChange({ licenseState: "approved" }, close, NOW)).toEqual({ licenseCheckedAt: NOW });
    expect(licenseRecheckChange({ licenseState: "active" }, close, NOW)).toMatchObject({ licenseState: "review" });
    expect(licenseRecheckChange({ licenseState: "approved" }, { ...close, why: "probation" }, NOW)).toMatchObject({ licenseState: "review" });
  });

  it("saves what a second look found, and sends an account with no number to Peter", async () => {
    const saved: Array<[number, Record<string, unknown>]> = [];
    const store = { update: async (id: number, change: Record<string, unknown>) => { saved.push([id, change]); } };
    const gone = async () => ({ kind: "inactive" as const, holderName: "JOANNA RIVERS", expiresOn: null, statusWords: "Inactive" });
    expect(await recheckLicense({ check: gone, store, now: () => NOW }, { id: 4, name: "Joanna Rivers", licenseNumber: "712345", licenseState: "active" })).toBe("inactive");
    expect(saved[0]).toMatchObject([4, { licenseState: "inactive", licenseCheckedAt: NOW }]);
    expect(await recheckLicense({ check: gone, store, now: () => NOW }, { id: 5, name: "No Number", licenseNumber: null, licenseState: "unchecked" })).toBe("review");
    const down = async () => ({ kind: "review" as const, why: "source_down" as const, holderName: null, expiresOn: null, statusWords: null });
    saved.length = 0;
    expect(await recheckLicense({ check: down, store, now: () => NOW }, { id: 6, name: "Joanna Rivers", licenseNumber: "712345", licenseState: "active" })).toBe("active");
    expect(saved).toEqual([]);
    // Never checked and the records are down: it waits on Peter's list and is tried again (no check day is written).
    expect(await recheckLicense({ check: down, store, now: () => NOW }, { id: 7, name: "Joanna Rivers", licenseNumber: "712345", licenseState: "unchecked" })).toBe("review");
    expect(saved[0][1]).not.toHaveProperty("licenseCheckedAt");
  });
});

describe("asking the state's public records", () => {
  it("asks only for one number, as digits, on the state's open data site", () => {
    const url = new URL(trecQueryUrl("712345")!);
    expect(`${url.origin}${url.pathname}`).toBe(TREC_DATASET_URL);
    expect(url.hostname).toBe("data.texas.gov");
    expect(url.searchParams.get("$where")).toBe("starts_with(license_number, '712345-') OR license_number = '712345'");
    // Whatever is typed, only its digits ever reach the address.
    expect(new URL(trecQueryUrl("71' OR 1=1 --")!).searchParams.get("$where")).toBe("starts_with(license_number, '7111-') OR license_number = '7111'");
    expect(trecQueryUrl("12")).toBeNull();
  });

  it("sends no key, no cookie and nothing about the person", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetcher = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify([record()]), { status: 200 }); }) as unknown as typeof fetch;
    expect(await fetchTrecRecords("712345", fetcher)).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].init?.method ?? "GET").toBe("GET");
    expect(Object.keys(calls[0].init?.headers ?? {})).toEqual(["Accept"]);
    expect(calls[0].url).not.toMatch(/rivers|joanna/i);
  });

  it("an error, a timeout or an odd answer is 'could not be reached', never 'not on file'", async () => {
    const answer = (response: () => Promise<Response>) => fetchTrecRecords("712345", (async () => response()) as unknown as typeof fetch);
    expect(await answer(async () => new Response("no", { status: 503 }))).toBeNull();
    expect(await answer(async () => { throw new Error("down"); })).toBeNull();
    expect(await answer(async () => new Response(JSON.stringify({ error: true }), { status: 200 }))).toBeNull();
    expect(await answer(async () => new Response("[]", { status: 200 }))).toEqual([]);
  });

  it("keeps an answer so the same number is not asked twice, and asks again soon after a failure", async () => {
    let calls = 0;
    let fail = false;
    let now = NOW;
    const fetcher = (async () => { calls += 1; return fail ? new Response("", { status: 500 }) : new Response(JSON.stringify([record()]), { status: 200 }); }) as unknown as typeof fetch;
    const check = makeLicenseChecker({ fetcher, now: () => now });
    expect((await check("712345", "Joanna Rivers")).kind).toBe("active");
    expect((await check("# 712345", "Jo Rivers")).kind).toBe("review");
    expect(calls).toBe(1);
    now = new Date(NOW.getTime() + 7 * 60 * 60 * 1000);
    fail = true;
    expect(await check("712345", "Joanna Rivers")).toMatchObject({ kind: "review", why: "source_down" });
    expect(calls).toBe(2);
    await check("712345", "Joanna Rivers");
    expect(calls).toBe(2);
    now = new Date(now.getTime() + 2 * 60 * 1000);
    fail = false;
    expect((await check("712345", "Joanna Rivers")).kind).toBe("active");
    expect(calls).toBe(3);
  });
});

describe("where the check is wired in", () => {
  const routes = readFileSync(new URL("./apartmentsSubscriberRouter.ts", import.meta.url), "utf8");
  it("checkout is refused before any payment page opens when the license is not verified", () => {
    const checkout = routes.slice(routes.indexOf("startCheckout:"), routes.indexOf("billingPortal:"));
    expect(checkout.indexOf("licenseVerified(row)")).toBeGreaterThan(-1);
    expect(checkout.indexOf("licenseVerified(row)")).toBeLessThan(checkout.indexOf("openCheckout("));
  });
  it("only the owner's routes can approve a license", () => {
    expect(routes).not.toMatch(/licenseDecision|decideLicense/);
    const team = readFileSync(new URL("./apartmentsRouter.ts", import.meta.url), "utf8");
    expect(team).toMatch(/decideLicense: adminProcedure/);
    expect(team).toMatch(/licenseQueue: adminProcedure/);
  });
});
