import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { ensurePlayer } from "../src/campaign/access.js";
import * as svc from "../src/campaign/service.js";
import { campaignMembers, campaigns, events } from "../src/db/schema.js";
import { cleanup, db, makeUser, pool, setup } from "./helpers.js";

const userIds: string[] = [];
const campaignIds: string[] = [];

/** A user with a campaign. `member` is a second user who can play but does not own it. */
async function scene(withMember = false) {
  const { user } = await makeUser();
  userIds.push(user.id);
  const c = await svc.createCampaign(db, user.id, { name: "World Test" });
  campaignIds.push(c.campaign_id);
  let member: string | undefined;
  if (withMember) {
    const { user: m } = await makeUser();
    userIds.push(m.id);
    const player = await ensurePlayer(db, m.id);
    await db.insert(campaignMembers).values({ campaignId: c.campaign_id, playerId: player.id, role: "player" });
    member = m.id;
  }
  return { owner: user.id, member, campaign: c.campaign_id };
}

beforeAll(setup);
afterAll(async () => {
  if (campaignIds.length) await db.delete(campaigns).where(inArray(campaigns.id, campaignIds));
  await cleanup(userIds);
  await pool.end();
});

describe("NPCs", () => {
  it("creates and partially updates an NPC", async () => {
    const { owner } = await scene();
    expect(await svc.upsertNpc(db, owner, { name: "Gunna", role: "net-mender", public_description: "Old, sharp-eyed, smells of tar." })).toMatchObject({ action: "created", name: "Gunna" });
    expect(await svc.upsertNpc(db, owner, { name: "gunna", known_state: "met" })).toMatchObject({ action: "updated", name: "Gunna" });
    expect(await svc.getNpc(db, owner, { name: "Gunna" })).toMatchObject({ name: "Gunna", role: "net-mender", status: "alive", known_state: "met", description: "Old, sharp-eyed, smells of tar." });
  });

  it("refuses an empty update and reports unknown NPCs with close names", async () => {
    const { owner } = await scene();
    await svc.upsertNpc(db, owner, { name: "Corwen", role: "guide" });
    await expect(svc.upsertNpc(db, owner, { name: "Corwen" })).rejects.toThrow("Nothing to update");
    await expect(svc.getNpc(db, owner, { name: "Corwan" })).rejects.toThrow(/No NPC called "Corwan".*Similar: Corwen/);
    await expect(svc.getNpc(db, owner, { name: "Nobody" })).rejects.toThrow('No NPC called "Nobody".');
  });

  it("stops near-duplicates unless confirmed, but treats case and punctuation as the same name", async () => {
    const { owner } = await scene();
    await svc.upsertNpc(db, owner, { name: "Corwen", role: "road watcher" });
    const blocked = (await svc.upsertNpc(db, owner, { name: "Corwin", role: "someone else" })) as { action: string; similar: Array<{ name: string }>; hint: string };
    expect(blocked.action).toBe("not_saved");
    expect(blocked.similar.map((s) => s.name)).toEqual(["Corwen"]);
    expect(blocked.hint).toContain("confirm_new");
    await expect(svc.getNpc(db, owner, { name: "Corwin" })).rejects.toThrow(); // nothing was created

    expect(await svc.upsertNpc(db, owner, { name: "Corwin", role: "someone else", confirm_new: true })).toMatchObject({ action: "created" });
    // Containment counts as similar too.
    await svc.upsertNpc(db, owner, { name: "Gunna the net-mender" });
    expect(await svc.upsertNpc(db, owner, { name: "Gunna" })).toMatchObject({ action: "not_saved" });
    // Same name, different case and punctuation, is the same person.
    await svc.upsertNpc(db, owner, { name: "Mother Aldreth" });
    expect(await svc.upsertNpc(db, owner, { name: "mother-aldreth", known_state: "met" })).toMatchObject({ action: "updated", name: "Mother Aldreth" });
  });

  it("renames, and refuses a rename onto an existing name", async () => {
    const { owner } = await scene();
    await svc.upsertNpc(db, owner, { name: "Hale" });
    await svc.upsertNpc(db, owner, { name: "Tobin" });
    expect(await svc.upsertNpc(db, owner, { name: "Hale", new_name: "Brother Hale" })).toMatchObject({ name: "Brother Hale" });
    await expect(svc.upsertNpc(db, owner, { name: "Tobin", new_name: "brother hale" })).rejects.toThrow("already called");
  });

  it("copes with two simultaneous saves of the same new NPC", async () => {
    const { owner } = await scene();
    const results = (await Promise.all([
      svc.upsertNpc(db, owner, { name: "Racer", role: "a" }),
      svc.upsertNpc(db, owner, { name: "Racer", role: "b" }),
    ])) as Array<{ action: string }>;
    expect(results.map((r) => r.action).sort()).toEqual(["created", "updated"]);
  });

  it("copes with two simultaneous saves of the same new place and character", async () => {
    const { owner } = await scene();
    const places = (await Promise.all([
      svc.upsertLocation(db, owner, { name: "Door", kind: "poi" }),
      svc.upsertLocation(db, owner, { name: "Door", kind: "town" }),
    ])) as Array<{ action: string }>;
    expect(places.map((r) => r.action).sort()).toEqual(["created", "updated"]);
    const people = (await Promise.all([
      svc.upsertCharacter(db, owner, { name: "Twin", level: 1 }),
      svc.upsertCharacter(db, owner, { name: "Twin", level: 2 }),
    ])) as Array<{ action: string }>;
    expect(people.map((r) => r.action).sort()).toEqual(["created", "updated"]);
  });

  it("only lets the owner write NPCs, while members can read them", async () => {
    const { owner, member } = await scene(true);
    await svc.upsertNpc(db, owner, { name: "Hale", public_description: "Soft-voiced." });
    await expect(svc.upsertNpc(db, member!, { name: "Hale", known_state: "met" })).rejects.toThrow("owner");
    expect(await svc.getNpc(db, member!, { name: "Hale" })).toMatchObject({ description: "Soft-voiced." });
  });
});

describe("locations", () => {
  it("links NPCs and places by name and reports who is where", async () => {
    const { owner } = await scene();
    await svc.upsertLocation(db, owner, { name: "Thornquay", kind: "town", public_description: "A fishing village of grey slate roofs.", known_state: "visited" });
    await svc.upsertLocation(db, owner, { name: "Gannet's Rest", kind: "building", parent: "Thornquay", public_description: "The alehouse." });
    await svc.upsertNpc(db, owner, { name: "Gunna", role: "net-mender", location: "Thornquay" });
    await svc.upsertNpc(db, owner, { name: "Edric", role: "sexton", location: "thornquay" });

    const town = (await svc.getLocation(db, owner, { name: "Thornquay" })) as Record<string, unknown>;
    expect(town).toMatchObject({ kind: "town", known_state: "visited", contains: ["Gannet's Rest"] });
    expect((town.npcs_here as Array<{ name: string }>).map((n) => n.name).sort()).toEqual(["Edric", "Gunna"]);
    expect(await svc.getLocation(db, owner, { name: "Gannet's Rest" })).toMatchObject({ inside: "Thornquay" });
    expect(await svc.getNpc(db, owner, { name: "Gunna" })).toMatchObject({ location: "Thornquay" });
  });

  it("guards against unknown or self-referencing places, and lets NPCs travel", async () => {
    const { owner } = await scene();
    await svc.upsertLocation(db, owner, { name: "Marrow Cross" });
    await svc.upsertNpc(db, owner, { name: "Wat" });
    await expect(svc.upsertNpc(db, owner, { name: "Wat", location: "Marow Cross" })).rejects.toThrow(/does not exist.*Similar: Marrow Cross.*upsert_location/);
    await expect(svc.upsertLocation(db, owner, { name: "Marrow Cross", parent: "Marrow Cross" })).rejects.toThrow("inside itself");
    await svc.upsertNpc(db, owner, { name: "Wat", location: "Marrow Cross" });
    await svc.upsertNpc(db, owner, { name: "Wat", location: null });
    expect(await svc.getNpc(db, owner, { name: "Wat" })).not.toHaveProperty("location");
  });

  it("stops near-duplicate places", async () => {
    const { owner } = await scene();
    await svc.upsertLocation(db, owner, { name: "The Salt House", public_description: "A bricked-up building." });
    expect(await svc.upsertLocation(db, owner, { name: "Salt House" })).toMatchObject({ action: "not_saved" });
  });
});

describe("search_canon over everything", () => {
  it("finds NPCs, locations, characters and events", async () => {
    const { owner } = await scene();
    await svc.upsertNpc(db, owner, { name: "Gunna", role: "net-mender", public_description: "Mends nets by the harbour." });
    await svc.upsertLocation(db, owner, { name: "Thornquay", public_description: "A harbour village." });
    await svc.upsertCharacter(db, owner, { name: "Farreikr", class_name: "Ranger", backstory: "A homesteader who hunts near the harbour." });
    await svc.logEvent(db, owner, { kind: "scene", text: "Farreikr walks down to the harbour at dawn." });

    const { matches } = await svc.searchCanon(db, owner, { query: "harbour" });
    expect(matches.map((m) => m.type)).toEqual(["npc", "location", "character", "event"]);
    expect(matches[0]).toMatchObject({ name: "Gunna", role: "net-mender" });
    expect(String(matches[3]!.id)).toHaveLength(8);
  });
});

describe("retcon_event", () => {
  it("replaces a wrong event with a correction in recaps and search", async () => {
    const { owner } = await scene();
    await svc.logEvent(db, owner, { kind: "scene", text: "Gunna gave Farreikr a silver key." });
    const start = await svc.sessionStart(db, owner, {});
    const wrong = start.recent_events.find((e) => e.text.includes("silver key"))!;
    expect(wrong.id).toHaveLength(8);

    expect(await svc.retconEvent(db, owner, { event_id: wrong.id, correction: "Gunna gave Farreikr a rusted IRON key, not silver." })).toEqual({ ok: true, retconned: wrong.id });

    const after = await svc.sessionStart(db, owner, {});
    const texts = after.recent_events.map((e) => e.text);
    expect(texts).not.toContain("Gunna gave Farreikr a silver key.");
    expect(texts).toContain("Gunna gave Farreikr a rusted IRON key, not silver.");
    expect(after.recent_events.at(-1)!.kind).toBe("retcon");
    const found = await svc.searchCanon(db, owner, { query: "key" });
    expect(found.matches).toHaveLength(1);
    expect(found.matches[0]).toMatchObject({ kind: "retcon" });
  });

  it("rejects unknown, ambiguous and non-owner requests", async () => {
    const { owner, member } = await scene(true);
    await svc.logEvent(db, owner, { kind: "scene", text: "One." });
    const id = (await svc.sessionStart(db, owner, {})).recent_events[0]!.id;
    await expect(svc.retconEvent(db, owner, { event_id: "ffffffff", correction: "x" })).rejects.toThrow("No event with id");
    await expect(svc.retconEvent(db, owner, { event_id: "-", correction: "x" })).rejects.toThrow(/No event|several/);
    await expect(svc.retconEvent(db, member!, { event_id: id, correction: "x" })).rejects.toThrow("owner");
  });
});

describe("characters", () => {
  it("creates a sheet, shows it, and keeps it current", async () => {
    const { owner } = await scene();
    await svc.upsertCharacter(db, owner, {
      name: "Farreikr", class_name: "Ranger", level: 1, race: "Human", hp_current: 12, hp_max: 12, armor_class: 14, speed: 30,
      abilities: { str: 15, dex: 16, con: 14 }, proficiencies: { saves: ["STR", "DEX"] },
      inventory_add: [{ name: "Longbow" }, { name: "Arrows", qty: 20 }], resources: { gold: 6, spell_slots: "0/0" },
    });
    expect(await svc.getCharacter(db, owner, {})).toMatchObject({
      name: "Farreikr", class: "Ranger", hp: "12/12", ac: 14, abilities: { str: 15, dex: 16, con: 14 },
      inventory: [{ name: "Longbow", qty: 1 }, { name: "Arrows", qty: 20 }], resources: { gold: 6, spell_slots: "0/0" },
    });

    await svc.upsertCharacter(db, owner, {
      name: "farreikr", level: 2, hp_max: 24, hp_current: 20, abilities: { wis: 13 },
      inventory_add: [{ name: "arrows", qty: 5 }, { name: "Seal fragment", notes: "bird in flight" }],
      inventory_remove: [{ name: "Longbow" }],
      resources: { gold: 3, spell_slots: null, conditions: ["poisoned"] },
    });
    const sheet = (await svc.getCharacter(db, owner, { name: "Farreikr" })) as Record<string, unknown>;
    expect(sheet).toMatchObject({ level: 2, hp: "20/24", abilities: { str: 15, dex: 16, con: 14, wis: 13 } });
    expect(sheet.inventory).toEqual([{ name: "Arrows", qty: 25 }, { name: "Seal fragment", qty: 1, notes: "bird in flight" }]);
    expect(sheet.resources).toEqual({ gold: 3, conditions: ["poisoned"] });

    await svc.upsertCharacter(db, owner, { name: "Farreikr", inventory_remove: [{ name: "Arrows", qty: 10 }] });
    expect(((await svc.getCharacter(db, owner, {})) as { inventory: unknown[] }).inventory[0]).toEqual({ name: "Arrows", qty: 15 });
    await expect(svc.upsertCharacter(db, owner, { name: "Farreikr", inventory_remove: [{ name: "Dragon egg" }] })).rejects.toThrow("no \"Dragon egg\"");
  });

  it("shows party status in the session briefing", async () => {
    const { owner } = await scene();
    await svc.upsertCharacter(db, owner, { name: "Farreikr", class_name: "Ranger", hp_current: 24, hp_max: 24, armor_class: 14 });
    await svc.upsertCharacter(db, owner, { name: "Corwen", is_companion: true, hp_current: 9, hp_max: 11 });
    const start = await svc.sessionStart(db, owner, {});
    expect(start.characters).toEqual([
      expect.objectContaining({ name: "Farreikr", class: "Ranger", hp: "24/24", ac: 14 }),
      expect.objectContaining({ name: "Corwen", companion: true, hp: "9/11" }),
    ]);
  });

  it("explains when there is no character yet, and guards similar names", async () => {
    const { owner } = await scene();
    await expect(svc.getCharacter(db, owner, {})).rejects.toThrow("build_character");
    await svc.upsertCharacter(db, owner, { name: "Brynja", class_name: "Weaver" });
    expect(await svc.upsertCharacter(db, owner, { name: "Brynjar" })).toMatchObject({ action: "not_saved" });
    expect(await svc.upsertCharacter(db, owner, { name: "Brynja", new_name: "Saelin" })).toMatchObject({ name: "Saelin" });
  });

  it("limits what a non-owner member can change", async () => {
    const { owner, member } = await scene(true);
    await svc.upsertCharacter(db, owner, { name: "Corwen", is_companion: true, hp_max: 11 });
    await svc.upsertCharacter(db, member!, { name: "Pell", class_name: "Warden" });
    // Own character: fine. Companion or someone else's: not.
    await svc.upsertCharacter(db, member!, { name: "Pell", level: 2 });
    await expect(svc.upsertCharacter(db, member!, { name: "Corwen", hp_max: 99 })).rejects.toThrow("your own");
    await expect(svc.upsertCharacter(db, member!, { name: "Squire", is_companion: true })).rejects.toThrow("owner");
    await svc.upsertCharacter(db, owner, { name: "Pell", hp_max: 30 }); // the owner can edit anyone
    expect(await svc.getCharacter(db, member!, {})).toMatchObject({ name: "Pell", level: 2, hp: "30/30" });
  });
});

describe("notes and linked events", () => {
  it("keeps current-state notes on NPCs and places, searchable, and clears them", async () => {
    const { owner } = await scene();
    await svc.upsertNpc(db, owner, { name: "Corwen", role: "guide", public_description: "Lean, grey-stubbled." });
    await svc.upsertLocation(db, owner, { name: "Gannet's Rest", kind: "building" });

    await svc.upsertNpc(db, owner, { name: "Corwen", notes: "Wearing a borrowed dress and a feather boa since Day 12." });
    await svc.upsertLocation(db, owner, { name: "Gannet's Rest", notes: "Flooded and closed." });
    expect(await svc.getNpc(db, owner, { name: "Corwen" })).toMatchObject({ role: "guide", notes: "Wearing a borrowed dress and a feather boa since Day 12." });
    expect(await svc.getLocation(db, owner, { name: "Gannet's Rest" })).toMatchObject({ notes: "Flooded and closed." });

    const hits = (await svc.searchCanon(db, owner, { query: "feather boa" })).matches;
    expect(hits).toEqual([expect.objectContaining({ type: "npc", name: "Corwen", notes: expect.stringContaining("feather boa") })]);
    expect((await svc.searchCanon(db, owner, { query: "flooded" })).matches[0]).toMatchObject({ type: "location", name: "Gannet's Rest" });

    // Notes replace, other fields are untouched, and an empty string clears.
    await svc.upsertNpc(db, owner, { name: "Corwen", notes: "Back in his own clothes." });
    expect(await svc.getNpc(db, owner, { name: "Corwen" })).toMatchObject({ notes: "Back in his own clothes.", description: "Lean, grey-stubbled." });
    await svc.upsertNpc(db, owner, { name: "Corwen", notes: "  " });
    expect(await svc.getNpc(db, owner, { name: "Corwen" })).not.toHaveProperty("notes");
    expect((await svc.searchCanon(db, owner, { query: "feather boa" })).matches).toEqual([]);
  });

  it("shows the latest linked events for an NPC, place and character, whatever key was used", async () => {
    const { owner } = await scene();
    await svc.upsertNpc(db, owner, { name: "Corwen" });
    await svc.upsertLocation(db, owner, { name: "Thornquay" });
    await svc.upsertCharacter(db, owner, { name: "Farreikr", class_name: "Ranger" });

    await svc.logEvent(db, owner, { kind: "scene", text: "Corwen finds the dresses.", in_game_day: 12, refs: { npcs: ["Corwen"], places: ["Thornquay"] } });
    await svc.logEvent(db, owner, { kind: "scene", text: "Unrelated rain.", refs: {} });
    await svc.logEvent(db, owner, { kind: "note", text: "Farreikr and Corwen are in dresses.", refs: { people: ["farreikr", "CORWEN"] } });

    const corwen = (await svc.getNpc(db, owner, { name: "Corwen" })) as { recent_events: Array<{ id: string; day: number; text: string }> };
    expect(corwen.recent_events.map((e) => e.text)).toEqual(["Corwen finds the dresses.", "Farreikr and Corwen are in dresses."]);
    expect(corwen.recent_events[0]).toMatchObject({ day: 12 });
    expect(corwen.recent_events[0]!.id).toHaveLength(8);
    expect(((await svc.getLocation(db, owner, { name: "Thornquay" })) as { recent_events: unknown[] }).recent_events).toHaveLength(1);
    expect(((await svc.getCharacter(db, owner, {})) as { recent_events: Array<{ text: string }> }).recent_events.map((e) => e.text)).toEqual(["Farreikr and Corwen are in dresses."]);
  });

  it("limits to the latest five, skips retconned events, and never leaks across campaigns", async () => {
    const a = await scene();
    const b = await scene();
    await svc.upsertNpc(db, a.owner, { name: "Corwen" });
    await svc.upsertNpc(db, b.owner, { name: "Corwen" });
    for (let i = 1; i <= 7; i++) await svc.logEvent(db, a.owner, { kind: "scene", text: `a${i}`, refs: { npcs: ["Corwen"] } });
    await svc.logEvent(db, b.owner, { kind: "scene", text: "other campaign", refs: { npcs: ["Corwen"] } });

    let events = ((await svc.getNpc(db, a.owner, { name: "Corwen" })) as { recent_events: Array<{ id: string; text: string }> }).recent_events;
    expect(events.map((e) => e.text)).toEqual(["a3", "a4", "a5", "a6", "a7"]);

    await svc.retconEvent(db, a.owner, { event_id: events[4]!.id, correction: "a7 never happened" });
    events = ((await svc.getNpc(db, a.owner, { name: "Corwen" })) as { recent_events: Array<{ id: string; text: string }> }).recent_events;
    expect(events.map((e) => e.text)).not.toContain("a7");
    expect(events.map((e) => e.text)).not.toContain("other campaign");
    expect(((await svc.getNpc(db, b.owner, { name: "Corwen" })) as { recent_events: Array<{ text: string }> }).recent_events.map((e) => e.text)).toEqual(["other campaign"]);
  });

  it("is not thrown by malformed refs already in the database", async () => {
    const { owner, campaign } = await scene();
    await svc.upsertNpc(db, owner, { name: "Corwen" });
    await db.insert(events).values([
      { campaignId: campaign, kind: "note", text: "string value", refs: { npcs: "Corwen" } },
      { campaignId: campaign, kind: "note", text: "array root", refs: ["Corwen"] },
      { campaignId: campaign, kind: "note", text: "nested", refs: { npcs: [["Corwen"]] } },
      { campaignId: campaign, kind: "note", text: "good", refs: { npcs: ["Corwen"] } },
    ]);
    const got = (await svc.getNpc(db, owner, { name: "Corwen" })) as { recent_events: Array<{ text: string }> };
    // No crash, the well-formed link is found, and refs that are not arrays of names are ignored.
    const texts = got.recent_events.map((e) => e.text);
    expect(texts).toContain("good");
    expect(texts).not.toContain("string value");
    expect(texts).not.toContain("array root");
  });

  it("omits recent_events and notes when there are none", async () => {
    const { owner } = await scene();
    await svc.upsertNpc(db, owner, { name: "Hale" });
    const hale = await svc.getNpc(db, owner, { name: "Hale" });
    expect(hale).not.toHaveProperty("recent_events");
    expect(hale).not.toHaveProperty("notes");
  });

  it("keeps notes out of secrets: a secret is still never returned by these reads", async () => {
    const { owner } = await scene();
    await svc.upsertNpc(db, owner, { name: "Hale", notes: "Waiting by the gate." });
    await svc.setSecret(db, owner, { title: "Hale", text: "QUOKKA7 serves the Prior.", about: { type: "npc", name: "Hale" } });
    await svc.logEvent(db, owner, { kind: "scene", text: "Hale waits.", refs: { npcs: ["Hale"] } });
    expect(JSON.stringify(await svc.getNpc(db, owner, { name: "Hale" }))).not.toContain("QUOKKA7");
  });
});

describe("roll numbers in the briefing", () => {
  const farreikr = { name: "Farreikr", class_name: "Ranger", level: 2, abilities: { str: 15, dex: 16, con: 14, int: 9, wis: 13, cha: 11 } };

  it("gives ability modifiers, the proficiency bonus and the proficient saves and skills", async () => {
    const { owner } = await scene();
    await svc.upsertCharacter(db, owner, {
      ...farreikr,
      proficiencies: { proficiency_bonus: 2, saves: "STR +4, DEX +5", skills: "Stealth +5, Perception +3 (+5 in forest)" },
    });
    const [me] = (await svc.sessionStart(db, owner, {})).characters;
    expect(me).toMatchObject({
      modifiers: "STR +2, DEX +3, CON +2, INT -1, WIS +1, CHA +0",
      proficiency_bonus: "+2",
      proficient_saves: "STR +4, DEX +5",
      skills: "Stealth +5, Perception +3 (+5 in forest)",
    });
  });

  it("works out the proficiency bonus from level when none is stored, and accepts lists", async () => {
    const { owner } = await scene();
    await svc.upsertCharacter(db, owner, { ...farreikr, level: 5, proficiencies: { saves: ["STR", "DEX"], skills: ["Stealth", "Survival"] } });
    expect(((await svc.sessionStart(db, owner, {})).characters[0] as Record<string, unknown>)).toMatchObject({ proficiency_bonus: "+3", proficient_saves: "STR, DEX", skills: "Stealth, Survival" });
    for (const [level, expected] of [[1, "+2"], [4, "+2"], [5, "+3"], [8, "+3"], [9, "+4"], [13, "+5"], [17, "+6"]] as const) {
      await svc.upsertCharacter(db, owner, { name: "Farreikr", level });
      expect((await svc.sessionStart(db, owner, {})).characters[0]!.proficiency_bonus, `level ${level}`).toBe(expected);
    }
  });

  it("handles low and high scores, and leaves the numbers out when the sheet has no abilities", async () => {
    const { owner } = await scene();
    await svc.upsertCharacter(db, owner, { name: "Test", class_name: "Wizard", abilities: { str: 8, dex: 9, con: 10, int: 20, wis: 7, cha: 1 } });
    expect((await svc.sessionStart(db, owner, {})).characters[0]!.modifiers).toBe("STR -1, DEX -1, CON +0, INT +5, WIS -2, CHA -5");
    await svc.upsertCharacter(db, owner, { name: "Corwen", is_companion: true });
    const corwen = (await svc.sessionStart(db, owner, {})).characters.find((c) => c.name === "Corwen")!;
    expect(corwen).not.toHaveProperty("modifiers");
    expect(corwen).not.toHaveProperty("proficiency_bonus");
  });
});

describe("the guides tell the DM to name the numbers", () => {
  it("forbids vague instructions and shows the format", async () => {
    const { defaultGuides } = await import("../src/mcp/guides.js");
    const guides = defaultGuides();
    const run = guides.get("run_session")!.body;
    expect(run).toContain("never say \"add your modifier\"");
    expect(run).toMatch(/roll a d20 and add 3 \(Wisdom \+1, proficiency \+2\)/);
    expect(guides.get("dm_style")!.body).toContain("do the maths for them");
    expect(guides.get("run_combat")!.body).toContain("add 5 to hit");
    expect(guides.get("build_character")!.body).toContain("totals");
  });
});
