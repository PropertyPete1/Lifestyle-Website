import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";

/**
 * The client type-ahead (Dec 21, 2026, Peter: "typing in J and then they type
 * in A" and the client fills in). A locator finds their own Follow Up Boss
 * contacts; a team lead finds anyone's. Picking one fills name, email and
 * phone; typing a new name works too.
 */
export type PickedClient = { id: string | null; name: string; email: string; phone: string };

export function ClientPicker({ value, onChange, idPrefix = "client", required = true }: { value: PickedClient; onChange: (client: PickedClient) => void; idPrefix?: string; required?: boolean }) {
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(value.name.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [value.name]);
  const search = trpc.apartments.locator.searchClients.useQuery({ query: term }, { enabled: open && term.length >= 2 && !value.id, staleTime: 30_000, retry: false });
  const people = search.data?.people ?? [];
  return <div className="space-y-3" data-client-picker="true">
    <div className="relative">
      <Label htmlFor={`${idPrefix}-name`}>Client name</Label>
      <Input id={`${idPrefix}-name`} required={required} autoComplete="off" value={value.name} placeholder="Start typing a name" className="mt-1 min-h-12 text-base"
        onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onChange={(event) => onChange({ ...value, id: null, name: event.target.value })} />
      {open && term.length >= 2 && !value.id && (people.length > 0 || search.data?.note || search.isError) && <ul role="listbox" className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-card shadow-lg" data-client-matches={people.length}>
        {people.map((person) => <li key={person.id}>
          <button type="button" role="option" aria-selected="false" className="flex min-h-12 w-full flex-col items-start px-4 py-2 text-left hover:bg-secondary" onMouseDown={(event) => event.preventDefault()}
            onClick={() => { onChange({ id: person.id, name: person.name, email: person.email ?? "", phone: person.phone ?? "" }); setOpen(false); }}>
            <span className="text-base font-medium text-foreground">{person.name}</span>
            <span className="text-xs text-muted-foreground">{[person.phone, person.email].filter(Boolean).join(" · ") || "No phone or email on file"}</span>
          </button>
        </li>)}
        {people.length === 0 && (search.data?.note || search.isError) && <li className="px-4 py-3 text-sm text-muted-foreground">{search.data?.note ?? "Client search is unavailable. Type the client's details in."}</li>}
      </ul>}
      {value.id && <p className="mt-1 text-xs text-gold" data-client-linked="true">From Follow Up Boss</p>}
    </div>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div><Label htmlFor={`${idPrefix}-phone`}>Client mobile</Label><Input id={`${idPrefix}-phone`} type="tel" inputMode="tel" value={value.phone} onChange={(event) => onChange({ ...value, phone: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
      <div><Label htmlFor={`${idPrefix}-email`}>Client email</Label><Input id={`${idPrefix}-email`} type="email" inputMode="email" value={value.email} onChange={(event) => onChange({ ...value, email: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
    </div>
  </div>;
}
