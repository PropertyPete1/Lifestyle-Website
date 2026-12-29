import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SHEET_FOCUSABLE, isTopSheet, skippedByTab, tabMove } from "../shared/sheetFocus";

describe("keyboard focus stays inside an open sheet", () => {
  it("Tab on the last thing goes to the first, Shift+Tab on the first goes to the last", () => {
    expect(tabMove(5, 4, false)).toBe(0);
    expect(tabMove(5, 0, true)).toBe(4);
  });

  it("in the middle the browser's own Tab is left alone", () => {
    for (let at = 0; at < 4; at++) expect(tabMove(5, at, false)).toBeNull();
    for (let at = 1; at < 5; at++) expect(tabMove(5, at, true)).toBeNull();
  });

  it("from the sheet itself, or from anywhere outside it, Tab comes into the sheet", () => {
    expect(tabMove(5, -1, false)).toBe(0);
    expect(tabMove(5, -1, true)).toBe(4);
    expect(tabMove(5, 99, false)).toBe(0);
    expect(tabMove(5, Number.NaN, true)).toBe(4);
  });

  it("with one thing to land on, Tab stays on it either way", () => {
    expect(tabMove(1, 0, false)).toBe(0);
    expect(tabMove(1, 0, true)).toBe(0);
  });

  it("with nothing to land on, focus stays on the sheet and never leaves", () => {
    expect(tabMove(0, -1, false)).toBe("sheet");
    expect(tabMove(0, -1, true)).toBe("sheet");
    expect(tabMove(-3, 0, false)).toBe("sheet");
    expect(tabMove(Number.NaN, 0, false)).toBe("sheet");
  });

  it("never answers with a place that is not in the sheet", () => {
    for (let count = 0; count <= 6; count++) for (let at = -2; at <= 7; at++) for (const back of [false, true]) {
      const to = tabMove(count, at, back);
      if (typeof to === "number") { expect(to).toBeGreaterThanOrEqual(0); expect(to).toBeLessThan(count); }
    }
  });

  it("skips what is out of the tab order, hidden from readers, or not on screen (the box people leave empty)", () => {
    expect(skippedByTab({ tabIndex: 0, ariaHidden: null, visible: true })).toBe(false);
    expect(skippedByTab({ tabIndex: -1, ariaHidden: null, visible: true })).toBe(true);
    expect(skippedByTab({ tabIndex: 0, ariaHidden: "true", visible: true })).toBe(true);
    expect(skippedByTab({ tabIndex: 0, ariaHidden: null, visible: false })).toBe(true);
  });

  it("finds links, buttons, boxes, lists and text areas, and leaves switched-off ones out", () => {
    for (const part of ["a[href]", "button:not([disabled])", "input:not([disabled])", "select:not([disabled])", "textarea:not([disabled])"]) expect(SHEET_FOCUSABLE).toContain(part);
    expect(SHEET_FOCUSABLE).toContain(":not([type=hidden])");
  });

  it("only the top sheet answers the keyboard", () => {
    expect(isTopSheet([1, 2], 2)).toBe(true);
    expect(isTopSheet([1, 2], 1)).toBe(false);
    expect(isTopSheet([], 1)).toBe(false);
  });
});

describe("the sheet uses the rules", () => {
  const source = readFileSync(path.resolve(import.meta.dirname, "../client/src/components/apartments/Sheet.tsx"), "utf8");

  it("is a labelled dialog that can take focus itself", () => {
    expect(source).toContain('role="dialog"');
    expect(source).toContain('aria-modal="true"');
    expect(source).toContain("aria-label={title}");
    expect(source).toContain("tabIndex={-1}");
  });

  it("keeps Tab inside, closes on Escape, and only when it is the top sheet", () => {
    expect(source).toContain("tabMove(");
    expect(source).toContain("isTopSheet(openSheets, id)");
    expect(source).toContain('event.key === "Escape"');
  });

  it("puts focus back on what opened it, only when that is still on the page", () => {
    expect(source).toMatch(/opener && opener\.isConnected\) opener\.focus/);
  });

  it("moves focus onto the sheet, not into a box (a phone's keyboard must not jump up)", () => {
    expect(source).toContain("box.current.focus({ preventScroll: true })");
    expect(source).not.toMatch(/stops\[0\]\.focus\(\)/);
  });
});
