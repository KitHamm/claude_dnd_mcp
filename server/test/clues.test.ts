import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import * as svc from "../src/campaign/service.js";
import { events } from "../src/db/schema.js";
import { CALENDAR, db, pool, sceneFactory, setup } from "./helpers.js";

const { scene, teardown } = sceneFactory();
beforeAll(setup);
afterAll(async () => {
  await teardown();
  await pool.end();
});

async function story() {
  const s = await scene(true);
  await svc.updateCampaign(db, s.owner, { status: "active" });
  await svc.setCalendar(db, s.owner, { calendar: CALENDAR });
  await svc.upsertNpc(db, s.owner, { name: "Hale" });
  await svc.upsertLocation(db, s.owner, { name: "Salt House" });
  await svc.setSecret(db, s.owner, { title: "Hale's loyalty", text: "QUOKKA7 Hale serves the Prior." });
  return s;
}

describe("clues", () => {
  it("places a clue, links it to a secret and a holder, and lists it", async () => {
    const s = await story();
    expect(await svc.setClue(db, s.owner, { title: "Ledger page", text: "A torn ledger page in Hale's satchel.", secret: "hale's LOYALTY", where: { type: "npc", name: "Hale" } })).toEqual({ action: "created", title: "Ledger page", status: "unfound" });
    await svc.setClue(db, s.owner, { title: "Gossip", kind: "rumour", truth: "false", text: "The fishermen say Hale is a smuggler.", where: { type: "location", name: "Salt House" } });

    const unfound = await svc.getClues(db, s.owner, {});
    expect(unfound).toEqual([
      { title: "Ledger page", kind: "clue", status: "unfound", secret: "Hale's loyalty", where: "npc: Hale", text: "A torn ledger page in Hale's satchel." },
      { title: "Gossip", kind: "rumour", truth: "false", status: "unfound", secret: null, where: "location: Salt House", text: "The fishermen say Hale is a smuggler." },
    ]);
    expect(await svc.getClues(db, s.owner, { secret: "Hale's loyalty" })).toHaveLength(1);
    expect(await svc.getClues(db, s.owner, { where: { type: "location", name: "Salt House" } })).toHaveLength(1);
    expect(await svc.getClues(db, s.owner, { kind: "rumour" })).toHaveLength(1);

    // dm_get_secrets reports how many routes lead to each secret.
    expect((await svc.getSecrets(db, s.owner, {}))[0]).toMatchObject({ title: "Hale's loyalty", clues: { unfound: 1, found: 0 } });
  });

  it("records a public discovery when found, and nudges the secret to hinted", async () => {
    const s = await story();
    await svc.setClue(db, s.owner, { title: "Ledger page", text: "A torn ledger page in Hale's satchel.", secret: "Hale's loyalty", where: { type: "npc", name: "Hale" } });
    await svc.advanceTime(db, s.owner, { days: 1 });

    await expect(svc.setClue(db, s.owner, { title: "Ledger page", status: "found" })).rejects.toThrow("pass 'learned'");
    const found = await svc.setClue(db, s.owner, { title: "ledger page", status: "found", learned: "Hale carries a page of payments with a bird stamp." });
    expect(found).toEqual({ action: "updated", title: "Ledger page", status: "found", recorded_discovery: true });

    const [event] = await db.select().from(events).where(and(eq(events.campaignId, s.campaign), eq(events.kind, "discovery")));
    expect(event).toMatchObject({ text: "Hale carries a page of payments with a bird stamp.", inGameDay: 2, refs: { npcs: ["Hale"] } });
    expect(JSON.stringify(event)).not.toContain("QUOKKA7");
    // The discovery now shows when you look Hale up.
    expect(((await svc.getNpc(db, s.owner, { name: "Hale" })) as { recent_events: Array<{ text: string }> }).recent_events[0]!.text).toContain("bird stamp");

    expect((await svc.getSecrets(db, s.owner, {}))[0]).toMatchObject({ status: "hinted", clues: { unfound: 0, found: 1 } });
    expect(await svc.getClues(db, s.owner, {})).toEqual([]);
    expect(await svc.getClues(db, s.owner, { status: "found" })).toEqual([expect.objectContaining({ learned: "Hale carries a page of payments with a bird stamp." })]);

    // Saying it again does not duplicate the discovery.
    await svc.setClue(db, s.owner, { title: "Ledger page", status: "found", learned: "again" });
    expect(await db.select().from(events).where(and(eq(events.campaignId, s.campaign), eq(events.kind, "discovery")))).toHaveLength(1);
  });

  it("does not downgrade a revealed secret, and can reset a clue to unfound", async () => {
    const s = await story();
    await svc.setClue(db, s.owner, { title: "Clue", text: "x", secret: "Hale's loyalty" });
    await svc.setSecret(db, s.owner, { title: "Hale's loyalty", status: "revealed" });
    await svc.setClue(db, s.owner, { title: "Clue", status: "found", learned: "Something public." });
    expect((await svc.getSecrets(db, s.owner, { status: "revealed" }))[0]!.status).toBe("revealed");
    await svc.setClue(db, s.owner, { title: "Clue", status: "unfound" });
    expect(await svc.getClues(db, s.owner, {})).toHaveLength(1);
  });

  it("a clue with no holder or secret still works, and rumours report their truth", async () => {
    const s = await story();
    await svc.setClue(db, s.owner, { title: "Tavern talk", kind: "rumour", truth: "partial", text: "People whisper about the tide." });
    await svc.setClue(db, s.owner, { title: "Tavern talk", status: "found", learned: "The fishermen whisper that the tide is thin." });
    const [event] = await db.select().from(events).where(and(eq(events.campaignId, s.campaign), eq(events.kind, "discovery")));
    expect(event!.refs).toEqual({});
    expect((await svc.getClues(db, s.owner, { status: "all" }))[0]).toMatchObject({ kind: "rumour", truth: "partial", status: "found", where: "anywhere" });
  });

  it("explains bad input, and is owner only", async () => {
    const s = await story();
    await expect(svc.setClue(db, s.owner, { title: "New" })).rejects.toThrow("needs text");
    await expect(svc.setClue(db, s.owner, { title: "New", text: "x", secret: "Nope" })).rejects.toThrow(/No secret titled "Nope".*dm_set_secret/);
    await expect(svc.setClue(db, s.owner, { title: "New", text: "x", where: { type: "npc", name: "Nobody" } })).rejects.toThrow(/No npc called "Nobody"/);
    await svc.setClue(db, s.owner, { title: "Real", text: "x" });
    await expect(svc.setClue(db, s.owner, { title: "Real" })).rejects.toThrow("Nothing to update");
    await expect(svc.getClues(db, s.owner, { secret: "Missing" })).rejects.toThrow("No secret titled");
    await expect(svc.setClue(db, s.member!, { title: "Real", status: "found", learned: "x" })).rejects.toThrow("owner");
    await expect(svc.getClues(db, s.member!, {})).rejects.toThrow("owner");
  });

  it("copes with two simultaneous saves of the same new clue", async () => {
    const s = await story();
    const out = (await Promise.all([
      svc.setClue(db, s.owner, { title: "Race", text: "a" }),
      svc.setClue(db, s.owner, { title: "Race", text: "b" }),
    ])) as Array<{ action: string }>;
    expect(out.map((r) => r.action).sort()).toEqual(["created", "updated"]);
  });
});

describe("hidden clocks and clues never reach ordinary tools", () => {
  it("sweeps every ordinary tool for planted markers", async () => {
    const s = await story();
    await svc.upsertQuest(db, s.owner, { title: "Find out about Hale", kind: "mystery", objective: "What is Hale hiding?" });
    await svc.setClock(db, s.owner, { name: "Dark moon tide", due_day: 15 }, false);
    await svc.setClock(db, s.owner, { name: "QUOKKA7 ritual", due_day: 12, note: "QUOKKA7 the Prior performs it" }, true);
    await svc.setClue(db, s.owner, { title: "QUOKKA7 ledger", text: "QUOKKA7 hidden in the Salt House cellar.", secret: "Hale's loyalty", where: { type: "location", name: "Salt House" } });

    const outputs = [
      await svc.sessionStart(db, s.owner, {}),
      await svc.advanceTime(db, s.owner, { days: 5 }),
      await svc.getClocks(db, s.owner, { status: "all" }, false),
      await svc.getQuests(db, s.owner, { status: "all" }),
      await svc.searchCanon(db, s.owner, { query: "QUOKKA7" }),
      await svc.searchCanon(db, s.owner, { query: "cellar" }),
      await svc.searchCanon(db, s.owner, { query: "ritual" }),
      await svc.getNpc(db, s.owner, { name: "Hale" }),
      await svc.getLocation(db, s.owner, { name: "Salt House" }),
      await svc.setClock(db, s.owner, { name: "Dark moon tide", note: "still coming" }, false),
      await svc.upsertQuest(db, s.owner, { title: "Find out about Hale", notes: "asked around" }),
      await svc.setCalendar(db, s.owner, { calendar: CALENDAR }),
    ];
    for (const out of outputs) {
      const text = JSON.stringify(out);
      expect(text).not.toContain("QUOKKA7");
      expect(text).not.toMatch(/Prior performs|Salt House cellar/);
    }
    // They are all still there for the dm_ tools.
    expect(JSON.stringify(await svc.getClocks(db, s.owner, {}, true))).toContain("QUOKKA7");
    expect(JSON.stringify(await svc.getClues(db, s.owner, {}))).toContain("QUOKKA7");
  });
});

describe("insertion order is stable inside one transaction", () => {
  it("lists the default content limits in the order they were defined", async () => {
    const s = await scene();
    const topics = (await svc.getContentLimits(db, s.owner, {})).map((l) => l.topic);
    const { DEFAULT_CONTENT_LIMITS } = await import("../src/campaign/defaultLimits.js");
    expect(topics).toEqual(DEFAULT_CONTENT_LIMITS.map((l) => l.topic));
  });
});
