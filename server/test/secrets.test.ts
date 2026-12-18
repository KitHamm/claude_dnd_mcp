import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { ensurePlayer } from "../src/campaign/access.js";
import * as svc from "../src/campaign/service.js";
import { campaignMembers, campaigns } from "../src/db/schema.js";
import { cleanup, db, makeUser, pool, setup } from "./helpers.js";

const userIds: string[] = [];
const campaignIds: string[] = [];

async function scene(withMember = false) {
  const { user } = await makeUser();
  userIds.push(user.id);
  const c = await svc.createCampaign(db, user.id, { name: "Secrets Test" });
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

describe("dm secrets", () => {
  it("saves plot-level and entity secrets, and never echoes the text on save", async () => {
    const { owner } = await scene();
    await svc.upsertNpc(db, owner, { name: "Hale", role: "agent" });
    const plot = await svc.setSecret(db, owner, { title: "The truth", text: "ZEPHYR-PLOT: the tide is a debt." });
    const npc = await svc.setSecret(db, owner, { title: "Hale: loyalties", text: "ZEPHYR-NPC: he serves the Prior.", about: { type: "npc", name: "hale" } });
    expect(plot).toEqual({ action: "created", title: "The truth", status: "hidden" });
    expect(npc).toEqual({ action: "created", title: "Hale: loyalties", status: "hidden" });
    expect(JSON.stringify([plot, npc])).not.toContain("ZEPHYR");

    const all = await svc.getSecrets(db, owner, {});
    expect(all).toEqual([
      { title: "The truth", status: "hidden", about: "plot", clues: { unfound: 0, found: 0 }, text: "ZEPHYR-PLOT: the tide is a debt." },
      { title: "Hale: loyalties", status: "hidden", about: "npc: Hale", clues: { unfound: 0, found: 0 }, text: "ZEPHYR-NPC: he serves the Prior." },
    ]);
    expect(await svc.getSecrets(db, owner, { about: { type: "npc", name: "Hale" } })).toHaveLength(1);
    expect(await svc.getSecrets(db, owner, { title: "THE TRUTH" })).toHaveLength(1);
  });

  it("updates by title, appends, tracks hinted and revealed, and hides revealed ones by default", async () => {
    const { owner } = await scene();
    await svc.setSecret(db, owner, { title: "Plan", text: "Step one." });
    await svc.setSecret(db, owner, { title: "plan", text: "Step two.", append: true });
    expect((await svc.getSecrets(db, owner, { title: "Plan" }))[0]!.text).toBe("Step one.\nStep two.");

    expect(await svc.setSecret(db, owner, { title: "Plan", status: "hinted" })).toMatchObject({ action: "updated", status: "hinted" });
    expect((await svc.getSecrets(db, owner, {}))[0]!.status).toBe("hinted");
    expect(await svc.secretCounts(db, (await svc.listCampaigns(db, owner))[0]!.campaign_id)).toEqual({ hidden: 0, hinted: 1 });

    await svc.setSecret(db, owner, { title: "Plan", status: "revealed" });
    expect(await svc.getSecrets(db, owner, {})).toEqual([]);
    expect(await svc.getSecrets(db, owner, { status: "revealed" })).toHaveLength(1);
    // Reverting clears the revealed state.
    await svc.setSecret(db, owner, { title: "Plan", status: "hidden" });
    expect(await svc.getSecrets(db, owner, {})).toHaveLength(1);
  });

  it("can relink a secret to plot level, and rejects bad input helpfully", async () => {
    const { owner } = await scene();
    await svc.upsertLocation(db, owner, { name: "Thornquay" });
    await svc.setSecret(db, owner, { title: "Tide", text: "Thin.", about: { type: "location", name: "Thornquay" } });
    await svc.setSecret(db, owner, { title: "Tide", about: null });
    expect((await svc.getSecrets(db, owner, { title: "Tide" }))[0]!.about).toBe("plot");

    await expect(svc.setSecret(db, owner, { title: "New one" })).rejects.toThrow("needs text");
    await expect(svc.setSecret(db, owner, { title: "Tide" })).rejects.toThrow("Nothing to update");
    await expect(svc.setSecret(db, owner, { title: "X", text: "y", about: { type: "npc", name: "Nobody" } })).rejects.toThrow(/No npc called "Nobody"/);
    await expect(svc.getSecrets(db, owner, { title: "Missing" })).rejects.toThrow('No secret titled "Missing"');
    // A misspelt name is refused with a suggestion; a secret is never attached to a guess.
    await expect(svc.getSecrets(db, owner, { about: { type: "location", name: "Thornqay" } })).rejects.toThrow(/Similar: Thornquay/);
  });

  it("copes with two simultaneous saves of the same new secret", async () => {
    const { owner } = await scene();
    const out = (await Promise.all([
      svc.setSecret(db, owner, { title: "Race", text: "a" }),
      svc.setSecret(db, owner, { title: "Race", text: "b" }),
    ])) as Array<{ action: string }>;
    expect(out.map((r) => r.action).sort()).toEqual(["created", "updated"]);
  });

  it("is available to the campaign owner only", async () => {
    const { owner, member } = await scene(true);
    await svc.setSecret(db, owner, { title: "Hidden", text: "Nobody else may read this." });
    await expect(svc.getSecrets(db, member!, {})).rejects.toThrow("owner");
    await expect(svc.setSecret(db, member!, { title: "Hidden", text: "overwritten" })).rejects.toThrow("owner");
    expect((await svc.getSecrets(db, owner, {}))[0]!.text).toBe("Nobody else may read this.");
  });
});

describe("secrets stay out of every ordinary tool", () => {
  it("never appears in the briefing, search, reads, events or saves", async () => {
    const { owner } = await scene();
    const MARK = "QUOKKA7";
    await svc.upsertNpc(db, owner, { name: "Hale", role: "agent", public_description: "Soft-voiced and patient." });
    await svc.upsertLocation(db, owner, { name: "Thornquay", public_description: "A fishing village." });
    await svc.upsertCharacter(db, owner, { name: "Farreikr", class_name: "Ranger" });
    await svc.setSecret(db, owner, { title: "Plot", text: `${MARK} the whole truth about the harbour tide and Hale.` });
    await svc.setSecret(db, owner, { title: "Hale", text: `${MARK} Hale serves the harbour.`, about: { type: "npc", name: "Hale" } });
    await svc.setSecret(db, owner, { title: "Port", text: `${MARK} harbour secret.`, about: { type: "location", name: "Thornquay" } });
    await svc.logEvent(db, owner, { kind: "scene", text: "Farreikr arrives at the harbour." });

    const outputs = [
      await svc.sessionStart(db, owner, {}),
      await svc.searchCanon(db, owner, { query: "harbour" }),
      await svc.searchCanon(db, owner, { query: MARK }),
      await svc.searchCanon(db, owner, { query: "tide" }),
      await svc.searchCanon(db, owner, { query: "serves" }),
      await svc.getNpc(db, owner, { name: "Hale" }),
      await svc.getLocation(db, owner, { name: "Thornquay" }),
      await svc.getCharacter(db, owner, {}),
      await svc.getContentLimits(db, owner, {}),
      await svc.listCampaigns(db, owner),
      await svc.upsertNpc(db, owner, { name: "Hale", known_state: "met" }),
      await svc.upsertLocation(db, owner, { name: "Thornquay", known_state: "visited" }),
      await svc.upsertCharacter(db, owner, { name: "Farreikr", level: 2 }),
      await svc.logEvent(db, owner, { kind: "scene", text: "Another scene." }),
      await svc.sessionSave(db, owner, { summary: "A quiet evening." }),
    ];
    for (const out of outputs) {
      const text = JSON.stringify(out);
      expect(text).not.toContain(MARK);
      expect(text).not.toMatch(/whole truth|serves the harbour|harbour secret/);
    }
    // Only the counts are shown, never the contents.
    expect(outputs[0]).toMatchObject({ hidden_story: { hidden: 3, hinted: 0 } });
    expect((await svc.getSecrets(db, owner, {})).length).toBe(3);
  });

  it("does not show a member any secret information in the briefing", async () => {
    const { owner, member } = await scene(true);
    await svc.setSecret(db, owner, { title: "Plot", text: "QUOKKA7 truth" });
    const start = await svc.sessionStart(db, member!, {});
    expect(start).not.toHaveProperty("hidden_story");
    expect(start.next_step).not.toContain("dm_get_secrets");
    expect(JSON.stringify(start)).not.toContain("QUOKKA7");
  });
});

describe("next_step steering around secrets", () => {
  it("sends an active campaign with no hidden story to build_campaign, then to dm_get_secrets", async () => {
    const { owner } = await scene();
    await svc.updateCampaign(db, owner, { status: "active" });
    const before = await svc.sessionStart(db, owner, {});
    expect(before.next_step).toContain("build_campaign");
    expect(before.next_step).toContain("Do not tell the player");
    expect(before.hidden_story).toEqual({ hidden: 0, hinted: 0 });

    await svc.setSecret(db, owner, { title: "Plot", text: "x" });
    const after = await svc.sessionStart(db, owner, {});
    expect(after.next_step).toContain("dm_get_secrets");
    expect(after.next_step).not.toContain("build_campaign");
    // All secrets revealed: nothing left to remember, so plan again.
    await svc.setSecret(db, owner, { title: "Plot", status: "revealed" });
    expect((await svc.sessionStart(db, owner, {})).next_step).toContain("build_campaign");
  });

  it("points a campaign in setup at new_campaign", async () => {
    const { owner } = await scene();
    expect((await svc.sessionStart(db, owner, {})).next_step).toContain("new_campaign");
  });
});
