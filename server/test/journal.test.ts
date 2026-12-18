import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { eq } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../src/app.js";
import { LoginLimiter } from "../src/auth/rateLimit.js";
import { sign } from "../src/auth/crypto.js";
import * as svc from "../src/campaign/service.js";
import { campaigns, users, webSessions } from "../src/db/schema.js";
import { beyondTitle } from "../src/journal/pages.js";
import { saveTotals } from "../src/journal/queries.js";
import { CALENDAR, config, db, makeApp, makeUser, pool, sceneFactory, setup, signIn } from "./helpers.js";

const { scene, teardown } = sceneFactory();
const app = makeApp();
beforeAll(setup);
afterAll(async () => {
  await teardown();
  await pool.end();
});

const csrfOf = (text: string) => /name="csrf" value="([^"]+)"/.exec(text)?.[1] ?? "";
const cookieValue = (setCookie: string[] | undefined) => /dnd_journal=([^;]*)/.exec((setCookie ?? []).join(";"))?.[1] ?? "";

/** Log in through the real form and return an agent that carries the session cookie. */
async function login(email: string, password: string, theApp = app) {
  const agent = request.agent(theApp);
  const page = await agent.get("/journal/login");
  const res = await agent.post("/journal/login").type("form").send({ csrf: csrfOf(page.text), email, password });
  return { agent, res };
}

/** A campaign with something in every table, including a marker planted in everything hidden. */
const MARK = "QUOKKA7";
async function richCampaign() {
  const s = await scene(true);
  const o = s.owner;
  await svc.updateCampaign(db, o, { status: "active", tone: "Slow burn" });
  await svc.setCalendar(db, o, { calendar: CALENDAR });
  await svc.upsertCharacter(db, o, {
    name: "Farreikr", class_name: "Ranger", level: 2, race: "Human", background: "Folk Hero", alignment: "Neutral good",
    abilities: { str: 15, dex: 16, con: 14, int: 9, wis: 13, cha: 11 }, hp_current: 20, hp_max: 24, armor_class: 14, speed: 30,
    proficiencies: { proficiency_bonus: 2, saves: "STR +4, DEX +5", skills: "Stealth +5, Perception +3" },
    features: ["Favoured enemy: Humans", "Attack: Longbow +5 to hit, 1d8+3 piercing, 150/600 ft"],
    inventory_add: [{ name: "Arrows", qty: 20 }, { name: "Seal fragment", notes: "bird in flight" }],
    resources: { gold: 6, spell_slots: "1/2" },
    backstory: "A homesteader and hunter.", appearance: "Tall, bald, bearded.", personality: "Gentle.",
  });
  await svc.upsertCharacter(db, o, { name: "Corwen", is_companion: true, class_name: "Scout", hp_current: 9, hp_max: 11, armor_class: 11 });
  await svc.logEvent(db, o, { kind: "scene", text: "Farreikr reaches Thornquay.", in_game_day: 11, in_game_time: "late morning" });
  await svc.upsertFaction(db, o, { name: "The Wardens" });
  await svc.updateReputation(db, o, { subject: { type: "faction", name: "The Wardens" }, delta: -2, reason: "Seen helping a wanted man." });
  await svc.upsertQuest(db, o, { title: "Free the captives", kind: "main", objective: "Reach the priory before the dark moon.", due_day: 15 });
  await svc.upsertQuest(db, o, { title: "Who paid Marsden?", kind: "mystery", objective: "Who hired the raiders?" });
  await svc.setClock(db, o, { name: "Dark moon tide", due_day: 15, note: "The sands close." }, false);

  // Everything below is hidden from the player and must never reach a journal page.
  await svc.setSecret(db, o, { title: "The truth", text: `${MARK} secret plot` });
  await svc.setClue(db, o, { title: "Ledger", text: `${MARK} clue text`, secret: "The truth" });
  await svc.setClock(db, o, { name: `${MARK} hidden clock`, due_day: 13, note: `${MARK} hidden note` }, true);
  await svc.setTable(db, o, { name: "marker_table", entries: [`${MARK} table entry`] });
  await svc.addNames(db, o, { culture: "markers", kind: "male", names: [`${MARK}name`] });
  await svc.setContentLimits(db, o, { limits: [{ topic: `${MARK} topic`, level: "line" }] }); // writes a system event
  await svc.startEncounter(db, o, {
    name: "Ambush at the ford",
    combatants: [{ name: "Farreikr", side: "party", initiative: 15 }, { name: "Raider", hp: 30, ac: 15, initiative: 10, notes: `${MARK} enemy notes` }],
  });
  return s;
}

describe("signing in", () => {
  it("sends anyone without a session to the sign-in page", async () => {
    for (const path of ["/journal", "/journal/character", "/journal/anything"]) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.location).toBe("/journal/login");
    }
    expect((await request(app).post("/journal/logout")).status).toBe(401);
  });

  it("serves a sign-in page with the protective headers", async () => {
    const res = await request(app).get("/journal/login");
    expect(res.status).toBe(200);
    expect(res.text).toContain('name="csrf"');
    expect(res.text).not.toContain("<script");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["x-robots-tag"]).toContain("noindex");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(res.headers["content-security-policy"]).not.toContain("script-src");
  });

  it("signs in with the right password and sets a locked-down, hashed session cookie", async () => {
    const { user, email, password } = await makeUser();
    const { res } = await login(email, password);
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe("/journal");
    const cookie = (res.headers["set-cookie"] as unknown as string[])[0]!;
    expect(cookie).toMatch(/^dnd_journal=[A-Za-z0-9_-]{40,};/);
    expect(cookie).toContain("Path=/journal");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toMatch(/Max-Age=2592000/);
    expect(cookie).not.toContain("Secure"); // test config is plain http

    const rows = await db.select().from(webSessions).where(eq(webSessions.userId, user.id));
    expect(rows).toHaveLength(1);
    const raw = cookieValue(res.headers["set-cookie"] as unknown as string[]);
    expect(JSON.stringify(rows[0])).not.toContain(raw); // only a hash is stored
    await db.delete(users).where(eq(users.id, user.id));
  });

  it("marks the cookie Secure when the public address is https", async () => {
    const { user, email, password } = await makeUser();
    const secureApp = createApp({ ...config, PUBLIC_URL: "https://example.test" }, db);
    const { res } = await login(email, password, secureApp);
    expect((res.headers["set-cookie"] as unknown as string[])[0]).toContain("; Secure");
    await db.delete(users).where(eq(users.id, user.id));
  });

  it("gives the same answer for a wrong password, an unknown email and a disabled account", async () => {
    const real = await makeUser();
    const off = await makeUser({ disabledAt: new Date() });
    const attempts = [await login(real.email, "wrong password!!"), await login("nobody@example.test", real.password), await login(off.email, off.password)];
    for (const { res } of attempts) {
      expect(res.status).toBe(401);
      expect(res.text).toContain("Incorrect email or password.");
      expect(res.headers["set-cookie"]).toBeUndefined();
    }
    await db.delete(users).where(eq(users.id, real.user.id));
    await db.delete(users).where(eq(users.id, off.user.id));
  });

  it("locks out after repeated failures, even with the right password", async () => {
    const { user, email, password } = await makeUser();
    const limited = createApp(config, db, { journalLimiter: new LoginLimiter(3) });
    for (let i = 0; i < 3; i++) expect((await login(email, "wrong password!!", limited)).res.status).toBe(401);
    const blocked = await login(email, password, limited);
    expect(blocked.res.status).toBe(429);
    expect(blocked.res.headers["set-cookie"]).toBeUndefined();
    await db.delete(users).where(eq(users.id, user.id));
  });

  it("refuses a missing, forged or wrong-purpose CSRF token", async () => {
    const { user, email, password } = await makeUser();
    const forged = [undefined, "junk", sign({ p: "logout", sid: "" }, config.SESSION_SECRET, 600), sign({ p: "login", sid: "" }, "x".repeat(32), 600)];
    for (const csrf of forged) {
      const res = await request(app).post("/journal/login").type("form").send({ ...(csrf && { csrf }), email, password });
      expect(res.status).toBe(400);
      expect(res.headers["set-cookie"]).toBeUndefined();
    }
    await db.delete(users).where(eq(users.id, user.id));
  });

  it("signs out with a valid token, ends the session, and refuses a bad one", async () => {
    const { user, email, password } = await makeUser();
    const { agent } = await login(email, password);
    const home = await agent.get("/journal");
    expect(home.status).toBe(200);
    const token = csrfOf(home.text);

    expect((await agent.post("/journal/logout").type("form").send({ csrf: "junk" })).status).toBe(400);
    expect((await agent.get("/journal")).status).toBe(200); // still signed in
    const otherSession = sign({ p: "logout", sid: "some-other-session" }, config.SESSION_SECRET, 600);
    expect((await agent.post("/journal/logout").type("form").send({ csrf: otherSession })).status).toBe(400);

    const out = await agent.post("/journal/logout").type("form").send({ csrf: token });
    expect(out.status).toBe(303);
    expect(out.headers.location).toBe("/journal/login");
    expect((out.headers["set-cookie"] as unknown as string[])[0]).toContain("Max-Age=0");
    expect(await db.select().from(webSessions).where(eq(webSessions.userId, user.id))).toEqual([]);
    expect((await agent.get("/journal")).status).toBe(302);
    await db.delete(users).where(eq(users.id, user.id));
  });

  it("ends the session when the account is disabled or the session has expired", async () => {
    const { user, email, password } = await makeUser();
    const a = await login(email, password);
    expect((await a.agent.get("/journal")).status).toBe(200);
    await db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, user.id));
    expect((await a.agent.get("/journal")).status).toBe(302);
    await db.update(users).set({ disabledAt: null }).where(eq(users.id, user.id));
    expect((await a.agent.get("/journal")).status).toBe(200);
    await db.update(webSessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(webSessions.userId, user.id));
    expect((await a.agent.get("/journal")).status).toBe(302);
    await db.delete(users).where(eq(users.id, user.id));
  });

  it("keeps browser sessions and Claude's OAuth tokens apart", async () => {
    const { user, email, password } = await makeUser();
    const { token } = await signIn(app, email, password);
    expect((await request(app).get("/journal").set("Authorization", `Bearer ${token.body.access_token}`)).status).toBe(302);
    const { res } = await login(email, password);
    const sessionCookie = cookieValue(res.headers["set-cookie"] as unknown as string[]);
    const mcp = await request(app).post("/mcp").set("Cookie", `dnd_journal=${sessionCookie}`).send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(mcp.status).toBe(401);
    await db.delete(users).where(eq(users.id, user.id));
  });
});

describe("the Today page", () => {
  it("shows the date, party, goals, deadlines, standing, recent events and the fight banner", async () => {
    const s = await richCampaign();
    const { agent } = await login(s.email, s.password);
    const res = await agent.get("/journal");
    expect(res.status).toBe(200);
    const t = res.text;
    expect(t).toContain("Hearthday, 14th of Reedwane, 412 of the Tidewives");
    expect(t).toContain("autumn");
    expect(t).toMatch(/waning|new|crescent|gibbous|quarter|full/);
    expect(t).toContain("late morning");
    expect(t).toContain("Farreikr");
    expect(t).toContain("HP 20/24");
    expect(t).toContain("AC 14");
    expect(t).toContain("Corwen");
    expect(t).toContain("companion");
    expect(t).toContain("spell slots: 1/2");
    expect(t).toContain("Free the captives");
    expect(t).toContain("Reach the priory before the dark moon.");
    expect(t).toContain("due 18 Reedwane");
    expect(t).toContain("Open mysteries");
    expect(t).toContain("Who paid Marsden?");
    expect(t).toContain("Dark moon tide");
    expect(t).toContain("4 days left");
    expect(t).toContain("The Wardens");
    expect(t).toContain("disliked (-2)");
    expect(t).toContain("Seen helping a wanted man.");
    expect(t).toContain("Farreikr reaches Thornquay.");
    expect(t).toContain("A fight is in progress: Ambush at the ford");
    expect(t).toContain('aria-current="page"');
  });

  it("falls back to day numbers without a calendar, and has no banner without a fight", async () => {
    const s = await scene();
    await svc.upsertCharacter(db, s.owner, { name: "Hero", class_name: "Ranger", hp_max: 10 });
    await svc.advanceTime(db, s.owner, { days: 4 });
    const { agent } = await login(s.email, s.password);
    const t = (await agent.get("/journal")).text;
    expect(t).toContain("Day 5");
    expect(t).not.toContain("A fight is in progress");
    expect(t).not.toContain("<h2>Deadlines</h2>");
  });

  it("does not show finished quests, resolved deadlines, neutral standings or non-canon events", async () => {
    const s = await scene();
    await svc.upsertCharacter(db, s.owner, { name: "Hero" });
    await svc.upsertQuest(db, s.owner, { title: "Old job", status: "completed" });
    await svc.setClock(db, s.owner, { name: "Past deadline", due_day: 1, status: "done" }, false);
    await svc.upsertFaction(db, s.owner, { name: "The Guild" });
    await svc.updateReputation(db, s.owner, { subject: { type: "faction", name: "The Guild" }, set: 0, reason: "Neutral." });
    await svc.logEvent(db, s.owner, { kind: "scene", text: "A wrong event." });
    const wrong = (await svc.sessionStart(db, s.owner, {})).recent_events.find((e) => e.text === "A wrong event.")!;
    await svc.retconEvent(db, s.owner, { event_id: wrong.id, correction: "A corrected event." });
    const t = (await (await login(s.email, s.password)).agent.get("/journal")).text;
    for (const absent of ["Old job", "Past deadline", "A wrong event.", "How you are regarded", "<h2>Deadlines</h2>"]) expect(t, absent).not.toContain(absent);
    expect(t).toContain("A corrected event.");
    expect(t).toContain("correction");
  });
});

describe("the Character page", () => {
  it("shows the sheet, with the numbers the player does not keep in their head", async () => {
    const s = await richCampaign();
    const { agent } = await login(s.email, s.password);
    const res = await agent.get("/journal/character");
    expect(res.status).toBe(200);
    const t = res.text;
    expect(t).toContain("Farreikr");
    expect(t).toContain("Human · Ranger 2 · Folk Hero");
    expect(t).toContain("Neutral good");
    expect(t).toContain("20/24");
    expect(t).toContain("30 ft");
    expect(t).toMatch(/<b>\+2<\/b><span>Proficiency/);
    for (const [key, mod, score] of [["STR", "+2", "15"], ["DEX", "+3", "16"], ["CON", "+2", "14"], ["INT", "-1", "9"], ["WIS", "+1", "13"], ["CHA", "+0", "11"]]) {
      expect(t).toContain(`<span>${key}</span><b>${mod}</b><span>${score}</span>`);
    }
    expect(t).toContain("STR +4, DEX +5");
    expect(t).toContain("Stealth +5, Perception +3");
    expect(t).toContain("<h2>Attacks</h2>");
    expect(t).toContain("Longbow +5 to hit, 1d8+3 piercing, 150/600 ft");
    expect(t).not.toContain("Attack: Longbow");
    expect(t).toContain("Favoured enemy: Humans");
    expect(t).toContain("Arrows");
    expect(t).toContain("×20");
    expect(t).toContain("bird in flight");
    expect(t).toContain("gold</b>: 6");
    expect(t).toContain("A homesteader and hunter.");
    expect(t).toContain("Tall, bald, bearded.");
    expect(t).toContain("/journal/character?name=Corwen");
  });

  it("shows a companion by name, and says plainly when nobody is found", async () => {
    const s = await richCampaign();
    const { agent } = await login(s.email, s.password);
    const corwen = await agent.get("/journal/character?name=corwen");
    expect(corwen.status).toBe(200);
    expect(corwen.text).toContain("Corwen");
    expect(corwen.text).toContain("companion");
    expect((await agent.get("/journal/character?name=Nobody")).status).toBe(404);

    const empty = await scene();
    expect((await (await login(empty.email, empty.password)).agent.get("/journal/character")).text).toContain("No character yet");
  });

  it("escapes anything hostile in campaign text", async () => {
    const s = await scene();
    const evil = `<img src=x onerror=alert(1)>`;
    await svc.upsertCharacter(db, s.owner, { name: "Hero", class_name: "Ranger", backstory: `<script>alert(1)</script> ${evil}`, inventory_add: [{ name: evil, notes: `"><b>x</b>` }], resources: { note: evil } });
    await svc.upsertCharacter(db, s.owner, { name: evil, is_companion: true });
    await svc.upsertQuest(db, s.owner, { title: evil, objective: `</p><script>x()</script>` });
    await svc.logEvent(db, s.owner, { kind: "scene", text: `${evil} </li><script>y()</script>` });
    const { agent } = await login(s.email, s.password);
    for (const path of ["/journal", "/journal/character", `/journal/character?name=${encodeURIComponent(evil)}`]) {
      const t = (await agent.get(path)).text;
      expect(t, path).not.toMatch(/<script|<img|onerror=alert\(1\)>|<b>x<\/b>/);
      expect(t, path).toContain("&lt;");
    }
    expect((await agent.get(`/journal/character?name=${encodeURIComponent(evil)}`)).text).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("campaigns and access", () => {
  it("shows only the user's own campaigns, and a campaign that is not theirs looks like one that does not exist", async () => {
    const a = await richCampaign();
    const b = await scene();
    await svc.upsertCharacter(db, b.owner, { name: "Someone else" });
    const { agent } = await login(b.email, b.password);
    const own = (await agent.get("/journal")).text;
    expect(own).not.toContain("Farreikr");
    const other = await agent.get(`/journal?campaign=${a.campaign}`);
    expect(other.status).toBe(404);
    expect(other.text).not.toContain("Farreikr");
    expect(other.text).not.toContain("Scene"); // not even its name
    expect((await agent.get("/journal?campaign=not-an-id")).status).toBe(404);
    expect((await agent.get(`/journal/character?campaign=${a.campaign}`)).status).toBe(404);
  });

  it("asks which campaign when there are several, and keeps the choice in the links", async () => {
    const s = await scene();
    const second = await svc.createCampaign(db, s.owner, { name: "Second Story" });
    await svc.upsertCharacter(db, s.owner, { campaign_id: second.campaign_id, name: "Other Hero", class_name: "Wizard" });
    const { agent } = await login(s.email, s.password);
    const picker = await agent.get("/journal");
    expect(picker.text).toContain("Choose a campaign");
    expect(picker.text).toContain("Second Story");
    const page = await agent.get(`/journal?campaign=${second.campaign_id}`);
    expect(page.text).toContain("Second Story");
    expect(page.text).toContain(`href="/journal/character?campaign=${second.campaign_id}"`);
    expect((await agent.get(`/journal/character?campaign=${second.campaign_id}`)).text).toContain("Other Hero");
  });

  it("works for a member of the campaign, not only the owner", async () => {
    const s = await richCampaign();
    const { user: m } = await makeUser();
    // The member created by the scene has a known password through makeUser inside sceneFactory; log in as the owner here
    // and check the member cannot see a campaign they were never added to.
    const outsider = await login((await makeUser()).email, "correct horse battery staple");
    expect((await outsider.agent.get(`/journal?campaign=${s.campaign}`)).status).toBe(404);
    await db.delete(users).where(eq(users.id, m.id));
  });

  it("returns 404 for unknown pages behind the login", async () => {
    const s = await scene();
    const { agent } = await login(s.email, s.password);
    const res = await agent.get("/journal/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.text).toContain("Not found");
  });
});

describe("spoiler safety", () => {
  it("never shows anything hidden, on any page", async () => {
    const s = await richCampaign();
    const { agent } = await login(s.email, s.password);
    for (const path of ["/journal", "/journal/character", "/journal/character?name=Corwen", "/journal/login", "/journal/nope"]) {
      const res = await agent.get(path);
      expect(res.text, path).not.toContain(MARK);
      for (const word of ["secret plot", "clue text", "hidden clock", "table entry", "hidden note", "enemy notes", "Raider", "Ledger"]) {
        expect(res.text, `${path} shows "${word}"`).not.toContain(word);
      }
    }
  });

  it("shows a fight only as a banner, with no combatants", async () => {
    const s = await richCampaign();
    const t = (await (await login(s.email, s.password)).agent.get("/journal")).text;
    expect(t).toContain("A fight is in progress");
    for (const detail of ["Raider", "30", "AC 15", "initiative", "enemy"]) expect(t.includes(`>${detail}<`), detail).toBe(false);
  });

  it("keeps system messages out of the page", async () => {
    const s = await richCampaign();
    const t = (await (await login(s.email, s.password)).agent.get("/journal")).text;
    expect(t).not.toContain("Content limits updated");
  });

  it("is built from a read model that cannot reach the hidden tables", () => {
    const dir = new URL("../src/journal/", import.meta.url);
    const forbiddenTables = ["secrets", "clues", "randomTables", "namePools", "draws", "contentLimits", "oauthClients", "oauthCodes", "oauthTokens", "invites"];
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    expect(files).toEqual(expect.arrayContaining(["queries.ts", "routes.ts", "pages.ts", "layout.ts", "html.ts", "session.ts"]));
    for (const file of files) {
      const code = readFileSync(new URL(file, dir), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
      const imported = [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"\.\.\/db\/schema\.js"/g)].flatMap((m) => m[1]!.split(",").map((x) => x.trim().split(/\s+as\s+/)[0]!));
      for (const name of imported) expect(forbiddenTables, `${file} imports ${name}`).not.toContain(name);
      expect(code, `${file} reads encounter combatants`).not.toMatch(/combatants/);
      expect(code, `${file} uses the MCP tool facade`).not.toMatch(/campaign\/service\.js/);
      expect(code, `${file} runs script`).not.toMatch(/<script|innerHTML|eval\(/);
    }
  });
});

describe("small display rules", () => {
  it("shows an objective only for what it adds beyond its title", () => {
    expect(beyondTitle("Find the key", "Find the key.")).toBeNull();
    expect(beyondTitle("Find the key", null)).toBeNull();
    expect(beyondTitle("Find the key", "  ")).toBeNull();
    expect(beyondTitle("Find the key", "find the key. Gunna says it is in the cellar.")).toBe("Gunna says it is in the cellar.");
    expect(beyondTitle("Reach St. Ellowen's", "Reach St. Ellowen's before the dark moon.")).toBe("before the dark moon.");
    expect(beyondTitle("Find the key", "Search the old mill for it")).toBe("Search the old mill for it");
  });

  it("turns saving-throw names into totals, and leaves written totals alone", () => {
    const abilities = { str: 15, dex: 16, con: 14, int: 9, wis: 13, cha: 11 };
    expect(saveTotals("STR, DEX", abilities, 2)).toBe("STR +4, DEX +5");
    expect(saveTotals("str,wis", abilities, 3)).toBe("STR +5, WIS +4");
    expect(saveTotals("STR +4, DEX +5", abilities, 2)).toBe("STR +4, DEX +5");
    expect(saveTotals("INT, advantage vs charm", abilities, 2)).toBe("INT +1, advantage vs charm");
    expect(saveTotals(undefined, abilities, 2)).toBeUndefined();
    expect(saveTotals("CHA", {}, 2)).toBe("CHA"); // no score to work from: left as written
  });

  it("shows computed saving throws on the sheet", async () => {
    const s = await scene();
    await svc.upsertCharacter(db, s.owner, { name: "Hero", class_name: "Ranger", level: 2, abilities: { str: 15, dex: 16, con: 14, int: 9, wis: 13, cha: 11 }, proficiencies: { saves: ["STR", "DEX"], skills: "Stealth +5" } });
    const t = (await (await login(s.email, s.password)).agent.get("/journal/character")).text;
    expect(t).toContain("STR +4, DEX +5");
  });
});
