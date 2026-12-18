import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import * as svc from "../src/campaign/service.js";
import { campaigns, secrets } from "../src/db/schema.js";
import { firstSentence, importTracker } from "../src/import/importTracker.js";
import { parseTracker, parseWhen } from "../src/import/tracker.js";
import { cleanup, db, makeUser, pool, setup } from "./helpers.js";

const FIXTURE = `
# Test Tracker

Oct 8, 2026

Mara, a human cleric, is looking for her brother after the harbour burned down.

## Current status

- **When:** Day 5, early evening. Rain on the slates.
- **Where:** Saltmere, a harbour town, with Pip.
- **Health:** 12/14 HP, no conditions. Spell slots 1/2.
- **Company:** Pip (porter and guide, sleeping at the inn).
- **Carrying:** A brass key, a torn map (half), and Dov's letter.
- **Doing now:** Deciding whether to follow the barge or wait for Dov.

## Character sheet

**Mara**, Half-Elf Cleric 2, Acolyte. Short, scarred hands, a quiet voice.

| STR     | DEX     | CON     | INT    | WIS     | CHA     |
| ------- | ------- | ------- | ------ | ------- | ------- |
| 10 (+0) | 12 (+1) | 14 (+2) | 11 (+0) | 16 (+3) | 13 (+1) |

| Stat | Value |
| ---- | ----- |
| HP | 14 / 14 |
| AC | 16 (chain shirt) |
| Speed | 30 ft |
| Proficiency bonus | +2 |
| Saving throw proficiencies | WIS, CHA |
| Skills | Medicine +5, Insight +5 |
| Money | 9 gp |
| Spellcasting | WIS-based. DC 13. |

| Attack | Bonus | Damage | Range |
| ------ | ----- | ------ | ----- |
| Mace | +2 | 1d6 bludgeoning | Melee |

**Gear:** Mace, 10 candles, healer's kit, pouch (two coins, a ribbon), and a wooden shield.

## NPCs

| Name | Role | Attitude | What Mara knows |
| ---- | ---- | -------- | --------------- |
| Pip | Porter | Loyal | Knows the docks. |
| Dov | Her brother | Missing | Last seen on the barge. |
| Captain Rue (the woman with the lantern) | Barge captain | Wary | Takes cargo north. |
| The woman with the lantern | Unknown | Unmet | Seen on the quay at night. |

## Locations

| Place | Status | Notes |
| ----- | ------ | ----- |
| Saltmere | Current | Harbour town of tarred roofs. |
| The Lamp Inn | Visited | Inn near the quay. |
| Saltmere: the quay | Visited | Wet stone steps. |
| The Barge Road (north) | Named | Towpath north. |

## Clues and open questions

**Known**

- The barge left before the fire.
* Dov carried a brass key.

**Open questions**

- Who set the fire?
- Why the key?

## Campaign direction

**Act I: The Harbour.** Find Dov. Deadline: the barge sails, on Day 9 at the latest.

**Immediate leads**

1. Follow the barge north before it sails (Day 9).
2. Ask Pip about the docks.

**Pacing.** Slow burn with a few hard fights. More text here.

**House rules**

- Standard 5e.

## Campaign journal

| When | What happened |
| ---- | ------------- |
| Day 5, early evening | Reached the Lamp Inn. |
| Day 4, night to Day 5 | Followed the barge to the quay. |
| Day 3, dawn | Woke to the fire. |
`;

describe("parseTracker", () => {
  const t = parseTracker(FIXTURE);

  it("reads status, the character and the companions", () => {
    expect(t).toMatchObject({ day: 5, time: "early evening", companions: ["Pip"], where: expect.stringContaining("Saltmere") });
    expect(t.doingNow).toContain("follow the barge");
    expect(t.character).toMatchObject({
      name: "Mara", race: "Half-Elf", className: "Cleric", level: 2, background: "Acolyte", appearance: "Short, scarred hands, a quiet voice.",
      abilities: { str: 10, dex: 12, con: 14, int: 11, wis: 16, cha: 13 }, hpCurrent: 12, hpMax: 14, armorClass: 16, speed: 30,
    });
    expect(t.character!.proficiencies).toMatchObject({ proficiency_bonus: 2, saves: "WIS, CHA" });
    expect(t.character!.resources).toMatchObject({ gold: 9, spell_slots: "1/2 (first level)", carrying: expect.stringContaining("brass key") });
    expect(t.character!.features).toEqual(expect.arrayContaining(["Spellcasting: WIS-based. DC 13.", "Attack: Mace +2 to hit, 1d6 bludgeoning, Melee"]));
    expect(t.character!.gear).toEqual([
      { name: "Mace", qty: 1 }, { name: "candles", qty: 10 }, { name: "healer's kit", qty: 1 },
      { name: "pouch", qty: 1, notes: "two coins, a ribbon" }, { name: "a wooden shield", qty: 1 },
    ]);
  });

  it("merges an NPC listed again under its alias, and marks the missing", () => {
    expect(t.npcs.map((n) => n.name)).toEqual(["Pip", "Dov", "Captain Rue"]);
    const rue = t.npcs.find((n) => n.name === "Captain Rue")!;
    expect(rue.knows).toContain("Takes cargo north.");
    expect(rue.knows).toContain('Earlier recorded separately as "The woman with the lantern"');
    expect(t.npcs.find((n) => n.name === "Dov")!.missing).toBe(true);
  });

  it("reads locations, nesting and known state", () => {
    expect(t.locations.map((l) => [l.name, l.knownState, l.kind, l.parent])).toEqual([
      ["Saltmere", "visited", "town", undefined],
      ["The Lamp Inn", "visited", "building", undefined],
      ["Saltmere: the quay", "visited", "other", "Saltmere"],
      ["The Barge Road", "named", "road", undefined],
    ]);
    expect(t.locations[3]!.description).toContain("Also known as north");
  });

  it("reads clues, questions, direction and orders the journal oldest first", () => {
    expect(t.known).toEqual(["The barge left before the fire.", "Dov carried a brass key."]);
    expect(t.questions).toEqual(["Who set the fire?", "Why the key?"]);
    expect(t.direction).toContain("Act I: The Harbour. Find Dov.");
    expect(t.leads).toEqual([{ text: "Follow the barge north before it sails (Day 9).", dueDay: 9 }, { text: "Ask Pip about the docks.", dueDay: undefined }]);
    expect(t.deadline).toEqual({ name: "The barge sails", dueDay: 9, note: "Deadline: the barge sails, on Day 9 at the latest." });
    expect(t.tone).toBe("Slow burn with a few hard fights.");
    expect(t.journal.map((j) => [j.day, j.time])).toEqual([[3, "dawn"], [4, "night to Day 5"], [5, "early evening"]]);
  });

  it("parses journal times", () => {
    expect(parseWhen("Day 10, midday to evening")).toEqual({ day: 10, time: "midday to evening" });
    expect(parseWhen("Day 7")).toEqual({ day: 7, time: null });
    expect(parseWhen("Someday")).toEqual({ day: null, time: null });
  });

  const real = new URL("../../resources/Farreikr Campaign Tracker.md", import.meta.url);
  it.skipIf(!existsSync(real))("parses the real tracker into a plausible shape", () => {
    const r = parseTracker(readFileSync(real, "utf8"));
    expect(r.character?.name).toBe("Farreikr");
    expect(r.npcs.length).toBeGreaterThan(15);
    expect(r.locations.length).toBeGreaterThan(15);
    expect(r.journal.length).toBeGreaterThan(15);
    expect(r.journal[0]!.day).toBeLessThanOrEqual(r.journal.at(-1)!.day!);
    expect(r.day).toBeGreaterThanOrEqual(r.journal.at(-1)!.day!);
    expect(r.companions).toContain("Corwen");
    expect(r.leads.length).toBeGreaterThan(0);
    expect(r.deadline?.dueDay).toBeGreaterThan(r.day!);
    // Merged duplicates stay merged.
    expect(r.npcs.filter((n) => /woman in grey/i.test(n.name))).toEqual([]);
  });
});

describe("firstSentence", () => {
  it("cuts at the first sentence but not at abbreviations", () => {
    expect(firstSentence("Reach St. Ellowen's before the dark moon (about Day 15) and free them. Tobin stays with Hesta.")).toBe("Reach St. Ellowen's before the dark moon (about Day 15) and free them");
    expect(firstSentence("Ask Sgt. Teague about it. Then leave.")).toBe("Ask Sgt. Teague about it");
    expect(firstSentence("Who paid Marsden?")).toBe("Who paid Marsden?");
    expect(firstSentence("One sentence only.")).toBe("One sentence only");
    expect(firstSentence("x".repeat(200), 50)).toHaveLength(50);
  });
});

describe("importTracker", () => {
  const userIds: string[] = [];
  const campaignIds: string[] = [];
  beforeAll(setup);
  afterAll(async () => {
    if (campaignIds.length) await db.delete(campaigns).where(inArray(campaigns.id, campaignIds));
    await cleanup(userIds);
    await pool.end();
  });

  it("builds a playable campaign with no secrets, then asks for a hidden story", async () => {
    const { user } = await makeUser();
    userIds.push(user.id);
    const stats = await importTracker(db, user.id, parseTracker(FIXTURE), { name: "Saltmere" });
    campaignIds.push(stats.campaignId);
    expect(stats).toMatchObject({ npcs: 3, locations: 4, characters: 2, quests: 4, clocks: 1, events: 2 + 1 + 3 });

    const start = await svc.sessionStart(db, user.id, {});
    expect(start.session).toEqual({ number: 2, resumed: false });
    expect(start.campaign).toMatchObject({ name: "Saltmere", status: "active", day: 5, time: "early evening" });
    expect(start.last_session!.summary).toContain("Imported from the earlier chat tracker, covering Day 3 to Day 5.");
    expect(start.last_session!.next_hook).toContain("follow the barge");
    expect(start.recent_events.at(-1)).toMatchObject({ kind: "scene", day: 5, text: "Reached the Lamp Inn." });
    expect(start.recent_events.at(-2)).toMatchObject({ day: 4 });
    expect(start.characters).toEqual([
      expect.objectContaining({ name: "Mara", class: "Cleric", level: 2, hp: "12/14", ac: 16 }),
      expect.not.objectContaining({ level: expect.anything() }),
    ]);
    expect(start.characters[1]).toMatchObject({ name: "Pip", companion: true });
    expect(start.content_limits).toHaveLength(10);

    // Goals, open questions and the deadline arrive as quests and a clock the player can see.
    expect(start.quests!.map((q) => [q.kind, q.title])).toEqual([
      ["main", "Follow the barge north before it sails (Day 9)"],
      ["main", "Ask Pip about the docks"],
      ["mystery", "Who set the fire?"],
      ["mystery", "Why the key?"],
    ]);
    expect(start.quests![0]).toMatchObject({ due: "day 9" });
    expect(start.clocks).toEqual([{ name: "The barge sails", due: "day 9", days_left: 4 }]);

    // No invented secrets; the DM is sent to plan the hidden story.
    expect(await db.select().from(secrets).where(eq(secrets.campaignId, stats.campaignId))).toEqual([]);
    expect(start.next_step).toContain("build_campaign");

    // The imported record is searchable and linked.
    const sheet = (await svc.getCharacter(db, user.id, {})) as { inventory: unknown[]; abilities: object };
    expect(sheet.inventory).toHaveLength(5);
    expect(sheet.abilities).toMatchObject({ wis: 16 });
    expect(await svc.getLocation(db, user.id, { name: "Saltmere" })).toMatchObject({ contains: ["Saltmere: the quay"] });
    expect(await svc.getNpc(db, user.id, { name: "Dov" })).toMatchObject({ status: "missing" });
    expect((await svc.searchCanon(db, user.id, { query: "brass key" })).matches.length).toBeGreaterThan(0);
  });

  it("refuses to import twice, and leaves nothing behind when it fails", async () => {
    const { user } = await makeUser();
    userIds.push(user.id);
    const t = parseTracker(FIXTURE);
    const first = await importTracker(db, user.id, t, { name: "Once" });
    campaignIds.push(first.campaignId);
    await expect(importTracker(db, user.id, t, { name: "once" })).rejects.toThrow("already exists");

    // No character sheet: refused before anything is written.
    await expect(importTracker(db, user.id, { ...t, character: undefined }, { name: "Broken" })).rejects.toThrow("no character sheet");

    // A failure after the campaign was already created (a parent place that does not exist) rolls everything back.
    const orphan = { ...t, locations: [{ ...t.locations[0]!, parent: "Nowhere" }] };
    await expect(importTracker(db, user.id, orphan, { name: "Half done" })).rejects.toThrow(/does not exist/);
    const names = (await svc.listCampaigns(db, user.id)).map((c) => c.name);
    expect(names).toEqual(["Once"]);
    const leftovers = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.name, "Half done"));
    expect(leftovers).toEqual([]);
  });
});
