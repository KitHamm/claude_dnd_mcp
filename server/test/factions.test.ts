import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import * as svc from "../src/campaign/service.js";
import { events } from "../src/db/schema.js";
import { db, pool, sceneFactory, setup } from "./helpers.js";

const { scene, teardown } = sceneFactory();
beforeAll(setup);
afterAll(async () => {
  await teardown();
  await pool.end();
});

type Faction = { members?: Array<{ name: string }>; standing?: Array<{ standing: string; why?: string }>; recent_events?: Array<{ text: string }>; description?: string; notes?: string; known_state?: string };

async function withHero(withMember = false) {
  const s = await scene(withMember);
  await svc.upsertCharacter(db, s.owner, { name: "Farreikr", class_name: "Ranger" });
  await svc.upsertCharacter(db, s.owner, { name: "Corwen", is_companion: true });
  return s;
}

describe("factions", () => {
  it("creates, updates and reads a faction with its members", async () => {
    const s = await withHero();
    expect(await svc.upsertFaction(db, s.owner, { name: "The Long Pilgrims", kind: "order", public_description: "Grey-cloaked pilgrims who keep to the old roads.", known_state: "named" })).toEqual({ action: "created", name: "The Long Pilgrims" });
    expect(await svc.upsertFaction(db, s.owner, { name: "the long pilgrims", notes: "Recruiting in the harbour towns." })).toEqual({ action: "updated", name: "The Long Pilgrims" });
    await svc.upsertNpc(db, s.owner, { name: "Brother Hale", role: "agent", faction: "the long pilgrims" });
    await svc.upsertNpc(db, s.owner, { name: "Mother Aldreth", role: "head", faction: "The Long Pilgrims" });
    await svc.upsertNpc(db, s.owner, { name: "Gunna", role: "net-mender" });

    const f = (await svc.getFaction(db, s.owner, { name: "the long pilgrims" })) as unknown as Faction;
    expect(f).toMatchObject({ name: "The Long Pilgrims", kind: "order", known_state: "named", description: "Grey-cloaked pilgrims who keep to the old roads.", notes: "Recruiting in the harbour towns." });
    expect(f.members!.map((m) => m.name).sort()).toEqual(["Brother Hale", "Mother Aldreth"]);
    expect(await svc.getNpc(db, s.owner, { name: "Brother Hale" })).toMatchObject({ faction: "The Long Pilgrims" });

    // Notes clear with an empty string, and an NPC can leave.
    await svc.upsertFaction(db, s.owner, { name: "The Long Pilgrims", notes: " " });
    expect(await svc.getFaction(db, s.owner, { name: "The Long Pilgrims" })).not.toHaveProperty("notes");
    await svc.upsertNpc(db, s.owner, { name: "Brother Hale", faction: null });
    expect(await svc.getNpc(db, s.owner, { name: "Brother Hale" })).not.toHaveProperty("faction");
  });

  it("does not guess a faction from a partial name, but suggests it", async () => {
    const s = await withHero();
    await svc.upsertFaction(db, s.owner, { name: "The Long Pilgrims" });
    await expect(svc.getFaction(db, s.owner, { name: "Long Pilgrims" })).rejects.toThrow(/No faction called "Long Pilgrims". Similar: The Long Pilgrims/);
    await expect(svc.upsertNpc(db, s.owner, { name: "Hale", faction: "Pilgrims" })).rejects.toThrow(/does not exist.*Similar: The Long Pilgrims/);
  });

  it("guards near-duplicate names, supports renaming, and explains unknown ones", async () => {
    const s = await withHero();
    await svc.upsertFaction(db, s.owner, { name: "The Salt Guild" });
    expect(await svc.upsertFaction(db, s.owner, { name: "Salt Guild" })).toMatchObject({ action: "not_saved" });
    expect(await svc.upsertFaction(db, s.owner, { name: "Salt Guild", confirm_new: true })).toMatchObject({ action: "created" });
    await expect(svc.upsertFaction(db, s.owner, { name: "The Salt Guild", new_name: "salt guild" })).rejects.toThrow("already called");
    expect(await svc.upsertFaction(db, s.owner, { name: "The Salt Guild", new_name: "The Brine Guild" })).toMatchObject({ name: "The Brine Guild" });
    await expect(svc.upsertFaction(db, s.owner, { name: "The Brine Guild" })).rejects.toThrow("Nothing to update");
    await expect(svc.getFaction(db, s.owner, { name: "The Brin Guild" })).rejects.toThrow(/No faction called.*Similar: The Brine Guild/);
    await expect(svc.upsertNpc(db, s.owner, { name: "Hale", faction: "Nonexistent" })).rejects.toThrow(/does not exist.*upsert_faction/);
  });

  it("copes with two simultaneous saves of the same new faction", async () => {
    const s = await withHero();
    const out = (await Promise.all([svc.upsertFaction(db, s.owner, { name: "Race", kind: "guild" }), svc.upsertFaction(db, s.owner, { name: "Race", kind: "order" })])) as Array<{ action: string }>;
    expect(out.map((r) => r.action).sort()).toEqual(["created", "updated"]);
  });

  it("is owner-write, member-read", async () => {
    const s = await withHero(true);
    await svc.upsertFaction(db, s.owner, { name: "The Guild" });
    await expect(svc.upsertFaction(db, s.member!, { name: "The Guild", notes: "x" })).rejects.toThrow("owner");
    expect(await svc.getFaction(db, s.member!, { name: "The Guild" })).toMatchObject({ name: "The Guild" });
    await expect(svc.updateReputation(db, s.member!, { subject: { type: "faction", name: "The Guild" }, delta: 1, reason: "x" })).rejects.toThrow("owner");
  });
});

describe("reputation", () => {
  it("moves standing by delta or set, labels it, and clamps at the ends", async () => {
    const s = await withHero();
    await svc.upsertFaction(db, s.owner, { name: "The Wardens" });
    const rep = (input: { delta?: number; set?: number }) => svc.updateReputation(db, s.owner, { subject: { type: "faction", name: "the wardens" }, reason: "r", ...input });

    expect(await rep({ delta: 1 })).toMatchObject({ with: "The Wardens", character: "Farreikr", standing: "liked (+1)", changed: true });
    expect(await rep({ delta: 2 })).toMatchObject({ standing: "trusted (+3)" });
    expect(await rep({ delta: 5 })).toMatchObject({ standing: "revered (+5)", clamped: true });
    expect(await rep({ delta: 1 })).toMatchObject({ standing: "revered (+5)", changed: false });
    expect(await rep({ set: 0 })).toMatchObject({ standing: "neutral (0)" });
    expect(await rep({ delta: -2 })).toMatchObject({ standing: "disliked (-2)" });
    expect(await rep({ set: -5 })).toMatchObject({ standing: "hated (-5)" });
    expect(await rep({ delta: -3 })).toMatchObject({ standing: "hated (-5)", clamped: true, changed: false });
    for (const [score, label] of [[-4, "hostile"], [-3, "distrusted"], [-1, "wary"], [2, "friendly"], [4, "valued ally"]] as const) {
      expect(await rep({ set: score })).toMatchObject({ standing: `${label} (${score > 0 ? "+" : ""}${score})` });
    }
    await expect(rep({})).rejects.toThrow("exactly one");
    await expect(rep({ delta: 1, set: 1 })).rejects.toThrow("exactly one");
  });

  it("works for places, and records every change in the log where it can be found", async () => {
    const s = await withHero();
    await svc.upsertFaction(db, s.owner, { name: "The Wardens" });
    await svc.upsertLocation(db, s.owner, { name: "Thornquay" });
    await svc.updateReputation(db, s.owner, { subject: { type: "location", name: "Thornquay" }, delta: 2, reason: "Pulled a child from the harbour." });
    await svc.updateReputation(db, s.owner, { subject: { type: "faction", name: "The Wardens" }, delta: -1, reason: "Seen helping a wanted man." });

    const [entry] = await db.select().from(events).where(and(eq(events.campaignId, s.campaign), eq(events.kind, "note")));
    expect(entry!.text).toBe("Farreikr's standing with Thornquay moved from neutral (0) to friendly (+2). Pulled a child from the harbour.");
    expect(entry!.refs).toEqual({ places: ["Thornquay"], characters: ["Farreikr"] });
    expect(((await svc.getLocation(db, s.owner, { name: "Thornquay" })) as unknown as Faction).recent_events![0]!.text).toContain("Pulled a child");
    const wardens = (await svc.getFaction(db, s.owner, { name: "The Wardens" })) as unknown as Faction;
    expect(wardens.standing).toEqual([{ character: "Farreikr", standing: "wary (-1)", why: "Seen helping a wanted man." }]);
    expect(wardens.recent_events![0]!.text).toContain("moved from neutral (0) to wary (-1)");

    // An unchanged standing is logged as unchanged.
    await svc.updateReputation(db, s.owner, { subject: { type: "faction", name: "The Wardens" }, set: -1, reason: "Still watched." });
    const all = await db.select().from(events).where(and(eq(events.campaignId, s.campaign), eq(events.kind, "note"))).orderBy(events.createdAt);
    expect(all.at(-1)!.text).toContain("is unchanged at wary (-1)");
  });

  it("applies to the player's character by default, a named one on request, and explains mistakes", async () => {
    const s = await withHero();
    await svc.upsertFaction(db, s.owner, { name: "The Guild" });
    await svc.upsertCharacter(db, s.owner, { name: "Corwen", hp_max: 11 });
    const r = await svc.updateReputation(db, s.owner, { subject: { type: "faction", name: "The Guild" }, delta: 1, reason: "Fair dealing.", character: "corwen" });
    expect(r).toMatchObject({ character: "Corwen" });
    expect((await svc.sessionStart(db, s.owner, {})).reputation).toBeUndefined(); // the briefing is for the player's own character
    await expect(svc.updateReputation(db, s.owner, { subject: { type: "faction", name: "The Guid" }, delta: 1, reason: "x" })).rejects.toThrow(/No faction called "The Guid".*Similar: The Guild.*upsert_faction/);
    await expect(svc.updateReputation(db, s.owner, { subject: { type: "location", name: "Nowhere" }, delta: 1, reason: "x" })).rejects.toThrow(/No location called.*upsert_location/);
    await expect(svc.updateReputation(db, s.owner, { subject: { type: "faction", name: "The Guild" }, delta: 1, reason: "x", character: "Nobody" })).rejects.toThrow('No character called "Nobody"');
    const bare = await scene();
    await svc.upsertFaction(db, bare.owner, { name: "F" });
    await expect(svc.updateReputation(db, bare.owner, { subject: { type: "faction", name: "F" }, delta: 1, reason: "x" })).rejects.toThrow("build_character");
  });

  it("shows only non-neutral standings of the player's own character in the briefing", async () => {
    const s = await withHero();
    await svc.upsertFaction(db, s.owner, { name: "The Wardens" });
    await svc.upsertFaction(db, s.owner, { name: "The Pilgrims" });
    await svc.upsertLocation(db, s.owner, { name: "Thornquay" });
    await svc.updateReputation(db, s.owner, { subject: { type: "faction", name: "The Wardens" }, delta: -2, reason: "Wanted notice." });
    await svc.updateReputation(db, s.owner, { subject: { type: "location", name: "Thornquay" }, delta: 1, reason: "Paid fairly." });
    await svc.updateReputation(db, s.owner, { subject: { type: "faction", name: "The Pilgrims" }, delta: 1, reason: "x" });
    await svc.updateReputation(db, s.owner, { subject: { type: "faction", name: "The Pilgrims" }, delta: -1, reason: "Back to neutral." });
    expect((await svc.sessionStart(db, s.owner, {})).reputation).toEqual([
      { with: "The Wardens", standing: "disliked (-2)", why: "Wanted notice." },
      { with: "Thornquay", standing: "liked (+1)", why: "Paid fairly." },
    ]);
  });
});

describe("factions and secrets", () => {
  it("lets a secret or clue be about a faction, and keeps the secret out of ordinary tools", async () => {
    const s = await withHero();
    await svc.upsertFaction(db, s.owner, { name: "The Long Pilgrims", public_description: "Grey-cloaked pilgrims.", known_state: "named" });
    await svc.setSecret(db, s.owner, { title: "Pilgrims' aim", text: "QUOKKA7 they want the tide.", about: { type: "faction", name: "the long pilgrims" } });
    expect(await svc.getSecrets(db, s.owner, {})).toEqual([expect.objectContaining({ about: "faction: The Long Pilgrims", text: "QUOKKA7 they want the tide." })]);
    expect(await svc.getSecrets(db, s.owner, { about: { type: "faction", name: "The Long Pilgrims" } })).toHaveLength(1);

    await svc.setClue(db, s.owner, { title: "Grey ring", text: "A ring with a bird stamp.", secret: "Pilgrims' aim", where: { type: "faction", name: "The Long Pilgrims" } });
    await svc.setClue(db, s.owner, { title: "Grey ring", status: "found", learned: "The pilgrims' leaders wear a ring with a bird stamp." });
    const [found] = await db.select().from(events).where(and(eq(events.campaignId, s.campaign), eq(events.kind, "discovery")));
    expect(found!.refs).toEqual({ factions: ["The Long Pilgrims"] });
    expect(((await svc.getFaction(db, s.owner, { name: "The Long Pilgrims" })) as unknown as Faction).recent_events![0]!.text).toContain("bird stamp");

    for (const out of [
      await svc.getFaction(db, s.owner, { name: "The Long Pilgrims" }),
      await svc.searchCanon(db, s.owner, { query: "pilgrims" }),
      await svc.searchCanon(db, s.owner, { query: "tide" }),
      await svc.sessionStart(db, s.owner, {}),
      await svc.upsertFaction(db, s.owner, { name: "The Long Pilgrims", notes: "Seen on the road." }),
    ]) expect(JSON.stringify(out)).not.toContain("QUOKKA7");
  });

  it("finds factions through search", async () => {
    const s = await withHero();
    await svc.upsertFaction(db, s.owner, { name: "The Salt Guild", public_description: "Brine merchants.", notes: "Raising prices this winter." });
    const { matches } = await svc.searchCanon(db, s.owner, { query: "brine" });
    expect(matches).toEqual([expect.objectContaining({ type: "faction", name: "The Salt Guild", kind: "faction" })]);
    expect((await svc.searchCanon(db, s.owner, { query: "winter prices" })).matches[0]).toMatchObject({ type: "faction", notes: "Raising prices this winter." });
  });
});
