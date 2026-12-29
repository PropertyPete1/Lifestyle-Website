import { agentEmbedSnippet, agentPagePath, agentPageProblems, slugCandidates, validAgentSlug } from "../shared/apartmentsAgentPage";
import { licenseVerified } from "../shared/apartmentsLicense";
import { brokerProfileFromRow, brokerProfileProblems } from "../shared/apartmentsSubscription";
import { officeOpen } from "./apartmentsSubscriberOffice";
import type { SubscriberRow } from "./apartmentsSubscribers";

/**
 * An outside agent's own apartment search page (queue item 14): who may have one and whose page an address is.
 *
 * The one rule (`agentPageOpen`): their office is open (trial, paid, the grace days or the paid-through date),
 * their own license is verified as active, and "My brokerage" is complete, so the page can name the brokerage
 * the renter is dealing with. It is asked fresh on every visit: a page whose agent stopped paying, or whose
 * license went inactive, closes by itself and takes no lead.
 *
 * Nothing here knows what a community pays. The database comes in through `PageStore`.
 */

export type PageFacts = Pick<SubscriberRow, "status" | "periodEndsAt" | "pastDueSince" | "licenseState" | "brokerageName" | "brokerageLicense" | "brokerName" | "brokerPhone" | "brokerEmail" | "brokerAddressLine" | "brokerCityLine">;

function facts(sub: PageFacts, now: Date) {
  return { officeOpen: officeOpen(sub, now), licenseVerified: licenseVerified(sub), brokerageComplete: brokerProfileProblems(brokerProfileFromRow(sub)).length === 0 };
}

/** May this agent's page be shown to a renter right now? */
export function agentPageOpen(sub: PageFacts, now: Date = new Date()): boolean {
  const f = facts(sub, now);
  return f.officeOpen && f.licenseVerified && f.brokerageComplete;
}

export type PageStore = {
  bySlug: (slug: string) => Promise<SubscriberRow | null>;
  /** Saves the name on a row that has none. False when somebody else took the name in the same moment. */
  claimSlug: (subscriberId: number, slug: string) => Promise<boolean>;
};

/**
 * Gives an agent's page its name the first time the page may open ("jo-rivers", then "jo-rivers-2" when taken).
 * A name is never changed afterwards, so a link an agent has posted keeps working. Nothing is made for an
 * account whose page may not open.
 */
export async function ensurePageSlug(store: PageStore, sub: SubscriberRow, now: Date = new Date()): Promise<SubscriberRow> {
  if (sub.pageSlug || !agentPageOpen(sub, now)) return sub;
  for (const slug of slugCandidates(sub.name)) {
    if (await store.bySlug(slug)) continue;
    if (await store.claimSlug(sub.id, slug)) return { ...sub, pageSlug: slug };
  }
  return sub;
}

/** Whose page an address is, or null: a name nobody has, or a page that may not open right now. Both read the same to a renter. */
export async function subscriberForPage(store: Pick<PageStore, "bySlug">, typed: unknown, now: Date = new Date()): Promise<SubscriberRow | null> {
  const slug = validAgentSlug(typed);
  if (!slug) return null;
  const sub = await store.bySlug(slug);
  return sub && sub.pageSlug === slug && agentPageOpen(sub, now) ? sub : null;
}

/** The link as the agent's own account page shows it. The address is only given while the page is open. */
export function presentAgentPage(sub: SubscriberRow, origin: string, now: Date = new Date()) {
  const problems = agentPageProblems(facts(sub, now));
  const open = problems.length === 0 && Boolean(sub.pageSlug);
  const base = origin.replace(/\/+$/, "");
  return {
    open,
    /** What is still needed before the page opens, in plain words. */
    problems,
    url: open ? `${base}${agentPagePath(sub.pageSlug!)}` : null,
    /** The search for their own website. */
    embedCode: open ? agentEmbedSnippet(base, sub.pageSlug!) : null,
  };
}
