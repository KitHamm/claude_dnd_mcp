import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { and, isNull, sql } from "drizzle-orm";
import { dummyHash, sign, verifyPassword, verifySigned } from "../auth/crypto.js";
import { LoginLimiter } from "../auth/rateLimit.js";
import { listMemberships } from "../campaign/access.js";
import { ToolError } from "../campaign/errors.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { campaignPicker, characterPage, groupPage, groupsPage, logPage, loginPage, messagePage, peoplePage, personPage, placePage, placesPage, questsPage, searchPage, todayPage } from "./pages.js";
import { characterView, groupView, journalContext, listGroups, listPeople, listPlaces, logView, personView, placeView, questsView, searchView, todayView, type Ctx } from "./queries.js";
import { COOKIE_NAME, cookieHeader, createSession, destroySession, readCookie, SESSION_TTL_S, verifySession, type JournalSession } from "./session.js";

const CSRF_TTL_S = 60 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The player's journal: a read-only set of pages at /journal, behind an email and password login.
 * Browser sessions here are separate from the OAuth tokens Claude uses; neither can do the other's job.
 */
export function journalRouter(opts: { db: Db; config: Config; limiter?: LoginLimiter }): Router {
  const { db, config } = opts;
  const limiter = opts.limiter ?? new LoginLimiter();
  const secret = config.SESSION_SECRET;
  const secure = config.PUBLIC_URL.startsWith("https:");
  const router = express.Router();

  const csrfToken = (purpose: string, sid = "") => sign({ p: purpose, sid }, secret, CSRF_TTL_S);
  const csrfValid = (token: unknown, purpose: string, sid = "") => {
    const payload = typeof token === "string" ? verifySigned<{ p: string; sid: string }>(token, secret) : null;
    return !!payload && payload.p === purpose && payload.sid === sid;
  };

  // Everything here is personal and must not be cached, framed, indexed or given any script.
  router.use("/journal", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    next();
  });

  // --- Login and logout -----------------------------------------------------------------------------------

  router.get("/journal/login", async (req, res) => {
    if (await verifySession(db, readCookie(req.headers.cookie, COOKIE_NAME))) return res.redirect(302, "/journal");
    res.type("html").send(loginPage({ csrf: csrfToken("login") }));
  });

  router.post("/journal/login", express.urlencoded({ extended: false, limit: "8kb" }), async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!csrfValid(body.csrf, "login")) {
      res.status(400).type("html").send(loginPage({ csrf: csrfToken("login"), error: "That page expired. Please try again.", email }));
      return;
    }
    const fail = (status: number, error: string) => res.status(status).type("html").send(loginPage({ csrf: csrfToken("login"), error, email }));

    const key = `${req.ip ?? "?"}|${email.toLowerCase()}`;
    if (limiter.isBlocked(key)) return fail(429, "Too many failed attempts. Try again in 15 minutes.");

    const [user] = await db
      .select()
      .from(users)
      .where(and(sql`lower(${users.email}) = ${email.toLowerCase()}`, isNull(users.disabledAt)));
    // Always verify something, so timing does not reveal whether the account exists.
    const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash), password);
    if (!user || !ok) {
      limiter.recordFailure(key);
      return fail(401, "Incorrect email or password.");
    }
    limiter.reset(key);
    const token = await createSession(db, user.id);
    res.setHeader("Set-Cookie", cookieHeader(token, { secure, maxAge: SESSION_TTL_S }));
    res.redirect(303, "/journal");
  });

  // --- Everything below needs a session -------------------------------------------------------------------

  const requireSession = async (req: Request, res: Response, next: NextFunction) => {
    const session = await verifySession(db, readCookie(req.headers.cookie, COOKIE_NAME));
    if (!session) {
      if (req.method === "GET" || req.method === "HEAD") return res.redirect(302, "/journal/login");
      return res.status(401).type("html").send(messagePage("Signed out", "Your session has ended. Please sign in again."));
    }
    res.locals.session = session satisfies JournalSession;
    next();
  };

  router.post("/journal/logout", requireSession, express.urlencoded({ extended: false, limit: "4kb" }), async (req, res) => {
    const session = res.locals.session as JournalSession;
    if (!csrfValid((req.body as Record<string, unknown>).csrf, "logout", session.id)) {
      res.status(400).type("html").send(messagePage("Could not sign out", "That request was not valid. Reload the page and try again."));
      return;
    }
    await destroySession(db, session.id);
    res.setHeader("Set-Cookie", cookieHeader("", { secure, maxAge: 0 }));
    res.redirect(303, "/journal/login");
  });

  /** Resolve the campaign for a page, or send the right response and return null. */
  async function campaignFor(req: Request, res: Response): Promise<{ ctx: Ctx; q: string } | null> {
    const session = res.locals.session as JournalSession;
    const asked = typeof req.query.campaign === "string" ? req.query.campaign : undefined;
    if (asked !== undefined && !UUID.test(asked)) {
      res.status(404).type("html").send(messagePage("Not found", "There is nothing at that address.", { logoutToken: csrfToken("logout", session.id) }));
      return null;
    }
    try {
      return { ctx: await journalContext(db, session.userId, asked), q: asked ? `?campaign=${asked}` : "" };
    } catch (err) {
      if (!(err instanceof ToolError)) throw err;
      if (err.message.startsWith("Several campaigns")) {
        const list = (await listMemberships(db, session.userId)).filter((m) => m.campaign.status !== "finished");
        res.type("html").send(campaignPicker(list.map((m) => ({ id: m.campaign.id, name: m.campaign.name }))));
      } else if (err.message.startsWith("No campaigns")) {
        res.type("html").send(messagePage("Nothing here yet", "There is no campaign to show. Start one with Claude first.", { logoutToken: csrfToken("logout", session.id) }));
      } else {
        // A campaign that is not yours looks exactly like one that does not exist.
        res.status(404).type("html").send(messagePage("Not found", "There is nothing at that address.", { logoutToken: csrfToken("logout", session.id) }));
      }
      return null;
    }
  }

  router.get("/journal", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (!found) return;
    const view = await todayView(db, found.ctx);
    res.type("html").send(todayPage(view, { q: found.q, logoutToken: csrfToken("logout", (res.locals.session as JournalSession).id) }));
  });

  router.get("/journal/character", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (!found) return;
    const name = typeof req.query.name === "string" ? req.query.name.slice(0, 120) : undefined;
    const view = await characterView(db, found.ctx, name);
    const token = csrfToken("logout", (res.locals.session as JournalSession).id);
    if (!view) {
      res.status(name ? 404 : 200).type("html").send(messagePage(name ? "Not found" : "No character yet", name ? "There is no one by that name in the party." : "Ask Claude to build your character first.", { q: found.q, logoutToken: token }));
      return;
    }
    res.type("html").send(characterPage(view, { q: found.q, logoutToken: token }));
  });

  // --- People, places and groups: lists and detail pages -------------------------------------------------

  const notFound = (res: Response, q: string) =>
    res.status(404).type("html").send(messagePage("Not found", "There is nothing at that address.", { q, logoutToken: csrfToken("logout", (res.locals.session as JournalSession).id) }));
  const pageOpts = (res: Response, q: string) => ({ q, logoutToken: csrfToken("logout", (res.locals.session as JournalSession).id) });
  const wanted = (name: unknown) => (typeof name === "string" ? name.slice(0, 120) : "");

  router.get("/journal/people", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (found) res.type("html").send(peoplePage(await listPeople(db, found.ctx), pageOpts(res, found.q)));
  });
  router.get("/journal/people/:name", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (!found) return;
    const view = await personView(db, found.ctx, wanted(req.params.name));
    if (!view) return notFound(res, found.q);
    res.type("html").send(personPage(view, pageOpts(res, found.q)));
  });

  router.get("/journal/places", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (found) res.type("html").send(placesPage(await listPlaces(db, found.ctx), pageOpts(res, found.q)));
  });
  router.get("/journal/places/:name", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (!found) return;
    const view = await placeView(db, found.ctx, wanted(req.params.name));
    if (!view) return notFound(res, found.q);
    res.type("html").send(placePage(view, pageOpts(res, found.q)));
  });

  router.get("/journal/groups", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (found) res.type("html").send(groupsPage(await listGroups(db, found.ctx), pageOpts(res, found.q)));
  });
  router.get("/journal/groups/:name", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (!found) return;
    const view = await groupView(db, found.ctx, wanted(req.params.name));
    if (!view) return notFound(res, found.q);
    res.type("html").send(groupPage(view, pageOpts(res, found.q)));
  });

  // --- Log, quests and search ----------------------------------------------------------------------------

  const param = (value: unknown, max = 120) => (typeof value === "string" ? value.slice(0, max) : undefined);

  router.get("/journal/log", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (!found) return;
    const view = await logView(db, found.ctx, { kind: param(req.query.kind, 20), person: param(req.query.person), place: param(req.query.place), page: Number(param(req.query.page, 6)) });
    res.type("html").send(logPage(view, pageOpts(res, found.q)));
  });

  router.get("/journal/quests", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (!found) return;
    res.type("html").send(questsPage(await questsView(db, found.ctx, param(req.query.tab, 20)), pageOpts(res, found.q)));
  });

  router.get("/journal/search", requireSession, async (req, res) => {
    const found = await campaignFor(req, res);
    if (!found) return;
    res.type("html").send(searchPage(await searchView(db, found.ctx, param(req.query.q, 100)), pageOpts(res, found.q)));
  });

  // Anything else under /journal.
  router.use("/journal", requireSession, (_req, res) => {
    res.status(404).type("html").send(messagePage("Not found", "There is nothing at that address.", { logoutToken: csrfToken("logout", (res.locals.session as JournalSession).id) }));
  });

  return router;
}
