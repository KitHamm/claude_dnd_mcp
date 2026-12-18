# Tools

These are the tools Claude can call. You don't call them yourself, but you'll see them in the app as Claude works. Most tools take an optional `campaign_id`, which can be left out when you have exactly one unfinished campaign. Every tool is scoped to the signed-in user, so other people's campaigns are unreachable.

**Safe to read:** every tool without a `dm_` prefix. **Don't open:** every tool with one. See [How it works](how-it-works.md#the-spoiler-design).

## Campaigns and content limits

| Tool | What it does |
|---|---|
| `list_campaigns`, `create_campaign`, `update_campaign` | Manage campaigns. New ones start in `setup` with the default content limits. |
| `get_content_limits`, `set_content_limits` | Your lines and veils. Changes are owner-only and logged. |
| `get_guide` | Fetch a workflow guide (see [How it works](how-it-works.md#guides)). |

## Sessions and the log

| Tool | What it does |
|---|---|
| `session_start` | Open or resume a session. Returns the state, content limits, a recap, recent events and a `next_step`. |
| `log_event` | Append what happened and move the in-game clock. `refs` names the people, places and characters involved, which links the entry to them. |
| `session_save` | Close the session with a summary and a hook for next time. |
| `retcon_event` | Fix a wrong event. The original stops being canon and the correction replaces it. Owner only. |
| `search_canon` | Full-text search over people, places, characters, groups and events. Public text only. |

## People, places and groups

| Tool | What it does |
|---|---|
| `upsert_npc`, `get_npc` | Characters in the world: what you can know, free-text `notes` for their current state, and what you know of them (unknown, heard of, met). Reads include the latest linked events. |
| `upsert_location`, `get_location` | Places, their nesting, who is there, notes and linked events. |
| `upsert_faction`, `get_faction` | Organisations, orders, religions and guilds, with your standing and linked events. |
| `update_reputation` | Your standing with a group or place, from -5 (hated) to +5 (revered). Every change is logged. |
| `set_known` | Set what the character knows of many people, places and groups at once. This drives the journal. |
| `suggest_names`, `add_names` | Names drawn from the server instead of invented. Norse, English, Celtic, Romance, Eastern and invented cultures, plus assembled place and tavern names. A name is never offered twice in a campaign. |

## Characters

| Tool | What it does |
|---|---|
| `upsert_character`, `get_character` | Sheets for you and your companions: hit points, abilities, inventory, and resources such as spell slots. |

## Time, goals and deadlines

| Tool | What it does |
|---|---|
| `set_calendar`, `advance_time` | A per-campaign calendar (months, weekdays, seasons, moon). `advance_time` moves the clock and flags deadlines that are due or near. |
| `set_clock`, `get_clocks` | Deadlines and progress tracks the player knows about, shown as dates with days left. |
| `upsert_quest`, `get_quests` | Goals, favours (owed either way), side quests and open mysteries. Active ones appear in `session_start`. |

## The DM's notebook (`dm_*`)

| Tool | What it does |
|---|---|
| `dm_set_secret`, `dm_get_secrets` | The hidden story: plot secrets, and secrets about a person, place or character. Each is `hidden`, `hinted` or `revealed`. The only tools that touch secrets. |
| `dm_set_clock`, `dm_get_clocks` | The hidden schedule. |
| `dm_set_clue`, `dm_get_clues` | Clues and rumours (true, false or partial) and which secret they point to. Marking one found records a public discovery. |
| `dm_review_known` | The one-off list of everything still unknown to the character, with how often the log mentions it. |
| `dm_roll_table`, `dm_set_table` | Random tables for what the DM didn't plan: road encounters, weather, tavern talk, quirks, complications. Recent results aren't repeated. |
| `dm_roll` | The DM's own dice, from a real random source, with advantage and disadvantage. |
| `dm_start_encounter`, `dm_update_encounter`, `dm_end_encounter` | The light combat tracker. Enemy hit points and armour class stay here. |
