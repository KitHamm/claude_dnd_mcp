import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import * as svc from "../src/campaign/service.js";
import { characters, encounters, events } from "../src/db/schema.js";
import { db, pool, sceneFactory, setup } from "./helpers.js";

const { scene, teardown } = sceneFactory();
beforeAll(setup);
afterAll(async () => {
  await teardown();
  await pool.end();
});

type View = { encounter?: string; round: number; turn?: string; order: Array<Record<string, any>>; concentration_checks?: Array<{ name: string; spell: string; dc: number }>; notices?: string[]; hint?: string };

/** A campaign with Farreikr (24 HP, AC 14) and Corwen (11 HP) on the books. */
async function party(withMember = false) {
  const s = await scene(withMember);
  await svc.upsertCharacter(db, s.owner, { name: "Farreikr", class_name: "Ranger", hp_current: 24, hp_max: 24, armor_class: 14 });
  await svc.upsertCharacter(db, s.owner, { name: "Corwen", is_companion: true, hp_current: 9, hp_max: 11, armor_class: 11 });
  return s;
}
const start = async (owner: string, extra: Partial<Parameters<typeof svc.startEncounter>[2]> = {}) =>
  (await svc.startEncounter(db, owner, {
    name: "Ambush at the ford",
    combatants: [
      { name: "Farreikr", side: "party", initiative: 15 },
      { name: "Corwen", side: "ally", initiative: 8 },
      { name: "Goblin", count: 2, hp: 7, ac: 13, initiative: 12 },
    ],
    ...extra,
  })) as View;
const update = async (owner: string, input: Omit<Parameters<typeof svc.updateEncounter>[2], "campaign_id"> = {}) =>
  (await svc.updateEncounter(db, owner, input)) as View;
const sheetHp = async (campaign: string, name: string) => (await db.select().from(characters).where(and(eq(characters.campaignId, campaign), eq(characters.name, name))))[0]!.hpCurrent;

describe("starting a fight", () => {
  it("sorts by initiative, numbers groups, and takes the party's HP and AC from their sheets", async () => {
    const s = await party();
    const v = await start(s.owner);
    expect(v).toMatchObject({ encounter: "Ambush at the ford", round: 1, turn: "Farreikr" });
    expect(v.order.map((c) => c.name)).toEqual(["Farreikr", "Goblin 1", "Goblin 2", "Corwen"]);
    expect(v.order[0]).toMatchObject({ side: "party", init: 15, hp: "24/24", ac: 14 });
    expect(v.order[3]).toMatchObject({ side: "ally", hp: "9/11", ac: 11 });
    expect(v.order[1]).toMatchObject({ side: "enemy", hp: "7/7", ac: 13, init: 12 });
    expect(v.hint).toBeUndefined();
  });

  it("allows unset initiative, says who is missing, and re-sorts when it arrives", async () => {
    const s = await party();
    const v = await start(s.owner, { combatants: [{ name: "Farreikr", side: "party", initiative: 10 }, { name: "Wolf", hp: 11, ac: 13 }] });
    expect(v.order.map((c) => c.name)).toEqual(["Farreikr", "Wolf"]);
    expect(v.hint).toContain("Wolf");
    const u = await update(s.owner, { changes: [{ name: "Wolf", initiative: 17 }] });
    expect(u.order.map((c) => c.name)).toEqual(["Wolf", "Farreikr"]);
    expect(u.turn).toBe("Farreikr"); // the turn holder is unchanged by the re-sort
    expect(u.hint).toBeUndefined();
  });

  it("refuses bad setups and a second fight", async () => {
    const s = await party();
    await expect(svc.startEncounter(db, s.owner, { combatants: [{ name: "Lone wolf" }] })).rejects.toThrow("at least two");
    await expect(svc.startEncounter(db, s.owner, { combatants: [{ name: "Orc" }, { name: "orc" }] })).rejects.toThrow('already a combatant called "orc"');
    await start(s.owner);
    await expect(start(s.owner)).rejects.toThrow("already in progress");
  });

  it("lets the database itself refuse a second active fight", async () => {
    const s = await party();
    await start(s.owner);
    await expect(db.insert(encounters).values({ campaignId: s.campaign, combatants: [] })).rejects.toThrow();
  });

  it("copes with two fights started at the same moment", async () => {
    const s = await party();
    const results = await Promise.allSettled([start(s.owner), start(s.owner)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.message).toContain("already in progress");
  });
});

describe("running a fight", () => {
  it("applies damage and healing within bounds, and keeps party sheets in step", async () => {
    const s = await party();
    await start(s.owner);
    let v = await update(s.owner, { changes: [{ name: "Farreikr", damage: 9 }, { name: "goblin 1", damage: 4 }, { name: "Corwen", heal: 50 }] });
    expect(v.order.find((c) => c.name === "Farreikr")).toMatchObject({ hp: "15/24" });
    expect(v.order.find((c) => c.name === "Goblin 1")).toMatchObject({ hp: "3/7" });
    expect(v.order.find((c) => c.name === "Corwen")).toMatchObject({ hp: "11/11" }); // healing stops at max
    expect(await sheetHp(s.campaign, "Farreikr")).toBe(15);
    expect(await sheetHp(s.campaign, "Corwen")).toBe(11);

    v = await update(s.owner, { changes: [{ name: "Goblin 1", damage: 99 }, { name: "Farreikr", heal: 3 }] });
    const gob = v.order.find((c) => c.name === "Goblin 1")!;
    expect(gob).toMatchObject({ hp: "0/7", down: true });
    expect(await sheetHp(s.campaign, "Farreikr")).toBe(18);
    await expect(update(s.owner, { changes: [{ name: "Goblin 1", damage: 1 }] })).resolves.toBeDefined(); // already at 0: stays 0
    // Healing a downed creature brings it back up.
    expect((await update(s.owner, { changes: [{ name: "Goblin 1", heal: 2 }] })).order.find((c) => c.name === "Goblin 1")).toMatchObject({ hp: "2/7" });
    expect((await update(s.owner, { changes: [{ name: "Goblin 1", heal: 0 }] })).order.find((c) => c.name === "Goblin 1")).not.toHaveProperty("down");
  });

  it("moves through turns and rounds, skipping downed enemies but not downed friends", async () => {
    const s = await party();
    await start(s.owner);
    expect((await update(s.owner, { next_turn: true })).turn).toBe("Goblin 1");
    const v = await update(s.owner, { changes: [{ name: "Goblin 2", damage: 99 }], next_turn: true });
    expect(v.turn).toBe("Corwen"); // Goblin 2 is down, so skipped
    expect(v.round).toBe(1);
    const wrapped = await update(s.owner, { next_turn: true });
    expect(wrapped).toMatchObject({ turn: "Farreikr", round: 2 });

    // A downed party member still takes turns (death saves).
    await update(s.owner, { changes: [{ name: "Corwen", damage: 99 }] });
    await update(s.owner, { next_turn: true }); // to Goblin 1
    expect((await update(s.owner, { next_turn: true })).turn).toBe("Corwen");
  });

  it("suggests ending when every enemy is down", async () => {
    const s = await party();
    await start(s.owner);
    const v = await update(s.owner, { changes: [{ name: "Goblin 1", damage: 99 }, { name: "Goblin 2", damage: 99 }], next_turn: true });
    expect(v.notices?.join(" ")).toContain("Every enemy is down");
    // It fires without moving the turn too, and on a plain read of the state.
    const s2 = await party();
    await start(s2.owner);
    expect((await update(s2.owner, { changes: [{ name: "Goblin 1", damage: 99 }] })).notices).toBeUndefined();
    expect((await update(s2.owner, { changes: [{ name: "Goblin 2", damage: 99 }] })).notices?.join(" ")).toContain("Every enemy is down");
    expect((await update(s2.owner, {})).notices?.join(" ")).toContain("Every enemy is down");
  });

  it("gives concentration check DCs and drops concentration when someone goes down", async () => {
    const s = await party();
    await start(s.owner, {
      combatants: [
        { name: "Farreikr", side: "party", initiative: 15 },
        { name: "Hedge-witch", hp: 30, ac: 12, initiative: 10, concentration: "Hold Person" },
      ],
    });
    let v = await update(s.owner, { changes: [{ name: "Hedge-witch", damage: 8 }] });
    expect(v.concentration_checks).toEqual([{ name: "Hedge-witch", spell: "Hold Person", dc: 10 }]);
    v = await update(s.owner, { changes: [{ name: "Hedge-witch", damage: 14 }] });
    expect(v.concentration_checks).toEqual([{ name: "Hedge-witch", spell: "Hold Person", dc: 10 }]);
    v = await update(s.owner, { changes: [{ name: "Hedge-witch", damage: 4, concentration: "Hold Person" }, { name: "Farreikr", damage: 0 }] });
    expect(v.concentration_checks?.[0]!.dc).toBe(10);
    // Damage of 30 or more is DC 15.
    await update(s.owner, { changes: [{ name: "Hedge-witch", set_hp: 100, set_hp_max: 100 }] });
    expect((await update(s.owner, { changes: [{ name: "Hedge-witch", damage: 30 }] })).concentration_checks![0]!.dc).toBe(15);
    // Going down ends concentration, with no check.
    v = await update(s.owner, { changes: [{ name: "Hedge-witch", damage: 999 }] });
    expect(v.concentration_checks).toBeUndefined();
    expect(v.notices?.join(" ")).toContain("concentration on Hold Person ends");
    expect(v.order.find((c) => c.name === "Hedge-witch")).not.toHaveProperty("concentration");
  });

  it("tracks conditions without duplicates, and flags a party member at zero", async () => {
    const s = await party();
    await start(s.owner);
    let v = await update(s.owner, { changes: [{ name: "Farreikr", add_conditions: ["Prone", "poisoned"] }, { name: "Goblin 1", add_conditions: ["frightened"] }] });
    expect(v.order[0]!.conditions).toEqual(["Prone", "poisoned"]);
    v = await update(s.owner, { changes: [{ name: "Farreikr", add_conditions: ["prone"], remove_conditions: ["POISONED"] }] });
    expect(v.order[0]!.conditions).toEqual(["Prone"]);
    v = await update(s.owner, { changes: [{ name: "Farreikr", damage: 99, notes: "dying: 0 successes" }] });
    expect(v.notices?.join(" ")).toContain("Farreikr is at 0 HP");
    expect(await sheetHp(s.campaign, "Farreikr")).toBe(0);
  });

  it("adds reinforcements, removes fleeing combatants, and keeps the turn", async () => {
    const s = await party();
    await start(s.owner);
    await update(s.owner, { next_turn: true }); // Goblin 1
    const v = await update(s.owner, { add: [{ name: "Hobgoblin captain", hp: 39, ac: 17, initiative: 18 }], remove: ["Goblin 2"] });
    expect(v.order.map((c) => c.name)).toEqual(["Hobgoblin captain", "Farreikr", "Goblin 1", "Corwen"]);
    expect(v.turn).toBe("Goblin 1");
    await expect(update(s.owner, { remove: ["Nobody"] })).rejects.toThrow("No combatant");
  });

  it("explains unknown names and untracked HP", async () => {
    const s = await party();
    await start(s.owner, { combatants: [{ name: "Farreikr", side: "party", initiative: 5 }, { name: "Ghost", initiative: 1 }] });
    await expect(update(s.owner, { changes: [{ name: "Farreiker", damage: 1 }] })).rejects.toThrow(/No combatant called "Farreiker".*Similar: Farreikr/);
    await expect(update(s.owner, { changes: [{ name: "Ghost", damage: 3 }] })).rejects.toThrow("no HP tracked");
    const v = await update(s.owner, { changes: [{ name: "Ghost", set_hp: 5 }, { name: "Ghost", damage: 2 }] });
    expect(v.order.find((c) => c.name === "Ghost")).toMatchObject({ hp: "3" });
  });

  it("returns the current state when called with nothing, and errors when there is no fight", async () => {
    const s = await party();
    await expect(update(s.owner, {})).rejects.toThrow("no fight in progress");
    const started = await start(s.owner);
    const again = await update(s.owner, {});
    expect(again.order).toEqual(started.order);
    expect(again).toMatchObject({ round: 1, turn: "Farreikr" });
  });
});

describe("ending a fight", () => {
  it("saves HP, writes a public combat entry, and allows another fight", async () => {
    const s = await party();
    await start(s.owner, { combatants: [{ name: "Farreikr", side: "party", initiative: 15 }, { name: "Corwen", side: "ally", initiative: 8 }, { name: "Goblin", count: 2, hp: 7, ac: 13, initiative: 12, notes: "QUOKKA7 flees below 3 HP" }] });
    await update(s.owner, { changes: [{ name: "Goblin 1", damage: 9 }, { name: "Goblin 2", damage: 9 }, { name: "Farreikr", damage: 6 }], next_turn: true });
    await update(s.owner, { next_turn: true });
    await update(s.owner, { next_turn: true });
    await update(s.owner, { next_turn: true });

    const end = await svc.endEncounter(db, s.owner, { outcome: "The goblins are routed." });
    expect(end).toMatchObject({ ok: true, rounds: 3, defeated: ["Goblin 1", "Goblin 2"], party: "Farreikr 18/24 HP, Corwen 9/11 HP" });
    expect(await sheetHp(s.campaign, "Farreikr")).toBe(18);

    const [entry] = await db.select().from(events).where(and(eq(events.campaignId, s.campaign), eq(events.kind, "combat")));
    expect(entry!.text).toBe("Ambush at the ford ended after 3 rounds: The goblins are routed. Defeated: Goblin 1, Goblin 2. Party: Farreikr 18/24 HP, Corwen 9/11 HP.");
    expect(entry!.refs).toEqual({ characters: ["Farreikr", "Corwen"] });
    expect(entry!.text).not.toMatch(/QUOKKA7|\bAC\b|\bhp_max\b/);

    await expect(svc.endEncounter(db, s.owner, { outcome: "again" })).rejects.toThrow("no fight in progress");
    await expect(update(s.owner, {})).rejects.toThrow("no fight in progress");
    expect(await start(s.owner)).toMatchObject({ round: 1 }); // a new fight can begin
    // The linked event shows when Farreikr is looked up.
    expect(((await svc.getCharacter(db, s.owner, { name: "Farreikr" })) as { recent_events: Array<{ text: string }> }).recent_events.at(-1)!.text).toContain("Ambush at the ford ended");
  });

  it("works for a fight with no name and a single round", async () => {
    const s = await party();
    await start(s.owner, { name: undefined });
    await svc.endEncounter(db, s.owner, { outcome: "They fled." });
    const [entry] = await db.select().from(events).where(and(eq(events.campaignId, s.campaign), eq(events.kind, "combat")));
    expect(entry!.text).toMatch(/^Fight ended after 1 round: They fled\./);
  });
});

describe("resuming after a dropped chat", () => {
  it("tells the briefing a fight is on, without enemy details, and steers the DM to the tracker", async () => {
    const s = await party(true);
    await svc.updateCampaign(db, s.owner, { status: "active" });
    await svc.setSecret(db, s.owner, { title: "Plot", text: "x" });
    await start(s.owner, { combatants: [{ name: "Farreikr", side: "party", initiative: 15 }, { name: "Hobgoblin", hp: 39, ac: 17, initiative: 10, notes: "QUOKKA7 retreats at half" }] });
    await update(s.owner, { changes: [{ name: "Hobgoblin", damage: 12 }], next_turn: true });

    const briefing = await svc.sessionStart(db, s.owner, {});
    expect(briefing.encounter).toEqual({ in_progress: true, name: "Ambush at the ford", round: 1 });
    expect(briefing.next_step).toContain("A FIGHT IS IN PROGRESS");
    expect(briefing.next_step).toContain("dm_update_encounter");
    // Specific strings only: the briefing contains random ids, so a short token like "39" would match by chance.
    for (const detail of ["QUOKKA7", "Hobgoblin", "27/39", "retreats at half", "combatants", "hp_max"]) expect(JSON.stringify(briefing), detail).not.toContain(detail);
    expect(Object.keys(briefing.encounter!).sort()).toEqual(["in_progress", "name", "round"]);

    // The state is all still there for the new chat.
    expect(await update(s.owner, {})).toMatchObject({ round: 1, turn: "Hobgoblin" });
    // A member sees that a fight is on but is not told to run it.
    const member = await svc.sessionStart(db, s.member!, {});
    expect(member.encounter).toMatchObject({ in_progress: true });
    expect(member.next_step).not.toContain("FIGHT");
    await svc.endEncounter(db, s.owner, { outcome: "Done." });
    expect(await svc.sessionStart(db, s.owner, {})).not.toHaveProperty("encounter");
  });

  it("is owner only, and enemy details never reach an ordinary tool", async () => {
    const s = await party(true);
    await start(s.owner, { combatants: [{ name: "Farreikr", side: "party", initiative: 15 }, { name: "Marsh-thing", hp: 44, ac: 15, initiative: 10, notes: "QUOKKA7 weak to fire" }] });
    await expect(svc.startEncounter(db, s.member!, { combatants: [{ name: "a" }, { name: "b" }] })).rejects.toThrow("owner");
    await expect(svc.updateEncounter(db, s.member!, {})).rejects.toThrow("owner");
    await expect(svc.endEncounter(db, s.member!, { outcome: "x" })).rejects.toThrow("owner");
    for (const out of [await svc.sessionStart(db, s.owner, {}), await svc.searchCanon(db, s.owner, { query: "QUOKKA7" }), await svc.searchCanon(db, s.owner, { query: "marsh" }), await svc.getCharacter(db, s.owner, {})]) {
      expect(JSON.stringify(out)).not.toContain("QUOKKA7");
    }
  });
});
