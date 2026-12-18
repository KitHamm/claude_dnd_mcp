# D&D Campaign MCP

[![CI](https://github.com/KitHamm/claude_dnd_mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/KitHamm/claude_dnd_mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

**A Dungeon Master that remembers.** Play solo D&D 5e with Claude as your DM, across chats and devices, without it forgetting the story, contradicting itself or spoiling the plot.

Claude is a good storyteller, but a plain chat forgets, drifts and repeats itself. This is a small server that plugs into the Claude app as a custom connector and gives Claude what a human DM keeps behind the screen: a notebook of everything that has happened, a hidden plot the player can't read, a calendar with deadlines, and a record of what your character actually knows.

The server stores and retrieves. Claude writes the story.

## What you get

- **A DM with a memory.** Every scene is saved as it happens, so a dropped phone chat loses nothing. Next session opens with a recap and picks up where you left off.
- **No spoilers, by design.** The DM's secrets, hidden schedules and enemy stats live in separate `dm_*` tools. You can open any other tool call in the app to see what Claude did, and nothing in it gives the plot away.
- **Canon that stays put.** Whatever Claude has told you is saved. Names, places and promises are looked up before anything new is invented, and only an explicit retcon changes them.
- **Time that matters.** Your campaign gets its own calendar, with seasons and moon phases, and deadlines that tick closer as you travel and rest.
- **A journal for your character.** A web page showing only what your character has met, visited or heard of: people, places, groups, quests, the log and a full character sheet. Open it between sessions to remember who was who.
- **Your rules, your limits.** You set your lines and veils (what never appears, and what stays off-screen) when a campaign starts, and Claude is reminded of them every session.
- **Fair dice.** You roll your own dice. Claude tells you exactly what to add and why, and rolls the monsters' dice from a real random source.

## How it fits together

```mermaid
flowchart LR
    P([Player]) <--> A[Claude app<br/>desktop or mobile]
    A -- "MCP over HTTPS<br/>OAuth sign-in" --> S[Campaign server<br/>Node + TypeScript]
    S <--> D[(Postgres<br/>canon, secrets,<br/>clocks, log)]
    P -- "browser, same login" --> J[Player journal<br/>/journal]
    J --- S
```

The server is a remote [MCP](https://modelcontextprotocol.io) server with its own OAuth login. It has about forty tools, plus markdown guides that tell Claude how to run each part of the game (starting a campaign, running a session, running combat). The journal reads from the same database through a restricted read path that cannot touch the DM-only tables.

## Quick start

You need Node 22+, Docker and a Claude account that can add custom connectors.

```bash
git clone https://github.com/KitHamm/claude_dnd_mcp.git
cd claude_dnd_mcp/server
cp .env.example .env                       # then set SESSION_SECRET: openssl rand -hex 32
docker compose up -d                       # local Postgres
npm install
set -a; . ./.env; set +a
npm run db:migrate
npm run admin:create -- --email you@example.com --name "You"
npm run dev                                # http://localhost:3000
```

The Claude app needs an HTTPS address it can reach, so to actually play you need to host the server somewhere. See [Self-hosting](docs/self-hosting.md). Then follow [Getting started](docs/getting-started.md) to connect it and start your first campaign.

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | Connect the server to Claude, start a campaign, play a session, open your journal |
| [How it works](docs/how-it-works.md) | The spoiler design, canon lock, saving, time and the journal |
| [Tools](docs/tools.md) | Every tool Claude can call, grouped by what it is for |
| [Self-hosting](docs/self-hosting.md) | Run your own server: Postgres, Node, nginx, TLS, updates, known limits |
| [Contributing](CONTRIBUTING.md) | Setting up for development, tests and the rules that must stay true |

## Status

It works and is in regular use for one player. It is invite-only and single-player for now. The database already supports several players per campaign, but there is no admin app for inviting people yet, and a few security limits suit a personal server better than a public one (listed under [known limits](docs/self-hosting.md#known-limits)).

## Licence

[MIT](LICENSE)
