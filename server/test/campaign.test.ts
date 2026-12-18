import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { ensurePlayer } from "../src/campaign/access.js";
import { DEFAULT_CONTENT_LIMITS } from "../src/campaign/defaultLimits.js";
import * as svc from "../src/campaign/service.js";
import { campaignMembers, campaigns, contentLimits, events } from "../src/db/schema.js";
import { cleanup, db, makeUser, pool, setup } from "./helpers.js";

const userIds: string[] = [];
const campaignIds: string[] = [];

async function newUser() {
  const { user } = await makeUser();
  userIds.push(user.id);
  return user.id;
}
async function newCampaign(userId: string, name = "Test Campaign") {
  const c = await svc.createCampaign(db, userId, { name });
  campaignIds.push(c.campaign_id);
  return c;
}

beforeAll(setup);
afterAll(async () => {
  if (campaignIds.length) await db.delete(campaigns).where(inArray(campaigns.id, campaignIds));
  await cleanup(userIds);
  await pool.end();
});

describe("campaigns and access", () => {
  it("creates a campaign in setup with the default limits and the creator as owner", async () => {
    const u = await newUser();
    const c = await newCampaign(u);
    expect(c.status).toBe("setup");
    expect(c.next_step).toContain("new_campaign");
    const limits = await svc.getContentLimits(db, u, {});
    expect(limits).toHaveLength(DEFAULT_CONTENT_LIMITS.length);
    expect(limits.find((l) => l.topic === "Harm to children on-screen")?.level).toBe("line");
    expect(await svc.listCampaigns(db, u)).toEqual([expect.objectContaining({ campaign_id: c.campaign_id, role: "dm_owner" })]);
  });

  it("does not let one user see or touch another user's campaign", async () => {
    const a = await newUser();
    const b = await newUser();
    const c = await newCampaign(a);
    expect(await svc.listCampaigns(db, b)).toEqual([]);
    for (const call of [
      () => svc.sessionStart(db, b, { campaign_id: c.campaign_id }),
      () => svc.logEvent(db, b, { campaign_id: c.campaign_id, kind: "scene", text: "x" }),
      () => svc.searchCanon(db, b, { campaign_id: c.campaign_id, query: "x" }),
      () => svc.getContentLimits(db, b, { campaign_id: c.campaign_id }),
      () => svc.setContentLimits(db, b, { campaign_id: c.campaign_id, limits: [{ topic: "x", level: "line" }] }),
    ]) {
      await expect(call()).rejects.toThrow("Campaign not found.");
    }
  });

  it("resolves the only campaign without an id, and asks when there are several", async () => {
    const u = await newUser();
    await expect(svc.sessionStart(db, u, {})).rejects.toThrow("create_campaign");
    const one = await newCampaign(u, "One");
    expect((await svc.sessionStart(db, u, {})).campaign.campaign_id).toBe(one.campaign_id);
    await newCampaign(u, "Two");
    await expect(svc.sessionStart(db, u, {})).rejects.toThrow(/Several campaigns.*One.*Two|Several campaigns.*Two.*One/);
    // A finished campaign is not a candidate.
    await svc.updateCampaign(db, u, { campaign_id: one.campaign_id, status: "finished" });
    expect((await svc.sessionStart(db, u, {})).campaign.name).toBe("Two");
  });

  it("restricts owner-only actions to the owner", async () => {
    const owner = await newUser();
    const other = await newUser();
    const c = await newCampaign(owner);
    const player = await ensurePlayer(db, other);
    await db.insert(campaignMembers).values({ campaignId: c.campaign_id, playerId: player.id, role: "player" });

    // A plain member can read and play...
    expect((await svc.sessionStart(db, other, { campaign_id: c.campaign_id })).campaign.name).toBe("Test Campaign");
    await svc.logEvent(db, other, { campaign_id: c.campaign_id, kind: "scene", text: "A member plays." });
    // ...but not change settings.
    await expect(svc.updateCampaign(db, other, { campaign_id: c.campaign_id, name: "Hijack" })).rejects.toThrow("owner");
    await expect(
      svc.setContentLimits(db, other, { campaign_id: c.campaign_id, limits: [{ topic: "Sexual violence", level: "allowed" }] }),
    ).rejects.toThrow("owner");
    const [row] = await db.select().from(contentLimits).where(eq(contentLimits.topic, "Sexual violence"));
    expect(row!.level).toBe("line");
  });

  it("updates a campaign and steers next_step by status", async () => {
    const u = await newUser();
    await newCampaign(u);
    await expect(svc.updateCampaign(db, u, {})).rejects.toThrow("Nothing to update");
    const active = await svc.updateCampaign(db, u, { status: "active", tone: "grim" });
    expect(active).toMatchObject({ status: "active", tone: "grim" });
    expect(active.next_step).toContain("run_session");
    expect((await svc.updateCampaign(db, u, { status: "paused" })).next_step).toContain("paused");
  });
});

describe("sessions and events", () => {
  it("opens a session, resumes it after a dropped chat, and starts the next after saving", async () => {
    const u = await newUser();
    const c = await newCampaign(u);
    await svc.updateCampaign(db, u, { status: "active" });

    const first = await svc.sessionStart(db, u, {});
    expect(first.session).toEqual({ number: 1, resumed: false });
    expect(first.last_session).toBeNull();

    await svc.logEvent(db, u, { kind: "scene", text: "The party reaches the harbour.", in_game_day: 3, in_game_time: "dusk" });

    // The chat drops without session_save; the next chat resumes.
    const resumed = await svc.sessionStart(db, u, {});
    expect(resumed.session).toEqual({ number: 1, resumed: true });
    expect(resumed.campaign).toMatchObject({ day: 3, time: "dusk" });
    expect(resumed.next_step).toContain("resuming");
    expect(resumed.recent_events.map((e) => e.text)).toContain("The party reaches the harbour.");

    const saved = await svc.sessionSave(db, u, { summary: "Reached the harbour.", next_hook: "Find the net-mender." });
    expect(saved).toEqual({ ok: true, session: 1, ended_on_day: 3 });
    await expect(svc.sessionSave(db, u, { summary: "again" })).rejects.toThrow("No open session");

    const second = await svc.sessionStart(db, u, {});
    expect(second.session).toEqual({ number: 2, resumed: false });
    expect(second.last_session).toEqual({ number: 1, summary: "Reached the harbour.", next_hook: "Find the net-mender." });
    expect(c.campaign_id).toBe(second.campaign.campaign_id);
  });

  it("logs without an explicit session_start by opening one", async () => {
    const u = await newUser();
    await newCampaign(u);
    const r = await svc.logEvent(db, u, { kind: "note", text: "Gunna is an old net-mender." });
    expect(r.session).toBe(1);
  });

  it("returns only the latest events, oldest first, and keeps the clock where the log left it", async () => {
    const u = await newUser();
    await newCampaign(u);
    for (let i = 1; i <= 14; i++) await svc.logEvent(db, u, { kind: "scene", text: `event ${i}`, ...(i === 14 && { in_game_day: 9 }) });
    const start = await svc.sessionStart(db, u, {});
    expect(start.recent_events).toHaveLength(10);
    expect(start.recent_events[0]!.text).toBe("event 5");
    expect(start.recent_events[9]!.text).toBe("event 14");
    expect(start.campaign.day).toBe(9);
    // Later events without a day inherit the current in-game day.
    await svc.logEvent(db, u, { kind: "scene", text: "no day given" });
    const [last] = (await svc.sessionStart(db, u, {})).recent_events.slice(-1);
    expect(last).toMatchObject({ text: "no day given", day: 9 });
  });
});

describe("search_canon", () => {
  it("finds matching events, ranks them, and stays within the campaign", async () => {
    const u = await newUser();
    const c1 = await newCampaign(u, "First");
    const c2 = await newCampaign(u, "Second");
    await svc.logEvent(db, u, { campaign_id: c1.campaign_id, kind: "note", text: "Gunna the net-mender lives by the harbour." });
    await svc.logEvent(db, u, { campaign_id: c1.campaign_id, kind: "scene", text: "A cold wind crosses the marsh." });
    await svc.logEvent(db, u, { campaign_id: c2.campaign_id, kind: "note", text: "Gunna is also a goat here." });

    const hits = await svc.searchCanon(db, u, { campaign_id: c1.campaign_id, query: "gunna" });
    expect(hits.matches).toHaveLength(1);
    expect(hits.matches[0]!.text).toContain("net-mender");
    expect((await svc.searchCanon(db, u, { campaign_id: c1.campaign_id, query: "net mender" })).matches).toHaveLength(1);
    expect((await svc.searchCanon(db, u, { campaign_id: c1.campaign_id, query: "dragon" })).matches).toEqual([]);
  });

  it("does not choke on odd query syntax", async () => {
    const u = await newUser();
    await newCampaign(u);
    for (const q of ['"unbalanced', "a & | b", "!!!", "x OR", "'; drop table events; --"]) {
      await expect(svc.searchCanon(db, u, { query: q })).resolves.toHaveProperty("matches");
    }
  });

  it("ignores events marked non-canon", async () => {
    const u = await newUser();
    const c = await newCampaign(u);
    await svc.logEvent(db, u, { kind: "note", text: "A wolf named Ferris." });
    await db.update(events).set({ canon: false }).where(eq(events.campaignId, c.campaign_id));
    expect((await svc.searchCanon(db, u, { query: "Ferris" })).matches).toEqual([]);
  });
});

describe("content limits", () => {
  it("changes limits case-insensitively, adds new topics, and logs only real changes", async () => {
    const u = await newUser();
    const c = await newCampaign(u);

    const unchanged = await svc.setContentLimits(db, u, { limits: [{ topic: "sexual content", level: "veil" }] });
    expect(unchanged.changed).toEqual([]);
    const noEvents = await db.select().from(events).where(eq(events.campaignId, c.campaign_id));
    expect(noEvents).toHaveLength(0);

    const result = await svc.setContentLimits(db, u, {
      limits: [
        { topic: "GRAPHIC GORE", level: "line", note: "None at all." },
        { topic: "Spiders", level: "line" },
      ],
    });
    expect(result.changed).toEqual(["GRAPHIC GORE: line", "Spiders: line"]);
    const gore = result.content_limits.filter((l) => l.topic.toLowerCase() === "graphic gore");
    expect(gore).toEqual([{ topic: "Graphic gore", level: "line", note: "None at all." }]);
    expect(result.content_limits).toHaveLength(DEFAULT_CONTENT_LIMITS.length + 1);

    const logged = await db.select().from(events).where(eq(events.campaignId, c.campaign_id));
    expect(logged).toHaveLength(1);
    expect(logged[0]!.text).toContain("Spiders: line");
  });

  it("includes the limits in the session briefing", async () => {
    const u = await newUser();
    await newCampaign(u);
    const start = await svc.sessionStart(db, u, {});
    expect(start.content_limits).toHaveLength(DEFAULT_CONTENT_LIMITS.length);
    expect(start.content_limits.find((l) => l.topic === "Sexual violence")?.level).toBe("line");
  });
});
