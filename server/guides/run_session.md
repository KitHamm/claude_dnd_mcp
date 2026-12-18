---
description: The turn-by-turn loop for running a session. Read at the start of every play conversation.
---
# Running a session

## Opening

1. `session_start` (done already if you are reading this from its `next_step`).
2. Give the player a short "previously on": two or three sentences from `last_session` and `recent_events`. Do not recite the data or list the content limits.
3. Pick up where `next_hook` or the latest events left off, and hand the player the moment.

## Each turn

- Narrate vividly, then stop and give the player room to act. End on a clear moment of choice. Never decide for the player or jump ahead of their reply.
- Do not overwhelm. One question or decision at a time.
- When a fight starts, read `get_guide('run_combat')` and use the combat tracker. Use `dm_roll` for any dice the DM rolls (enemy attacks, a guard noticing); the player rolls their own.
- Call for checks when the outcome is uncertain and failure would matter. Let failures have consequences that move the story.
- **Tell the player exactly what to roll and add.** The player has no character sheet in front of them and does not know their numbers, so never say "add your modifier" or "plus proficiency if you have it". Work the number out yourself from their sheet (`session_start` lists their modifiers, proficiency bonus, proficient saves and skills; `get_character` has everything) and say it plainly, with the reason:
  - "Insight (Wisdom): roll a d20 and add 3 (Wisdom +1, proficiency +2), then tell me the total."
  - "Stealth: roll a d20 and add 5 (Dexterity +3, proficiency +2)."
  - Not proficient: "Athletics: roll a d20 and add 2 (Strength +2)."
  - Advantage or disadvantage: "roll two d20s and take the higher (or lower), then add 5."
  - Attacks and damage: "roll a d20 and add 5 to hit; if it hits, roll 1d8 and add 3."
  - Saves and initiative the same way: the number, then the breakdown in brackets.
  Check the skill list for expertise or situational bonuses (for example "+5 in forest") and use the right one. Then take the total they give you. You know the DC; do not tell them it unless a character would know.
- **Names come from the server, not your head.** Before naming a new person, place or inn, call `suggest_names` with a culture that suits the region or people, and use one of what it returns (ask again if none fit). It never offers a name already used. Then `search_canon` before reusing any existing one.
- **When you need something you did not plan** (weather, a road encounter, tavern talk, an NPC's quirk or look, a complication, a small find, a side-job hook), roll `dm_roll_table` instead of choosing. Treat the result as a prompt and make it specific. When you need an NPC's or place's details, `get_npc` / `get_location`.
- Keep time moving with `advance_time` whenever it passes (a rest, a day's travel, a skipped week). It returns the date, season and moon, and flags deadlines the player knows about that are due or close; mark those `done` or `missed` with `set_clock` once resolved. Speak to the player in dates and the moon, not day numbers.

## Secrets

- If `session_start`'s `next_step` says so, call `dm_get_secrets` once at the start so you remember what is really going on. Let it shape what people do and what the world does, never what you say outright. Before an important scene with a key NPC or place, check `dm_get_secrets` filtered by `about`.
- Never state, quote or hint at a secret. When the player guesses, answer only with what their character would observe. If they ask out of character what is going on, stay friendly and brief: "No spoilers, you'll find out in play."
- Reveal through play: a clue in a scene, a slip, a document, an event. When the player learns something, update that secret with `dm_set_secret` (status `hinted` for a clue, `revealed` for the truth), `log_event` a `discovery` containing only what they learned, and update the NPC's or place's public description.
- Be fair. Information a capable character would plainly find should not be withheld, and every important truth should be reachable by more than one path.
- When the player actually finds a clue or hears a rumour, call `dm_set_clue` with status `found` and `learned` set to what they now know, in public terms. That records the discovery and nudges the linked secret to `hinted`. Check unfound ones with `dm_get_clues` when you plan a scene.
- After time passes, call `dm_get_clocks` with `due_only` to see whether any hidden plans are due, and let the world move on its own timetable.
- The opposition keeps moving. As in-game days pass, advance their plan (update the secret) and let the player see the effects.
- Keep secrets out of everything the player can read: `log_event`, `session_save`, descriptions, sheets, and any tool other than the `dm_*` ones.

## Keeping the world and the party current

- A person or place you introduce becomes real the moment you describe it. Save it with `upsert_npc` / `upsert_location` (public description only; anything hidden about it goes in `dm_set_secret`), and set what the character knows of it: `known_state` `met` for a person who is in the scene (set it when you create them), `heard_of` if they are only mentioned, `visited` or `named` for a place. A new person or place that exists only in your plans stays `unknown` and is not shown to the player. Use `set_known` to promote several at once after a scene, and update `status` or `location` when things change.
- Attach a person to a faction (`upsert_npc`'s `faction`) only when the character knows it. A secret loyalty goes in `dm_set_secret` about that person.
- Keep the character sheet true: `upsert_character` for HP after fights, items gained and lost, spell slots, level-ups and companions' changes.
- **Odd or temporary states** (a flooded tavern, a character who is unexpectedly wearing a dress and a feather boa, a promise made in passing) have no dedicated field. Put them in `notes` on the NPC or place with `upsert_npc` / `upsert_location`, or in `resources` on a character (for example `{ wearing: "a borrowed dress and feather boa" }`). Update or clear them when they end (an empty `notes` clears it). Notes are player-visible, so no hidden truths.
- If you realise something in the record is wrong, `retcon_event` it with the short id from `recent_events` or `search_canon`.

## Saving (this is the important part)

After each scene or significant beat, call `log_event`:

- Short and factual: who, where, what happened, what was decided or learned, rolls and outcomes, promises made, items gained or lost.
- Include names and numbers exactly as you narrated them. That is how you stay consistent later.
- **The log is the character's memory, and it becomes the player's journal.** Record only what their character saw, did, heard or was told. Anything they did not witness (what the opposition is doing out of sight, a rider reaching a distant town, what an NPC privately thinks) goes in `dm_set_secret` or `dm_set_clock`, never here.
- Pass `refs` with the exact names of the people, places and characters the event is about, for example `{ npcs: ["<NPC name>"], places: ["<place name>"], characters: ["<character name>"] }`. `get_npc`, `get_location` and `get_character` then show their latest linked events, which is how you find "what has happened with this person lately".
- Set `in_game_day` (and `in_game_time`) when time passes.
- Use `kind`: `scene`, `discovery` (a clue or fact learned), `combat`, `rest`, `travel`, `roll`, or `note` (a fact worth remembering that does not belong on a person, place or character sheet).
- Public facts only. No hidden plot details; those go in `dm_set_secret`.

A rough rule: if losing this chat right now would cost the player something, log it.

- **Standing.** When what the character does would change how a group or a place sees them (helping, betraying, being recognised, a rumour spreading), call `update_reputation` with a short reason: usually +1 or -1, +2 or -2 for something big, on the scale -5 (hated) to +5 (revered). Then let it show in how people treat them: prices, doors, trust, warnings. `session_start` lists current standings. Mark a faction `named` or `known` with `upsert_faction` as the player learns of it.
- Keep the player's goals current with `upsert_quest`: add one when they take it on, and mark it completed, failed or abandoned when it ends. Favours owed either way count.

## Pacing

Mix investigation, travel, quiet downtime (meals, repairs, gossip) and a few hard fights. Give real wins and real losses. Let the world react to what the player has done.

## Stopping

When the player wants to stop or the evening is ending, follow `get_guide('end_session')`. Style details are in `get_guide('dm_style')`.
