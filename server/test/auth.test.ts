import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import request from "supertest";
import { LoginLimiter } from "../src/auth/rateLimit.js";
import { oauthTokens } from "../src/db/schema.js";
import {
  REDIRECT, cleanup, db, form, makeApp, makeUser, pkce, pool, registerClient, setup, signIn, startAuthorize,
} from "./helpers.js";

const userIds: string[] = [];
beforeAll(setup);
afterAll(async () => {
  await cleanup(userIds);
  await db.execute(sql`delete from oauth_clients where info->>'client_name' = 'Test Client'`);
  await pool.end();
});

const listTools = async (app: ReturnType<typeof makeApp>, bearer?: string) => {
  const r = request(app)
    .post("/mcp")
    .set("Accept", "application/json, text/event-stream")
    .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  return bearer ? r.set("Authorization", `Bearer ${bearer}`) : r;
};

describe("discovery", () => {
  it("publishes authorization server and protected resource metadata", async () => {
    const app = makeApp();
    const as = await request(app).get("/.well-known/oauth-authorization-server");
    expect(as.status).toBe(200);
    expect(as.body.issuer).toBe("http://localhost:3000/");
    expect(as.body.code_challenge_methods_supported).toContain("S256");
    expect(as.body.registration_endpoint).toBeTruthy();
    const rs = await request(app).get("/.well-known/oauth-protected-resource/mcp");
    expect(rs.status).toBe(200);
    expect(rs.body.resource).toBe("http://localhost:3000/mcp");
  });
});

describe("full flow", () => {
  it("logs in, gets tokens, calls /mcp, refreshes, and rejects the old refresh token", async () => {
    const { user, email, password } = await makeUser();
    userIds.push(user.id);
    const app = makeApp();
    const { clientId, token } = await signIn(app, email, password);
    expect(token.status).toBe(200);
    expect(token.body.token_type).toBe("Bearer");

    const call = await listTools(app, token.body.access_token);
    expect(call.status).toBe(200);
    expect(call.text).toContain("session_start");

    const refreshed = await request(app)
      .post("/token")
      .type("form")
      .send(form({ grant_type: "refresh_token", refresh_token: token.body.refresh_token, client_id: clientId }));
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.access_token).not.toBe(token.body.access_token);

    // Rotation: the old pair is dead, the new one works.
    expect((await listTools(app, token.body.access_token)).status).toBe(401);
    expect((await listTools(app, refreshed.body.access_token)).status).toBe(200);
    const replay = await request(app)
      .post("/token")
      .type("form")
      .send(form({ grant_type: "refresh_token", refresh_token: token.body.refresh_token, client_id: clientId }));
    expect(replay.status).toBe(400);
  });

  it("stores only hashes of tokens", async () => {
    const { user, email, password } = await makeUser();
    userIds.push(user.id);
    const { token } = await signIn(makeApp(), email, password);
    const rows = await db.select().from(oauthTokens).where(sql`user_id = ${user.id}`);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).not.toContain(token.body.access_token);
    expect(JSON.stringify(rows[0])).not.toContain(token.body.refresh_token);
  });

  it("revokes tokens", async () => {
    const { user, email, password } = await makeUser();
    userIds.push(user.id);
    const app = makeApp();
    const { clientId, token } = await signIn(app, email, password);
    const rev = await request(app).post("/revoke").type("form").send(form({ token: token.body.access_token, client_id: clientId }));
    expect(rev.status).toBe(200);
    expect((await listTools(app, token.body.access_token)).status).toBe(401);
  });
});

describe("protection", () => {
  it("rejects /mcp without or with a bad token and points to the metadata", async () => {
    const app = makeApp();
    const none = await listTools(app);
    expect(none.status).toBe(401);
    expect(none.headers["www-authenticate"]).toContain("resource_metadata=");
    expect((await listTools(app, "garbage")).status).toBe(401);
  });

  it("only allows POST on /mcp", async () => {
    const res = await request(makeApp()).get("/mcp");
    expect(res.status).toBe(405);
  });

  it("refuses an authorization code twice", async () => {
    const { user, email, password } = await makeUser();
    userIds.push(user.id);
    const app = makeApp();
    const { clientId, code, verifier } = await signIn(app, email, password);
    const again = await request(app)
      .post("/token")
      .type("form")
      .send(form({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT }));
    expect(again.status).toBe(400);
  });

  it("refuses a wrong PKCE verifier", async () => {
    const { user, email, password } = await makeUser();
    userIds.push(user.id);
    const app = makeApp();
    const clientId = await registerClient(app);
    const { challenge } = pkce();
    const { pending } = await startAuthorize(app, clientId, challenge);
    const login = await request(app).post("/login").type("form").send(form({ pending, email, password }));
    const code = new URL(login.headers.location!).searchParams.get("code")!;
    const res = await request(app)
      .post("/token")
      .type("form")
      .send(form({ grant_type: "authorization_code", code, code_verifier: pkce().verifier, client_id: clientId, redirect_uri: REDIRECT }));
    expect(res.status).toBe(400);
  });

  it("rejects an unregistered redirect_uri at /authorize", async () => {
    const app = makeApp();
    const clientId = await registerClient(app);
    const res = await request(app).get("/authorize").query({
      response_type: "code", client_id: clientId, redirect_uri: "https://evil.example/cb",
      code_challenge: pkce().challenge, code_challenge_method: "S256",
    });
    expect(res.status).toBe(400);
    expect(res.text).not.toContain('name="pending"');
  });
});

describe("login form", () => {
  it("rejects a wrong password, an unknown email and a disabled user with the same message", async () => {
    const { user, email, password } = await makeUser();
    const disabled = await makeUser({ disabledAt: new Date() });
    userIds.push(user.id, disabled.user.id);
    const app = makeApp();
    const clientId = await registerClient(app);
    const { pending } = await startAuthorize(app, clientId, pkce().challenge);
    const attempt = (e: string, p: string) => request(app).post("/login").type("form").send(form({ pending, email: e, password: p }));

    const bad = await attempt(email, "wrong password!!");
    const unknown = await attempt("nobody@example.test", password);
    const off = await attempt(disabled.email, disabled.password);
    for (const r of [bad, unknown, off]) {
      expect(r.status).toBe(401);
      expect(r.text).toContain("Incorrect email or password.");
      expect(r.headers.location).toBeUndefined();
    }
  });

  it("rejects a tampered or garbage pending value", async () => {
    const { user, email, password } = await makeUser();
    userIds.push(user.id);
    const app = makeApp();
    const clientId = await registerClient(app);
    const { pending } = await startAuthorize(app, clientId, pkce().challenge);
    const [body, mac] = pending.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), redirectUri: "https://evil.example/cb" })).toString("base64url");
    for (const p of [`${forged}.${mac}`, "junk", ""]) {
      const res = await request(app).post("/login").type("form").send(form({ pending: p, email, password }));
      expect(res.status).toBe(400);
      expect(res.headers.location).toBeUndefined();
    }
  });

  it("locks out after repeated failures, even with the right password", async () => {
    const { user, email, password } = await makeUser();
    userIds.push(user.id);
    const app = makeApp(new LoginLimiter(3));
    const clientId = await registerClient(app);
    const { pending } = await startAuthorize(app, clientId, pkce().challenge);
    const attempt = (p: string) => request(app).post("/login").type("form").send(form({ pending, email, password: p }));
    for (let i = 0; i < 3; i++) expect((await attempt("wrong password!!")).status).toBe(401);
    expect((await attempt(password)).status).toBe(429);
  });

  it("escapes values it echoes back and sets security headers", async () => {
    const app = makeApp();
    const clientId = await registerClient(app);
    const { pending, res } = await startAuthorize(app, clientId, pkce().challenge);
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    const evil = '"><script>alert(1)</script>';
    const r = await request(app).post("/login").type("form").send(form({ pending, email: evil, password: "x" }));
    expect(r.text).not.toContain("<script>alert(1)</script>");
    expect(r.text).toContain("&lt;script&gt;");
  });
});
