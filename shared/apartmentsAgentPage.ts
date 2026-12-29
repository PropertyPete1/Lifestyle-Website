/**
 * An outside agent's own apartment search link (Dec 28, 2026; queue item 14).
 *
 * Peter: "Each agent gets their own link that they can put on their page that shows apartments."
 *
 * The link is /apartments/with/<name>. It opens the renter's apartment search with THAT agent's brokerage on it
 * (never Lifestyle Design Realty's), and whoever asks about a place through it is that agent's lead. This file is
 * the pure part: the name in the address, the addresses themselves and the code for the agent's own website.
 * Whether a page is open is decided on the server, fresh on every visit (server/apartmentsAgentPage.ts).
 */

export const AGENT_PAGE_PREFIX = "/apartments/with/";
export const AGENT_SLUG_MAX = 60;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The longest name part, so a number can always be added on the end. */
const BASE_MAX = 48;

/** A page name as typed in an address, tidied; null when it could never be one. */
export function validAgentSlug(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const slug = value.trim().toLowerCase();
  return slug.length >= 2 && slug.length <= AGENT_SLUG_MAX && SLUG.test(slug) ? slug : null;
}

/** "Jo Ann O'Neil-Rivers Jr." -> "jo-ann-oneil-rivers-jr". Letters and digits only; "agent" when the name has none. */
export function slugFromName(name: string): string {
  const plain = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const cut = plain.slice(0, BASE_MAX).replace(/-+$/g, "");
  return cut.length >= 2 ? cut : "agent";
}

/** The names to try for a new page, in order: the name itself, then the name with 2, 3, 4 ... on the end. */
export function slugCandidates(name: string, howMany = 50): string[] {
  const base = slugFromName(name);
  return Array.from({ length: howMany }, (_, index) => (index === 0 ? base : `${base}-${index + 1}`));
}

/** The address an agent posts. */
export const agentPagePath = (slug: string) => `${AGENT_PAGE_PREFIX}${encodeURIComponent(slug)}`;
/** Where that address lands: the renter's search, told whose page it is. */
export const agentSearchPath = (slug: string) => `/apartments?p=${encodeURIComponent(slug)}`;
/** The same search for a frame on the agent's own website. */
export const agentEmbedPath = (slug: string) => `${agentSearchPath(slug)}&embed=1`;

/** The code an agent pastes into their own website. */
export function agentEmbedSnippet(origin: string, slug: string): string {
  const src = `${origin.replace(/\/+$/, "")}${agentEmbedPath(slug)}`;
  return `<iframe src="${src}" title="Apartment search" loading="lazy" style="width:100%;height:900px;border:0;" allow="geolocation"></iframe>`;
}

/** What a renter reads when the page is not open: never whose fault, never another brokerage's name. */
export const AGENT_PAGE_CLOSED = { title: "This page is closed", sub: "This apartment search is not open right now. Ask your agent for a new link." } as const;

/** The three things a page needs, in plain words for the agent's own account page. Empty when the page may open. */
export function agentPageProblems(facts: { officeOpen: boolean; licenseVerified: boolean; brokerageComplete: boolean }): string[] {
  return [
    facts.officeOpen ? null : "Start your free trial or subscribe.",
    facts.licenseVerified ? null : "Your Texas license has to be confirmed as active.",
    facts.brokerageComplete ? null : "Finish My brokerage below, so the page can carry your brokerage's name and license number.",
  ].filter((line): line is string => line !== null);
}
