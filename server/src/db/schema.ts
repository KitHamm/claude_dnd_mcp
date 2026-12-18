import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
/**
 * A per-row timestamp. `now()` returns the transaction's start time, so rows inserted together would tie and
 * list in arbitrary order; clock_timestamp() keeps insertion order for tables that are created in batches.
 */
const createdAtOrdered = () =>
  timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`);

const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date());

const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

// ---------------------------------------------------------------------------
// Identity, auth and tenancy
// ---------------------------------------------------------------------------

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull(),
    isAdmin: boolean("is_admin").notNull().default(false),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_lower_idx").on(sql`lower(${t.email})`)],
);

export const players = pgTable(
  "players",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  // One player identity per user. Created on first use.
  (t) => [uniqueIndex("players_user_idx").on(t.userId)],
);

export const campaignStatus = pgEnum("campaign_status", ["setup", "active", "paused", "finished"]);

export const campaigns = pgTable("campaigns", {
  id: id(),
  name: text("name").notNull(),
  tone: text("tone"),
  status: campaignStatus("status").notNull().default("setup"),
  styleProfile: jsonb("style_profile").notNull().default({}),
  calendar: jsonb("calendar").notNull().default({}),
  currentDay: integer("current_day").notNull().default(1),
  currentTime: text("current_time"),
  /**
   * Set once every NPC, place and group has a known state (new campaigns start ready; older ones are
   * reviewed once by the DM). The player's journal depends on those states being right.
   */
  journalReadyAt: timestamp("journal_ready_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const memberRole = pgEnum("member_role", ["dm_owner", "player"]);

export const campaignMembers = pgTable(
  "campaign_members",
  {
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull().default("player"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("campaign_members_pk").on(t.campaignId, t.playerId)],
);

/** Invite links. Also used for password resets (copy and paste, no email). */
export const invites = pgTable("invites", {
  id: id(),
  email: text("email").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  role: memberRole("role").notNull().default("player"),
  /** Set when the invite resets an existing user's password. */
  resetsUserId: uuid("resets_user_id").references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// OAuth provider state. Codes and tokens are stored hashed (sha256).
export const oauthClients = pgTable("oauth_clients", {
  id: id(),
  clientId: text("client_id").notNull().unique(),
  /** Full registered client information as returned by dynamic registration. */
  info: jsonb("info").notNull(),
  createdAt: createdAt(),
});

export const oauthCodes = pgTable("oauth_codes", {
  id: id(),
  codeHash: text("code_hash").notNull().unique(),
  clientId: text("client_id").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
  resource: text("resource"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

export const oauthTokens = pgTable(
  "oauth_tokens",
  {
    id: id(),
    accessTokenHash: text("access_token_hash").notNull().unique(),
    refreshTokenHash: text("refresh_token_hash").unique(),
    clientId: text("client_id").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    resource: text("resource"),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("oauth_tokens_user_idx").on(t.userId)],
);

// ---------------------------------------------------------------------------
// Content limits ("lines and veils")
// ---------------------------------------------------------------------------

export const limitLevel = pgEnum("limit_level", ["line", "veil", "allowed"]);

export const contentLimits = pgTable(
  "content_limits",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    topic: text("topic").notNull(),
    level: limitLevel("level").notNull(),
    note: text("note"),
    setBy: uuid("set_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAtOrdered(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("content_limits_topic_idx").on(t.campaignId, t.topic)],
);

// ---------------------------------------------------------------------------
// Play record
// ---------------------------------------------------------------------------

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    summary: text("summary"),
    nextHook: text("next_hook"),
    inGameStartDay: integer("in_game_start_day"),
    inGameEndDay: integer("in_game_end_day"),
  },
  (t) => [uniqueIndex("sessions_number_idx").on(t.campaignId, t.number)],
);

export const eventKind = pgEnum("event_kind", [
  "scene",
  "roll",
  "combat",
  "discovery",
  "rest",
  "travel",
  "note",
  "retcon",
]);

/** Append-only. Corrections are new `retcon` events pointing at the original. */
export const events = pgTable(
  "events",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => sessions.id, { onDelete: "set null" }),
    kind: eventKind("kind").notNull(),
    text: text("text").notNull(),
    inGameDay: integer("in_game_day"),
    inGameTime: text("in_game_time"),
    /** Linked entity ids, e.g. { npcs: [...], locations: [...] }. */
    refs: jsonb("refs").notNull().default({}),
    canon: boolean("canon").notNull().default(true),
    retconOf: uuid("retcon_of"),
    createdAt: createdAt(),
    search: tsvector("search").generatedAlwaysAs(sql`to_tsvector('english', text)`),
  },
  (t) => [
    index("events_campaign_time_idx").on(t.campaignId, t.createdAt),
    index("events_session_idx").on(t.sessionId),
    index("events_search_idx").using("gin", t.search),
  ],
);

// ---------------------------------------------------------------------------
// World. Everything here is player-visible. DM-only truths live in `secrets`.
// ---------------------------------------------------------------------------

export const regions = pgTable("regions", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id"),
  name: text("name").notNull(),
  climate: text("climate"),
  description: text("description"),
  industry: text("industry"),
  economy: text("economy"),
  races: jsonb("races").$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const locationKind = pgEnum("location_kind", [
  "town",
  "settlement",
  "poi",
  "dungeon",
  "road",
  "wilderness",
  "building",
  "other",
]);

export const locations = pgTable(
  "locations",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    regionId: uuid("region_id").references(() => regions.id, { onDelete: "set null" }),
    parentId: uuid("parent_id"),
    name: text("name").notNull(),
    kind: locationKind("kind").notNull().default("other"),
    publicDescription: text("public_description"),
    /** Whether the player has heard of or visited it: unknown | named | visited. */
    knownState: text("known_state").notNull().default("unknown"),
    /** Current, player-visible state that has nowhere else to go ("flooded, closed since Day 12"). */
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    search: tsvector("search").generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(name, '') || ' ' || coalesce(public_description, '') || ' ' || coalesce(notes, ''))`,
    ),
  },
  (t) => [
    uniqueIndex("locations_name_idx").on(t.campaignId, sql`lower(${t.name})`),
    index("locations_search_idx").using("gin", t.search),
  ],
);

export const factionKind = pgEnum("faction_kind", ["faction", "religion", "order", "guild", "government", "other"]);

/** An organisation, order, religion or guild. Everything here is what the player knows; hidden aims are secrets about it. */
export const factions = pgTable(
  "factions",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: factionKind("kind").notNull().default("faction"),
    publicDescription: text("public_description"),
    /** Current, player-visible state that has nowhere else to go. */
    notes: text("notes"),
    /** Whether the player has heard of it or dealt with it: unknown | named | known. */
    knownState: text("known_state").notNull().default("unknown"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    search: tsvector("search").generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(name, '') || ' ' || coalesce(public_description, '') || ' ' || coalesce(notes, ''))`,
    ),
  },
  (t) => [
    uniqueIndex("factions_name_idx").on(t.campaignId, sql`lower(${t.name})`),
    index("factions_search_idx").using("gin", t.search),
  ],
);

export const npcStatus = pgEnum("npc_status", ["alive", "dead", "missing", "unknown"]);

export const npcs = pgTable(
  "npcs",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "set null" }),
    factionId: uuid("faction_id").references(() => factions.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    role: text("role"),
    appearance: text("appearance"),
    mannerisms: text("mannerisms"),
    publicDescription: text("public_description"),
    status: npcStatus("status").notNull().default("alive"),
    /** What the character knows of them: unknown (not yet) | heard_of (mentioned, seen) | met (in a scene together). */
    knownState: text("known_state").notNull().default("unknown"),
    /** Current, player-visible state that has nowhere else to go ("wearing a dress since Day 12"). */
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    search: tsvector("search").generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(name, '') || ' ' || coalesce(role, '') || ' ' || coalesce(public_description, '') || ' ' || coalesce(notes, ''))`,
    ),
  },
  (t) => [
    uniqueIndex("npcs_name_idx").on(t.campaignId, sql`lower(${t.name})`),
    index("npcs_location_idx").on(t.locationId),
    index("npcs_search_idx").using("gin", t.search),
  ],
);

// ---------------------------------------------------------------------------
// Player characters
// ---------------------------------------------------------------------------

export const characters = pgTable(
  "characters",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    /** Null for companions, which are run by the DM. */
    playerId: uuid("player_id").references(() => players.id, { onDelete: "set null" }),
    npcId: uuid("npc_id").references(() => npcs.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    isCompanion: boolean("is_companion").notNull().default(false),
    className: text("class_name"),
    level: integer("level").notNull().default(1),
    race: text("race"),
    background: text("background"),
    alignment: text("alignment"),
    abilities: jsonb("abilities").notNull().default({}),
    hpCurrent: integer("hp_current"),
    hpMax: integer("hp_max"),
    armorClass: integer("armor_class"),
    speed: integer("speed"),
    proficiencies: jsonb("proficiencies").notNull().default({}),
    features: jsonb("features").$type<string[]>().notNull().default([]),
    /** [{ name, qty, notes }] */
    inventory: jsonb("inventory").$type<Array<{ name: string; qty: number; notes?: string }>>().notNull().default([]),
    /** Free-form changing state: spell slots, hit dice, conditions, money. */
    resources: jsonb("resources").$type<Record<string, unknown>>().notNull().default({}),
    backstory: text("backstory"),
    appearance: text("appearance"),
    personality: text("personality"),
    notoriety: integer("notoriety").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    search: tsvector("search").generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(name, '') || ' ' || coalesce(class_name, '') || ' ' || coalesce(race, '') || ' ' || coalesce(background, '') || ' ' || coalesce(backstory, '') || ' ' || coalesce(appearance, '') || ' ' || coalesce(personality, ''))`,
    ),
  },
  (t) => [
    uniqueIndex("characters_name_idx").on(t.campaignId, sql`lower(${t.name})`),
    index("characters_search_idx").using("gin", t.search),
  ],
);

// ---------------------------------------------------------------------------
// DM-only secrets. Reached only through the dm_* tools; never indexed, logged or echoed.
// ---------------------------------------------------------------------------

export const secretStatus = pgEnum("secret_status", ["hidden", "hinted", "revealed"]);
export const secretAbout = pgEnum("secret_about", ["plot", "npc", "location", "character", "faction"]);

export const secrets = pgTable(
  "secrets",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    /** A short label for the DM's own use. */
    title: text("title").notNull(),
    text: text("text").notNull(),
    aboutType: secretAbout("about_type").notNull().default("plot"),
    /** The npc, location or character this is about. Null for plot-level secrets. */
    aboutId: uuid("about_id"),
    status: secretStatus("status").notNull().default("hidden"),
    revealedAt: timestamp("revealed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("secrets_title_idx").on(t.campaignId, sql`lower(${t.title})`),
    index("secrets_about_idx").on(t.aboutType, t.aboutId),
  ],
);

// ---------------------------------------------------------------------------
// Time, objectives and clues
// ---------------------------------------------------------------------------

export const clockStatus = pgEnum("clock_status", ["active", "done", "missed"]);

/**
 * Countdowns and progress trackers. `hidden` clocks are the DM's own schedule (the opposition's plan)
 * and are reachable only through the dm_* tools; visible clocks are deadlines the player knows about.
 * The two kinds have separate name spaces, so a visible lookup can never reveal a hidden clock.
 */
export const clocks = pgTable(
  "clocks",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hidden: boolean("hidden").notNull().default(false),
    /** Campaign day on which it comes due. */
    dueDay: integer("due_day"),
    /** For progress clocks: how many segments there are and how many are filled. */
    segments: integer("segments"),
    filled: integer("filled").notNull().default(0),
    note: text("note"),
    status: clockStatus("status").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("clocks_name_idx").on(t.campaignId, t.hidden, sql`lower(${t.name})`)],
);

export const questKind = pgEnum("quest_kind", ["main", "local", "favour", "side", "mystery"]);
export const questStatus = pgEnum("quest_status", ["active", "completed", "failed", "abandoned"]);
export const questOwed = pgEnum("quest_owed", ["to_player", "from_player"]);

/** What the player knows they are trying to do. Player-visible; never holds hidden truths. */
export const quests = pgTable(
  "quests",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    kind: questKind("kind").notNull().default("side"),
    giverNpcId: uuid("giver_npc_id").references(() => npcs.id, { onDelete: "set null" }),
    objective: text("objective"),
    reward: text("reward"),
    dueDay: integer("due_day"),
    status: questStatus("status").notNull().default("active"),
    /** For favours: who owes whom. */
    owed: questOwed("owed"),
    notes: text("notes"),
    createdAt: createdAtOrdered(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("quests_title_idx").on(t.campaignId, sql`lower(${t.title})`)],
);

export const clueKind = pgEnum("clue_kind", ["clue", "rumour"]);
export const clueTruth = pgEnum("clue_truth", ["true", "false", "partial"]);
export const clueStatus = pgEnum("clue_status", ["unfound", "found"]);

/**
 * DM-side: something the player can find or hear, where it sits, and what it points to. Reached only
 * through the dm_* tools. Marking one found records a public discovery event.
 */
export const clues = pgTable(
  "clues",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    kind: clueKind("kind").notNull().default("clue"),
    /** What it is and how it can be found. */
    text: text("text").notNull(),
    /** For rumours: whether it is true. A false rumour is a red herring. */
    truth: clueTruth("truth").notNull().default("true"),
    secretId: uuid("secret_id").references(() => secrets.id, { onDelete: "set null" }),
    /** Who or where it sits with. */
    aboutType: secretAbout("about_type").notNull().default("plot"),
    aboutId: uuid("about_id"),
    status: clueStatus("status").notNull().default("unfound"),
    /** What the player actually learned, as recorded in the public discovery event. */
    learned: text("learned"),
    foundAt: timestamp("found_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("clues_title_idx").on(t.campaignId, sql`lower(${t.title})`),
    index("clues_secret_idx").on(t.secretId),
  ],
);

// ---------------------------------------------------------------------------
// Variety (name pools, random tables) and combat
// ---------------------------------------------------------------------------

export const nameKind = pgEnum("name_kind", ["male", "female", "family", "place", "tavern"]);

/** Names a campaign has added to a culture's pool, on top of the shipped starter library. */
export const namePools = pgTable(
  "name_pools",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    culture: text("culture").notNull(),
    kind: nameKind("kind").notNull(),
    names: jsonb("names").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("name_pools_idx").on(t.campaignId, t.culture, t.kind)],
);

/** A campaign's own random tables (or overrides of shipped ones). DM-side. */
export const randomTables = pgTable(
  "random_tables",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    entries: jsonb("entries").$type<Array<{ text: string; weight: number }>>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("random_tables_name_idx").on(t.campaignId, sql`lower(${t.name})`)],
);

export const drawKind = pgEnum("draw_kind", ["name", "table"]);

/**
 * What the server has already handed out: names (never offered again) and table results (not repeated
 * straight away). This is the memory that stops the same names and results coming back.
 */
export const draws = pgTable(
  "draws",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    kind: drawKind("kind").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    createdAt: createdAtOrdered(),
  },
  (t) => [index("draws_lookup_idx").on(t.campaignId, t.kind, t.key)],
);

export const encounterStatus = pgEnum("encounter_status", ["active", "ended"]);

export type Combatant = {
  name: string;
  side: "party" | "enemy" | "ally" | "neutral";
  initiative: number | null;
  hp: number | null;
  hp_max: number | null;
  ac: number | null;
  conditions: string[];
  concentration: string | null;
  down: boolean;
  notes?: string;
};

/** A fight in progress, kept so a dropped chat can resume it. DM-side: it holds enemy HP and AC. */
export const encounters = pgTable(
  "encounters",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    name: text("name"),
    status: encounterStatus("status").notNull().default("active"),
    round: integer("round").notNull().default(1),
    /** Position in the (initiative-sorted) combatants array whose turn it is. */
    turnIndex: integer("turn_index").notNull().default(0),
    combatants: jsonb("combatants").$type<Combatant[]>().notNull().default([]),
    outcome: text("outcome"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  // The database itself allows only one fight in progress per campaign.
  (t) => [uniqueIndex("encounters_one_active_idx").on(t.campaignId).where(sql`status = 'active'`)],
);

// ---------------------------------------------------------------------------
// Reputation
// ---------------------------------------------------------------------------

export const reputationKind = pgEnum("reputation_kind", ["faction", "location"]);

/**
 * How a character stands with a faction or in a place, from -5 (hated) to +5 (revered). Player-visible:
 * it is what the character can gauge from how they are treated. Each change is also logged as an event.
 */
export const reputation = pgTable(
  "reputation",
  {
    id: id(),
    campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
    characterId: uuid("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
    kind: reputationKind("kind").notNull(),
    factionId: uuid("faction_id").references(() => factions.id, { onDelete: "cascade" }),
    locationId: uuid("location_id").references(() => locations.id, { onDelete: "cascade" }),
    score: integer("score").notNull().default(0),
    /** Why they stand where they do. */
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("reputation_faction_idx").on(t.characterId, t.factionId).where(sql`faction_id is not null`),
    uniqueIndex("reputation_location_idx").on(t.characterId, t.locationId).where(sql`location_id is not null`),
  ],
);

// ---------------------------------------------------------------------------
// Player journal (browser) sessions. Separate from the OAuth tokens used by Claude.
// ---------------------------------------------------------------------------

export const webSessions = pgTable(
  "web_sessions",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** sha256 of the cookie value; the cookie itself is never stored. */
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("web_sessions_user_idx").on(t.userId)],
);
