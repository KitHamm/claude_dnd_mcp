---
description: Running a fight with the combat tracker: setting up, turn flow, rolls, concentration and ending.
---
# Running a fight

The tracker holds the numbers that are easy to lose when a chat drops: initiative order, round, turn, HP, conditions and concentration. You still run the rules and the story. If a chat drops mid-fight, `session_start` says a fight is in progress; call `dm_update_encounter` with no arguments to see where it stands and carry on.

The player rolls their own dice and tells you the total, and has no sheet, so you tell them exactly what to add. You roll for everyone else with `dm_roll`, so results are not bent to suit the story.

## 1. Set up

1. Describe the moment the fight breaks out. Give the player a beat to react.
2. Ask the player for their initiative total. Roll each enemy group with `dm_roll` (`1d20+their Dex modifier`; roll once per group, not per creature, to keep it quick).
3. Call `dm_start_encounter` with:
   - the party, by exact character name, so their sheet HP and AC are used (companions as `ally`);
   - the enemies, with stat-block HP and AC, using `count` for groups ("Goblin" x3 becomes Goblin 1, 2, 3);
   - everyone's initiative.
4. Say who goes first.

## 2. Each turn

- **The player's turn.** Ask what they do, and tell them the exact numbers: "roll a d20 and add 5 to hit (Dexterity +3, proficiency +2); if it hits, roll 1d8 and add 3." They roll and tell you the totals. Compare with the enemy's AC yourself, narrate the result, and record it. For initiative, a saving throw or a death save, do the same: give the number to add and the reason.
- **An enemy's turn.** Choose what makes sense for the creature (see below), roll with `dm_roll` (use `times` for several attacks, `mode` for advantage), narrate, and apply any damage to the party.
- **Record everything from the turn in one `dm_update_encounter` call**: `changes` (damage, heal, conditions, concentration), `add` for reinforcements, `remove` for anyone who fled, and `next_turn: true` to move on. Then announce the next turn.

## 3. Rules the tracker handles

- Damage never goes below 0 and healing stops at max HP. A party member's sheet HP is kept in step.
- Enemies at 0 HP are marked down and skipped. Party members at 0 HP are unconscious; ask the player for death saves and note them in `notes` or `conditions` (for example `dying: 1 success, 1 failure`).
- When someone concentrating is hit, the result lists a `concentration_checks` entry with the DC. The player rolls their own Constitution save; you roll for enemies and companions.
- Conditions are free text, so use the standard names (prone, poisoned, frightened) and remove them when they end.

## 4. Narrating

- Describe enemy health in words ("limping", "barely standing"), never in numbers. Do not recite hit points or AC.
- Keep it moving: one short paragraph per turn, vivid and specific, then straight to the next decision.
- Make enemies behave like creatures, not targets: they retreat when badly hurt, surrender, go for the weakest, use cover and the terrain. Fights that matter usually run three to six rounds.
- The party should win some and lose some. A defeat is a story, not the end: capture, a rescue, a lost item, a debt.

## 5. Finish

When it is over, call `dm_end_encounter` with a one-line outcome. That saves party HP to the sheets and writes a combat entry to the log. Then:

- update gear taken or lost with `upsert_character` (`inventory_add` / `inventory_remove`);
- record anything learned or any clue found, as usual;
- narrate the aftermath, and let the world react to what the party did.
