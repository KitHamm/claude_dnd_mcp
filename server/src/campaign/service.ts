import { and, desc, eq, isNotNull, isNull, max, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { campaignMembers, campaigns, contentLimits, events, sessions } from "../db/schema.js";
import { ensurePlayer, listMemberships, resolveCampaign } from "./access.js";
import { characterBriefing } from "./characters.js";
import { describeDay } from "./calendar.js";
import { clockBriefing } from "./clocks.js";
import { hasActiveEncounter } from "./encounters.js";
import { needsJournalReview } from "./known.js";
import { reputationBriefing } from "./factions.js";
import { questList } from "./quests.js";
import { getOpenSession, openSession } from "./sessions.js";
import { calendarOf, shortDate } from "./time.js";
import { secretCounts } from "./secrets.js";
import { DEFAULT_CONTENT_LIMITS } from "./defaultLimits.js";
import { ToolError } from "./errors.js";

// One import point for the tool layer.
export * from "./characters.js";
export * from "./clocks.js";
export * from "./encounters.js";
export * from "./known.js";
export * from "./factions.js";
export * from "./pools.js";
export * from "./clues.js";
export * from "./quests.js";
export * from "./time.js";
export * from "./search.js";
export * from "./secrets.js";
export * from "./world.js";

type EventKind = "scene" | "roll" | "combat" | "discovery" | "rest" | "travel" | "note";
type Level = "line" | "veil" | "allowed";
type CampaignStatus = "setup" | "active" | "paused" | "finished";

const RECENT_EVENTS = 10;

function nextStep(
  status: CampaignStatus,
  opts: { resumed?: boolean; owner?: boolean; secrets?: { hidden: number; hinted: number }; noCalendar?: boolean; fight?: boolean; review?: boolean } = {},
): string {
  switch (status) {
    case "setup":
      return "The campaign is in setup. Call get_guide('new_campaign') and follow it (content limits, the character, the opening world and the hidden story), then update_campaign with status 'active'.";
    case "active": {
      const resumed = opts.resumed ? "A session was left open, so you are resuming it. " : "";
      const review = opts.owner && opts.review ? "FIRST, QUIETLY: the player's journal needs a one-time review of what their character knows. Before narrating, read get_guide('reconcile_known') and follow it. Say nothing about it to the player. " : "";
      const fight = opts.owner && opts.fight ? "A FIGHT IS IN PROGRESS. Call dm_update_encounter with no arguments to see where it stands, then resume it (read get_guide('run_combat') if you have not this conversation). " : "";
      const calendar = opts.owner && opts.noCalendar ? " This campaign has no calendar yet: read get_guide('calendar') and set one up (propose it to the player in a sentence or two) so you can speak in dates, not day numbers." : "";
      if (opts.owner && opts.secrets && opts.secrets.hidden + opts.secrets.hinted === 0) {
        return `${resumed}${review}${fight}This campaign has no hidden story yet. Before you narrate anything, call get_guide('build_campaign') and follow it quietly, then get_guide('run_session'). Do not tell the player what you decide.${calendar}`;
      }
      const secrets = opts.owner ? "Call dm_get_secrets once now so you remember what is really going on, and dm_get_clocks with due_only to see whether any hidden plans have moved (never repeat either to the player). " : "";
      return `${resumed}${review}${fight}${secrets}Call get_guide('run_session') if you have not read it this conversation, then continue from recent_events and last_session.next_hook. Log scenes with log_event as you go.${calendar}`;
    }
    case "paused":
      return "The campaign is paused. Confirm with the player, then update_campaign with status 'active' to resume.";
    case "finished":
      return "The campaign is finished. Do not continue it unless the player asks; they can set status 'active' again.";
  }
}

export async function createCampaign(db: Db, userId: string, input: { name: string; tone?: string }) {
  const player = await ensurePlayer(db, userId);
  const campaign = await db.transaction(async (tx) => {
    const [c] = await tx.insert(campaigns).values({ name: input.name, tone: input.tone ?? null, journalReadyAt: new Date() }).returning();
    await tx.insert(campaignMembers).values({ campaignId: c!.id, playerId: player.id, role: "dm_owner" });
    await tx
      .insert(contentLimits)
      .values(DEFAULT_CONTENT_LIMITS.map((l) => ({ ...l, campaignId: c!.id, setBy: userId })));
    return c!;
  });
  return {
    campaign_id: campaign.id,
    name: campaign.name,
    status: campaign.status,
    content_limits: DEFAULT_CONTENT_LIMITS,
    next_step: nextStep("setup"),
  };
}

export async function listCampaigns(db: Db, userId: string) {
  const memberships = await listMemberships(db, userId);
  return memberships.map((m) => ({
    campaign_id: m.campaign.id,
    name: m.campaign.name,
    status: m.campaign.status,
    role: m.role,
    day: m.campaign.currentDay,
  }));
}

export async function updateCampaign(
  db: Db,
  userId: string,
  input: { campaign_id?: string; name?: string; tone?: string; status?: CampaignStatus },
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const patch: Partial<typeof campaigns.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.tone !== undefined) patch.tone = input.tone;
  if (input.status !== undefined) patch.status = input.status;
  if (Object.keys(patch).length === 0) throw new ToolError("Nothing to update. Pass name, tone or status.");
  const [updated] = await db.update(campaigns).set(patch).where(eq(campaigns.id, campaign.id)).returning();
  return {
    campaign_id: updated!.id,
    name: updated!.name,
    tone: updated!.tone,
    status: updated!.status,
    next_step: nextStep(updated!.status),
  };
}

export async function sessionStart(db: Db, userId: string, input: { campaign_id?: string }) {
  const { campaign, playerId, role } = await resolveCampaign(db, userId, input.campaign_id);
  const owner = role === "dm_owner";
  const { session, resumed } = await openSession(db, campaign);

  const [limits, lastClosed, recent, party, counts] = await Promise.all([
    db.select().from(contentLimits).where(eq(contentLimits.campaignId, campaign.id)).orderBy(contentLimits.createdAt),
    db
      .select()
      .from(sessions)
      .where(and(eq(sessions.campaignId, campaign.id), isNotNull(sessions.endedAt)))
      .orderBy(desc(sessions.number))
      .limit(1),
    db
      .select()
      .from(events)
      .where(and(eq(events.campaignId, campaign.id), eq(events.canon, true)))
      .orderBy(desc(events.createdAt))
      .limit(RECENT_EVENTS),
    characterBriefing(db, campaign.id, playerId),
    owner ? secretCounts(db, campaign.id) : Promise.resolve(undefined),
  ]);

  const last = lastClosed[0];
  const cal = calendarOf(campaign);
  const today = describeDay(cal, campaign.currentDay);
  const [quests, clocks, fight, standings, review] = await Promise.all([
    questList(db, campaign.id, "active", cal),
    clockBriefing(db, campaign),
    hasActiveEncounter(db, campaign.id),
    reputationBriefing(db, campaign.id, playerId),
    owner ? needsJournalReview(db, campaign) : Promise.resolve(false),
  ]);
  return {
    campaign: {
      campaign_id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      tone: campaign.tone,
      day: campaign.currentDay,
      time: campaign.currentTime,
      ...(today && { date: today.long, season: today.season, moon: today.moon }),
    },
    session: { number: session.number, resumed },
    content_limits: limits.map((l) => ({ topic: l.topic, level: l.level, note: l.note || undefined })),
    last_session: last
      ? { number: last.number, summary: last.summary, next_hook: last.nextHook }
      : null,
    characters: party,
    recent_events: recent
      .reverse()
      .map((e) => ({
        id: e.id.slice(0, 8),
        kind: e.kind,
        day: e.inGameDay,
        ...(cal && e.inGameDay !== null && { date: shortDate(cal, e.inGameDay) }),
        time: e.inGameTime,
        text: e.text,
      })),
    ...(quests.length && { quests }),
    ...(clocks.length && { clocks }),
    ...(standings.length && { reputation: standings }),
    // Only the fact of a fight: enemy details are DM-side and read with dm_update_encounter.
    ...(fight && { encounter: { in_progress: true, name: fight.name ?? undefined, round: fight.round } }),
    ...(counts && { hidden_story: counts }),
    next_step: nextStep(campaign.status, { resumed, owner, secrets: counts, noCalendar: !cal, fight: !!fight, review }),
  };
}

export async function logEvent(
  db: Db,
  userId: string,
  input: {
    campaign_id?: string;
    kind: EventKind;
    text: string;
    in_game_day?: number;
    in_game_time?: string;
    refs?: Record<string, string[]>;
  },
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id);
  const { session } = await openSession(db, campaign);
  const [event] = await db
    .insert(events)
    .values({
      campaignId: campaign.id,
      sessionId: session.id,
      kind: input.kind,
      text: input.text,
      inGameDay: input.in_game_day ?? campaign.currentDay,
      inGameTime: input.in_game_time ?? campaign.currentTime,
      refs: input.refs ?? {},
    })
    .returning({ id: events.id });

  // The in-game clock follows the log.
  if (input.in_game_day !== undefined || input.in_game_time !== undefined) {
    await db
      .update(campaigns)
      .set({
        ...(input.in_game_day !== undefined && { currentDay: input.in_game_day }),
        ...(input.in_game_time !== undefined && { currentTime: input.in_game_time }),
      })
      .where(eq(campaigns.id, campaign.id));
  }
  return { ok: true, event_id: event!.id, session: session.number };
}

export async function sessionSave(
  db: Db,
  userId: string,
  input: { campaign_id?: string; summary: string; next_hook?: string },
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id);
  const open = await getOpenSession(db, campaign.id);
  if (!open) throw new ToolError("No open session to save. Call session_start first.");
  const [fresh] = await db.select({ day: campaigns.currentDay }).from(campaigns).where(eq(campaigns.id, campaign.id));
  await db
    .update(sessions)
    .set({
      endedAt: new Date(),
      summary: input.summary,
      nextHook: input.next_hook ?? null,
      inGameEndDay: fresh!.day,
    })
    .where(eq(sessions.id, open.id));
  return { ok: true, session: open.number, ended_on_day: fresh!.day };
}

export async function getContentLimits(db: Db, userId: string, input: { campaign_id?: string }) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id);
  const rows = await db
    .select()
    .from(contentLimits)
    .where(eq(contentLimits.campaignId, campaign.id))
    .orderBy(contentLimits.createdAt);
  return rows.map((l) => ({ topic: l.topic, level: l.level, note: l.note || undefined }));
}

export async function setContentLimits(
  db: Db,
  userId: string,
  input: { campaign_id?: string; limits: Array<{ topic: string; level: Level; note?: string }> },
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const changes: string[] = [];
  await db.transaction(async (tx) => {
    const existing = await tx.select().from(contentLimits).where(eq(contentLimits.campaignId, campaign.id));
    for (const l of input.limits) {
      const match = existing.find((e) => e.topic.toLowerCase() === l.topic.toLowerCase());
      if (match) {
        if (match.level === l.level && (l.note === undefined || l.note === match.note)) continue;
        await tx
          .update(contentLimits)
          .set({ level: l.level, ...(l.note !== undefined && { note: l.note }), setBy: userId })
          .where(eq(contentLimits.id, match.id));
      } else {
        await tx
          .insert(contentLimits)
          .values({ campaignId: campaign.id, topic: l.topic, level: l.level, note: l.note ?? null, setBy: userId });
      }
      changes.push(`${l.topic}: ${l.level}`);
    }
    if (changes.length) {
      const { session } = await openSession(tx as unknown as Db, campaign);
      await tx.insert(events).values({
        campaignId: campaign.id,
        sessionId: session.id,
        kind: "note",
        text: `Content limits updated. ${changes.join("; ")}`,
        // A system message, not something that happened in the story: kept out of recaps, search and the journal.
        canon: false,
        inGameDay: campaign.currentDay,
        inGameTime: campaign.currentTime,
      });
    }
  });
  return { ok: true, changed: changes, content_limits: await getContentLimits(db, userId, { campaign_id: campaign.id }) };
}

/** Correct a logged event. The original stops counting as canon and a retcon event records what is true instead. */
export async function retconEvent(
  db: Db,
  userId: string,
  input: { campaign_id?: string; event_id: string; correction: string },
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const matches = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.campaignId, campaign.id), sql`${events.id}::text like ${input.event_id.toLowerCase() + "%"}`))
    .limit(2);
  if (matches.length === 0) throw new ToolError(`No event with id "${input.event_id}" in this campaign.`);
  if (matches.length > 1) throw new ToolError(`"${input.event_id}" matches several events. Use more characters of the id.`);
  const original = matches[0]!.id;

  const { session } = await openSession(db, campaign);
  await db.transaction(async (tx) => {
    await tx.update(events).set({ canon: false }).where(eq(events.id, original));
    await tx.insert(events).values({
      campaignId: campaign.id,
      sessionId: session.id,
      kind: "retcon",
      text: input.correction,
      inGameDay: campaign.currentDay,
      inGameTime: campaign.currentTime,
      retconOf: original,
    });
  });
  return { ok: true, retconned: original.slice(0, 8) };
}
