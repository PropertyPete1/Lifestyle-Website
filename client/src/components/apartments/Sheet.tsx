import { useEffect } from "react";
import { X } from "lucide-react";

/** The bottom sheet used across the apartments pages: full width on a phone, a centered dialog on a desktop. */
export function Sheet({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", close); document.body.style.overflow = ""; };
  }, [onClose]);
  return <div className="fixed inset-0 z-[95] flex items-end bg-black/70 sm:items-center sm:justify-center sm:p-4" onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()} className={`deals-light flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-background sm:rounded-2xl ${wide ? "sm:max-w-3xl" : "sm:max-w-lg"}`}>
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h2 className="min-w-0 break-words font-serif text-xl font-semibold text-foreground">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary"><X className="h-5 w-5" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
    </section>
  </div>;
}
