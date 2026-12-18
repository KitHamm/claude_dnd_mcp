import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { clocks } from "../db/schema.js";
import { resolveCampaign } from "./access.js";
import { ToolError, isUniqueViolation } from "./errors.js";
import { matchName } from "./names.js";
import { calendarOf, shortDate } from "./time.js";

type ClockStatus = "active" | "done" | "missed";

export type ClockInput = {
  campaign_id?: string;
  name: string;
  due_day?: number | null;
  segments?: number | null;
  filled?: number;
  note?: string;
  status?: ClockStatus;
};

/** Create or update a clock. `hidden` clocks belong to the DM and are only reachable through dm_* tools. */
export async function setClock(db: Db, userId: string, input: ClockInput, hidden: boolean, retried = false): Promise<unknown> {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const rows = await db.select().from(clocks).where(and(eq(clocks.campaignId, campaign.id), eq(clocks.hidden, hidden)));
  const existing = matchName(rows, input.name).exact;

  const patch: Partial<typeof clocks.$inferInsert> = {
    ...(input.due_day !== undefined && { dueDay: input.due_day }),
    ...(input.segments !== undefined && { segments: input.segments }),
    ...(input.filled !== undefined && { filled: input.filled }),
    ...(input.note !== undefined && { note: input.note }),
    ...(input.status !== undefined && { status: input.status }),
  };
  const segments = patch.segments !== undefined ? patch.segments : (existing?.segments ?? null);
  const filled = patch.filled ?? existing?.filled ?? 0;
  if (segments !== null && filled > segments) throw new ToolError(`filled (${filled}) cannot be more than segments (${segments}).`);

  if (existing) {
    if (Object.keys(patch).length === 0) throw new ToolError("Nothing to update. Pass due_day, segments, filled, note or status.");
    await db.update(clocks).set(patch).where(eq(clocks.id, existing.id));
    return { action: "updated", name: existing.name, status: patch.status ?? existing.status };
  }
  const dueDay = patch.dueDay ?? null;
  if (dueDay === null && segments === null) throw new ToolError("A clock needs a due_day (a deadline) or segments (a progress track).");
  try {
    await db.insert(clocks).values({ ...patch, campaignId: campaign.id, name: input.name, hidden });
    return { action: "created", name: input.name, status: patch.status ?? "active" };
  } catch (err) {
    if (isUniqueViolation(err) && !retried) return setClock(db, userId, input, hidden, true);
    throw err;
  }
}

export async function getClocks(
  db: Db,
  userId: string,
  input: { campaign_id?: string; status?: ClockStatus | "all"; due_only?: boolean },
  hidden: boolean,
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: hidden });
  const cal = calendarOf(campaign);
  const rows = await db
    .select()
    .from(clocks)
    .where(and(eq(clocks.campaignId, campaign.id), eq(clocks.hidden, hidden)))
    .orderBy(clocks.dueDay, clocks.createdAt);
  const status = input.status ?? "active";
  return rows
    .filter((c) => status === "all" || c.status === status)
    .filter((c) => !input.due_only || (c.dueDay !== null && c.dueDay <= campaign.currentDay) || (c.segments !== null && c.filled >= c.segments))
    .map((c) => ({
      name: c.name,
      status: c.status,
      ...(c.dueDay !== null && {
        due: shortDate(cal, c.dueDay),
        days_left: c.dueDay - campaign.currentDay,
      }),
      ...(c.segments !== null && { progress: `${c.filled}/${c.segments}` }),
      note: c.note ?? undefined,
    }));
}

/** Visible, active clocks for the session briefing. */
export async function clockBriefing(db: Db, campaign: { id: string; currentDay: number; calendar: unknown }) {
  const cal = calendarOf(campaign);
  const rows = await db
    .select()
    .from(clocks)
    .where(and(eq(clocks.campaignId, campaign.id), eq(clocks.hidden, false), eq(clocks.status, "active")))
    .orderBy(clocks.dueDay, clocks.createdAt);
  return rows.map((c) => ({
    name: c.name,
    ...(c.dueDay !== null && { due: shortDate(cal, c.dueDay), days_left: c.dueDay - campaign.currentDay }),
    ...(c.segments !== null && { progress: `${c.filled}/${c.segments}` }),
  }));
}
