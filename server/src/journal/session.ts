import { and, eq, gt, lt } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { users, webSessions } from "../db/schema.js";
import { randomToken, sha256 } from "../auth/crypto.js";

export const COOKIE_NAME = "dnd_journal";
export const SESSION_TTL_S = 30 * 24 * 60 * 60;
const TOUCH_EVERY_MS = 60 * 60 * 1000;

export type JournalSession = { id: string; userId: string; displayName: string };

/** Create a session and return the cookie value (shown once; only its hash is stored). */
export async function createSession(db: Db, userId: string): Promise<string> {
  const token = randomToken();
  await db.insert(webSessions).values({
    userId,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + SESSION_TTL_S * 1000),
  });
  // Tidy expired sessions as a side effect, so the table does not grow forever.
  await db.delete(webSessions).where(lt(webSessions.expiresAt, new Date()));
  return token;
}

/** The session for a cookie value, or null if it is unknown, expired, or its user is disabled. */
export async function verifySession(db: Db, token: string | undefined): Promise<JournalSession | null> {
  if (!token) return null;
  const [row] = await db
    .select({ id: webSessions.id, userId: webSessions.userId, lastUsedAt: webSessions.lastUsedAt, displayName: users.displayName, disabledAt: users.disabledAt })
    .from(webSessions)
    .innerJoin(users, eq(users.id, webSessions.userId))
    .where(and(eq(webSessions.tokenHash, sha256(token)), gt(webSessions.expiresAt, new Date())));
  if (!row || row.disabledAt) return null;
  if (Date.now() - row.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
    await db.update(webSessions).set({ lastUsedAt: new Date() }).where(eq(webSessions.id, row.id));
  }
  return { id: row.id, userId: row.userId, displayName: row.displayName };
}

export async function destroySession(db: Db, id: string) {
  await db.delete(webSessions).where(eq(webSessions.id, id));
}

/** Read one cookie from a Cookie header without a dependency. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export function cookieHeader(value: string, opts: { secure: boolean; maxAge: number }): string {
  return `${COOKIE_NAME}=${encodeURIComponent(value)}; Path=/journal; HttpOnly; SameSite=Lax; Max-Age=${opts.maxAge}${opts.secure ? "; Secure" : ""}`;
}
