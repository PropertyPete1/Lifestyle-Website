import { ArrowDown, ArrowUp, BellRing, CalendarClock, ClipboardList, Heart, Inbox, Pencil, TriangleAlert, Truck, Users, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useOffice } from "@/components/apartments/officeApi";
import type { LocatorApartment } from "@shared/apartments";
import { gridPay, needLine, nextSort, type GridSort, type GridSortKey, type OfficeNeed } from "@shared/apartmentsOffice";
import { bedsLabel, rentLabel } from "@/lib/apartments";

/**
 * The agent's office (Dec 23, 2026, Peter: "This is my database. This is my office. This is my clients."):
 * a dashboard on top and a dense grid under it, one row per community with pay in columns and a tick box on
 * the left. Renters never see any of this; they keep the photo cards on /apartments.
 */

const money = (n: number) => `$${n.toLocaleString("en-US")}`;
const pct = (n: number | null) => (n === null ? "" : `${n}%`);
const shortDay = (iso: string | null) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "");

type OfficeTab = "Lists" | "Leads" | "Leases" | "Robot";

const needKey = (need: OfficeNeed) => `${need.kind}-${"leaseId" in need ? need.leaseId : "listId" in need ? need.listId : need.leadId}`;
const needTab = (need: OfficeNeed): OfficeTab => need.kind === "move_passed" || need.kind === "move_soon" ? "Leases" : need.kind === "new_lead" || need.kind === "lead_move" ? "Leads" : "Lists";

function Tile({ icon, label, value, sub, onClick, name }: { icon: React.ReactNode; label: string; value: number | null; sub: string; onClick: () => void; name: string }) {
  return <button type="button" onClick={onClick} className="group flex min-h-[5.5rem] min-w-0 flex-col justify-center gap-1.5 rounded-2xl border border-border bg-card px-4 py-3 text-left transition-colors hover:border-gold/70" data-office-tile={name}>
    <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">{icon}{label}</span>
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="font-serif text-3xl font-semibold leading-none text-foreground tabular-nums" data-office-value={name}>{value === null ? "–" : value.toLocaleString("en-US")}</span>
      <span className="min-w-0 truncate text-xs text-muted-foreground">{sub}</span>
    </span>
  </button>;
}

const needIcon = (need: OfficeNeed) => need.kind === "move_passed" ? <CalendarClock className="h-4 w-4 shrink-0 text-destructive" /> : need.kind === "move_soon" || need.kind === "lead_move" ? <CalendarClock className="h-4 w-4 shrink-0 text-gold" /> : need.kind === "loved" ? <Heart className="h-4 w-4 shrink-0 fill-current text-gold" /> : need.kind === "new_lead" ? <Inbox className="h-4 w-4 shrink-0 text-gold" /> : <BellRing className="h-4 w-4 shrink-0 text-muted-foreground" />;

/** The top of the office: my clients, new leads, lists sent, hearts, and what to do first. Each number opens its tab. */
export function OfficeDashboard({ teamLead, everyone, onEveryone, onOpen, paying }: { teamLead: boolean; everyone: boolean; onEveryone: (everyone: boolean) => void; onOpen: (tab: OfficeTab) => void; paying: number | null }) {
  const { api } = useOffice();
  const office = api.office.useQuery({ everyone }, { staleTime: 30_000, retry: false });
  const data = office.data ?? null;
  const whose = everyone ? "the team's" : "your";
  return <section className="mt-4" aria-label="Dashboard" data-office-dashboard={data ? "ready" : office.isError ? "failed" : "loading"}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">{everyone ? "Team dashboard" : "My dashboard"}{paying !== null ? ` · ${paying.toLocaleString("en-US")} communities with pay on file` : ""}</h2>
      {teamLead && <div className="flex rounded-lg border border-border bg-card p-0.5" role="group" aria-label="Whose numbers">
        {([false, true] as const).map((value) => <button key={String(value)} type="button" aria-pressed={everyone === value} onClick={() => onEveryone(value)} className={`min-h-8 rounded-md px-3 text-xs font-medium ${everyone === value ? "bg-gold text-primary-foreground" : "text-foreground"}`} data-office-scope={value ? "everyone" : "mine"}>{value ? "Whole team" : "Mine"}</button>)}
      </div>}
    </div>
    {data?.sheetNotice && <a href="/apartments/admin" className="mt-2 flex min-h-11 items-start gap-2 rounded-2xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-foreground hover:border-destructive/70" data-office-sheet-notice="true"><BellRing className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /><span className="min-w-0 break-words">{data.sheetNotice}</span></a>}
    {data && "robotNotice" in data && data.robotNotice && <button type="button" onClick={() => onOpen("Robot")} className="mt-2 flex min-h-11 w-full items-start gap-2 rounded-2xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-left text-sm text-foreground hover:border-destructive/70" data-office-robot-notice="true"><BellRing className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /><span className="min-w-0 break-words">{data.robotNotice}</span></button>}
    <div className="mt-2 grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile name="clients" icon={<Users className="h-3.5 w-3.5 text-gold" />} label={everyone ? "Clients" : "My clients"} value={data?.clients ?? null} sub="with a list" onClick={() => onOpen("Lists")} />
        <Tile name="leads" icon={<Inbox className="h-3.5 w-3.5 text-gold" />} label="New leads" value={data?.newLeads ?? null} sub={data ? (data.leadsToday > 0 ? `${data.leadsToday} today` : "last 7 days") : ""} onClick={() => onOpen("Leads")} />
        <Tile name="lists" icon={<ClipboardList className="h-3.5 w-3.5 text-gold" />} label="Lists sent" value={data?.listsSent ?? null} sub={data ? `${data.listsOpened} opened` : ""} onClick={() => onOpen("Lists")} />
        <Tile name="hearts" icon={<Heart className="h-3.5 w-3.5 text-gold" />} label="Loved" value={data?.hearts ?? null} sub={data ? (data.listsLoved === 1 ? "on 1 list" : `on ${data.listsLoved} lists`) : ""} onClick={() => onOpen("Lists")} />
      </div>
      <div className="min-w-0 rounded-2xl border border-border bg-card px-4 py-3" data-office-needs={data?.needsYou.length ?? 0}>
        <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">Needs you</h3>
        {office.isError && <p className="mt-2 text-sm text-muted-foreground">The dashboard didn't load. The grid below still works.</p>}
        {data && data.needsYou.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Nothing is waiting on {whose} side. Tick a few communities below and send a list.</p>}
        {data && data.needsYou.length > 0 && <ul className="mt-1 grid grid-cols-1 gap-x-8 lg:grid-cols-2 xl:grid-cols-1">{data.needsYou.map((need) => <li key={needKey(need)} className="border-b border-border/60 last:border-b-0">
          <button type="button" onClick={() => onOpen(needTab(need))} className="flex min-h-9 w-full items-start gap-2 py-1.5 text-left text-sm text-foreground hover:text-gold [&>svg]:mt-0.5" data-office-need={need.kind}>{needIcon(need)}<span className="min-w-0 xl:line-clamp-2" title={needLine(need)}>{needLine(need)}</span></button>
        </li>)}</ul>}
      </div>
    </div>
  </section>;
}

const COLUMNS: Array<{ key: GridSortKey | null; label: string; align?: "right"; title?: string }> = [
  { key: "name", label: "Community" },
  { key: "send", label: "Send", align: "right", title: "Percent of one month's rent when you send the client" },
  { key: "escort", label: "Escort", align: "right", title: "Percent when you go with the client" },
  { key: "bonus", label: "Bonus", align: "right" },
  { key: "estimate", label: "About", align: "right", title: "About what you are paid at the lowest rent on file" },
  { key: null, label: "Special" },
  { key: "rent", label: "Rent" },
  { key: "beds", label: "Beds" },
  { key: "open", label: "Open", align: "right", title: "Floor plans their website says are open" },
  { key: "area", label: "Area" },
  { key: "built", label: "Built" },
  { key: null, label: "Management" },
  { key: null, label: "Leasing contact" },
  { key: "confirmed", label: "Pay confirmed" },
];

/**
 * The grid: how the spreadsheet looks, with the tick box on the left. Click a column name to sort; blanks stay at the
 * bottom. The header and the community column stay put while the rest scrolls.
 */
export function OfficeGrid({ apartments, picked, sort, onSort, onPick, onPickAll, onClearShown, onEditPay, onEdit, onGuestCard }: {
  apartments: LocatorApartment[]; picked: string[]; sort: GridSort; onSort: (sort: GridSort) => void; onPick: (handle: string) => void; onPickAll: () => void; onClearShown: () => void;
  onEditPay: (handle: string) => void; onEdit: (handle: string) => void; onGuestCard: (handle: string) => void;
}) {
  const { subscriber } = useOffice();
  const head = "sticky top-0 z-20 border-b border-border bg-secondary px-2.5 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap";
  const cell = "border-b border-border/60 px-2.5 py-1.5 align-middle";
  const allPicked = apartments.length > 0 && apartments.every((apartment) => picked.includes(apartment.handle));
  const action = "inline-flex min-h-8 items-center rounded-md border px-2 text-xs font-medium text-foreground hover:border-gold";
  /* With the list tray up, the grid is shorter by the tray's height, so the tray never sits on the last row. */
  return <div className={`mt-3 ${picked.length > 0 ? "max-h-[calc(100vh-16rem)]" : "max-h-[calc(100vh-11rem)]"} min-h-[20rem] overflow-auto rounded-2xl border border-border bg-card`} data-locator-table={apartments.length} data-office-grid="true">
    <table className="w-full min-w-[1560px] border-separate border-spacing-0 text-[13px] leading-snug tabular-nums">
      <thead><tr>
        {COLUMNS.map((column, index) => {
          const active = column.key !== null && sort.key === column.key;
          return <th key={column.label} title={column.title} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined} className={`${head} ${index === 0 ? "left-0 z-30 min-w-[19rem] shadow-[1px_0_0_var(--border)]" : ""} ${column.align === "right" ? "text-right" : ""}`}>
            {index === 0 && <input type="checkbox" aria-label={allPicked ? "Untick every row shown" : "Tick every row shown"} className="mr-3 h-4 w-4 align-middle accent-[var(--gold)]" checked={allPicked} onChange={() => (allPicked ? onClearShown() : onPickAll())} data-pick-all="true" />}
            {column.key === null ? column.label : <button type="button" onClick={() => onSort(nextSort(sort, column.key!))} className={`inline-flex items-center gap-1 uppercase tracking-wide ${active ? "text-gold" : "hover:text-foreground"}`} data-sort={column.key}>{column.label}{active && (sort.dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}</button>}
          </th>;
        })}
        <th className={`${head} text-right`}>{sort.key !== "pay" && <button type="button" onClick={() => onSort({ key: "pay", dir: "desc" })} className="normal-case tracking-normal text-gold underline" data-sort="pay">Best pay first</button>}</th>
      </tr></thead>
      <tbody>{apartments.map((apartment, index) => {
        const pay = gridPay(apartment);
        const isPicked = picked.includes(apartment.handle);
        /* One solid color per row, the same on the cells that stay put, so nothing shows through when the grid scrolls sideways. */
        const solid = isPicked ? "bg-[#f6ecd2]" : index % 2 ? "bg-background" : "bg-card";
        const contact = apartment.leasingContact;
        const phone = contact.phone || apartment.named.phone;
        return <tr key={apartment.handle} className={solid} data-locator-row={apartment.handle} data-picked={isPicked ? "true" : undefined}>
          <td className={`${cell} sticky left-0 z-10 min-w-[19rem] max-w-[24rem] shadow-[1px_0_0_var(--border)] ${solid}`}>
            <label className="flex cursor-pointer items-center gap-3">
              <input type="checkbox" aria-label={`Add ${apartment.named.name} to the list`} className="h-4 w-4 shrink-0 accent-[var(--gold)]" checked={isPicked} onChange={() => onPick(apartment.handle)} />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5"><span className="truncate font-semibold text-foreground">{apartment.named.name}</span>{apartment.commission.freeMovers && <span title="Client gets free movers or cleaning"><Truck aria-label="Client gets free movers or cleaning" className="h-3.5 w-3.5 shrink-0 text-gold" /></span>}{apartment.status !== "live" && <span className="shrink-0 rounded bg-secondary px-1.5 text-[10px] font-medium uppercase text-muted-foreground">{apartment.status}</span>}</span>
                <span className="block truncate text-xs text-muted-foreground">{[apartment.named.address, apartment.city].filter(Boolean).join(", ")}</span>
              </span>
            </label>
          </td>
          {pay.state === "on_file" ? <>
            <td className={`${cell} whitespace-nowrap text-right font-semibold text-foreground`} data-cell="send">{pay.flat !== null ? `${money(pay.flat)} flat` : pct(pay.send)}</td>
            <td className={`${cell} text-right text-foreground`} data-cell="escort">{pct(pay.escort)}</td>
            <td className={`${cell} text-right text-foreground`} data-cell="bonus">{pay.bonus !== null ? money(pay.bonus) : ""}</td>
            <td className={`${cell} text-right font-semibold text-gold`} data-cell="estimate">{pay.estimate !== null ? money(pay.estimate) : ""}</td>
          </> : <td colSpan={4} className={`${cell} text-right text-xs text-muted-foreground`} data-cell="no-pay"><span className="inline-flex items-center gap-1"><TriangleAlert className="h-3.5 w-3.5" />{pay.state === "no" ? "Does not pay locators" : pay.state === "call_back" ? "Call back for pay" : "No pay on file"}</span></td>}
          <td className={`${cell} max-w-[15rem] truncate font-medium text-gold`} title={apartment.specials ?? undefined}>{apartment.specials ?? ""}</td>
          <td className={`${cell} whitespace-nowrap text-foreground`}>{apartment.rentMin !== null ? rentLabel(apartment) : ""}</td>
          <td className={`${cell} whitespace-nowrap text-muted-foreground`}>{apartment.bedsMin !== null || apartment.bedsMax !== null ? bedsLabel(apartment) : ""}</td>
          <td className={`${cell} text-right text-foreground`}>{apartment.openPlans ?? ""}</td>
          <td className={`${cell} max-w-[10rem] truncate text-muted-foreground`}>{apartment.areaLabel ?? ""}</td>
          <td className={`${cell} text-muted-foreground`}>{apartment.yearBuilt ?? ""}</td>
          <td className={`${cell} max-w-[11rem] truncate text-muted-foreground`} title={apartment.named.managementCompany ?? undefined}>{apartment.named.managementCompany ?? ""}</td>
          <td className={`${cell} max-w-[14rem] truncate`}>{contact.name && <span className="text-foreground">{contact.name} </span>}{phone && <a className="text-gold underline" href={`tel:${phone.replace(/[^0-9+]/g, "")}`}>{phone}</a>}</td>
          <td className={`${cell} whitespace-nowrap text-xs ${pay.stale ? "font-medium text-foreground" : "text-muted-foreground"}`} data-cell="confirmed">{pay.state !== "on_file" ? "" : apartment.commission.confirmedOn ? `${shortDay(apartment.commission.confirmedOn)}${pay.stale ? " · call first" : ""}` : "Not confirmed"}</td>
          <td className={`${cell} whitespace-nowrap text-right`}>
            <button type="button" className={`${action} border-border`} onClick={() => onEditPay(apartment.handle)}>Pay</button>{" "}
            {!subscriber && <><button type="button" className={`${action} border-border`} aria-label={`Edit ${apartment.named.name}`} onClick={() => onEdit(apartment.handle)}><Pencil className="h-3.5 w-3.5" /></button>{" "}</>}
            <button type="button" className={`${action} border-gold/70`} onClick={() => onGuestCard(apartment.handle)} data-guest-card={apartment.handle}>Guest card</button>
          </td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

/** The list being built ("shopping cart"): what is ticked, with a way to drop one, and the Send button. */
export function PickTray({ picks, onRemove, onClear, onSend }: { picks: LocatorApartment[]; onRemove: (handle: string) => void; onClear: () => void; onSend: () => void }) {
  return <div className="fixed inset-x-0 bottom-0 z-40 border-t border-gold/50 bg-background/95 px-4 py-3 shadow-[0_-6px_20px_rgba(0,0,0,0.06)] backdrop-blur" data-pick-bar="true">
    <div className="mx-auto flex max-w-[1600px] items-center gap-3">
      <div className="hidden min-w-0 flex-1 items-center gap-2 lg:flex">
        <span className="shrink-0 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">List for a client</span>
        <ul className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto" data-pick-chips={picks.length}>{picks.map((apartment) => <li key={apartment.handle} className="inline-flex shrink-0 items-center gap-1 rounded-full border border-gold/60 bg-card py-0.5 pl-3 pr-1 text-xs text-foreground">
          <span className="max-w-[11rem] truncate">{apartment.named.name}</span>
          <button type="button" aria-label={`Take ${apartment.named.name} off the list`} onClick={() => onRemove(apartment.handle)} className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
        </li>)}</ul>
      </div>
      <button type="button" className="min-h-11 shrink-0 text-sm text-muted-foreground underline" onClick={onClear}>Clear</button>
      <button type="button" className="min-h-12 flex-1 rounded-xl bg-gold px-6 text-base font-semibold text-primary-foreground hover:bg-gold/90 lg:flex-none" onClick={onSend} data-send-list="true">Send {picks.length} to a client</button>
    </div>
  </div>;
}
