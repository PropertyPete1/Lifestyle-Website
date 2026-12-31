import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Check, Copy, Heart, MessageSquare, Pencil, Plus, Truck, TriangleAlert, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet } from "@/components/apartments/Sheet";
import { ClientPicker, type PickedClient } from "@/components/apartments/ClientPicker";
import { LeasingTools, type LeasingStart } from "@/components/apartments/LeasingTools";
import { LeadForms } from "@/components/apartments/LeadForms";
import { Books } from "@/components/apartments/Books";
import { Leases } from "@/components/apartments/Leases";
import { Robot } from "@/components/apartments/Robot";
import { ReportPaySheet, type ReportPayStart } from "@/components/apartments/ReportPay";
import { OfficeDashboard, OfficeGrid, PickTray } from "@/components/apartments/Office";
import { GRID_DEFAULT_SORT, LIST_MAX_PICKS, OFFICE_NAME, pickAllShown, sortGrid, type GridSort } from "@shared/apartmentsOffice";
import { embedSnippet } from "@shared/apartmentsForms";
import { trpc } from "@/lib/trpc";
import { useOffice } from "@/components/apartments/officeApi";
import { APARTMENT_MARKETS, APARTMENT_MARKET_LABELS, commissionLabel, estimateCommission, matchesFilters, payIsStale, type ApartmentFilters, type ApartmentMarket, type LocatorApartment } from "@shared/apartments";
import { dayLabel } from "@shared/apartmentsPayReport";
import { APARTMENTS_COPY, bedsLabel, rentLabel, secondChanceChips, type SecondChanceKey } from "@/lib/apartments";

/**
 * The locator's side of Apartments (Dec 21, 2026): what every community pays,
 * their own link, lists for clients, inquiries, and loading pay. Team sign-in
 * is the same phone-and-code as Builder Deals' agent tools.
 */

/** Rows shown before "Show more". */
const PAGE = 50;
/* "Books" (every agent's invoices) is shown to the broker and team leads only; the server refuses anyone else. */
/* "Robot" (the texting robot's practice conversations) is shown to Peter and team leads only; the server refuses anyone else. */
const TABS = ["Communities", "Tools", "Leases", "Books", "Lists", "Leads", "Forms", "Load pay", "Robot"] as const;
type Tab = (typeof TABS)[number];
/* An outside agent on the subscription gets the screens that are theirs. Books and Load pay are the team's (the server has no such route for them). */
const SUBSCRIBER_TABS: readonly Tab[] = ["Communities", "Tools", "Leases", "Lists", "Leads", "Forms"];
const selectClass = "min-h-12 w-full rounded-xl border border-input bg-card px-3 text-base text-foreground";
const money = (n: number) => `$${n.toLocaleString("en-US")}`;
const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }) : null);
const absolute = (path: string) => `${window.location.origin}${path}`;

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  return { copied, copy: async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(text); toast.success("Copied"); window.setTimeout(() => setCopied(null), 2000); } catch { toast.error("Couldn't copy. Press and hold the link to copy it."); } } };
}

function SignIn({ message, subscriber = false, closed = false }: { message: string; subscriber?: boolean; closed?: boolean }) {
  return <main className="deals-light flex min-h-screen items-center justify-center bg-background px-5" data-apartments-team-signin="true">
    <section className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-center">
      <p className="text-[11px] font-semibold uppercase tracking-widest text-gold">Agent office</p>
      <h1 className="mt-1 font-serif text-2xl font-semibold text-foreground">{OFFICE_NAME}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{message}</p>
      {subscriber
        ? <a href="/apartments/agents" className="mt-5 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-gold px-5 text-base font-semibold text-primary-foreground" data-office-account="true">{closed ? "Go to my account" : "Sign in or sign up"}</a>
        : <><a href="/deals/team" className="mt-5 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-gold px-5 text-base font-semibold text-primary-foreground">Sign in with your team number</a>
          <p className="mt-3 text-xs text-muted-foreground">After the code, come back to this page.</p>
          <Link href="/apartments" className="mt-4 inline-block text-sm text-gold underline">Back to apartments</Link></>}
    </section>
  </main>;
}

function PayBadge({ apartment }: { apartment: LocatorApartment }) {
  const pay = apartment.commission;
  const has = pay.percent !== null || pay.flat !== null || pay.escortPercent !== null;
  const estimate = estimateCommission({ ...pay, percent: pay.percent ?? pay.escortPercent }, apartment.rentMin);
  if (pay.paysLocators === "no") return <p className="text-base font-semibold text-muted-foreground" data-pay="no">Does not pay locators</p>;
  if (!has) return <p className="inline-flex items-center gap-1.5 text-base font-semibold text-muted-foreground" data-pay="none"><TriangleAlert className="h-4 w-4" />{pay.paysLocators === "call_back" ? "Call back for pay" : "No pay on file"}</p>;
  const stale = payIsStale(pay.confirmedOn);
  return <div data-pay="on-file">
    <p className="text-2xl font-semibold text-gold">{commissionLabel(pay)}</p>
    {estimate !== null && <p className="text-sm text-foreground">About {money(estimate)} {pay.percent === null && pay.escortPercent !== null ? "escorted " : ""}at {apartment.rentMin ? money(apartment.rentMin) : "base"} rent</p>}
    <p className={`mt-0.5 text-xs ${pay.confirmed && !stale ? "text-muted-foreground" : "text-foreground"}`}>
      {pay.confirmed ? `Confirmed${pay.confirmedOn ? ` ${pay.confirmedOn}` : ""}` : "Not confirmed"}{pay.setByName ? ` · ${pay.setByName}` : ""}{stale && pay.confirmed ? " · over 30 days, call first" : ""}
    </p>
  </div>;
}

function CommunityCard({ apartment, picked, onPick, onEditPay, onEdit, onGuestCard }: { apartment: LocatorApartment; picked: boolean; onPick: () => void; onEditPay: () => void; onEdit: () => void; onGuestCard: () => void }) {
  const { subscriber } = useOffice();
  const chips = secondChanceChips(apartment.secondChance);
  const contact = apartment.leasingContact;
  return <article className={`rounded-2xl border bg-card p-4 ${picked ? "border-gold ring-1 ring-gold" : "border-border"}`} data-locator-card={apartment.handle}>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="break-words font-serif text-xl font-semibold leading-tight text-foreground">{apartment.named.name}</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">{[apartment.named.address, apartment.city].filter(Boolean).join(", ")}</p>
      </div>
      {apartment.status !== "live" && <span className="shrink-0 rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{apartment.status}</span>}
    </div>
    <div className="mt-3"><PayBadge apartment={apartment} /></div>
    {apartment.commission.freeMovers && <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-gold/10 px-3 py-1 text-xs font-semibold text-gold" data-free-movers="true"><Truck className="h-3.5 w-3.5" />Client gets free movers or cleaning</p>}
    {apartment.commission.notes && <p className="mt-2 whitespace-pre-line text-sm text-foreground">{apartment.commission.notes}</p>}
    <p className="mt-3 text-sm text-muted-foreground">{rentLabel(apartment)} · {bedsLabel(apartment)}</p>
    {apartment.specials && <p className="mt-1 text-sm font-medium text-gold">{apartment.specials}</p>}
    {chips.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{chips.map((chip) => <span key={chip} className="rounded-full border border-gold/60 px-2.5 py-0.5 text-[11px] font-medium text-gold">{chip}</span>)}</div>}
    {(contact.name || contact.phone || contact.email || apartment.named.phone) && <p className="mt-3 text-sm text-foreground">
      {contact.name && <span className="font-medium">{contact.name} </span>}
      {(contact.phone || apartment.named.phone) && <a className="text-gold underline" href={`tel:${(contact.phone || apartment.named.phone)!.replace(/[^0-9+]/g, "")}`}>{contact.phone || apartment.named.phone}</a>}
      {contact.email && <> · <a className="text-gold underline" href={`mailto:${contact.email}`}>{contact.email}</a></>}
    </p>}
    <div className={`mt-4 grid gap-2 ${subscriber ? "grid-cols-2" : "grid-cols-3"}`}>
      <Button type="button" variant={picked ? "default" : "outline"} className={`min-h-11 ${picked ? "bg-gold text-primary-foreground hover:bg-gold/90" : ""}`} onClick={onPick} aria-pressed={picked}>{picked ? <><Check className="mr-1 h-4 w-4" />Picked</> : <><Plus className="mr-1 h-4 w-4" />Pick</>}</Button>
      <Button type="button" variant="outline" className="min-h-11" onClick={onEditPay}>Pay</Button>
      {!subscriber && <Button type="button" variant="outline" className="min-h-11" onClick={onEdit}><Pencil className="mr-1 h-4 w-4" />Edit</Button>}
    </div>
    <Button type="button" variant="outline" className="mt-2 min-h-11 w-full border-gold/70" onClick={onGuestCard} data-guest-card={apartment.handle}><UserCheck className="mr-2 h-4 w-4 text-gold" />Guest card</Button>
  </article>;
}

function PaySheet({ apartment, onClose, onSaved, onReport }: { apartment: LocatorApartment; onClose: () => void; onSaved: () => void; onReport: () => void }) {
  const { api, subscriber } = useOffice();
  const pay = apartment.commission;
  const [form, setForm] = useState({ percent: pay.percent?.toString() ?? "", escort: pay.escortPercent?.toString() ?? "", flat: pay.flat?.toString() ?? "", bonus: pay.bonus?.toString() ?? "", basis: pay.basis, notes: pay.notes ?? "", confirmed: pay.confirmed });
  const history = api.history.useQuery({ handle: apartment.handle }, { staleTime: 10_000 });
  const save = api.setCommission.useMutation({ onSuccess: () => { toast.success("Pay saved"); onSaved(); onClose(); }, onError: (error) => toast.error(error.message || "That didn't save.") });
  const number = (value: string) => { const n = Number(value.replace(/[^0-9]/g, "")); return value.trim() && n > 0 ? n : null; };
  return <Sheet title={`${subscriber ? "My pay" : "Pay"}: ${apartment.named.name}`} onClose={onClose}>
    {subscriber
      ? <p className="mb-3 rounded-xl border border-gold/60 bg-card px-3 py-2 text-sm text-foreground" data-own-pay-note="true">What this community pays you. You type it in, and only you see it. Clear every box and save to take it away.</p>
      : <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gold/60 bg-card px-3 py-2 text-sm text-foreground">
        <span className="min-w-0">Did they pay or quote something else?</span>
        <Button type="button" variant="outline" className="min-h-10 shrink-0" onClick={onReport} data-report-pay-open="true">Report this pay</Button>
      </div>}
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      const percent = number(form.percent);
      const escortPercent = number(form.escort);
      if ((percent !== null && percent > 300) || (escortPercent !== null && escortPercent > 300)) { toast.error("Percent is of one month's rent: 100 means a full month."); return; }
      save.mutate({ handle: apartment.handle, percent, escortPercent, flat: number(form.flat), bonus: number(form.bonus), basis: form.basis, notes: form.notes.trim() || null, confirmed: form.confirmed });
    }}>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="pay-percent">Send %</Label><Input id="pay-percent" inputMode="numeric" placeholder="100" value={form.percent} onChange={(event) => setForm({ ...form, percent: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
        <div><Label htmlFor="pay-escort">Escort %</Label><Input id="pay-escort" inputMode="numeric" placeholder="Same as send" value={form.escort} onChange={(event) => setForm({ ...form, escort: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
        <div><Label htmlFor="pay-flat">Flat $</Label><Input id="pay-flat" inputMode="numeric" placeholder="" value={form.flat} onChange={(event) => setForm({ ...form, flat: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
        <div><Label htmlFor="pay-bonus">Bonus $</Label><Input id="pay-bonus" inputMode="numeric" value={form.bonus} onChange={(event) => setForm({ ...form, bonus: event.target.value })} className="mt-1 min-h-12 text-base" /></div>
      </div>
      <p className="text-xs text-muted-foreground">Percent is of one month's rent (100 = a full month). Send is when you refer the client; escort is when you go with them. A flat fee replaces the percent.</p>
      <div><Label htmlFor="pay-basis">Paid on</Label><select id="pay-basis" className={`${selectClass} mt-1`} value={form.basis} onChange={(event) => setForm({ ...form, basis: event.target.value as typeof form.basis })}>
        <option value="unknown">Not sure</option><option value="market_rent">Market rent</option><option value="net_effective">Net effective rent</option><option value="flat">Flat fee</option>
      </select></div>
      <div><Label htmlFor="pay-notes">How to get paid there</Label><textarea id="pay-notes" rows={3} maxLength={2000} placeholder="Guest card before the tour, invoice to the management office…" value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 text-base" /></div>
      <label className="flex min-h-11 items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={form.confirmed} onChange={(event) => setForm({ ...form, confirmed: event.target.checked })} className="h-5 w-5 accent-[var(--gold)]" />I confirmed this with the community</label>
      <Button type="submit" disabled={save.isPending} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{save.isPending ? "Saving…" : "Save pay"}</Button>
    </form>
    {(history.data?.length ?? 0) > 0 && <div className="mt-5">
      <h3 className="text-[11px] uppercase tracking-widest text-muted-foreground">History</h3>
      <ul className="mt-2 divide-y divide-border rounded-xl border border-border text-sm">
        {history.data!.map((entry, index) => <li key={index} className="flex flex-wrap justify-between gap-x-3 px-3 py-2"><span className="font-medium text-foreground">{commissionLabel(entry)}</span><span className="text-muted-foreground">{shortDate(entry.at)} · {entry.setByName ?? "Unknown"}{entry.via === "report" ? ` · reported${entry.asOf ? `, as of ${dayLabel(entry.asOf, false)}` : ""}${entry.applied ? "" : " (kept here only: newer pay was on file)"}` : entry.via !== "edit" ? ` · ${entry.via}` : ""}</span>{entry.via === "report" && entry.notes ? <span className="w-full text-xs text-muted-foreground">{entry.notes}</span> : null}</li>)}
      </ul>
    </div>}
  </Sheet>;
}

type CommunityForm = { handle?: string; name: string; managementCompany: string; address: string; city: string; zip: string; market: ApartmentMarket; areaLabel: string; websiteUrl: string; phone: string; specials: string; acceptsBrokenLease: boolean; acceptsEviction: boolean; acceptsLowCredit: boolean; incomeRestricted: boolean; acceptsFelony: boolean; acceptsMisdemeanor: boolean; acceptsForeclosure: boolean; acceptsBankruptcy: boolean; secondChanceNotes: string; leasingContactName: string; leasingContactEmail: string; leasingContactPhone: string; status: "draft" | "live" | "paused" };

const blankCommunity: CommunityForm = { name: "", managementCompany: "", address: "", city: "", zip: "", market: "san-antonio", areaLabel: "", websiteUrl: "", phone: "", specials: "", acceptsBrokenLease: false, acceptsEviction: false, acceptsLowCredit: false, incomeRestricted: false, acceptsFelony: false, acceptsMisdemeanor: false, acceptsForeclosure: false, acceptsBankruptcy: false, secondChanceNotes: "", leasingContactName: "", leasingContactEmail: "", leasingContactPhone: "", status: "draft" };

function fromApartment(apartment: LocatorApartment): CommunityForm {
  return { handle: apartment.handle, name: apartment.named.name, managementCompany: apartment.named.managementCompany ?? "", address: apartment.named.address, city: apartment.city, zip: apartment.named.zip ?? "", market: (APARTMENT_MARKETS as readonly string[]).includes(apartment.market) ? apartment.market as ApartmentMarket : "san-antonio", areaLabel: apartment.areaLabel ?? "", websiteUrl: apartment.named.websiteUrl ?? "", phone: apartment.named.phone ?? "", specials: apartment.specials ?? "", acceptsBrokenLease: apartment.secondChance.brokenLease, acceptsEviction: apartment.secondChance.eviction, acceptsLowCredit: apartment.secondChance.lowCredit, incomeRestricted: apartment.secondChance.incomeRestricted, acceptsFelony: apartment.secondChance.felony, acceptsMisdemeanor: apartment.secondChance.misdemeanor, acceptsForeclosure: apartment.secondChance.foreclosure, acceptsBankruptcy: apartment.secondChance.bankruptcy, secondChanceNotes: apartment.secondChanceNotes ?? "", leasingContactName: apartment.leasingContact.name ?? "", leasingContactEmail: apartment.leasingContact.email ?? "", leasingContactPhone: apartment.leasingContact.phone ?? "", status: apartment.status };
}

/**
 * "Refresh from website" on a saved community: reads the community's own public site for floor plans, photos and the
 * current special. It runs in the background and this asks how it went every few seconds. Pay and contacts are never touched.
 */
function WebsiteRefresh({ handle, savedWebsite, onDone }: { handle: string; savedWebsite: string; onDone: () => void }) {
  const { api } = useOffice();
  const [asked, setAsked] = useState(false);
  const status = api.refreshStatus.useQuery({ handle }, { refetchInterval: (query) => (asked && (query.state.data?.running ?? true) ? 3000 : false), staleTime: 0 });
  const start = api.refreshFromWebsite.useMutation({ onSuccess: () => { setAsked(true); void status.refetch(); }, onError: (error) => toast.error(error.message) });
  const running = start.isPending || (asked && (status.data?.running ?? true));
  const result = asked && !running ? status.data?.result ?? null : null;
  const finished = Boolean(result?.ok);
  useEffect(() => { if (finished) onDone(); /* the list behind the sheet picks up the new rent range and special */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);
  return <div className="rounded-xl border border-border p-3" data-website-refresh={running ? "running" : result ? (result.ok ? "done" : "failed") : "idle"}>
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0 text-sm"><p className="font-semibold text-foreground">Photos, floor plans and special</p><p className="text-xs text-muted-foreground">{status.data?.lastReadAt ? `Last read from their website ${shortDate(status.data.lastReadAt)}.` : "Not read from their website yet."}</p></div>
      <Button type="button" variant="outline" className="min-h-11 shrink-0" disabled={running || !savedWebsite} onClick={() => { setAsked(false); start.mutate({ handle }); }}>{running ? "Reading…" : "Refresh from website"}</Button>
    </div>
    {!savedWebsite && <p className="mt-2 text-xs text-muted-foreground">Add the website and save first.</p>}
    {running && <p className="mt-2 text-xs text-muted-foreground">Reading their site. This takes about a minute; you can close this and come back.</p>}
    {result?.ok && <p className="mt-2 text-sm text-foreground" data-refresh-result="ok">Read {result.pages} page{result.pages === 1 ? "" : "s"}: {result.floorplans} floor plan{result.floorplans === 1 ? "" : "s"}, {result.photosAdded} new photo{result.photosAdded === 1 ? "" : "s"}{result.special ? (result.specialChanged ? `, special now "${result.special}"` : ", special unchanged") : ", no special stated"}.</p>}
    {result && !result.ok && <p className="mt-2 text-sm text-destructive" data-refresh-result="failed">{result.message}</p>}
    <p className="mt-2 text-[11px] text-muted-foreground">Only use this for communities we work with. Their photos are theirs; if an office asks us to take them down, pause the community and tell Peter.</p>
  </div>;
}

/** A photo file from the phone or computer as a JPG no wider than 2400, so a large camera picture is not sent whole. The file itself when the browser cannot draw it. */
async function photoForUpload(file: File): Promise<string> {
  const asIs = () => new Promise<string>((done, fail) => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.onerror = () => fail(new Error("read")); reader.readAsDataURL(file); });
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= 3_000_000 && /^image\/(jpeg|png|webp)$/.test(file.type)) { bitmap.close(); return asIs(); }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) { bitmap.close(); return asIs(); }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.9);
  } catch {
    return asIs();
  }
}

const PHOTO_KIND_LABELS = { exterior: "Outside", amenity: "Amenity", interior: "Inside", other: "Other" } as const;

/**
 * Photos on a saved community (Dec 28, 2026): what is there now, and a way to add more by hand. For a community
 * whose own page a program may not read, this is how its photos get on the site. A photo can be hidden and shown
 * again; nothing is deleted.
 */
function CommunityPhotos({ handle, onChanged }: { handle: string; onChanged: () => void }) {
  const { api } = useOffice();
  const list = api.communityPhotos.useQuery({ handle }, { staleTime: 0, retry: false });
  const add = api.addPhoto.useMutation();
  const show = api.showPhoto.useMutation({ onSuccess: () => { void list.refetch(); onChanged(); }, onError: (error) => toast.error(error.message || "That did not work. Try again.") });
  const [kind, setKind] = useState<keyof typeof PHOTO_KIND_LABELS>("exterior");
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<string[]>([]);
  const pick = async (files: FileList | null) => {
    const chosen = Array.from(files ?? []).slice(0, 12);
    if (!chosen.length) return;
    const notes: string[] = [];
    let added = 0;
    for (let index = 0; index < chosen.length; index += 1) {
      const file = chosen[index];
      setBusy(`Adding ${index + 1} of ${chosen.length}…`);
      try { await add.mutateAsync({ handle, data: await photoForUpload(file), kind }); added += 1; } catch (error) { notes.push(`${file.name}: ${error instanceof Error && error.message ? error.message : "could not be added."}`); }
    }
    setBusy(null);
    setSaid([...(added ? [`Added ${added} photo${added === 1 ? "" : "s"}.`] : []), ...notes]);
    void list.refetch();
    if (added) onChanged();
  };
  const photos = list.data?.photos ?? [];
  return <fieldset className="rounded-xl border border-border p-3" data-community-photos={list.data ? String(list.data.shown) : "loading"}>
    <legend className="px-1 text-sm font-semibold text-foreground">Photos{list.data ? ` · ${list.data.shown} shown` : ""}</legend>
    {list.isError && <p className="text-sm text-destructive">The photos could not be loaded. Close this and open it again.</p>}
    {list.data && photos.length === 0 && <p className="text-sm text-muted-foreground">No photos yet. Renters see a plain card until there is one.</p>}
    {photos.length > 0 && <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">{photos.map((photo) => <li key={photo.id} className="min-w-0" data-photo-shown={photo.shown ? "yes" : "no"}>
      <div className={`aspect-[4/3] overflow-hidden rounded-lg border border-border bg-muted ${photo.shown ? "" : "opacity-40"}`}><img src={photo.url} alt={photo.caption ?? "Community photo"} loading="lazy" className="h-full w-full object-cover" /></div>
      <p className="mt-1 truncate text-[11px] text-muted-foreground">{photo.byHand ? "Added by hand" : "From their page"}{photo.shown ? "" : " · hidden"}</p>
      <button type="button" disabled={show.isPending} onClick={() => show.mutate({ handle, photoId: photo.id, shown: !photo.shown })} className="min-h-9 text-xs font-semibold text-foreground underline underline-offset-2" data-photo-toggle={photo.id}>{photo.shown ? "Hide" : "Show again"}</button>
    </li>)}</ul>}
    <div className="mt-3 flex flex-wrap items-end gap-3">
      <div><Label htmlFor="community-photo-kind">These photos show</Label><select id="community-photo-kind" className={`${selectClass} mt-1`} value={kind} onChange={(event) => setKind(event.target.value as keyof typeof PHOTO_KIND_LABELS)}>{(Object.keys(PHOTO_KIND_LABELS) as Array<keyof typeof PHOTO_KIND_LABELS>).map((key) => <option key={key} value={key}>{PHOTO_KIND_LABELS[key]}</option>)}</select></div>
      <label className={`inline-flex min-h-11 cursor-pointer items-center rounded-md border border-border bg-card px-4 text-sm font-semibold text-foreground ${busy ? "pointer-events-none opacity-60" : ""}`} data-photo-add="true">{busy ?? "Add photos"}<input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={Boolean(busy)} onChange={(event) => { const files = event.target.files; void pick(files).finally(() => { event.target.value = ""; }); }} /></label>
    </div>
    {said.length > 0 && <ul className="mt-2 space-y-1 text-sm text-foreground" data-photo-said="true">{said.map((line, index) => <li key={index} className="break-words">{line}</li>)}</ul>}
    <p className="mt-2 text-[11px] text-muted-foreground">Add only photos the community gave you or that you took yourself: whole pictures, at least 800 wide. They show after the photos already here, in the order you add them, so add the outside of the building first. Up to {list.data?.limit ?? 40} shown per community.</p>
  </fieldset>;
}

function CommunitySheet({ initial, onClose, onSaved }: { initial: CommunityForm; onClose: () => void; onSaved: () => void }) {
  const { api } = useOffice();
  const [form, setForm] = useState(initial);
  const save = api.saveCommunity.useMutation({ onSuccess: () => { toast.success("Saved"); onSaved(); onClose(); }, onError: (error) => toast.error(error.message || "Check the address, city and website, then try again.") });
  const text = (key: keyof CommunityForm, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => <div><Label htmlFor={`community-${key}`}>{label}</Label><Input id={`community-${key}`} value={form[key] as string} onChange={(event) => setForm({ ...form, [key]: event.target.value })} className="mt-1 min-h-12 text-base" {...props} /></div>;
  const flag = (key: "acceptsBrokenLease" | "acceptsEviction" | "acceptsLowCredit" | "incomeRestricted" | "acceptsFelony" | "acceptsMisdemeanor" | "acceptsForeclosure" | "acceptsBankruptcy", label: string) => <label className="flex min-h-11 items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.checked })} className="h-5 w-5 accent-[var(--gold)]" />{label}</label>;
  const orNull = (value: string) => value.trim() || null;
  return <Sheet title={initial.handle ? "Edit community" : "Add a community"} onClose={onClose} wide>
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      const website = form.websiteUrl.trim();
      save.mutate({ handle: form.handle, name: form.name.trim(), managementCompany: orNull(form.managementCompany), address: form.address.trim(), city: form.city.trim(), zip: orNull(form.zip), market: form.market, areaLabel: orNull(form.areaLabel), websiteUrl: website ? (/^https?:\/\//i.test(website) ? website : `https://${website}`) : null, phone: orNull(form.phone), specials: orNull(form.specials), acceptsBrokenLease: form.acceptsBrokenLease, acceptsEviction: form.acceptsEviction, acceptsLowCredit: form.acceptsLowCredit, incomeRestricted: form.incomeRestricted, acceptsFelony: form.acceptsFelony, acceptsMisdemeanor: form.acceptsMisdemeanor, acceptsForeclosure: form.acceptsForeclosure, acceptsBankruptcy: form.acceptsBankruptcy, secondChanceNotes: orNull(form.secondChanceNotes), leasingContactName: orNull(form.leasingContactName), leasingContactEmail: orNull(form.leasingContactEmail), leasingContactPhone: orNull(form.leasingContactPhone), status: form.status });
    }}>
      {text("name", "Community name", { required: true, minLength: 2 })}
      {text("address", "Street address", { required: true, minLength: 3 })}
      <div className="grid grid-cols-2 gap-3">{text("city", "City", { required: true })}{text("zip", "ZIP", { inputMode: "numeric", pattern: "\\d{5}(-\\d{4})?" })}</div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="community-market">Market</Label><select id="community-market" className={`${selectClass} mt-1`} value={form.market} onChange={(event) => setForm({ ...form, market: event.target.value as ApartmentMarket })}>{APARTMENT_MARKETS.map((market) => <option key={market} value={market}>{APARTMENT_MARKET_LABELS[market]}</option>)}</select></div>
        {text("areaLabel", "Part of town", { placeholder: "Stone Oak" })}
      </div>
      {text("specials", "Move-in special", { placeholder: "6 weeks free" })}
      <div className="grid grid-cols-2 gap-3">{text("phone", "Office phone", { type: "tel" })}{text("websiteUrl", "Website")}</div>
      {text("managementCompany", "Management company")}
      {initial.handle && <WebsiteRefresh handle={initial.handle} savedWebsite={initial.websiteUrl} onDone={onSaved} />}
      {initial.handle && <CommunityPhotos handle={initial.handle} onChanged={onSaved} />}
      <fieldset className="rounded-xl border border-gold/50 p-3"><legend className="px-1 text-sm font-semibold text-foreground">Second chance</legend>
        <div className="grid grid-cols-2 gap-x-3">{flag("acceptsBrokenLease", "Broken lease OK")}{flag("acceptsEviction", "Past eviction OK")}{flag("acceptsFelony", "Felony OK")}{flag("acceptsMisdemeanor", "Misdemeanor OK")}{flag("acceptsForeclosure", "Foreclosure OK")}{flag("acceptsBankruptcy", "Bankruptcy OK")}{flag("acceptsLowCredit", "Low credit OK")}{flag("incomeRestricted", "Income-restricted")}</div>
        <textarea rows={2} maxLength={2000} placeholder="What they told you (team only)" value={form.secondChanceNotes} onChange={(event) => setForm({ ...form, secondChanceNotes: event.target.value })} className="mt-2 w-full rounded-md border border-input bg-card px-3 py-2 text-base" />
      </fieldset>
      <fieldset className="rounded-xl border border-border p-3"><legend className="px-1 text-sm font-semibold text-foreground">Leasing contact (team only)</legend>
        <div className="space-y-3">{text("leasingContactName", "Name")}<div className="grid grid-cols-2 gap-3">{text("leasingContactPhone", "Phone", { type: "tel" })}{text("leasingContactEmail", "Email", { type: "email" })}</div></div>
      </fieldset>
      <div><Label htmlFor="community-status">Shown to renters</Label><select id="community-status" className={`${selectClass} mt-1`} value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as CommunityForm["status"] })}>
        <option value="draft">Draft: team only</option><option value="live">Live: renters see it</option><option value="paused">Paused: hidden</option>
      </select></div>
      <Button type="submit" disabled={save.isPending} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{save.isPending ? "Saving…" : "Save"}</Button>
    </form>
  </Sheet>;
}

function SendListSheet({ picks, firstName, onClose, onSent }: { picks: LocatorApartment[]; firstName: string; onClose: () => void; onSent: () => void }) {
  const { api } = useOffice();
  const [client, setClient] = useState<PickedClient>({ id: null, name: "", email: "", phone: "" });
  const [note, setNote] = useState("");
  const { copied, copy } = useCopy();
  const create = api.createList.useMutation({ onSuccess: () => onSent(), onError: (error) => toast.error(error.message || "That didn't send.") });
  const made = create.data;
  if (made) {
    const url = absolute(made.path);
    const message = made.message.replace("{link}", url);
    return <Sheet title="List ready" onClose={onClose}>
      <p className="text-sm text-foreground" data-list-ready="true">{made.count} {made.count === 1 ? "apartment" : "apartments"} for {made.clientName}.{made.dropped > 0 ? ` ${made.dropped} draft ${made.dropped === 1 ? "was" : "were"} left off.` : ""}</p>
      <p className="mt-3 whitespace-pre-line rounded-xl border border-border bg-card p-3 text-sm text-foreground">{message}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <a href={`sms:${made.clientPhoneDigits ?? ""}${/iPhone|iPad|Mac/.test(navigator.userAgent) ? "&" : "?"}body=${encodeURIComponent(message)}`} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-gold px-4 text-base font-semibold text-primary-foreground"><MessageSquare className="h-4 w-4" />Text it</a>
        <Button type="button" variant="outline" className="min-h-12" onClick={() => copy(url)}><Copy className="mr-2 h-4 w-4" />{copied === url ? "Copied" : "Copy link"}</Button>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Your client sees names, addresses and every photo, and can tap the heart on the ones they like. They never see pay.</p>
    </Sheet>;
  }
  return <Sheet title={`Send ${picks.length} to a client`} onClose={onClose}>
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); create.mutate({ clientName: client.name.trim(), clientPhone: client.phone.trim() || undefined, clientEmail: client.email.trim() || undefined, fubPersonId: client.id ?? undefined, note: note.trim() || undefined, picks: picks.map((apartment) => apartment.handle) }); }}>
      <ClientPicker value={client} onChange={setClient} idPrefix="list-client" />
      <div><Label htmlFor="list-note">Note at the top of their list</Label><textarea id="list-note" rows={2} maxLength={500} placeholder={`From ${firstName}: these fit your budget and move date.`} value={note} onChange={(event) => setNote(event.target.value)} className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 text-base" /></div>
      <ul className="rounded-xl border border-border text-sm">{picks.map((apartment) => <li key={apartment.handle} className="flex justify-between gap-3 border-b border-border px-3 py-2 last:border-b-0"><span className="min-w-0 truncate text-foreground">{apartment.named.name}</span><span className="shrink-0 text-muted-foreground">{apartment.status === "live" ? commissionLabel(apartment.commission) : "draft, left off"}</span></li>)}</ul>
      <Button type="submit" disabled={create.isPending} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{create.isPending ? "Making the list…" : "Make the list"}</Button>
    </form>
  </Sheet>;
}

function Lists() {
  const { api, officeUtils } = useOffice();
  const lists = api.lists.useQuery(undefined, { staleTime: 15_000 });
  const revoke = api.revokeList.useMutation({ onSuccess: () => { toast.success("Link turned off"); void officeUtils.lists.invalidate(); } });
  const { copied, copy } = useCopy();
  if (lists.isLoading) return <p className="mt-6 text-sm text-muted-foreground">Loading lists…</p>;
  if (!lists.data?.length) return <p className="mt-6 rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground" data-lists-empty="true">No lists yet. On Communities, tick a few places, then Send to a client.</p>;
  return <ul className="mt-4 space-y-3" data-lists="true">{lists.data.map((list) => {
    const url = absolute(list.path);
    return <li key={list.id} className={`rounded-2xl border border-border bg-card p-4 ${list.revoked ? "opacity-60" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="break-words font-serif text-lg font-semibold text-foreground">{list.clientName}</h3><p className="text-xs text-muted-foreground">Sent {shortDate(list.createdAt)}{list.locatorName && !list.mine ? ` by ${list.locatorName}` : ""} · {list.opened === 0 ? "not opened yet" : `opened ${list.opened}×`}{list.revoked ? " · turned off" : ""}</p></div>
        {list.loved.length > 0 && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gold px-3 py-1 text-xs font-semibold text-primary-foreground" data-list-loved={list.loved.length}><Heart className="h-3.5 w-3.5 fill-current" />{list.loved.length} loved</span>}
      </div>
      <ul className="mt-2 text-sm">{list.picks.map((pick) => { const loved = list.loved.some((item) => item.handle === pick.handle); return <li key={pick.handle} className={`flex items-center gap-2 py-0.5 ${loved ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{loved ? <Heart className="h-3.5 w-3.5 fill-current text-gold" /> : <span className="inline-block h-3.5 w-3.5" />}{pick.name}</li>; })}</ul>
      {!list.revoked && <div className="mt-3 grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" className="min-h-11" onClick={() => copy(url)}><Copy className="mr-2 h-4 w-4" />{copied === url ? "Copied" : "Copy link"}</Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={revoke.isPending} onClick={() => { if (window.confirm(`Turn off ${list.clientName}'s link? They won't be able to open it.`)) revoke.mutate({ id: list.id }); }}>Turn off</Button>
      </div>}
    </li>;
  })}</ul>;
}

function Leads() {
  const { api, subscriber } = useOffice();
  const leads = api.inquiries.useQuery(undefined, { staleTime: 15_000 });
  if (leads.isLoading) return <p className="mt-6 text-sm text-muted-foreground">Loading leads…</p>;
  if (!leads.data?.length) return <p className="mt-6 rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground" data-leads-empty="true">{subscriber ? "No leads yet. Send a client a list, or share a form link from the Forms tab. Whoever writes in lands here, and in your own Follow Up Boss when it is connected." : "No inquiries yet. Put your link on your socials and they land here and in Follow Up Boss under your name."}</p>;
  return <ul className="mt-4 space-y-3" data-leads="true">{leads.data.map((lead) => <li key={lead.id} className="rounded-2xl border border-border bg-card p-4">
    <div className="flex items-start justify-between gap-3"><h3 className="font-serif text-lg font-semibold text-foreground">{lead.name}</h3><span className="shrink-0 text-xs text-muted-foreground">{shortDate(lead.at)}</span></div>
    {lead.community && <p className="text-sm text-foreground">Asked about {lead.community.name}</p>}
    <p className="mt-1 text-sm text-muted-foreground">{[lead.moveInDate ? `Move-in ${lead.moveInDate}` : null, lead.budget ? `${money(lead.budget)}/mo` : null, lead.beds ? `${lead.beds} bed` : null, lead.areas].filter(Boolean).join(" · ") || "No details given"}</p>
    {lead.message && <p className="mt-1 text-sm text-foreground">“{lead.message}”</p>}
    {lead.form && <dl className="mt-2 space-y-1 rounded-xl bg-secondary px-3 py-2 text-sm" data-lead-answers={lead.form.answers.length}>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Form: {lead.form.title}</dt>
      {lead.form.answers.map((entry) => <dd key={entry.label} className="text-foreground"><span className="text-muted-foreground">{entry.label}</span> {entry.answer}</dd>)}
    </dl>}
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {lead.phoneE164 && <a href={`tel:${lead.phoneE164}`} className="inline-flex min-h-11 items-center rounded-xl bg-gold px-4 text-sm font-semibold text-primary-foreground">Call</a>}
      {lead.phoneE164 && <a href={`sms:${lead.phoneE164}`} className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 text-sm font-medium text-foreground">Text</a>}
      <span className="text-xs text-muted-foreground">{subscriber ? (lead.inFollowUpBoss ? "In your Follow Up Boss" : "Only here: not in your Follow Up Boss") : lead.inFollowUpBoss ? "In Follow Up Boss" : "Not in Follow Up Boss yet"}</span>
    </div>
  </li>)}</ul>;
}

function LoadPay({ onLoaded }: { onLoaded: () => void }) {
  const { api } = useOffice();
  const [text, setText] = useState("");
  const [market, setMarket] = useState<ApartmentMarket | "">("");
  const preview = api.bulkPreview.useMutation({ onError: (error) => toast.error(error.message) });
  const commit = api.bulkCommit.useMutation({ onSuccess: (result) => { toast.success(`${result.payChanged} pay set, ${result.created} new, ${result.updated} updated`); setText(""); preview.reset(); onLoaded(); }, onError: (error) => toast.error(error.message) });
  const data = preview.data;
  return <div className="mt-4" data-load-pay="true">
    <p className="text-sm text-muted-foreground">Paste rows from a sheet, header row included. It reads columns named Community, City, Commission, Flat fee, Bonus, Notes, Contact name, Contact phone / email, Address, ZIP, Website. Nothing changes until you tap Load.</p>
    <div className="mt-3"><Label htmlFor="bulk-market">Market for rows with no city it knows</Label><select id="bulk-market" className={`${selectClass} mt-1`} value={market} onChange={(event) => setMarket(event.target.value as ApartmentMarket | "")}><option value="">Leave those out</option>{APARTMENT_MARKETS.map((value) => <option key={value} value={value}>{APARTMENT_MARKET_LABELS[value]}</option>)}</select></div>
    <textarea aria-label="Rows to load" rows={8} value={text} onChange={(event) => { setText(event.target.value); if (data) preview.reset(); }} placeholder={"Community\tCity\tCommission\tNotes\nOak Park\tSan Antonio\t100%\tGuest card first"} className="mt-3 w-full rounded-xl border border-input bg-card px-3 py-2 font-mono text-sm" />
    <Button type="button" variant="outline" className="mt-2 min-h-12 w-full" disabled={!text.trim() || preview.isPending} onClick={() => preview.mutate({ text, defaultMarket: market || null })}>{preview.isPending ? "Reading…" : "Check it"}</Button>
    {data && <div className="mt-4" data-bulk-preview="true">
      <p className="text-sm font-medium text-foreground">{data.counts.update} to update · {data.counts.create} new · {data.counts.skip} left out{data.errors.length ? ` · ${data.errors.length} unreadable` : ""}</p>
      {data.errors.map((error) => <p key={`${error.line}-${error.message}`} className="mt-1 text-sm text-foreground">Line {error.line}: {error.message}</p>)}
      <ul className="mt-2 max-h-80 divide-y divide-border overflow-y-auto rounded-xl border border-border text-sm">{data.rows.slice(0, 300).map((row) => <li key={row.line} className="px-3 py-2">
        <div className="flex justify-between gap-3"><span className="min-w-0 truncate font-medium text-foreground">{row.name}{row.matchedName && row.matchedName !== row.name ? ` → ${row.matchedName}` : ""}</span><span className="shrink-0 text-muted-foreground">{row.action === "update" ? "update" : row.action === "create" ? "new" : "left out"} · {commissionLabel(row)}</span></div>
        {[row.reason, ...row.warnings].filter(Boolean).map((line) => <p key={line} className="text-xs text-muted-foreground">{line}</p>)}
      </li>)}</ul>
      {data.rows.length > 300 && <p className="mt-1 text-xs text-muted-foreground">Showing the first 300 of {data.rows.length}.</p>}
      <Button type="button" className="mt-3 min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90" disabled={commit.isPending || data.counts.update + data.counts.create === 0} onClick={() => commit.mutate({ text, defaultMarket: market || null, confirmed: true, makeLive: false })}>{commit.isPending ? "Loading…" : `Load ${data.counts.update + data.counts.create}`}</Button>
      <p className="mt-2 text-xs text-muted-foreground">New communities come in as drafts until you set them live.</p>
    </div>}
  </div>;
}

/** The office screens, for the team (the default) or for an outside agent on the subscription (inside an OfficeProvider that says so). */
export function OfficeScreens() {
  const { api, officeUtils, subscriber } = useOffice();
  const me = api.me.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const [tab, setTab] = useState<Tab>("Communities");
  // A new subscriber has typed in no pay yet, so they open on every community rather than an empty list.
  const [include, setInclude] = useState<"paying" | "all">(subscriber ? "all" : "paying");
  const [filters, setFilters] = useState<ApartmentFilters>({});
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [payFor, setPayFor] = useState<string | null>(null);
  const [reporting, setReporting] = useState<ReportPayStart | null>(null);
  const [editing, setEditing] = useState<CommunityForm | null>(null);
  const [sending, setSending] = useState(false);
  const [toolStart, setToolStart] = useState<LeasingStart | null>(null);
  /* The grid is the home screen on a wide screen (Dec 23, 2026, Peter: "how the spreadsheet looks"); a phone always gets the cards. */
  const [view, setView] = useState<"cards" | "table">("table");
  const [sort, setSort] = useState<GridSort>(GRID_DEFAULT_SORT);
  const [everyone, setEveryone] = useState(false);
  const [toolsOpened, setToolsOpened] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const catalog = api.catalog.useQuery({ include, sort: "pay" }, { enabled: me.isSuccess, staleTime: 30_000 });
  const { copied, copy } = useCopy();
  const refresh = () => { void officeUtils.catalog.invalidate(); };

  const all = (catalog.data?.apartments ?? []) as LocatorApartment[];
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    return sortGrid(all.filter((apartment) => matchesFilters(apartment, filters) && (!term || `${apartment.named.name} ${apartment.named.address} ${apartment.city} ${apartment.areaLabel ?? ""} ${apartment.named.managementCompany ?? ""} ${apartment.ref ?? ""}`.toLowerCase().includes(term))), sort);
  }, [all, filters, search, sort]);

  if (me.isLoading) return <main className="deals-light min-h-screen bg-background p-6 text-sm text-muted-foreground">Loading…</main>;
  if ((me.isError || !me.data) && subscriber) return <SignIn subscriber closed={me.error?.data?.code === "FORBIDDEN"} message={me.error?.data?.code === "FORBIDDEN" ? me.error.message : "Sign in to open your office: your clients, your lists and your leads."} />;
  if (me.isError || !me.data) return <SignIn message={me.error?.data?.code === "FORBIDDEN" ? me.error.message : "Sign in with the mobile number on the team list to see what communities pay, send lists and get your own link."} />;

  const linkUrl = me.data.linkPath ? absolute(me.data.linkPath) : null;
  const togglePick = (handle: string) => setPicked((current) => current.includes(handle) ? current.filter((item) => item !== handle) : current.length >= LIST_MAX_PICKS ? (toast.error(`A list holds ${LIST_MAX_PICKS} at most.`), current) : [...current, handle]);
  const openGuestCard = (handle: string) => { setToolStart({ kind: "guest_card", handle }); setToolsOpened(true); setTab("Tools"); };
  const embedCode = me.data.linkPath ? embedSnippet(window.location.origin, me.data.linkPath.split("/").pop() ?? "") : null;
  const shownHandles = matches.slice(0, shown).map((apartment) => apartment.handle);
  const pickAll = () => { const result = pickAllShown(picked, shownHandles); setPicked(result.picks); if (result.leftOut > 0) toast.error(`A list holds ${LIST_MAX_PICKS} at most. ${result.leftOut} not added.`); };
  const pickedApartments = picked.map((handle) => all.find((apartment) => apartment.handle === handle)).filter((apartment): apartment is LocatorApartment => Boolean(apartment));
  const payApartment = all.find((apartment) => apartment.handle === payFor) ?? null;

  return <main className="deals-light min-h-screen max-w-full overflow-x-clip bg-background pb-28" data-apartments-team="true">
    <header className="border-b border-border/70 bg-background/95 px-4 sm:px-6">
      <div className="mx-auto flex min-h-16 max-w-[1600px] flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
        <Link href={subscriber ? "/apartments/office" : "/apartments/team"} className="leading-none" data-office-name="true"><span className="block font-serif text-xl font-semibold text-foreground sm:text-2xl">Lifestyle Design <span className="text-gold">Locators</span></span><span className="mt-1 block text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Agent office</span></Link>
        {subscriber ? <a href="/apartments/agents" className="inline-flex min-h-11 items-center rounded-full border border-gold/70 bg-card px-4 text-sm font-medium text-foreground" data-office-account="true">My account</a> : linkUrl
          ? <button type="button" onClick={() => copy(linkUrl)} className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-gold/70 bg-card px-4 text-sm font-medium text-foreground" data-locator-link="true"><Copy className="h-4 w-4 shrink-0 text-gold" /><span className="truncate">{copied === linkUrl ? "Copied" : `Your link: ${linkUrl.replace(/^https?:\/\//, "")}`}</span></button>
          : <span className="text-xs text-muted-foreground">Your link shows here once your name is on the team list.</span>}
        {embedCode && <button type="button" onClick={() => copy(embedCode)} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm text-foreground" data-embed-code="true"><Copy className="h-4 w-4 shrink-0 text-gold" />{copied === embedCode ? "Copied" : "Copy search for my website"}</button>}
      </div>
    </header>

    <section className="mx-auto max-w-[1600px] px-4 pt-5 sm:px-6">
      {subscriber
        ? <p className="text-sm text-muted-foreground" data-office-hello="subscriber">Hi {me.data.firstName}. This is your office: your clients, your lists and your leads. Nobody else sees them.</p>
        : <p className="text-sm text-muted-foreground">Hi {me.data.firstName}. {me.data.teamLead ? "Team lead: you see everyone's lists and leads." : "Put your link on your socials. Whoever inquires through it is your lead."} <Link href="/apartments" className="text-gold underline">What renters see</Link></p>}
      <div className="mt-4 flex gap-1 overflow-x-auto rounded-xl border border-border bg-card p-1" role="tablist">
        {TABS.filter((name) => (subscriber ? SUBSCRIBER_TABS.includes(name) : name === "Books" ? me.data.books : name === "Robot" ? me.data.robot : true)).map((name) => <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => { setTab(name); if (name === "Tools") setToolsOpened(true); }} className={`min-h-11 shrink-0 flex-1 whitespace-nowrap rounded-lg px-3 text-sm font-medium ${tab === name ? "bg-gold text-primary-foreground" : "text-foreground"}`}>{name}</button>)}
      </div>

      {tab === "Communities" && <>
        <OfficeDashboard teamLead={me.data.teamLead} everyone={everyone} onEveryone={setEveryone} onOpen={setTab} paying={catalog.data && include === "paying" ? all.length : null} />
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Input aria-label="Search by name or street" placeholder="Search name, street, management or a renter's # number" value={search} onChange={(event) => { setSearch(event.target.value); setShown(PAGE); }} className="col-span-2 min-h-12 text-base" />
          <select aria-label="Market" className={selectClass} value={filters.market ?? ""} onChange={(event) => setFilters({ ...filters, market: (event.target.value || null) as ApartmentMarket | null })}><option value="">All areas</option>{APARTMENT_MARKETS.map((market) => <option key={market} value={market}>{APARTMENT_MARKET_LABELS[market]}</option>)}</select>
          <select aria-label="Which communities" className={selectClass} value={include} onChange={(event) => setInclude(event.target.value as "paying" | "all")}><option value="paying">{subscriber ? "My pay on file" : "Pay on file"}</option><option value="all">{subscriber ? "All communities" : "All, with drafts"}</option></select>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">{(Object.entries(APARTMENTS_COPY.needs) as [SecondChanceKey, string][]).map(([key, label]) => <button key={key} type="button" aria-pressed={Boolean(filters[key])} onClick={() => setFilters({ ...filters, [key]: !filters[key] })} className={`min-h-10 rounded-full border px-3 text-sm ${filters[key] ? "border-gold bg-gold text-primary-foreground" : "border-gold/60 bg-card text-foreground"}`}>{label}</button>)}</div>
        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-foreground" data-locator-count="true">{catalog.isLoading ? "Loading…" : `${matches.length.toLocaleString("en-US")} communities${sort.key === "pay" ? ", best pay first" : ""}`}{catalog.data && include === "paying" && catalog.data.withoutPay > 0 ? ` · ${catalog.data.withoutPay.toLocaleString("en-US")} more with no pay on file` : ""}</p>
          <div className="flex shrink-0 items-center gap-2">
            <div className="hidden rounded-xl border border-border bg-card p-1 lg:flex" role="group" aria-label="View">{(["table", "cards"] as const).map((name) => <button key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)} className={`min-h-9 rounded-lg px-3 text-sm font-medium ${view === name ? "bg-gold text-primary-foreground" : "text-foreground"}`} data-view={name}>{name === "table" ? "Grid" : "Cards"}</button>)}</div>
            {!subscriber && <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditing(blankCommunity)}><Plus className="mr-1 h-4 w-4" />Add</Button>}
          </div>
        </div>
        {!catalog.isLoading && matches.length === 0 && <p className="mt-4 rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground" data-locator-empty="true">{all.length === 0 && include === "paying" ? (subscriber ? "You have not typed in any pay yet. Switch to All communities, find one and tap Pay to add what it pays you." : "No pay on file yet. Load it on the Load pay tab, or switch to All to see the drafts.") : "Nothing matches. Clear a filter or the search."}</p>}
        {view === "table" && matches.length > 0 && <div className="hidden lg:block"><OfficeGrid apartments={matches.slice(0, shown)} picked={picked} sort={sort} onSort={setSort} onPick={togglePick} onPickAll={pickAll} onClearShown={() => setPicked((current) => current.filter((handle) => !shownHandles.includes(handle)))} onEditPay={setPayFor} onEdit={(handle) => { const found = all.find((apartment) => apartment.handle === handle); if (found) setEditing(fromApartment(found)); }} onGuestCard={openGuestCard} /></div>}
        <div className={`mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3 ${view === "table" ? "lg:hidden" : ""}`}>{matches.slice(0, shown).map((apartment) => <CommunityCard key={apartment.handle} apartment={apartment} picked={picked.includes(apartment.handle)} onPick={() => togglePick(apartment.handle)} onEditPay={() => setPayFor(apartment.handle)} onEdit={() => setEditing(fromApartment(apartment))} onGuestCard={() => openGuestCard(apartment.handle)} />)}</div>
        {matches.length > shown && <div className="mt-6 text-center"><Button type="button" variant="outline" className="min-h-12 px-8" onClick={() => setShown((current) => current + PAGE)}>Show more ({(matches.length - shown).toLocaleString("en-US")} left)</Button></div>}
      </>}
      {toolsOpened && <div hidden={tab !== "Tools"}><LeasingTools me={{ name: me.data.name, email: me.data.email, phoneE164: me.data.phoneE164 }} communities={all} start={toolStart} onStarted={() => setToolStart(null)} /></div>}
      {tab === "Leases" && <Leases communities={all} broker={me.data.broker} onTool={(start) => { setToolStart(start); setToolsOpened(true); setTab("Tools"); }} onReportPay={setReporting} />}
      {tab === "Books" && me.data.books && <Books />}
      {tab === "Lists" && <Lists />}
      {tab === "Leads" && <Leads />}
      {tab === "Forms" && <LeadForms />}
      {tab === "Load pay" && !subscriber && <LoadPay onLoaded={refresh} />}
      {tab === "Robot" && !subscriber && me.data.robot && <Robot />}
    </section>

    {picked.length > 0 && tab === "Communities" && <PickTray picks={pickedApartments} onRemove={togglePick} onClear={() => setPicked([])} onSend={() => setSending(true)} />}

    {payApartment && <PaySheet apartment={payApartment} onClose={() => setPayFor(null)} onSaved={refresh} onReport={() => { setReporting({ handle: payApartment.handle, name: payApartment.named.name, apartment: payApartment }); setPayFor(null); }} />}
    {reporting && !subscriber && <ReportPaySheet start={reporting} onClose={() => setReporting(null)} onSaved={() => { refresh(); void officeUtils.history.invalidate(); }} />}
    {editing && !subscriber && <CommunitySheet initial={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    {sending && <SendListSheet picks={pickedApartments} firstName={me.data.firstName} onClose={() => { setSending(false); }} onSent={() => { setPicked([]); void officeUtils.lists.invalidate(); }} />}
  </main>;
}

/** /apartments/team: the team's office. */
export default function ApartmentsTeam() {
  return <OfficeScreens />;
}
