import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { characters, events, factions, locations, npcs } from "../db/schema.js";
import { resolveCampaign } from "./access.js";
import { compact } from "./names.js";

const SNIPPET = 240;
const snippet = (s: string | null) => (s && s.length > SNIPPET ? `${s.slice(0, SNIPPET)}...` : s);

/**
 * Search everything established so far: NPCs, locations, characters and logged events.
 * Only public text is indexed and returned. Secret fields never appear here.
 */
export async function searchCanon(db: Db, userId: string, input: { campaign_id?: string; query: string; limit?: number }) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id);
  const limit = input.limit ?? 10;
  const q = sql`websearch_to_tsquery('english', ${input.query})`;
  const rank = (col: unknown) => sql`ts_rank(${col}, ${q}) desc`;

  const [npcRows, locationRows, characterRows, factionRows, eventRows] = await Promise.all([
    db
      .select({ name: npcs.name, role: npcs.role, status: npcs.status, d: npcs.publicDescription, notes: npcs.notes })
      .from(npcs)
      .where(and(eq(npcs.campaignId, campaign.id), sql`${npcs.search} @@ ${q}`))
      .orderBy(rank(npcs.search))
      .limit(limit),
    db
      .select({ name: locations.name, kind: locations.kind, d: locations.publicDescription, notes: locations.notes })
      .from(locations)
      .where(and(eq(locations.campaignId, campaign.id), sql`${locations.search} @@ ${q}`))
      .orderBy(rank(locations.search))
      .limit(limit),
    db
      .select({ name: characters.name, cls: characters.className, companion: characters.isCompanion })
      .from(characters)
      .where(and(eq(characters.campaignId, campaign.id), sql`${characters.search} @@ ${q}`))
      .orderBy(rank(characters.search))
      .limit(limit),
    db
      .select({ name: factions.name, kind: factions.kind, d: factions.publicDescription, notes: factions.notes })
      .from(factions)
      .where(and(eq(factions.campaignId, campaign.id), sql`${factions.search} @@ ${q}`))
      .orderBy(rank(factions.search))
      .limit(limit),
    db
      .select({ id: events.id, kind: events.kind, day: events.inGameDay, text: events.text })
      .from(events)
      .where(and(eq(events.campaignId, campaign.id), eq(events.canon, true), sql`${events.search} @@ ${q}`))
      .orderBy(rank(events.search), desc(events.createdAt))
      .limit(limit),
  ]);

  // Established things first (they are the record), then the events that mention the query.
  const matches: Array<Record<string, unknown>> = [
    ...npcRows.map((n) => compact({ type: "npc", name: n.name, role: n.role, status: n.status, description: snippet(n.d), notes: snippet(n.notes) })),
    ...locationRows.map((l) => compact({ type: "location", name: l.name, kind: l.kind, description: snippet(l.d), notes: snippet(l.notes) })),
    ...factionRows.map((f) => compact({ type: "faction", name: f.name, kind: f.kind, description: snippet(f.d), notes: snippet(f.notes) })),
    ...characterRows.map((c) => compact({ type: "character", name: c.name, class: c.cls, companion: c.companion || undefined })),
    ...eventRows.map((e) => ({ type: "event", id: e.id.slice(0, 8), kind: e.kind, day: e.day, text: e.text })),
  ].slice(0, limit * 2);
  return { matches };
}
