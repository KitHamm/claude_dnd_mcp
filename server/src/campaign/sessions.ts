import { and, desc, eq, isNull, max } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { campaigns, sessions } from "../db/schema.js";

export async function getOpenSession(db: Db, campaignId: string) {
  const [s] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.campaignId, campaignId), isNull(sessions.endedAt)))
    .orderBy(desc(sessions.number))
    .limit(1);
  return s;
}

/** The open session, or a new one. A chat that dropped before session_save leaves its session open to resume. */
export async function openSession(db: Db, campaign: typeof campaigns.$inferSelect) {
  const existing = await getOpenSession(db, campaign.id);
  if (existing) return { session: existing, resumed: true };
  const [row] = await db.select({ n: max(sessions.number) }).from(sessions).where(eq(sessions.campaignId, campaign.id));
  const n = row?.n ?? 0;
  const [created] = await db
    .insert(sessions)
    .values({ campaignId: campaign.id, number: n + 1, inGameStartDay: campaign.currentDay })
    .returning();
  return { session: created!, resumed: false };
}
