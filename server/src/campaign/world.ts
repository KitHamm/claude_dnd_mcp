import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { factions, locations, npcs } from "../db/schema.js";
import { resolveCampaign } from "./access.js";
import { isUniqueViolation, ToolError } from "./errors.js";
import { linkedEvents } from "./links.js";
import { compact, matchName } from "./names.js";

type NpcStatus = "alive" | "dead" | "missing" | "unknown";
type LocationKind = "town" | "settlement" | "poi" | "dungeon" | "road" | "wilderness" | "building" | "other";
type KnownState = "unknown" | "named" | "visited";

const SIMILAR_HINT =
  "Nothing was saved. If one of these is the same one, call again with its exact name to update it. If this really is a different one, call again with confirm_new: true.";

/** Find a location by name, or fail with the closest names. */
async function findLocationId(db: Db, campaignId: string, name: string): Promise<string> {
  const rows = await db.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.campaignId, campaignId));
  const { exact, similar } = matchName(rows, name);
  if (exact) return exact.id;
  const hint = similar.length ? ` Similar: ${similar.map((s) => s.name).join(", ")}.` : "";
  throw new ToolError(`Location "${name}" does not exist.${hint} Create it with upsert_location first.`);
}

// ---------------------------------------------------------------------------
// NPCs
// ---------------------------------------------------------------------------

export type NpcInput = {
  campaign_id?: string;
  name: string;
  new_name?: string;
  role?: string;
  appearance?: string;
  mannerisms?: string;
  public_description?: string;
  notes?: string;
  location?: string | null;
  faction?: string | null;
  status?: NpcStatus;
  known_state?: "unknown" | "heard_of" | "met";
  confirm_new?: boolean;
};

export async function upsertNpc(db: Db, userId: string, input: NpcInput, retried = false): Promise<unknown> {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const rows = await db.select({ id: npcs.id, name: npcs.name, role: npcs.role }).from(npcs).where(eq(npcs.campaignId, campaign.id));
  const { exact, similar } = matchName(rows, input.name);

  const fields: Partial<typeof npcs.$inferInsert> = {
    ...(input.role !== undefined && { role: input.role }),
    ...(input.appearance !== undefined && { appearance: input.appearance }),
    ...(input.mannerisms !== undefined && { mannerisms: input.mannerisms }),
    ...(input.public_description !== undefined && { publicDescription: input.public_description }),
    ...(input.notes !== undefined && { notes: input.notes.trim() === "" ? null : input.notes }),
    ...(input.status !== undefined && { status: input.status }),
    ...(input.known_state !== undefined && { knownState: input.known_state }),
  };
  if (input.location !== undefined) {
    fields.locationId = input.location === null ? null : await findLocationId(db, campaign.id, input.location);
  }
  if (input.faction !== undefined) {
    if (input.faction === null) fields.factionId = null;
    else {
      const all = await db.select({ id: factions.id, name: factions.name }).from(factions).where(eq(factions.campaignId, campaign.id));
      const m = matchName(all, input.faction);
      if (!m.exact) {
        const hint = m.similar.length ? ` Similar: ${m.similar.map((x) => x.name).join(", ")}.` : "";
        throw new ToolError(`Faction "${input.faction}" does not exist.${hint} Create it with upsert_faction first.`);
      }
      fields.factionId = m.exact.id;
    }
  }

  if (exact) {
    if (input.new_name) {
      const clash = matchName(rows.filter((r) => r.id !== exact.id), input.new_name).exact;
      if (clash) throw new ToolError(`Another NPC is already called "${clash.name}".`);
      fields.name = input.new_name;
    }
    if (Object.keys(fields).length === 0) throw new ToolError("Nothing to update. Pass at least one field.");
    await db.update(npcs).set(fields).where(eq(npcs.id, exact.id));
    return { action: "updated", id: exact.id, name: fields.name ?? exact.name };
  }

  if (similar.length && !input.confirm_new) {
    return {
      action: "not_saved",
      similar: similar.map((s) => compact({ name: s.name, role: s.role })),
      hint: SIMILAR_HINT,
    };
  }
  try {
    const [created] = await db.insert(npcs).values({ ...fields, campaignId: campaign.id, name: input.name }).returning({ id: npcs.id });
    return { action: "created", id: created!.id, name: input.name };
  } catch (err) {
    // Two creates raced; the other one won, so treat this as an update of it.
    if (isUniqueViolation(err) && !retried) return upsertNpc(db, userId, input, true);
    throw err;
  }
}

export async function getNpc(db: Db, userId: string, input: { campaign_id?: string; name: string }) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id);
  const rows = await db.select().from(npcs).where(eq(npcs.campaignId, campaign.id));
  const { exact, similar } = matchName(rows, input.name);
  if (!exact) {
    const hint = similar.length ? ` Similar: ${similar.map((s) => s.name).join(", ")}.` : "";
    throw new ToolError(`No NPC called "${input.name}".${hint}`);
  }
  let location: string | undefined;
  if (exact.locationId) {
    const [loc] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, exact.locationId));
    location = loc?.name;
  }
  let faction: string | undefined;
  if (exact.factionId) {
    const [f] = await db.select({ name: factions.name }).from(factions).where(eq(factions.id, exact.factionId));
    faction = f?.name;
  }
  return compact({
    name: exact.name,
    role: exact.role,
    status: exact.status,
    known_state: exact.knownState,
    location,
    faction,
    appearance: exact.appearance,
    mannerisms: exact.mannerisms,
    description: exact.publicDescription,
    notes: exact.notes,
    recent_events: await linkedEvents(db, campaign.id, exact.name),
  });
}

// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------

export type LocationInput = {
  campaign_id?: string;
  name: string;
  new_name?: string;
  kind?: LocationKind;
  parent?: string | null;
  public_description?: string;
  notes?: string;
  known_state?: KnownState;
  confirm_new?: boolean;
};

export async function upsertLocation(db: Db, userId: string, input: LocationInput, retried = false): Promise<unknown> {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const rows = await db.select({ id: locations.id, name: locations.name, kind: locations.kind }).from(locations).where(eq(locations.campaignId, campaign.id));
  const { exact, similar } = matchName(rows, input.name);

  const fields: Partial<typeof locations.$inferInsert> = {
    ...(input.kind !== undefined && { kind: input.kind }),
    ...(input.public_description !== undefined && { publicDescription: input.public_description }),
    ...(input.notes !== undefined && { notes: input.notes.trim() === "" ? null : input.notes }),
    ...(input.known_state !== undefined && { knownState: input.known_state }),
  };
  if (input.parent !== undefined) {
    fields.parentId = input.parent === null ? null : await findLocationId(db, campaign.id, input.parent);
    if (exact && fields.parentId === exact.id) throw new ToolError("A location cannot be inside itself.");
  }

  if (exact) {
    if (input.new_name) {
      const clash = matchName(rows.filter((r) => r.id !== exact.id), input.new_name).exact;
      if (clash) throw new ToolError(`Another location is already called "${clash.name}".`);
      fields.name = input.new_name;
    }
    if (Object.keys(fields).length === 0) throw new ToolError("Nothing to update. Pass at least one field.");
    await db.update(locations).set(fields).where(eq(locations.id, exact.id));
    return { action: "updated", id: exact.id, name: fields.name ?? exact.name };
  }

  if (similar.length && !input.confirm_new) {
    return {
      action: "not_saved",
      similar: similar.map((s) => compact({ name: s.name, kind: s.kind })),
      hint: SIMILAR_HINT,
    };
  }
  try {
    const [created] = await db.insert(locations).values({ ...fields, campaignId: campaign.id, name: input.name }).returning({ id: locations.id });
    return { action: "created", id: created!.id, name: input.name };
  } catch (err) {
    if (isUniqueViolation(err) && !retried) return upsertLocation(db, userId, input, true);
    throw err;
  }
}

export async function getLocation(db: Db, userId: string, input: { campaign_id?: string; name: string }) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id);
  const rows = await db.select().from(locations).where(eq(locations.campaignId, campaign.id));
  const { exact, similar } = matchName(rows, input.name);
  if (!exact) {
    const hint = similar.length ? ` Similar: ${similar.map((s) => s.name).join(", ")}.` : "";
    throw new ToolError(`No location called "${input.name}".${hint}`);
  }
  const here = await db
    .select({ name: npcs.name, role: npcs.role, status: npcs.status, known_state: npcs.knownState })
    .from(npcs)
    .where(eq(npcs.locationId, exact.id));
  return compact({
    name: exact.name,
    kind: exact.kind,
    known_state: exact.knownState,
    inside: rows.find((r) => r.id === exact.parentId)?.name,
    description: exact.publicDescription,
    notes: exact.notes,
    recent_events: await linkedEvents(db, campaign.id, exact.name),
    contains: rows.filter((r) => r.parentId === exact.id).map((r) => r.name),
    npcs_here: here.map((n) => compact(n)),
  });
}
