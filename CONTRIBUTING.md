# Contributing

Thanks for taking a look. This is a small personal project, so please open an issue to talk about a change before you put time into a large one.

## Set up

You need Node 22+ and Docker.

```bash
cd server
cp .env.example .env          # then set SESSION_SECRET: openssl rand -hex 32
docker compose up -d          # Postgres 16 on localhost:5430
npm install
set -a; . ./.env; set +a      # load env for the migrate script
npm run db:migrate
npm run admin:create -- --email you@example.com --name "You"   # prompts for a password (12+ chars)
npm run dev                   # http://localhost:3000
```

`.env` needs `SESSION_SECRET`. Set `TRUST_PROXY=1` when running behind nginx or Caddy.

## Commands (run in `server/`)

| Command | What it does |
|---|---|
| `npm run dev` | Run with file watching |
| `npm run build` / `npm start` | Compile to `dist/` and run it, loading `.env` |
| `npm run typecheck` | Type-check without emitting |
| `npm test` | Vitest. Needs the Compose database running |
| `npm run db:generate` | Generate a SQL migration after editing `src/db/schema.ts` |
| `npm run db:migrate` | Apply the migrations in `migrations/` |
| `npm run admin:create` | Create an account (hidden password prompt) |
| `npm run import:tracker -- --file <tracker.md> --email <you> [--name <name>] [--dry-run]` | Import a markdown campaign tracker |

Run `npm run typecheck` and `npm test` before opening a pull request. Commit generated migrations along with the schema change.

## Layout

| Path | Contents |
|---|---|
| `server/src/db/schema.ts` | Drizzle schema, the source of truth |
| `server/migrations/` | Generated SQL migrations, committed |
| `server/src/auth/` | OAuth provider, login page, password and token crypto, login limiter |
| `server/src/campaign/` | Tool logic: access checks, campaign, session, event and limit services |
| `server/src/mcp/` | Tool registration and descriptions, guide loader |
| `server/src/journal/` | The player's journal: read model, sessions, routes, HTML helper, pages |
| `server/src/cli/`, `server/src/import/` | Command-line tools and the tracker importer |
| `server/guides/` | Markdown workflow guides served by `get_guide` |
| `server/deploy/` | Build script, pm2 block, nginx vhost and Postgres setup |
| `server/test/` | Tests. Integration tests hit the real database |

## Rules that must stay true

These are what make the project safe to play. Pull requests that break them can't be merged.

1. **Secrets stay behind `dm_*` tools.** No ordinary tool may accept, return, search or echo a secret, hidden clock, clue, random table, dice roll or enemy stat. The tests plant a marker string in a secret and assert it never appears in ordinary output. Add a test when you add a tool.
2. **The journal reads through `src/journal/queries.ts` only**, with explicit columns, and never touches the DM-only tables. `test/journal.test.ts` enforces it. All interpolation goes through the escaping `html` helper.
3. **The journal hides what the character doesn't know.** Search must not match words a page hides. It never shows an NPC's location, status or group, or a group's members.
4. **The server never generates story content.** It stores, retrieves and keeps time.
5. **Canon is append-only.** Changes go through retcon, not edits.
6. **No 5e rules content in the database.** Claude supplies rules knowledge.
7. **Keep it simple.** Prefer a few well-described tools to many narrow ones, and put workflow into guides rather than code.

## Working with Claude Code

`CLAUDE.md` holds the working rules for Claude Code sessions on this repository, including a strict rule about not reading or inventing secrets from a real campaign. If you use Claude Code here, keep tests to dummy marker text.
