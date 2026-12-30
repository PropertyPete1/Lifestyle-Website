import type { PlanOpening, PublicApartment } from "@shared/apartments";

/** Words on the apartments page, in one place so the page and its tests agree. */

export type SecondChanceKey = keyof PublicApartment["secondChance"];

export const APARTMENTS_COPY = {
  menu: "Menu",
  mainSite: "Lifestyle Design Realty home",
  newHomes: "New-build home deals",
  locatorSignIn: "Locator sign in",
  title: "Find your next apartment",
  sub: "Free help from a local apartment locator. Pick what matters, ask about a place, and we do the calling for you.",
  listTitle: "Your apartment list",
  sharedBy: (name: string) => `Shared by ${name}`,
  listFrom: (firstName: string, clientName: string) => `${firstName} picked these for ${clientName}`,
  market: "Where",
  allMarkets: "All areas",
  bedrooms: "Bedrooms",
  maxRent: "Max rent",
  any: "Any",
  nearMe: "Near me",
  nearMeOn: "Nearest first",
  locating: "Finding you…",
  noLocation: "We couldn't get your location. Pick an area instead.",
  secondChanceTitle: "Need a second chance?",
  secondChanceSub: "A broken lease, an eviction, something on your record, low credit or a tight budget: there are places for you. Tap what applies and we'll help you find them.",
  needs: {
    brokenLease: "Broken lease",
    eviction: "Past eviction",
    felony: "Felony",
    misdemeanor: "Misdemeanor",
    foreclosure: "Foreclosure",
    bankruptcy: "Bankruptcy",
    lowCredit: "Low credit",
    incomeRestricted: "Income-restricted",
  } satisfies Record<SecondChanceKey, string>,
  needsTitle: "Anything we should work around?",
  needsOptional: "Optional. Share only what you're comfortable with. Approval is up to each community.",
  view: "View",
  sortBy: "Sort by",
  list: "List",
  map: "Map",
  loading: "Loading apartments…",
  loadFailed: "Apartments didn't load. Refresh the page, or tell us what you need and we'll send options.",
  count: (n: number) => (n === 1 ? "1 apartment community" : `${n.toLocaleString("en-US")} apartment communities`),
  // With bedrooms or a budget picked: how many are confirmed on file, and how many a locator can still check.
  countSplit: (confirmed: number, more: number) => {
    const check = more === 0 ? "" : ` We can check ${more.toLocaleString("en-US")} more for you.`;
    if (confirmed === 0) return `No confirmed matches for that yet.${check}`;
    return `${confirmed === 1 ? "1 confirmed match" : `${confirmed.toLocaleString("en-US")} confirmed matches`}.${check}`;
  },
  more: (n: number) => `Show more (${n.toLocaleString("en-US")} left)`,
  love: "Love it",
  loved: "Loved",
  details: "See details",
  ask: "Ask about this",
  askAbout: "Ask about",
  generalTitle: "Tell us what you need",
  generalCta: "Get apartment options",
  emptyTitle: "Apartments are loading in now",
  emptySub: "Tell us your move date, budget and area. A locator will send you places that fit, at no cost to you.",
  noMatchTitle: "Nothing matches those filters yet",
  noMatchSub: "Loosen a filter, or tell us what you need and a locator will find it for you.",
  // A second-chance need is picked that no listing is marked for yet. The listings stay (the outside review called
  // wiping them a bait and switch); a card above them offers a personal search. Nothing is promised the page cannot show.
  needMatchTitle: "We'll find these for you",
  needMatchSub: (_labels: string[]) => "We haven't marked these on individual listings yet. Request a free personal search and a locator texts you the places that fit your situation.",
  needMatchCta: "Request my search",
  // Places with no rent or photo on file yet sit under their own heading, below the ones with details.
  moreTitle: "More communities we can check for you",
  moreSub: "We haven't confirmed the size, pricing or availability you picked for these yet. Ask about one and a locator gets you the details.",
  policies: { privacy: "Privacy Policy", terms: "Terms" },
  anyTitle: "Don't see the one you want?",
  anySub: "We can help with any apartment community in the area, not only the ones on this page. Tell us what you're after.",
  photosSoon: "Photos coming soon",
  perk: "Free movers or cleaning",
  /** Peter, Dec 23 2026: say the size of it in small words under the badge, so nobody expects a whole move paid for. */
  // The conditions sit beside the offer (Texas advertising rules; the broker has the last word on this wording).
  perkSmall: "Lease here through us and list Lifestyle Design Realty as your locator on the application, and we cover 2 hours of movers or a 2-hour cleaning. Limits apply, and it isn't offered where the community doesn't allow it. Ask for details.",
  perkOnly: "Free movers or cleaning",
  specialOnly: "Has a special",
  from: "from",
  plansOpen: (n: number) => (n === 0 ? "Ask about openings" : n === 1 ? "1 floor plan with openings" : `${n} floor plans with openings`),
  allPlans: "All",
  summaryRent: "Monthly rent",
  summaryBeds: "Bedrooms",
  summarySize: "Square feet",
  summaryBuilt: "Built",
  openNow: "Open now",
  openFrom: (date: string) => `Open ${date}`,
  openCount: (n: number) => (n === 1 ? "1 open" : `${n} open`),
  noneOpen: "Ask about openings",
  askOpenings: "Ask for openings",
  plansChecked: (when: string) => `Floor plans checked ${when}`,
  today: "today",
  floorPlans: "Floor plans",
  amenities: "Amenities",
  pets: "Pets",
  nameAfterAsk: "Ask about this one and your locator sends the name, address and current availability.",
  areaOnly: (miles: number) => `General area only: each circle reaches about ${miles} miles in every direction. Tap a circle to see the apartments in it. Ask about one and your locator sends the name and address.`,
  areaPicked: (count: number, place: string) => `${count.toLocaleString("en-US")} ${count === 1 ? "apartment" : "apartments"} in this area, near ${place}`,
  areaClear: "Show all areas",
  mapUnavailable: "The map isn't available right now. The list has every match.",
  mapPartial: (placed: number, total: number) => `${placed.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} shown on the map. The list has them all.`,
  close: "Close",
  name: "Your name",
  phone: "Mobile number",
  moveIn: "Move-in date",
  budget: "Monthly budget",
  areas: "Areas you like",
  areasHint: "Stone Oak, near downtown…",
  message: "Anything else?",
  send: "Send",
  sending: "Sending…",
  sendFailed: "That didn't send. Check your number and try again.",
  sentTitle: "Got it",
  sent: "A locator will text or call you shortly with options.",
  sentWith: (firstName: string) => `${firstName} will text or call you shortly with options.`,
  keepLooking: "Keep looking",
  footer: "Rents, specials and availability change often and are set by each community. Apartment locating is free to renters. Lifestyle Design Realty is an equal housing opportunity brokerage.",
} as const;

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

export function rentLabel(apartment: Pick<PublicApartment, "rentMin" | "rentMax">): string {
  const { rentMin, rentMax } = apartment;
  if (rentMin !== null && rentMax !== null && rentMax > rentMin) return `${money(rentMin)} to ${money(rentMax)}/mo`;
  if (rentMin !== null) return `From ${money(rentMin)}/mo`;
  if (rentMax !== null) return `Up to ${money(rentMax)}/mo`;
  return "Ask for current rent";
}

export function bedsLabel(apartment: Pick<PublicApartment, "bedsMin" | "bedsMax">): string {
  const name = (n: number) => (n === 0 ? "Studio" : `${n} bed`);
  const { bedsMin, bedsMax } = apartment;
  if (bedsMin !== null && bedsMax !== null && bedsMax > bedsMin) return `${name(bedsMin)} to ${name(bedsMax)}`;
  if (bedsMin !== null) return name(bedsMin);
  if (bedsMax !== null) return `Up to ${name(bedsMax)}`;
  return "Ask for floor plans";
}

export function bedName(beds: number, short = false): string {
  if (beds === 0) return "Studio";
  return short ? `${beds} bed` : beds === 1 ? "1 bedroom" : `${beds} bedrooms`;
}

/** "today", or "Dec 22": how fresh the floor plans are, in a renter's words. */
export function checkedLabel(checkedOn: string, today: string): string {
  if (checkedOn === today) return APARTMENTS_COPY.today;
  return shortDate(checkedOn);
}

/** "Jan 5" from "2027-01-05". The year is left off: a move-in date is always near. */
export function shortDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(m[2]) - 1] ?? ""} ${Number(m[3])}`.trim();
}

export function openingLabel(opening: PlanOpening): { text: string; tone: "open" | "none" | "ask" } {
  const count = "count" in opening && opening.count ? ` · ${APARTMENTS_COPY.openCount(opening.count)}` : "";
  if (opening.kind === "none") return { text: APARTMENTS_COPY.noneOpen, tone: "none" };
  if (opening.kind === "now") return { text: `${APARTMENTS_COPY.openNow}${count}`, tone: "open" };
  if (opening.kind === "from") return { text: `${APARTMENTS_COPY.openFrom(shortDate(opening.date))}${count}`, tone: "open" };
  if (opening.kind === "count") return { text: APARTMENTS_COPY.openCount(opening.count), tone: "open" };
  return { text: APARTMENTS_COPY.askOpenings, tone: "ask" };
}

export function secondChanceChips(flags: PublicApartment["secondChance"]): string[] {
  return (Object.keys(APARTMENTS_COPY.needs) as SecondChanceKey[]).filter((key) => flags[key]).map((key) => `${APARTMENTS_COPY.needs[key]} OK`.replace("Income-restricted OK", "Income-restricted"));
}

/** Straight-line miles between two points. */
export function distanceMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
