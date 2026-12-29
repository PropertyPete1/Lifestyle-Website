/**
 * Keyboard rules for an open sheet (the form a renter fills in, a community's details, every sheet in the agent
 * office). While a sheet is open the Tab key stays inside it: without this a keyboard or screen reader user tabs
 * out of the form into the page behind it, which they cannot see (ChatGPT's review of the renter page, Dec 28 2026).
 * Pure: the sheet hands in what it has and does what comes back. No browser call here, so it can be tested.
 */

/** What Tab can land on inside a sheet. Hidden and switched-off things are left out by the sheet itself. */
export const SHEET_FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "[contenteditable=true]",
  "[tabindex]",
].join(",");

/** A thing Tab should skip even though the selector found it: taken out of the tab order, or hidden from readers. */
export function skippedByTab(item: { tabIndex: number; ariaHidden: string | null; visible: boolean }): boolean {
  return item.tabIndex < 0 || item.ariaHidden === "true" || !item.visible;
}

/**
 * Where a Tab press goes.
 * `count`: how many things in the sheet can take focus. `at`: which one has it now (-1: the sheet itself, or
 * something outside it). `back`: Shift was held.
 * Returns the place to move focus to, "sheet" when there is nothing to land on (focus stays on the sheet itself),
 * or null when the browser's own Tab already does the right thing.
 */
export function tabMove(count: number, at: number, back: boolean): number | "sheet" | null {
  if (!Number.isInteger(count) || count <= 0) return "sheet";
  const last = count - 1;
  if (!Number.isInteger(at) || at < 0 || at > last) return back ? last : 0;
  if (!back && at === last) return 0;
  if (back && at === 0) return last;
  return null;
}

/** With one sheet opened over another, only the top one answers the keyboard. */
export function isTopSheet(open: readonly number[], id: number): boolean {
  return open.length > 0 && open[open.length - 1] === id;
}
