import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import type { Db } from "./client.js";

/** server/migrations, resolved from this file so it works from both src/ (tsx) and dist/ (compiled). */
export const migrationsFolder = fileURLToPath(new URL("../../migrations", import.meta.url));

export const runMigrations = (db: Db) => migrate(db, { migrationsFolder });
