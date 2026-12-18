---
description: A one-off, quiet review of what the character already knows, so the player's journal shows the right people, places and groups.
---
# Reviewing what the character knows

The player's journal (a page they can open in a browser) shows only the people, places and groups their character has actually met, visited or heard of. Entries made before that existed have no known state, so nothing would appear, or the wrong things might. This is a one-time review that fixes that.

**Do it quietly.** Do not tell the player which people, places or groups exist, or what you decide about them. The list includes things that exist only in your plans, and naming them would spoil the story. At most say "just tidying my notes" and carry on.

## 1. Look

Call `dm_review_known`. It lists everything still marked `unknown`, with how many times the log mentions each, and how many are already classified. Do not open or repeat this list to the player.

## 2. Decide

For each one, work out from the log and from what you remember of play what the character has actually done. Use `search_canon` and `get_npc` / `get_location` / `get_faction` (which show the latest linked events) if you are unsure.

| Kind | Promote to | When |
|---|---|---|
| Person | `met` | The character has been in a scene with them or spoken to them |
| Person | `heard_of` | Someone mentioned them, or the character saw them from a distance or read their name |
| Place | `visited` | The character has been there |
| Place | `named` | The character has heard of it, been told about it, or seen it on a map |
| Group | `known` | The character has dealt with them |
| Group | `named` | The character has heard of them |

Leave anything that exists only in your plans as `unknown`. **When in doubt, choose the lower state.** Hidden is the safe mistake: it can be promoted any time, whereas showing the player something early cannot be undone.

A mention in the log is a hint, not proof. A name that appears only in text the character did not witness does not mean they know it.

## 3. Save

Call `set_known` with **only the entries you are promoting** (everything else stays unknown), and set `finished: true` on the last call. The journal is not marked ready until you do.

If `set_known` reports names it could not find, fix them and send again with `finished: true`.

## 4. Afterwards

Keep the states right as you play. When a scene introduces someone, promote them (`upsert_npc` with `known_state`, or `set_known` for several at once). When a character is only mentioned, mark them `heard_of`. Do this as you go, not in a batch at the end.
