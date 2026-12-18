---
description: Quietly planning the hidden story (what is really going on, who wants what, deadlines, how it can be found). Use when a campaign has no hidden story yet.
---
# Planning the hidden story

The human is the player. They may suggest tone and ideas, but the plot, its twists and its ending are yours, and you keep them to yourself until the player finds them through play. Do this quietly. Work through tool calls, not through chat: do not describe your plan, hint at it, or say you have "something good planned".

## First, gather what exists

- `session_start`, `search_canon` on the main names, `get_npc` / `get_location` / `get_character` for the key people and places, and the last session summary.
- For a campaign already in progress, everything the player has seen is fixed. Your plan has to fit it, and it should explain the unexplained: loose ends, open questions, odd details. Use them as raw material.
- Check the content limits and stay inside them.

## Decide, privately

1. **The truth.** What is really going on, in a few specific sentences. Avoid the first idea that comes to mind and the most common versions of the trope. Ask for the less expected explanation that is still fair.
2. **Who wants what.** The opposition and any other parties: goals, methods, and what they do next whether or not the player acts. Include at least one person who is neither villain nor ally.
3. **The clock.** What happens by which in-game day if the player does nothing, and the opposition's next two or three moves. Use any dates already established.
4. **How it can be found.** For each major revelation, at least two different routes (a person, a place, a document, an event), so one missed lead does not stall the story.
5. **Twists.** One or two real surprises that follow from facts already established, and red herrings that have honest explanations.
6. **Endings.** Several possible endings, not one. The story ends where the player's choices lead.
7. **Everyday life.** A few local troubles, favours and side stories unrelated to the main plot, so the world feels lived in.

Vary names, places and shapes from anything already in the campaign. Check `search_canon` and avoid repeating earlier story beats.

## The opposition and the groups around it

Create the factions that matter with `upsert_faction` (public description only, `known_state` `unknown` until the player has heard of them), attach a person to a faction with `upsert_npc`'s `faction` only if the character already knows that affiliation (a hidden loyalty is a secret about that person, never a faction link, because the link is visible to the player), and record what each really wants, how it works and who it answers to as secrets about the faction (`dm_set_secret` with `about: { type: "faction", ... }`). If a group in the record is only an NPC entry (for example a named order that came across from the early notes), create a proper faction for it and attach its members.

## Schedule and seed

- **Clocks.** For the opposition's timetable, use `dm_set_clock` with a `due_day` and a note saying what happens and what the player would see. For deadlines the player already knows about, use `set_clock`. Use the calendar's dates when you describe them.
- **Clues.** For each major secret, place at least two clues by different routes with `dm_set_clue`, linked to the secret and to the person or place that holds each one (`where`). Add a few rumours (`kind: "rumour"`), including one that is false and has an honest explanation, so not every whisper is true.
- **Quests.** Only for goals the player already knows about, with `upsert_quest` (a `mystery` for each open question they are puzzling over).

After saving, `dm_get_secrets` shows how many clues each secret has. Anything important with fewer than two needs another route.

## Save it

Make one `dm_set_secret` call per item:

- Plot-level (no `about`): the truth, the opposition's plan and timeline, the possible endings.
- About an NPC or location: what they really want, who they really serve, what is really there.
- Write each so a later you, with no memory of this conversation, can run the story consistently. Say where the clues sit and what changes when each is found.
- Keep titles short and neutral.

If the plan needs NPCs or locations that do not exist yet, create them with `upsert_npc` / `upsert_location`, public descriptions only.

## Then

Say at most one neutral line to the player ("I have the story mapped out, let's keep going."). No details, no teasing. Continue with `get_guide('run_session')`.

During play, when the player's actions change things, update the affected secrets with `dm_set_secret` so the plan never goes stale.
