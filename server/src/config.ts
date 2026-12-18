import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Public base URL. This is the OAuth issuer and the host of /mcp. */
  PUBLIC_URL: z.string().url().default("http://localhost:3000"),
  /** Signs the pending-login blob in the login form. Generate with `openssl rand -hex 32`. */
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  /** Number of reverse proxies in front of the app (Caddy/nginx = 1), so client IPs are correct. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /** Apply pending migrations when the server starts. Safe with the single pm2 instance. */
  MIGRATE_ON_START: z
    .enum(["0", "1"])
    .default("1")
    .transform((v) => v === "1"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}
