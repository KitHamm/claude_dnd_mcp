import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrations.js";

const config = loadConfig();
const { db } = createDb(config.DATABASE_URL);

if (config.MIGRATE_ON_START) {
	await runMigrations(db);
	console.log("migrations applied");
}

createApp(config, db).listen(config.PORT, "127.0.0.1", () => {
	console.log(`dnd-campaign server listening on :${config.PORT} (${config.PUBLIC_URL})`);
});
