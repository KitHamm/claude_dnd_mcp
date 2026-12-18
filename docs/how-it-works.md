# How it works

The server is a canon store, a retrieval layer and a clock. It never generates story content. Claude is the author. The server's job is to make sure that what Claude says tomorrow agrees with what it said yesterday, and that the plot stays hidden until you earn it.

## The spoiler design

When you play through the Claude app, you can open any tool call and read what Claude sent and what came back. So the system can't rely on keeping secrets inside "ordinary" tools. Instead:

- Everything that is a hidden truth, such as secrets, hidden clocks, clues, random tables, dice and enemy stats, is reachable only through tools named `dm_*`. The player agrees never to open those.
- No ordinary tool accepts, returns, searches or echoes a secret. `session_start` reports only the number of unrevealed secrets.
- The automated tests plant a marker string in a secret and assert that it never appears in ordinary tool output.

This protects you from accidents and from your own curiosity. It does not protect against a determined player who opens the `dm_*` calls, because in solo play the player is also the owner. It's a design for keeping a promise, not a vault.

## Canon

Anything Claude narrates to you is canon. It's saved in an append-only event log and changes only by explicit retcon, which marks the old entry as no longer canon and replaces it.

Before Claude introduces a named person, place or group, it searches canon. `search_canon` is a Postgres full-text search over people, places, characters, groups and the log. It indexes public text only. If Claude tries to save a name close to an existing one ("Corwin" when "Corwen" exists), the server stops it and returns the similar names, so Claude has to use the exact name or confirm that it's really new.

## Saving

Chats on a phone drop without warning. Claude logs each scene as it happens with `log_event`, naming the people and places involved, which links the entry to them. `session_start` rebuilds the picture at the start of every session: the current state, your content limits, a short recap, recent events, and a `next_step` pointing at the right guide. It returns a compact briefing, never the full history.

## Guides

Claude doesn't need every procedure stored in its prompt. The server ships markdown guides, which Claude reads when it needs them through `get_guide`:

| Guide | When |
|---|---|
| `overview` | How the system works and which tool to use |
| `new_campaign`, `build_character`, `build_world`, `build_campaign`, `calendar` | Starting a campaign |
| `run_session`, `run_combat`, `end_session` | Playing |
| `dm_style` | The player's preferred style, and tone checks |
| `reconcile_known` | The one-off review of what the character already knows |

The guides are plain files in `server/guides/`. You can change how your DM behaves by editing them.

## Time

Each campaign has a day count and, optionally, its own calendar (months, weekdays, seasons, a moon). `advance_time` moves the clock forward and reports any deadlines that are now due or close. Visible clocks are things you know about: "the ritual happens at the next dark moon". Hidden clocks are the DM's schedule and stay behind `dm_*` tools.

## Known states and the journal

The journal shows only what your character knows. Each person has a state (unknown, heard of, met), each place (unknown, named, visited), each group (unknown, named, known). Claude keeps these up to date as you play. The journal's rules are strict:

- It reads through one file, `server/src/journal/queries.ts`, with explicit columns, and never touches the DM-only tables. A test enforces this.
- Search never matches words that a page hides. For someone you've only heard of, only the name and role are searched.
- It doesn't show an NPC's location, status or group, or a group's members.
- All output goes through an escaping `html` helper.

## Combat

Combat is a light tracker: initiative order, round and turn, hit points, conditions and concentration. You roll your own dice and report the result. The server rolls the DM's dice from a real random source. Enemy hit points and armour class stay on the DM side, so a fight that is interrupted by a dropped chat can resume with `session_start`.

## Rules content

There is no 5e rules content in the database. Claude supplies rules knowledge. Each campaign's house rules (standard 5e, level 1 start, milestone levelling) are Claude's to apply.

## Authentication

The server is its own OAuth 2.1 provider, built on the MCP SDK's auth router. The Claude app registers itself, sends you to `/authorize` (PKCE required), and you sign in with email and password. Passwords use argon2id. Codes and tokens are stored as SHA-256 hashes. Access tokens last an hour, refresh tokens 30 days and rotate on use. `/mcp` always needs a bearer token. There is no unauthenticated mode. The journal uses its own cookie sessions, kept in the database.
