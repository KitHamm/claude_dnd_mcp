import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import * as svc from "../src/campaign/service.js";
import { campaigns, events } from "../src/db/schema.js";
import { db, pool, sceneFactory, setup } from "./helpers.js";

const { scene, teardown } = sceneFactory();
beforeAll(setup);
afterAll(async () => {
  await teardown();
  await pool.end();
});

/** An older campaign: people and places exist, but the one-off review has not happened. */
async function legacy(withMember = false) {
  const s = await scene(withMember);
  await svc.updateCampaign(db, s.owner, { status: "active" });
  await svc.setSecret(db, s.owner, { title: "Plot", text: "x" });
  await svc.setCalendar(db, s.owner, { calendar: (await import("./helpers.js")).CALENDAR });
  await svc.upsertNpc(db, s.owner, { name: "Gunna", role: "net-mender" });
  await svc.upsertNpc(db, s.owner, { name: "Hale", role: "agent" });
  await svc.upsertNpc(db, s.owner, { name: "Prior Osric", role: "abbot" });
  await svc.upsertLocation(db, s.owner, { name: "Thornquay" });
  await svc.upsertLocation(db, s.owner, { name: "St. Ellowen's" });
  await svc.upsertFaction(db, s.owner, { name: "The Long Pilgrims" });
  await db.update(campaigns).set({ journalReadyAt: null }).where(eq(campaigns.id, s.campaign));
  return s;
}

describe("known state of people", () => {
  it("starts unknown, and is set when a person is introduced", async () => {
    const s = await scene();
    await svc.upsertNpc(db, s.owner, { name: "Gunna" });
    expect(await svc.getNpc(db, s.owner, { name: "Gunna" })).toMatchObject({ known_state: "unknown" });
    await svc.upsertNpc(db, s.owner, { name: "Gunna", known_state: "heard_of" });
    expect(await svc.getNpc(db, s.owner, { name: "Gunna" })).toMatchObject({ known_state: "heard_of" });
    await svc.upsertNpc(db, s.owner, { name: "Hale", known_state: "met", role: "agent" });
    await svc.upsertLocation(db, s.owner, { name: "Thornquay" });
    await svc.upsertNpc(db, s.owner, { name: "Hale", location: "Thornquay" });
    expect(((await svc.getLocation(db, s.owner, { name: "Thornquay" })) as { npcs_here: unknown[] }).npcs_here).toEqual([{ name: "Hale", role: "agent", status: "alive", known_state: "met" }]);
  });
});

describe("the one-off review", () => {
  it("new campaigns need no review; older ones are sent to the guide, quietly and once", async () => {
    const fresh = await scene();
    await svc.updateCampaign(db, fresh.owner, { status: "active" });
    await svc.upsertNpc(db, fresh.owner, { name: "Gunna" });
    expect((await svc.sessionStart(db, fresh.owner, {})).next_step).not.toContain("reconcile_known");

    const s = await legacy(true);
    const before = (await svc.sessionStart(db, s.owner, {})).next_step;
    expect(before).toContain("get_guide('reconcile_known')");
    expect(before).toContain("Say nothing about it to the player");
    expect(before.indexOf("reconcile_known")).toBeLessThan(before.indexOf("run_session")); // it comes first
    // A member is never told to run it.
    expect((await svc.sessionStart(db, s.member!, {})).next_step).not.toContain("reconcile_known");

    await svc.setKnown(db, s.owner, { entries: [{ type: "npc", name: "Gunna", state: "met" }], finished: true });
    expect((await svc.sessionStart(db, s.owner, {})).next_step).not.toContain("reconcile_known");
  });

  it("does not ask for a review when there is nothing to classify", async () => {
    const s = await scene();
    await svc.updateCampaign(db, s.owner, { status: "active" });
    await db.update(campaigns).set({ journalReadyAt: null }).where(eq(campaigns.id, s.campaign));
    expect((await svc.sessionStart(db, s.owner, {})).next_step).not.toContain("reconcile_known");
  });

  it("lists only what is still unknown, with mention counts, and counts the rest", async () => {
    const s = await legacy();
    await svc.logEvent(db, s.owner, { kind: "scene", text: "Farreikr talks to Gunna on the quay.", refs: { npcs: ["Gunna"] } });
    await svc.logEvent(db, s.owner, { kind: "scene", text: "Gunna mends a net." });
    await svc.upsertNpc(db, s.owner, { name: "Hale", known_state: "met" });

    const r = (await svc.reviewKnown(db, s.owner, {})) as {
      still_unknown: { npcs: Array<{ name: string; mentioned_in_log: number }>; places: Array<{ name: string }>; groups: Array<{ name: string }> };
      already_classified: Record<string, number>;
      journal_ready: boolean;
    };
    expect(r.still_unknown.npcs.map((n) => [n.name, n.mentioned_in_log])).toEqual([["Gunna", 2], ["Prior Osric", 0]]);
    expect(r.still_unknown.places.map((p) => p.name)).toEqual(["St. Ellowen's", "Thornquay"]);
    expect(r.still_unknown.groups.map((g) => g.name)).toEqual(["The Long Pilgrims"]);
    expect(r.already_classified).toEqual({ npcs: 1, places: 0, groups: 0 });
    expect(r.journal_ready).toBe(false);
  });

  it("sets many states at once across people, places and groups", async () => {
    const s = await legacy();
    const r = await svc.setKnown(db, s.owner, {
      entries: [
        { type: "npc", name: "gunna", state: "met" },
        { type: "npc", name: "Hale", state: "heard_of" },
        { type: "location", name: "Thornquay", state: "visited" },
        { type: "location", name: "St. Ellowen's", state: "named" },
        { type: "faction", name: "The Long Pilgrims", state: "known" },
      ],
    });
    expect(r).toEqual({ updated: 5 });
    expect(await svc.getNpc(db, s.owner, { name: "Gunna" })).toMatchObject({ known_state: "met" });
    expect(await svc.getNpc(db, s.owner, { name: "Hale" })).toMatchObject({ known_state: "heard_of" });
    expect(await svc.getLocation(db, s.owner, { name: "Thornquay" })).toMatchObject({ known_state: "visited" });
    expect(await svc.getFaction(db, s.owner, { name: "The Long Pilgrims" })).toMatchObject({ known_state: "known" });
    // Prior Osric was not sent, so he is still hidden.
    expect(await svc.getNpc(db, s.owner, { name: "Prior Osric" })).toMatchObject({ known_state: "unknown" });
  });

  it("rejects states that do not belong to the kind, and names it cannot find, without marking the journal ready", async () => {
    const s = await legacy();
    const r = (await svc.setKnown(db, s.owner, {
      entries: [
        { type: "npc", name: "Gunna", state: "visited" },
        { type: "npc", name: "Gunnar", state: "met" },
        { type: "location", name: "Thornquay", state: "visited" },
      ],
      finished: true,
    })) as Record<string, unknown>;
    expect(r).toMatchObject({
      updated: 1,
      invalid: [{ name: "Gunna", state: "visited", allowed: ["unknown", "heard_of", "met"] }],
      not_found: [{ type: "npc", name: "Gunnar", similar: ["Gunna"] }],
      finished: false,
    });
    expect(String(r.hint)).toContain("Not marked finished");
    const [row] = await db.select().from(campaigns).where(eq(campaigns.id, s.campaign));
    expect(row!.journalReadyAt).toBeNull();
    expect(await svc.getNpc(db, s.owner, { name: "Gunna" })).toMatchObject({ known_state: "unknown" });
    expect(await svc.getLocation(db, s.owner, { name: "Thornquay" })).toMatchObject({ known_state: "visited" }); // the valid one still applied

    expect(await svc.setKnown(db, s.owner, { entries: [{ type: "npc", name: "Gunna", state: "met" }], finished: true })).toEqual({ updated: 1, finished: true });
    expect((await db.select().from(campaigns).where(eq(campaigns.id, s.campaign)))[0]!.journalReadyAt).not.toBeNull();
  });

  it("is owner only", async () => {
    const s = await legacy(true);
    await expect(svc.reviewKnown(db, s.member!, {})).rejects.toThrow("owner");
    await expect(svc.setKnown(db, s.member!, { entries: [{ type: "npc", name: "Gunna", state: "met" }] })).rejects.toThrow("owner");
  });

  it("keeps the review's contents out of ordinary tools", async () => {
    const s = await legacy();
    await svc.upsertNpc(db, s.owner, { name: "Zorvath", role: "QUOKKA7 villain", public_description: "QUOKKA7 lurks." });
    const outputs = [await svc.sessionStart(db, s.owner, {}), await svc.setKnown(db, s.owner, { entries: [{ type: "npc", name: "Gunna", state: "met" }] })];
    for (const out of outputs) expect(JSON.stringify(out)).not.toContain("Zorvath");
    expect(JSON.stringify(await svc.reviewKnown(db, s.owner, {}))).toContain("Zorvath"); // only the dm_ tool names it
  });
});

describe("system messages stay out of the record", () => {
  it("records content-limit changes as non-canon events that never reach recaps, search or links", async () => {
    const s = await scene();
    await svc.setContentLimits(db, s.owner, { limits: [{ topic: "Spiders", level: "line" }] });
    const rows = await db.select().from(events).where(and(eq(events.campaignId, s.campaign), eq(events.kind, "note")));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ canon: false });
    expect(rows[0]!.text).toContain("Spiders: line");

    expect((await svc.sessionStart(db, s.owner, {})).recent_events).toEqual([]);
    expect((await svc.searchCanon(db, s.owner, { query: "Spiders" })).matches).toEqual([]);
  });
});
