import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Building2, Heart, LocateFixed, MapPin, Menu, SlidersHorizontal, Truck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MapView } from "@/components/Map";
import { Sheet } from "@/components/apartments/Sheet";
import { trpc } from "@/lib/trpc";
import { APARTMENT_MARKETS, APARTMENT_MARKET_LABELS, centralDate, confirmedFor, matchesFilters, planOpening, type ApartmentFilters, type ApartmentMarket, type PublicApartment } from "@shared/apartments";
import { APARTMENTS_COPY, bedName, bedsLabel, checkedLabel, distanceMiles, openingLabel, rentLabel, secondChanceChips, type SecondChanceKey } from "@/lib/apartments";
import { SITE } from "@shared/site";
import { TREC_CONSUMER_NOTICE_URL, renterNoticeLine, type RenterNotices } from "@shared/apartmentsSubscription";
import { AGENT_PAGE_CLOSED } from "@shared/apartmentsAgentPage";
import { afterFormTick, formNeeds } from "@shared/apartmentsFormNeeds";
import { RENTER_SORTS, RENTER_SORT_LABELS, cardRef, showsMap, sortMatches, type RenterSort } from "@shared/apartmentsBrowse";

/**
 * Apartments (Dec 21, 2026). The renter's page: every live community, on the
 * Builder Deals look (same light shell, gold, cards). What a community pays is
 * never sent to this page; the locator's view is /apartments/team.
 */

type Needs = Record<SecondChanceKey, boolean>;
const NEED_KEYS = Object.keys(APARTMENTS_COPY.needs) as SecondChanceKey[];

function readParams() {
  const params = new URLSearchParams(window.location.search);
  const slug = params.get("a")?.trim().toLowerCase() ?? "";
  const token = (name: string) => { const value = params.get(name)?.trim() ?? ""; return /^[a-f0-9]{48}$/.test(value) ? value : undefined; };
  // embed=1 is a locator's search inside their own website: our header is hidden, the brokerage notices stay.
  // p is an outside agent's own search page (/apartments/with/<name>). It is passed on as typed: the server says whether that
  // page is open, and a name nobody has shows "This page is closed", never our own page.
  const page = params.has("p") ? (params.get("p") ?? "").trim().toLowerCase().slice(0, 60) || "closed" : undefined;
  return { p: page, a: page === undefined && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 80 ? slug : undefined, list: page === undefined ? token("list") : undefined, embed: params.get("embed") === "1", src: params.get("src")?.slice(0, 120) ?? undefined };
}

function ApartmentsHeader() {
  const [open, setOpen] = useState(false);
  return <header className="relative z-40 border-b border-border/70 bg-background/95 px-4 backdrop-blur sm:px-6" data-apartments-header="true">
    <div className="mx-auto flex min-h-16 max-w-[1600px] items-center justify-between gap-4">
      <Link href="/" className="inline-flex flex-col font-serif text-[1.45rem] font-semibold leading-none text-foreground sm:text-2xl">Lifestyle Design Realty<span aria-hidden="true" className="mt-1.5 h-px w-2/3 bg-gold/70" /></Link>
      <button type="button" aria-expanded={open} aria-controls="apartments-menu" aria-label={APARTMENTS_COPY.menu} onClick={() => setOpen((value) => !value)} className="flex h-11 w-11 items-center justify-center rounded-full text-gold hover:bg-gold/10">{open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}</button>
    </div>
    {open && <nav id="apartments-menu" aria-label={APARTMENTS_COPY.menu} className="absolute right-4 top-full z-50 mt-1 w-64 overflow-hidden rounded-xl border border-border bg-card py-1 shadow-lg sm:right-6">
      <Link href="/" className="flex min-h-11 items-center px-4 text-sm text-foreground hover:bg-secondary">{APARTMENTS_COPY.mainSite}</Link>
      <Link href="/deals" className="flex min-h-11 items-center px-4 text-sm text-foreground hover:bg-secondary">{APARTMENTS_COPY.newHomes}</Link>
      <Link href="/apartments/team" className="flex min-h-11 items-center px-4 text-sm text-foreground hover:bg-secondary" data-apartments-locator-signin="true">{APARTMENTS_COPY.locatorSignIn}</Link>
      <a href={SITE.iabsUrl} target="_blank" rel="noreferrer" className="flex min-h-11 items-center border-t border-border px-4 text-xs text-muted-foreground hover:bg-secondary">Information About Brokerage Services</a>
      <a href={SITE.cpnUrl} target="_blank" rel="noreferrer" className="flex min-h-11 items-center px-4 text-xs text-muted-foreground hover:bg-secondary">Consumer Protection Notice</a>
    </nav>}
  </header>;
}

function ApartmentsFooter() {
  return <footer className="border-t border-border/60 px-5 py-10 text-center text-[11px] leading-relaxed text-muted-foreground">
    <p>{APARTMENTS_COPY.footer}</p>
    <p className="mt-2"><a className="underline" href={SITE.iabsUrl} target="_blank" rel="noreferrer">Information About Brokerage Services</a> · <a className="underline" href={SITE.cpnUrl} target="_blank" rel="noreferrer">Consumer Protection Notice</a></p>
    <p className="mt-2" data-osm-credit="true">Apartment locations © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, available under the Open Database License.</p>
  </footer>;
}

/**
 * An outside agent's list: the page carries THEIR name and THEIR brokerage's notices. Lifestyle Design Realty's
 * name, menu and notices are not on it, so the renter is never told the wrong brokerage is serving them.
 */
function BrokerHeader({ notices }: { notices: RenterNotices }) {
  return <header className="border-b border-border/70 bg-background/95 px-4 sm:px-6" data-apartments-broker-header="true">
    <div className="mx-auto flex min-h-16 max-w-[1600px] flex-col justify-center py-2">
      <p className="break-words font-serif text-xl font-semibold leading-tight text-foreground sm:text-2xl">{notices.brokerage ?? notices.agent}</p>
      {notices.brokerage && <p className="break-words text-xs text-muted-foreground">{notices.agent}</p>}
    </div>
  </header>;
}

function BrokerFooter({ notices }: { notices: RenterNotices }) {
  return <footer className="border-t border-border/60 px-5 py-10 text-center text-[11px] leading-relaxed text-muted-foreground" data-apartments-broker-footer="true">
    <p className="break-words">{renterNoticeLine(notices)}</p>
    <p className="mt-2">{notices.iabsUrl && <><a className="underline" href={notices.iabsUrl} target="_blank" rel="noreferrer noopener" data-broker-iabs="true">Information About Brokerage Services</a> · </>}<a className="underline" href={TREC_CONSUMER_NOTICE_URL} target="_blank" rel="noreferrer">Consumer Protection Notice</a></p>
    <p className="mt-2" data-osm-credit="true">Apartment locations © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, available under the Open Database License.</p>
  </footer>;
}

function Photo({ apartment, className }: { apartment: PublicApartment; className: string }) {
  const [failed, setFailed] = useState(false);
  const photo = apartment.photos[0];
  if (!photo || failed) return <div className={`${className} flex items-center justify-center bg-secondary text-muted-foreground`} aria-hidden="true"><Building2 className="h-10 w-10 opacity-40" /></div>;
  return <img src={photo.url} alt={photo.caption ?? `${apartment.title} photo`} loading="lazy" decoding="async" onError={() => setFailed(true)} className={`${className} object-cover`} />;
}

/** The free movers or cleaning badge with its size in small words under it, so nobody expects a whole move paid for. */
function Perk({ boxed = false }: { boxed?: boolean }) {
  return <div className={boxed ? "mt-3 rounded-xl border border-gold/60 bg-gold/10 px-4 py-3" : "mt-2"} data-apartment-perk="true">
    <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground"><Truck className="h-4 w-4 shrink-0 text-gold" />{APARTMENTS_COPY.perk}</p>
    <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{APARTMENTS_COPY.perkSmall}</p>
  </div>;
}

/** A price for each bedroom count, side by side; the plain rent line when the plans have no prices. */
function Prices({ apartment, large = false }: { apartment: PublicApartment; large?: boolean }) {
  if (!apartment.rentByBeds.length) return <>
    <p className={`font-semibold text-foreground ${large ? "text-2xl" : "text-lg"}`}>{rentLabel(apartment)}</p>
    <p className="text-sm text-muted-foreground">{bedsLabel(apartment)}</p>
  </>;
  return <dl className="flex flex-wrap gap-x-4 gap-y-2" data-apartment-prices="true">
    {apartment.rentByBeds.map((row) => <div key={row.beds} className="border-l border-border pl-3 first:border-l-0 first:pl-0">
      <dd className={`font-semibold leading-tight text-foreground ${large ? "text-xl" : "text-base"}`}>${row.from.toLocaleString("en-US")}+</dd>
      <dt className="text-xs text-muted-foreground">{bedName(row.beds, true)}</dt>
    </div>)}
  </dl>;
}

/**
 * One community in the list. Wide screens: photo on the left, the facts on the right (the layout renters know
 * from the big apartment sites). Phones: photo on top.
 */
function Card({ apartment, miles, onOpen, onAsk, loved, onLove }: { apartment: PublicApartment; miles: number | null; onOpen: () => void; onAsk: () => void; loved?: boolean; onLove?: (loved: boolean) => void }) {
  const chips = secondChanceChips(apartment.secondChance);
  return <article className="relative min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-sm" data-apartment-card={apartment.handle}>
    <header className="flex items-start justify-between gap-3 px-4 pt-4">
      <button type="button" onClick={onOpen} className="min-w-0 text-left">
        <h3 className="break-words font-serif text-xl font-semibold leading-tight text-foreground">{apartment.title}</h3>
        {/* Names are hidden, so many cards share a title: a short reference tells them apart and can be quoted to a locator. */}
        {!apartment.named && apartment.ref && <p className="mt-0.5 break-words text-xs font-semibold uppercase tracking-wide text-gold" data-apartment-ref={apartment.ref}>{cardRef(apartment)}</p>}
        <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground"><MapPin className="h-3.5 w-3.5 shrink-0 text-gold" />{[apartment.areaLabel, apartment.city].filter(Boolean).join(", ")}{miles !== null && <span className="ml-1">· {miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi</span>}</p>
      </button>
      {onLove && <button type="button" aria-pressed={Boolean(loved)} onClick={() => onLove(!loved)} data-apartment-love={loved ? "on" : "off"} className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold ${loved ? "border-gold bg-gold text-primary-foreground" : "border-border bg-card text-foreground"}`}><Heart className={`h-4 w-4 ${loved ? "fill-current" : ""}`} />{loved ? APARTMENTS_COPY.loved : APARTMENTS_COPY.love}</button>}
    </header>
    <div className="grid gap-4 p-4 sm:grid-cols-[minmax(0,44%)_minmax(0,1fr)]">
      <button type="button" onClick={onOpen} className="block self-start overflow-hidden rounded-xl text-left" aria-label={`${APARTMENTS_COPY.details}: ${apartment.title}`}>
        <Photo apartment={apartment} className="aspect-[4/3] w-full" />
      </button>
      <div className="flex min-w-0 flex-col">
        <Prices apartment={apartment} />
        {apartment.specials && <p className="mt-3 inline-flex max-w-full self-start rounded-full bg-gold/10 px-3 py-1 text-xs font-semibold text-gold" data-apartment-special="true">{apartment.specials}</p>}
        {apartment.moveInPerk && <Perk />}
        {apartment.openPlans !== null && <p className={`mt-2 text-sm ${apartment.openPlans > 0 ? "font-medium text-foreground" : "text-muted-foreground"}`} data-apartment-open-plans={apartment.openPlans}>{APARTMENTS_COPY.plansOpen(apartment.openPlans)}</p>}
        {chips.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{chips.map((chip) => <span key={chip} className="rounded-full border border-gold/60 px-2.5 py-0.5 text-[11px] font-medium text-gold">{chip}</span>)}</div>}
        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={onOpen}>{APARTMENTS_COPY.details}</Button>
          <Button type="button" className="min-h-11 flex-1 bg-gold text-primary-foreground hover:bg-gold/90" onClick={onAsk}>{APARTMENTS_COPY.ask}</Button>
        </div>
      </div>
    </div>
  </article>;
}

function DetailSheet({ handle, list, page, fallback, onClose, onAsk }: { handle: string; list?: string; page?: string; fallback: PublicApartment; onClose: () => void; onAsk: () => void }) {
  const query = trpc.apartments.community.useQuery({ handle, list, p: page }, { staleTime: 60_000 });
  const apartment = (query.data as PublicApartment | undefined) ?? fallback;
  const chips = secondChanceChips(apartment.secondChance);
  const today = centralDate();
  const bedCounts = Array.from(new Set(apartment.floorplans.map((plan) => plan.beds))).sort((a, b) => a - b);
  const [bedTab, setBedTab] = useState<number | null>(null);
  const plans = bedTab === null ? apartment.floorplans : apartment.floorplans.filter((plan) => plan.beds === bedTab);
  const size = apartment.sqftMin !== null && apartment.sqftMax !== null && apartment.sqftMax > apartment.sqftMin ? `${apartment.sqftMin.toLocaleString("en-US")} to ${apartment.sqftMax.toLocaleString("en-US")}` : (apartment.sqftMin ?? apartment.sqftMax)?.toLocaleString("en-US") ?? null;
  const facts = [
    { label: APARTMENTS_COPY.summaryRent, value: rentLabel(apartment).replace("/mo", "") },
    { label: APARTMENTS_COPY.summaryBeds, value: bedsLabel(apartment) },
    ...(size ? [{ label: APARTMENTS_COPY.summarySize, value: size }] : []),
    ...(apartment.yearBuilt ? [{ label: APARTMENTS_COPY.summaryBuilt, value: String(apartment.yearBuilt) }] : []),
  ];
  return <Sheet title={apartment.title} onClose={onClose} wide>
    {apartment.photos.length > 0
      ? <div className="-mx-5 flex snap-x snap-mandatory gap-2 overflow-x-auto px-5 pb-2" data-apartment-photos={apartment.photos.length}>
        {apartment.photos.map((photo, index) => <img key={photo.url} src={photo.url} alt={photo.caption ?? `${apartment.title} photo ${index + 1}`} loading={index < 2 ? "eager" : "lazy"} className="h-56 w-[85%] shrink-0 snap-center rounded-xl object-cover sm:h-72 sm:w-[70%]" />)}
      </div>
      : <div className="flex h-40 items-center justify-center rounded-xl bg-secondary text-sm text-muted-foreground">{APARTMENTS_COPY.photosSoon}</div>}
    <p className="mt-4 flex items-center gap-1.5 text-sm text-muted-foreground"><MapPin className="h-4 w-4 shrink-0 text-gold" />{apartment.named ? [apartment.named.address, apartment.city, apartment.named.zip].filter(Boolean).join(", ") : [apartment.areaLabel, apartment.city].filter(Boolean).join(", ")}</p>
    <dl className="mt-3 grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-xl border border-border sm:grid-cols-4 sm:divide-y-0" data-apartment-summary="true">
      {facts.map((fact) => <div key={fact.label} className="px-3 py-3 text-center">
        <dt className="text-[11px] uppercase tracking-widest text-muted-foreground">{fact.label}</dt>
        <dd className="mt-1 text-sm font-semibold text-foreground">{fact.value}</dd>
      </div>)}
    </dl>
    {apartment.specials && <p className="mt-3 rounded-xl bg-gold/10 px-4 py-3 text-sm font-semibold text-gold" data-apartment-special="true">{apartment.specials}</p>}
    {apartment.moveInPerk && <Perk boxed />}
    {chips.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{chips.map((chip) => <span key={chip} className="rounded-full border border-gold/60 px-2.5 py-0.5 text-xs font-medium text-gold">{chip}</span>)}</div>}
    {apartment.floorplans.length > 0 && <div className="mt-5" data-apartment-floorplans={apartment.floorplans.length}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-[11px] uppercase tracking-widest text-muted-foreground">{APARTMENTS_COPY.floorPlans}</h3>
        {apartment.plansCheckedOn && <p className="text-[11px] text-muted-foreground" data-apartment-checked={apartment.plansCheckedOn}>{APARTMENTS_COPY.plansChecked(checkedLabel(apartment.plansCheckedOn, today))}</p>}
      </div>
      {bedCounts.length > 1 && <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={APARTMENTS_COPY.bedrooms}>
        {[null, ...bedCounts].map((beds) => <button key={beds ?? "all"} type="button" aria-pressed={bedTab === beds} onClick={() => setBedTab(beds)} className={`min-h-10 rounded-full border px-4 text-sm font-medium ${bedTab === beds ? "border-gold bg-gold text-primary-foreground" : "border-border bg-card text-foreground"}`}>{beds === null ? APARTMENTS_COPY.allPlans : bedName(beds, true)}</button>)}
      </div>}
      <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
        {plans.map((plan, index) => {
          const opening = openingLabel(planOpening(plan, today));
          return <li key={`${plan.name}-${index}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 px-4 py-3 text-sm">
            <span className="font-medium text-foreground">{plan.name}</span>
            <span className="text-right font-semibold text-foreground">{rentLabel({ rentMin: plan.rentMin, rentMax: plan.rentMax })}</span>
            <span className="text-muted-foreground">{plan.beds === 0 ? "Studio" : `${plan.beds} bed`}{plan.baths ? ` · ${plan.baths} bath` : ""}{plan.sqft ? ` · ${plan.sqft.toLocaleString("en-US")} sq ft` : ""}</span>
            <span className={`text-right text-xs ${opening.tone === "open" ? "font-semibold text-foreground" : "text-muted-foreground"}`} data-plan-opening={opening.tone}>{opening.text}</span>
          </li>;
        })}
      </ul>
    </div>}
    {apartment.amenities.length > 0 && <div className="mt-5">
      <h3 className="text-[11px] uppercase tracking-widest text-muted-foreground">{APARTMENTS_COPY.amenities}</h3>
      <ul className="mt-2 flex flex-wrap gap-1.5">{apartment.amenities.map((item) => <li key={item} className="rounded-full bg-secondary px-3 py-1 text-xs text-foreground">{item}</li>)}</ul>
    </div>}
    {apartment.petPolicy && <p className="mt-4 text-sm text-muted-foreground"><span className="font-medium text-foreground">{APARTMENTS_COPY.pets}:</span> {apartment.petPolicy}</p>}
    {!apartment.named && <p className="mt-5 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">{APARTMENTS_COPY.nameAfterAsk}</p>}
    <div className="sticky -bottom-4 -mx-5 mt-5 border-t border-border bg-background px-5 pb-4 pt-3">
      <Button type="button" className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90" onClick={onAsk}>{APARTMENTS_COPY.ask}</Button>
    </div>
  </Sheet>;
}

function InquireSheet({ apartment, consentText, params, needs, onNeedTick, picked, policies, onClose }: { apartment: PublicApartment | null; consentText: string; params: ReturnType<typeof readParams>; needs: Needs; /** Told of every tick and untick of a second-chance box, so a box they unticked is never ticked for them again. */ onNeedTick: (key: SecondChanceKey, checked: boolean) => void; /** What they already picked in the search, so they are not asked twice. */ picked: { budget: number | null; beds: number | null; area: string | null }; /** Our own page links the privacy policy and terms; an outside agent's page shows nothing of ours. */ policies: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ name: "", phone: "", email: "", moveInDate: "", budget: picked.budget ? `$${picked.budget.toLocaleString("en-US")}` : "", beds: picked.beds === null ? "" : picked.beds === 0 ? "Studio" : picked.beds >= 4 ? "4+" : String(picked.beds), areas: picked.area ?? "", message: "", website: "" });
  const [agreed, setAgreed] = useState(false);
  const [wants, setWants] = useState<Needs>(needs);
  const [sent, setSent] = useState<{ locatorFirstName: string | null } | null>(null);
  const submit = trpc.apartments.inquire.useMutation({
    onSuccess: (result) => setSent({ locatorFirstName: "locatorFirstName" in result ? result.locatorFirstName ?? null : null }),
    onError: (error) => toast.error(error.message || APARTMENTS_COPY.sendFailed),
  });
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const title = apartment ? `${APARTMENTS_COPY.askAbout} ${apartment.title}` : APARTMENTS_COPY.generalTitle;
  if (sent) return <Sheet title={APARTMENTS_COPY.sentTitle} onClose={onClose}>
    <p className="text-base text-foreground" data-apartment-sent="true">{sent.locatorFirstName ? APARTMENTS_COPY.sentWith(sent.locatorFirstName) : APARTMENTS_COPY.sent}</p>
    <Button type="button" className="mt-5 min-h-12 w-full" variant="outline" onClick={onClose}>{APARTMENTS_COPY.keepLooking}</Button>
  </Sheet>;
  const budget = Number(form.budget.replace(/[^0-9]/g, ""));
  return <Sheet title={title} onClose={onClose}>
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      submit.mutate({
        handle: apartment?.handle, name: form.name.trim(), phone: form.phone.trim(), email: form.email.trim() || undefined, moveInDate: form.moveInDate || undefined,
        budget: budget >= 200 && budget <= 20000 ? budget : undefined, beds: form.beds || undefined, areas: form.areas.trim() || undefined, message: form.message.trim() || undefined,
        needs: NEED_KEYS.filter((key) => wants[key]), consent: true, website: form.website || undefined, a: params.a, list: params.list, p: params.p, src: params.src,
      });
    }}>
      <div><Label htmlFor="apt-name">{APARTMENTS_COPY.name}</Label><Input id="apt-name" required minLength={2} maxLength={190} autoComplete="name" value={form.name} onChange={set("name")} className="mt-1 min-h-12 text-base" /></div>
      <div><Label htmlFor="apt-phone">{APARTMENTS_COPY.phone}</Label><Input id="apt-phone" required type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={set("phone")} className="mt-1 min-h-12 text-base" /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="apt-move">{APARTMENTS_COPY.moveIn}</Label><Input id="apt-move" type="date" value={form.moveInDate} onChange={set("moveInDate")} className="mt-1 min-h-12 text-base" /></div>
        <div><Label htmlFor="apt-budget">{APARTMENTS_COPY.budget}</Label><Input id="apt-budget" inputMode="numeric" placeholder="$1,500" value={form.budget} onChange={set("budget")} className="mt-1 min-h-12 text-base" /></div>
      </div>
      {!apartment && <>
        <div><Label htmlFor="apt-beds">{APARTMENTS_COPY.bedrooms}</Label><select id="apt-beds" value={form.beds} onChange={set("beds")} className="mt-1 min-h-12 w-full rounded-md border border-input bg-card px-3 text-base">{["", "Studio", "1", "2", "3", "4+"].map((value) => <option key={value} value={value}>{value || APARTMENTS_COPY.any}</option>)}</select></div>
        <div><Label htmlFor="apt-areas">{APARTMENTS_COPY.areas}</Label><Input id="apt-areas" maxLength={255} placeholder={APARTMENTS_COPY.areasHint} value={form.areas} onChange={set("areas")} className="mt-1 min-h-12 text-base" /></div>
      </>}
      <fieldset className="rounded-xl border border-gold/50 p-3">
        <legend className="px-1 text-sm font-semibold text-foreground">{APARTMENTS_COPY.needsTitle}</legend>
        <p className="mb-1 text-xs text-muted-foreground">{APARTMENTS_COPY.needsOptional}</p>
        <div className="grid grid-cols-2 gap-x-2">{NEED_KEYS.map((key) => <label key={key} className="flex min-h-[44px] items-center gap-2 py-3 text-sm leading-5 text-foreground"><input type="checkbox" checked={wants[key]} onChange={(event) => { const checked = event.target.checked; setWants((current) => ({ ...current, [key]: checked })); onNeedTick(key, checked); }} className="h-5 w-5 accent-[var(--gold)]" />{APARTMENTS_COPY.needs[key]}</label>)}</div>
      </fieldset>
      <div><Label htmlFor="apt-message">{APARTMENTS_COPY.message}</Label><textarea id="apt-message" maxLength={2000} rows={3} value={form.message} onChange={set("message")} className="mt-1 w-full rounded-md border border-input bg-card px-3 py-2 text-base" /></div>
      {/* Left empty by people. */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} className="absolute left-[-9999px] h-0 w-0 opacity-0" aria-hidden="true" />
      {/* Their own tick, never ticked for them: the agreement to be called and texted. */}
      <label className="flex min-h-11 items-start gap-3 text-[13px] leading-relaxed text-muted-foreground" data-apartment-consent="true">
        <input type="checkbox" required checked={agreed} onChange={(event) => setAgreed(event.target.checked)} className="mt-0.5 h-6 w-6 shrink-0 accent-[var(--gold)]" data-apartment-consent-box="true" />
        <span>{consentText}{policies && <> <a href="/privacy" target="_blank" rel="noreferrer" className="underline underline-offset-2">{APARTMENTS_COPY.policies.privacy}</a> · <a href="/terms" target="_blank" rel="noreferrer" className="underline underline-offset-2">{APARTMENTS_COPY.policies.terms}</a></>}</span>
      </label>
      <Button type="submit" disabled={submit.isPending} className="min-h-12 w-full bg-gold text-base font-semibold text-primary-foreground hover:bg-gold/90">{submit.isPending ? APARTMENTS_COPY.sending : APARTMENTS_COPY.send}</Button>
    </form>
  </Sheet>;
}

/** One general area on the map: every hidden community that shares a centre. */
export type MapArea = { key: string; lat: number; lng: number; miles: number; handles: string[]; place: string };
const areaKeyOf = (apartment: Pick<PublicApartment, "lat" | "lng">) => `${apartment.lat},${apartment.lng}`;

/**
 * The map. While names are hidden (Peter, Dec 28 2026: a radius, like the builder site, never a spot) it shows
 * shaded circles, one per general area with how many apartments are in it, and no pin anywhere; a tap on a
 * circle shows that area's apartments in the list. Once names are shown (a list a locator sent) it shows pins.
 * If the map cannot load, the list stays as it was and a line says so.
 */
function ApartmentsMap({ apartments, onOpen, onArea, picked = null, tall = false }: { apartments: PublicApartment[]; onOpen: (handle: string) => void; onArea?: (area: MapArea) => void; picked?: string | null; tall?: boolean }) {
  const [unavailable, setUnavailable] = useState(false);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markers = useRef<google.maps.marker.AdvancedMarkerElement[]>([]);
  const circles = useRef<google.maps.Circle[]>([]);
  const placed = useMemo(() => apartments.filter((apartment) => apartment.lat !== null && apartment.lng !== null).slice(0, 4000), [apartments]);
  const pins = useMemo(() => placed.filter((apartment) => apartment.areaMiles === null).slice(0, 600), [placed]);
  const areas = useMemo(() => {
    const byKey = new Map<string, MapArea>();
    for (const apartment of placed) {
      if (apartment.areaMiles === null) continue;
      const key = areaKeyOf(apartment);
      const area = byKey.get(key) ?? { key, lat: apartment.lat!, lng: apartment.lng!, miles: apartment.areaMiles, handles: [], place: apartment.areaLabel?.trim() || apartment.city };
      area.handles.push(apartment.handle);
      byKey.set(key, area);
    }
    return Array.from(byKey.values());
  }, [placed]);
  const draw = () => {
    const map = mapRef.current;
    if (!map || !window.google?.maps?.marker) return;
    markers.current.forEach((marker) => { marker.map = null; });
    circles.current.forEach((circle) => circle.setMap(null));
    markers.current = [];
    circles.current = [];
    if (!pins.length && !areas.length) return;
    const bounds = new window.google.maps.LatLngBounds();
    for (const area of areas) {
      const centre = { lat: area.lat, lng: area.lng };
      const chosen = picked === area.key;
      const open = () => (area.handles.length === 1 && !onArea ? onOpen(area.handles[0]) : onArea ? onArea(area) : onOpen(area.handles[0]));
      const circle = new window.google.maps.Circle({ map, center: centre, radius: area.miles * 1609.344, fillColor: "#d3a63e", fillOpacity: chosen ? 0.34 : 0.18, strokeColor: "#836324", strokeOpacity: 0.9, strokeWeight: chosen ? 3 : 1.5, clickable: true });
      circle.addListener("click", open);
      circles.current.push(circle);
      // The number in the middle is a count, not a place: it sits on the centre every apartment in the area shares.
      const count = document.createElement("div");
      count.textContent = String(area.handles.length);
      count.setAttribute("data-area-count", String(area.handles.length));
      count.style.cssText = "min-width:30px;height:30px;padding:0 8px;border-radius:999px;background:#836324;color:#fff;font:600 13px/30px system-ui,sans-serif;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.25);cursor:pointer;transform:translateY(50%)";
      const marker = new window.google.maps.marker.AdvancedMarkerElement({ map, position: centre, content: count, title: `${area.handles.length} in this area, near ${area.place}` });
      marker.addListener("click", open);
      markers.current.push(marker);
      const reach = area.miles / 69;
      bounds.extend({ lat: area.lat + reach, lng: area.lng + reach });
      bounds.extend({ lat: area.lat - reach, lng: area.lng - reach });
    }
    for (const apartment of pins) {
      const position = { lat: apartment.lat!, lng: apartment.lng! };
      const marker = new window.google.maps.marker.AdvancedMarkerElement({ map, position, title: apartment.title });
      marker.addListener("click", () => onOpen(apartment.handle));
      markers.current.push(marker);
      bounds.extend(position);
    }
    if (pins.length === 1 && !areas.length) { map.setCenter(bounds.getCenter()); map.setZoom(13); } else map.fitBounds(bounds, 48);
  };
  useEffect(draw, [pins, areas, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  if (unavailable) return <p className="rounded-xl border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground" data-apartments-map="unavailable">{APARTMENTS_COPY.mapUnavailable}</p>;
  return <div className="overflow-hidden rounded-2xl border border-border" data-apartments-map="true">
    <MapView className={tall ? "h-[calc(100dvh-2rem)] min-h-[420px]" : "h-[60dvh] min-h-[360px]"} initialCenter={{ lat: 29.4252, lng: -98.4946 }} initialZoom={10} onMapReady={(map) => { mapRef.current = map; draw(); }} onUnavailable={() => setUnavailable(true)} />
    {areas.length > 0 && <p className="border-t border-border bg-card px-4 py-2 text-xs text-gold" data-apartments-area-note="true">{APARTMENTS_COPY.areaOnly(areas[0].miles)}</p>}
    {placed.length < apartments.length && <p className="border-t border-border bg-card px-4 py-2 text-xs text-muted-foreground">{APARTMENTS_COPY.mapPartial(placed.length, apartments.length)}</p>}
  </div>;
}

/** True on screens wide enough for the map and the list side by side. */
function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const change = () => setWide(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return wide;
}

const selectClass = "min-h-12 w-full rounded-xl border border-input bg-card px-3 text-base text-foreground";
const PAGE = 24;

export default function Apartments() {
  const [params] = useState(readParams);
  const query = trpc.apartments.catalog.useQuery({ a: params.a, list: params.list, p: params.p }, { staleTime: 60_000, refetchOnWindowFocus: false });
  const [filters, setFilters] = useState<ApartmentFilters>({});
  const [view, setView] = useState<"list" | "map">("list");
  const [sort, setSort] = useState<RenterSort>("best");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ handle: string | null } | null>(null);
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  /** The general area picked on the map: the list then shows only the apartments in it. */
  const [area, setArea] = useState<MapArea | null>(null);
  const wide = useWide();

  const all = (query.data?.apartments ?? []) as PublicApartment[];
  const needs = Object.fromEntries(NEED_KEYS.map((key) => [key, Boolean(filters[key])])) as Needs;
  // A second-chance need nobody is marked for yet narrows nothing: the listings stay and a card offers a personal search.
  const openNeeds = useMemo(() => NEED_KEYS.filter((key) => filters[key] && !all.some((apartment) => apartment.secondChance[key])), [all, filters]);
  const matchFilters = useMemo<ApartmentFilters>(() => ({ ...filters, ...Object.fromEntries(openNeeds.map((key) => [key, false])) }), [filters, openNeeds]);
  const matches = useMemo(() => {
    const kept = all.filter((apartment) => matchesFilters(apartment, matchFilters) && (!area || area.handles.includes(apartment.handle)));
    // Confirmed matches (a floor plan of the size picked, a rent in the budget picked) come first; the rest sit under "more we
    // can check". A second-chance box nobody is marked for yet confirms nothing.
    if (!here) return sortMatches(kept.map((apartment) => ({ apartment, miles: null as number | null, confirmed: confirmedFor(apartment, matchFilters, openNeeds.length > 0) })), sort, matchFilters.beds);
    return kept.map((apartment) => ({ apartment, miles: apartment.lat !== null && apartment.lng !== null ? distanceMiles(here, { lat: apartment.lat, lng: apartment.lng }) : null, confirmed: true }))
      .sort((a, b) => (a.miles ?? Number.POSITIVE_INFINITY) - (b.miles ?? Number.POSITIVE_INFINITY));
  }, [all, matchFilters, here, area, openNeeds, sort]);
  // With a size, a budget or an unanswered second-chance box picked, the count says how many are confirmed and how many are only "we can check".
  const confirmedCount = useMemo(() => matches.filter((match) => match.confirmed).length, [matches]);
  const narrowed = Boolean(matchFilters.maxRent) || (matchFilters.beds !== null && matchFilters.beds !== undefined) || openNeeds.length > 0;
  useEffect(() => setShown(PAGE), [filters, here, area, sort]);
  // A filter change can empty the picked area: the pick is dropped rather than leaving the renter on an empty list.
  useEffect(() => { if (area && !all.some((apartment) => area.handles.includes(apartment.handle) && matchesFilters(apartment, matchFilters))) setArea(null); }, [matchFilters, all]); // eslint-disable-line react-hooks/exhaustive-deps
  const mapApartments = useMemo(() => all.filter((apartment) => matchesFilters(apartment, matchFilters)), [all, matchFilters]);
  // A map with nothing on it is worse than no map (Houston and Dallas have no spots on file yet): it is left out.
  const onMap = useMemo(() => mapApartments.filter((apartment) => apartment.lat !== null && apartment.lng !== null).length, [mapApartments]);
  // Nor is a map with a handful of spots in one corner of a market (Austin had 5 of 904, all near one suburb).
  const hasMap = showsMap(all, matchFilters.market, onMap);
  const showMap = hasMap && (wide || view === "map");
  const showList = !hasMap || wide || view === "list";

  const markets = useMemo(() => APARTMENT_MARKETS.filter((market) => all.some((apartment) => apartment.market === market)), [all]);
  const byHandle = (handle: string | null) => (handle ? all.find((apartment) => apartment.handle === handle) ?? null : null);
  const locator = query.data?.locator ?? null;
  const notices = query.data?.notices ?? null;
  const list = query.data?.list ?? null;
  const anyNeed = Object.values(needs).some(Boolean);
  // A second-chance need is picked and nothing on the page has that answer on file: the page asks to find them instead of showing "0".
  const needDeadEnd = false;
  const nearMe = () => {
    if (here) { setHere(null); return; }
    if (!navigator.geolocation) { toast.error(APARTMENTS_COPY.noLocation); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => { setHere({ lat: position.coords.latitude, lng: position.coords.longitude }); setLocating(false); },
      () => { toast.error(APARTMENTS_COPY.noLocation); setLocating(false); },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  };
  const setNeed = (key: SecondChanceKey) => setFilters((current) => ({ ...current, [key]: !current[key] }));
  // Second-chance boxes they unticked inside a request form: never ticked for them again this visit (the filter itself stays).
  const [untickedNeeds, setUntickedNeeds] = useState<SecondChanceKey[]>([]);
  const [loved, setLoved] = useState<string[] | null>(null);
  const lovedNow = loved ?? list?.loved ?? [];
  const love = trpc.apartments.love.useMutation({ onSuccess: (result) => setLoved(result.loved), onError: (error) => toast.error(error.message) });
  const onLove = list && params.list ? (handle: string, value: boolean) => { setLoved(value ? [...lovedNow.filter((item) => item !== handle), handle] : lovedNow.filter((item) => item !== handle)); love.mutate({ list: params.list!, handle, loved: value }); } : null;
  const openApartment = byHandle(open);
  const consentText = query.data?.consentText ?? "";

  // An outside agent's page that is not open (they stopped the subscription, or the name is nobody's): one plain line. Nothing is
  // listed and no brokerage is named, ours included, so the renter is not passed to someone they did not choose.
  if (params.p && query.data?.closed) return <main className="deals-light min-h-screen max-w-full overflow-x-clip bg-background px-5" data-apartments-page="true" data-agent-page="closed">
    <div className="mx-auto max-w-md pt-[22vh] text-center">
      <Building2 className="mx-auto h-10 w-10 text-gold" />
      <h1 className="mt-3 font-serif text-3xl font-semibold text-foreground">{AGENT_PAGE_CLOSED.title}</h1>
      <p className="mt-2 text-base text-muted-foreground">{AGENT_PAGE_CLOSED.sub}</p>
    </div>
  </main>;
  // On an outside agent's page our own header and footer never show, not even while it loads.
  const ours = !params.p;

  return <main className="deals-light min-h-screen max-w-full overflow-x-clip bg-background" data-apartments-page="true" data-agent-page={params.p ? "open" : undefined}>
    {notices ? <BrokerHeader notices={notices} /> : ours && !params.embed && <ApartmentsHeader />}
    <section className={`mx-auto max-w-[1600px] px-4 pb-16 sm:px-6 ${params.embed ? "pt-4" : "pt-8"}`} data-apartments-embed={params.embed ? "true" : undefined}>
      {locator && <p className="eyebrow text-gold" data-apartments-locator="true">{list ? APARTMENTS_COPY.listFrom(locator.firstName, list.clientName) : APARTMENTS_COPY.sharedBy(locator.name)}{locator.brokerage ? ` · ${locator.brokerage}` : ""}</p>}
      <h1 className="mt-1 max-w-3xl font-serif text-3xl font-semibold leading-tight text-foreground sm:text-5xl">{list ? APARTMENTS_COPY.listTitle : APARTMENTS_COPY.title}</h1>
      <p className="mt-3 max-w-2xl text-base text-muted-foreground">{list?.note || APARTMENTS_COPY.sub}</p>

      {!list && (query.isLoading || all.length > 0) && <>
        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4" data-apartments-filters="true">
          <label className="text-[11px] uppercase tracking-widest text-muted-foreground">{APARTMENTS_COPY.market}
            <select className={`${selectClass} mt-1`} value={filters.market ?? ""} onChange={(event) => setFilters((current) => ({ ...current, market: (event.target.value || null) as ApartmentMarket | null }))}>
              <option value="">{APARTMENTS_COPY.allMarkets}</option>
              {(markets.length ? markets : APARTMENT_MARKETS).map((market) => <option key={market} value={market}>{APARTMENT_MARKET_LABELS[market]}</option>)}
            </select>
          </label>
          <label className="text-[11px] uppercase tracking-widest text-muted-foreground">{APARTMENTS_COPY.bedrooms}
            <select className={`${selectClass} mt-1`} value={filters.beds ?? ""} onChange={(event) => setFilters((current) => ({ ...current, beds: event.target.value === "" ? null : Number(event.target.value) }))}>
              <option value="">{APARTMENTS_COPY.any}</option>
              <option value="0">Studio+</option><option value="1">1+</option><option value="2">2+</option><option value="3">3+</option><option value="4">4+</option>
            </select>
          </label>
          <label className="text-[11px] uppercase tracking-widest text-muted-foreground">{APARTMENTS_COPY.maxRent}
            <select className={`${selectClass} mt-1`} value={filters.maxRent ?? ""} onChange={(event) => setFilters((current) => ({ ...current, maxRent: event.target.value === "" ? null : Number(event.target.value) }))}>
              <option value="">{APARTMENTS_COPY.any}</option>
              {[1000, 1250, 1500, 1750, 2000, 2500, 3000, 4000].map((rent) => <option key={rent} value={rent}>${rent.toLocaleString("en-US")}</option>)}
            </select>
          </label>
          <div className="flex items-end">
            <button type="button" onClick={nearMe} aria-pressed={Boolean(here)} disabled={locating} className={`inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-4 text-base font-medium ${here ? "border-gold bg-gold text-primary-foreground" : "border-gold/70 bg-card text-foreground"}`} data-apartments-near-me="true"><LocateFixed className="h-4 w-4" />{locating ? APARTMENTS_COPY.locating : here ? APARTMENTS_COPY.nearMeOn : APARTMENTS_COPY.nearMe}</button>
          </div>
        </div>

        <div className={`mt-4 rounded-2xl border-2 p-4 ${anyNeed ? "border-gold bg-gold/10" : "border-gold/60 bg-card"}`} data-apartments-second-chance="true">
          <p className="flex items-center gap-2 font-serif text-lg font-semibold text-foreground"><SlidersHorizontal className="h-4 w-4 text-gold" />{APARTMENTS_COPY.secondChanceTitle}</p>
          <p className="mt-1 text-sm text-muted-foreground">{APARTMENTS_COPY.secondChanceSub}</p>
          <div className="mt-3 flex flex-wrap gap-2">{NEED_KEYS.map((key) => <button key={key} type="button" aria-pressed={needs[key]} onClick={() => setNeed(key)} className={`min-h-11 rounded-full border px-4 text-sm font-medium ${needs[key] ? "border-gold bg-gold text-primary-foreground" : "border-gold/70 bg-background text-foreground"}`}>{APARTMENTS_COPY.needs[key]}</button>)}</div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2" data-apartments-toggles="true">
          {/* The free movers offer is this brokerage's own: no such filter on an outside agent's page. */}
          {ours && !notices && <button type="button" aria-pressed={Boolean(filters.perk)} onClick={() => setFilters((current) => ({ ...current, perk: !current.perk }))} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium ${filters.perk ? "border-gold bg-gold text-primary-foreground" : "border-border bg-card text-foreground"}`}><Truck className="h-4 w-4" />{APARTMENTS_COPY.perkOnly}</button>}
          <button type="button" aria-pressed={Boolean(filters.special)} onClick={() => setFilters((current) => ({ ...current, special: !current.special }))} className={`min-h-11 rounded-full border px-4 text-sm font-medium ${filters.special ? "border-gold bg-gold text-primary-foreground" : "border-border bg-card text-foreground"}`}>{APARTMENTS_COPY.specialOnly}</button>
        </div>
      </>}

      {openNeeds.length > 0 && !query.isLoading && <div className="mt-5 rounded-2xl border-2 border-gold bg-gold/10 px-5 py-5 text-center" data-apartments-need-card="true">
        <h2 className="font-serif text-xl font-semibold text-foreground">{APARTMENTS_COPY.needMatchTitle}</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{APARTMENTS_COPY.needMatchSub(openNeeds.map((key) => APARTMENTS_COPY.needs[key]))}</p>
        <Button type="button" className="mt-4 min-h-12 bg-gold px-6 text-base font-semibold text-primary-foreground hover:bg-gold/90" data-apartments-need-cta="true" onClick={() => setAsking({ handle: null })}>{APARTMENTS_COPY.needMatchCta}</Button>
      </div>}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        {(query.isLoading || all.length > 0) && !needDeadEnd && <p className="text-sm font-medium text-foreground" data-apartments-count="true">{query.isLoading ? APARTMENTS_COPY.loading : narrowed && !here ? APARTMENTS_COPY.countSplit(confirmedCount, matches.length - confirmedCount) : APARTMENTS_COPY.count(matches.length)}</p>}
        {/* Wide screens: a sort. Near me already orders by distance, and a sent list keeps the locator's order. */}
        {matches.length > 1 && wide && !here && !list && <label className="flex items-center gap-2 text-sm text-muted-foreground" data-apartments-sort="true">{APARTMENTS_COPY.sortBy}
          <select value={sort} onChange={(event) => setSort(event.target.value as RenterSort)} className="min-h-11 rounded-xl border border-input bg-card px-3 text-sm font-medium text-foreground">
            {RENTER_SORTS.map((option) => <option key={option} value={option}>{RENTER_SORT_LABELS[option]}</option>)}
          </select>
        </label>}
        {matches.length > 0 && !wide && hasMap && <div className="inline-flex rounded-xl border border-border bg-card p-1" role="group" aria-label={APARTMENTS_COPY.view}>
          {(["list", "map"] as const).map((mode) => <button key={mode} type="button" aria-pressed={view === mode} onClick={() => setView(mode)} className={`min-h-10 rounded-lg px-4 text-sm font-medium ${view === mode ? "bg-gold text-primary-foreground" : "text-foreground"}`}>{mode === "list" ? APARTMENTS_COPY.list : APARTMENTS_COPY.map}</button>)}
        </div>}
      </div>

      {query.isLoading && <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <div key={index} className="h-80 animate-pulse rounded-2xl bg-secondary" />)}</div>}
      {query.isError && <p className="mt-6 rounded-xl border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">{APARTMENTS_COPY.loadFailed}</p>}

      {!query.isLoading && !query.isError && matches.length === 0 && <div className="mt-6 rounded-2xl border border-border bg-card px-5 py-10 text-center" data-apartments-empty="true">
        <Building2 className="mx-auto h-10 w-10 text-gold" />
        <h2 className="mt-3 font-serif text-2xl font-semibold text-foreground">{all.length === 0 ? APARTMENTS_COPY.emptyTitle : needDeadEnd ? APARTMENTS_COPY.needMatchTitle : APARTMENTS_COPY.noMatchTitle}</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{all.length === 0 ? APARTMENTS_COPY.emptySub : needDeadEnd ? APARTMENTS_COPY.needMatchSub(NEED_KEYS.filter((key) => needs[key]).map((key) => APARTMENTS_COPY.needs[key])) : APARTMENTS_COPY.noMatchSub}</p>
        <Button type="button" className="mt-5 min-h-12 bg-gold px-6 text-base font-semibold text-primary-foreground hover:bg-gold/90" onClick={() => setAsking({ handle: null })}>{APARTMENTS_COPY.generalCta}</Button>
      </div>}

      {/* Wide screens: the map stays put on the left and the list scrolls on the right. Phones: one at a time, by the List / Map switch. */}
      {matches.length > 0 && <div className={wide && hasMap ? "mt-4 grid grid-cols-[minmax(0,52%)_minmax(0,1fr)] items-start gap-5" : "mt-4"} data-apartments-layout={wide && hasMap ? "split" : "single"}>
        {showMap && <div className={wide ? "sticky top-4" : ""}><ApartmentsMap apartments={mapApartments} onOpen={setOpen} onArea={(next) => { setArea((current) => (current?.key === next.key ? null : next)); if (!wide) setView("list"); }} picked={area?.key ?? null} tall={wide} />
        </div>}
        {showList && <div className="min-w-0">
          {area && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/60 bg-card px-4 py-3" data-apartments-area-picked={String(matches.length)}>
            <p className="min-w-0 break-words text-sm font-semibold text-foreground">{APARTMENTS_COPY.areaPicked(matches.length, area.place)}</p>
            <button type="button" onClick={() => setArea(null)} className="min-h-11 shrink-0 text-sm font-semibold text-gold underline underline-offset-2" data-apartments-area-clear="true">{APARTMENTS_COPY.areaClear}</button>
          </div>}
          <div className={wide && !hasMap ? "grid gap-4 sm:grid-cols-2 xl:grid-cols-3" : "grid gap-4"} data-apartments-grid="true">
            {matches.slice(0, shown).map(({ apartment, miles, confirmed }, index, list) => <Fragment key={apartment.handle}>
              {!confirmed && (index === 0 || list[index - 1].confirmed) && <div className="col-span-full rounded-xl border border-border bg-secondary/60 px-4 py-3" data-apartments-more="true">
                <h2 className="font-serif text-lg font-semibold text-foreground">{APARTMENTS_COPY.moreTitle}</h2>
                <p className="mt-0.5 text-sm text-muted-foreground">{APARTMENTS_COPY.moreSub}</p>
              </div>}
              <Card apartment={apartment} miles={miles} onOpen={() => setOpen(apartment.handle)} onAsk={() => setAsking({ handle: apartment.handle })} loved={lovedNow.includes(apartment.handle)} onLove={onLove ? (value) => onLove(apartment.handle, value) : undefined} />
            </Fragment>)}
          </div>
          {matches.length > shown && <div className="mt-6 text-center"><Button type="button" variant="outline" className="min-h-12 px-8 text-base" onClick={() => setShown((current) => current + PAGE)}>{APARTMENTS_COPY.more(matches.length - shown)}</Button></div>}
        </div>}
      </div>}

      {matches.length > 0 && <div className="mt-10 rounded-2xl border border-border bg-card px-5 py-8 text-center">
        <h2 className="font-serif text-2xl font-semibold text-foreground">{APARTMENTS_COPY.anyTitle}</h2>
        <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">{APARTMENTS_COPY.anySub}</p>
        <Button type="button" className="mt-4 min-h-12 bg-gold px-6 text-base font-semibold text-primary-foreground hover:bg-gold/90" onClick={() => setAsking({ handle: null })}>{APARTMENTS_COPY.generalCta}</Button>
      </div>}
    </section>
    {notices ? <BrokerFooter notices={notices} /> : ours && <ApartmentsFooter />}

    {openApartment && !asking && <DetailSheet handle={openApartment.handle} list={params.list} page={params.p} fallback={openApartment} onClose={() => setOpen(null)} onAsk={() => setAsking({ handle: openApartment.handle })} />}
    {asking && <InquireSheet key={asking.handle ?? "general"} apartment={byHandle(asking.handle)} consentText={consentText} params={params} needs={formNeeds(needs, untickedNeeds)} onNeedTick={(key, checked) => setUntickedNeeds((current) => afterFormTick(current, key, checked))} picked={{ budget: filters.maxRent ?? null, beds: filters.beds ?? null, area: filters.city ?? (filters.market ? APARTMENT_MARKET_LABELS[filters.market as ApartmentMarket] ?? null : null) }} policies={ours && !notices} onClose={() => setAsking(null)} />}
  </main>;
}
