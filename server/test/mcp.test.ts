import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { campaigns } from "../src/db/schema.js";
import { defaultGuides, getGuide, guidesFolder, loadGuides } from "../src/mcp/guides.js";
import { CALENDAR, callTool, cleanup, db, makeApp, makeUser, mcpCall, pool, setup, signIn } from "./helpers.js";

const userIds: string[] = [];
const campaignIds: string[] = [];
const app = makeApp();

async function login() {
  const { user, email, password } = await makeUser();
  userIds.push(user.id);
  const { token } = await signIn(app, email, password);
  return token.body.access_token as string;
}

beforeAll(setup);
afterAll(async () => {
  if (campaignIds.length) await db.delete(campaigns).where(inArray(campaigns.id, campaignIds));
  await cleanup(userIds);
  await pool.end();
});

describe("tools over /mcp", () => {
  it("lists the tools", async () => {
    const bearer = await login();
    const { rpc } = await mcpCall(app, bearer, "tools/list");
    const names = rpc.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(
      [
        "add_names", "advance_time", "create_campaign", "dm_end_encounter", "dm_get_clocks", "dm_get_clues", "dm_get_secrets", "dm_set_clock", "dm_set_clue", "dm_set_secret", "dm_review_known", "dm_roll", "dm_roll_table", "dm_set_table", "dm_start_encounter", "dm_update_encounter", "suggest_names", "get_clocks", "get_quests",
        "set_calendar", "set_clock", "upsert_quest", "get_character", "get_content_limits", "get_guide", "get_location", "get_npc", "list_campaigns",
        "log_event", "retcon_event", "search_canon", "session_save", "session_start", "set_content_limits", "update_campaign",
        "get_faction", "set_known", "update_reputation", "upsert_character", "upsert_faction", "upsert_location", "upsert_npc",
      ].sort(),
    );
    const readOnly = rpc.result.tools.filter((t: { annotations?: { readOnlyHint?: boolean } }) => t.annotations?.readOnlyHint);
    expect(readOnly.map((t: { name: string }) => t.name).sort()).toEqual(
      ["dm_get_clocks", "dm_get_clues", "dm_get_secrets", "dm_review_known", "get_character", "get_clocks", "get_content_limits", "get_faction", "get_guide", "get_location", "get_npc", "get_quests", "list_campaigns", "search_canon"],
    );
  });

  it("plays a short session end to end as one user, and isolates a second user", async () => {
    const a = await login();
    const b = await login();

    const created = (await callTool(app, a, "create_campaign", { name: "Over HTTP", tone: "grim" })).json();
    campaignIds.push(created.campaign_id);
    expect(created.status).toBe("setup");

    expect((await callTool(app, a, "update_campaign", { status: "active" })).json().next_step).toContain("run_session");
    const start = (await callTool(app, a, "session_start")).json();
    expect(start.session).toEqual({ number: 1, resumed: false });
    expect(start.content_limits.length).toBeGreaterThan(5);

    const logged = (await callTool(app, a, "log_event", { kind: "scene", text: "Farreikr reaches Thornquay.", in_game_day: 11 })).json();
    expect(logged.ok).toBe(true);
    const found = (await callTool(app, a, "search_canon", { query: "Thornquay" })).json();
    expect(found.matches).toHaveLength(1);
    expect((await callTool(app, a, "session_save", { summary: "Arrived.", next_hook: "Meet Gunna." })).json().ok).toBe(true);

    // User B sees nothing of A's, and cannot address it by id.
    expect((await callTool(app, b, "list_campaigns")).json()).toEqual([]);
    const denied = await callTool(app, b, "session_start", { campaign_id: created.campaign_id });
    expect(denied.isError).toBe(true);
    expect(denied.text).toBe("Campaign not found.");
    const noCampaign = await callTool(app, b, "session_start");
    expect(noCampaign.isError).toBe(true);
    expect(noCampaign.text).toContain("create_campaign");
  });

  it("saves and reads world data over /mcp, with secrets only on request", async () => {
    const bearer = await login();
    const created = (await callTool(app, bearer, "create_campaign", { name: "World over HTTP" })).json();
    campaignIds.push(created.campaign_id);

    await callTool(app, bearer, "upsert_location", { name: "Thornquay", kind: "town", public_description: "A fishing village.", known_state: "visited" });
    const npc = await callTool(app, bearer, "upsert_npc", { name: "Gunna", role: "net-mender", location: "Thornquay", known_state: "met" });
    expect(npc.json()).toMatchObject({ action: "created", name: "Gunna" });

    // Secrets go through the dm_* tools only, and nothing else ever returns them.
    const saved = await callTool(app, bearer, "dm_set_secret", { title: "Gunna", text: "QUOKKA7 knows the sea-stair.", about: { type: "npc", name: "Gunna" } });
    expect(saved.json()).toMatchObject({ action: "created" });
    expect(saved.text).not.toContain("QUOKKA7");
    expect((await callTool(app, bearer, "dm_get_secrets")).json()).toEqual([
      { title: "Gunna", status: "hidden", about: "npc: Gunna", clues: { unfound: 0, found: 0 }, text: "QUOKKA7 knows the sea-stair." },
    ]);
    for (const [tool, args] of [["get_npc", { name: "Gunna" }], ["get_location", { name: "Thornquay" }], ["search_canon", { query: "stair" }], ["session_start", {}]] as const) {
      expect((await callTool(app, bearer, tool, args)).text, tool).not.toContain("QUOKKA7");
    }
    expect((await callTool(app, bearer, "get_location", { name: "Thornquay" })).json().npcs_here).toEqual([{ name: "Gunna", role: "net-mender", status: "alive", known_state: "met" }]);
    expect((await callTool(app, bearer, "upsert_npc", { name: "Gunna", location: null })).json().action).toBe("updated");

    const similar = (await callTool(app, bearer, "upsert_npc", { name: "Gunnar" })).json();
    expect(similar.action).toBe("not_saved");

    await callTool(app, bearer, "upsert_character", { name: "Farreikr", class_name: "Ranger", hp_max: 24, inventory_add: [{ name: "Longbow" }] });
    expect((await callTool(app, bearer, "get_character")).json()).toMatchObject({ name: "Farreikr", hp: "24/24" });

    await callTool(app, bearer, "log_event", { kind: "scene", text: "Farreikr meets Gunna." });
    const id = (await callTool(app, bearer, "session_start")).json().recent_events.at(-1).id;
    expect((await callTool(app, bearer, "retcon_event", { event_id: id, correction: "He did not meet her." })).json().ok).toBe(true);
    const bad = await callTool(app, bearer, "retcon_event", { event_id: "zz", correction: "x" });
    expect(bad.isError).toBe(true);
  });

  it("runs time, clocks, quests and clues over /mcp without leaking hidden ones", async () => {
    const bearer = await login();
    const created = (await callTool(app, bearer, "create_campaign", { name: "Time over HTTP" })).json();
    campaignIds.push(created.campaign_id);
    await callTool(app, bearer, "update_campaign", { status: "active" });
    await callTool(app, bearer, "log_event", { kind: "note", text: "Start.", in_game_day: 11 });

    // A bad calendar is refused; a good one is accepted and the date appears in session_start.
    const bad = await mcpCall(app, bearer, "tools/call", { name: "set_calendar", arguments: { calendar: { ...CALENDAR, anchor: { ...CALENDAR.anchor, month: "Nope" } } } });
    expect(bad.rpc.result?.isError || bad.rpc.error).toBeTruthy();
    expect((await callTool(app, bearer, "set_calendar", { calendar: CALENDAR })).json()).toMatchObject({ ok: true, date: "Hearthday, 14th of Reedwane, 412 of the Tidewives" });
    expect((await callTool(app, bearer, "session_start")).json().campaign.date).toContain("14th of Reedwane");

    await callTool(app, bearer, "set_clock", { name: "Dark moon tide", due_day: 15 });
    await callTool(app, bearer, "dm_set_clock", { name: "QUOKKA7 ritual", due_day: 13, note: "QUOKKA7 the Prior begins" });
    await callTool(app, bearer, "upsert_quest", { title: "Free the captives", kind: "main", due_day: 15 });
    await callTool(app, bearer, "dm_set_secret", { title: "The Prior", text: "QUOKKA7 truth." });
    await callTool(app, bearer, "dm_set_clue", { title: "Ledger", text: "QUOKKA7 in the cellar.", secret: "The Prior" });

    const advanced = await callTool(app, bearer, "advance_time", { days: 5 });
    expect(advanced.json()).toMatchObject({ day: 16, clocks_due: [{ name: "Dark moon tide", overdue_by_days: 1 }] });
    for (const [tool, args] of [["advance_time", { days: 0 }], ["get_clocks", { status: "all" }], ["get_quests", {}], ["session_start", {}], ["search_canon", { query: "QUOKKA7" }]] as const) {
      expect((await callTool(app, bearer, tool, args)).text, tool).not.toContain("QUOKKA7");
    }
    expect((await callTool(app, bearer, "dm_get_clocks", { due_only: true })).json()).toEqual([expect.objectContaining({ name: "QUOKKA7 ritual", days_left: -3 })]);

    const found = (await callTool(app, bearer, "dm_set_clue", { title: "Ledger", status: "found", learned: "A ledger shows payments from the priory." })).json();
    expect(found).toMatchObject({ status: "found", recorded_discovery: true });
    expect((await callTool(app, bearer, "search_canon", { query: "ledger payments" })).json().matches[0]).toMatchObject({ type: "event", kind: "discovery" });
    const missing = await callTool(app, bearer, "dm_set_clue", { title: "Ledger 2", text: "x", secret: "Nope" });
    expect(missing.isError).toBe(true);
  });

  it("draws names, rolls dice and tables, and runs a fight over /mcp", async () => {
    const bearer = await login();
    const created = (await callTool(app, bearer, "create_campaign", { name: "Fight over HTTP" })).json();
    campaignIds.push(created.campaign_id);
    await callTool(app, bearer, "update_campaign", { status: "active" });
    await callTool(app, bearer, "upsert_character", { name: "Farreikr", class_name: "Ranger", hp_current: 24, hp_max: 24, armor_class: 14 });

    // Names: list cultures, then draw; a repeat call never repeats a name.
    expect((await callTool(app, bearer, "suggest_names")).json().cultures.length).toBeGreaterThan(3);
    const first = (await callTool(app, bearer, "suggest_names", { culture: "norse", kind: "male", count: 5 })).json();
    const second = (await callTool(app, bearer, "suggest_names", { culture: "norse", kind: "male", count: 5 })).json();
    expect(new Set([...first.names, ...second.names]).size).toBe(10);
    expect((await callTool(app, bearer, "suggest_names", { culture: "nowhere" })).isError).toBe(true);
    expect((await callTool(app, bearer, "add_names", { culture: "marshfolk", kind: "male", names: ["Reedwick"] })).json()).toMatchObject({ added: 1 });

    // DM-side randomness.
    expect((await callTool(app, bearer, "dm_roll_table")).json().tables.length).toBeGreaterThan(5);
    expect((await callTool(app, bearer, "dm_roll_table", { table: "tavern_talk", count: 2 })).json().results).toHaveLength(2);
    const roll = (await callTool(app, bearer, "dm_roll", { expression: "1d20+4", mode: "advantage" })).json();
    expect(roll.rolls).toHaveLength(2);
    expect(roll.total).toBeGreaterThanOrEqual(5);
    expect((await callTool(app, bearer, "dm_roll", { expression: "3d6", times: 3 })).json().results).toHaveLength(3);
    expect((await callTool(app, bearer, "dm_roll", { expression: "banana" })).isError).toBe(true);

    // A fight, including resuming it.
    const begun = (await callTool(app, bearer, "dm_start_encounter", {
      name: "Wolves at the ford",
      combatants: [{ name: "Farreikr", side: "party", initiative: 14 }, { name: "Wolf", count: 2, hp: 11, ac: 13, initiative: 12, notes: "QUOKKA7 pack tactics" }],
    })).json();
    expect(begun.order.map((c: { name: string }) => c.name)).toEqual(["Farreikr", "Wolf 1", "Wolf 2"]);
    const hit = (await callTool(app, bearer, "dm_update_encounter", { changes: [{ name: "Wolf 1", damage: 11 }, { name: "Farreikr", damage: 5, add_conditions: ["prone"] }], next_turn: true })).json();
    expect(hit.turn).toBe("Wolf 2"); // Wolf 1 is down and skipped
    expect(hit.order[0]).toMatchObject({ name: "Farreikr", hp: "19/24", conditions: ["prone"] });

    const briefing = (await callTool(app, bearer, "session_start")).json();
    expect(briefing.encounter).toMatchObject({ in_progress: true });
    expect(briefing.next_step).toContain("dm_update_encounter");
    expect((await callTool(app, bearer, "get_character")).json().hp).toBe("19/24"); // the sheet followed the fight
    for (const [tool, args] of [["session_start", {}], ["get_character", {}], ["search_canon", { query: "QUOKKA7" }]] as const) {
      expect((await callTool(app, bearer, tool, args)).text, tool).not.toContain("QUOKKA7");
    }
    expect((await callTool(app, bearer, "dm_update_encounter", {})).json().turn).toBe("Wolf 2");
    expect((await callTool(app, bearer, "dm_update_encounter", { changes: [{ name: "Wolf 2", damage: 11 }] })).json().notices.join(" ")).toContain("Every enemy is down");
    expect((await callTool(app, bearer, "dm_end_encounter", { outcome: "The wolves are driven off." })).json()).toMatchObject({ ok: true, defeated: ["Wolf 1", "Wolf 2"] });
    expect((await callTool(app, bearer, "dm_update_encounter", {})).isError).toBe(true);
    expect((await callTool(app, bearer, "session_start")).json()).not.toHaveProperty("encounter");
  });

  it("rejects bad input with a protocol error, not a crash", async () => {
    const bearer = await login();
    const { rpc } = await mcpCall(app, bearer, "tools/call", { name: "log_event", arguments: { kind: "retcon", text: "x" } });
    expect(rpc.result?.isError || rpc.error).toBeTruthy();
    const bad = await mcpCall(app, bearer, "tools/call", { name: "session_start", arguments: { campaign_id: "not-a-uuid" } });
    expect(bad.rpc.result?.isError || bad.rpc.error).toBeTruthy();
  });
});

describe("guides", () => {
  it("loads the shipped guides, each with a description", () => {
    const guides = defaultGuides();
    expect([...guides.keys()].sort()).toEqual([
      "build_campaign", "build_character", "build_world", "calendar", "dm_style", "end_session", "new_campaign", "overview", "reconcile_known", "run_combat", "run_session",
    ]);
    for (const g of guides.values()) {
      expect(g.description.length).toBeGreaterThan(10);
      expect(g.body.length).toBeGreaterThan(200);
    }
  });

  it("lists topics and reports an unknown one helpfully", () => {
    const guides = defaultGuides();
    const list = getGuide(guides, undefined);
    for (const t of guides.keys()) expect(list).toContain(`- ${t}:`);
    expect(() => getGuide(guides, "nope")).toThrow(/No guide called "nope".*run_session/);
    expect(getGuide(guides, "run_session")).toContain("log_event");
    expect(getGuide(guides, "run_session")).not.toContain("description:");
  });

  it("serves a guide through get_guide", async () => {
    const bearer = await login();
    const listing = await callTool(app, bearer, "get_guide");
    expect(listing.text).toContain("new_campaign");
    const guide = await callTool(app, bearer, "get_guide", { topic: "end_session" });
    expect(guide.text).toContain("session_save");
    const missing = await callTool(app, bearer, "get_guide", { topic: "nope" });
    expect(missing.isError).toBe(true);
  });

  it("only references guides and tools that exist", async () => {
    const bearer = await login();
    const { rpc } = await mcpCall(app, bearer, "tools/list");
    const tools = new Set<string>(rpc.result.tools.map((t: { name: string }) => t.name));
    const topics = new Set(defaultGuides().keys());
    const sources = [...defaultGuides().values()].map((g) => g.body);
    sources.push(readFileSync(new URL("../src/campaign/service.ts", import.meta.url), "utf8"));
    for (const src of sources) {
      for (const m of src.matchAll(/get_guide\('([a-z_]+)'\)/g)) expect(topics, `guide ${m[1]}`).toContain(m[1]);
    }
    // Every tool named in the overview's tool table is real.
    const overview = defaultGuides().get("overview")!.body;
    for (const row of overview.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| Purpose") && !l.startsWith("|---"))) {
      for (const m of row.matchAll(/`([a-z_]+)`/g)) expect(tools, `tool ${m[1]}`).toContain(m[1]);
    }
  });

  it("rejects a guide file without a description header", () => {
    expect(() => loadGuides(new URL("./fixtures/bad-guides", import.meta.url).pathname)).toThrow(/description/);
    expect(guidesFolder.endsWith("/guides")).toBe(true);
  });
});
