import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { loadConfig } from "../config.js";
import { createDb } from "../db/client.js";
import { campaigns, characters, users } from "../db/schema.js";
import { importTracker } from "../import/importTracker.js";
import { parseTracker } from "../import/tracker.js";
import * as svc from "../campaign/service.js";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const file = arg("file");
const email = arg("email");
const name = arg("name") ?? "Farreikr";
if (!file || (!email && !flag("dry-run"))) {
  console.error('Usage: import-tracker --file <tracker.md> --email <player email> [--name "Campaign name"] [--dry-run]');
  process.exit(1);
}

const t = parseTracker(readFileSync(file, "utf8"));
const summary = {
  character: t.character ? `${t.character.name}, ${t.character.race} ${t.character.className} ${t.character.level}` : "NONE",
  companions: t.companions,
  day: t.day,
  time: t.time,
  npcs: t.npcs.length,
  locations: t.locations.length,
  knownClues: t.known.length,
  leads: t.leads.length,
  openQuestions: t.questions.length,
  deadline: t.deadline ? `${t.deadline.name} (day ${t.deadline.dueDay})` : null,
  journalEntries: t.journal.length,
};
console.log("Parsed:", JSON.stringify(summary, null, 2));

if (flag("dry-run")) {
  console.log("Dry run only. Nothing was written.");
  process.exit(0);
}

const { pool, db } = createDb(loadConfig().DATABASE_URL);
try {
  const [user] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email!.toLowerCase()}`);
  if (!user) throw new Error(`No user with email ${email}. Create one with the admin:create command first.`);
  const stats = await importTracker(db, user.id, t, { name });
  console.log("Imported:", JSON.stringify(stats, null, 2));

  // Read-only check. Do not call session_start here: that would open session 2.
  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, stats.campaignId));
  const party = await db.select({ name: characters.name }).from(characters).where(eq(characters.campaignId, stats.campaignId));
  const counts = await svc.secretCounts(db, stats.campaignId);
  console.log(`Campaign "${campaign!.name}" is ${campaign!.status}, Day ${campaign!.currentDay}, ${campaign!.currentTime}. Party: ${party.map((c) => c.name).join(", ")}.`);
  console.log(`Hidden story entries: ${counts.hidden + counts.hinted} (expected 0; the DM plans the hidden story in play).`);
} catch (err) {
  console.error(`Import failed: ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
