import { SUBSCRIPTION_TRIAL_DAYS, subscriptionAccess, type SubscriptionStatus } from "./apartmentsSubscription";

/**
 * The monthly email to outside agents who signed up (Dec 24, 2026; queue item 6, P4).
 *
 * Peter: "they have to sign up for the free trial and then it's gonna send them automatic email campaign every
 * month", "just keeping them subscribed for the tool", and for someone who does not subscribe after the seven
 * days "it keeps trying to get them to sign up".
 *
 * The site sends no email itself. It keeps one contact per sign-up in the brokerage's own Follow Up Boss and
 * says, with tags, where that person stands and when their monthly email is due. Follow Up Boss sends the
 * email from Peter's work address (server/apartmentsCampaign.ts does the hand-off). This file is the rules:
 * which track a person is on and when their next email is due. Pure, tested in server/apartmentsCampaign.test.ts.
 */

/** Where someone stands. Exactly one of these tags is on their Follow Up Boss contact at a time. */
export const CAMPAIGN_STANDING_TAGS = {
  signed_up: "Locator signed up",
  trial: "Locator trial",
  subscriber: "Locator subscriber",
  ended: "Locator ended",
  unsubscribed: "Locator unsubscribed",
} as const;
export type CampaignStanding = keyof typeof CAMPAIGN_STANDING_TAGS;

/**
 * The two "send it now" tags. The site adds one when a person's monthly email is due; the Follow Up Boss
 * automation that Peter sets up sends the email and takes the tag off again, ready for next month.
 */
export const CAMPAIGN_SEND_TAGS = { keep: "Locator email: keep subscribed", winback: "Locator email: win back" } as const;
export type CampaignEmail = keyof typeof CAMPAIGN_SEND_TAGS;
/** Follow Up Boss puts this tag on a contact who uses the unsubscribe link in one of its emails. */
export const FUB_UNSUBSCRIBED_TAG = "unsubscribed";
export const CAMPAIGN_SOURCE = "Lifestyle Design Locators sign-up";
/** One email a month. */
export const CAMPAIGN_EVERY_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
const OUR_TAGS = new Set<string>([...Object.values(CAMPAIGN_STANDING_TAGS), ...Object.values(CAMPAIGN_SEND_TAGS)].map((tag) => tag.toLowerCase()));

export type CampaignFacts = { status: SubscriptionStatus; periodEndsAt: Date | null; pastDueSince: Date | null; trialStartedAt: Date | null; createdAt: Date; emailOptOutAt: Date | null };

/**
 * Where a sign-up stands for the email. Paid (or fixing a failed card inside the grace days) is a subscriber.
 * In the free trial is a trial. Canceled, a trial that ran out, a payment that was never fixed, or a sign-up
 * who never started a trial after a week are all "ended": the win-back side. Unsubscribed beats everything.
 */
export function campaignStanding(row: CampaignFacts, now: Date = new Date()): CampaignStanding {
  if (row.emailOptOutAt) return "unsubscribed";
  const access = subscriptionAccess({ status: row.status, periodEndsAt: row.periodEndsAt, pastDueSince: row.pastDueSince }, now);
  if (row.status === "active" || (row.status === "past_due" && access.open)) return "subscriber";
  if (row.status === "trialing" && access.open) return "trial";
  if (row.status === "none" && !row.trialStartedAt && now.getTime() - row.createdAt.getTime() < SUBSCRIPTION_TRIAL_DAYS * DAY) return "signed_up";
  return "ended";
}

/** Which monthly email a standing gets: paid gets "keep subscribed", ended gets "win back", everyone else gets none. */
export function campaignEmailFor(standing: CampaignStanding): CampaignEmail | null {
  return standing === "subscriber" ? "keep" : standing === "ended" ? "winback" : null;
}

/**
 * Is this person's monthly email due? Never for someone who unsubscribed, is still in the trial or just signed
 * up. Otherwise: the first time they land on a track, when they move from one track to the other (a trial that
 * ends gets the win-back email then, not a month later), and every 30 days after the last one.
 */
export function campaignEmailDue(row: CampaignFacts & { campaignPulseAt: Date | null; campaignPulseTag: string | null }, now: Date = new Date()): CampaignEmail | null {
  const email = campaignEmailFor(campaignStanding(row, now));
  if (!email) return null;
  if (!row.campaignPulseAt || row.campaignPulseTag !== CAMPAIGN_SEND_TAGS[email]) return email;
  return now.getTime() - row.campaignPulseAt.getTime() >= CAMPAIGN_EVERY_DAYS * DAY ? email : null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Has Follow Up Boss marked this contact as unsubscribed (they used the link in an email)? */
export const fubSaysUnsubscribed = (tags: string[]) => tags.some((tag) => same(tag, FUB_UNSUBSCRIBED_TAG));

/**
 * The contact's tags with ours set for a standing: the one standing tag, none of our other standing tags, and
 * every tag that is not ours left exactly as it was. Send tags are left alone here (Follow Up Boss takes them
 * off after it sends) except for someone who unsubscribed, who loses them.
 */
export function standingTags(existing: string[], standing: CampaignStanding): string[] {
  const target = CAMPAIGN_STANDING_TAGS[standing];
  const standingSet = new Set<string>(Object.values(CAMPAIGN_STANDING_TAGS).map((tag) => tag.toLowerCase()));
  const sendSet = new Set<string>(Object.values(CAMPAIGN_SEND_TAGS).map((tag) => tag.toLowerCase()));
  const kept = existing.filter((tag) => !standingSet.has(tag.trim().toLowerCase()) && !(standing === "unsubscribed" && sendSet.has(tag.trim().toLowerCase())));
  return [...kept, target];
}
/** The contact's tags without either send tag. */
export function withoutSendTags(existing: string[]): string[] {
  const sendSet = new Set<string>(Object.values(CAMPAIGN_SEND_TAGS).map((tag) => tag.toLowerCase()));
  return existing.filter((tag) => !sendSet.has(tag.trim().toLowerCase()));
}
export const sameTags = (a: string[], b: string[]) => a.length === b.length && [...a].map((tag) => tag.toLowerCase()).sort().join("|") === [...b].map((tag) => tag.toLowerCase()).sort().join("|");
export const isCampaignTag = (tag: string) => OUR_TAGS.has(tag.trim().toLowerCase());

/** An unsubscribe token as it arrives in a link. Null when it cannot be one. */
export function tidyEmailToken(value: string | null | undefined): string | null {
  const token = (value ?? "").trim();
  return /^[A-Za-z0-9_-]{20,64}$/.test(token) ? token : null;
}
export const UNSUBSCRIBE_PATH = "/apartments/unsubscribe";
/** The same answer whether or not the address is on file, so the page tells nobody who has an account. */
export const UNSUBSCRIBE_DONE = "Done. If that address was getting our monthly email, it has stopped for good.";
