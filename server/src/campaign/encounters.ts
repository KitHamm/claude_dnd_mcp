import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { characters, encounters, events, type Combatant } from "../db/schema.js";
import { resolveCampaign } from "./access.js";
import { ToolError, isUniqueViolation } from "./errors.js";
import { compact, matchName } from "./names.js";
import { openSession } from "./sessions.js";

/*
 * A light combat tracker: who is in the fight, initiative order, round and turn, HP, conditions and
 * concentration. It holds the numbers that are easy to lose when a chat drops; the rules and the
 * narration stay with the DM. It is DM-side because it holds enemy HP and AC.
 */

type Side = Combatant["side"];

export type CombatantSpec = {
  name: string;
  side?: Side;
  count?: number;
  initiative?: number;
  hp?: number;
  hp_max?: number;
  ac?: number;
  conditions?: string[];
  concentration?: string | null;
  notes?: string;
};

export type Change = {
  name: string;
  damage?: number;
  heal?: number;
  set_hp?: number;
  set_hp_max?: number;
  initiative?: number;
  ac?: number;
  add_conditions?: string[];
  remove_conditions?: string[];
  concentration?: string | null;
  down?: boolean;
  notes?: string;
};

export type EncounterUpdate = {
  campaign_id?: string;
  changes?: Change[];
  add?: CombatantSpec[];
  remove?: string[];
  next_turn?: boolean;
  round?: number;
};

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

async function activeEncounter(db: Db, campaignId: string) {
  const [enc] = await db.select().from(encounters).where(and(eq(encounters.campaignId, campaignId), eq(encounters.status, "active")));
  return enc;
}

export const hasActiveEncounter = async (db: Db, campaignId: string) => {
  const enc = await activeEncounter(db, campaignId);
  return enc ? { name: enc.name, round: enc.round } : null;
};

/** Highest initiative first; unset last. Stable for ties, so entry order breaks them. */
function sortByInitiative(list: Combatant[]): Combatant[] {
  return list
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (b.c.initiative ?? -Infinity) - (a.c.initiative ?? -Infinity) || a.i - b.i)
    .map(({ c }) => c);
}

async function expand(db: Db, campaignId: string, specs: CombatantSpec[], existing: Combatant[]): Promise<Combatant[]> {
  const sheets = await db.select().from(characters).where(eq(characters.campaignId, campaignId));
  const out: Combatant[] = [];
  for (const spec of specs) {
    const count = spec.count ?? 1;
    for (let i = 1; i <= count; i++) {
      const name = count > 1 ? `${spec.name} ${i}` : spec.name;
      if ([...existing, ...out].some((c) => sameName(c.name, name))) throw new ToolError(`There is already a combatant called "${name}".`);
      const side = spec.side ?? "enemy";
      // Party and allies that have a character sheet start from it.
      const sheet = side === "party" || side === "ally" ? matchName(sheets, name).exact : undefined;
      const hpMax = spec.hp_max ?? sheet?.hpMax ?? spec.hp ?? null;
      out.push({
        name: sheet?.name ?? name,
        side,
        initiative: spec.initiative ?? null,
        hp: spec.hp ?? sheet?.hpCurrent ?? hpMax,
        hp_max: hpMax,
        ac: spec.ac ?? sheet?.armorClass ?? null,
        conditions: spec.conditions ?? [],
        concentration: spec.concentration ?? null,
        down: false,
        ...(spec.notes && { notes: spec.notes }),
      });
    }
  }
  return out;
}

function view(enc: { name: string | null; round: number; turnIndex: number; combatants: Combatant[] }) {
  const current = enc.combatants[enc.turnIndex];
  return {
    ...(enc.name && { encounter: enc.name }),
    round: enc.round,
    ...(current && { turn: current.name }),
    order: enc.combatants.map((c) =>
      compact({
        name: c.name,
        side: c.side,
        init: c.initiative ?? undefined,
        hp: c.hp !== null ? (c.hp_max !== null ? `${c.hp}/${c.hp_max}` : `${c.hp}`) : undefined,
        ac: c.ac ?? undefined,
        conditions: c.conditions,
        concentration: c.concentration ?? undefined,
        down: c.down || undefined,
        notes: c.notes,
      }),
    ),
  };
}

/** Keep character sheets in step with the fight for everyone who has one. */
async function syncSheets(db: Db, campaignId: string, combatants: Combatant[]) {
  const sheets = await db.select().from(characters).where(eq(characters.campaignId, campaignId));
  for (const c of combatants.filter((x) => (x.side === "party" || x.side === "ally") && x.hp !== null)) {
    const sheet = matchName(sheets, c.name).exact;
    if (sheet && (sheet.hpCurrent !== c.hp || (c.hp_max !== null && sheet.hpMax !== c.hp_max))) {
      await db
        .update(characters)
        .set({ hpCurrent: c.hp, ...(c.hp_max !== null && { hpMax: c.hp_max }) })
        .where(eq(characters.id, sheet.id));
    }
  }
}

const unsetInitiative = (list: Combatant[]) => {
  const missing = list.filter((c) => c.initiative === null).map((c) => c.name);
  return missing.length ? `No initiative yet for: ${missing.join(", ")}. Set it with changes[].initiative; the order re-sorts.` : undefined;
};

export async function startEncounter(
  db: Db,
  userId: string,
  input: { campaign_id?: string; name?: string; combatants: CombatantSpec[] },
): Promise<unknown> {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  if (await activeEncounter(db, campaign.id)) {
    throw new ToolError("A fight is already in progress. Call dm_update_encounter (with no arguments) to see it, or dm_end_encounter to close it first.");
  }
  const combatants = sortByInitiative(await expand(db, campaign.id, input.combatants, []));
  if (combatants.length < 2) throw new ToolError("An encounter needs at least two combatants.");
  try {
    const [enc] = await db.insert(encounters).values({ campaignId: campaign.id, name: input.name ?? null, combatants }).returning();
    return { ...view(enc!), hint: unsetInitiative(combatants) };
  } catch (err) {
    if (isUniqueViolation(err)) throw new ToolError("A fight is already in progress.");
    throw err;
  }
}

export async function updateEncounter(db: Db, userId: string, input: EncounterUpdate): Promise<unknown> {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const enc = await activeEncounter(db, campaign.id);
  if (!enc) throw new ToolError("There is no fight in progress. Start one with dm_start_encounter.");

  let list = enc.combatants.map((c) => ({ ...c, conditions: [...c.conditions] }));
  const holder = list[enc.turnIndex]?.name;
  const checks: Array<{ name: string; spell: string; dc: number }> = [];
  const notices: string[] = [];
  let resort = false;

  if (input.add?.length) {
    list = [...list, ...(await expand(db, campaign.id, input.add, list))];
    resort = true;
  }

  for (const change of input.changes ?? []) {
    const { exact, similar } = matchName(list, change.name);
    if (!exact) {
      const hint = similar.length ? ` Similar: ${similar.map((s) => s.name).join(", ")}.` : "";
      throw new ToolError(`No combatant called "${change.name}".${hint}`);
    }
    const c = exact;
    if (change.set_hp_max !== undefined) c.hp_max = change.set_hp_max;
    if (change.set_hp !== undefined) c.hp = c.hp_max !== null ? Math.min(change.set_hp, c.hp_max) : change.set_hp;
    if (change.damage !== undefined) {
      if (c.hp === null) throw new ToolError(`${c.name} has no HP tracked. Give it with set_hp first.`);
      c.hp = Math.max(0, c.hp - change.damage);
      if (change.damage > 0 && c.concentration && c.hp > 0) {
        checks.push({ name: c.name, spell: c.concentration, dc: Math.max(10, Math.floor(change.damage / 2)) });
      }
    }
    if (change.heal !== undefined) {
      if (c.hp === null) throw new ToolError(`${c.name} has no HP tracked. Give it with set_hp first.`);
      c.hp = c.hp_max !== null ? Math.min(c.hp_max, c.hp + change.heal) : c.hp + change.heal;
    }
    if (change.initiative !== undefined) {
      c.initiative = change.initiative;
      resort = true;
    }
    if (change.ac !== undefined) c.ac = change.ac;
    if (change.add_conditions) {
      for (const cond of change.add_conditions) if (!c.conditions.some((x) => sameName(x, cond))) c.conditions.push(cond);
    }
    if (change.remove_conditions) c.conditions = c.conditions.filter((x) => !change.remove_conditions!.some((r) => sameName(r, x)));
    if (change.concentration !== undefined) c.concentration = change.concentration;
    if (change.notes !== undefined) c.notes = change.notes || undefined;

    const hpTouched = change.damage !== undefined || change.heal !== undefined || change.set_hp !== undefined;
    if (change.down !== undefined) c.down = change.down;
    else if (hpTouched && c.hp !== null) c.down = c.hp <= 0;
    if (c.down && c.concentration) {
      notices.push(`${c.name} is down, so concentration on ${c.concentration} ends.`);
      c.concentration = null;
    }
    if (c.down && hpTouched && c.side !== "enemy") notices.push(`${c.name} is at 0 HP: unconscious and making death saves.`);
  }

  if (input.remove?.length) {
    for (const name of input.remove) {
      const found = matchName(list, name).exact;
      if (!found) throw new ToolError(`No combatant called "${name}" to remove.`);
      list = list.filter((c) => c !== found);
    }
  }

  if (resort) list = sortByInitiative(list);
  let turnIndex = holder ? list.findIndex((c) => c.name === holder) : -1;
  if (turnIndex < 0) turnIndex = Math.min(enc.turnIndex, Math.max(list.length - 1, 0));
  let round = input.round ?? enc.round;

  if (input.next_turn) {
    for (let step = 0; step < list.length; step++) {
      turnIndex = (turnIndex + 1) % list.length;
      if (turnIndex === 0) round += 1;
      const next = list[turnIndex]!;
      if (!(next.side === "enemy" && next.down)) break;
    }
  }
  const enemies = list.filter((c) => c.side === "enemy");
  if (enemies.length && enemies.every((c) => c.down)) {
    notices.push("Every enemy is down. Consider ending the fight with dm_end_encounter.");
  }

  await db.update(encounters).set({ combatants: list, turnIndex, round }).where(eq(encounters.id, enc.id));
  await syncSheets(db, campaign.id, list);
  const hint = unsetInitiative(list);
  return {
    ...view({ name: enc.name, round, turnIndex, combatants: list }),
    ...(checks.length && { concentration_checks: checks }),
    ...(notices.length && { notices }),
    ...(hint && { hint }),
  };
}

export async function endEncounter(db: Db, userId: string, input: { campaign_id?: string; outcome: string }) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const enc = await activeEncounter(db, campaign.id);
  if (!enc) throw new ToolError("There is no fight in progress.");
  await syncSheets(db, campaign.id, enc.combatants);
  await db.update(encounters).set({ status: "ended", outcome: input.outcome, endedAt: new Date() }).where(eq(encounters.id, enc.id));

  const defeated = enc.combatants.filter((c) => c.side === "enemy" && c.down).map((c) => c.name);
  const party = enc.combatants.filter((c) => c.side === "party" || c.side === "ally");
  const partyLine = party.map((c) => `${c.name} ${c.hp ?? "?"}${c.hp_max !== null ? `/${c.hp_max}` : ""} HP`).join(", ");
  const { session } = await openSession(db, campaign);
  // The record of the fight is public: what happened and where the party stands, with no enemy stats.
  await db.insert(events).values({
    campaignId: campaign.id,
    sessionId: session.id,
    kind: "combat",
    text: `${enc.name ?? "Fight"} ended after ${enc.round} round${enc.round === 1 ? "" : "s"}: ${input.outcome}${defeated.length ? ` Defeated: ${defeated.join(", ")}.` : ""}${partyLine ? ` Party: ${partyLine}.` : ""}`,
    inGameDay: campaign.currentDay,
    inGameTime: campaign.currentTime,
    refs: { characters: party.map((c) => c.name) },
  });
  return { ok: true, rounds: enc.round, defeated, party: partyLine };
}
