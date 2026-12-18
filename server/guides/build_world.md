---
description: Seeding the starting area with locations and NPCs, including what is secretly true about them.
---
# Building the starting world

Do not build the whole world. Build the area the story starts in, richly, and add more as the player travels.

## Seed the starting area

1. **Locations**: the starting town or settlement and two or three places near it. For each, `upsert_location` with a `kind` and a `public_description` (what the player would see and hear). If a place hides something, record that separately with `dm_set_secret` (about that location). Use `parent` to nest places (a tavern inside a town). Set `known_state` to `visited` for where the story opens and `named` for places the player has heard of.
2. **NPCs**: four to six people the player is likely to meet first. They start `unknown`, so the player does not see them until they have been met. For each, `upsert_npc` with `role`, `appearance`, `mannerisms` (how to play them), a `public_description`, and a `location`. Record anyone's hidden agenda separately with `dm_set_secret` (about that NPC). Most people should be ordinary and honest; not everyone is a mystery.
3. **Groups.** If there are organisations, orders, religions or guilds the area's people belong to, create them with `upsert_faction` (a `public_description` of what the player can see or hear, `known_state` `named` or `known` only once the player has met it) and attach people with `upsert_npc`'s `faction`. What a group really wants goes in `dm_set_secret` about the faction.
4. **Make them distinct.** Name everyone with `suggest_names` (pick a culture for the region; it never repeats a name), and vary voices, ages and attitudes. Roll `dm_roll_table` on `npc_quirks` and `npc_looks` for the details you would otherwise default. Check `search_canon` so nothing repeats.

## The bigger picture

The overall plot is planned separately, after the world and the character exist: see `get_guide('build_campaign')`. Do not decide it here, and do not discuss it with the player.

## Rules for secrets

- `public_description` is what the player can learn by looking and asking. Hidden things go in `dm_set_secret` only, and the player never sees them.
- Keep the interview about tone and what the player wants, not the plot.
- Respect the content limits in everything you write.

Later in play, use `upsert_npc` and `upsert_location` to add people and places as they come up, set `known_state` as the player encounters them (a person is `met` once they are in a scene together, `heard_of` if only mentioned; a place is `visited` or `named`), and update `status` when someone dies or goes missing.
