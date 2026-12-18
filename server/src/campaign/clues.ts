import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { characters, clues, events, factions, locations, npcs, secrets } from "../db/schema.js";
import { resolveCampaign } from "./access.js";
import { ToolError, isUniqueViolation } from "./errors.js";
import { matchName } from "./names.js";
import { type About, resolveAbout } from "./secrets.js";
import { openSession } from "./sessions.js";

type ClueStatus = "unfound" | "found";

export type ClueInput = {
  campaign_id?: string;
  title: string;
  text?: string;
  kind?: "clue" | "rumour";
  truth?: "true" | "false" | "partial";
  secret?: string | null;
  where?: About | null;
  status?: ClueStatus;
  learned?: string;
};

const REF_KEY = { npc: "npcs", location: "places", character: "characters", faction: "factions" } as const;

/*
 * DM-only: clues and rumours, where they sit, and which secret they point to. Marking one found
 * records a public discovery event containing only what the player learned.
 */
export async function setClue(db: Db, userId: string, input: ClueInput, retried = false): Promise<unknown> {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const rows = await db.select().from(clues).where(eq(clues.campaignId, campaign.id));
  const existing = matchName(rows.map((r) => ({ ...r, name: r.title })), input.title).exact;

  let secretId: string | null | undefined;
  if (input.secret !== undefined) {
    if (input.secret === null) secretId = null;
    else {
      const all = await db.select({ id: secrets.id, name: secrets.title }).from(secrets).where(eq(secrets.campaignId, campaign.id));
      const m = matchName(all, input.secret);
      if (!m.exact) {
        const hint = m.similar.length ? ` Similar: ${m.similar.map((s) => s.name).join(", ")}.` : "";
        throw new ToolError(`No secret titled "${input.secret}".${hint} Create it with dm_set_secret first.`);
      }
      secretId = m.exact.id;
    }
  }
  const where =
    input.where === undefined
      ? undefined
      : input.where === null
        ? { aboutType: "plot" as const, aboutId: null }
        : { aboutType: input.where.type, aboutId: (await resolveAbout(db, campaign.id, input.where)).id };

  const becomingFound = input.status === "found" && existing?.status !== "found";
  if (becomingFound && !input.learned?.trim()) {
    throw new ToolError("To mark a clue found, pass 'learned': what the player actually learned, in public terms with no hidden truths. It is recorded as a discovery.");
  }

  const patch: Partial<typeof clues.$inferInsert> = {
    ...(input.text !== undefined && { text: input.text }),
    ...(input.kind !== undefined && { kind: input.kind }),
    ...(input.truth !== undefined && { truth: input.truth }),
    ...(secretId !== undefined && { secretId }),
    ...where,
    ...(input.learned !== undefined && { learned: input.learned }),
    ...(input.status !== undefined && {
      status: input.status,
      foundAt: input.status === "found" ? (existing?.foundAt ?? new Date()) : null,
    }),
  };

  if (!existing) {
    if (!input.text) throw new ToolError("A new clue needs text: what it is and how the player can find it.");
    try {
      await db.insert(clues).values({ ...patch, text: input.text, campaignId: campaign.id, title: input.title });
    } catch (err) {
      if (isUniqueViolation(err) && !retried) return setClue(db, userId, input, true);
      throw err;
    }
  } else {
    if (Object.keys(patch).length === 0) throw new ToolError("Nothing to update. Pass text, secret, where, status or learned.");
    await db.update(clues).set(patch).where(eq(clues.id, existing.id));
  }

  let recorded = false;
  if (becomingFound) {
    const effective = { ...(existing ?? {}), ...patch };
    const holder =
      effective.aboutId && effective.aboutType && effective.aboutType !== "plot"
        ? await nameOf(db, effective.aboutType, effective.aboutId)
        : undefined;
    const { session } = await openSession(db, campaign);
    await db.insert(events).values({
      campaignId: campaign.id,
      sessionId: session.id,
      kind: "discovery",
      text: input.learned!.trim(),
      inGameDay: campaign.currentDay,
      inGameTime: campaign.currentTime,
      refs: holder && effective.aboutType && effective.aboutType !== "plot" ? { [REF_KEY[effective.aboutType]]: [holder] } : {},
    });
    recorded = true;
    // Finding a clue means the player has been given a hint of the secret behind it.
    const linkedSecret = effective.secretId;
    if (linkedSecret) {
      await db.update(secrets).set({ status: "hinted" }).where(and(eq(secrets.id, linkedSecret), eq(secrets.status, "hidden")));
    }
  }
  return {
    action: existing ? "updated" : "created",
    title: existing?.title ?? input.title,
    status: input.status ?? existing?.status ?? "unfound",
    ...(recorded && { recorded_discovery: true }),
  };
}

async function nameOf(db: Db, type: "npc" | "location" | "character" | "faction", id: string): Promise<string | undefined> {
  const table = { npc: npcs, location: locations, character: characters, faction: factions }[type];
  const [row] = await db.select({ name: table.name }).from(table).where(eq(table.id, id));
  return row?.name;
}

export async function getClues(
  db: Db,
  userId: string,
  input: { campaign_id?: string; secret?: string; where?: About; status?: ClueStatus | "all"; kind?: "clue" | "rumour" },
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  let rows = await db.select().from(clues).where(eq(clues.campaignId, campaign.id)).orderBy(clues.createdAt);
  const secretRows = await db.select({ id: secrets.id, title: secrets.title }).from(secrets).where(eq(secrets.campaignId, campaign.id));
  const secretTitle = new Map(secretRows.map((s) => [s.id, s.title]));

  if (input.secret) {
    const m = matchName(secretRows.map((s) => ({ ...s, name: s.title })), input.secret).exact;
    if (!m) throw new ToolError(`No secret titled "${input.secret}".`);
    rows = rows.filter((r) => r.secretId === m.id);
  }
  if (input.where) {
    const target = await resolveAbout(db, campaign.id, input.where);
    rows = rows.filter((r) => r.aboutType === input.where!.type && r.aboutId === target.id);
  }
  const status = input.status ?? "unfound";
  rows = rows.filter((r) => (status === "all" || r.status === status) && (!input.kind || r.kind === input.kind));

  const [npcRows, locationRows, characterRows, factionRows] = await Promise.all([
    db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(eq(npcs.campaignId, campaign.id)),
    db.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.campaignId, campaign.id)),
    db.select({ id: characters.id, name: characters.name }).from(characters).where(eq(characters.campaignId, campaign.id)),
    db.select({ id: factions.id, name: factions.name }).from(factions).where(eq(factions.campaignId, campaign.id)),
  ]);
  const names = new Map<string, string>([...npcRows, ...locationRows, ...characterRows, ...factionRows].map((r) => [r.id, r.name]));

  return rows.map((r) => ({
    title: r.title,
    kind: r.kind,
    ...(r.kind === "rumour" && { truth: r.truth }),
    status: r.status,
    secret: r.secretId ? (secretTitle.get(r.secretId) ?? null) : null,
    where: r.aboutId ? `${r.aboutType}: ${names.get(r.aboutId) ?? "(deleted)"}` : "anywhere",
    text: r.text,
    ...(r.learned && { learned: r.learned }),
  }));
}
