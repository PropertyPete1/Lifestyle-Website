import { boolean, index, int, mediumtext, mysqlEnum, mysqlTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/**
 * Core user table backing auth flow.
 * Extend this file with additional tables as your product grows.
 * Columns use camelCase to match both database fields and generated types.
 */
export const users = mysqlTable("users", {
  /**
   * Surrogate primary key. Auto-incremented numeric value managed by the database.
   * Use this for relations between tables.
   */
  id: int("id").autoincrement().primaryKey(),
  /** Manus OAuth identifier (openId) returned from the OAuth callback. Unique per user. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * LISTINGS — data-source-agnostic listing model.
 * Phase 1: populated via admin CMS. Phase 2: an IDX feed can write to the same
 * shape (source = "idx") without any frontend changes. Reserved IDX slots:
 * brokerAttribution, mlsDisclaimer, dataUpdatedAt — leave empty in Phase 1.
 */
export const listings = mysqlTable("listings", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 191 }).notNull().unique(),
  address: varchar("address", { length: 255 }).notNull(),
  city: varchar("city", { length: 100 }).notNull(),
  state: varchar("state", { length: 10 }).default("TX").notNull(),
  zip: varchar("zip", { length: 20 }),
  price: int("price").notNull(),
  beds: int("beds").notNull(),
  baths: varchar("baths", { length: 10 }).notNull(),
  sqft: int("sqft").notNull(),
  status: mysqlEnum("status", ["Active", "Pending", "Sold"]).default("Active").notNull(),
  description: text("description"),
  heroImage: text("heroImage"),
  photos: text("photos"), // JSON array of URLs
  agentName: varchar("agentName", { length: 120 }),
  featured: boolean("featured").default(true).notNull(),
  hasPool: boolean("hasPool").default(false).notNull(),
  isNewConstruction: boolean("isNewConstruction").default(false).notNull(),
  /** Floor plan: number of stories. */
  stories: int("stories").default(1).notNull(),
  /** Floor plan: primary bedroom on the first floor. */
  primaryBedDown: boolean("primaryBedDown").default(true).notNull(),
  propertyType: mysqlEnum("propertyType", ["Residential", "Multi-Family", "Townhome/Condo", "Land"]).default("Residential").notNull(),
  /** Coordinates for map view (Phase 2 IDX feeds populate automatically) */
  lat: varchar("lat", { length: 32 }),
  lng: varchar("lng", { length: 32 }),
  source: mysqlEnum("source", ["cms", "idx"]).default("cms").notNull(),
  brokerAttribution: text("brokerAttribution"),
  mlsDisclaimer: text("mlsDisclaimer"),
  dataUpdatedAt: timestamp("dataUpdatedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export type Listing = typeof listings.$inferSelect;
export type InsertListing = typeof listings.$inferInsert;

export const testimonials = mysqlTable("testimonials", {
  id: int("id").autoincrement().primaryKey(),
  quote: text("quote").notNull(),
  author: varchar("author", { length: 120 }).notNull(),
  source: varchar("source", { length: 120 }),
  sortOrder: int("sortOrder").default(0).notNull(),
  published: boolean("published").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type Testimonial = typeof testimonials.$inferSelect;

export const teamMembers = mysqlTable("team_members", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  /** TREC: only Steven Van Orden (Designated Broker) may be titled "Broker & Owner"; Peter Allen is "Owner · REALTOR®". */
  title: varchar("title", { length: 120 }).notNull(),
  license: varchar("license", { length: 60 }),
  bio: text("bio"),
  photo: text("photo"),
  phone: varchar("phone", { length: 40 }),
  email: varchar("email", { length: 190 }),
  sortOrder: int("sortOrder").default(0).notNull(),
  active: boolean("active").default(true).notNull(),
});
export type TeamMember = typeof teamMembers.$inferSelect;

export const neighborhoods = mysqlTable("neighborhoods", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 191 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  region: varchar("region", { length: 120 }),
  tagline: varchar("tagline", { length: 255 }),
  description: text("description"),
  heroImage: text("heroImage"),
  medianPrice: varchar("medianPrice", { length: 60 }),
  vibe: text("vibe"),
  isCityPage: boolean("isCityPage").default(false).notNull(),
  sortOrder: int("sortOrder").default(0).notNull(),
  published: boolean("published").default(true).notNull(),
});
export type Neighborhood = typeof neighborhoods.$inferSelect;

export const siteStats = mysqlTable("site_stats", {
  id: int("id").autoincrement().primaryKey(),
  label: varchar("label", { length: 120 }).notNull(),
  value: varchar("value", { length: 60 }).notNull(),
  sortOrder: int("sortOrder").default(0).notNull(),
});
export type SiteStat = typeof siteStats.$inferSelect;

export const bioLinks = mysqlTable("bio_links", {
  id: int("id").autoincrement().primaryKey(),
  label: varchar("label", { length: 120 }).notNull(),
  url: text("url").notNull(),
  sortOrder: int("sortOrder").default(0).notNull(),
  active: boolean("active").default(true).notNull(),
});
export type BioLink = typeof bioLinks.$inferSelect;

/**
 * Generic admin-editable key/value settings. First use: social profile URLs
 * for the /links page (social_tiktok, social_youtube, social_linkedin) —
 * an empty value means the icon slot stays hidden until the owner pastes a
 * URL in Admin → Bio Links → Social Profiles.
 */
export const siteSettings = mysqlTable("site_settings", {
  id: int("id").autoincrement().primaryKey(),
  key: varchar("key", { length: 120 }).notNull().unique(),
  value: text("value").notNull(),
});
export type SiteSetting = typeof siteSettings.$inferSelect;

export const leads = mysqlTable("leads", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 190 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  phone: varchar("phone", { length: 40 }),
  message: text("message"),
  sourceTag: varchar("sourceTag", { length: 190 }).notNull(),
  intent: mysqlEnum("intent", ["Hot", "Warm", "Cold", "Unknown"]).default("Unknown").notNull(),
  answers: text("answers"), // JSON of qualifying/quiz answers
  tcpaConsent: boolean("tcpaConsent").default(false).notNull(),
  fubStatus: mysqlEnum("fubStatus", ["synced", "failed", "pending"]).default("pending").notNull(),
  fubId: varchar("fubId", { length: 60 }),
  /** First-party anonymous visitor id — correlates pre-inquiry site activity. */
  visitorId: varchar("visitorId", { length: 40 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type Lead = typeof leads.$inferSelect;
export type InsertLead = typeof leads.$inferInsert;

/**
 * Anonymous first-party visitor activity log. No personal info is stored —
 * only a random visitor id (persisted in the visitor's own localStorage) and
 * what they did on-site (favorites, AI searches, quiz results). This data is
 * only ever forwarded to Follow Up Boss when the same visitor later submits a
 * lead form; if they never do, it stays here and is never sent anywhere.
 */
export const visitorActivity = mysqlTable("visitor_activity", {
  id: int("id").autoincrement().primaryKey(),
  visitorId: varchar("visitorId", { length: 40 }).notNull(),
  /** favorite | unfavorite | ai_search | convince_quiz | city_finder */
  kind: varchar("kind", { length: 40 }).notNull(),
  /** JSON payload — shape depends on kind (listing info, query, quiz answers…) */
  data: text("data").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type VisitorActivity = typeof visitorActivity.$inferSelect;
export type InsertVisitorActivity = typeof visitorActivity.$inferInsert;

/**
 * First-party site analytics — privacy-simple by design.
 * One row per page view or tracked UI event (e.g. Now Hiring banner click).
 * Only stores: normalized path, the same anonymous ldr_visitor_id used by
 * visitor_activity (random localStorage string), event kind, and timestamp.
 * NO IP addresses, NO user agents, NO fingerprinting, NO personal data,
 * NO third-party analytics services.
 */
export const pageEvents = mysqlTable(
  "page_events",
  {
    id: int("id").autoincrement().primaryKey(),
    /** "view" = page view; "banner_click" = Now Hiring banner click; "nc_click" = New Construction Search outbound click */
    kind: varchar("kind", { length: 24 }).notNull().default("view"),
    /** Normalized path, e.g. "/", "/join", "/convince" (no query strings) */
    path: varchar("path", { length: 190 }).notNull(),
    /** Anonymous first-party visitor id ("" when localStorage is blocked) */
    visitorId: varchar("visitorId", { length: 40 }).notNull().default(""),
    /**
     * Traffic source for the session this event belongs to, captured once on
     * entry and reused for the session (sessionStorage): utm_source when
     * present, else the referrer domain ("instagram.com"), else "direct".
     */
    source: varchar("source", { length: 120 }).notNull().default(""),
    utmMedium: varchar("utmMedium", { length: 120 }).notNull().default(""),
    utmCampaign: varchar("utmCampaign", { length: 190 }).notNull().default(""),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (t) => [
    index("idx_page_events_kind_created").on(t.kind, t.createdAt),
    index("idx_page_events_path").on(t.path),
  ]
);
export type PageEvent = typeof pageEvents.$inferSelect;
export type InsertPageEvent = typeof pageEvents.$inferInsert;

/**
 * Convince Your Partner: cached AI-generated dream-scene pitches.
 * Each row is one generated result tied to a unique shareable slug so the same
 * link always reproduces the identical pitch (consistency + API cost control).
 */
export const partnerPitches = mysqlTable("partner_pitches", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 24 }).notNull().unique(),
  partnerName: varchar("partnerName", { length: 60 }),
  selections: text("selections").notNull(), // JSON array of lifestyle picks
  city: varchar("city", { length: 40 }).notNull(), // matched market
  pitch: text("pitch").notNull(), // AI-generated dream scene (no rates/financial promises)
  stats: text("stats").notNull(), // JSON array of supporting stat strings
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type PartnerPitch = typeof partnerPitches.$inferSelect;
export type InsertPartnerPitch = typeof partnerPitches.$inferInsert;

/**
 * City Finder AI results — cached per unique answer combination.
 * Same architecture as partner_pitches: generate once, cache forever, share via slug.
 */
export const cityMatches = mysqlTable("city_matches", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 24 }).notNull().unique(),
  answers: text("answers").notNull(), // JSON object of quiz answers
  rankedCities: text("rankedCities").notNull(), // JSON array of city names (ranked)
  narratives: text("narratives").notNull(), // JSON object { cityName: { cityPitch, ldrPitch } }
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type CityMatch = typeof cityMatches.$inferSelect;
export type InsertCityMatch = typeof cityMatches.$inferInsert;

/**
 * Builder Deals is intentionally isolated from the public placeholder listings
 * and normal lead pipeline. Private builder identities, source URLs, addresses
 * and plan names never cross its public DTO boundary.
 */
export const dealCommunities = mysqlTable(
  "deal_communities",
  {
    id: int("id").autoincrement().primaryKey(),
    /** Private admin-only identity and source mapping. */
    builder: varchar("builder", { length: 80 }).notNull(),
    privateName: varchar("private_name", { length: 190 }).notNull(),
    sourceUrl: text("source_url").notNull(),
    privateAddress: varchar("private_address", { length: 255 }).notNull(),
    salesPhone: varchar("sales_phone", { length: 40 }),
    /** Public-safe presentation values only. */
    publicLabel: varchar("public_label", { length: 190 }).notNull(),
    areaLabel: varchar("area_label", { length: 120 }).notNull(),
    schoolDistrict: varchar("school_district", { length: 120 }),
    lotSizes: varchar("lot_sizes", { length: 160 }),
    amenities: text("amenities"), // JSON string array after name scrubbing
    fromPrice: int("from_price"),
    reelUrl: text("reel_url"),
    reelCode: varchar("reel_code", { length: 40 }).notNull().unique(),
    /** Private words/phrases scrubbed before any public persistence. */
    scrubList: text("scrub_list").notNull(), // JSON string array
    active: boolean("active").default(true).notNull(),
    paused: boolean("paused").default(false).notNull(),
    manualMode: boolean("manual_mode").default(false).notNull(),
    /**
     * Added by builder discovery and not yet shown to anyone: the row stays
     * inactive until its first clean sync, which turns it on (an admin's own
     * "inactive" never has this flag, so it is never turned back on).
     */
    awaitingFirstSync: boolean("awaiting_first_sync").default(false).notNull(),
    /** Explicit buyer-visible content time, never an incidental admin edit time. */
    catalogUpdatedAt: timestamp("catalog_updated_at"),
    zipCentroidLat: varchar("zip_centroid_lat", { length: 32 }),
    zipCentroidLng: varchar("zip_centroid_lng", { length: 32 }),
    driveTimeChips: text("drive_time_chips"),
    watermarkRemovalApproved: boolean("watermark_removal_approved").default(false).notNull(),
    watermarkRegion: varchar("watermark_region", { length: 40 }).default("bottom"),
    lastSuccessfulSyncAt: timestamp("last_successful_sync_at"),
    lastAttemptAt: timestamp("last_attempt_at"),
    /** Admin summary of both hold kinds below; never the only record of a hold. */
    holdReason: text("hold_reason"),
    /** Load-failure / missing-container hold ("dismissed:<reason>" after Dismiss hold). */
    catalogHoldReason: text("catalog_hold_reason"),
    catalogHoldSeenAt: timestamp("catalog_hold_seen_at"),
    /** Incentive hold reasons awaiting "Accept this update"; separate from catalog holds. */
    incentiveHoldReason: text("incentive_hold_reason"),
    incentiveHoldSeenAt: timestamp("incentive_hold_seen_at"),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_deal_communities_active").on(t.active, t.paused)]
);

export const dealIncentives = mysqlTable(
  "deal_incentives",
  {
    id: int("id").autoincrement().primaryKey(),
    communityId: int("community_id").notNull(),
    /** Exact official wording after private-name scrubbing. */
    normalizedText: text("normalized_text").notNull(),
    publicText: text("public_text").notNull(),
    headlineRate: varchar("headline_rate", { length: 80 }),
    followOnRate: varchar("follow_on_rate", { length: 80 }),
    followOnPeriod: varchar("follow_on_period", { length: 100 }),
    apr: varchar("apr", { length: 80 }),
    loanType: varchar("loan_type", { length: 80 }),
    downPayment: varchar("down_payment", { length: 80 }),
    repaymentTerms: varchar("repayment_terms", { length: 120 }),
    contractBy: timestamp("contract_by"),
    closeBy: timestamp("close_by"),
    /** Sticky admin-entered dates: a scrape never clears or overwrites them for this text. */
    contractByManual: boolean("contract_by_manual").default(false).notNull(),
    closeByManual: boolean("close_by_manual").default(false).notNull(),
    confirmedAt: timestamp("confirmed_at").defaultNow().notNull(),
    expiresAt: timestamp("expires_at"),
    active: boolean("active").default(true).notNull(),
    held: boolean("held").default(false).notNull(),
    holdReason: text("hold_reason"),
    manual: boolean("manual").default(false).notNull(),
    /** When an admin accepted or saved this text: the sync never re-holds it for the same builder text, and keeps the admin's wording and values. */
    acceptedAt: timestamp("accepted_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("idx_deal_incentives_community_active").on(t.communityId, t.active)]
);

export const dealHomes = mysqlTable(
  "deal_homes",
  {
    id: int("id").autoincrement().primaryKey(),
    communityId: int("community_id").notNull(),
    /** Private identifiers and source data are never serialized to visitors. */
    sourceKey: varchar("source_key", { length: 255 }).notNull().unique(),
    sourceUrl: text("source_url").notNull(),
    privateAddress: varchar("private_address", { length: 255 }),
    privatePlanName: varchar("private_plan_name", { length: 190 }),
    kind: mysqlEnum("kind", ["quick_move_in", "to_be_built"]).default("quick_move_in").notNull(),
    status: mysqlEnum("status", ["available", "sold", "hidden"]).default("available").notNull(),
    beds: varchar("beds", { length: 30 }),
    baths: varchar("baths", { length: 30 }),
    sqft: int("sqft"),
    price: int("price"),
    previousPrice: int("previous_price"),
    moveInDate: varchar("move_in_date", { length: 100 }),
    lotSize: varchar("lot_size", { length: 100 }),
    garage: varchar("garage", { length: 30 }),
    /** Floors (1 or 2) when the builder lists them; null when it does not. */
    stories: int("stories"),
    /**
     * Oct 31, 2026 (Peter: the "master bed downstairs" filter New Home Buddy has): true when the builder says the
     * primary bedroom is on the main floor, false when it says upstairs, null when it does not say. A single-story
     * home counts as downstairs whatever this says (see homePrimaryDown).
     */
    primaryDown: boolean("primary_down"),
    homesite: varchar("homesite", { length: 100 }),
    readyNow: boolean("ready_now").default(false).notNull(),
    origin: mysqlEnum("origin", ["official", "manual"]).default("official").notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_deal_homes_community_status").on(t.communityId, t.status)]
);

export const dealPhotos = mysqlTable(
  "deal_photos",
  {
    id: int("id").autoincrement().primaryKey(),
    homeId: int("home_id").notNull(),
    sourceUrl: text("source_url").notNull(),
    originalStorageKey: text("original_storage_key"),
    processedStorageKey: text("processed_storage_key"),
    sourceHash: varchar("source_hash", { length: 64 }).notNull(),
    /** SHA-256 of deterministic resized, EXIF/XMP-stripped original bytes. */
    originalVersion: varchar("original_version", { length: 64 }),
    automaticHidden: boolean("automatic_hidden").default(false).notNull(),
    adminHidden: boolean("admin_hidden").default(false).notNull(),
    /** Durable photo work queue state. `processing` is a leased in-flight item. */
    processingState: mysqlEnum("processing_state", ["pending", "processing", "processed", "failed"]).default("pending").notNull(),
    processingAttempts: int("processing_attempts").default(0).notNull(),
    nextProcessingAttemptAt: timestamp("next_processing_attempt_at"),
    processingStartedAt: timestamp("processing_started_at"),
    /** Safe machine code only; never a source URL, presigned URL, or response body. */
    lastProcessingError: varchar("last_processing_error", { length: 80 }),
    processedVersion: varchar("processed_version", { length: 64 }),
    processedAt: timestamp("processed_at"),
    ocrMatches: text("ocr_matches"),
    bottomCrop: int("bottom_crop").default(0).notNull(),
    /**
     * Nov 17, 2026: how much the processed photo looks like the outside of a house, in thousandths (see
     * dealsPhotoExterior). Null: not measured yet. -1: could not be read. A home's first photo at 250 or more is its cover.
     */
    exteriorScore: int("exterior_score"),
    sortOrder: int("sort_order").default(0).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [
    index("idx_deal_photos_home").on(t.homeId, t.processingState),
    index("idx_deal_photos_queue").on(t.processingState, t.nextProcessingAttemptAt),
    uniqueIndex("idx_deal_photos_source").on(t.homeId, t.sourceHash),
  ]
);

export const dealLeads = mysqlTable(
  "deal_leads",
  {
    id: int("id").autoincrement().primaryKey(),
    /**
     * Nov 1, 2026 (Peter: an agent's client link "should just open for whoever gets sent the link"): null for the one
     * lead behind an agent's link that was opened without a number (no code, no consent). Every verified buyer has one.
     */
    phoneE164: varchar("phone_e164", { length: 20 }).unique(),
    email: varchar("email", { length: 320 }),
    name: varchar("name", { length: 190 }),
    instagramHandle: varchar("instagram_handle", { length: 31 }),
    sourceCode: varchar("source_code", { length: 40 }).notNull().default("other"),
    timeline: varchar("timeline", { length: 40 }),
    status: mysqlEnum("status", ["verified", "blocked", "expired", "team"]).default("verified").notNull(),
    flags: varchar("flags", { length: 2000 }).notNull().default("[]"),
    consentText: text("consent_text").notNull(),
    consentAt: timestamp("consent_at").defaultNow().notNull(),
    consentIp: varchar("consent_ip", { length: 64 }).notNull(),
    deviceHash: varchar("device_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    revokedAt: timestamp("revoked_at"),
    fubPersonId: varchar("fub_person_id", { length: 80 }),
    fubStatus: mysqlEnum("fub_status", ["pending", "synced", "failed"]).default("pending").notNull(),
    /** Set when the buyer verified through an LDR agent's client link: the team row that owns this client. */
    agentTeamId: int("agent_team_id"),
    clientLinkId: int("client_link_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("idx_deal_leads_expiry").on(t.expiresAt), index("idx_deal_leads_fub").on(t.fubStatus), index("idx_deal_leads_agent").on(t.agentTeamId)]
);

/**
 * An LDR agent's share link for one client. The token only attributes the
 * buyer who verifies through it to the agent and unlocks the full-detail view;
 * the buyer still verifies their own phone, so the token is kept in clear for
 * the agent to copy again.
 */
export const dealClientLinks = mysqlTable(
  "deal_client_links",
  {
    id: int("id").autoincrement().primaryKey(),
    token: varchar("token", { length: 64 }).notNull().unique(),
    /** The active team row (FUB user mirror or manual) of the agent who created the link. */
    agentTeamId: int("agent_team_id").notNull(),
    /** The agent's own team session that created the link. */
    agentLeadId: int("agent_lead_id").notNull(),
    clientName: varchar("client_name", { length: 190 }).notNull(),
    clientPhoneE164: varchar("client_phone_e164", { length: 20 }),
    note: varchar("note", { length: 500 }),
    /** Oct 26, 2026: the homes the agent picked for this client, a JSON array of card handles in the agent's order; null when the link is the whole list. */
    picks: text("picks"),
    /** The buyer lead that verified through this link, once there is one. */
    leadId: int("lead_id"),
    verifiedAt: timestamp("verified_at"),
    openedAt: timestamp("opened_at"),
    openCount: int("open_count").default(0).notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("idx_deal_client_links_agent").on(t.agentTeamId, t.createdAt), index("idx_deal_client_links_lead").on(t.leadId)]
);

export const dealPendingVerifications = mysqlTable(
  "deal_pending_verifications",
  {
    id: int("id").autoincrement().primaryKey(),
    opaqueIdHash: varchar("opaque_id_hash", { length: 64 }).notNull().unique(),
    phoneE164: varchar("phone_e164", { length: 20 }).notNull(),
    choice: mysqlEnum("choice", ["buyer", "has_agent"]).notNull(),
    sourceCode: varchar("source_code", { length: 40 }).notNull().default("other"),
    instagramHandle: varchar("instagram_handle", { length: 31 }),
    deviceHash: varchar("device_hash", { length: 64 }).notNull(),
    clientIp: varchar("client_ip", { length: 64 }).notNull(),
    consentAt: timestamp("consent_at").defaultNow().notNull(),
    flags: varchar("flags", { length: 2000 }).notNull().default("[]"),
    wrongCodes: int("wrong_codes").default(0).notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_deal_pending_phone").on(t.phoneE164, t.createdAt)]
);

export const dealAccessTokens = mysqlTable(
  "deal_access_tokens",
  {
    id: int("id").autoincrement().primaryKey(),
    leadId: int("lead_id").notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    deviceHash: varchar("device_hash", { length: 64 }).notNull(),
    kind: mysqlEnum("kind", ["exchange", "session"]).default("exchange").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    consumedAt: timestamp("consumed_at"),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_deal_access_lead").on(t.leadId, t.expiresAt)]
);

export const dealBlocklist = mysqlTable(
  "deal_blocklist",
  {
    id: int("id").autoincrement().primaryKey(),
    phoneE164: varchar("phone_e164", { length: 20 }),
    email: varchar("email", { length: 320 }),
    deviceHash: varchar("device_hash", { length: 64 }),
    searchPhone: varchar("search_phone", { length: 20 }),
    reason: varchar("reason", { length: 255 }).notNull(),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_deal_block_phone").on(t.phoneE164), index("idx_deal_block_device").on(t.deviceHash)]
);

export const dealSettings = mysqlTable("deal_settings", {
  key: varchar("key", { length: 100 }).primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

/** Admin-only confirmation records from the official TREC public dataset. */
export const dealTrecVerifications = mysqlTable(
  "deal_trec_verifications",
  {
    id: int("id").autoincrement().primaryKey(),
    teamMemberId: int("team_member_id").notNull(),
    fullName: varchar("full_name", { length: 190 }).notNull(),
    licenseNumber: varchar("license_number", { length: 60 }),
    licenseType: varchar("license_type", { length: 80 }),
    status: varchar("status", { length: 80 }).notNull(),
    verifiedAt: timestamp("verified_at").defaultNow().notNull(),
    sourceUpdatedAt: timestamp("source_updated_at"),
  },
  (t) => [index("idx_deal_trec_member").on(t.teamMemberId, t.verifiedAt)]
);

export const dealEvents = mysqlTable(
  "deal_events",
  {
    id: int("id").autoincrement().primaryKey(),
    leadId: int("lead_id"),
    kind: varchar("kind", { length: 60 }).notNull(),
    sourceCode: varchar("source_code", { length: 40 }),
    deviceHash: varchar("device_hash", { length: 64 }),
    ipPrefix: varchar("ip_prefix", { length: 80 }),
    phoneE164: varchar("phone_e164", { length: 20 }),
    detail: text("detail"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_deal_events_kind_created").on(t.kind, t.createdAt), index("idx_deal_events_phone_kind_created").on(t.phoneE164, t.kind, t.createdAt)]
);

/** Dated observations underpin the rolling 30-day price-drop display. */
export const dealHomePriceHistory = mysqlTable("deal_home_price_history", {
  id: int("id").autoincrement().primaryKey(), homeId: int("home_id").notNull(),
  price: int("price").notNull(), observedAt: timestamp("observed_at").defaultNow().notNull(),
}, (t) => [index("idx_deal_price_home_observed").on(t.homeId, t.observedAt)]);

/** Nightly TREC import metadata and streamed official license rows. */
export const dealTrecImports = mysqlTable("deal_trec_imports", {
  id: int("id").autoincrement().primaryKey(), sourceEtag: varchar("source_etag", { length: 255 }),
  rowCount: int("row_count").default(0).notNull(), current: boolean("current").default(false).notNull(),
  completedAt: timestamp("completed_at"), createdAt: timestamp("created_at").defaultNow().notNull(),
});
export const dealTrecLicenses = mysqlTable("deal_trec_licenses", {
  id: int("id").autoincrement().primaryKey(), importId: int("import_id").notNull(), fullName: varchar("full_name", { length: 190 }).notNull(),
  firstName: varchar("first_name", { length: 100 }), lastName: varchar("last_name", { length: 100 }), licenseNumber: varchar("license_number", { length: 60 }),
  licenseType: varchar("license_type", { length: 80 }), status: varchar("status", { length: 80 }), county: varchar("county", { length: 100 }), sourceUpdated: varchar("source_updated", { length: 80 }),
}, (t) => [
  // The lookup path narrows on both surname and canonical first name before
  // loading rows, so a common surname never causes a large in-process scan.
  index("idx_deal_trec_name_first").on(t.importId, t.lastName, t.firstName),
  index("idx_deal_trec_county").on(t.importId, t.county),
]);
export const dealTrecFakeRows = mysqlTable("deal_trec_fake_rows", { id: int("id").autoincrement().primaryKey(), fullName: varchar("full_name", { length: 190 }).notNull().unique(), createdAt: timestamp("created_at").defaultNow().notNull() });

/** Server-only identity sources used before a verification code is sent. */
export const dealKnownAgents = mysqlTable("deal_known_agents", {
  id: int("id").autoincrement().primaryKey(), name: varchar("name", { length: 190 }), phoneE164: varchar("phone_e164", { length: 20 }), email: varchar("email", { length: 320 }),
  source: mysqlEnum("source", ["csv", "fub_recruit", "manual"]).notNull(), fubPersonId: varchar("fub_person_id", { length: 80 }), fubIdentityKey: varchar("fub_identity_key", { length: 420 }), active: boolean("active").default(true).notNull(), createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("idx_deal_known_phone").on(t.phoneE164), index("idx_deal_known_email").on(t.email), uniqueIndex("idx_deal_known_fub_identity").on(t.fubIdentityKey)]);
export const dealDoNotAutoImport = mysqlTable("deal_do_not_auto_import", { id: int("id").autoincrement().primaryKey(), value: varchar("value", { length: 320 }).notNull().unique(), kind: mysqlEnum("kind", ["phone", "email"]).notNull(), createdAt: timestamp("created_at").defaultNow().notNull() });
export const dealTeamAllowlist = mysqlTable("deal_team_allowlist", { id: int("id").autoincrement().primaryKey(), name: varchar("name", { length: 190 }), phoneE164: varchar("phone_e164", { length: 20 }), email: varchar("email", { length: 320 }), fubUserId: varchar("fub_user_id", { length: 80 }), fubIdentityKey: varchar("fub_identity_key", { length: 420 }), source: mysqlEnum("source", ["fub", "manual", "test"]).notNull(), active: boolean("active").default(true).notNull(), createdAt: timestamp("created_at").defaultNow().notNull() }, (t) => [index("idx_deal_team_phone").on(t.phoneE164), index("idx_deal_team_email").on(t.email), uniqueIndex("idx_deal_team_fub_identity").on(t.fubIdentityKey)]);

/**
 * Idempotent same-lead Chicago-day requests and durable CRM-side-effect work.
 * A "save" is the buyer's favourite mark on a home: it shares the task/note/
 * email machinery, and `removed_at` records an unsave without losing the
 * notification that already went out.
 */
export const dealTourRequests = mysqlTable("deal_tour_requests", {
  id: int("id").autoincrement().primaryKey(), leadId: int("lead_id").notNull(), homeId: int("home_id").notNull(), requestType: mysqlEnum("request_type", ["tour", "ask", "save"]).notNull(),
  preferredAt: timestamp("preferred_at").notNull(), chicagoDay: varchar("chicago_day", { length: 10 }).notNull(), fubTaskId: varchar("fub_task_id", { length: 80 }), fubNoteId: varchar("fub_note_id", { length: 80 }), fubNoteSentAt: timestamp("fub_note_sent_at"), emailSentAt: timestamp("email_sent_at"), removedAt: timestamp("removed_at"), createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("idx_deal_tour_lead_home_day_type").on(t.leadId, t.homeId, t.chicagoDay, t.requestType), index("idx_deal_tour_lead_day").on(t.leadId, t.chicagoDay)]);
/** Every FUB object this system touched, including found contacts, for safe cleanup and auditability. */
export const dealFubRecords = mysqlTable("deal_fub_records", {
  id: int("id").autoincrement().primaryKey(),
  leadId: int("lead_id").notNull(),
  kind: mysqlEnum("kind", ["person", "event", "note", "task"]).notNull(),
  fubId: varchar("fub_id", { length: 80 }).notNull(),
  /** A found pre-existing person is recorded as false and must never be deleted by test cleanup. */
  createdByUs: boolean("created_by_us").default(false).notNull(),
  /** Cleanup is resumable: a failed remote deletion is retained with its error rather than forgotten. */
  cleanedAt: timestamp("cleaned_at"),
  lastCleanupError: text("last_cleanup_error"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [uniqueIndex("idx_deal_fub_record_kind_id").on(t.kind, t.fubId), index("idx_deal_fub_record_lead").on(t.leadId, t.kind)]);
/** The lease token makes an expired worker unable to complete a job reclaimed by another worker. */
export const dealFubJobs = mysqlTable("deal_fub_jobs", { id: int("id").autoincrement().primaryKey(), leadId: int("lead_id").notNull(), operation: varchar("operation", { length: 80 }).notNull(), payload: text("payload").notNull(), status: mysqlEnum("status", ["pending", "leased", "synced", "failed"]).default("pending").notNull(), attempts: int("attempts").default(0).notNull(), lastError: text("last_error"), nextAttemptAt: timestamp("next_attempt_at"), leaseToken: varchar("lease_token", { length: 80 }), leasedAt: timestamp("leased_at"), completedAt: timestamp("completed_at"), createdAt: timestamp("created_at").defaultNow().notNull() }, (t) => [uniqueIndex("idx_deal_fub_lead_operation").on(t.leadId, t.operation), index("idx_deal_fub_status").on(t.status, t.nextAttemptAt)]);
export const dealCommunityViews = mysqlTable("deal_community_views", { id: int("id").autoincrement().primaryKey(), leadId: int("lead_id").notNull(), communityId: int("community_id").notNull(), viewedAt: timestamp("viewed_at").defaultNow().notNull() }, (t) => [index("idx_deal_view_lead").on(t.leadId, t.viewedAt)]);
export const dealJobRuns = mysqlTable("deal_job_runs", { id: int("id").autoincrement().primaryKey(), jobName: varchar("job_name", { length: 100 }).notNull(), chicagoDay: varchar("chicago_day", { length: 10 }).notNull(), status: mysqlEnum("status", ["running", "ok", "failed", "skipped"]).notNull(), detail: text("detail"), startedAt: timestamp("started_at").defaultNow().notNull(), completedAt: timestamp("completed_at") }, (t) => [uniqueIndex("idx_deal_job_daily").on(t.jobName, t.chicagoDay)]);
/**
 * What each scheduled builder check found (changes and new holds), kept until
 * it goes out in the morning summary email (or the evening follow-up). Private:
 * entries name communities and builders and are only ever read by the sync.
 */
export const dealSyncDigestEntries = mysqlTable("deal_sync_digest_entries", {
  id: int("id").autoincrement().primaryKey(),
  summaries: mediumtext("summaries").notNull(),
  holds: mediumtext("holds").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  sentAt: timestamp("sent_at"),
}, (t) => [index("idx_deal_sync_digest_sent").on(t.sentAt)]);
export const dealPhotoRenders = mysqlTable("deal_photo_renders", { id: int("id").autoincrement().primaryKey(), photoId: int("photo_id").notNull(), leadId: int("lead_id").notNull(), version: varchar("version", { length: 64 }).notNull(), storageKey: text("storage_key").notNull(), expiresAt: timestamp("expires_at").notNull(), createdAt: timestamp("created_at").defaultNow().notNull() }, (t) => [uniqueIndex("idx_deal_photo_render").on(t.photoId, t.leadId, t.version), index("idx_deal_photo_render_expiry").on(t.expiresAt)]);

/**
 * Durable buyer-funnel notifications. Alert content is server/admin-only; public
 * routes never select this table. A unique dedupe key makes first-unlock and
 * newly-discovered profile-flag alerts safe across retries and concurrent calls.
 */
export const dealAlerts = mysqlTable("deal_alerts", {
  id: int("id").autoincrement().primaryKey(),
  dedupeKey: varchar("dedupe_key", { length: 191 }).notNull().unique(),
  leadId: int("lead_id").notNull(),
  kind: mysqlEnum("kind", ["first_unlock", "profile_flag", "agent_update"]).notNull(),
  deliveryMode: mysqlEnum("delivery_mode", ["immediate", "hourly_digest"]).notNull(),
  recipients: text("recipients").notNull(),
  subject: varchar("subject", { length: 255 }).notNull(),
  content: text("content").notNull(),
  status: mysqlEnum("status", ["pending", "sending", "sent", "failed"]).default("pending").notNull(),
  attempts: int("attempts").default(0).notNull(),
  deliveryLog: varchar("delivery_log", { length: 255 }),
  lastError: text("last_error"),
  scheduledFor: timestamp("scheduled_for").notNull(),
  deliveredAt: timestamp("delivered_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
}, (t) => [index("idx_deal_alerts_delivery").on(t.status, t.scheduledFor), index("idx_deal_alerts_lead").on(t.leadId, t.createdAt)]);

/**
 * Immutable operational audit of every actual email transport attempt. The
 * exact owner-only fallback value is retained so staff can distinguish it from
 * a transactional email sent by Resend without exposing any secret.
 */
export const dealEmailLogs = mysqlTable("deal_email_logs", {
  id: int("id").autoincrement().primaryKey(),
  alertId: int("alert_id"),
  category: varchar("category", { length: 60 }).notNull(),
  recipients: text("recipients").notNull(),
  subject: varchar("subject", { length: 255 }).notNull(),
  provider: mysqlEnum("provider", ["resend", "owner_notification"]).notNull(),
  deliveryStatus: mysqlEnum("delivery_status", ["sent", "failed", "owner_only_fallback"]).notNull(),
  deliveryLog: varchar("delivery_log", { length: 255 }).notNull(),
  lastError: text("last_error"),
  deliveredAt: timestamp("delivered_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("idx_deal_email_logs_alert").on(t.alertId, t.createdAt), index("idx_deal_email_logs_created").on(t.createdAt)]);

/**
 * Supplied source import (docs/builder-deals-supplied-import.md). A builder with
 * a key here is "supplied": its communities are read from the latest import the
 * owner's own browser agent posted to /api/deals/import instead of being fetched.
 * Only the SHA-256 of the key is stored; the plaintext is shown to the admin once.
 */
export const dealSuppliedImportKeys = mysqlTable("deal_supplied_import_keys", {
  id: int("id").autoincrement().primaryKey(),
  builder: varchar("builder", { length: 80 }).notNull().unique(),
  keyHash: varchar("key_hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
/** The latest (and the previous) import per community. Private: the payload names homes, addresses and plans. */
export const dealSuppliedImports = mysqlTable("deal_supplied_imports", {
  id: int("id").autoincrement().primaryKey(),
  communityId: int("community_id").notNull(),
  builder: varchar("builder", { length: 80 }).notNull(),
  payload: mediumtext("payload").notNull(),
  capturedAt: timestamp("captured_at").notNull(),
  receivedAt: timestamp("received_at").defaultNow().notNull(),
}, (t) => [index("idx_deal_supplied_imports_community").on(t.communityId, t.capturedAt)]);
/** One row per authenticated import call, for the per-builder hourly limit; rows older than a day are pruned. */
export const dealSuppliedImportCalls = mysqlTable("deal_supplied_import_calls", {
  id: int("id").autoincrement().primaryKey(),
  builder: varchar("builder", { length: 80 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("idx_deal_supplied_import_calls").on(t.builder, t.createdAt)]);

/**
 * Apartments (Dec 21, 2026). The apartment search for renters and the locator
 * tools for the team, on the Builder Deals bones.
 *
 * Privacy rule, enforced in shared/apartments.ts and its test: nothing a
 * community pays a locator (percent, flat fee, bonus, basis, notes, who set it)
 * and no leasing contact ever goes to a renter. Those columns are grouped
 * under "Locator-only" below.
 *
 * Data rule: communities and photos come from each community's own public
 * website or from the team; commissions are entered by the team. Nothing is
 * copied from a paid apartment data service.
 */
export const apartmentCommunities = mysqlTable(
  "apartment_communities",
  {
    id: int("id").autoincrement().primaryKey(),
    /** Random public handle used in links, so a link never carries the row id. */
    handle: varchar("handle", { length: 16 }).notNull().unique(),
    name: varchar("name", { length: 190 }).notNull(),
    managementCompany: varchar("management_company", { length: 190 }),
    address: varchar("address", { length: 255 }).notNull(),
    city: varchar("city", { length: 120 }).notNull(),
    state: varchar("state", { length: 2 }).default("TX").notNull(),
    zip: varchar("zip", { length: 10 }),
    /** san-antonio | austin | dfw | houston | new-braunfels. */
    market: varchar("market", { length: 40 }).notNull(),
    areaLabel: varchar("area_label", { length: 120 }),
    lat: varchar("lat", { length: 32 }),
    lng: varchar("lng", { length: 32 }),
    websiteUrl: text("website_url"),
    phone: varchar("phone", { length: 40 }),
    yearBuilt: int("year_built"),
    bedsMin: int("beds_min"),
    bedsMax: int("beds_max"),
    rentMin: int("rent_min"),
    rentMax: int("rent_max"),
    sqftMin: int("sqft_min"),
    sqftMax: int("sqft_max"),
    amenities: text("amenities"), // JSON string array
    petPolicy: varchar("pet_policy", { length: 255 }),
    /** The move-in special as the community advertises it ("6 weeks free"). */
    specials: text("specials"),
    specialsUpdatedAt: timestamp("specials_updated_at"),
    /** Second-chance options, shown to renters as a filter. */
    acceptsBrokenLease: boolean("accepts_broken_lease").default(false).notNull(),
    acceptsEviction: boolean("accepts_eviction").default(false).notNull(),
    acceptsLowCredit: boolean("accepts_low_credit").default(false).notNull(),
    incomeRestricted: boolean("income_restricted").default(false).notNull(),
    acceptsFelony: boolean("accepts_felony").default(false).notNull(),
    acceptsMisdemeanor: boolean("accepts_misdemeanor").default(false).notNull(),
    acceptsForeclosure: boolean("accepts_foreclosure").default(false).notNull(),
    acceptsBankruptcy: boolean("accepts_bankruptcy").default(false).notNull(),
    /** Locator-only from here down to commissionConfirmed. */
    secondChanceNotes: text("second_chance_notes"),
    leasingContactName: varchar("leasing_contact_name", { length: 190 }),
    leasingContactEmail: varchar("leasing_contact_email", { length: 320 }),
    leasingContactPhone: varchar("leasing_contact_phone", { length: 40 }),
    /** Percent of one month's rent when the locator sends the client, 100 = one full month. */
    commissionPercent: int("commission_percent"),
    /** Percent when the locator escorts the client in person; null = same as sending. */
    commissionEscortPercent: int("commission_escort_percent"),
    /** Flat fee in dollars, for communities that pay a fixed amount instead. */
    commissionFlat: int("commission_flat"),
    /** Extra flat bonus in dollars on top of the percent or flat fee. */
    commissionBonus: int("commission_bonus"),
    commissionBasis: mysqlEnum("commission_basis", ["market_rent", "net_effective", "flat", "unknown"]).default("unknown").notNull(),
    /** How to get paid there: guest card rules, escort rules, invoice address. */
    commissionNotes: text("commission_notes"),
    commissionSetByTeamId: int("commission_set_by_team_id"),
    commissionSetByName: varchar("commission_set_by_name", { length: 190 }),
    commissionSetAt: timestamp("commission_set_at"),
    /** True once a team member confirmed the number with the community. */
    commissionConfirmed: boolean("commission_confirmed").default(false).notNull(),
    /** What the community said when asked if it pays locators; null = not asked yet. */
    paysLocators: mysqlEnum("pays_locators", ["yes", "no", "call_back"]),
    /** YYYY-MM-DD the pay was last confirmed with the community. */
    commissionConfirmedOn: varchar("commission_confirmed_on", { length: 10 }),
    /** The row's id in the list it was loaded from (the commission sheet's Complex ID), so a renamed community still matches. */
    sourceKey: varchar("source_key", { length: 64 }),
    /** What the commission sheet said about this community's pay the last time the daily read looked (shared/apartmentsSheetSync.ts, sheetPayMark). Null = never looked. */
    sheetPaySeen: varchar("sheet_pay_seen", { length: 64 }),
    /** Where the row came from and the page it is read from. */
    source: mysqlEnum("source", ["manual", "bulk", "site"]).default("manual").notNull(),
    sourceUrl: text("source_url"),
    lastSyncAt: timestamp("last_sync_at"),
    /** draft rows are never shown to renters; live rows are; paused rows are hidden again. */
    status: mysqlEnum("status", ["draft", "live", "paused"]).default("draft").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("idx_apartment_communities_market").on(t.status, t.market), index("idx_apartment_communities_city").on(t.city), index("idx_apartment_communities_source_key").on(t.sourceKey)]
);
export type ApartmentCommunity = typeof apartmentCommunities.$inferSelect;
export type InsertApartmentCommunity = typeof apartmentCommunities.$inferInsert;

export const apartmentFloorplans = mysqlTable(
  "apartment_floorplans",
  {
    id: int("id").autoincrement().primaryKey(),
    communityId: int("community_id").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    /** 0 = studio. */
    beds: int("beds").notNull(),
    /** "1", "1.5", "2". */
    baths: varchar("baths", { length: 8 }),
    sqft: int("sqft"),
    rentMin: int("rent_min"),
    rentMax: int("rent_max"),
    availableCount: int("available_count"),
    /** YYYY-MM-DD of the soonest move-in, when the community publishes one. */
    availableFrom: varchar("available_from", { length: 10 }),
    sourceKey: varchar("source_key", { length: 190 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("idx_apartment_floorplans_community").on(t.communityId, t.beds)]
);
export type ApartmentFloorplan = typeof apartmentFloorplans.$inferSelect;

export const apartmentPhotos = mysqlTable(
  "apartment_photos",
  {
    id: int("id").autoincrement().primaryKey(),
    communityId: int("community_id").notNull(),
    floorplanId: int("floorplan_id"),
    sourceUrl: text("source_url"),
    storageKey: text("storage_key"),
    caption: varchar("caption", { length: 190 }),
    kind: mysqlEnum("kind", ["exterior", "interior", "amenity", "floorplan", "other"]).default("other").notNull(),
    sortOrder: int("sort_order").default(0).notNull(),
    width: int("width"),
    height: int("height"),
    active: boolean("active").default(true).notNull(),
    /**
     * The sign check (queue item 23, Dec 30 2026): the words a reading pass found in the picture, lowercase and
     * space-joined ("" when it found none), and when it was read. While renters see no names, a photo is shown to
     * them only once it has been read and its words do not give the community away. Agents always see every photo.
     */
    signWords: text("sign_words"),
    signReadAt: timestamp("sign_read_at"),
    signTries: int("sign_tries").default(0).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_apartment_photos_community").on(t.communityId, t.sortOrder)]
);
export type ApartmentPhoto = typeof apartmentPhotos.$inferSelect;

/** Every commission change, so a number can always be traced to who set it and when. Locator-only. */
export const apartmentCommissionHistory = mysqlTable(
  "apartment_commission_history",
  {
    id: int("id").autoincrement().primaryKey(),
    communityId: int("community_id").notNull(),
    commissionPercent: int("commission_percent"),
    commissionEscortPercent: int("commission_escort_percent"),
    commissionFlat: int("commission_flat"),
    commissionBonus: int("commission_bonus"),
    commissionBasis: mysqlEnum("commission_basis", ["market_rent", "net_effective", "flat", "unknown"]).default("unknown").notNull(),
    commissionNotes: text("commission_notes"),
    confirmed: boolean("confirmed").default(false).notNull(),
    setByTeamId: int("set_by_team_id"),
    setByName: varchar("set_by_name", { length: 190 }),
    /** edit = one community changed in the app, bulk = the paste box, sheet = the daily read of the team's commission sheet, report = "Report this pay". */
    via: mysqlEnum("via", ["edit", "bulk", "sheet", "report"]).default("edit").notNull(),
    /** A report's own day (YYYY-MM-DD): when the agent learned this pay. Null for everything that is not a report. */
    asOf: varchar("as_of", { length: 10 }),
    /** False when a report was older than the pay on file, so it was kept here and changed nothing. */
    applied: boolean("applied").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_apartment_commission_history").on(t.communityId, t.createdAt)]
);

/** A renter's inquiry. locatorTeamId is the locator whose link or form it came through; null goes to the default owner. */
export const apartmentInquiries = mysqlTable(
  "apartment_inquiries",
  {
    id: int("id").autoincrement().primaryKey(),
    communityId: int("community_id"),
    floorplanId: int("floorplan_id"),
    locatorTeamId: int("locator_team_id"),
    /** Set on a row that belongs to an outside agent on the subscription (apartment_subscribers.id). Such a row is never the team's: its team id is 0. */
    subscriberId: int("subscriber_id"),
    leadFormId: int("lead_form_id"),
    clientListId: int("client_list_id"),
    name: varchar("name", { length: 190 }).notNull(),
    phoneE164: varchar("phone_e164", { length: 20 }),
    email: varchar("email", { length: 320 }),
    /** YYYY-MM-DD. */
    moveInDate: varchar("move_in_date", { length: 10 }),
    budget: int("budget"),
    beds: varchar("beds", { length: 20 }),
    areas: varchar("areas", { length: 255 }),
    message: text("message"),
    /** JSON object of the form's extra answers, keyed by field id. */
    answers: text("answers"),
    consentText: text("consent_text"),
    sourceCode: varchar("source_code", { length: 120 }),
    fubStatus: mysqlEnum("fub_status", ["pending", "synced", "failed", "skipped"]).default("pending").notNull(),
    fubPersonId: varchar("fub_person_id", { length: 80 }),
    fubAttempts: int("fub_attempts").default(0).notNull(),
    fubError: text("fub_error"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_apartment_inquiries_subscriber").on(t.subscriberId, t.createdAt), index("idx_apartment_inquiries_locator").on(t.locatorTeamId, t.createdAt), index("idx_apartment_inquiries_fub").on(t.fubStatus, t.createdAt)]
);
export type ApartmentInquiry = typeof apartmentInquiries.$inferSelect;

/** A lead form a locator built for themselves: its own link, its own questions, leads land with its owner. */
export const apartmentLeadForms = mysqlTable(
  "apartment_lead_forms",
  {
    id: int("id").autoincrement().primaryKey(),
    token: varchar("token", { length: 64 }).notNull().unique(),
    ownerTeamId: int("owner_team_id").notNull(),
    /** Set on a row that belongs to an outside agent on the subscription (apartment_subscribers.id). Such a row is never the team's: its team id is 0. */
    subscriberId: int("subscriber_id"),
    title: varchar("title", { length: 190 }).notNull(),
    intro: varchar("intro", { length: 500 }),
    /** JSON array of field definitions (id, label, kind, required, options). */
    fields: text("fields").notNull(),
    active: boolean("active").default(true).notNull(),
    openCount: int("open_count").default(0).notNull(),
    submitCount: int("submit_count").default(0).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("idx_apartment_lead_forms_subscriber").on(t.subscriberId, t.createdAt), index("idx_apartment_lead_forms_owner").on(t.ownerTeamId, t.createdAt)]
);
export type ApartmentLeadForm = typeof apartmentLeadForms.$inferSelect;

/** A list of apartments a locator sent to one client. picks is a JSON array of community handles in the locator's order. */
export const apartmentClientLists = mysqlTable(
  "apartment_client_lists",
  {
    id: int("id").autoincrement().primaryKey(),
    token: varchar("token", { length: 64 }).notNull().unique(),
    locatorTeamId: int("locator_team_id").notNull(),
    /** Set on a row that belongs to an outside agent on the subscription (apartment_subscribers.id). Such a row is never the team's: its team id is 0. */
    subscriberId: int("subscriber_id"),
    clientName: varchar("client_name", { length: 190 }).notNull(),
    clientPhoneE164: varchar("client_phone_e164", { length: 20 }),
    clientEmail: varchar("client_email", { length: 320 }),
    fubPersonId: varchar("fub_person_id", { length: 80 }),
    note: varchar("note", { length: 500 }),
    picks: text("picks").notNull(),
    /** JSON array of the handles the client marked "Love it". */
    loved: text("loved"),
    lastLovedAt: timestamp("last_loved_at"),
    openedAt: timestamp("opened_at"),
    openCount: int("open_count").default(0).notNull(),
    expiresAt: timestamp("expires_at"),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("idx_apartment_client_lists_subscriber").on(t.subscriberId, t.createdAt), index("idx_apartment_client_lists_locator").on(t.locatorTeamId, t.createdAt)]
);
export type ApartmentClientList = typeof apartmentClientLists.$inferSelect;

/** One row per guest card, lease confirmation or invoice a locator made in the leasing tools. Locator-only. */
export const apartmentLeasingDocs = mysqlTable(
  "apartment_leasing_docs",
  {
    id: int("id").autoincrement().primaryKey(),
    kind: mysqlEnum("kind", ["guest_card", "lease_confirmation", "apartment_invoice", "listing_invoice"]).notNull(),
    locatorTeamId: int("locator_team_id").notNull(),
    /** Set on a row that belongs to an outside agent on the subscription (apartment_subscribers.id). Such a row is never the team's: its team id is 0. */
    subscriberId: int("subscriber_id"),
    communityId: int("community_id"),
    clientName: varchar("client_name", { length: 190 }),
    clientEmail: varchar("client_email", { length: 320 }),
    clientPhone: varchar("client_phone", { length: 40 }),
    fubPersonId: varchar("fub_person_id", { length: 80 }),
    invoiceNumber: varchar("invoice_number", { length: 40 }),
    /** JSON of every field as the locator filled it, so the document can be opened again. */
    payload: mediumtext("payload").notNull(),
    sentTo: varchar("sent_to", { length: 320 }),
    sentAt: timestamp("sent_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_apartment_leasing_docs_subscriber").on(t.subscriberId, t.createdAt), index("idx_apartment_leasing_docs_locator").on(t.locatorTeamId, t.createdAt), index("idx_apartment_leasing_docs_community").on(t.communityId)]
);
export type ApartmentLeasingDoc = typeof apartmentLeasingDocs.$inferSelect;

/**
 * Team leads see every locator's clients in the client search; everyone else
 * sees only their own. Kept apart from deal_team_allowlist because the nightly
 * FUB mirror owns those rows. A lead is matched on any of the three keys.
 */
export const apartmentTeamLeads = mysqlTable(
  "apartment_team_leads",
  {
    id: int("id").autoincrement().primaryKey(),
    name: varchar("name", { length: 190 }).notNull(),
    fubUserId: varchar("fub_user_id", { length: 80 }),
    email: varchar("email", { length: 320 }),
    phoneE164: varchar("phone_e164", { length: 20 }),
    active: boolean("active").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("idx_apartment_team_leads_fub").on(t.fubUserId), index("idx_apartment_team_leads_email").on(t.email)]
);

/**
 * Keys for the commission import door (POST /api/apartments/commissions): the
 * daily task that reads the team's commission sheet posts it with one. Only
 * the SHA-256 of a key is stored; the key itself is shown to the admin once.
 */
export const apartmentImportKeys = mysqlTable("apartment_import_keys", {
  id: int("id").autoincrement().primaryKey(),
  label: varchar("label", { length: 120 }).notNull(),
  keyHash: varchar("key_hash", { length: 64 }).notNull().unique(),
  lastUsedAt: timestamp("last_used_at"),
  revokedAt: timestamp("revoked_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * One row per signed apartment lease (Dec 24, 2026). It is the site's side of a deal in Follow Up Boss's
 * existing "Lease Applications" pipeline: the stage is worked out from the timestamps here
 * (shared/apartmentsLeaseFlow.ts) and pushed to the deal. Locator-only; money is whole cents.
 */
export const apartmentLeases = mysqlTable(
  "apartment_leases",
  {
    id: int("id").autoincrement().primaryKey(),
    locatorTeamId: int("locator_team_id").notNull(),
    /** Set on a row that belongs to an outside agent on the subscription (apartment_subscribers.id). Such a row is never the team's: its team id is 0. */
    subscriberId: int("subscriber_id"),
    communityId: int("community_id"),
    communityName: varchar("community_name", { length: 190 }).notNull(),
    clientName: varchar("client_name", { length: 190 }).notNull(),
    clientEmail: varchar("client_email", { length: 320 }),
    clientPhone: varchar("client_phone", { length: 40 }),
    fubPersonId: varchar("fub_person_id", { length: 80 }),
    unit: varchar("unit", { length: 40 }),
    /** YYYY-MM-DD. */
    moveInDate: varchar("move_in_date", { length: 10 }),
    rentCents: int("rent_cents"),
    commissionCents: int("commission_cents"),
    signedAt: timestamp("signed_at").defaultNow().notNull(),
    confirmationSentAt: timestamp("confirmation_sent_at"),
    invoiceSentAt: timestamp("invoice_sent_at"),
    invoiceNumber: varchar("invoice_number", { length: 40 }),
    paidAt: timestamp("paid_at"),
    paidCents: int("paid_cents"),
    enteredInQbAt: timestamp("entered_in_qb_at"),
    enteredInQbByName: varchar("entered_in_qb_by_name", { length: 190 }),
    /** "This lease fell through" (Dec 28, 2026). A cancelled lease is kept, out of the money and the reminders; its Follow Up Boss deal is taken out. */
    cancelledAt: timestamp("cancelled_at"),
    cancelledByName: varchar("cancelled_by_name", { length: 190 }),
    fubDealId: varchar("fub_deal_id", { length: 80 }),
    /** The stage the Follow Up Boss deal was last put in by us; on a cancelled lease, how the deal was taken out ("cancelled_deleted", "cancelled_moved", "cancelled_none"). */
    fubStage: varchar("fub_stage", { length: 40 }),
    fubStatus: mysqlEnum("fub_status", ["pending", "synced", "failed"]).default("pending").notNull(),
    fubError: varchar("fub_error", { length: 500 }),
    fubAttempts: int("fub_attempts").default(0).notNull(),
    fubSyncedAt: timestamp("fub_synced_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("idx_apartment_leases_subscriber").on(t.subscriberId, t.createdAt), index("idx_apartment_leases_locator").on(t.locatorTeamId, t.createdAt), index("idx_apartment_leases_fub").on(t.fubStatus, t.updatedAt)]
);
export type ApartmentLease = typeof apartmentLeases.$inferSelect;
export type InsertApartmentLease = typeof apartmentLeases.$inferInsert;

/**
 * An agent outside the brokerage on the $19.99 a month subscription (Dec 24, 2026). One row per subscriber: who
 * they are, their own broker's details for the guest card, how the subscription stands, and their own CRM
 * connection. No card or bank detail is ever stored here: only the payment company's ids for the customer and
 * the subscription. The CRM key is stored encrypted (server/apartmentsSecrets.ts) and never sent to a browser.
 */
export const apartmentSubscribers = mysqlTable(
  "apartment_subscribers",
  {
    id: int("id").autoincrement().primaryKey(),
    name: varchar("name", { length: 190 }).notNull(),
    email: varchar("email", { length: 320 }).notNull(),
    /** The mobile they sign in with. */
    phoneE164: varchar("phone_e164", { length: 20 }).notNull(),
    brokerageName: varchar("brokerage_name", { length: 120 }),
    brokerageLicense: varchar("brokerage_license", { length: 10 }),
    brokerName: varchar("broker_name", { length: 120 }),
    brokerPhone: varchar("broker_phone", { length: 20 }),
    brokerEmail: varchar("broker_email", { length: 320 }),
    brokerAddressLine: varchar("broker_address_line", { length: 160 }),
    brokerCityLine: varchar("broker_city_line", { length: 120 }),
    /** A link to their own brokerage's Information About Brokerage Services form, shown on the pages their clients see. https only. */
    brokerIabsUrl: varchar("broker_iabs_url", { length: 500 }),
    /**
     * For the lease confirmation and the invoices (shared/apartmentsSubscription.ts, BrokerBilling): the name a check is made out to,
     * an optional EIN, how the brokerage is paid (check, portal or "contact my broker") and one optional line. Never a bank detail.
     */
    brokerLegalName: varchar("broker_legal_name", { length: 160 }),
    brokerTaxId: varchar("broker_tax_id", { length: 10 }),
    brokerPayBy: varchar("broker_pay_by", { length: 10 }),
    brokerPayNote: varchar("broker_pay_note", { length: 200 }),
    status: mysqlEnum("status", ["none", "trialing", "active", "past_due", "canceled"]).default("none").notNull(),
    /** The end of what has been paid for, or of the trial. */
    periodEndsAt: timestamp("period_ends_at"),
    pastDueSince: timestamp("past_due_since"),
    billingCustomerId: varchar("billing_customer_id", { length: 120 }),
    billingSubscriptionId: varchar("billing_subscription_id", { length: 120 }),
    crmKind: mysqlEnum("crm_kind", ["none", "follow_up_boss"]).default("none").notNull(),
    /** The subscriber's own CRM key, encrypted. Never selected into anything a browser receives. */
    crmKeyCipher: text("crm_key_cipher"),
    /** The last four characters, so they can tell which key is connected. */
    crmKeyLast4: varchar("crm_key_last4", { length: 4 }),
    crmConnectedAt: timestamp("crm_connected_at"),
    /** Their own Texas (TREC) license number, asked for at sign-up. Texas only for now. */
    licenseNumber: varchar("license_number", { length: 10 }),
    /** When they ticked the sign-up terms. */
    termsAgreedAt: timestamp("terms_agreed_at"),
    /** Set once, the first time a free trial starts: one trial per person. */
    trialStartedAt: timestamp("trial_started_at"),
    /** When the newest payment message applied to this row was made, so an older one arriving late changes nothing. */
    billingEventAt: timestamp("billing_event_at"),
    /**
     * How their own license stands with the Texas Real Estate Commission's public records (shared/apartmentsLicense.ts).
     * "active": the records say so and the name matches. "review": a machine could not settle it; Peter decides.
     * "approved" / "declined": Peter's answer. "inactive": the records say it is not active. Only "active" and
     * "approved" may start a trial or see the team's pay.
     */
    licenseState: mysqlEnum("license_state", ["unchecked", "active", "review", "approved", "declined", "inactive"]).default("unchecked").notNull(),
    licenseCheckedAt: timestamp("license_checked_at"),
    /** What the records said, in plain words, for Peter's "Needs your OK" list. */
    licenseNote: varchar("license_note", { length: 300 }),
    licenseHolderName: varchar("license_holder_name", { length: 190 }),
    /** YYYY-MM-DD. */
    licenseExpiresOn: varchar("license_expires_on", { length: 10 }),
    /** Set when they unsubscribe from the monthly email. Never cleared by the site: it stops for good. */
    emailOptOutAt: timestamp("email_opt_out_at"),
    /** Their own unsubscribe link's token. Opens nothing else. */
    emailToken: varchar("email_token", { length: 64 }),
    /** The monthly email hand-off to the brokerage's own Follow Up Boss: the contact made for them and the tag last set. */
    campaignPersonId: varchar("campaign_person_id", { length: 80 }),
    campaignTag: varchar("campaign_tag", { length: 60 }),
    campaignSyncedAt: timestamp("campaign_synced_at"),
    /** When the site last said "send this person's monthly email", and which of the two emails it was. */
    campaignPulseAt: timestamp("campaign_pulse_at"),
    campaignPulseTag: varchar("campaign_pulse_tag", { length: 60 }),
    /**
     * Their own apartment search link, /apartments/with/<page_slug> (Dec 28, 2026). Made from their name the first time
     * their page may open. It is only an address: whether the page is open is decided fresh on every visit
     * (server/apartmentsAgentPage.ts).
     */
    pageSlug: varchar("page_slug", { length: 60 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [
    uniqueIndex("idx_apartment_subscribers_phone").on(t.phoneE164), uniqueIndex("idx_apartment_subscribers_email").on(t.email), index("idx_apartment_subscribers_billing").on(t.billingCustomerId),
    // One account, and so one free trial, per license number.
    uniqueIndex("idx_apartment_subscribers_license").on(t.licenseNumber), uniqueIndex("idx_apartment_subscribers_email_token").on(t.emailToken), index("idx_apartment_subscribers_license_state").on(t.licenseState),
    uniqueIndex("idx_apartment_subscribers_page_slug").on(t.pageSlug),
  ]
);

/**
 * A subscriber's signed-in browser (Dec 24, 2026). Only the SHA-256 of the cookie's value is kept, so a copy of
 * this table signs nobody in. Separate from the team's session on purpose: a subscriber is never a team member.
 */
export const apartmentSubscriberSessions = mysqlTable(
  "apartment_subscriber_sessions",
  {
    id: int("id").autoincrement().primaryKey(),
    subscriberId: int("subscriber_id").notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("idx_apartment_subscriber_sessions_token").on(t.tokenHash), index("idx_apartment_subscriber_sessions_subscriber").on(t.subscriberId)]
);
/**
 * What a community pays, as ONE subscriber typed it in for themselves (Dec 24, 2026). Kept apart from the pay
 * on apartment_communities, which is the team's: a subscriber never changes that, and (unless the owner's
 * switch is on) never sees it. One row per subscriber and community.
 */
export const apartmentSubscriberPay = mysqlTable(
  "apartment_subscriber_pay",
  {
    id: int("id").autoincrement().primaryKey(),
    subscriberId: int("subscriber_id").notNull(),
    communityId: int("community_id").notNull(),
    commissionPercent: int("commission_percent"),
    commissionEscortPercent: int("commission_escort_percent"),
    commissionFlat: int("commission_flat"),
    commissionBonus: int("commission_bonus"),
    commissionBasis: mysqlEnum("commission_basis", ["market_rent", "net_effective", "flat", "unknown"]).default("unknown").notNull(),
    commissionNotes: text("commission_notes"),
    /** YYYY-MM-DD the subscriber confirmed it with the community; null when they have not. */
    confirmedOn: varchar("confirmed_on", { length: 10 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [uniqueIndex("idx_apartment_subscriber_pay_one").on(t.subscriberId, t.communityId)]
);
export type ApartmentSubscriberPay = typeof apartmentSubscriberPay.$inferSelect;

export type ApartmentSubscriberSession = typeof apartmentSubscriberSessions.$inferSelect;
export type ApartmentSubscriber = typeof apartmentSubscribers.$inferSelect;
export type InsertApartmentSubscriber = typeof apartmentSubscribers.$inferInsert;

/**
 * The texting robot's conversations (Dec 24, 2026; queue item 7). One row per renter, keyed by their phone, so a
 * person who fills in two forms has one conversation and a "stop" holds for every form they ever fill in.
 * Nothing in these two tables is a sent text: `practice` rows are what the robot WOULD have sent.
 */
export const apartmentRobotThreads = mysqlTable(
  "apartment_robot_threads",
  {
    id: int("id").autoincrement().primaryKey(),
    /** The newest inquiry from this person (apartment_inquiries.id). Null only on a made-up practice renter. */
    inquiryId: int("inquiry_id"),
    /** Whose lead it is on the team; null = came with no locator. */
    locatorTeamId: int("locator_team_id"),
    name: varchar("name", { length: 190 }).notNull(),
    phoneE164: varchar("phone_e164", { length: 20 }).notNull(),
    /** A made-up renter Peter added to try the robot: the only kind a reply can be typed in for. */
    sandbox: boolean("sandbox").default(false).notNull(),
    stage: mysqlEnum("stage", ["new", "hello_sent", "list_sent", "tour_wanted", "tour_set", "followed_up", "with_peter", "stopped"]).default("new").notNull(),
    /** Peter paused this one conversation: the robot writes nothing more until he lets it go on. */
    paused: boolean("paused").default(false).notNull(),
    optedOutAt: timestamp("opted_out_at"),
    lastInAt: timestamp("last_in_at"),
    lastOutAt: timestamp("last_out_at"),
    nudges: int("nudges").default(0).notNull(),
    /** JSON array of community handles on the list the robot picked, in its order. */
    listPicks: text("list_picks"),
    /** The real list's token (apartment_client_lists.token), once one is made. None is made in practice. */
    listToken: varchar("list_token", { length: 64 }),
    tourCommunityId: int("tour_community_id"),
    tourCommunity: varchar("tour_community", { length: 190 }),
    tourEscortOnly: boolean("tour_escort_only").default(false).notNull(),
    tourGuestCardSent: boolean("tour_guest_card_sent").default(false).notNull(),
    /** The time as it is said in a text ("Saturday at 2 PM") and the moment itself. */
    tourWhen: varchar("tour_when", { length: 120 }),
    tourAt: timestamp("tour_at"),
    /** Why the robot is waiting, in plain words, and when it looks again. */
    waitingOn: varchar("waiting_on", { length: 300 }),
    nextCheckAt: timestamp("next_check_at").defaultNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [uniqueIndex("idx_apartment_robot_threads_phone").on(t.phoneE164), index("idx_apartment_robot_threads_due").on(t.paused, t.nextCheckAt), index("idx_apartment_robot_threads_inquiry").on(t.inquiryId)]
);
export type ApartmentRobotThread = typeof apartmentRobotThreads.$inferSelect;
export type InsertApartmentRobotThread = typeof apartmentRobotThreads.$inferInsert;

/**
 * Every line of a robot conversation: a text it wrote (`out`), a text from the renter (`in`), and things for
 * Peter (`note`). Status: `practice` = written while practising, never left the site; `draft` = waiting for
 * Peter's tap; `approved` = Peter said send; `sent` = his Mac reported it sent; `dropped` = he threw it away;
 * `received` = a text from the renter; `open` / `done` = a note for Peter and whether he dealt with it;
 * `rehearsed` = an approved practice text his Mac showed him and did NOT send (practice renters only).
 */
export const apartmentRobotMessages = mysqlTable(
  "apartment_robot_messages",
  {
    id: int("id").autoincrement().primaryKey(),
    threadId: int("thread_id").notNull(),
    direction: mysqlEnum("direction", ["out", "in", "note"]).notNull(),
    kind: mysqlEnum("kind", ["text", "tell_peter", "guest_card"]).default("text").notNull(),
    body: text("body").notNull(),
    /** The robot's reason for this line, for Peter's eyes. */
    why: varchar("why", { length: 300 }),
    status: mysqlEnum("status", ["practice", "draft", "approved", "sent", "dropped", "received", "open", "done", "rehearsed"]).notNull(),
    /** True for a text the robot started on its own (counted toward its three a day); false for an answer. */
    counts: boolean("counts").default(false).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    settledAt: timestamp("settled_at"),
    /** When an approved text was last handed to Peter's Mac. It may be handed out again if the Mac never reports back. */
    handedAt: timestamp("handed_at"),
    /** On a text the Mac reported as received: the Mac's own id for it, so the same text is never read twice. */
    macRef: varchar("mac_ref", { length: 80 }),
    /** Live only: the earliest moment this text may be handed to the Mac (the robot's random wait, so it answers the way a person does). */
    notBefore: timestamp("not_before"),
    /** Live only: the random wait picked for this text, in milliseconds. Kept so the next text never gets the same wait. */
    waitMs: int("wait_ms"),
    /** Live only: what changes on the conversation once the Mac reports this text really went (JSON). Until then the conversation has not moved. */
    onSent: text("on_sent"),
  },
  (t) => [index("idx_apartment_robot_messages_thread").on(t.threadId, t.createdAt), index("idx_apartment_robot_messages_status").on(t.status, t.createdAt), uniqueIndex("idx_apartment_robot_messages_mac_ref").on(t.macRef)]
);
export type ApartmentRobotMessage = typeof apartmentRobotMessages.$inferSelect;
export type InsertApartmentRobotMessage = typeof apartmentRobotMessages.$inferInsert;

/**
 * A guest card the robot wrote for one community on a list it sent (queue item 16, Dec 29, 2026). One per
 * conversation and community, ever. The site sends no email: a card leaves only when the helper on Peter's own Mac
 * asks for approved cards and hands them to his Mail app. Team side only: no renter and no outside agent reads this.
 */
export const apartmentRobotCards = mysqlTable(
  "apartment_robot_cards",
  {
    id: int("id").autoincrement().primaryKey(),
    threadId: int("thread_id").notNull(),
    communityId: int("community_id").notNull(),
    /** The community's name as it was when the card was written. */
    community: varchar("community", { length: 190 }).notNull(),
    /** The leasing office's address the card goes to. Null while none is on file (status `no_address`). */
    toEmail: varchar("to_email", { length: 320 }),
    subject: varchar("subject", { length: 300 }).notNull(),
    body: text("body").notNull(),
    /** draft: waits for Peter's tap. approved: the Mac may take it. sent: the Mac reported Mail took it. */
    status: mysqlEnum("status", ["draft", "approved", "sent", "dropped", "no_address"]).notNull(),
    /** Why it is where it is, in plain words, for Peter. */
    why: varchar("why", { length: 300 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    /** When it was approved (by his tap, or at once when cards go on their own). */
    approvedAt: timestamp("approved_at"),
    /** When it was last handed to the Mac. Handed out again if the Mac never reports back. */
    handedAt: timestamp("handed_at"),
    sentAt: timestamp("sent_at"),
  },
  (t) => [uniqueIndex("idx_apartment_robot_cards_once").on(t.threadId, t.communityId), index("idx_apartment_robot_cards_status").on(t.status, t.createdAt)]
);
export type ApartmentRobotCard = typeof apartmentRobotCards.$inferSelect;
export type InsertApartmentRobotCard = typeof apartmentRobotCards.$inferInsert;
