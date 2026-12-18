# Getting started

This page takes you from a running server to your first session. If you don't have a server yet, start with [Self-hosting](self-hosting.md).

## Before you begin

You need:

- A server running this project, reachable over HTTPS (for example `https://dnd.example.com`).
- An account on it. The server is invite-only, and the person who runs it creates accounts with `npm run admin:create`.
- The Claude desktop or mobile app, on a plan that allows custom connectors.
- A willingness to avoid looking at the DM's notes. More on that below.

## 1. Connect the server to Claude

1. In the Claude app, open **Settings → Connectors** and choose **Add custom connector**.
2. Enter your server's MCP address: `https://dnd.example.com/mcp`.
3. Claude opens a sign-in page served by your server. Enter the email and password of your account.
4. The connector now appears in your list. Turn it on for the conversations where you want to play.

The same connector works on desktop and mobile once it's added to your account.

## 2. The one rule: don't open the `dm_*` tools

While you play, Claude's tool calls appear in the app and you can expand any of them. Every ordinary tool is safe to read. They only ever contain what your character knows.

The tools whose names start with `dm_` are the DM's private notebook: the hidden plot, secret schedules, clues, random tables, dice and enemy stats. **Don't expand those.** That is the whole spoiler system: the story stays hidden because you agree not to look. See [How it works](how-it-works.md#the-spoiler-design).

## 3. Start a campaign

Open a new chat with the connector on and say you'd like to start a campaign. Claude loads its guide and walks you through it:

1. **Lines and veils.** A list of topics with sensible defaults. A *line* never appears at all. A *veil* may exist in the story but stays off-screen or implied. Change anything you like. Claude is reminded of your limits at the start of every session.
2. **Your character.** A short interview about who you want to play. Claude builds a level 1 sheet (standard 5e, milestone levelling) and keeps the numbers for you, so you don't need to carry a sheet.
3. **The world and the hidden story.** Claude seeds a starting area with people and places, then plans what is really going on behind the scenes. You see none of that. It goes into the DM-only tools.
4. **A calendar.** Optionally, a calendar with months, seasons and moon phases, so the story speaks in dates rather than day numbers.
5. **The first scene.**

## 4. Playing a session

- **Say what your character does.** Claude narrates what happens and stops when it needs you. It doesn't jump ahead of your decisions.
- **You roll the dice.** When a roll is needed, Claude tells you the die and the exact number to add, with the reason, for example "d20, add 3: Wisdom +1, proficiency +2". Tell Claude the total.
- **Combat is light.** Claude tracks initiative, hit points and conditions for you. Enemy hit points and armour class stay with the DM.
- **It saves as it goes.** Claude logs each scene. If your phone drops the chat, open a new one and ask to continue. The recap and the log pick up exactly where you left off.
- **Ask anything in the fiction.** "Who was the woman at the ferry?" makes Claude search its notes rather than guess.
- **Fix mistakes.** If Claude contradicts something or gets a detail wrong, say so. It can retcon the log, which replaces the wrong entry instead of leaving two versions.
- **End cleanly.** Ask Claude to wrap up. It saves a summary and a hook for next time.

Play it the way you'd play at a table: ask for more detail, change your mind about tone, and say when you want a fight or a quiet scene.

## 5. Your journal

Open `https://dnd.example.com/journal` in a browser and sign in with the same email and password. You'll see:

- **Today:** the date, your party, current goals, deadlines, standing with groups and the latest log entries.
- **Character:** your full sheet, with every modifier worked out.
- **People, Places, Groups:** only what your character has met, visited or heard of. Someone you've only heard about shows a name and a role and nothing more.
- **Quests:** goals, mysteries and favours owed, and the finished ones.
- **Log and Search:** everything that happened by calendar date, searchable.

The journal never shows where an NPC is, what they're up to, or who belongs to a group, because the DM's tracking can run ahead of what you know.

If you've been playing before the journal existed, ask Claude to run the one-off review of what your character already knows. It does this quietly, and afterwards the people, places and groups pages fill in.

## If something looks wrong

- **Claude doesn't mention the connector or its tools.** Check the connector is turned on for that chat.
- **Sign-in fails.** Check the address ends in `/mcp` and uses `https`. The person running the server can check the logs.
- **Claude forgot something.** Ask it to search its notes (`search_canon`) and to open the character or NPC record. If the detail was never saved, tell it, and it will log it.
