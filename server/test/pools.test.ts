import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as svc from "../src/campaign/service.js";
import type { Rng } from "../src/campaign/dice.js";
import { CULTURES, TAVERN_ADJECTIVES, TAVERN_NOUNS } from "../src/data/names.js";
import { TABLES } from "../src/data/tables.js";
import { db, pool, sceneFactory, setup } from "./helpers.js";

const { scene, teardown } = sceneFactory();
beforeAll(setup);
afterAll(async () => {
  await teardown();
  await pool.end();
});

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const names = async (userId: string, input: Parameters<typeof svc.suggestNames>[2], rng?: Rng) =>
  ((await svc.suggestNames(db, userId, input, rng)) as { names: string[]; exhausted?: boolean; hint?: string }).names;

describe("shipped data", () => {
  it("has well-formed, non-duplicated name lists", () => {
    for (const [culture, c] of Object.entries(CULTURES)) {
      for (const kind of ["male", "female", "family"] as const) {
        expect(c[kind].length, `${culture} ${kind}`).toBeGreaterThanOrEqual(15);
        expect(new Set(c[kind].map(norm)).size, `${culture} ${kind} has duplicates`).toBe(c[kind].length);
        for (const n of c[kind]) expect(n, `${culture} ${kind}`).toMatch(/^[A-Za-zÀ-ÿ' -]{2,30}$/);
      }
      expect(c.placePrefixes.length * c.placeSuffixes.length).toBeGreaterThanOrEqual(80);
      expect(c.description.length).toBeGreaterThan(10);
    }
    expect(TAVERN_ADJECTIVES.length * TAVERN_NOUNS.length).toBeGreaterThanOrEqual(300);
  });

  it("has useful, non-duplicated random tables", () => {
    for (const [name, t] of Object.entries(TABLES)) {
      expect(name).toMatch(/^[a-z_]+$/);
      expect(t.entries.length, name).toBeGreaterThanOrEqual(6);
      expect(new Set(t.entries.map(norm)).size, `${name} has duplicates`).toBe(t.entries.length);
      expect(t.description.length).toBeGreaterThan(5);
    }
    expect(Object.keys(TABLES)).toEqual(expect.arrayContaining(["road_encounters", "weather_autumn", "tavern_talk", "npc_quirks", "npc_looks"]));
  });
});

describe("suggest_names", () => {
  it("lists the cultures when asked with none, and rejects an unknown one", async () => {
    const s = await scene();
    const list = (await svc.suggestNames(db, s.owner, {})) as { cultures: string[] };
    expect(list.cultures.map((c) => c.split(":")[0])).toEqual(Object.keys(CULTURES));
    await expect(svc.suggestNames(db, s.owner, { culture: "klingon" })).rejects.toThrow(/No culture called "klingon".*norse.*add_names/);
  });

  it("draws the requested kinds from the right lists", async () => {
    const s = await scene();
    const norse = CULTURES.norse!;
    const [m] = await names(s.owner, { culture: "norse", kind: "male", count: 1 });
    expect(norse.male).toContain(m);
    const [f] = await names(s.owner, { culture: "norse", kind: "female", count: 1 });
    expect(norse.female).toContain(f);
    const [fam] = await names(s.owner, { culture: "Norse", kind: "family", count: 1 });
    expect(norse.family).toContain(fam);

    const [place] = await names(s.owner, { culture: "english", kind: "place", count: 1 });
    expect(place).toMatch(/^[A-Z][a-z]+$/);
    expect(CULTURES.english!.placePrefixes.some((p) => place!.startsWith(p))).toBe(true);
    const [inn] = await names(s.owner, { kind: "tavern", count: 1 });
    expect(inn).toMatch(/^The [A-Z][a-z]+ [A-Z][a-z]+$/);

    const people = await names(s.owner, { culture: "english", kind: "person", count: 4 });
    expect(people).toHaveLength(4);
    for (const p of people) {
      const [given, family] = p.split(" ");
      expect([...CULTURES.english!.male, ...CULTURES.english!.female]).toContain(given);
      expect(CULTURES.english!.family).toContain(family);
    }
    const women = await names(s.owner, { culture: "celtic", kind: "person", count: 3, gender: "female" });
    for (const w of women) expect(CULTURES.celtic!.female).toContain(w.split(" ")[0]);
  });

  it("never gives the same name twice in a campaign, and says when a pool runs out", async () => {
    const s = await scene();
    const total = CULTURES.norse!.male.length;
    const seen = new Set<string>();
    for (let i = 0; i < total / 4; i++) for (const n of await names(s.owner, { culture: "norse", kind: "male", count: 4 })) {
      expect(seen.has(n), `${n} repeated`).toBe(false);
      seen.add(n);
    }
    expect(seen.size).toBe(total);
    const out = (await svc.suggestNames(db, s.owner, { culture: "norse", kind: "male", count: 3 })) as { names: string[]; exhausted?: boolean; hint?: string };
    expect(out).toMatchObject({ names: [], exhausted: true });
    expect(out.hint).toContain("add_names");
    // Other kinds and cultures are untouched.
    expect(await names(s.owner, { culture: "norse", kind: "female", count: 1 })).toHaveLength(1);
  });

  it("avoids names already used by NPCs, characters and places", async () => {
    const s = await scene();
    await svc.upsertNpc(db, s.owner, { name: "Arnbjorn Ironbrow" });
    await svc.upsertCharacter(db, s.owner, { name: "Asa Saltbeard" });
    await svc.upsertLocation(db, s.owner, { name: "Ashford" });
    await svc.upsertLocation(db, s.owner, { name: "The Drowned Heron" });

    const males = await names(s.owner, { culture: "norse", kind: "male", count: 10 });
    expect(males).not.toContain("Arnbjorn");
    const females = await names(s.owner, { culture: "norse", kind: "female", count: 10 });
    expect(females).not.toContain("Asa");
    const families = await names(s.owner, { culture: "norse", kind: "family", count: 20 });
    expect(families).not.toContain("Ironbrow");
    expect(families).not.toContain("Saltbeard");
    const allPlaces = new Set<string>();
    for (let i = 0; i < 40; i++) for (const p of await names(s.owner, { culture: "english", kind: "place", count: 10 })) allPlaces.add(p);
    expect(allPlaces.has("Ashford")).toBe(false);
    expect(allPlaces.size).toBeGreaterThan(80);
    const inns = new Set<string>();
    for (let i = 0; i < 50; i++) for (const n of await names(s.owner, { kind: "tavern", count: 10 })) inns.add(n);
    expect(inns.has("The Drowned Heron")).toBe(false);
    expect(inns.size).toBe(TAVERN_ADJECTIVES.length * TAVERN_NOUNS.length - 1);
  });

  it("keeps campaigns separate", async () => {
    const a = await scene();
    const b = await scene();
    const fixed: Rng = () => 0;
    const first = await names(a.owner, { culture: "romance", kind: "male", count: 3 }, fixed);
    expect(await names(b.owner, { culture: "romance", kind: "male", count: 3 }, fixed)).toEqual(first);
    expect(await names(a.owner, { culture: "romance", kind: "male", count: 3 }, fixed)).not.toEqual(first);
  });

  it("draws different results with the real random source", async () => {
    const runs = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const s = await scene();
      runs.add((await names(s.owner, { culture: "english", kind: "person", count: 3 })).join("|"));
    }
    expect(runs.size).toBeGreaterThan(3);
  });

  it("lets a member draw names but not add them", async () => {
    const s = await scene(true);
    expect(await names(s.member!, { culture: "norse", kind: "male", count: 1 })).toHaveLength(1);
    await expect(svc.addNames(db, s.member!, { culture: "norse", kind: "male", names: ["Sven"] })).rejects.toThrow("owner");
  });
});

describe("add_names", () => {
  it("adds to a shipped culture and creates a new one", async () => {
    const s = await scene();
    expect(await svc.addNames(db, s.owner, { culture: "norse", kind: "male", names: ["Sven", " sven ", "Torvald", ""] })).toMatchObject({ culture: "norse", added: 2, total_added_for_campaign: 2 });
    expect(await svc.addNames(db, s.owner, { culture: "norse", kind: "male", names: ["Sven", "Ymir"] })).toMatchObject({ added: 1, total_added_for_campaign: 3 });

    // A new culture works straight away.
    await svc.addNames(db, s.owner, { culture: "Marshfolk", kind: "male", names: ["Reedwick", "Pondle", "Sedge"] });
    await svc.addNames(db, s.owner, { culture: "marshfolk", kind: "family", names: ["of the Mire"] });
    const list = (await svc.suggestNames(db, s.owner, {})) as { cultures: string[] };
    expect(list.cultures.some((c) => c.startsWith("marshfolk:"))).toBe(true);
    const out = (await svc.suggestNames(db, s.owner, { culture: "marshfolk", kind: "person", count: 3, gender: "male" })) as { names: string[]; hint?: string };
    expect(out.names.map((n) => n.split(" ")[0]).sort()).toEqual(["Pondle", "Reedwick", "Sedge"]);
    // Only one family name was added, so only one person gets it, and the DM is told.
    expect(out.names.filter((n) => n.endsWith("of the Mire"))).toHaveLength(1);
    expect(out.hint).toContain("Family names");
  });

  it("serves added place and tavern names as whole names, mixed with shipped ones", async () => {
    const s = await scene();
    await svc.addNames(db, s.owner, { culture: "english", kind: "place", names: ["Little Wetherby"] });
    await svc.addNames(db, s.owner, { culture: "ignored", kind: "tavern", names: ["The Plough and Pigeon"] });
    const seenPlaces = new Set<string>();
    for (let i = 0; i < 30; i++) for (const p of await names(s.owner, { culture: "english", kind: "place", count: 10 })) seenPlaces.add(p);
    expect(seenPlaces.has("Little Wetherby")).toBe(true);
    const seenInns = new Set<string>();
    for (let i = 0; i < 50; i++) for (const p of await names(s.owner, { kind: "tavern", count: 10 })) seenInns.add(p);
    expect(seenInns.has("The Plough and Pigeon")).toBe(true);
  });

  it("works when a culture has no family names, and says so", async () => {
    const s = await scene();
    await svc.addNames(db, s.owner, { culture: "hermits", kind: "female", names: ["Oona", "Pell"] });
    const out = (await svc.suggestNames(db, s.owner, { culture: "hermits", kind: "person", count: 2, gender: "female" })) as { names: string[]; hint?: string };
    expect(out.names.sort()).toEqual(["Oona", "Pell"]);
    expect(out.hint).toContain("Family names");
  });

  it("rejects empty input", async () => {
    const s = await scene();
    await expect(svc.addNames(db, s.owner, { culture: "x", kind: "male", names: [" ", ""] })).rejects.toThrow("at least one name");
  });
});

describe("random tables", () => {
  it("lists the shipped tables and rolls on one", async () => {
    const s = await scene();
    const list = (await svc.rollTable(db, s.owner, {})) as { tables: Array<{ name: string; entries: number; source: string }> };
    expect(list.tables.map((t) => t.name)).toEqual(Object.keys(TABLES));
    expect(list.tables.every((t) => t.source === "shipped")).toBe(true);
    const rolled = (await svc.rollTable(db, s.owner, { table: "ROAD_ENCOUNTERS", count: 3 })) as { table: string; results: string[] };
    expect(rolled.table).toBe("road_encounters");
    expect(new Set(rolled.results).size).toBe(3);
    for (const r of rolled.results) expect(TABLES.road_encounters!.entries).toContain(r);
    await expect(svc.rollTable(db, s.owner, { table: "nope" })).rejects.toThrow(/No table called "nope".*road_encounters.*dm_set_table/);
  });

  it("does not repeat recent results", async () => {
    const s = await scene();
    let previous: string[] = [];
    for (let i = 0; i < 40; i++) {
      const r = ((await svc.rollTable(db, s.owner, { table: "npc_quirks" })) as { results: string[] }).results[0]!;
      expect(previous.slice(-5), `roll ${i} repeated a recent result`).not.toContain(r);
      previous = [...previous, r];
    }
    expect(new Set(previous).size).toBeGreaterThan(10);
  });

  it("makes a campaign table, respects weights, and replaces or extends", async () => {
    const s = await scene();
    expect(await svc.setTable(db, s.owner, { name: "goosewater_marsh", description: "Marsh encounters", entries: ["A heron", { text: "A sinking path", weight: 9 }, "A heron"] })).toEqual({ action: "created", table: "goosewater_marsh", entries: 2 });
    // Weight 9 vs 1: an rng landing in the first nine of ten picks the weighted entry.
    expect(((await svc.rollTable(db, s.owner, { table: "goosewater_marsh" }, () => 4)) as { results: string[] }).results).toEqual(["A sinking path"]);
    expect(((await svc.rollTable(db, s.owner, { table: "goosewater_marsh" }, () => 9)) as { results: string[] }).results).toEqual(["A heron"]);

    await svc.setTable(db, s.owner, { name: "Goosewater_Marsh", entries: ["A bittern"], append: true });
    expect((await svc.rollTable(db, s.owner, {}) as { tables: Array<{ name: string; entries: number }> }).tables.find((t) => t.name === "goosewater_marsh")!.entries).toBe(3);

    // Overriding a shipped table, then extending it.
    expect(await svc.setTable(db, s.owner, { name: "weather_autumn", entries: ["Only ever fog"] })).toMatchObject({ action: "overrode_shipped", entries: 1 });
    const list = (await svc.rollTable(db, s.owner, {})) as { tables: Array<{ name: string; entries: number; source: string }> };
    expect(list.tables.filter((t) => t.name === "weather_autumn")).toEqual([{ name: "weather_autumn", description: "Autumn weather.", entries: 1, source: "custom" }]);
    await svc.setTable(db, s.owner, { name: "weather_winter", entries: ["Blizzard"], append: true });
    expect(((await svc.rollTable(db, s.owner, {})) as { tables: Array<{ name: string; entries: number }> }).tables.find((t) => t.name === "weather_winter")!.entries).toBe(TABLES.weather_winter!.entries.length + 1);
    await expect(svc.setTable(db, s.owner, { name: "empty", entries: ["  "] })).rejects.toThrow("at least one");
  });

  it("is owner only", async () => {
    const s = await scene(true);
    await expect(svc.rollTable(db, s.member!, {})).rejects.toThrow("owner");
    await expect(svc.setTable(db, s.member!, { name: "x", entries: ["y"] })).rejects.toThrow("owner");
  });
});
