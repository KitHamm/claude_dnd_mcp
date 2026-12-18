import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { sql } from "drizzle-orm";
import { hashPassword } from "../auth/crypto.js";
import { loadConfig } from "../config.js";
import { createDb } from "../db/client.js";
import { users } from "../db/schema.js";

const MIN_PASSWORD_LENGTH = 12;

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

/** Read a line without echoing it. */
function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    let muted = false;
    const out = new Writable({
      write(chunk, _enc, cb) {
        if (!muted) process.stdout.write(chunk);
        cb();
      },
    });
    const rl = createInterface({ input: process.stdin, output: out, terminal: true });
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

const email = arg("email");
const name = arg("name") ?? email;
if (!email) {
  console.error("Usage: npm run admin:create -- --email you@example.com [--name \"Display Name\"]");
  process.exit(1);
}

// ADMIN_PASSWORD is for scripted use only; it is visible in the process environment.
const password = process.env.ADMIN_PASSWORD ?? (await promptHidden("Password: "));
if (password.length < MIN_PASSWORD_LENGTH) {
  console.error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  process.exit(1);
}

const { pool, db } = createDb(loadConfig().DATABASE_URL);
const existing = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email.toLowerCase()}`);
if (existing.length) {
  console.error(`A user with email ${email} already exists.`);
  await pool.end();
  process.exit(1);
}
await db.insert(users).values({ email, displayName: name!, passwordHash: await hashPassword(password), isAdmin: true });
await pool.end();
console.log(`Created admin user ${email}`);
