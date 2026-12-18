import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { characters, draws, locations, namePools, npcs, randomTables } from "../db/schema.js";
import { CULTURES, TAVERN_ADJECTIVES, TAVERN_NOUNS } from "../data/names.js";
import { TABLES } from "../data/tables.js";
import { resolveCampaign } from "./access.js";
import { defaultRng, type Rng } from "./dice.js";
import { ToolError } from "./errors.js";

/*
 * Variety. The server draws names and table results at random, remembers what it has handed out, and
 * never offers a name twice in a campaign. The randomness comes from outside the DM so its habits
 * (the same few favourite names) stop showing up.
 */

type NameKind = "male" | "female" | "family" | "place" | "tavern";
type SuggestKind = NameKind | "person";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function shuffle<T>(items: T[], rng: Rng): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

function unique(items: string[]): string[] {
  const seen = new Set<string>();
  return items.filter((s) => {
    const k = norm(s);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The shipped starter names for a culture and kind. */
function shipped(culture: string | undefined, kind: NameKind): string[] {
  if (kind === "tavern") return TAVERN_ADJECTIVES.flatMap((a) => TAVERN_NOUNS.map((n) => `The ${a} ${n}`));
  const c = culture ? CULTURES[culture] : undefined;
  if (!c) return [];
  if (kind === "place") return c.placePrefixes.flatMap((p) => c.placeSuffixes.map((s) => cap(p.toLowerCase() + s.toLowerCase())));
  return c[kind];
}

async function customNames(db: Db, campaignId: string, culture: string | undefined, kind: NameKind): Promise<string[]> {
  const rows = await db
    .select({ names: namePools.names })
    .from(namePools)
    .where(and(eq(namePools.campaignId, campaignId), eq(namePools.kind, kind), eq(namePools.culture, culture ?? "any")));
  return rows.flatMap((r) => r.names);
}

async function knownCultures(db: Db, campaignId: string): Promise<Array<{ culture: string; description: string; custom: boolean }>> {
  const custom = await db.select({ culture: namePools.culture }).from(namePools).where(eq(namePools.campaignId, campaignId));
  const names = new Set(Object.keys(CULTURES));
  const list = Object.entries(CULTURES).map(([culture, c]) => ({ culture, description: c.description, custom: false }));
  for (const { culture } of custom) {
    if (culture !== "any" && !names.has(culture)) {
      names.add(culture);
      list.push({ culture, description: "Added by this campaign.", custom: true });
    }
  }
  return list;
}

/** What is already taken in this campaign: people's name parts, place names, and anything already handed out. */
async function takenNames(db: Db, campaignId: string) {
  const [npcRows, charRows, locRows, drawRows] = await Promise.all([
    db.select({ name: npcs.name }).from(npcs).where(eq(npcs.campaignId, campaignId)),
    db.select({ name: characters.name }).from(characters).where(eq(characters.campaignId, campaignId)),
    db.select({ name: locations.name }).from(locations).where(eq(locations.campaignId, campaignId)),
    db.select({ key: draws.key, value: draws.value }).from(draws).where(and(eq(draws.campaignId, campaignId), eq(draws.kind, "name"))),
  ]);
  const people = new Set<string>();
  for (const { name } of [...npcRows, ...charRows]) {
    const n = norm(name);
    people.add(n);
    n.split(" ").forEach((t) => people.add(t));
  }
  const places = new Set(locRows.map((l) => norm(l.name)));
  const issued = new Map<string, Set<string>>();
  for (const d of drawRows) {
    if (!issued.has(d.key)) issued.set(d.key, new Set());
    issued.get(d.key)!.add(d.value);
  }
  return { people, places, issued };
}

type Taken = Awaited<ReturnType<typeof takenNames>>;

function isTaken(candidate: string, key: "given" | "family" | "place" | "tavern", taken: Taken): boolean {
  const n = norm(candidate);
  if (taken.issued.get(key)?.has(n)) return true;
  if (key === "place" || key === "tavern") return taken.places.has(n);
  if (taken.people.has(n)) return true;
  const last = n.split(" ").at(-1)!;
  return key === "family" && n.includes(" ") && taken.people.has(last);
}

export async function suggestNames(
  db: Db,
  userId: string,
  input: { campaign_id?: string; culture?: string; kind?: SuggestKind; count?: number; gender?: "male" | "female" },
  rng: Rng = defaultRng,
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id);
  const cultures = await knownCultures(db, campaign.id);
  const kind: SuggestKind = input.kind ?? "person";
  const culture = input.culture?.trim().toLowerCase();

  if (!culture && kind !== "tavern") {
    return {
      message: "Pass a culture to draw names. Pick the one that suits the region or people.",
      cultures: cultures.map((c) => `${c.culture}: ${c.description}`),
      kinds: ["person (first and family name)", "male", "female", "family", "place", "tavern"],
    };
  }
  if (culture && !cultures.some((c) => c.culture === culture)) {
    throw new ToolError(`No culture called "${culture}". Available: ${cultures.map((c) => c.culture).join(", ")}. Use add_names to create a new one.`);
  }

  const count = Math.min(Math.max(input.count ?? 3, 1), 10);
  const taken = await takenNames(db, campaign.id);
  const pool = async (k: NameKind) => unique([...shipped(culture, k), ...(await customNames(db, campaign.id, k === "tavern" ? undefined : culture, k))]);
  const issue: Array<{ key: string; value: string }> = [];

  const draw = async (k: NameKind, key: "given" | "family" | "place" | "tavern", n: number): Promise<string[]> => {
    const fresh = (await pool(k)).filter((c) => !isTaken(c, key, taken));
    const picked = shuffle(fresh, rng).slice(0, n);
    for (const p of picked) {
      issue.push({ key, value: norm(p) });
      taken.issued.get(key)?.add(norm(p)) ?? taken.issued.set(key, new Set([norm(p)]));
    }
    return picked;
  };

  let names: string[];
  let note: string | undefined;
  if (kind === "person") {
    const genders = Array.from({ length: count }, () => input.gender ?? (rng(2) === 0 ? "male" : "female"));
    const males = await draw("male", "given", genders.filter((g) => g === "male").length);
    const females = await draw("female", "given", genders.filter((g) => g === "female").length);
    const families = await draw("family", "family", count);
    const given = genders.map((g) => (g === "male" ? males.shift() : females.shift())).filter((g): g is string => !!g);
    names = given.map((g, i) => (families[i] ? `${g} ${families[i]}` : g));
    if (families.length < given.length) note = "Family names for this culture are used up, so some names have no family name. Use add_names to add more.";
  } else {
    const key = kind === "male" || kind === "female" ? "given" : kind;
    names = await draw(kind, key, count);
  }

  if (issue.length) {
    await db.insert(draws).values(issue.map((i) => ({ campaignId: campaign.id, kind: "name" as const, key: i.key, value: i.value })));
  }
  const short = names.length < count;
  return {
    ...(culture && { culture }),
    kind,
    names,
    ...(short && { exhausted: true }),
    ...((note || short) && { hint: note ?? "That pool is used up for this campaign. Use add_names to add more, or try another culture." }),
  };
}

export async function addNames(
  db: Db,
  userId: string,
  input: { campaign_id?: string; culture: string; kind: NameKind; names: string[] },
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const culture = input.kind === "tavern" ? "any" : input.culture.trim().toLowerCase();
  if (!culture) throw new ToolError("A culture name is required.");
  const clean = unique(input.names.map((n) => n.trim()).filter((n) => n.length > 0 && n.length <= 60));
  if (clean.length === 0) throw new ToolError("Pass at least one name (up to 60 characters each).");

  const [existing] = await db
    .select()
    .from(namePools)
    .where(and(eq(namePools.campaignId, campaign.id), eq(namePools.culture, culture), eq(namePools.kind, input.kind)));
  const merged = unique([...(existing?.names ?? []), ...clean]);
  if (merged.length > 500) throw new ToolError("A pool can hold at most 500 added names.");
  if (existing) await db.update(namePools).set({ names: merged }).where(eq(namePools.id, existing.id));
  else await db.insert(namePools).values({ campaignId: campaign.id, culture, kind: input.kind, names: merged });
  return { culture, kind: input.kind, added: merged.length - (existing?.names.length ?? 0), total_added_for_campaign: merged.length };
}

// ---------------------------------------------------------------------------
// Random tables (DM-side)
// ---------------------------------------------------------------------------

type Entry = { text: string; weight: number };
type EffectiveTable = { name: string; description: string | null; entries: Entry[]; source: "shipped" | "custom" };

async function effectiveTables(db: Db, campaignId: string): Promise<EffectiveTable[]> {
  const custom = await db.select().from(randomTables).where(eq(randomTables.campaignId, campaignId));
  const customKeys = new Set(custom.map((c) => norm(c.name)));
  const base: EffectiveTable[] = Object.entries(TABLES)
    .filter(([name]) => !customKeys.has(norm(name)))
    .map(([name, t]) => ({ name, description: t.description, entries: t.entries.map((text) => ({ text, weight: 1 })), source: "shipped" as const }));
  return [...base, ...custom.map((c) => ({ name: c.name, description: c.description, entries: c.entries, source: "custom" as const }))];
}

/** Weighted pick of `n` distinct entries. */
function pickWeighted(entries: Entry[], n: number, rng: Rng): Entry[] {
  const pool = [...entries];
  const out: Entry[] = [];
  while (out.length < n && pool.length) {
    const total = pool.reduce((s, e) => s + e.weight, 0);
    let r = rng(total);
    const index = pool.findIndex((e) => (r -= e.weight) < 0);
    out.push(pool.splice(index, 1)[0]!);
  }
  return out;
}

export async function rollTable(db: Db, userId: string, input: { campaign_id?: string; table?: string; count?: number }, rng: Rng = defaultRng) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const tables = await effectiveTables(db, campaign.id);
  if (!input.table) {
    return { tables: tables.map((t) => ({ name: t.name, description: t.description ?? undefined, entries: t.entries.length, source: t.source })) };
  }
  const table = tables.find((t) => norm(t.name) === norm(input.table!));
  if (!table) throw new ToolError(`No table called "${input.table}". Available: ${tables.map((t) => t.name).join(", ")}. Create one with dm_set_table.`);

  // Avoid repeating what came up in the last few rolls of this table.
  const avoid = Math.min(5, Math.floor(table.entries.length / 2));
  const recent = avoid
    ? await db
        .select({ value: draws.value })
        .from(draws)
        .where(and(eq(draws.campaignId, campaign.id), eq(draws.kind, "table"), eq(draws.key, norm(table.name))))
        .orderBy(desc(draws.createdAt))
        .limit(avoid)
    : [];
  const skip = new Set(recent.map((r) => r.value));
  const fresh = table.entries.filter((e) => !skip.has(norm(e.text)));
  const count = Math.min(Math.max(input.count ?? 1, 1), 5, fresh.length || 1);
  const results = pickWeighted(fresh.length ? fresh : table.entries, count, rng);

  await db.insert(draws).values(results.map((r) => ({ campaignId: campaign.id, kind: "table" as const, key: norm(table.name), value: norm(r.text) })));
  return { table: table.name, results: results.map((r) => r.text) };
}

export async function setTable(
  db: Db,
  userId: string,
  input: { campaign_id?: string; name: string; description?: string; entries: Array<string | { text: string; weight?: number }>; append?: boolean },
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const incoming: Entry[] = input.entries
    .map((e) => (typeof e === "string" ? { text: e.trim(), weight: 1 } : { text: e.text.trim(), weight: e.weight ?? 1 }))
    .filter((e) => e.text.length > 0);
  if (incoming.length === 0) throw new ToolError("Pass at least one entry.");

  const tables = await effectiveTables(db, campaign.id);
  const current = tables.find((t) => norm(t.name) === norm(input.name));
  const entries = input.append && current ? [...current.entries, ...incoming] : incoming;
  const seen = new Set<string>();
  const deduped = entries.filter((e) => {
    const k = norm(e.text);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (deduped.length > 200) throw new ToolError("A table can hold at most 200 entries.");

  const [row] = await db.select().from(randomTables).where(and(eq(randomTables.campaignId, campaign.id), eq(randomTables.name, current?.source === "custom" ? current.name : input.name)));
  const description = input.description ?? current?.description ?? null;
  if (row) await db.update(randomTables).set({ entries: deduped, description }).where(eq(randomTables.id, row.id));
  else await db.insert(randomTables).values({ campaignId: campaign.id, name: input.name.trim(), description, entries: deduped });
  return { action: row ? "updated" : current ? "overrode_shipped" : "created", table: row?.name ?? input.name.trim(), entries: deduped.length };
}
