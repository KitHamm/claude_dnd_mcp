import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { getOAuthProtectedResourceMetadataUrl, mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { sql } from "drizzle-orm";
import { DbOAuthProvider } from "./auth/provider.js";
import { loginRouter } from "./auth/routes.js";
import type { LoginLimiter } from "./auth/rateLimit.js";
import { journalRouter } from "./journal/routes.js";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import { createMcpServer } from "./mcp/server.js";

export function createApp(config: Config, db: Db, opts: { limiter?: LoginLimiter; journalLimiter?: LoginLimiter } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY);

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    next();
  });

  app.get("/health", async (_req, res) => {
    try {
      await db.execute(sql`select 1`);
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "db_unavailable" });
    }
  });

  // OAuth: discovery metadata, /register, /authorize, /token, /revoke come from the SDK router.
  const provider = new DbOAuthProvider(db, config.SESSION_SECRET);
  const issuerUrl = new URL(config.PUBLIC_URL);
  const resourceServerUrl = new URL("/mcp", issuerUrl);
  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl,
      resourceServerUrl,
      resourceName: "D&D Campaign",
    }),
  );
  app.use(loginRouter({ db, provider, sessionSecret: config.SESSION_SECRET, limiter: opts.limiter }));

  // The player's journal in the browser: read-only pages behind their own login and session.
  app.use(journalRouter({ db, config, limiter: opts.journalLimiter }));

  const requireAuth = requireBearerAuth({
    verifier: provider,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resourceServerUrl),
  });

  app.post("/mcp", requireAuth, express.json({ limit: "1mb" }), async (req, res) => {
    // Stateless: a fresh server and transport per request.
    const server = createMcpServer(db, { userId: String(req.auth?.extra?.userId) });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  // Stateless server: no standalone SSE stream and no session to delete.
  app.all("/mcp", (_req, res) => {
    res.status(405).set("Allow", "POST").json({ error: "method_not_allowed" });
  });

  return app;
}
