import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { characters, events, factions, locations, npcs, reputation } from "../db/schema.js";
import { resolveCampaign, type Membership } from "./access.js";
import { ToolError, isUniqueViolation } from "./errors.js";
import { linkedEvents } from "./links.js";
import { compact, matchName } from "./names.js";
import { openSession } from "./sessions.js";

type FactionKind = "faction" | "religion" | "order" | "guild" | "government" | "other";
type KnownState = "unknown" | "named" | "known";

export type FactionInput = {
  campaign_id?: string;
  name: string;
  new_name?: string;
  kind?: FactionKind;
  public_description?: string;
  notes?: string;
  known_state?: KnownState;
  confirm_new?: boolean;
};

export async function upsertFaction(db: Db, userId: string, input: FactionInput, retried = false): Promise<unknown> {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const rows = await db.select({ id: factions.id, name: factions.name, kind: factions.kind }).from(factions).where(eq(factions.campaignId, campaign.id));
  const { exact, similar } = matchName(rows, input.name);

  const fields: Partial<typeof factions.$inferInsert> = {
    ...(input.kind !== undefined && { kind: input.kind }),
    ...(input.public_description !== undefined && { publicDescription: input.public_description }),
    ...(input.notes !== undefined && { notes: input.notes.trim() === "" ? null : input.notes }),
    ...(input.known_state !== undefined && { knownState: input.known_state }),
  };

  if (exact) {
    if (input.new_name) {
      const clash = matchName(rows.filter((r) => r.id !== exact.id), input.new_name).exact;
      if (clash) throw new ToolError(`Another faction is already called "${clash.name}".`);
      fields.name = input.new_name;
    }
    if (Object.keys(fields).length === 0) throw new ToolError("Nothing to update. Pass at least one field.");
    await db.update(factions).set(fields).where(eq(factions.id, exact.id));
    return { action: "updated", name: fields.name ?? exact.name };
  }
  if (similar.length && !input.confirm_new) {
    return {
      action: "not_saved",
      similar: similar.map((s) => compact({ name: s.name, kind: s.kind })),
      hint: "Nothing was saved. If one of these is the same faction, call again with its exact name. If this is a different one, call again with confirm_new: true.",
    };
  }
  try {
    await db.insert(factions).values({ ...fields, campaignId: campaign.id, name: input.name });
    return { action: "created", name: input.name };
  } catch (err) {
    if (isUniqueViolation(err) && !retried) return upsertFaction(db, userId, input, true);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Reputation
// ---------------------------------------------------------------------------

export const MIN_STANDING = -5;
export const MAX_STANDING = 5;
const LABELS: Record<number, string> = {
  [-5]: "hated", [-4]: "hostile", [-3]: "distrusted", [-2]: "disliked", [-1]: "wary", 0: "neutral",
  1: "liked", 2: "friendly", 3: "trusted", 4: "valued ally", 5: "revered",
};
export const standingLabel = (score: number) => LABELS[Math.max(MIN_STANDING, Math.min(MAX_STANDING, score))]!;
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const describe = (score: number) => `${standingLabel(score)} (${signed(score)})`;

/** The character reputation applies to: named, or the member's own non-companion character. */
async function standingCharacter(db: Db, m: Membership, name?: string) {
  const rows = await db.select().from(characters).where(eq(characters.campaignId, m.campaign.id));
  if (name) {
    const { exact, similar } = matchName(rows, name);
    if (!exact) throw new ToolError(`No character called "${name}".${similar.length ? ` Similar: ${similar.map((s) => s.name).join(", ")}.` : ""}`);
    return exact;
  }
  const mine = rows.filter((r) => r.playerId === m.playerId && !r.isCompanion);
  if (mine.length === 0) throw new ToolError("This player has no character yet. Follow get_guide('build_character').");
  if (mine.length > 1) throw new ToolError(`Several characters. Pass character. Options: ${mine.map((c) => c.name).join(", ")}`);
  return mine[0]!;
}

export async function updateReputation(
  db: Db,
  userId: string,
  input: {
    campaign_id?: string;
    subject: { type: "faction" | "location"; name: string };
    delta?: number;
    set?: number;
    reason: string;
    character?: string;
  },
) {
  const m = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  if ((input.delta === undefined) === (input.set === undefined)) throw new ToolError("Pass exactly one of delta (a change) or set (an absolute standing).");

  const character = await standingCharacter(db, m, input.character);
  const table = input.subject.type === "faction" ? factions : locations;
  const rows = await db.select({ id: table.id, name: table.name }).from(table).where(eq(table.campaignId, m.campaign.id));
  const { exact, similar } = matchName(rows, input.subject.name);
  if (!exact) {
    const hint = similar.length ? ` Similar: ${similar.map((s) => s.name).join(", ")}.` : "";
    throw new ToolError(`No ${input.subject.type} called "${input.subject.name}".${hint} ${input.subject.type === "faction" ? "Create it with upsert_faction first." : "Create it with upsert_location first."}`);
  }

  const column = input.subject.type === "faction" ? reputation.factionId : reputation.locationId;
  const [current] = await db.select().from(reputation).where(and(eq(reputation.characterId, character.id), eq(column, exact.id)));
  const before = current?.score ?? 0;
  const raw = input.set ?? before + input.delta!;
  const score = Math.max(MIN_STANDING, Math.min(MAX_STANDING, raw));

  if (current) await db.update(reputation).set({ score, notes: input.reason }).where(eq(reputation.id, current.id));
  else {
    await db.insert(reputation).values({
      campaignId: m.campaign.id,
      characterId: character.id,
      kind: input.subject.type,
      ...(input.subject.type === "faction" ? { factionId: exact.id } : { locationId: exact.id }),
      score,
      notes: input.reason,
    });
  }

  // The change is part of the story, so it goes in the log where it can be found and linked.
  const { session } = await openSession(db, m.campaign);
  await db.insert(events).values({
    campaignId: m.campaign.id,
    sessionId: session.id,
    kind: "note",
    text: `${character.name}'s standing with ${exact.name} ${score === before ? `is unchanged at ${describe(score)}` : `moved from ${describe(before)} to ${describe(score)}`}. ${input.reason}`,
    inGameDay: m.campaign.currentDay,
    inGameTime: m.campaign.currentTime,
    refs: { [input.subject.type === "faction" ? "factions" : "places"]: [exact.name], characters: [character.name] },
  });
  return { with: exact.name, character: character.name, standing: describe(score), changed: score !== before, ...(raw !== score && { clamped: true }) };
}

/** Non-neutral standings for the briefing: who thinks what of the player's character. */
export async function reputationBriefing(db: Db, campaignId: string, playerId: string) {
  const rows = await db
    .select({ r: reputation, faction: factions.name, place: locations.name, character: characters.name })
    .from(reputation)
    .innerJoin(characters, eq(characters.id, reputation.characterId))
    .leftJoin(factions, eq(factions.id, reputation.factionId))
    .leftJoin(locations, eq(locations.id, reputation.locationId))
    .where(and(eq(reputation.campaignId, campaignId), eq(characters.playerId, playerId)))
    .orderBy(reputation.updatedAt);
  return rows
    .filter(({ r }) => r.score !== 0)
    .map(({ r, faction, place }) => compact({ with: faction ?? place ?? undefined, standing: describe(r.score), why: r.notes ?? undefined }));
}

// ---------------------------------------------------------------------------
// Reading a faction
// ---------------------------------------------------------------------------

export async function getFaction(db: Db, userId: string, input: { campaign_id?: string; name: string }) {
  const m = await resolveCampaign(db, userId, input.campaign_id);
  const rows = await db.select().from(factions).where(eq(factions.campaignId, m.campaign.id));
  const { exact, similar } = matchName(rows, input.name);
  if (!exact) throw new ToolError(`No faction called "${input.name}".${similar.length ? ` Similar: ${similar.map((s) => s.name).join(", ")}.` : ""}`);

  const [members, standings] = await Promise.all([
    db.select({ name: npcs.name, role: npcs.role, status: npcs.status }).from(npcs).where(eq(npcs.factionId, exact.id)),
    db
      .select({ score: reputation.score, notes: reputation.notes, character: characters.name })
      .from(reputation)
      .innerJoin(characters, eq(characters.id, reputation.characterId))
      .where(eq(reputation.factionId, exact.id)),
  ]);
  return compact({
    name: exact.name,
    kind: exact.kind,
    known_state: exact.knownState,
    description: exact.publicDescription,
    notes: exact.notes,
    members: members.map((n) => compact(n)),
    standing: standings.map((s) => compact({ character: s.character, standing: describe(s.score), why: s.notes ?? undefined })),
    recent_events: await linkedEvents(db, m.campaign.id, exact.name),
  });
}
