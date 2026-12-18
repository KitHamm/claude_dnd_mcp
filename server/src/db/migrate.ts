import { loadConfig } from "../config.js";
import { createDb } from "./client.js";
import { runMigrations } from "./migrations.js";

const { pool, db } = createDb(loadConfig().DATABASE_URL);
await runMigrations(db);
await pool.end();
console.log("migrations applied");
