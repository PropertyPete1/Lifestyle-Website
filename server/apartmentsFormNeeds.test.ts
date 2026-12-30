import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { afterFormTick, formNeeds } from "../shared/apartmentsFormNeeds";

/** Queue item 26: the request form never ticks a sensitive box again by itself. */
const KEYS = ["brokenLease", "eviction", "felony", "misdemeanor", "foreclosure", "bankruptcy", "lowCredit", "incomeRestricted"] as const;
type Key = (typeof KEYS)[number];
const all = (value: boolean) => Object.fromEntries(KEYS.map((key) => [key, value])) as Record<Key, boolean>;
const ticked = (needs: Record<Key, boolean>) => KEYS.filter((key) => needs[key]);

describe("second-chance boxes on the request form", () => {
  it("opens with the boxes picked as filters, so nobody is asked twice", () => {
    expect(ticked(formNeeds(all(true), []))).toEqual([...KEYS]);
    expect(ticked(formNeeds({ ...all(false), eviction: true }, []))).toEqual(["eviction"]);
    expect(ticked(formNeeds(all(false), []))).toEqual([]);
  });

  it("the case found: all eight picked, unticked in one form, and the next listing's form opens with none ticked", () => {
    let unticked: Key[] = [];
    for (const key of KEYS) unticked = afterFormTick(unticked, key, false);
    // The filters still say all eight; the next form does not.
    expect(ticked(formNeeds(all(true), unticked))).toEqual([]);
  });

  it("only what they unticked stays off, and only their own tick in a form brings a box back", () => {
    let unticked = afterFormTick<Key>([], "felony", false);
    expect(ticked(formNeeds(all(true), unticked))).toEqual(KEYS.filter((key) => key !== "felony"));
    // Unticking twice keeps one entry; ticking it again in a form clears it.
    unticked = afterFormTick(unticked, "felony", false);
    expect(unticked).toEqual(["felony"]);
    unticked = afterFormTick(unticked, "felony", true);
    expect(unticked).toEqual([]);
    expect(ticked(formNeeds(all(true), unticked))).toEqual([...KEYS]);
  });

  it("a box that was never a filter is never ticked for them, and an untick never ticks anything", () => {
    const unticked = afterFormTick<Key>([], "bankruptcy", true);
    expect(ticked(formNeeds(all(false), unticked))).toEqual([]);
    expect(ticked(formNeeds({ ...all(false), eviction: true }, ["eviction"]))).toEqual([]);
  });

  it("the renter's page opens every form through this rule and keeps nothing in the browser's storage", () => {
    const page = readFileSync(new URL("../client/src/pages/Apartments.tsx", import.meta.url), "utf8");
    expect(page).toContain("needs={formNeeds(needs, untickedNeeds)}");
    expect(page).toContain("afterFormTick(current, key, checked)");
    // The form is not handed the raw filter picks anywhere.
    expect(page).not.toMatch(/<InquireSheet[^>]*needs=\{needs\}/);
    const rule = readFileSync(new URL("../shared/apartmentsFormNeeds.ts", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rule).not.toMatch(/localStorage|sessionStorage|document\.cookie|fetch\(/);
  });
});
