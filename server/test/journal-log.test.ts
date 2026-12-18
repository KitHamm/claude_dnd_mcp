import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import request from "supertest";
import * as svc from "../src/campaign/service.js";
import { campaigns, events } from "../src/db/schema.js";
import { CALENDAR, db, makeApp, pool, sceneFactory, setup } from "./helpers.js";

const { scene, teardown } = sceneFactory();
const app = makeApp();
beforeAll(setup);
afterAll(async () => {
  await teardown();
  await pool.end();
});

const csrfOf = (text: string) => /name="csrf" value="([^"]+)"/.exec(text)?.[1] ?? "";
async function login(email: string, password: string) {
  const agent = request.agent(app);
  const page = await agent.get("/journal/login");
  await agent.post("/journal/login").type("form").send({ csrf: csrfOf(page.text), email, password });
  return agent;
}
const enc = encodeURIComponent;
const MARK = "QUOKKA7";

/** A campaign with a calendar, people, places and groups in every known state, quests, and hidden material. */
async function story(opts: { calendar?: boolean } = {}) {
  const s = await scene(true);
  const o = s.owner;
  await svc.updateCampaign(db, o, { status: "active" });
  if (opts.calendar !== false) await svc.setCalendar(db, o, { calendar: CALENDAR });
  await svc.upsertCharacter(db, o, { name: "Farreikr", class_name: "Ranger" });

  await svc.upsertNpc(db, o, { name: "Gunna", role: "net-mender", known_state: "met", public_description: "Old and sharp-eyed; she mends fishing nets." });
  await svc.upsertNpc(db, o, { name: "Hale", role: "agent", known_state: "heard_of", public_description: "HEARDONLY ferrymen words." });
  await svc.upsertNpc(db, o, { name: "Zorvath", role: "UNKNOWNROLE", known_state: "unknown", public_description: "UNKNOWNDESC words." });
  await svc.upsertLocation(db, o, { name: "Thornquay", kind: "town", known_state: "visited", public_description: "A harbour village of slate roofs." });
  await svc.upsertLocation(db, o, { name: "St. Ellowen's", kind: "poi", known_state: "named", public_description: "NAMEDPLACE hospice words." });
  await svc.upsertLocation(db, o, { name: "Hidden Cellar", kind: "dungeon", known_state: "unknown", public_description: "UNKNOWNPLACE words." });
  await svc.upsertFaction(db, o, { name: "The Wardens", known_state: "known", public_description: "The crown's road officers." });
  await svc.upsertFaction(db, o, { name: "The Long Pilgrims", kind: "order", known_state: "named", public_description: "NAMEDGROUP grey-cloak words." });
  await svc.upsertFaction(db, o, { name: "The Secret Order", known_state: "unknown", public_description: "UNKNOWNGROUP words." });

  await svc.setSecret(db, o, { title: "The truth", text: `${MARK} secret plot` });
  await svc.setClue(db, o, { title: "Ledger", text: `${MARK} clue text` });
  await svc.setClock(db, o, { name: `${MARK} hidden clock`, due_day: 13 }, true);
  await svc.setTable(db, o, { name: "hidden_table", entries: [`${MARK} table entry`] });
  return s;
}

describe("the log", () => {
  it("groups entries by calendar date, newest day first and in order within a day, with undated ones last", async () => {
    const s = await story();
    const o = s.owner;
    await db.insert(events).values({ campaignId: s.campaign, kind: "discovery", text: "An old fact from before.", inGameDay: null });
    await svc.logEvent(db, o, { kind: "scene", text: "Morning: reached the quay.", in_game_day: 11, in_game_time: "morning" });
    await svc.logEvent(db, o, { kind: "scene", text: "Evening: met Gunna.", in_game_day: 11, in_game_time: "evening" });
    await svc.logEvent(db, o, { kind: "combat", text: "Wolves at the ford.", in_game_day: 12, in_game_time: "dusk" });
    const t = (await (await login(s.email, s.password)).get("/journal/log")).text;
    const at = (needle: string) => t.indexOf(needle);

    expect(t).toContain("Gullday, 15th of Reedwane, 412 of the Tidewives"); // day 12
    expect(t).toContain("Hearthday, 14th of Reedwane, 412 of the Tidewives"); // day 11
    expect(t).toContain("Earlier");
    expect(at("15th of Reedwane")).toBeLessThan(at("14th of Reedwane")); // newest day first
    expect(at("14th of Reedwane")).toBeLessThan(at("Earlier"));
    expect(at("Morning: reached the quay.")).toBeLessThan(at("Evening: met Gunna.")); // chronological within a day
    expect(t).toContain("Fight"); // the kind label shows for anything but plain story
    expect(t).toContain("dusk");
  });

  it("uses day numbers without a calendar", async () => {
    const s = await story({ calendar: false });
    await svc.logEvent(db, s.owner, { kind: "scene", text: "Something happened.", in_game_day: 7 });
    expect((await (await login(s.email, s.password)).get("/journal/log")).text).toContain("Day 7");
  });

  it("leaves out system entries and corrected entries, and shows a correction as one", async () => {
    const s = await story();
    await svc.logEvent(db, s.owner, { kind: "scene", text: "A wrong line.", in_game_day: 11 });
    const id = (await svc.sessionStart(db, s.owner, {})).recent_events.find((e) => e.text === "A wrong line.")!.id;
    await svc.retconEvent(db, s.owner, { event_id: id, correction: "The right line." });
    await svc.setContentLimits(db, s.owner, { limits: [{ topic: "Spiders", level: "line" }] });
    const t = (await (await login(s.email, s.password)).get("/journal/log")).text;
    expect(t).toContain("The right line.");
    expect(t).toContain("Correction");
    for (const absent of ["A wrong line.", "Content limits updated", "Spiders"]) expect(t, absent).not.toContain(absent);
  });

  it("filters by kind, ignoring a kind it does not know", async () => {
    const s = await story();
    await svc.logEvent(db, s.owner, { kind: "scene", text: "A story beat.", in_game_day: 11 });
    await svc.logEvent(db, s.owner, { kind: "discovery", text: "A clue learned.", in_game_day: 11 });
    const agent = await login(s.email, s.password);
    const discoveries = (await agent.get("/journal/log?kind=discovery")).text;
    expect(discoveries).toContain("A clue learned.");
    expect(discoveries).not.toContain("A story beat.");
    expect(discoveries).toContain("Clear filters");
    expect(discoveries).toContain("<details class=\"card filter-box\" open>"); // opens itself when a filter is on
    const bogus = (await agent.get("/journal/log?kind=nonsense")).text;
    expect(bogus).toContain("A clue learned.");
    expect(bogus).toContain("A story beat.");
    expect(bogus).not.toContain("Clear filters");
    expect(bogus).toContain("<details class=\"card filter-box\">"); // collapsed otherwise
  });

  it("filters by a person or place the character knows, and treats an unknown one as if it did not exist", async () => {
    const s = await story();
    const o = s.owner;
    await svc.logEvent(db, o, { kind: "scene", text: "Gunna handed over a key.", in_game_day: 11, refs: { npcs: ["Gunna"], places: ["Thornquay"] } });
    await svc.logEvent(db, o, { kind: "scene", text: "A rider spoke of Hale.", in_game_day: 11, refs: { npcs: ["Hale"] } });
    await svc.logEvent(db, o, { kind: "scene", text: "Zorvath was glimpsed on the hill.", in_game_day: 11, refs: { npcs: ["Zorvath"] } });
    await svc.logEvent(db, o, { kind: "scene", text: "Nothing to do with anyone.", in_game_day: 11 });
    const agent = await login(s.email, s.password);

    const gunna = (await agent.get("/journal/log?person=gunna")).text;
    expect(gunna).toContain("Gunna handed over a key.");
    for (const other of ["A rider spoke of Hale.", "Nothing to do with anyone."]) expect(gunna).not.toContain(other);
    expect((await agent.get("/journal/log?person=Hale")).text).toContain("A rider spoke of Hale.");
    expect((await agent.get(`/journal/log?place=${enc("Thornquay")}`)).text).toContain("Gunna handed over a key.");
    const both = (await agent.get("/journal/log?person=Gunna&place=Thornquay&kind=scene")).text;
    expect(both).toContain("Gunna handed over a key.");

    // An unknown person is exactly like one that does not exist: no entries, no hint.
    const unknown = await agent.get("/journal/log?person=Zorvath");
    const missing = await agent.get("/journal/log?person=Nobody");
    expect(unknown.text).toContain("Nothing matches.");
    expect(unknown.text).not.toContain("Zorvath was glimpsed");
    expect(unknown.text.replace("Zorvath", "Nobody")).toBe(missing.text);
    expect((await agent.get("/journal/log?place=Hidden%20Cellar")).text).toContain("Nothing matches.");

    // The filter lists offer only what is known.
    const page = (await agent.get("/journal/log")).text;
    for (const known of ["Gunna", "Hale", "Thornquay", "St. Ellowen&#39;s"]) expect(page, known).toContain(`>${known}</option>`);
    for (const hidden of ["Zorvath", "Hidden Cellar", "UNKNOWN"]) expect(page.includes(`>${hidden}</option>`), hidden).toBe(false);
  });

  it("pages through a long log and keeps the filters in the links", async () => {
    const s = await story();
    for (let i = 1; i <= 45; i++) await svc.logEvent(db, s.owner, { kind: "scene", text: `Entry number ${i}.`, in_game_day: 11 });
    const agent = await login(s.email, s.password);
    const first = (await agent.get("/journal/log")).text;
    expect(first).toContain("Entry number 45.");
    expect(first).toContain("Entry number 6.");
    expect(first).not.toContain("Entry number 5.");
    expect(first).toContain("Older →");
    expect(first).not.toContain("← Newer");
    const second = (await agent.get("/journal/log?page=2")).text;
    expect(second).toContain("Entry number 5.");
    expect(second).not.toContain("Entry number 45.");
    expect(second).toContain("← Newer");
    expect(second).not.toContain("Older →");
    // Filters survive in the pager.
    const filtered = (await agent.get("/journal/log?kind=scene&page=1")).text;
    expect(filtered).toMatch(/href="\/journal\/log\?kind=scene&amp;page=2"/);
    // Odd page numbers are handled.
    for (const page of ["0", "-3", "abc", "1.5", "99999"]) expect((await agent.get(`/journal/log?page=${page}`)).status, page).toBe(200);
    expect((await agent.get("/journal/log?page=99999")).text).toContain("Nothing matches.");
  });

  it("escapes hostile text, and keeps working before the review has run", async () => {
    const s = await story();
    const evil = `<img src=x onerror=alert(1)>`;
    await svc.logEvent(db, s.owner, { kind: "scene", text: `${evil} <script>x()</script>`, in_game_day: 11, in_game_time: evil });
    const agent = await login(s.email, s.password);
    const t = (await agent.get("/journal/log")).text;
    expect(t).not.toMatch(/<script|<img|onerror=alert\(1\)>/);
    expect(t).toContain("&lt;img");

    await db.update(campaigns).set({ journalReadyAt: null }).where(eq(campaigns.id, s.campaign));
    const notReady = (await agent.get("/journal/log")).text;
    expect(notReady).toContain("&lt;img"); // the log itself does not depend on the review
    expect(notReady.includes(">Gunna</option>")).toBe(false); // but the people and places lists are empty
    expect((await agent.get("/journal/log?person=Gunna")).text).toContain("Nothing matches.");
  });

  it("is not available for another user's campaign, and never shows anything hidden", async () => {
    const s = await story();
    const other = await scene();
    await svc.upsertCharacter(db, other.owner, { name: "Someone" });
    expect((await (await login(other.email, other.password)).get(`/journal/log?campaign=${s.campaign}`)).status).toBe(404);
    const t = (await (await login(s.email, s.password)).get("/journal/log")).text;
    for (const leak of [MARK, "secret plot", "clue text", "hidden clock", "table entry", "UNKNOWN", "HEARDONLY"]) expect(t, leak).not.toContain(leak);
  });
});

describe("the quests page", () => {
  async function withQuests() {
    const s = await story();
    const o = s.owner;
    await svc.upsertQuest(db, o, { title: "Free the captives", kind: "main", objective: "Reach the priory before the dark moon.", due_day: 15, giver: "Gunna" });
    await svc.upsertQuest(db, o, { title: "Mend the boat", kind: "side", reward: "Passage" });
    await svc.upsertQuest(db, o, { title: "Who paid Marsden?", kind: "mystery", objective: "Who hired the raiders?" });
    await svc.upsertQuest(db, o, { title: "Return Gunna's net", kind: "favour", owed: "from_player", giver: "Gunna" });
    await svc.upsertQuest(db, o, { title: "A promise from Hale", kind: "favour", owed: "to_player", giver: "Hale" });
    await svc.upsertQuest(db, o, { title: "A debt noted", kind: "favour" });
    await svc.upsertQuest(db, o, { title: "Find the key", kind: "side", status: "completed", notes: "Gunna had it all along." });
    await svc.upsertQuest(db, o, { title: "Cross the marsh", kind: "side", status: "failed" });
    return s;
  }

  it("has tabs with counts, and shows goals by default", async () => {
    const s = await withQuests();
    const agent = await login(s.email, s.password);
    const t = (await agent.get("/journal/quests")).text;
    for (const label of ["Goals (2)", "Mysteries (1)", "Favours (3)", "Finished (2)"]) expect(t, label).toContain(label);
    expect(t).toContain("Free the captives");
    expect(t).toContain("due 18 Reedwane");
    expect(t).toContain("Mend the boat");
    expect(t).toContain("Reward: Passage");
    for (const other of ["Who paid Marsden?", "Return Gunna&#39;s net", "Find the key"]) expect(t, other).not.toContain(other);
    expect(t).toContain('aria-current="page"');
  });

  it("shows mysteries, favours split by who owes whom, and finished quests with their outcome", async () => {
    const s = await withQuests();
    const agent = await login(s.email, s.password);
    expect((await agent.get("/journal/quests?tab=mysteries")).text).toContain("Who paid Marsden?");
    const favours = (await agent.get("/journal/quests?tab=favours")).text;
    expect(favours).toMatch(/You are owed[\s\S]*A promise from Hale/);
    expect(favours).toMatch(/You owe[\s\S]*Return Gunna&#39;s net/);
    expect(favours.indexOf("You are owed")).toBeLessThan(favours.indexOf("You owe"));
    expect(favours).toContain("A debt noted");
    const finished = (await agent.get("/journal/quests?tab=finished")).text;
    expect(finished).toContain("Find the key");
    expect(finished).toContain("completed");
    expect(finished).toContain("Gunna had it all along.");
    expect(finished).toContain("failed");
    expect((await agent.get("/journal/quests?tab=nonsense")).text).toContain("Free the captives"); // falls back to goals
  });

  it("names a quest's giver only if the character knows them", async () => {
    const s = await withQuests();
    await svc.upsertQuest(db, s.owner, { title: "A secret errand", kind: "side", giver: "Zorvath" });
    await svc.upsertNpc(db, s.owner, { name: "Odo", role: "tinker", known_state: "met" });
    await svc.upsertQuest(db, s.owner, { title: "A tinker's job", kind: "side", giver: "Odo" });
    const agent = await login(s.email, s.password);
    for (const path of ["/journal/quests", "/journal"]) {
      const t = (await agent.get(path)).text;
      expect(t, path).toContain("A secret errand");
      expect(t, path).not.toContain("Zorvath");
      expect(t, path).toContain("From Gunna");
      expect(t, path).toContain("From Odo");
    }
  });

  it("says plainly when a tab is empty, and does not show another campaign's quests", async () => {
    const s = await story();
    const agent = await login(s.email, s.password);
    expect((await agent.get("/journal/quests")).text).toContain("Nothing here right now.");
    expect((await agent.get("/journal/quests?tab=finished")).text).toContain("Nothing finished yet.");
    const other = await withQuests();
    expect((await (await login(s.email, s.password)).get(`/journal/quests?campaign=${other.campaign}`)).status).toBe(404);
  });
});

describe("search", () => {
  it("shows just the form until something is typed", async () => {
    const s = await story();
    const t = (await (await login(s.email, s.password)).get("/journal/search")).text;
    expect(t).toContain('role="search"');
    expect(t).not.toContain("Nothing found");
    expect((await (await login(s.email, s.password)).get("/journal/search?q=")).text).not.toContain("Nothing found");
  });

  it("finds known people by name, role and what is known of them, and partial names", async () => {
    const s = await story();
    const agent = await login(s.email, s.password);
    for (const q of ["Gunna", "gun", "net-mender", "mender", "sharp-eyed", "fishing nets"]) {
      const t = (await agent.get(`/journal/search?q=${enc(q)}`)).text;
      expect(t, q).toContain('href="/journal/people/Gunna"');
    }
  });

  it("matches someone only heard of by name and role, never by the words in their hidden description", async () => {
    const s = await story();
    const agent = await login(s.email, s.password);
    expect((await agent.get("/journal/search?q=Hale")).text).toContain('href="/journal/people/Hale"');
    expect((await agent.get("/journal/search?q=agent")).text).toContain('href="/journal/people/Hale"');
    for (const q of ["HEARDONLY", "ferrymen"]) {
      const t = (await agent.get(`/journal/search?q=${q}`)).text;
      expect(t, q).toContain("Nothing found");
      expect(t, q).not.toContain("/journal/people/Hale");
    }
    // Likewise for places and groups only heard of.
    for (const q of ["NAMEDPLACE", "hospice", "NAMEDGROUP", "grey-cloak"]) expect((await agent.get(`/journal/search?q=${q}`)).text, q).toContain("Nothing found");
    expect((await agent.get(`/journal/search?q=${enc("St. Ellowen's")}`)).text).toContain("heard of");
  });

  it("finds places and groups the character knows, by what is known of them", async () => {
    const s = await story();
    const agent = await login(s.email, s.password);
    expect((await agent.get("/journal/search?q=harbour")).text).toContain('href="/journal/places/Thornquay"');
    expect((await agent.get("/journal/search?q=officers")).text).toContain('href="/journal/groups/The%20Wardens"');
  });

  it("never finds anything unknown, by name, role or description", async () => {
    const s = await story();
    const agent = await login(s.email, s.password);
    for (const q of ["Zorvath", "UNKNOWNROLE", "UNKNOWNDESC", "Hidden Cellar", "UNKNOWNPLACE", "Secret Order", "UNKNOWNGROUP"]) {
      const t = (await agent.get(`/journal/search?q=${enc(q)}`)).text;
      expect(t, q).toContain("Nothing found");
      // The box echoes what was typed, so look for results, not for the words: no section and no link to anything unknown.
      expect(t, q).not.toMatch(/<h2>(People|Places|Groups|Quests|In the log)<\/h2>/);
      expect(t, q).not.toMatch(/\/journal\/(people|places|groups)\/(Zorvath|Hidden|The%20Secret)/);
    }
  });

  it("searches the log and the quests", async () => {
    const s = await story();
    await svc.logEvent(db, s.owner, { kind: "scene", text: "Farreikr mended the torn sail at dusk.", in_game_day: 11 });
    await svc.upsertQuest(db, s.owner, { title: "Find the sea-stair", kind: "main", objective: "Gunna's key opens the grate." });
    await svc.upsertQuest(db, s.owner, { title: "Old errand", kind: "side", status: "completed" });
    const agent = await login(s.email, s.password);
    const log = (await agent.get("/journal/search?q=mending")).text; // stemmed: "mending" finds "mended"
    expect(log).toContain("In the log");
    expect(log).toContain("Farreikr mended the torn sail at dusk.");
    expect(log).toContain("14 Reedwane");
    const quest = (await agent.get("/journal/search?q=grate")).text;
    expect(quest).toContain("Find the sea-stair");
    expect(quest).toContain("Main goal");
    expect((await agent.get("/journal/search?q=errand")).text).toMatch(/Old errand[\s\S]*completed/);
    expect((await agent.get("/journal/search?q=errand")).text).toContain('href="/journal/quests?tab=finished"');
  });

  it("never finds anything hidden", async () => {
    const s = await story();
    const agent = await login(s.email, s.password);
    for (const q of [MARK, "secret plot", "clue text", "hidden clock", "table entry"]) {
      const t = (await agent.get(`/journal/search?q=${enc(q)}`)).text;
      expect(t, q).toContain("Nothing found");
    }
  });

  it("handles awkward input safely: wildcards, quotes, markup, long text", async () => {
    const s = await story();
    await svc.logEvent(db, s.owner, { kind: "scene", text: "A plain entry with 100% effort and a_b.", in_game_day: 11 });
    const agent = await login(s.email, s.password);
    for (const q of ["%", "_", "\\", `"`, "'", "&", "a & | b", "!!!", "x OR", "'; drop table npcs; --", "<script>alert(1)</script>", "😀", "x".repeat(500)]) {
      const res = await agent.get(`/journal/search?q=${enc(q)}`);
      expect(res.status, JSON.stringify(q)).toBe(200);
      expect(res.text, JSON.stringify(q)).not.toMatch(/<script|<\/script>/);
    }
    // A bare wildcard matches only text that contains it, not everything.
    const percent = (await agent.get("/journal/search?q=%25")).text;
    expect(percent).toContain("100% effort");
    expect(percent).not.toContain("Gunna");
    expect((await agent.get("/journal/search?q=_")).text).toContain("a_b");
    expect((await agent.get("/journal/search?q=_")).text).not.toContain("Gunna");
    // The echoed query is escaped, and capped at 100 characters.
    expect((await agent.get(`/journal/search?q=${enc("<b>x</b>")}`)).text).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect((await agent.get(`/journal/search?q=${"x".repeat(500)}`)).text).not.toContain("x".repeat(101));
  });

  it("explains that people, places and groups cannot be searched before the review, but still searches the log", async () => {
    const s = await story();
    await svc.logEvent(db, s.owner, { kind: "scene", text: "A searchable line about Gunna.", in_game_day: 11 });
    await db.update(campaigns).set({ journalReadyAt: null }).where(eq(campaigns.id, s.campaign));
    const t = (await (await login(s.email, s.password)).get("/journal/search?q=Gunna")).text;
    expect(t).toContain("can't be searched until Claude has finished");
    expect(t).toContain("A searchable line about Gunna.");
    expect(t).not.toContain('href="/journal/people/Gunna"');
  });

  it("only searches the user's own campaign", async () => {
    const mine = await story();
    const other = await scene();
    await svc.upsertCharacter(db, other.owner, { name: "Someone" });
    await svc.upsertNpc(db, other.owner, { name: "Gunna", role: "ferryman", known_state: "met", public_description: "A different Gunna." });
    await svc.logEvent(db, other.owner, { kind: "scene", text: "Only in the other campaign: a ferry crossing." });
    const t = (await (await login(mine.email, mine.password)).get("/journal/search?q=ferry")).text;
    expect(t).toContain("Nothing found");
    expect((await (await login(mine.email, mine.password)).get(`/journal/search?q=ferry&campaign=${other.campaign}`)).status).toBe(404);
  });
});

describe("navigation", () => {
  it("links the new pages in a second row on every page", async () => {
    const s = await story();
    const agent = await login(s.email, s.password);
    for (const path of ["/journal", "/journal/log", "/journal/quests", "/journal/search", "/journal/people"]) {
      const t = (await agent.get(path)).text;
      for (const href of ["/journal/quests", "/journal/log", "/journal/search"]) expect(t, `${path} -> ${href}`).toContain(`href="${href}"`);
    }
    expect((await agent.get("/journal/log")).text).toContain('<a href="/journal/log" aria-current="page">Log</a>');
  });
});
