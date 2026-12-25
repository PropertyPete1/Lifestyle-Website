import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { useOffice } from "@/components/apartments/officeApi";
import { lastFour, onEnter, peopleForTyped, personLine, splitTyped, suggestFor, type SuggestPerson } from "@shared/clientSuggest";

/**
 * The client name box.
 *
 * Dec 21, 2026, Peter: "typing in J and then they type in A" and the client shows. A locator finds their own
 * Follow Up Boss contacts; a team lead finds anyone's. Typing a new name works too.
 *
 * Dec 23, 2026, Peter (voice): the best match shows as a faint suggestion only; nothing is filled in until Enter;
 * with several people of the same name it must never fill the wrong one. So: the rest of the name shows faint
 * after what is typed, Enter (or a tap on the list) fills name, phone and email, and when two matches share a
 * name Enter waits and the list tells them apart by the last four of the phone. Typing those digits after the
 * name ("jane doe 1234") singles one out. Tab and clicking away never fill anything.
 */
export type PickedClient = { id: string | null; name: string; email: string; phone: string };

export type ClientSearch = { people: SuggestPerson[]; note: string | null; failed: boolean };
type Search = ClientSearch;

/**
 * The box itself, with the search handed in, so Builder Deals can use the same box with its own search.
 * `compact` is for a one-line form (Builder Deals' agent bar): the label is for screen readers only and the hint
 * sits at the top of the list instead of under the box, so the row keeps its height.
 */
export function ClientNameBox({ value, onChange, search, onTerm, idPrefix = "client", required = true, label = "Client name", compact = false, placeholder = "Start typing a name", maxLength, inputClassName = "relative min-h-12 text-base", className = "relative" }: {
  value: PickedClient; onChange: (client: PickedClient) => void; search: Search; onTerm: (term: string) => void; idPrefix?: string; required?: boolean; label?: string;
  compact?: boolean; placeholder?: string; maxLength?: number; inputClassName?: string; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const [choose, setChoose] = useState(false);
  const blurTimer = useRef<number | null>(null);
  const typedName = splitTyped(value.name).name;
  /* Digits typed after the name pick one of several same-name people; the faint text then names who that is. */
  const typedDigits = splitTyped(value.name).digits;
  useEffect(() => {
    const timer = window.setTimeout(() => onTerm(typedName.trim()), 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typedName]);
  useEffect(() => () => { if (blurTimer.current) window.clearTimeout(blurTimer.current); }, []);

  const people = value.id ? [] : search.people;
  const searching = open && !value.id && typedName.trim().length >= 2;
  const suggestion = searching ? suggestFor(value.name, people) : null;
  const highlighted = active !== null ? people[active] ?? null : null;
  const fill = (person: SuggestPerson) => { onChange({ id: person.id, name: person.name, email: person.email ?? "", phone: person.phone ?? "" }); setOpen(false); setActive(null); setChoose(false); };
  const listId = `${idPrefix}-matches`;
  const showList = searching && (people.length > 0 || Boolean(search.note) || search.failed);
  const hint = choose
    ? <p className="text-xs font-medium text-foreground" role="alert" data-client-choose="true">More than one person has this name, so nothing was filled in. Pick the right one below by the last 4 of the phone.</p>
    : suggestion && active === null
      ? <p className="text-xs text-muted-foreground" data-client-hint={suggestion.needsChoice ? "choose" : "enter"}>{suggestion.needsChoice ? "More than one person has this name. Pick the right one below, or type the last 4 of their phone." : "Press Enter to fill this client in. Keep typing for someone else."}</p>
      : null;

  return <div className={className} data-client-name-box="true">
    <Label htmlFor={`${idPrefix}-name`} className={compact ? "sr-only" : undefined}>{label}</Label>
    <div className={`relative rounded-md ${compact ? "bg-background" : "mt-1 bg-card"}`}>
      {suggestion && active === null && <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre border border-transparent px-3 text-base md:text-sm" data-client-ghost={`${suggestion.ghost}${suggestion.tag ? ` · ${suggestion.tag}` : ""}`}>
        <span className="invisible">{value.name}</span><span className="text-muted-foreground/70">{typedDigits ? `  ·  ${suggestion.person.name}` : suggestion.ghost}{suggestion.tag ? `  ·  ${suggestion.tag}` : ""}</span>
      </div>}
      <Input id={`${idPrefix}-name`} required={required} autoComplete="off" spellCheck={false} value={value.name} placeholder={placeholder} maxLength={maxLength} className={inputClassName}
        role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="both" aria-activedescendant={highlighted ? `${listId}-${highlighted.id}` : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => { blurTimer.current = window.setTimeout(() => { setOpen(false); setActive(null); setChoose(false); }, 150); }}
        onChange={(event) => { setOpen(true); setActive(null); setChoose(false); onChange({ ...value, id: null, name: event.target.value }); }}
        onKeyDown={(event) => {
          if (!searching) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!people.length) return;
            event.preventDefault();
            setActive((current) => event.key === "ArrowDown" ? (current === null ? 0 : (current + 1) % people.length) : current === null ? people.length - 1 : (current - 1 + people.length) % people.length);
          } else if (event.key === "Escape") {
            setOpen(false); setActive(null); setChoose(false);
          } else if (event.key === "Enter") {
            const result = onEnter(value.name, people, highlighted);
            if (result.kind === "nothing") return; // a new name: Enter does what it does in the form around it
            event.preventDefault();
            if (result.kind === "fill") fill(result.person); else setChoose(true);
          }
        }} />
    </div>
    {!compact && hint && <div className="mt-1">{hint}</div>}
    {showList && <ul id={listId} role="listbox" className={`absolute left-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-card shadow-lg ${compact ? "w-[min(22rem,calc(100vw-2.5rem))] sm:right-0 sm:w-auto" : "right-0"}`} data-client-matches={people.length}>
      {compact && hint && <li role="presentation" className="border-b border-border px-4 py-2">{hint}</li>}
      {people.map((person, index) => <li key={person.id}>
        <button type="button" id={`${listId}-${person.id}`} role="option" aria-selected={active === index} className={`flex min-h-12 w-full flex-col items-start px-4 py-2 text-left hover:bg-secondary ${active === index ? "bg-secondary" : ""}`} onMouseDown={(event) => event.preventDefault()} onClick={() => fill(person)}>
          <span className="text-base font-medium text-foreground">{person.name}</span>
          <span className="text-xs text-muted-foreground">{personLine(person, people)}</span>
        </button>
      </li>)}
      {people.length === 0 && (search.note || search.failed) && <li className="px-4 py-3 text-sm text-muted-foreground">{search.note ?? "Client search is unavailable. Type the client's details in."}</li>}
    </ul>}
    {value.id && !compact && <p className="mt-1 text-xs text-gold" data-client-linked="true">From Follow Up Boss{lastFour(value.phone) ? ` · phone ends ${lastFour(value.phone)}` : ""}</p>}
  </div>;
}

export function ClientPicker({ value, onChange, idPrefix = "client", required = true }: { value: PickedClient; onChange: (client: PickedClient) => void; idPrefix?: string; required?: boolean }) {
  const { api } = useOffice();
  const [term, setTerm] = useState("");
  const search = api.searchClients.useQuery({ query: term }, { enabled: term.length >= 2 && !value.id, staleTime: 30_000, retry: false, placeholderData: (previous) => previous });
  const { people, fresh } = value.id ? { people: [], fresh: false } : peopleForTyped(value.name, term, search.data?.people, search.isPlaceholderData || search.isFetching);
  return <div className="space-y-3" data-client-picker="true">
    <ClientNameBox value={value} onChange={onChange} idPrefix={idPrefix} required={required} onTerm={setTerm} search={{ people, note: fresh ? search.data?.note ?? null : null, failed: fresh && search.isError }} />
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div><Label htmlFor={`${idPrefix}-phone`}>Client mobile</Label><Input id={`${idPrefix}-phone`} type="tel" inputMode="tel" value={value.phone} onChange={(event) => onChange({ ...value, phone: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
      <div><Label htmlFor={`${idPrefix}-email`}>Client email</Label><Input id={`${idPrefix}-email`} type="email" inputMode="email" value={value.email} onChange={(event) => onChange({ ...value, email: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
    </div>
  </div>;
}
