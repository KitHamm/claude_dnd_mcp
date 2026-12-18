import { and, eq, or } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { characters } from "../db/schema.js";
import { resolveCampaign, type Membership } from "./access.js";
import { isUniqueViolation, ToolError } from "./errors.js";
import { linkedEvents } from "./links.js";
import { compact, matchName } from "./names.js";

type Character = typeof characters.$inferSelect;
type Item = { name: string; qty: number; notes?: string };

export type CharacterInput = {
  campaign_id?: string;
  name: string;
  new_name?: string;
  is_companion?: boolean;
  class_name?: string;
  level?: number;
  race?: string;
  background?: string;
  alignment?: string;
  abilities?: Record<string, number>;
  hp_current?: number;
  hp_max?: number;
  armor_class?: number;
  speed?: number;
  proficiencies?: Record<string, unknown>;
  features?: string[];
  backstory?: string;
  appearance?: string;
  personality?: string;
  notoriety?: number;
  inventory_add?: Array<{ name: string; qty?: number; notes?: string }>;
  inventory_remove?: Array<{ name: string; qty?: number }>;
  resources?: Record<string, unknown>;
  confirm_new?: boolean;
};

const sameItem = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function applyInventory(current: Item[], add: CharacterInput["inventory_add"], remove: CharacterInput["inventory_remove"]): Item[] {
  let items = current.map((i) => ({ ...i }));
  for (const a of add ?? []) {
    const qty = a.qty ?? 1;
    const have = items.find((i) => sameItem(i.name, a.name));
    if (have) {
      have.qty += qty;
      if (a.notes !== undefined) have.notes = a.notes;
    } else {
      items.push({ name: a.name, qty, ...(a.notes && { notes: a.notes }) });
    }
  }
  for (const r of remove ?? []) {
    const have = items.find((i) => sameItem(i.name, r.name));
    if (!have) throw new ToolError(`There is no "${r.name}" in the inventory to remove.`);
    if (r.qty === undefined || r.qty >= have.qty) items = items.filter((i) => i !== have);
    else have.qty -= r.qty;
  }
  return items;
}

/** Merge resources; a null value deletes that key. */
function mergeResources(current: Record<string, unknown>, patch: Record<string, unknown>) {
  const out = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

function canEdit(m: Membership, c: Character) {
  return m.role === "dm_owner" || c.playerId === m.playerId;
}

export async function upsertCharacter(db: Db, userId: string, input: CharacterInput, retried = false): Promise<unknown> {
  const m = await resolveCampaign(db, userId, input.campaign_id);
  const rows = await db.select().from(characters).where(eq(characters.campaignId, m.campaign.id));
  const { exact, similar } = matchName(rows, input.name);

  const simple: Partial<typeof characters.$inferInsert> = {
    ...(input.class_name !== undefined && { className: input.class_name }),
    ...(input.level !== undefined && { level: input.level }),
    ...(input.race !== undefined && { race: input.race }),
    ...(input.background !== undefined && { background: input.background }),
    ...(input.alignment !== undefined && { alignment: input.alignment }),
    ...(input.hp_current !== undefined && { hpCurrent: input.hp_current }),
    ...(input.hp_max !== undefined && { hpMax: input.hp_max }),
    ...(input.armor_class !== undefined && { armorClass: input.armor_class }),
    ...(input.speed !== undefined && { speed: input.speed }),
    ...(input.features !== undefined && { features: input.features }),
    ...(input.backstory !== undefined && { backstory: input.backstory }),
    ...(input.appearance !== undefined && { appearance: input.appearance }),
    ...(input.personality !== undefined && { personality: input.personality }),
    ...(input.notoriety !== undefined && { notoriety: input.notoriety }),
  };

  if (exact) {
    if (!canEdit(m, exact)) throw new ToolError("You can only change your own character.");
    if (input.is_companion !== undefined && input.is_companion !== exact.isCompanion && m.role !== "dm_owner") {
      throw new ToolError("Only the campaign owner can change whether a character is a companion.");
    }
    const patch: Partial<typeof characters.$inferInsert> = { ...simple };
    if (input.is_companion !== undefined) {
      patch.isCompanion = input.is_companion;
      patch.playerId = input.is_companion ? null : exact.playerId ?? m.playerId;
    }
    if (input.new_name) {
      const clash = matchName(rows.filter((r) => r.id !== exact.id), input.new_name).exact;
      if (clash) throw new ToolError(`Another character is already called "${clash.name}".`);
      patch.name = input.new_name;
    }
    if (input.abilities) patch.abilities = { ...(exact.abilities as object), ...input.abilities };
    if (input.proficiencies) patch.proficiencies = { ...(exact.proficiencies as object), ...input.proficiencies };
    if (input.resources) patch.resources = mergeResources(exact.resources, input.resources);
    if (input.inventory_add || input.inventory_remove) {
      patch.inventory = applyInventory(exact.inventory, input.inventory_add, input.inventory_remove);
    }
    if (Object.keys(patch).length === 0) throw new ToolError("Nothing to update. Pass at least one field.");
    await db.update(characters).set(patch).where(eq(characters.id, exact.id));
    return { action: "updated", name: patch.name ?? exact.name };
  }

  if (similar.length && !input.confirm_new) {
    return {
      action: "not_saved",
      similar: similar.map((s) => compact({ name: s.name, class: s.className })),
      hint: "Nothing was saved. If one of these is the same character, call again with its exact name. If this is a different one, call again with confirm_new: true.",
    };
  }
  const companion = input.is_companion ?? false;
  if (companion && m.role !== "dm_owner") throw new ToolError("Only the campaign owner can add companions.");
  try {
    await db.insert(characters).values({
      ...simple,
      campaignId: m.campaign.id,
      name: input.name,
      isCompanion: companion,
      playerId: companion ? null : m.playerId,
      abilities: input.abilities ?? {},
      proficiencies: input.proficiencies ?? {},
      resources: mergeResources({}, input.resources ?? {}),
      inventory: applyInventory([], input.inventory_add, undefined),
    });
    return { action: "created", name: input.name };
  } catch (err) {
    if (isUniqueViolation(err) && !retried) return upsertCharacter(db, userId, input, true);
    throw err;
  }
}

function sheet(c: Character) {
  return compact({
    name: c.name,
    companion: c.isCompanion || undefined,
    class: c.className,
    level: c.level,
    race: c.race,
    background: c.background,
    alignment: c.alignment,
    abilities: Object.keys(c.abilities as object).length ? c.abilities : undefined,
    hp: c.hpMax !== null ? `${c.hpCurrent ?? c.hpMax}/${c.hpMax}` : undefined,
    ac: c.armorClass,
    speed: c.speed,
    proficiencies: Object.keys(c.proficiencies as object).length ? c.proficiencies : undefined,
    features: c.features,
    inventory: c.inventory,
    resources: Object.keys(c.resources).length ? c.resources : undefined,
    backstory: c.backstory,
    appearance: c.appearance,
    personality: c.personality,
    notoriety: c.notoriety || undefined,
  });
}

export async function getCharacter(db: Db, userId: string, input: { campaign_id?: string; name?: string }) {
  const m = await resolveCampaign(db, userId, input.campaign_id);
  const rows = await db.select().from(characters).where(eq(characters.campaignId, m.campaign.id));
  if (input.name) {
    const { exact, similar } = matchName(rows, input.name);
    if (!exact) {
      const hint = similar.length ? ` Similar: ${similar.map((s) => s.name).join(", ")}.` : "";
      throw new ToolError(`No character called "${input.name}".${hint}`);
    }
    return { ...sheet(exact), ...compact({ recent_events: await linkedEvents(db, m.campaign.id, exact.name) }) };
  }
  const mine = rows.filter((r) => r.playerId === m.playerId && !r.isCompanion);
  if (mine.length === 0) throw new ToolError("This player has no character yet. Follow get_guide('build_character').");
  if (mine.length > 1) throw new ToolError(`Several characters. Pass name. Options: ${mine.map((c) => c.name).join(", ")}`);
  return { ...sheet(mine[0]!), ...compact({ recent_events: await linkedEvents(db, m.campaign.id, mine[0]!.name) }) };
}

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const abilityMod = (score: number) => Math.floor((score - 10) / 2);
const ABILITY_ORDER = ["str", "dex", "con", "int", "wis", "cha"];

/** "+2", from the sheet's stored bonus or, failing that, from the level. */
const proficiencyBonus = (c: Character) => {
  const stored = (c.proficiencies as Record<string, unknown>).proficiency_bonus;
  return typeof stored === "number" ? stored : 2 + Math.floor((Math.max(c.level, 1) - 1) / 4);
};

/** A stored list or sentence of saves/skills, as text. */
const asText = (v: unknown) => (Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : undefined);

/**
 * The numbers the DM needs to tell the player exactly what to add to a roll, since the player has no sheet in
 * front of them: ability modifiers, the proficiency bonus and which saves and skills they are proficient in.
 */
function rollNumbers(c: Character) {
  const abilities = c.abilities as Record<string, unknown>;
  const mods = ABILITY_ORDER.filter((k) => typeof abilities[k] === "number").map((k) => `${k.toUpperCase()} ${signed(abilityMod(abilities[k] as number))}`);
  if (mods.length === 0) return {};
  const prof = c.proficiencies as Record<string, unknown>;
  return compact({
    modifiers: mods.join(", "),
    proficiency_bonus: signed(proficiencyBonus(c)),
    proficient_saves: asText(prof.saves),
    skills: asText(prof.skills),
  });
}

/** Compact status lines for session_start: the player's characters and the party's companions. */
export async function characterBriefing(db: Db, campaignId: string, playerId: string) {
  const rows = await db
    .select()
    .from(characters)
    .where(and(eq(characters.campaignId, campaignId), or(eq(characters.playerId, playerId), eq(characters.isCompanion, true))))
    .orderBy(characters.isCompanion, characters.createdAt);
  return rows.map((c) =>
    compact({
      name: c.name,
      companion: c.isCompanion || undefined,
      class: c.className,
      level: c.className ? c.level : undefined,
      hp: c.hpMax !== null ? `${c.hpCurrent ?? c.hpMax}/${c.hpMax}` : undefined,
      ac: c.armorClass,
      resources: Object.keys(c.resources).length ? c.resources : undefined,
      ...rollNumbers(c),
    }),
  );
}
