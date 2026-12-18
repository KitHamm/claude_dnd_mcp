import { and, count, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { campaigns, events, factions, locations, npcs } from "../db/schema.js";
import { resolveCampaign } from "./access.js";
import { compact, matchName } from "./names.js";

/*
 * What the character knows of each person, place and group. The player's journal shows only what is
 * known, so these states have to be right. Unknown is the safe error: it hides, and can be promoted.
 */

export const KNOWN_STATES = {
  npc: ["unknown", "heard_of", "met"],
  location: ["unknown", "named", "visited"],
  faction: ["unknown", "named", "known"],
} as const;

type Kind = keyof typeof KNOWN_STATES;
export type KnownEntry = { type: Kind; name: string; state: string };

const tableFor = { npc: npcs, location: locations, faction: factions } as const;

/** Whether the one-off review is still owed: the campaign has people, places or groups but has not been marked ready. */
export async function needsJournalReview(db: Db, campaign: { id: string; journalReadyAt: Date | null }): Promise<boolean> {
  if (campaign.journalReadyAt) return false;
  const [n] = await db.select({ c: count() }).from(npcs).where(eq(npcs.campaignId, campaign.id));
  const [l] = await db.select({ c: count() }).from(locations).where(eq(locations.campaignId, campaign.id));
  const [f] = await db.select({ c: count() }).from(factions).where(eq(factions.campaignId, campaign.id));
  return (n?.c ?? 0) + (l?.c ?? 0) + (f?.c ?? 0) > 0;
}

/** DM-only: everything still marked unknown, with how often the log mentions it, to help decide what the character knows. */
export async function reviewKnown(db: Db, userId: string, input: { campaign_id?: string }) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const mentions = async (name: string) => {
    const [row] = await db
      .select({ n: count() })
      .from(events)
      .where(and(eq(events.campaignId, campaign.id), eq(events.canon, true), sql`${events.search} @@ phraseto_tsquery('english', ${name})`));
    return row?.n ?? 0;
  };
  const [people, places, groups] = await Promise.all([
    db.select({ name: npcs.name, role: npcs.role, state: npcs.knownState }).from(npcs).where(eq(npcs.campaignId, campaign.id)).orderBy(npcs.name),
    db.select({ name: locations.name, kind: locations.kind, state: locations.knownState }).from(locations).where(eq(locations.campaignId, campaign.id)).orderBy(locations.name),
    db.select({ name: factions.name, kind: factions.kind, state: factions.knownState }).from(factions).where(eq(factions.campaignId, campaign.id)).orderBy(factions.name),
  ]);
  const pending = <T extends { name: string; state: string }>(rows: T[]) => rows.filter((r) => r.state === "unknown");
  const withMentions = async <T extends { name: string; state: string }>(rows: T[]) =>
    Promise.all(pending(rows).map(async ({ state: _s, ...r }) => compact({ ...r, mentioned_in_log: await mentions(r.name) })));
  return {
    still_unknown: { npcs: await withMentions(people), places: await withMentions(places), groups: await withMentions(groups) },
    already_classified: {
      npcs: people.length - pending(people).length,
      places: places.length - pending(places).length,
      groups: groups.length - pending(groups).length,
    },
    journal_ready: campaign.journalReadyAt !== null,
    states: KNOWN_STATES,
  };
}

/** Set what the character knows of several people, places and groups at once. Only the ones that change need sending. */
export async function setKnown(db: Db, userId: string, input: { campaign_id?: string; entries: KnownEntry[]; finished?: boolean }) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const updated: string[] = [];
  const notFound: Array<{ type: string; name: string; similar?: string[] }> = [];
  const invalid: Array<{ name: string; state: string; allowed: readonly string[] }> = [];

  await db.transaction(async (tx) => {
    for (const entry of input.entries) {
      const allowed = KNOWN_STATES[entry.type];
      if (!(allowed as readonly string[]).includes(entry.state)) {
        invalid.push({ name: entry.name, state: entry.state, allowed });
        continue;
      }
      const table = tableFor[entry.type];
      const rows = await tx.select({ id: table.id, name: table.name }).from(table).where(eq(table.campaignId, campaign.id));
      const { exact, similar } = matchName(rows, entry.name);
      if (!exact) {
        notFound.push(compact({ type: entry.type, name: entry.name, similar: similar.map((s) => s.name) }) as { type: string; name: string; similar?: string[] });
        continue;
      }
      await tx.update(table).set({ knownState: entry.state }).where(eq(table.id, exact.id));
      updated.push(`${entry.type}: ${exact.name} -> ${entry.state}`);
    }
    if (input.finished && notFound.length === 0 && invalid.length === 0) {
      await tx.update(campaigns).set({ journalReadyAt: new Date() }).where(eq(campaigns.id, campaign.id));
    }
  });

  const finished = !!input.finished && notFound.length === 0 && invalid.length === 0;
  return {
    updated: updated.length,
    ...(notFound.length && { not_found: notFound }),
    ...(invalid.length && { invalid }),
    ...(input.finished && !finished && { finished: false, hint: "Not marked finished because some entries could not be applied. Fix them and send finished again." }),
    ...(finished && { finished: true }),
  };
}
