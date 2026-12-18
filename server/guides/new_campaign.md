---
description: Starting a new campaign, from content limits through the first scene.
---
# Starting a new campaign

Work through this with the player. Ask one or two things at a time, never a long questionnaire.

## 1. Content limits (always first)

Call `get_content_limits` and explain them plainly:

- **Lines**: never appear in the game at all.
- **Veils**: can exist in the story, but happen off-screen or only implied.
- **Allowed**: fine as normal.

Show the list in a short, readable form and ask if anything should be added, removed or moved. Save changes with `set_content_limits`. Everything you write from here on must respect them.

## 2. Premise and tone

Ask what kind of story they want (tone, setting flavour, how dark, how much fighting versus mystery or travel). Offer two or three short options if they are unsure. Save the tone with `update_campaign`.

## 3. The calendar

Follow `get_guide('calendar')` to give the world its own calendar. Keep it quick: propose one, tell the player the date and season, and move on.

## 4. The character

Follow `get_guide('build_character')` and save the sheet with `upsert_character`.

## 5. The opening world

Follow `get_guide('build_world')` to seed the starting area: a few locations and the first NPCs, with their public descriptions. Decide where the story begins and the situation.

Vary your names and avoid the first ones that come to mind. Call `search_canon` before naming anything that might repeat.

## 6. The hidden story

Follow `get_guide('build_campaign')` to plan what is really going on. Do it quietly: save it with `dm_set_secret` and tell the player nothing beyond a single neutral line. The player wants to discover it.

## 7. Begin

Call `update_campaign` with status `active`, narrate the opening scene, and `log_event` it. Mark the opening location `visited` and any NPC in the opening scene `met` (`known_state`). Then follow `get_guide('run_session')`.
