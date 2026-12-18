import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import request from "supertest";
import * as svc from "../src/campaign/service.js";
import { campaigns, events } from "../src/db/schema.js";
import { db, makeApp, pool, sceneFactory, setup } from "./helpers.js";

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

/** A world with people, places and groups in every known state, plus hidden material that must never show. */
async function world() {
  const s = await scene(true);
  const o = s.owner;
  await svc.upsertCharacter(db, o, { name: "Farreikr", class_name: "Ranger" });

  await svc.upsertFaction(db, o, { name: "The Wardens", kind: "government", public_description: "The crown's road officers.", notes: "Searching the south road.", known_state: "known" });
  await svc.upsertFaction(db, o, { name: "The Long Pilgrims", kind: "order", public_description: "NAMEDGROUP long description.", notes: "NAMEDGROUP notes.", known_state: "named" });
  await svc.upsertFaction(db, o, { name: "The Secret Order", public_description: "UNKNOWNGROUP description.", known_state: "unknown" });

  await svc.upsertLocation(db, o, { name: "Thornquay", kind: "town", public_description: "A fishing village of grey slate roofs.", notes: "Quiet this week.", known_state: "visited" });
  await svc.upsertLocation(db, o, { name: "The Quay", kind: "building", parent: "Thornquay", public_description: "Wet stone steps.", known_state: "visited" });
  await svc.upsertLocation(db, o, { name: "Hesta's fold, Cold Harrow", kind: "building", public_description: "A stone sheepfold.", known_state: "visited" });
  await svc.upsertLocation(db, o, { name: "St. Ellowen's", kind: "poi", public_description: "NAMEDPLACE long description.", notes: "NAMEDPLACE notes.", known_state: "named" });
  await svc.upsertLocation(db, o, { name: "Hidden Cellar", kind: "dungeon", parent: "Thornquay", public_description: "UNKNOWNPLACE description.", known_state: "unknown" });

  await svc.upsertNpc(db, o, { name: "Gunna", role: "net-mender", known_state: "met", public_description: "Old and sharp-eyed.", appearance: "Weathered hands.", mannerisms: "Hums while thinking.", notes: "Mending nets on the quay." });
  await svc.upsertNpc(db, o, { name: "Hale", role: "agent", known_state: "heard_of", public_description: "HEARDONLY description.", appearance: "HEARDONLY looks.", mannerisms: "HEARDONLY manner.", notes: "HEARDONLY notes." });
  await svc.upsertNpc(db, o, { name: "Zorvath", role: "UNKNOWNROLE villain", known_state: "unknown", public_description: "UNKNOWNDESC description." });
  // The DM's tracking of the world, which can run ahead of what the character knows.
  await svc.upsertNpc(db, o, { name: "Odo Vance", role: "tinker", known_state: "met", public_description: "A chatty tinker.", location: "Hidden Cellar", faction: "The Secret Order", status: "dead" });

  await svc.upsertFaction(db, o, { name: "The Wardens", notes: "Searching the south road." });
  await svc.updateReputation(db, o, { subject: { type: "faction", name: "The Wardens" }, delta: -2, reason: "A wanted notice was posted." });
  await svc.updateReputation(db, o, { subject: { type: "location", name: "Thornquay" }, delta: 1, reason: "Paid fairly." });
  await svc.updateReputation(db, o, { subject: { type: "faction", name: "The Long Pilgrims" }, delta: -1, reason: "Seen on their road." });

  await svc.logEvent(db, o, { kind: "scene", text: "Gunna gave Farreikr a rusted key.", in_game_day: 11, refs: { npcs: ["Gunna"], places: ["Thornquay"] } });
  await svc.logEvent(db, o, { kind: "discovery", text: "A rider mentioned that Hale was asking after a tall farmer.", in_game_day: 12, refs: { npcs: ["Hale"] } });
  await svc.logEvent(db, o, { kind: "scene", text: "The wardens posted a notice at the quay.", refs: { factions: ["The Wardens"], places: ["The Quay"] } });
  await svc.logEvent(db, o, { kind: "note", text: "Pilgrims were seen on the marsh road.", refs: { factions: ["The Long Pilgrims"] } });

  await svc.setSecret(db, o, { title: "The truth", text: "QUOKKA7 secret plot" });
  await svc.setClue(db, o, { title: "Ledger", text: "QUOKKA7 clue text" });
  await svc.setClock(db, o, { name: "QUOKKA7 clock", due_day: 13 }, true);
  return s;
}

describe("people", () => {
  it("lists those met and those heard of, and nobody unknown", async () => {
    const s = await world();
    const agent = await login(s.email, s.password);
    const t = (await agent.get("/journal/people")).text;
    expect(t).toContain("People you have met");
    expect(t).toContain("People you have heard of");
    expect(t).toMatch(/Gunna[\s\S]*net-mender/);
    expect(t).toMatch(/Odo Vance[\s\S]*tinker/);
    expect(t).toMatch(/Hale[\s\S]*agent/);
    for (const hidden of ["Zorvath", "UNKNOWNROLE"]) expect(t, hidden).not.toContain(hidden);
    // Met people are listed before those only heard of.
    expect(t.indexOf("Gunna")).toBeLessThan(t.indexOf("People you have heard of"));
    expect(t.indexOf("People you have heard of")).toBeLessThan(t.indexOf("Hale"));
    expect(t).toContain('href="/journal/people/Gunna"');
    expect(t).toContain('aria-current="page"');
  });

  it("shows everything the character knows about someone met", async () => {
    const s = await world();
    const t = (await (await login(s.email, s.password)).get("/journal/people/gunna")).text;
    expect(t).toContain("Gunna");
    expect(t).toContain("net-mender");
    expect(t).toContain("You have met");
    expect(t).toContain("Old and sharp-eyed.");
    expect(t).toContain("Weathered hands.");
    expect(t).toContain("Hums while thinking.");
    expect(t).toContain("Mending nets on the quay.");
    expect(t).toContain("Gunna gave Farreikr a rusted key.");
  });

  it("shows someone only heard of as a name, a role and what has happened, and nothing longer", async () => {
    const s = await world();
    const res = await (await login(s.email, s.password)).get("/journal/people/Hale");
    expect(res.status).toBe(200);
    expect(res.text).toContain("agent");
    expect(res.text).toContain("You have only heard of");
    expect(res.text).toContain("A rider mentioned that Hale was asking after a tall farmer.");
    expect(res.text).not.toContain("HEARDONLY");
  });

  it("returns 404 for an unknown person, however the name is written, and for one who does not exist", async () => {
    const s = await world();
    const agent = await login(s.email, s.password);
    const unknown = await agent.get("/journal/people/Zorvath");
    const missing = await agent.get("/journal/people/Nobody");
    expect(unknown.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(unknown.text).toBe(missing.text.replace("Nobody", "Zorvath")); // indistinguishable
    for (const variant of ["zorvath", "ZORVATH", " Zorvath ", enc("Zorvath")]) expect((await agent.get(`/journal/people/${variant}`)).status, variant).toBe(404);
    expect(unknown.text).not.toContain("UNKNOWN");
  });

  it("never shows where someone is, whether they are alive, or which group they belong to", async () => {
    const s = await world();
    const agent = await login(s.email, s.password);
    for (const path of ["/journal/people", "/journal/people/Odo%20Vance"]) {
      const t = (await agent.get(path)).text;
      for (const leak of ["Hidden Cellar", "The Secret Order", "dead", "UNKNOWNPLACE", "UNKNOWNGROUP"]) expect(t, `${path} shows ${leak}`).not.toContain(leak);
    }
  });
});

describe("places", () => {
  it("lists those visited and those heard of, with what each is inside, and nowhere unknown", async () => {
    const s = await world();
    const t = (await (await login(s.email, s.password)).get("/journal/places")).text;
    expect(t).toContain("Places you have been");
    expect(t).toContain("Places you have heard of");
    expect(t).toMatch(/The Quay[\s\S]*in Thornquay/);
    expect(t).toContain("St. Ellowen&#39;s");
    // Apostrophes are escaped as &#39; in the page, which a browser reads back as an apostrophe.
    expect(t).toContain(`href="/journal/places/${enc("Hesta's fold, Cold Harrow").replace(/'/g, "&#39;")}"`);
    for (const hidden of ["Hidden Cellar", "UNKNOWNPLACE"]) expect(t, hidden).not.toContain(hidden);
  });

  it("shows a visited place in full, with only known places inside it, standing and linked events", async () => {
    const s = await world();
    const t = (await (await login(s.email, s.password)).get("/journal/places/Thornquay")).text;
    expect(t).toContain("A fishing village of grey slate roofs.");
    expect(t).toContain("Quiet this week.");
    expect(t).toContain("You have been here");
    expect(t).toContain('href="/journal/places/The%20Quay"');
    expect(t).not.toContain("Hidden Cellar"); // a child the character does not know
    expect(t).toContain("liked (+1)");
    expect(t).toContain("Paid fairly.");
    expect(t).toContain("Gunna gave Farreikr a rusted key.");
    const quay = (await (await login(s.email, s.password)).get("/journal/places/The%20Quay")).text;
    expect(quay).toContain("in Thornquay");
    expect(quay).toContain("The wardens posted a notice at the quay.");
  });

  it("shows a place only heard of as its name and kind, and 404s an unknown one", async () => {
    const s = await world();
    const agent = await login(s.email, s.password);
    const named = await agent.get(`/journal/places/${enc("St. Ellowen's")}`);
    expect(named.status).toBe(200);
    expect(named.text).toContain("You have only heard of it");
    expect(named.text).not.toContain("NAMEDPLACE");
    expect((await agent.get("/journal/places/Hidden%20Cellar")).status).toBe(404);
    expect((await agent.get("/journal/places/hidden%20cellar")).status).toBe(404);
  });

  it("copes with names that contain commas and apostrophes", async () => {
    const s = await world();
    const res = await (await login(s.email, s.password)).get(`/journal/places/${enc("Hesta's fold, Cold Harrow")}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain("A stone sheepfold.");
  });
});

describe("groups", () => {
  it("lists those dealt with and those heard of, with standing, and none unknown", async () => {
    const s = await world();
    const t = (await (await login(s.email, s.password)).get("/journal/groups")).text;
    expect(t).toContain("Groups you have dealt with");
    expect(t).toContain("Groups you have heard of");
    expect(t).toMatch(/The Wardens[\s\S]*disliked \(-2\)/);
    expect(t).toMatch(/The Long Pilgrims[\s\S]*wary \(-1\)/);
    for (const hidden of ["The Secret Order", "UNKNOWNGROUP"]) expect(t, hidden).not.toContain(hidden);
  });

  it("shows a known group in full without its members, and a named one as a name and kind", async () => {
    const s = await world();
    const agent = await login(s.email, s.password);
    const known = (await agent.get("/journal/groups/The%20Wardens")).text;
    expect(known).toContain("The crown&#39;s road officers.");
    expect(known).toContain("Searching the south road.");
    expect(known).toContain("disliked (-2)");
    expect(known).toContain("A wanted notice was posted.");
    expect(known).toContain("The wardens posted a notice at the quay.");
    expect(known).not.toContain("Odo Vance"); // membership is never listed
    expect(known).not.toContain("Members");

    const named = await agent.get("/journal/groups/The%20Long%20Pilgrims");
    expect(named.status).toBe(200);
    expect(named.text).toContain("You have only heard of them");
    expect(named.text).toContain("Pilgrims were seen on the marsh road.");
    expect(named.text).not.toContain("NAMEDGROUP");
    expect((await agent.get("/journal/groups/The%20Secret%20Order")).status).toBe(404);
  });
});

describe("access, escaping and readiness", () => {
  it("does not let another user see or probe the campaign's people, places or groups", async () => {
    const a = await world();
    const b = await scene();
    await svc.upsertCharacter(db, b.owner, { name: "Someone else" });
    await svc.upsertNpc(db, b.owner, { name: "Gunna", role: "ferryman", known_state: "met", public_description: "A different Gunna." });
    const agent = await login(b.email, b.password);
    const own = (await agent.get("/journal/people")).text;
    expect(own).toContain("ferryman"); // their own list
    expect(own).not.toContain("net-mender"); // not mine
    const theirs = (await agent.get("/journal/people/Gunna")).text;
    expect(theirs).toContain("A different Gunna.");
    expect(theirs).not.toContain("Old and sharp-eyed.");
    for (const path of ["people", "people/Gunna", "places", "places/Thornquay", "groups", "groups/The%20Wardens"]) {
      expect((await agent.get(`/journal/${path}?campaign=${a.campaign}`)).status, path).toBe(404);
    }
  });

  it("escapes hostile names and text on every new page", async () => {
    const s = await scene();
    const evil = `<img src=x onerror=alert(1)>`;
    await svc.upsertCharacter(db, s.owner, { name: "Hero" });
    await svc.upsertNpc(db, s.owner, { name: evil, role: `<b>role</b>`, known_state: "met", public_description: `<script>alert(1)</script>`, notes: evil });
    await svc.upsertLocation(db, s.owner, { name: `${evil} place`, public_description: evil, known_state: "visited" });
    await svc.upsertFaction(db, s.owner, { name: `${evil} group`, public_description: evil, known_state: "known" });
    await svc.logEvent(db, s.owner, { kind: "scene", text: `${evil} </li><script>x()</script>`, refs: { npcs: [evil] } });
    const agent = await login(s.email, s.password);
    for (const path of ["/journal/people", `/journal/people/${enc(evil)}`, "/journal/places", `/journal/places/${enc(`${evil} place`)}`, "/journal/groups", `/journal/groups/${enc(`${evil} group`)}`]) {
      const res = await agent.get(path);
      expect(res.status, path).toBe(200);
      expect(res.text, path).not.toMatch(/<script|<img|<b>role<\/b>|onerror=alert\(1\)>/);
      expect(res.text, path).toContain("&lt;");
    }
  });

  it("explains empty pages until the one-off review has run, and 404s the details", async () => {
    const s = await world();
    await db.update(campaigns).set({ journalReadyAt: null }).where(eq(campaigns.id, s.campaign));
    const agent = await login(s.email, s.password);
    for (const path of ["/journal/people", "/journal/places", "/journal/groups"]) {
      const t = (await agent.get(path)).text;
      expect(t, path).toContain("still going through your notes");
      for (const name of ["Gunna", "Thornquay", "The Wardens", "Hale"]) expect(t, `${path} lists ${name}`).not.toContain(name);
    }
    for (const path of ["/journal/people/Gunna", "/journal/places/Thornquay", "/journal/groups/The%20Wardens"]) expect((await agent.get(path)).status, path).toBe(404);
  });

  it("says plainly when there is nothing yet", async () => {
    const s = await scene();
    await svc.upsertCharacter(db, s.owner, { name: "Hero" });
    const agent = await login(s.email, s.password);
    expect((await agent.get("/journal/people")).text).toContain("Nobody yet.");
    expect((await agent.get("/journal/places")).text).toContain("Nowhere yet.");
    expect((await agent.get("/journal/groups")).text).toContain("None yet.");
  });

  it("only shows linked events that are part of the record", async () => {
    const s = await world();
    await svc.logEvent(db, s.owner, { kind: "scene", text: "A mistaken line about Gunna.", refs: { npcs: ["Gunna"] } });
    const id = (await svc.sessionStart(db, s.owner, {})).recent_events.find((e) => e.text === "A mistaken line about Gunna.")!.id;
    await svc.retconEvent(db, s.owner, { event_id: id, correction: "Gunna was not there after all." });
    await db.insert(events).values({ campaignId: s.campaign, kind: "note", text: "A system line about Gunna.", refs: { npcs: ["Gunna"] }, canon: false });
    const t = (await (await login(s.email, s.password)).get("/journal/people/Gunna")).text;
    expect(t).not.toContain("A mistaken line");
    expect(t).not.toContain("A system line");
    expect(t).toContain("Gunna gave Farreikr a rusted key.");
    expect(t.includes("Gunna was not there after all.")).toBe(false); // the correction is not linked, so it is not shown here
  });

  it("never shows anything hidden, on any of the new pages", async () => {
    const s = await world();
    const agent = await login(s.email, s.password);
    const paths = ["/journal/people", "/journal/people/Gunna", "/journal/people/Hale", "/journal/places", "/journal/places/Thornquay", `/journal/places/${enc("St. Ellowen's")}`, "/journal/groups", "/journal/groups/The%20Wardens", "/journal/groups/The%20Long%20Pilgrims"];
    for (const path of paths) {
      const t = (await agent.get(path)).text;
      for (const leak of ["QUOKKA7", "secret plot", "clue text", "Zorvath", "UNKNOWN", "HEARDONLY", "NAMEDPLACE", "NAMEDGROUP", "Hidden Cellar", "The Secret Order"]) {
        expect(t, `${path} shows "${leak}"`).not.toContain(leak);
      }
    }
  });
});
