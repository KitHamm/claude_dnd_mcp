import express, { type Router } from "express";
import { and, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { dummyHash, verifyPassword, verifySigned } from "./crypto.js";
import { renderErrorPage, renderLoginPage } from "./loginPage.js";
import { LoginLimiter } from "./rateLimit.js";
import type { DbOAuthProvider, PendingAuthorization } from "./provider.js";
import { sign } from "./crypto.js";
import { PENDING_TTL_S } from "./provider.js";

export function loginRouter(opts: {
  db: Db;
  provider: DbOAuthProvider;
  sessionSecret: string;
  limiter?: LoginLimiter;
}): Router {
  const { db, provider, sessionSecret } = opts;
  const limiter = opts.limiter ?? new LoginLimiter();
  const router = express.Router();

  router.post("/login", express.urlencoded({ extended: false, limit: "8kb" }), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = req.body as Record<string, unknown>;
    const pendingToken = typeof body.pending === "string" ? body.pending : "";
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";

    const pending = verifySigned<PendingAuthorization & { exp: number }>(pendingToken, sessionSecret);
    if (!pending) {
      res.status(400).type("html").send(renderErrorPage("This sign-in link has expired. Go back to Claude and try connecting again."));
      return;
    }

    const showError = (status: number, error: string) => {
      // Re-sign so the refreshed form gets a fresh expiry.
      const { exp: _exp, ...rest } = pending;
      res.status(status).type("html").send(renderLoginPage({ pending: sign(rest, sessionSecret, PENDING_TTL_S), error, email }));
    };

    const key = `${req.ip ?? "?"}|${email.toLowerCase()}`;
    if (limiter.isBlocked(key)) {
      showError(429, "Too many failed attempts. Try again in 15 minutes.");
      return;
    }

    const [user] = await db
      .select()
      .from(users)
      .where(and(sql`lower(${users.email}) = ${email.toLowerCase()}`, isNull(users.disabledAt)));
    // Always run one password verification so response time does not reveal whether the account exists.
    const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash), password);
    if (!user || !ok) {
      limiter.recordFailure(key);
      showError(401, "Incorrect email or password.");
      return;
    }

    limiter.reset(key);
    const code = await provider.issueCode(user.id, pending);
    const target = new URL(pending.redirectUri);
    target.searchParams.set("code", code);
    if (pending.state) target.searchParams.set("state", pending.state);
    res.redirect(302, target.href);
  });

  return router;
}
