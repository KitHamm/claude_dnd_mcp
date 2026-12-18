import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { characters, clocks, encounters, events, factions, locations, npcs, quests, reputation } from "../db/schema.js";
import { resolveCampaign } from "../campaign/access.js";
import { describeDay, parseCalendar } from "../campaign/calendar.js";

/*
 * The journal's read model. Everything the browser shows comes through here, and nothing else.
 *
 * Rules (checked by test/journal.test.ts):
 *  - Columns are listed explicitly, so adding a column to a table can never put it on a page by accident.
 *  - It never reads the DM-only tables: secrets, clues, hidden clocks, random tables, name pools, draws,
 *    or OAuth state. It reads `encounters` only to say that a fight is on and which round; it never
 *    reads the combatants.
 *  - It does not call the MCP tool functions, so a change to what a DM tool returns cannot change a page.
 */

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const abilityMod = (score: number) => Math.floor((score - 10) / 2);
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;

export type Ctx = { campaignId: string; campaignName: string; playerId: string; cal: ReturnType<typeof parseCalendar>; day: number; time: string | null; calendarRaw: unknown; ready: boolean };

/** Find the campaign the page is about. Throws a plain Error whose message is safe to show. */
export async function journalContext(db: Db, userId: string, campaignId?: string): Promise<Ctx> {
  const { campaign, playerId } = await resolveCampaign(db, userId, campaignId);
  return {
    campaignId: campaign.id,
    campaignName: campaign.name,
    playerId,
    cal: parseCalendar(campaign.calendar),
    day: campaign.currentDay,
    time: campaign.currentTime,
    calendarRaw: campaign.calendar,
    // Until the one-off review has run, what the character knows has not been worked out, so nothing is listed.
    ready: campaign.journalReadyAt !== null,
  };
}

const dateShort = (ctx: Ctx, day: number) => describeDay(ctx.cal, day)?.short ?? `day ${day}`;

// ---------------------------------------------------------------------------
// Today
// ---------------------------------------------------------------------------

export type PartyMember = { name: string; companion: boolean; className: string | null; level: number | null; hp: string | null; ac: number | null; resources: Array<[string, string]> };

export function formatValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map(formatValue).join(", ");
  if (typeof v === "object") return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${formatValue(x)}`).join(", ");
  return String(v);
}

const resourcePairs = (resources: unknown): Array<[string, string]> =>
  Object.entries((resources ?? {}) as Record<string, unknown>)
    .filter(([k]) => k !== "carrying")
    .map(([k, v]) => [k.replace(/_/g, " "), formatValue(v)] as [string, string])
    .filter(([, v]) => v !== "");

export async function todayView(db: Db, ctx: Ctx) {
  const date = describeDay(ctx.cal, ctx.day);
  const [party, questRows, clockRows, standingRows, fightRows, recent] = await Promise.all([
    db
      .select({ name: characters.name, isCompanion: characters.isCompanion, className: characters.className, level: characters.level, hpCurrent: characters.hpCurrent, hpMax: characters.hpMax, armorClass: characters.armorClass, resources: characters.resources })
      .from(characters)
      .where(and(eq(characters.campaignId, ctx.campaignId), or(eq(characters.playerId, ctx.playerId), eq(characters.isCompanion, true))))
      .orderBy(characters.isCompanion, characters.createdAt),
    db
      .select({ title: quests.title, kind: quests.kind, objective: quests.objective, reward: quests.reward, dueDay: quests.dueDay, owed: quests.owed, notes: quests.notes, giver: npcs.name, giverState: npcs.knownState })
      .from(quests)
      .leftJoin(npcs, eq(npcs.id, quests.giverNpcId))
      .where(and(eq(quests.campaignId, ctx.campaignId), eq(quests.status, "active")))
      .orderBy(quests.createdAt),
    db
      .select({ name: clocks.name, dueDay: clocks.dueDay, segments: clocks.segments, filled: clocks.filled, note: clocks.note })
      .from(clocks)
      .where(and(eq(clocks.campaignId, ctx.campaignId), eq(clocks.hidden, false), eq(clocks.status, "active")))
      .orderBy(clocks.dueDay, clocks.createdAt),
    db
      .select({ score: reputation.score, notes: reputation.notes, faction: factions.name, place: locations.name })
      .from(reputation)
      .innerJoin(characters, eq(characters.id, reputation.characterId))
      .leftJoin(factions, eq(factions.id, reputation.factionId))
      .leftJoin(locations, eq(locations.id, reputation.locationId))
      .where(and(eq(reputation.campaignId, ctx.campaignId), eq(characters.playerId, ctx.playerId)))
      .orderBy(reputation.updatedAt),
    // Only the fact of a fight and its round. The combatants (enemy HP, AC, notes) are never read.
    db.select({ name: encounters.name, round: encounters.round }).from(encounters).where(and(eq(encounters.campaignId, ctx.campaignId), eq(encounters.status, "active"))),
    db
      .select({ kind: events.kind, day: events.inGameDay, time: events.inGameTime, text: events.text })
      .from(events)
      .where(and(eq(events.campaignId, ctx.campaignId), eq(events.canon, true)))
      .orderBy(desc(events.createdAt))
      .limit(8),
  ]);

  return {
    campaign: ctx.campaignName,
    day: ctx.day,
    time: ctx.time,
    date: date && { long: date.long, season: date.season, moon: date.moon },
    party: party.map<PartyMember>((c) => ({
      name: c.name,
      companion: c.isCompanion,
      className: c.className,
      level: c.className ? c.level : null,
      hp: c.hpMax !== null ? `${c.hpCurrent ?? c.hpMax}/${c.hpMax}` : null,
      ac: c.armorClass,
      resources: resourcePairs(c.resources),
    })),
    quests: questRows.map((q) => ({
      title: q.title,
      kind: q.kind,
      giver: q.giver && PEOPLE_KNOWN.includes(q.giverState ?? "") ? q.giver : null,
      objective: q.objective,
      reward: q.reward,
      due: q.dueDay !== null ? dateShort(ctx, q.dueDay) : null,
      owed: q.owed,
      notes: q.notes,
    })),
    clocks: clockRows.map((c) => ({
      name: c.name,
      due: c.dueDay !== null ? dateShort(ctx, c.dueDay) : null,
      daysLeft: c.dueDay !== null ? c.dueDay - ctx.day : null,
      progress: c.segments !== null ? `${c.filled}/${c.segments}` : null,
      note: c.note,
    })),
    standings: standingRows
      .filter((s) => s.score !== 0)
      .map((s) => ({ with: s.faction ?? s.place ?? "", score: s.score, why: s.notes })),
    fight: fightRows[0] ? { name: fightRows[0].name, round: fightRows[0].round } : null,
    recent: recent.map((e) => ({
      kind: e.kind,
      date: e.day !== null ? dateShort(ctx, e.day) : null,
      time: e.time,
      text: e.text,
    })),
  };
}

// ---------------------------------------------------------------------------
// Character sheet
// ---------------------------------------------------------------------------

/** "STR, DEX" becomes "STR +4, DEX +5" (ability modifier plus proficiency); entries that already carry a number are kept. */
export function saveTotals(saves: string | undefined, abilities: Record<string, unknown>, profBonus: number): string | undefined {
  if (!saves) return saves;
  return saves
    .split(",")
    .map((part) => {
      const key = part.trim().toUpperCase();
      const score = abilities[key.toLowerCase()];
      return /^(STR|DEX|CON|INT|WIS|CHA)$/.test(key) && typeof score === "number" ? `${key} ${signed(abilityMod(score) + profBonus)}` : part.trim();
    })
    .filter(Boolean)
    .join(", ");
}

const asText = (v: unknown) => (Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : undefined);

export async function characterView(db: Db, ctx: Ctx, name?: string) {
  const rows = await db.select().from(characters).where(eq(characters.campaignId, ctx.campaignId)).orderBy(characters.isCompanion, characters.createdAt);
  const mine = rows.filter((r) => r.playerId === ctx.playerId && !r.isCompanion);
  const c = name ? rows.find((r) => r.name.toLowerCase() === name.trim().toLowerCase()) : mine[0];
  if (!c) return null;

  const abilities = c.abilities as Record<string, unknown>;
  const prof = c.proficiencies as Record<string, unknown>;
  const stored = prof.proficiency_bonus;
  const profBonus = typeof stored === "number" ? stored : 2 + Math.floor((Math.max(c.level, 1) - 1) / 4);
  const scores = ABILITIES.filter((k) => typeof abilities[k] === "number").map((k) => ({ key: k.toUpperCase(), score: abilities[k] as number, mod: signed(abilityMod(abilities[k] as number)) }));
  const features = (c.features as string[]) ?? [];
  const known = new Set(["proficiency_bonus", "saves", "skills"]);

  return {
    name: c.name,
    companion: c.isCompanion,
    identity: [c.race, c.className && `${c.className} ${c.level}`, c.background].filter(Boolean).join(" · "),
    alignment: c.alignment,
    hp: c.hpMax !== null ? { current: c.hpCurrent ?? c.hpMax, max: c.hpMax } : null,
    ac: c.armorClass,
    speed: c.speed,
    proficiencyBonus: scores.length ? signed(profBonus) : null,
    abilities: scores,
    saves: saveTotals(asText(prof.saves), abilities, profBonus),
    skills: asText(prof.skills),
    otherProficiencies: Object.entries(prof).filter(([k]) => !known.has(k)).map(([k, v]) => [k.replace(/_/g, " "), formatValue(v)] as [string, string]),
    attacks: features.filter((f) => /^attack:/i.test(f)).map((f) => f.replace(/^attack:\s*/i, "")),
    features: features.filter((f) => !/^attack:/i.test(f)),
    inventory: ((c.inventory as Array<{ name: string; qty: number; notes?: string }>) ?? []).map((i) => ({ name: i.name, qty: i.qty, notes: i.notes ?? null })),
    resources: resourcePairs(c.resources),
    carrying: typeof (c.resources as Record<string, unknown>).carrying === "string" ? ((c.resources as Record<string, unknown>).carrying as string) : null,
    backstory: c.backstory,
    appearance: c.appearance,
    personality: c.personality,
    notoriety: c.notoriety || null,
    others: rows.filter((r) => r.id !== c.id).map((r) => ({ name: r.name, companion: r.isCompanion })),
  };
}

export type TodayView = Awaited<ReturnType<typeof todayView>>;
export type CharacterView = NonNullable<Awaited<ReturnType<typeof characterView>>>;

// ---------------------------------------------------------------------------
// People, places and groups
//
// Only what the character has met, visited or heard of is shown, and only the fields listed here. An NPC's
// location, status and faction, and a faction's members, are deliberately left out: they are the DM's
// tracking of the world, which can run ahead of what the character knows. The log entries linked to a subject
// (what the character witnessed) are the safe way to see how they connect.
// ---------------------------------------------------------------------------

const PEOPLE_KNOWN = ["heard_of", "met"];
const PLACES_KNOWN = ["named", "visited"];
const GROUPS_KNOWN = ["named", "known"];

/** SQL that is true for an event whose links name this subject, under any key. Case and punctuation are ignored. */
const mentions = (name: string) => {
  const wanted = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return sql`exists (
    select 1
    from jsonb_each(case when jsonb_typeof(${events.refs}) = 'object' then ${events.refs} else '{}'::jsonb end) as r(key, value),
         jsonb_array_elements_text(case when jsonb_typeof(r.value) = 'array' then r.value else '[]'::jsonb end) as v(val)
    where trim(regexp_replace(lower(v.val), '[^a-z0-9]+', ' ', 'g')) = ${wanted}
  )`;
};

/** The latest log entries whose links name this subject, newest first. */
async function journalEvents(db: Db, ctx: Ctx, name: string, limit = 12) {
  const rows = await db
    .select({ kind: events.kind, day: events.inGameDay, time: events.inGameTime, text: events.text })
    .from(events)
    .where(and(eq(events.campaignId, ctx.campaignId), eq(events.canon, true), mentions(name)))
    .orderBy(desc(events.createdAt))
    .limit(limit);
  return rows.map((e) => ({ kind: e.kind, date: e.day !== null ? dateShort(ctx, e.day) : null, time: e.time, text: e.text }));
}

export type JournalEvent = Awaited<ReturnType<typeof journalEvents>>[number];

/** How the player's character stands with a faction or place, if it has ever moved off neutral. */
async function standingWith(db: Db, ctx: Ctx, kind: "faction" | "location", id: string) {
  const column = kind === "faction" ? reputation.factionId : reputation.locationId;
  const [row] = await db
    .select({ score: reputation.score, notes: reputation.notes })
    .from(reputation)
    .innerJoin(characters, eq(characters.id, reputation.characterId))
    .where(and(eq(reputation.campaignId, ctx.campaignId), eq(characters.playerId, ctx.playerId), eq(column, id)));
  return row && row.score !== 0 ? { score: row.score, why: row.notes } : null;
}

const byName = <T extends { name: string }>(rows: T[]) => [...rows].sort((a, b) => a.name.localeCompare(b.name));

// --- People -------------------------------------------------------------------------------------------

export async function listPeople(db: Db, ctx: Ctx) {
  if (!ctx.ready) return { ready: false as const, met: [], heardOf: [] };
  const rows = await db
    .select({ name: npcs.name, role: npcs.role, state: npcs.knownState })
    .from(npcs)
    .where(and(eq(npcs.campaignId, ctx.campaignId), inArray(npcs.knownState, PEOPLE_KNOWN)));
  const pick = (state: string) => byName(rows.filter((r) => r.state === state)).map((r) => ({ name: r.name, role: r.role }));
  return { ready: true as const, met: pick("met"), heardOf: pick("heard_of") };
}

export async function personView(db: Db, ctx: Ctx, name: string) {
  if (!ctx.ready) return null;
  const [n] = await db
    .select({ name: npcs.name, role: npcs.role, state: npcs.knownState, appearance: npcs.appearance, mannerisms: npcs.mannerisms, description: npcs.publicDescription, notes: npcs.notes })
    .from(npcs)
    .where(and(eq(npcs.campaignId, ctx.campaignId), sql`lower(${npcs.name}) = ${name.trim().toLowerCase()}`, inArray(npcs.knownState, PEOPLE_KNOWN)));
  if (!n) return null;
  const met = n.state === "met";
  // For someone only heard of, the long description was written for the moment of meeting, so it is not shown.
  return {
    name: n.name,
    role: n.role,
    met,
    appearance: met ? n.appearance : null,
    manner: met ? n.mannerisms : null,
    description: met ? n.description : null,
    notes: met ? n.notes : null,
    events: await journalEvents(db, ctx, n.name),
  };
}

// --- Places -------------------------------------------------------------------------------------------

export async function listPlaces(db: Db, ctx: Ctx) {
  if (!ctx.ready) return { ready: false as const, visited: [], named: [] };
  const rows = await db
    .select({ id: locations.id, name: locations.name, kind: locations.kind, state: locations.knownState, parentId: locations.parentId })
    .from(locations)
    .where(and(eq(locations.campaignId, ctx.campaignId), inArray(locations.knownState, PLACES_KNOWN)));
  const known = new Map(rows.map((r) => [r.id, r.name]));
  const visited = byName(rows.filter((r) => r.state === "visited")).map((r) => ({ name: r.name, kind: r.kind, inside: r.parentId ? (known.get(r.parentId) ?? null) : null }));
  const named = byName(rows.filter((r) => r.state === "named")).map((r) => ({ name: r.name, kind: r.kind }));
  return { ready: true as const, visited, named };
}

export async function placeView(db: Db, ctx: Ctx, name: string) {
  if (!ctx.ready) return null;
  const all = await db
    .select({ id: locations.id, name: locations.name, kind: locations.kind, state: locations.knownState, parentId: locations.parentId, description: locations.publicDescription, notes: locations.notes })
    .from(locations)
    .where(and(eq(locations.campaignId, ctx.campaignId), inArray(locations.knownState, PLACES_KNOWN)));
  const place = all.find((l) => l.name.toLowerCase() === name.trim().toLowerCase());
  if (!place) return null;
  const visited = place.state === "visited";
  // Only places the character knows are ever shown as parent or children.
  const parent = place.parentId ? all.find((l) => l.id === place.parentId) : undefined;
  return {
    name: place.name,
    kind: place.kind,
    visited,
    description: visited ? place.description : null,
    notes: visited ? place.notes : null,
    inside: visited && parent ? parent.name : null,
    contains: visited ? byName(all.filter((l) => l.parentId === place.id)).map((l) => ({ name: l.name, visited: l.state === "visited" })) : [],
    standing: await standingWith(db, ctx, "location", place.id),
    events: await journalEvents(db, ctx, place.name),
  };
}

// --- Groups -------------------------------------------------------------------------------------------

export async function listGroups(db: Db, ctx: Ctx) {
  if (!ctx.ready) return { ready: false as const, known: [], named: [] };
  const rows = await db
    .select({ id: factions.id, name: factions.name, kind: factions.kind, state: factions.knownState })
    .from(factions)
    .where(and(eq(factions.campaignId, ctx.campaignId), inArray(factions.knownState, GROUPS_KNOWN)));
  const withStanding = async (r: (typeof rows)[number]) => ({ name: r.name, kind: r.kind, standing: (await standingWith(db, ctx, "faction", r.id))?.score ?? null });
  return {
    ready: true as const,
    known: await Promise.all(byName(rows.filter((r) => r.state === "known")).map(withStanding)),
    named: await Promise.all(byName(rows.filter((r) => r.state === "named")).map(withStanding)),
  };
}

export async function groupView(db: Db, ctx: Ctx, name: string) {
  if (!ctx.ready) return null;
  const [g] = await db
    .select({ id: factions.id, name: factions.name, kind: factions.kind, state: factions.knownState, description: factions.publicDescription, notes: factions.notes })
    .from(factions)
    .where(and(eq(factions.campaignId, ctx.campaignId), sql`lower(${factions.name}) = ${name.trim().toLowerCase()}`, inArray(factions.knownState, GROUPS_KNOWN)));
  if (!g) return null;
  const known = g.state === "known";
  return {
    name: g.name,
    kind: g.kind,
    known,
    description: known ? g.description : null,
    notes: known ? g.notes : null,
    standing: await standingWith(db, ctx, "faction", g.id),
    events: await journalEvents(db, ctx, g.name),
  };
}

export type PeopleList = Awaited<ReturnType<typeof listPeople>>;
export type PersonView = NonNullable<Awaited<ReturnType<typeof personView>>>;
export type PlacesList = Awaited<ReturnType<typeof listPlaces>>;
export type PlaceView = NonNullable<Awaited<ReturnType<typeof placeView>>>;
export type GroupsList = Awaited<ReturnType<typeof listGroups>>;
export type GroupView = NonNullable<Awaited<ReturnType<typeof groupView>>>;

// ---------------------------------------------------------------------------
// The log
// ---------------------------------------------------------------------------

export const LOG_KINDS = ["scene", "discovery", "combat", "rest", "travel", "roll", "note", "retcon"] as const;
const LOG_PAGE = 40;

export async function logView(db: Db, ctx: Ctx, f: { kind?: string; person?: string; place?: string; page?: number }) {
  const page = Math.max(1, Math.min(Math.floor(Number(f.page)) || 1, 500));
  const kind = LOG_KINDS.find((k) => k === f.kind);

  // The filter lists offer only what the character knows, and a filter naming anything else behaves exactly
  // like a name that does not exist: no results, and no hint that it does.
  const [people, places] = ctx.ready
    ? await Promise.all([
        db.select({ name: npcs.name }).from(npcs).where(and(eq(npcs.campaignId, ctx.campaignId), inArray(npcs.knownState, PEOPLE_KNOWN))),
        db.select({ name: locations.name }).from(locations).where(and(eq(locations.campaignId, ctx.campaignId), inArray(locations.knownState, PLACES_KNOWN))),
      ])
    : [[], []];
  const pick = (list: Array<{ name: string }>, wanted?: string) => (wanted ? list.find((x) => x.name.toLowerCase() === wanted.trim().toLowerCase()) : undefined);
  const person = pick(people, f.person);
  const place = pick(places, f.place);
  const unmatched = (!!f.person && !person) || (!!f.place && !place);

  const rows = unmatched
    ? []
    : await db
        .select({ kind: events.kind, day: events.inGameDay, time: events.inGameTime, text: events.text })
        .from(events)
        .where(and(eq(events.campaignId, ctx.campaignId), eq(events.canon, true), kind ? eq(events.kind, kind) : undefined, person ? mentions(person.name) : undefined, place ? mentions(place.name) : undefined))
        .orderBy(desc(events.createdAt))
        .limit(LOG_PAGE + 1)
        .offset((page - 1) * LOG_PAGE);
  const shown = rows.slice(0, LOG_PAGE);

  // Newest day first; within a day, in the order it happened.
  const groups = new Map<string, Array<{ kind: string; time: string | null; text: string }>>();
  for (const e of shown) {
    const heading = e.day !== null ? (describeDay(ctx.cal, e.day)?.long ?? `Day ${e.day}`) : "Earlier";
    if (!groups.has(heading)) groups.set(heading, []);
    groups.get(heading)!.push({ kind: e.kind, time: e.time, text: e.text });
  }
  return {
    groups: [...groups].map(([heading, entries]) => ({ heading, entries: entries.reverse() })),
    page,
    hasOlder: rows.length > LOG_PAGE,
    hasNewer: page > 1,
    filter: { kind: kind ?? null, person: person?.name ?? null, place: place?.name ?? null },
    // True whenever a filter was asked for, even one that matched nothing known, so an unknown name reads like any other.
    filtered: !!kind || !!f.person || !!f.place,
    options: { kinds: [...LOG_KINDS], people: byName(people).map((p) => p.name), places: byName(places).map((p) => p.name) },
  };
}

// ---------------------------------------------------------------------------
// Quests
// ---------------------------------------------------------------------------

export const QUEST_TABS = ["goals", "mysteries", "favours", "finished"] as const;

export async function questsView(db: Db, ctx: Ctx, tabName?: string) {
  const tab = QUEST_TABS.find((t) => t === tabName) ?? "goals";
  const rows = await db
    .select({ q: quests, giver: npcs.name, giverState: npcs.knownState })
    .from(quests)
    .leftJoin(npcs, eq(npcs.id, quests.giverNpcId))
    .where(eq(quests.campaignId, ctx.campaignId))
    .orderBy(quests.createdAt);
  const items = rows.map(({ q, giver, giverState }) => ({
    title: q.title,
    kind: q.kind,
    status: q.status,
    // Only a giver the character knows.
    giver: giver && PEOPLE_KNOWN.includes(giverState ?? "") ? giver : null,
    objective: q.objective,
    reward: q.reward,
    due: q.dueDay !== null ? dateShort(ctx, q.dueDay) : null,
    owed: q.owed,
    notes: q.notes,
  }));
  const active = items.filter((i) => i.status === "active");
  const lists = {
    goals: active.filter((i) => i.kind !== "mystery" && i.kind !== "favour"),
    mysteries: active.filter((i) => i.kind === "mystery"),
    favours: active.filter((i) => i.kind === "favour"),
    finished: items.filter((i) => i.status !== "active"),
  };
  return { tab, items: lists[tab], counts: Object.fromEntries(QUEST_TABS.map((t) => [t, lists[t].length])) as Record<(typeof QUEST_TABS)[number], number> };
}

// ---------------------------------------------------------------------------
// Search
//
// For someone, somewhere or something only heard of, the page hides the long description, so search must not
// match it either: a hit on hidden words would confirm what they say. Those match on name (and role) only.
// ---------------------------------------------------------------------------

const SEARCH_LIMIT = 25;

export async function searchView(db: Db, ctx: Ctx, input?: string) {
  const text = (input ?? "").trim().slice(0, 100);
  const empty = { query: text, ready: ctx.ready, people: [], places: [], groups: [], quests: [], events: [] };
  if (!text) return empty;

  const tq = sql`websearch_to_tsquery('english', ${text})`;
  const like = `%${text.replace(/[\\%_]/g, "\\$&")}%`;

  const [people, places, groups, questRows, eventRows] = await Promise.all([
    ctx.ready
      ? db
          .select({ name: npcs.name, role: npcs.role, state: npcs.knownState })
          .from(npcs)
          .where(
            and(
              eq(npcs.campaignId, ctx.campaignId),
              inArray(npcs.knownState, PEOPLE_KNOWN),
              or(
                ilike(npcs.name, like),
                ilike(npcs.role, like),
                and(eq(npcs.knownState, "met"), sql`${npcs.search} @@ ${tq}`),
                and(eq(npcs.knownState, "heard_of"), sql`to_tsvector('english', ${npcs.name} || ' ' || coalesce(${npcs.role}, '')) @@ ${tq}`),
              ),
            ),
          )
          .orderBy(npcs.name)
          .limit(SEARCH_LIMIT)
      : [],
    ctx.ready
      ? db
          .select({ name: locations.name, kind: locations.kind, state: locations.knownState })
          .from(locations)
          .where(
            and(
              eq(locations.campaignId, ctx.campaignId),
              inArray(locations.knownState, PLACES_KNOWN),
              or(ilike(locations.name, like), and(eq(locations.knownState, "visited"), sql`${locations.search} @@ ${tq}`), and(eq(locations.knownState, "named"), sql`to_tsvector('english', ${locations.name}) @@ ${tq}`)),
            ),
          )
          .orderBy(locations.name)
          .limit(SEARCH_LIMIT)
      : [],
    ctx.ready
      ? db
          .select({ name: factions.name, kind: factions.kind, state: factions.knownState })
          .from(factions)
          .where(
            and(
              eq(factions.campaignId, ctx.campaignId),
              inArray(factions.knownState, GROUPS_KNOWN),
              or(ilike(factions.name, like), and(eq(factions.knownState, "known"), sql`${factions.search} @@ ${tq}`), and(eq(factions.knownState, "named"), sql`to_tsvector('english', ${factions.name}) @@ ${tq}`)),
            ),
          )
          .orderBy(factions.name)
          .limit(SEARCH_LIMIT)
      : [],
    db
      .select({ title: quests.title, kind: quests.kind, status: quests.status })
      .from(quests)
      .where(
        and(
          eq(quests.campaignId, ctx.campaignId),
          or(ilike(quests.title, like), sql`to_tsvector('english', ${quests.title} || ' ' || coalesce(${quests.objective}, '') || ' ' || coalesce(${quests.notes}, '')) @@ ${tq}`),
        ),
      )
      .orderBy(quests.createdAt)
      .limit(SEARCH_LIMIT),
    db
      .select({ kind: events.kind, day: events.inGameDay, time: events.inGameTime, text: events.text })
      .from(events)
      .where(and(eq(events.campaignId, ctx.campaignId), eq(events.canon, true), or(sql`${events.search} @@ ${tq}`, ilike(events.text, like))))
      .orderBy(desc(events.createdAt))
      .limit(SEARCH_LIMIT),
  ]);

  return {
    query: text,
    ready: ctx.ready,
    people: people.map((p) => ({ name: p.name, role: p.role, met: p.state === "met" })),
    places: places.map((p) => ({ name: p.name, kind: p.kind, visited: p.state === "visited" })),
    groups: groups.map((g) => ({ name: g.name, kind: g.kind, known: g.state === "known" })),
    quests: questRows.map((q) => ({ title: q.title, kind: q.kind, status: q.status })),
    events: eventRows.map((e) => ({ kind: e.kind, date: e.day !== null ? dateShort(ctx, e.day) : null, time: e.time, text: e.text })),
  };
}

export type LogView = Awaited<ReturnType<typeof logView>>;
export type QuestsView = Awaited<ReturnType<typeof questsView>>;
export type SearchView = Awaited<ReturnType<typeof searchView>>;
