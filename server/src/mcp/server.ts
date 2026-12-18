import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { calendarSchema } from "../campaign/calendar.js";
import { rollDice } from "../campaign/dice.js";
import { ToolError } from "../campaign/errors.js";
import * as svc from "../campaign/service.js";
import type { Db } from "../db/client.js";
import { defaultGuides, getGuide, type Guide } from "./guides.js";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

/** Run a tool body: JSON result on success, a plain-text error Claude can act on for user errors. */
async function respond(body: () => Promise<unknown>) {
  try {
    const out = await body();
    return text(typeof out === "string" ? out : JSON.stringify(out));
  } catch (err) {
    if (err instanceof ToolError) return { isError: true, ...text(err.message) };
    throw err;
  }
}

const campaignId = z
  .string()
  .uuid()
  .optional()
  .describe("Campaign id. Optional when the player has only one unfinished campaign.");
const levelSchema = z.enum(["line", "veil", "allowed"]);

/**
 * Build an MCP server for one authenticated user. `ctx.userId` scopes every tool call:
 * campaigns are found through the user's membership, so other users' data is never reachable.
 * Tool descriptions carry the short always-on rules; longer workflows are served by get_guide.
 */
export function createMcpServer(db: Db, ctx: { userId: string }, guides: Map<string, Guide> = defaultGuides()) {
  const server = new McpServer({ name: "dnd-campaign", version: "0.1.0" });
  const { userId } = ctx;
  const read = { readOnlyHint: true } as const;

  server.registerTool(
    "session_start",
    {
      description:
        "Call this FIRST in every conversation about a D&D campaign, before saying anything to the player. " +
        "Opens a session (or resumes one left open by a dropped chat) and returns the campaign state, the content limits you must obey, " +
        "the last session's summary, the most recent events, and a next_step telling you what to do next. " +
        "Summarise the recap for the player in a few sentences; do not recite it.",
      inputSchema: { campaign_id: campaignId },
    },
    ({ campaign_id }) => respond(() => svc.sessionStart(db, userId, { campaign_id })),
  );

  server.registerTool(
    "log_event",
    {
      description:
        "Save what just happened. Call after every scene or significant beat (not every line): what was narrated, decided, learned or rolled, " +
        "with exact names, places and numbers. This log is the only record that survives a dropped chat, and anything you narrated to the player is canon. " +
        "Keep entries short and factual. This call is visible to the player and becomes their journal: record only what their character saw, did, heard or was told, never hidden truths, plot details, or what others are doing out of sight (those go in dm_set_secret or dm_set_clock). " +
        "Set in_game_day / in_game_time whenever time passes. Always pass refs for anyone or anywhere the event is about, so it shows up when you look them up.",
      inputSchema: {
        campaign_id: campaignId,
        kind: z
          .enum(["scene", "roll", "combat", "discovery", "rest", "travel", "note"])
          .describe("scene = story beat; discovery = a clue or fact learned; note = a fact worth keeping that is not a person, place or sheet change (use upsert_npc / upsert_location / upsert_character for those)."),
        text: z.string().min(1).max(8000).describe("What happened, concise and factual."),
        in_game_day: z.number().int().min(0).optional().describe("Only if the day changed and you did not use advance_time (which also checks deadlines)."),
        in_game_time: z.string().max(100).optional().describe("Current in-game time of day, e.g. 'late morning'."),
        refs: z
          .record(z.string(), z.array(z.string()))
          .optional()
          .describe("Link the event to the people, places and characters it concerns, using their exact names, e.g. { npcs: ['<name>'], places: ['<name>'], characters: ['<name>'] }. get_npc, get_location and get_character show their latest linked events."),
      },
    },
    (args) => respond(() => svc.logEvent(db, userId, args)),
  );

  server.registerTool(
    "session_save",
    {
      description:
        "Close the current session when the player signs off or reaches a natural pause. Write a summary (5-10 sentences: what happened, where things stand, " +
        "open threads, promises and deadlines with their in-game day) and a next_hook (where to pick up). Public facts only, no hidden truths. " +
        "Read get_guide('end_session') first if unsure.",
      inputSchema: {
        campaign_id: campaignId,
        summary: z.string().min(1).max(8000),
        next_hook: z.string().max(1000).optional(),
      },
    },
    (args) => respond(() => svc.sessionSave(db, userId, args)),
  );

  server.registerTool(
    "search_canon",
    {
      description:
        "Search everything already established: NPCs, locations, characters and logged events. Call this BEFORE introducing or reusing any named person, place, item or fact, " +
        "so you never contradict the record or reuse a taken name. Returns public text only; secrets are never searched. Each event result has a short id for retcon_event.",
      inputSchema: {
        campaign_id: campaignId,
        query: z.string().min(1).max(200).describe("Keywords: a name, a place, an object."),
        limit: z.number().int().min(1).max(25).optional(),
      },
      annotations: read,
    },
    (args) => respond(() => svc.searchCanon(db, userId, args)),
  );

  const npcFields = {
    role: z.string().max(200).optional().describe("Who they are, e.g. 'net-mender', 'warden-sergeant'."),
    appearance: z.string().max(1000).optional(),
    mannerisms: z.string().max(1000).optional().describe("Voice, habits, how to play them."),
    public_description: z.string().max(2000).optional().describe("What the player knows or can see. The player can read this call, so never put hidden truths here (use dm_set_secret)."),
    notes: z
      .string()
      .max(1500)
      .optional()
      .describe("Current state that has nowhere else to go, e.g. 'wearing a dress and feather boa since Day 12'. Replaces the old notes; pass an empty string to clear. Player-visible, so never a hidden truth."),
  };
  const confirmNew = z
    .boolean()
    .optional()
    .describe("Only after a 'not_saved' reply listed similar names and this really is a different one.");

  server.registerTool(
    "upsert_npc",
    {
      description:
        "Create or update an NPC by name. Updating changes only the fields you pass. Call search_canon first so you do not duplicate or contradict someone. " +
        "Save every NPC you introduce with a public_description. This call is visible to the player, so put hidden motives and truths in dm_set_secret, never here. " +
        "If a similar name already exists you get 'not_saved' with the similar names. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        name: z.string().min(1).max(120).describe("Exact name. An existing NPC with this name is updated."),
        new_name: z.string().min(1).max(120).optional().describe("Rename the NPC."),
        ...npcFields,
        location: z.string().max(120).nullable().optional().describe("Name of an existing location; null clears it."),
        faction: z.string().max(120).nullable().optional().describe("Name of an existing faction they belong to (see upsert_faction); null clears it. Set it only for an affiliation the character knows: a hidden loyalty goes in dm_set_secret, because this call is visible to the player."),
        status: z.enum(["alive", "dead", "missing", "unknown"]).optional(),
        known_state: z
          .enum(["unknown", "heard_of", "met"])
          .optional()
          .describe("What the character knows of them. 'met' once they are in a scene together (set it when you introduce someone you are narrating), 'heard_of' if only mentioned or glimpsed, 'unknown' (the default for a new NPC) while they exist only in your plans. The player's journal shows only heard_of and met."),
        confirm_new: confirmNew,
      },
    },
    (args) => respond(() => svc.upsertNpc(db, userId, args)),
  );

  server.registerTool(
    "get_npc",
    {
      description:
        "Read an NPC: what the player can know about them, their current notes, and the latest events logged about them (via log_event refs). Hidden truths are not included; they are read with dm_get_secrets.",
      inputSchema: {
        campaign_id: campaignId,
        name: z.string().min(1).max(120),
      },
      annotations: read,
    },
    (args) => respond(() => svc.getNpc(db, userId, args)),
  );

  server.registerTool(
    "upsert_location",
    {
      description:
        "Create or update a location by name (town, building, road, ruin...). Updating changes only the fields you pass. Call search_canon first. " +
        "This call is visible to the player, so hidden truths about the place go in dm_set_secret, never here. Mark known_state 'named' once the player has heard of it and 'visited' once they have been. " +
        "If a similar name exists you get 'not_saved'. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        name: z.string().min(1).max(120),
        new_name: z.string().min(1).max(120).optional(),
        kind: z.enum(["town", "settlement", "poi", "dungeon", "road", "wilderness", "building", "other"]).optional(),
        parent: z.string().max(120).nullable().optional().describe("Name of the location this is inside; null clears it."),
        public_description: z.string().max(2000).optional().describe("What the player can see or knows. Never put hidden truths here."),
        notes: z
          .string()
          .max(1500)
          .optional()
          .describe("Current state that has nowhere else to go, e.g. 'wearing a dress and feather boa since Day 12'. Replaces the old notes; pass an empty string to clear. Player-visible, so never a hidden truth."),
        known_state: z.enum(["unknown", "named", "visited"]).optional(),
        confirm_new: confirmNew,
      },
    },
    (args) => respond(() => svc.upsertLocation(db, userId, args)),
  );

  server.registerTool(
    "get_location",
    {
      description:
        "Read a location, including the NPCs there, places inside it, its current notes and the latest events logged about it (via log_event refs). Public details only; hidden truths are read with dm_get_secrets.",
      inputSchema: {
        campaign_id: campaignId,
        name: z.string().min(1).max(120),
      },
      annotations: read,
    },
    (args) => respond(() => svc.getLocation(db, userId, args)),
  );

  server.registerTool(
    "upsert_character",
    {
      description:
        "Create or update a player character or companion by name, and keep it current: HP after fights, level-ups, items gained or lost, spell slots used. " +
        "Only the fields you pass change. abilities, proficiencies and resources merge into what exists (resources: a null value deletes that key); " +
        "features replaces the whole list; inventory_add / inventory_remove adjust quantities. " +
        "Companions (is_companion) are run by you, the DM. Follow get_guide('build_character') for a new character.",
      inputSchema: {
        campaign_id: campaignId,
        name: z.string().min(1).max(120),
        new_name: z.string().min(1).max(120).optional(),
        is_companion: z.boolean().optional(),
        class_name: z.string().max(100).optional(),
        level: z.number().int().min(1).max(20).optional(),
        race: z.string().max(100).optional(),
        background: z.string().max(100).optional(),
        alignment: z.string().max(100).optional(),
        abilities: z.record(z.string(), z.number().int().min(1).max(30)).optional().describe("e.g. { str: 15, dex: 16, con: 14, int: 9, wis: 13, cha: 11 }"),
        hp_current: z.number().int().min(0).optional(),
        hp_max: z.number().int().min(1).optional(),
        armor_class: z.number().int().min(0).optional(),
        speed: z.number().int().min(0).optional(),
        proficiencies: z.record(z.string(), z.unknown()).optional().describe("Store totals so the DM can tell the player exactly what to add to a roll, e.g. { proficiency_bonus: 2, saves: 'STR +4, DEX +5', skills: 'Stealth +5, Perception +3' }."),
        features: z.array(z.string().max(500)).max(100).optional().describe("Class, race and background features. Replaces the list."),
        backstory: z.string().max(4000).optional(),
        appearance: z.string().max(1000).optional(),
        personality: z.string().max(1000).optional(),
        notoriety: z.number().int().optional().describe("How well known they are; negative for infamy."),
        inventory_add: z
          .array(z.object({ name: z.string().min(1).max(120), qty: z.number().int().min(1).optional(), notes: z.string().max(300).optional() }))
          .max(50)
          .optional(),
        inventory_remove: z
          .array(z.object({ name: z.string().min(1).max(120), qty: z.number().int().min(1).optional() }))
          .max(50)
          .optional()
          .describe("Omit qty to remove the whole stack."),
        resources: z.record(z.string(), z.unknown()).optional().describe("Changing state: { spell_slots: '1/2', gold: 6, conditions: [] }."),
        confirm_new: confirmNew,
      },
    },
    (args) => respond(() => svc.upsertCharacter(db, userId, args)),
  );

  server.registerTool(
    "get_character",
    {
      description:
        "Read a full character sheet including inventory, resources and the latest events logged about them (via log_event refs). Without a name, returns the player's own character.",
      inputSchema: { campaign_id: campaignId, name: z.string().max(120).optional() },
      annotations: read,
    },
    (args) => respond(() => svc.getCharacter(db, userId, args)),
  );

  server.registerTool(
    "retcon_event",
    {
      description:
        "Fix a mistake in the record. The original event stops counting as canon and your correction is recorded in its place. " +
        "Use the short event id from session_start or search_canon. Say what is actually true, or why the original was wrong. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        event_id: z.string().regex(/^[0-9a-fA-F-]{6,36}$/, "Use the event id as shown (at least 6 characters)."),
        correction: z.string().min(1).max(4000),
      },
    },
    (args) => respond(() => svc.retconEvent(db, userId, args)),
  );

  const aboutSchema = z
    .object({
      type: z.enum(["npc", "location", "character", "faction"]),
      name: z.string().min(1).max(120).describe("Exact name of an existing npc, location, character or faction."),
    })
    .describe("What the secret is about. Leave out for a plot-level secret.");

  server.registerTool(
    "dm_set_secret",
    {
      description:
        "DM-ONLY, CONTAINS SPOILERS. Record a truth the player must not learn yet: the real plot, an NPC's hidden agenda, what a place really is, what happens if they do nothing. " +
        "This is the ONLY place hidden truths belong. Never put them in any other tool, in log_event, in summaries, or in what you say to the player. " +
        "The player has been told never to open dm_* calls, so keep the rest of the visible conversation free of them. Keep titles short and neutral. " +
        "Saved by title (an existing title is updated; pass append to add to its text). Set status 'hinted' once you have dropped a clue, and 'revealed' once the player has actually learned it " +
        "(then log_event a discovery containing only what they learned). The reply never echoes the text. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        title: z.string().min(1).max(120).describe("Short, neutral label, e.g. 'The harbour question'."),
        text: z.string().min(1).max(6000).optional().describe("The hidden truth. Required for a new secret."),
        about: aboutSchema.nullable().optional(),
        status: z.enum(["hidden", "hinted", "revealed"]).optional(),
        append: z.boolean().optional().describe("Add this text to the existing secret instead of replacing it."),
      },
    },
    (args) => respond(() => svc.setSecret(db, userId, args)),
  );

  server.registerTool(
    "dm_get_secrets",
    {
      description:
        "DM-ONLY, CONTAINS SPOILERS. Read your hidden truths so you stay consistent. Call it once at the start of a session when session_start says to, " +
        "and filter by 'about' or 'title' when preparing a scene with a key NPC or place. Returns hidden and hinted secrets by default. " +
        "Never quote, paraphrase or hint at the contents to the player, and never copy them into any other tool. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        title: z.string().max(120).optional(),
        about: aboutSchema.optional(),
        status: z.enum(["hidden", "hinted", "revealed"]).optional().describe("Default: hidden and hinted."),
      },
      annotations: read,
    },
    (args) => respond(() => svc.getSecrets(db, userId, args)),
  );

  const clockFields = {
    campaign_id: campaignId,
    name: z.string().min(1).max(120).describe("Short name. An existing clock with this name is updated."),
    due_day: z.number().int().min(0).nullable().optional().describe("Campaign day number on which it comes due (a deadline)."),
    segments: z.number().int().min(1).max(24).nullable().optional().describe("For a progress clock: how many segments it has."),
    filled: z.number().int().min(0).max(24).optional().describe("For a progress clock: how many segments are filled."),
    note: z.string().max(1000).optional(),
    status: z.enum(["active", "done", "missed"]).optional().describe("Set 'done' or 'missed' once it has resolved."),
  };
  const clockQuery = {
    campaign_id: campaignId,
    status: z.enum(["active", "done", "missed", "all"]).optional().describe("Default: active."),
    due_only: z.boolean().optional().describe("Only clocks that are due or full."),
  };

  server.registerTool(
    "set_calendar",
    {
      description:
        "Give the campaign its own calendar so you can speak in dates, seasons and moon phases instead of day numbers. Design it to suit the world (month and weekday names, month lengths, seasons, a moon cycle), " +
        "then tie it to the campaign's day numbering with the anchor: 'campaign day N is the <date> of <month>, year <year>, a <weekday>'. Read get_guide('calendar') first. " +
        "The calendar is public, so the player can read this call. Owner only.",
      inputSchema: { campaign_id: campaignId, calendar: calendarSchema },
    },
    (args) => respond(() => svc.setCalendar(db, userId, args)),
  );

  server.registerTool(
    "advance_time",
    {
      description:
        "Move the in-game clock forward when time passes (a night's rest, a day's travel, a skipped week). Use this instead of just stating the day in log_event: it returns the new date, season and moon phase, " +
        "and reports deadlines the player knows about that are now due or close. Time never moves backwards. Pass days (how many to add) or to_day (an absolute day), and optionally the time of day. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        days: z.number().int().min(0).max(3650).optional().describe("Days to add."),
        to_day: z.number().int().min(0).optional().describe("Jump to this campaign day (not earlier than today)."),
        time: z.string().max(100).optional().describe("Time of day, e.g. 'dusk'."),
      },
    },
    (args) => respond(() => svc.advanceTime(db, userId, args)),
  );

  server.registerTool(
    "set_clock",
    {
      description:
        "Track a deadline or progress the PLAYER knows about, such as 'The tide closes the sands' (due on a day) or 'Mend the boat' (3 of 6 segments). Visible to the player, so never put hidden plans here (use dm_set_clock). " +
        "Updating an existing name changes only the fields you pass. Mark it 'done' or 'missed' when it resolves. Owner only.",
      inputSchema: clockFields,
    },
    (args) => respond(() => svc.setClock(db, userId, args, false)),
  );

  server.registerTool(
    "get_clocks",
    {
      description: "The deadlines and progress trackers the player knows about, with the date they fall due and days left.",
      inputSchema: clockQuery,
      annotations: read,
    },
    (args) => respond(() => svc.getClocks(db, userId, args, false)),
  );

  server.registerTool(
    "dm_set_clock",
    {
      description:
        "DM-ONLY, CONTAINS SPOILERS. Schedule the opposition's plans and other things happening out of the player's sight: 'The ritual is ready' due on day 15, or a progress track of their scheme. " +
        "Use the note for what happens when it comes due and what the player would see. Never mention these to the player. Separate from set_clock: the two never share names. Owner only.",
      inputSchema: clockFields,
    },
    (args) => respond(() => svc.setClock(db, userId, args, true)),
  );

  server.registerTool(
    "dm_get_clocks",
    {
      description:
        "DM-ONLY, CONTAINS SPOILERS. Read your hidden schedule. Call it at the start of a session and after time passes with due_only set, to see which plans are due so the world moves on its own timetable. " +
        "Never reveal the contents to the player; show only their effects in the world. Owner only.",
      inputSchema: clockQuery,
      annotations: read,
    },
    (args) => respond(() => svc.getClocks(db, userId, args, true)),
  );

  server.registerTool(
    "upsert_quest",
    {
      description:
        "Track something the player knows they are trying to do: a main goal, a local job, a favour owed to or by them, a side quest, or a mystery they are puzzling over (kind 'mystery', with the question as the objective). " +
        "Visible to the player, so never put hidden truths here. Update status to completed, failed or abandoned as it resolves. A similar title returns 'not_saved' unless confirmed. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        title: z.string().min(1).max(120),
        new_title: z.string().min(1).max(120).optional(),
        kind: z.enum(["main", "local", "favour", "side", "mystery"]).optional(),
        giver: z.string().max(120).nullable().optional().describe("Name of an existing NPC who asked; null clears it."),
        objective: z.string().max(1000).optional(),
        reward: z.string().max(500).optional(),
        due_day: z.number().int().min(0).nullable().optional().describe("Campaign day number it is due, if any."),
        status: z.enum(["active", "completed", "failed", "abandoned"]).optional(),
        owed: z.enum(["to_player", "from_player"]).nullable().optional().describe("For favours: who owes whom."),
        notes: z.string().max(1000).optional(),
        confirm_new: confirmNew,
      },
    },
    (args) => respond(() => svc.upsertQuest(db, userId, args)),
  );

  server.registerTool(
    "get_quests",
    {
      description: "The player's quests, goals, favours and open mysteries. Active by default; the active ones are also in session_start.",
      inputSchema: { campaign_id: campaignId, status: z.enum(["active", "completed", "failed", "abandoned", "all"]).optional() },
      annotations: read,
    },
    (args) => respond(() => svc.getQuests(db, userId, args)),
  );

  server.registerTool(
    "dm_set_clue",
    {
      description:
        "DM-ONLY, CONTAINS SPOILERS. Place something the player can find or hear: a clue (a torn ledger page in the harbourmaster's desk) or a rumour (true, false or partly true; false ones are red herrings). " +
        "Link it to the secret it points to and to the person or place that holds it. Give every important secret at least two clues by different routes. " +
        "When the player actually finds it, call again with status 'found' and 'learned': what they now know, in public terms with no hidden truths. That is recorded as a discovery, and the linked secret moves from hidden to hinted. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        title: z.string().min(1).max(120).describe("Short, neutral label."),
        text: z.string().min(1).max(3000).optional().describe("What it is and how it can be found. Required for a new clue."),
        kind: z.enum(["clue", "rumour"]).optional(),
        truth: z.enum(["true", "false", "partial"]).optional().describe("For rumours: whether it is true."),
        secret: z.string().max(120).nullable().optional().describe("Title of the secret it points to (from dm_set_secret); null unlinks."),
        where: aboutSchema.nullable().optional().describe("The NPC, location or character who holds it; null for anywhere."),
        status: z.enum(["unfound", "found"]).optional(),
        learned: z.string().max(2000).optional().describe("Required when marking it found: what the player learned. Public wording only."),
      },
    },
    (args) => respond(() => svc.setClue(db, userId, args)),
  );

  server.registerTool(
    "dm_get_clues",
    {
      description:
        "DM-ONLY, CONTAINS SPOILERS. Read the clues and rumours you have placed, optionally for one secret or one NPC or place, to check what is still waiting to be found. Unfound by default. Never repeat the contents to the player. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        secret: z.string().max(120).optional(),
        where: aboutSchema.optional(),
        status: z.enum(["unfound", "found", "all"]).optional(),
        kind: z.enum(["clue", "rumour"]).optional(),
      },
      annotations: read,
    },
    (args) => respond(() => svc.getClues(db, userId, args)),
  );

  const combatantSpec = z.object({
    name: z.string().min(1).max(80).describe("For party members use the exact character name so the sheet's HP is used and kept in step."),
    side: z.enum(["party", "enemy", "ally", "neutral"]).optional().describe("Default: enemy."),
    count: z.number().int().min(1).max(12).optional().describe("Several of the same: 'Goblin' with count 3 makes Goblin 1, Goblin 2, Goblin 3."),
    initiative: z.number().int().optional().describe("The initiative total. Can be set later."),
    hp: z.number().int().min(0).max(2000).optional().describe("Current HP. For enemies, give the stat block's HP."),
    hp_max: z.number().int().min(1).max(2000).optional(),
    ac: z.number().int().min(0).max(40).optional(),
    conditions: z.array(z.string().max(40)).max(10).optional(),
    concentration: z.string().max(80).nullable().optional().describe("The spell they are concentrating on."),
    notes: z.string().max(300).optional().describe("DM notes, e.g. 'flees below 5 HP'."),
  });

  server.registerTool(
    "suggest_names",
    {
      description:
        "Draw names from the server instead of inventing them. Call this BEFORE naming any new person, place or inn: the server picks at random, never offers a name already used in the campaign, and never offers the same one twice. " +
        "Pass a culture that suits the region or people (call with no culture to see them) and a kind: 'person' (first and family name), 'male', 'female', 'family', 'place' or 'tavern'. " +
        "Use what it gives you. If you like none of the names, ask again rather than inventing one. Then save the person or place with upsert_npc / upsert_location.",
      inputSchema: {
        campaign_id: campaignId,
        culture: z.string().max(40).optional().describe("e.g. norse, english, celtic, romance, eastern, invented. Omit to list them."),
        kind: z.enum(["person", "male", "female", "family", "place", "tavern"]).optional().describe("Default: person."),
        count: z.number().int().min(1).max(10).optional().describe("Default 3."),
        gender: z.enum(["male", "female"]).optional().describe("For kind 'person'. Omit for a mix."),
      },
    },
    (args) => respond(() => svc.suggestNames(db, userId, args)),
  );

  server.registerTool(
    "add_names",
    {
      description:
        "Add names to a culture's pool for this campaign (or create a new culture), for example names that suit a people the campaign has invented. Place and tavern names are whole names. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        culture: z.string().min(1).max(40).describe("An existing culture or a new one."),
        kind: z.enum(["male", "female", "family", "place", "tavern"]),
        names: z.array(z.string().min(1).max(60)).min(1).max(100),
      },
    },
    (args) => respond(() => svc.addNames(db, userId, args)),
  );

  server.registerTool(
    "dm_roll_table",
    {
      description:
        "DM-ONLY. Roll on a random table to get something you did not plan: a road encounter, the weather, overheard tavern talk, an NPC quirk or look, a complication, a small find, a side-job hook, mundane gossip. " +
        "The server picks at random and avoids repeating recent results. Call with no table to list them. Treat the result as a prompt to make specific, not a finished scene. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        table: z.string().max(60).optional().describe("Omit to list the tables."),
        count: z.number().int().min(1).max(5).optional(),
      },
    },
    (args) => respond(() => svc.rollTable(db, userId, args)),
  );

  server.registerTool(
    "dm_set_table",
    {
      description:
        "DM-ONLY. Create a random table for this campaign, or replace or extend a shipped one (append). Good for regional encounters, e.g. 'goosewater_marsh': what could be met in the marsh. Weights make entries more or less likely. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        name: z.string().min(1).max(60),
        description: z.string().max(300).optional(),
        entries: z.array(z.union([z.string().min(1).max(300), z.object({ text: z.string().min(1).max(300), weight: z.number().int().min(1).max(20).optional() })])).min(1).max(100),
        append: z.boolean().optional().describe("Add to the existing table (including a shipped one) instead of replacing it."),
      },
    },
    (args) => respond(() => svc.setTable(db, userId, args)),
  );

  server.registerTool(
    "dm_roll",
    {
      description:
        "DM-ONLY. Roll dice for the world: enemy attacks, damage, saves, monsters' initiative, whether the guard notices. Real random numbers, so results are not bent to suit the story. " +
        "The player rolls their own dice and tells you the total; use this only for the DM's side. Expressions like 1d20+4, 2d6+3, d8; mode 'advantage' or 'disadvantage' for a single d20; times rolls it repeatedly (e.g. three goblins attacking).",
      inputSchema: {
        expression: z.string().min(1).max(60),
        mode: z.enum(["normal", "advantage", "disadvantage"]).optional(),
        times: z.number().int().min(1).max(10).optional(),
      },
    },
    ({ expression, mode, times }) =>
      respond(async () => {
        const results = Array.from({ length: times ?? 1 }, () => rollDice(expression, { mode }));
        return results.length === 1 ? results[0] : { results };
      }),
  );

  server.registerTool(
    "dm_start_encounter",
    {
      description:
        "DM-ONLY. Begin a fight and track it, so it survives a dropped chat. List everyone: the party (exact character names), allies, and enemies with their stat-block HP and AC. " +
        "Ask the player to roll their initiative and tell you the total; roll enemies' with dm_roll. Initiative can be filled in later and the order re-sorts. Only one fight can be in progress. Read get_guide('run_combat'). Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        name: z.string().max(100).optional().describe("A short label, e.g. 'Ambush at the ford'."),
        combatants: z.array(combatantSpec).min(2).max(40),
      },
    },
    (args) => respond(() => svc.startEncounter(db, userId, args)),
  );

  server.registerTool(
    "dm_update_encounter",
    {
      description:
        "DM-ONLY. Update the fight in progress, and read it: call with no arguments to see the current state (round, whose turn, everyone's HP, conditions, concentration), which is how you resume after a dropped chat. " +
        "Batch everything that happened into one call: changes (damage, heal, conditions, concentration, initiative, down), add (reinforcements), remove (fled), then next_turn to move on. " +
        "Damage never goes below 0 and healing stops at max HP; party HP is kept in step with their sheets. A concentration_checks list gives the Constitution save DC for anyone hit while concentrating. " +
        "Describe enemy health in words ('badly wounded'), not numbers. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        changes: z
          .array(
            z.object({
              name: z.string().min(1).max(80),
              damage: z.number().int().min(0).max(2000).optional(),
              heal: z.number().int().min(0).max(2000).optional(),
              set_hp: z.number().int().min(0).max(2000).optional(),
              set_hp_max: z.number().int().min(1).max(2000).optional(),
              initiative: z.number().int().optional(),
              ac: z.number().int().min(0).max(40).optional(),
              add_conditions: z.array(z.string().max(40)).max(10).optional(),
              remove_conditions: z.array(z.string().max(40)).max(10).optional(),
              concentration: z.string().max(80).nullable().optional(),
              down: z.boolean().optional().describe("Set automatically at 0 HP; pass to override."),
              notes: z.string().max(300).optional(),
            }),
          )
          .max(40)
          .optional(),
        add: z.array(combatantSpec).max(40).optional(),
        remove: z.array(z.string().max(80)).max(40).optional(),
        next_turn: z.boolean().optional().describe("Move to the next combatant (skips downed enemies and counts rounds)."),
        round: z.number().int().min(1).max(500).optional(),
      },
    },
    (args) => respond(() => svc.updateEncounter(db, userId, args)),
  );

  server.registerTool(
    "dm_end_encounter",
    {
      description:
        "DM-ONLY. Close the fight when it is over, with a one-line outcome (who won, who fled, what was gained or lost). Party HP is saved to their sheets, and a public combat entry is added to the log with the rounds, who was defeated and where the party stands. Afterwards update gear with upsert_character. Owner only.",
      inputSchema: { campaign_id: campaignId, outcome: z.string().min(1).max(500) },
    },
    (args) => respond(() => svc.endEncounter(db, userId, args)),
  );

  server.registerTool(
    "upsert_faction",
    {
      description:
        "Create or update an organisation, order, religion, guild or government by name. Everything you pass is visible to the player, so it holds only what they know or can see (public_description, current notes); " +
        "a faction's hidden aims, methods and loyalties go in dm_set_secret about the faction. Set known_state 'named' once the player has heard of it and 'known' once they have dealt with it. " +
        "Attach NPCs to it with upsert_npc's faction field. A similar name returns 'not_saved' unless confirmed. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        name: z.string().min(1).max(120),
        new_name: z.string().min(1).max(120).optional(),
        kind: z.enum(["faction", "religion", "order", "guild", "government", "other"]).optional(),
        public_description: z.string().max(2000).optional().describe("What the player can see or knows. Never put hidden truths here."),
        notes: z.string().max(1500).optional().describe("Current state, e.g. 'recruiting in the harbour towns'. Replaces the old notes; an empty string clears it. Player-visible."),
        known_state: z.enum(["unknown", "named", "known"]).optional(),
        confirm_new: confirmNew,
      },
    },
    (args) => respond(() => svc.upsertFaction(db, userId, args)),
  );

  server.registerTool(
    "get_faction",
    {
      description:
        "Read a faction: what the player knows of it, its members, the character's standing with it and the latest events linked to it. Hidden aims are not included; they are read with dm_get_secrets.",
      inputSchema: { campaign_id: campaignId, name: z.string().min(1).max(120) },
      annotations: read,
    },
    (args) => respond(() => svc.getFaction(db, userId, args)),
  );

  server.registerTool(
    "update_reputation",
    {
      description:
        "Record how the character's standing with a faction or in a place changed, from -5 (hated) to +5 (revered), 0 neutral. Use it when what the character did would change how that group or place sees them: helping, betraying, being seen, a rumour spreading. " +
        "Pass delta (usually +1 or -1; +/-2 for something big) or set, and a short reason; it is logged as an event so the history can be found. Standing is what the character could gauge from how they are treated, so it is player-visible; a faction's secret feelings go in dm_set_secret. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        subject: z.object({ type: z.enum(["faction", "location"]), name: z.string().min(1).max(120) }),
        delta: z.number().int().min(-10).max(10).optional(),
        set: z.number().int().min(-5).max(5).optional(),
        reason: z.string().min(1).max(500).describe("What happened to change it, in public terms."),
        character: z.string().max(120).optional().describe("Defaults to the player's character."),
      },
    },
    (args) => respond(() => svc.updateReputation(db, userId, args)),
  );

  server.registerTool(
    "set_known",
    {
      description:
        "Record what the character knows of several people, places and groups at once. The player's journal shows only what is known, so keep these right as the story moves: after a scene that introduces people or places, promote them in one call. " +
        "People: heard_of (mentioned, glimpsed) or met (in a scene together). Places: named (heard of) or visited. Groups: named or known (dealt with). Send only the ones that change; everything starts unknown, and unknown is the safe state. " +
        "Pass finished only when completing the one-off review described by get_guide('reconcile_known'). Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        entries: z
          .array(
            z.object({
              type: z.enum(["npc", "location", "faction"]),
              name: z.string().min(1).max(120).describe("Exact name."),
              state: z.string().min(1).max(20).describe("npc: unknown|heard_of|met. location: unknown|named|visited. faction: unknown|named|known."),
            }),
          )
          .min(1)
          .max(150),
        finished: z.boolean().optional().describe("Only when completing the one-off review."),
      },
    },
    (args) => respond(() => svc.setKnown(db, userId, args)),
  );

  server.registerTool(
    "dm_review_known",
    {
      description:
        "DM-ONLY, CONTAINS SPOILERS. Lists the people, places and groups still marked unknown, with how often the log mentions each, for the one-off review of what the character knows. " +
        "It names things the player has not met, so never repeat its contents to them. Follow get_guide('reconcile_known'). Owner only.",
      inputSchema: { campaign_id: campaignId },
      annotations: read,
    },
    (args) => respond(() => svc.reviewKnown(db, userId, args)),
  );

  server.registerTool(
    "list_campaigns",
    {
      description: "List the player's campaigns with status and in-game day.",
      inputSchema: {},
      annotations: read,
    },
    () => respond(() => svc.listCampaigns(db, userId)),
  );

  server.registerTool(
    "create_campaign",
    {
      description:
        "Create a new campaign. It starts in 'setup' with the default content limits already applied. " +
        "Afterwards follow get_guide('new_campaign'). Do not create a campaign unless the player wants a new one.",
      inputSchema: {
        name: z.string().min(1).max(120),
        tone: z.string().max(500).optional().describe("Short description of the intended tone."),
      },
    },
    (args) => respond(() => svc.createCampaign(db, userId, args)),
  );

  server.registerTool(
    "update_campaign",
    {
      description:
        "Change a campaign's name, tone or status. Set status 'active' once setup is finished, 'paused' to shelve it, 'finished' when the story ends. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        name: z.string().min(1).max(120).optional(),
        tone: z.string().max(500).optional(),
        status: z.enum(["setup", "active", "paused", "finished"]).optional(),
      },
    },
    (args) => respond(() => svc.updateCampaign(db, userId, args)),
  );

  server.registerTool(
    "get_content_limits",
    {
      description:
        "The campaign's content limits. 'line' = never appears. 'veil' = may exist in the story but only off-screen or implied. 'allowed' = fine. " +
        "These are also returned by session_start. Obey them; if a scene drifts toward a limit, steer away inside the fiction.",
      inputSchema: { campaign_id: campaignId },
      annotations: read,
    },
    (args) => respond(() => svc.getContentLimits(db, userId, args)),
  );

  server.registerTool(
    "set_content_limits",
    {
      description:
        "Add or change content limits. Pass only the topics being changed; matching is by topic name, case-insensitive. " +
        "Do this at campaign start after reviewing the defaults with the player, and whenever they ask to change something. Owner only.",
      inputSchema: {
        campaign_id: campaignId,
        limits: z
          .array(
            z.object({
              topic: z.string().min(1).max(200),
              level: levelSchema,
              note: z.string().max(500).optional().describe("How it should be handled."),
            }),
          )
          .min(1)
          .max(50),
      },
    },
    (args) => respond(() => svc.setContentLimits(db, userId, args)),
  );

  server.registerTool(
    "get_guide",
    {
      description:
        "Read the instructions for a workflow. Call with no topic to list them. Topics include new_campaign, run_session, end_session, dm_style and overview. " +
        "session_start's next_step tells you which one to read.",
      inputSchema: { topic: z.string().max(60).optional() },
      annotations: read,
    },
    ({ topic }) => respond(async () => getGuide(guides, topic)),
  );

  return server;
}
