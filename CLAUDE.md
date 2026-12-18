# CLAUDE.md

## Project

A solo D&D 5e system where Claude is the DM. A custom MCP server (TypeScript, remote streamable HTTP, OAuth) in front of a Postgres database on a Digital Ocean server gives Claude persistent canon, secrets, clocks and recall. Played through the Claude desktop and mobile apps as a custom connector.

The MCP is a canon store, retrieval layer and clock. Claude is the author. The server does not generate content.

## Status

In use and deployed. Phases 0 to 2 and the player journal (J0 to J3) are built, with factions, reputation, the combat tracker and the tracker importer; the journal's optional polish phase and the admin app (inviting others) are deferred. Let real play decide what comes next. The journal shows only what the character has met, visited or heard of, so keep `known_state` right and keep spoilers out of `log_event`. It never shows an NPC's location, status or faction, or a faction's members; attach an NPC to a faction only for an affiliation the character knows. Journal search must never match words the page hides.

User-facing docs are in `README.md` and `docs/`. The design plans (`plans/`) are kept locally and are not in the repository; read `plans/01-mcp-design.md` before design decisions if you have it, and update it when decisions change.

## Commands (run in `server/`)

- `docker compose up -d`: local Postgres on port 5430. Copy `.env.example` to `.env` first.
- `npm run db:generate` after editing `src/db/schema.ts`; `npm run db:migrate` to apply (load `.env` into the shell first).
- The journal (`src/journal/`) must only ever read through `src/journal/queries.ts`, with explicit columns, and must never touch the DM-only tables; `test/journal.test.ts` enforces it. Keep all interpolation going through the escaping `html` helper.
- Production: `docs/self-hosting.md`. `deploy/build.sh` builds `server/release/`, a plain folder the user uploads to `/var/www/dnd-campaign` themselves (no tarball, no releases, no rollback, no auto-upload). Runtime secrets live only in the `env` block of the app's entry in the user's existing pm2 ecosystem file (`deploy/pm2-app-block.cjs`). Migrations run at app start (`MIGRATE_ON_START`). The user does the server setup; do not SSH or change the droplet. Keep deployment simple: do not add features beyond what was asked.
- `npm run typecheck`, `npm test` (needs the DB), `npm run dev`.
- `npm run admin:create -- --email … --name …` creates the admin user. `/mcp` always requires a bearer token; there is no unauthenticated mode.
- `.env` needs `SESSION_SECRET` (`openssl rand -hex 32`); `TRUST_PROXY=1` behind Caddy/nginx.

## Layout

- `docs/`: user documentation. `plans/` (local, ignored): design notes. `resources/` (local files ignored): scratch notes and the real test-campaign tracker, the seed data for import.
- `server/`: `src/{db,mcp}`, `migrations/`, `test/`. `src/auth/` (OAuth provider, login), `src/campaign/` (tool logic), `src/mcp/` (tool registration, guide loader), `guides/` (markdown workflow guides), `src/cli/`.

## Decisions already made

- Clients: Claude app and mobile, so the server needs HTTPS and OAuth.
- Player rolls dice physically. The server only logs reported rolls.
- TypeScript, official MCP SDK. Typed DB layer (Drizzle or Kysely) with migrations in git. Zod for tool inputs.
- No 5e rules content in the DB; Claude supplies rules knowledge.
- Schema is multi-player ready; v1 behaviour is single-player.
- Public URL: set per deployment in `PUBLIC_URL` (the live address is kept out of the repo). Postgres on the same droplet as the server. No scheduled DB backups (owner's decision); offer a manual dump before risky migrations only.
- Login: email and password; the server is its own OAuth provider. Invite-only (one user, the owner, for now; resets are copy-paste links, no email), with a lite admin web app for invites and campaign access.
- Combat is a light tracker only (initiative, HP, conditions). Search is Postgres full-text; pgvector is deferred.
- Content limits ("lines and veils") are set at campaign start from a default list, stored per campaign, and returned by `session_start`. Respect them in all generated content.

## Design principles (keep to these)

1. Look up before inventing: search canon before introducing any named person, place or faction.
2. Canon lock: anything narrated to the player is saved, and changes only by explicit retcon.
3. DM-only material lives behind `dm_*` tools only: secrets, hidden clocks and clues, random tables, dice, and the combat tracker (enemy HP and AC). Ordinary tools must never accept or return it. No other tool accepts, returns, searches or echoes a secret, so the player can open any ordinary tool call in the Claude app without a spoiler. Tests plant a marker string in a secret and assert it never appears in ordinary tool output.
4. Append-only event log, saved every scene. Chats on mobile drop.
5. `session_start` returns a compact briefing, never the full history.
6. Prefer few, well-described tools (~20). Tool descriptions carry short, always-on DM rules.
7. Workflows (build world, build campaign, run session, combat…) are markdown guides in `server/guides/`, served by `get_guide(topic)`. `session_start` returns a `next_step` pointing at the right guide. MCP prompts are only an optional shortcut because client support is unreliable. The server never generates story content.

## Spoilers: the user is the player (important)

Claude, in the game, is the DM; Kit is the player and wants to discover the plot, secrets and ending through play.

- Never invent, read, print, summarise or discuss the secrets, plot or ending of Kit's real campaign in a Claude Code session. Do not query the `secrets` table or run `dm_get_secrets` on real data. Use dummy marker text in tests.
- Importing the Farreikr tracker covers public, already-discovered facts only. The hidden story is planned later by the in-game DM Claude through `get_guide('build_campaign')`, never by this session and never shown to Kit.
- The tool-call panels in the Claude app are readable by the player, so spoilers may only ever pass through `dm_*` tools, which Kit has agreed never to open. Keep it that way when adding tools.
- Owner and player are the same person in solo play, so "owner only" does not protect secrets from the player. Tool separation does.

## DM style rules (from the user)

- Let the player roll, but the player keeps no sheet and does not know their modifiers: the DM states the exact number to add, with the breakdown ("d20, add 3: Wisdom +1, proficiency +2"), never "add your modifier". `session_start` supplies the numbers. Never ask for too many things at once.
- Keep the story flowing and never jump ahead of the player's response.
- Mix investigation, travel, downtime and a few hard fights, with real wins and losses.
- The test campaign's house rules: standard 5e, level 1 start, milestone levelling.

## Working with the user

- User is Kit. Discuss design before writing plans or code, and give a recommendation rather than a survey of options.
- Anything outward-facing (deploying to the Digital Ocean server, DNS, OAuth setup, migrations on real data) needs confirmation first. Campaign data is irreplaceable, so back up before destructive DB changes.
- Do not read secret fields of a campaign into chat output unless the user is acting as DM or explicitly asks, to avoid spoiling the story.

## Conventions

- Document user-facing changes in `docs/`; keep design decisions in the local `plans/`, numbered (`01-…`, `02-…`).
- Match existing code style once code exists. Update this file when stack, commands or layout change.
