import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as svc from "../src/campaign/service.js";
import { CALENDAR, db, pool, sceneFactory, setup } from "./helpers.js";

const { scene, teardown } = sceneFactory();
beforeAll(setup);
afterAll(async () => {
  await teardown();
  await pool.end();
});

/** A campaign that is active, on day 11, with the calendar set. */
async function dated(withMember = false) {
  const s = await scene(withMember);
  await svc.updateCampaign(db, s.owner, { status: "active" });
  await svc.logEvent(db, s.owner, { kind: "note", text: "Start.", in_game_day: 11 });
  await svc.setCalendar(db, s.owner, { calendar: CALENDAR });
  return s;
}

describe("calendar", () => {
  it("sets a calendar and speaks in dates, seasons and the moon", async () => {
    const s = await scene();
    await svc.logEvent(db, s.owner, { kind: "note", text: "Start.", in_game_day: 11 });
    const res = (await svc.setCalendar(db, s.owner, { calendar: CALENDAR })) as Record<string, unknown>;
    expect(res).toMatchObject({ ok: true, day: 11, date: "Hearthday, 14th of Reedwane, 412 of the Tidewives", season: "autumn" });

    await svc.logEvent(db, s.owner, { kind: "scene", text: "A later scene.", in_game_day: 15 });
    const start = await svc.sessionStart(db, s.owner, {});
    expect(start.campaign).toMatchObject({ day: 15, date: "Netday, 18th of Reedwane, 412 of the Tidewives", season: "autumn", moon: "new moon" });
    const [first, last] = [start.recent_events[0]!, start.recent_events.at(-1)!];
    expect(first).toMatchObject({ day: 11, date: "14 Reedwane" });
    expect(last).toMatchObject({ day: 15, date: "18 Reedwane" });
  });

  it("explains an invalid calendar", async () => {
    const s = await scene();
    await expect(svc.setCalendar(db, s.owner, { calendar: { ...CALENDAR, anchor: { ...CALENDAR.anchor, month: "Nope" } } })).rejects.toThrow(/anchor\.month: Not one of the months: Reedwane, Saltfall, Greyfrost/);
    await expect(svc.setCalendar(db, s.owner, { calendar: { ...CALENDAR, anchor: { ...CALENDAR.anchor, date: 31 } } })).rejects.toThrow(/only 30 days/);
    await expect(svc.setCalendar(db, s.owner, { calendar: { months: [] } })).rejects.toThrow("not valid");
    expect((await svc.sessionStart(db, s.owner, {})).campaign).not.toHaveProperty("date");
  });

  it("is owner only, and tells an active campaign without one to set it up", async () => {
    const s = await scene(true);
    await expect(svc.setCalendar(db, s.member!, { calendar: CALENDAR })).rejects.toThrow("owner");
    await svc.updateCampaign(db, s.owner, { status: "active" });
    await svc.setSecret(db, s.owner, { title: "Plot", text: "x" });
    expect((await svc.sessionStart(db, s.owner, {})).next_step).toContain("get_guide('calendar')");
    // A member is not asked to set one up.
    expect((await svc.sessionStart(db, s.member!, {})).next_step).not.toContain("calendar");
    await svc.setCalendar(db, s.owner, { calendar: CALENDAR });
    expect((await svc.sessionStart(db, s.owner, {})).next_step).not.toContain("calendar");
  });
});

describe("advance_time", () => {
  it("moves forward, reports the date, and never moves backwards", async () => {
    const s = await dated();
    const r = (await svc.advanceTime(db, s.owner, { days: 4, time: "dusk" })) as Record<string, unknown>;
    expect(r).toMatchObject({ day: 15, date: "Netday, 18th of Reedwane, 412 of the Tidewives", moon: "new moon", time: "dusk" });
    expect(await svc.advanceTime(db, s.owner, { to_day: 41 })).toMatchObject({ day: 41, date: expect.stringContaining("14th of Saltfall") });
    await expect(svc.advanceTime(db, s.owner, { to_day: 20 })).rejects.toThrow("only moves forward");
    await expect(svc.advanceTime(db, s.owner, { days: 1, to_day: 50 })).rejects.toThrow("either");
    await expect(svc.advanceTime(db, s.owner, {})).rejects.toThrow("Pass days");
    // A new day clears the time of day; the same day keeps it.
    expect((await svc.sessionStart(db, s.owner, {})).campaign.time).toBeNull();
    await svc.advanceTime(db, s.owner, { time: "noon" });
    await svc.advanceTime(db, s.owner, { days: 0 });
    expect((await svc.sessionStart(db, s.owner, {})).campaign.time).toBe("noon");
  });

  it("works with day numbers when there is no calendar", async () => {
    const s = await scene();
    const r = (await svc.advanceTime(db, s.owner, { days: 3 })) as Record<string, unknown>;
    expect(r).toMatchObject({ day: 4 });
    expect(r).not.toHaveProperty("date");
    await svc.setClock(db, s.owner, { name: "The tide", due_day: 6 }, false);
    expect(((await svc.advanceTime(db, s.owner, { days: 1 })) as { clocks_soon: unknown[] }).clocks_soon).toEqual([{ name: "The tide", due: "day 6", in_days: 1 }]);
  });

  it("flags visible deadlines that are close or due, but only visible ones", async () => {
    const s = await dated();
    await svc.setClock(db, s.owner, { name: "Dark moon tide", due_day: 15, note: "Sunny walks the sands." }, false);
    await svc.setClock(db, s.owner, { name: "Far deadline", due_day: 40 }, false);
    await svc.setClock(db, s.owner, { name: "QUOKKA7 the ritual", due_day: 14, note: "QUOKKA7 happens" }, true);

    const soon = (await svc.advanceTime(db, s.owner, { days: 2 })) as Record<string, unknown>;
    expect(soon.clocks_soon).toEqual([{ name: "Dark moon tide", due: "18 Reedwane", in_days: 2 }]);
    expect(soon).not.toHaveProperty("clocks_due");

    const due = (await svc.advanceTime(db, s.owner, { days: 3 })) as { clocks_due: Array<Record<string, unknown>> };
    expect(due.clocks_due).toEqual([{ name: "Dark moon tide", due: "18 Reedwane", overdue_by_days: 1, note: "Sunny walks the sands." }]);
    // The hidden clock is long overdue, yet nothing about it is in the result.
    expect(JSON.stringify(due)).not.toContain("QUOKKA7");
    expect(JSON.stringify(due)).not.toContain("ritual");
    expect(JSON.stringify(due)).toContain("dm_get_clocks");

    // Once resolved it stops being reported.
    await svc.setClock(db, s.owner, { name: "Dark moon tide", status: "done" }, false);
    expect(await svc.advanceTime(db, s.owner, { days: 1 })).not.toHaveProperty("clocks_due");
  });

  it("is owner only", async () => {
    const s = await dated(true);
    await expect(svc.advanceTime(db, s.member!, { days: 1 })).rejects.toThrow("owner");
  });
});

describe("clocks", () => {
  it("keeps visible and hidden clocks in separate name spaces", async () => {
    const s = await dated();
    await svc.setClock(db, s.owner, { name: "The tide", due_day: 15, note: "public" }, false);
    await svc.setClock(db, s.owner, { name: "The tide", due_day: 13, note: "QUOKKA7 hidden" }, true);

    const visible = await svc.getClocks(db, s.owner, {}, false);
    expect(visible).toEqual([{ name: "The tide", status: "active", due: "18 Reedwane", days_left: 4, note: "public" }]);
    const hidden = await svc.getClocks(db, s.owner, {}, true);
    expect(hidden).toEqual([{ name: "The tide", status: "active", due: "16 Reedwane", days_left: 2, note: "QUOKKA7 hidden" }]);

    // Updating the visible one leaves the hidden one alone, and vice versa.
    await svc.setClock(db, s.owner, { name: "the tide", note: "public v2" }, false);
    expect((await svc.getClocks(db, s.owner, {}, true))[0]!.note).toBe("QUOKKA7 hidden");
    expect(JSON.stringify(await svc.getClocks(db, s.owner, { status: "all" }, false))).not.toContain("QUOKKA7");
  });

  it("tracks progress clocks and validates input", async () => {
    const s = await scene();
    await expect(svc.setClock(db, s.owner, { name: "Empty" }, false)).rejects.toThrow("due_day");
    await expect(svc.setClock(db, s.owner, { name: "Over", segments: 4, filled: 5 }, false)).rejects.toThrow("cannot be more");
    await svc.setClock(db, s.owner, { name: "Mend the boat", segments: 6, filled: 2 }, false);
    expect((await svc.getClocks(db, s.owner, {}, false))[0]).toMatchObject({ progress: "2/6" });
    await svc.setClock(db, s.owner, { name: "Mend the boat", filled: 6 }, false);
    await expect(svc.setClock(db, s.owner, { name: "Mend the boat", filled: 7 }, false)).rejects.toThrow("cannot be more");
    await expect(svc.setClock(db, s.owner, { name: "Mend the boat" }, false)).rejects.toThrow("Nothing to update");
    expect(await svc.getClocks(db, s.owner, { due_only: true }, false)).toHaveLength(1); // a full track counts as due
  });

  it("filters by status and due, and shows what has passed", async () => {
    const s = await dated();
    await svc.setClock(db, s.owner, { name: "Soon", due_day: 12 }, false);
    await svc.setClock(db, s.owner, { name: "Later", due_day: 30 }, false);
    await svc.setClock(db, s.owner, { name: "Old", due_day: 5, status: "missed" }, false);
    expect((await svc.getClocks(db, s.owner, {}, false)).map((c) => c.name)).toEqual(["Soon", "Later"]);
    expect((await svc.getClocks(db, s.owner, { status: "missed" }, false)).map((c) => c.name)).toEqual(["Old"]);
    expect((await svc.getClocks(db, s.owner, { status: "all" }, false)).map((c) => c.name)).toEqual(["Old", "Soon", "Later"]);
    await svc.advanceTime(db, s.owner, { days: 2 });
    expect((await svc.getClocks(db, s.owner, { due_only: true }, false)).map((c) => `${c.name}:${c.days_left}`)).toEqual(["Soon:-1"]);
  });

  it("restricts writes and hidden reads to the owner but lets members see visible clocks", async () => {
    const s = await dated(true);
    await svc.setClock(db, s.owner, { name: "Deadline", due_day: 20 }, false);
    await svc.setClock(db, s.owner, { name: "Secret deadline", due_day: 20 }, true);
    expect(await svc.getClocks(db, s.member!, {}, false)).toHaveLength(1);
    await expect(svc.getClocks(db, s.member!, {}, true)).rejects.toThrow("owner");
    await expect(svc.setClock(db, s.member!, { name: "X", due_day: 1 }, false)).rejects.toThrow("owner");
    await expect(svc.setClock(db, s.member!, { name: "X", due_day: 1 }, true)).rejects.toThrow("owner");
  });

  it("copes with two simultaneous saves of the same new clock", async () => {
    const s = await scene();
    const out = (await Promise.all([
      svc.setClock(db, s.owner, { name: "Race", due_day: 3 }, false),
      svc.setClock(db, s.owner, { name: "Race", due_day: 4 }, false),
    ])) as Array<{ action: string }>;
    expect(out.map((r) => r.action).sort()).toEqual(["created", "updated"]);
  });

  it("shows visible clocks, and only those, in the session briefing", async () => {
    const s = await dated();
    await svc.setClock(db, s.owner, { name: "Dark moon tide", due_day: 15 }, false);
    await svc.setClock(db, s.owner, { name: "QUOKKA7 ritual", due_day: 13 }, true);
    const start = await svc.sessionStart(db, s.owner, {});
    expect(start.clocks).toEqual([{ name: "Dark moon tide", due: "18 Reedwane", days_left: 4 }]);
    expect(JSON.stringify(start)).not.toContain("QUOKKA7");
  });
});

describe("quests", () => {
  it("tracks goals, favours and mysteries, and shows the active ones in the briefing", async () => {
    const s = await dated();
    await svc.upsertNpc(db, s.owner, { name: "Gunna" });
    expect(await svc.upsertQuest(db, s.owner, { title: "Free Brynja and Sunny", kind: "main", objective: "Reach St. Ellowen's before the dark moon.", due_day: 15 })).toMatchObject({ action: "created", kind: "main" });
    await svc.upsertQuest(db, s.owner, { title: "Return Gunna's net", kind: "favour", giver: "gunna", owed: "from_player", reward: "A story" });
    await svc.upsertQuest(db, s.owner, { title: "Who paid Marsden?", kind: "mystery", objective: "Who hired the six raiders?" });

    const start = await svc.sessionStart(db, s.owner, {});
    expect(start.quests).toEqual([
      { title: "Free Brynja and Sunny", kind: "main", objective: "Reach St. Ellowen's before the dark moon.", due: "18 Reedwane" },
      { title: "Return Gunna's net", kind: "favour", giver: "Gunna", reward: "A story", owed: "from_player" },
      { title: "Who paid Marsden?", kind: "mystery", objective: "Who hired the six raiders?" },
    ]);

    await svc.upsertQuest(db, s.owner, { title: "Return Gunna's net", status: "completed", notes: "She smiled." });
    expect((await svc.sessionStart(db, s.owner, {})).quests!.map((q) => q.title)).toEqual(["Free Brynja and Sunny", "Who paid Marsden?"]);
    expect(await svc.getQuests(db, s.owner, { status: "completed" })).toEqual([expect.objectContaining({ title: "Return Gunna's net", status: "completed", notes: "She smiled." })]);
    expect(await svc.getQuests(db, s.owner, { status: "all" })).toHaveLength(3);
  });

  it("guards near-duplicate titles, unknown givers and empty updates, and can rename", async () => {
    const s = await scene();
    await svc.upsertQuest(db, s.owner, { title: "Find the key" });
    expect(await svc.upsertQuest(db, s.owner, { title: "Find the keys" })).toMatchObject({ action: "not_saved" });
    expect(await svc.upsertQuest(db, s.owner, { title: "Find the keys", confirm_new: true })).toMatchObject({ action: "created" });
    await expect(svc.upsertQuest(db, s.owner, { title: "Find the key" })).rejects.toThrow("Nothing to update");
    await expect(svc.upsertQuest(db, s.owner, { title: "Find the key", giver: "Nobody" })).rejects.toThrow(/No NPC called "Nobody".*upsert_npc/);
    await expect(svc.upsertQuest(db, s.owner, { title: "Find the key", new_title: "find the keys" })).rejects.toThrow("already called");
    expect(await svc.upsertQuest(db, s.owner, { title: "Find the key", new_title: "Find the brass key" })).toMatchObject({ title: "Find the brass key" });
  });

  it("is owner-write and member-read", async () => {
    const s = await scene(true);
    await svc.upsertQuest(db, s.owner, { title: "Public goal" });
    await expect(svc.upsertQuest(db, s.member!, { title: "Hijack" })).rejects.toThrow("owner");
    expect(await svc.getQuests(db, s.member!, {})).toHaveLength(1);
  });
});
