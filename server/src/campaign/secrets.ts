import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { characters, clues, factions, locations, npcs, secrets } from "../db/schema.js";
import { resolveCampaign } from "./access.js";
import { isUniqueViolation, ToolError } from "./errors.js";
import { matchName } from "./names.js";

type AboutType = "npc" | "location" | "character" | "faction";
export type About = { type: AboutType; name: string };
type Status = "hidden" | "hinted" | "revealed";

/*
 * DM-only secrets. Everything here is reached only through the dm_* tools, and their output must
 * never be copied into any other tool's input or output. That is what lets the player open ordinary
 * tool calls in the Claude app without risk of a spoiler.
 */

export async function resolveAbout(db: Db, campaignId: string, about: About): Promise<{ id: string; name: string }> {
  const table = { npc: npcs, location: locations, character: characters, faction: factions }[about.type];
  const rows = await db.select({ id: table.id, name: table.name }).from(table).where(eq(table.campaignId, campaignId));
  const { exact, similar } = matchName(rows, about.name);
  if (exact) return exact;
  const hint = similar.length ? ` Similar: ${similar.map((s) => s.name).join(", ")}.` : "";
  throw new ToolError(`No ${about.type} called "${about.name}".${hint} Create it first, or leave 'about' out for a plot-level secret.`);
}

export async function setSecret(
  db: Db,
  userId: string,
  input: {
    campaign_id?: string;
    title: string;
    text?: string;
    about?: About | null;
    status?: Status;
    append?: boolean;
  },
  retried = false,
): Promise<unknown> {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const rows = await db.select().from(secrets).where(eq(secrets.campaignId, campaign.id));
  const existing = matchName(rows.map((r) => ({ ...r, name: r.title })), input.title).exact;

  const link =
    input.about === undefined
      ? undefined
      : input.about === null
        ? { aboutType: "plot" as const, aboutId: null }
        : { aboutType: input.about.type, aboutId: (await resolveAbout(db, campaign.id, input.about)).id };
  const statusPatch =
    input.status === undefined
      ? {}
      : { status: input.status, revealedAt: input.status === "revealed" ? new Date() : null };

  if (existing) {
    const patch = {
      ...(input.text !== undefined && { text: input.append ? `${existing.text}\n${input.text}` : input.text }),
      ...link,
      ...statusPatch,
    };
    if (Object.keys(patch).length === 0) throw new ToolError("Nothing to update. Pass text, about or status.");
    await db.update(secrets).set(patch).where(eq(secrets.id, existing.id));
    return { action: "updated", title: existing.title, status: input.status ?? existing.status };
  }

  if (!input.text) throw new ToolError("A new secret needs text.");
  try {
    await db.insert(secrets).values({
      campaignId: campaign.id,
      title: input.title,
      text: input.text,
      ...link,
      ...statusPatch,
    });
    return { action: "created", title: input.title, status: input.status ?? "hidden" };
  } catch (err) {
    if (isUniqueViolation(err) && !retried) return setSecret(db, userId, input, true);
    throw err;
  }
}

export async function getSecrets(
  db: Db,
  userId: string,
  input: { campaign_id?: string; title?: string; about?: About; status?: Status },
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  let rows = await db.select().from(secrets).where(eq(secrets.campaignId, campaign.id)).orderBy(secrets.createdAt);

  if (input.title) {
    const { exact, similar } = matchName(rows.map((r) => ({ ...r, name: r.title })), input.title);
    if (!exact) {
      const hint = similar.length ? ` Similar: ${similar.map((s) => s.title).join(", ")}.` : "";
      throw new ToolError(`No secret titled "${input.title}".${hint}`);
    }
    rows = [exact];
  } else {
    if (input.about) {
      const target = await resolveAbout(db, campaign.id, input.about);
      rows = rows.filter((r) => r.aboutType === input.about!.type && r.aboutId === target.id);
    }
    // By default hold back secrets the player has already learned.
    rows = rows.filter((r) => (input.status ? r.status === input.status : r.status !== "revealed"));
  }

  const [npcRows, locationRows, characterRows, factionRows] = await Promise.all([
    db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(eq(npcs.campaignId, campaign.id)),
    db.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.campaignId, campaign.id)),
    db.select({ id: characters.id, name: characters.name }).from(characters).where(eq(characters.campaignId, campaign.id)),
    db.select({ id: factions.id, name: factions.name }).from(factions).where(eq(factions.campaignId, campaign.id)),
  ]);
  const names = new Map<string, string>([...npcRows, ...locationRows, ...characterRows, ...factionRows].map((r) => [r.id, r.name]));
  const clueRows = await db.select({ secretId: clues.secretId, status: clues.status }).from(clues).where(eq(clues.campaignId, campaign.id));

  return rows.map((r) => {
    const mine = clueRows.filter((c) => c.secretId === r.id);
    return {
      title: r.title,
      status: r.status,
      about: r.aboutId ? `${r.aboutType}: ${names.get(r.aboutId) ?? "(deleted)"}` : "plot",
      // How many ways the player can still reach this. Aim for at least two for anything important.
      clues: { unfound: mine.filter((c) => c.status === "unfound").length, found: mine.filter((c) => c.status === "found").length },
      text: r.text,
    };
  });
}

/** How many secrets are still unrevealed. Counts only, so this is safe to show in session_start. */
export async function secretCounts(db: Db, campaignId: string) {
  const rows = await db.select({ status: secrets.status }).from(secrets).where(eq(secrets.campaignId, campaignId));
  return {
    hidden: rows.filter((r) => r.status === "hidden").length,
    hinted: rows.filter((r) => r.status === "hinted").length,
  };
}
