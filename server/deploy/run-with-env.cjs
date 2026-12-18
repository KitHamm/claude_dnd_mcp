// Run a one-off script with the dnd-campaign env from your pm2 ecosystem file, so secrets stay in one place.
//   node bin/run-with-env.cjs /path/to/ecosystem.config.cjs dist/cli/create-admin.js --email you@example.com --name "Kit"
// Use an absolute ecosystem path. The app is found by name (default "dnd-campaign"; override with APP_NAME).
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const [, , ecosystemPath, script, ...args] = process.argv;
if (!ecosystemPath || !script) {
  console.error("Usage: node run-with-env.cjs <ecosystem.config.cjs> <script.js> [args...]");
  process.exit(1);
}
const name = process.env.APP_NAME || "dnd-campaign";
let app;
try {
  app = require(path.resolve(ecosystemPath)).apps?.find((a) => a.name === name);
} catch (err) {
  console.error(`Cannot load ${path.resolve(ecosystemPath)}: ${err.message}`);
  process.exit(1);
}
if (!app?.env) {
  console.error(`No app named "${name}" with an env block in ${ecosystemPath}`);
  process.exit(1);
}
Object.assign(process.env, app.env);
process.argv = [process.argv[0], path.resolve(script), ...args];
import(pathToFileURL(path.resolve(script)).href).catch((err) => {
  console.error(err);
  process.exit(1);
});
