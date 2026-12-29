import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { SHEET_FOCUSABLE, isTopSheet, skippedByTab, tabMove } from "@shared/sheetFocus";

/** Every sheet open right now, oldest first. Only the last one answers Escape and Tab. */
const openSheets: number[] = [];
let nextSheetId = 1;

/** What Tab can land on inside this sheet, in page order. */
function tabStops(box: HTMLElement): HTMLElement[] {
  return Array.from(box.querySelectorAll<HTMLElement>(SHEET_FOCUSABLE)).filter((item) => !skippedByTab({
    tabIndex: item.tabIndex, ariaHidden: item.getAttribute("aria-hidden"), visible: item.getClientRects().length > 0,
  }));
}

/**
 * The bottom sheet used across the apartments pages: full width on a phone, a centered dialog on a desktop.
 * Keyboard: opening it moves focus onto the sheet (not into a box, so a phone's keyboard does not jump up), Tab
 * and Shift+Tab go round inside it and never out to the page behind, Escape closes the top sheet only, and
 * closing it puts focus back on what opened it when that is still on the page.
 */
export function Sheet({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const box = useRef<HTMLElement | null>(null);
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => {
    const id = nextSheetId++;
    openSheets.push(id);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (box.current && !box.current.contains(document.activeElement)) box.current.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (!isTopSheet(openSheets, id)) return;
      if (event.key === "Escape") { closeNow.current(); return; }
      if (event.key !== "Tab" || !box.current) return;
      const stops = tabStops(box.current);
      const to = tabMove(stops.length, stops.indexOf(document.activeElement as HTMLElement), event.shiftKey);
      if (to === null) return;
      event.preventDefault();
      (to === "sheet" ? box.current : stops[to]).focus();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const at = openSheets.indexOf(id);
      if (at >= 0) openSheets.splice(at, 1);
      document.body.style.overflow = openSheets.length ? "hidden" : before === "hidden" ? "" : before;
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return <div className="fixed inset-0 z-[95] flex items-end bg-black/70 sm:items-center sm:justify-center sm:p-4" onClick={onClose}>
    <section ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()} className={`deals-light flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-background outline-none sm:rounded-2xl ${wide ? "sm:max-w-3xl" : "sm:max-w-lg"}`}>
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h2 className="min-w-0 break-words font-serif text-xl font-semibold text-foreground">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary"><X className="h-5 w-5" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
    </section>
  </div>;
}
