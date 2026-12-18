import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { npcs, quests } from "../db/schema.js";
import { resolveCampaign } from "./access.js";
import { ToolError, isUniqueViolation } from "./errors.js";
import { compact, matchName } from "./names.js";
import { calendarOf, shortDate } from "./time.js";

type QuestKind = "main" | "local" | "favour" | "side" | "mystery";
type QuestStatus = "active" | "completed" | "failed" | "abandoned";

export type QuestInput = {
  campaign_id?: string;
  title: string;
  new_title?: string;
  kind?: QuestKind;
  giver?: string | null;
  objective?: string;
  reward?: string;
  due_day?: number | null;
  status?: QuestStatus;
  owed?: "to_player" | "from_player" | null;
  notes?: string;
  confirm_new?: boolean;
};

export async function upsertQuest(db: Db, userId: string, input: QuestInput, retried = false): Promise<unknown> {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const rows = await db.select({ id: quests.id, title: quests.title, name: quests.title, kind: quests.kind }).from(quests).where(eq(quests.campaignId, campaign.id));
  const { exact, similar } = matchName(rows, input.title);

  let giverNpcId: string | null | undefined;
  if (input.giver !== undefined) {
    if (input.giver === null) giverNpcId = null;
    else {
      const people = await db.select({ id: npcs.id, name: npcs.name }).from(npcs).where(eq(npcs.campaignId, campaign.id));
      const m = matchName(people, input.giver);
      if (!m.exact) {
        const hint = m.similar.length ? ` Similar: ${m.similar.map((s) => s.name).join(", ")}.` : "";
        throw new ToolError(`No NPC called "${input.giver}".${hint} Create them with upsert_npc first.`);
      }
      giverNpcId = m.exact.id;
    }
  }
  const patch: Partial<typeof quests.$inferInsert> = {
    ...(input.kind !== undefined && { kind: input.kind }),
    ...(giverNpcId !== undefined && { giverNpcId }),
    ...(input.objective !== undefined && { objective: input.objective }),
    ...(input.reward !== undefined && { reward: input.reward }),
    ...(input.due_day !== undefined && { dueDay: input.due_day }),
    ...(input.status !== undefined && { status: input.status }),
    ...(input.owed !== undefined && { owed: input.owed }),
    ...(input.notes !== undefined && { notes: input.notes }),
  };

  if (exact) {
    if (input.new_title) {
      const clash = matchName(rows.filter((r) => r.id !== exact.id), input.new_title).exact;
      if (clash) throw new ToolError(`Another quest is already called "${clash.title}".`);
      patch.title = input.new_title;
    }
    if (Object.keys(patch).length === 0) throw new ToolError("Nothing to update. Pass at least one field.");
    await db.update(quests).set(patch).where(eq(quests.id, exact.id));
    return { action: "updated", title: patch.title ?? exact.title, status: patch.status };
  }
  if (similar.length && !input.confirm_new) {
    return {
      action: "not_saved",
      similar: similar.map((s) => ({ title: s.title, kind: s.kind })),
      hint: "Nothing was saved. If one of these is the same quest, call again with its exact title. If this is a different one, call again with confirm_new: true.",
    };
  }
  try {
    await db.insert(quests).values({ ...patch, campaignId: campaign.id, title: input.title });
    return { action: "created", title: input.title, kind: patch.kind ?? "side" };
  } catch (err) {
    if (isUniqueViolation(err) && !retried) return upsertQuest(db, userId, input, true);
    throw err;
  }
}

/** Quests for the briefing and get_quests. Active by default. */
export async function questList(db: Db, campaignId: string, status: QuestStatus | "all", cal: ReturnType<typeof calendarOf>) {
  const rows = await db
    .select({ q: quests, giver: npcs.name })
    .from(quests)
    .leftJoin(npcs, eq(npcs.id, quests.giverNpcId))
    .where(status === "all" ? eq(quests.campaignId, campaignId) : and(eq(quests.campaignId, campaignId), eq(quests.status, status)))
    .orderBy(quests.createdAt);
  return rows.map(({ q, giver }) =>
    compact({
      title: q.title,
      kind: q.kind,
      status: status === "all" || q.status !== "active" ? q.status : undefined,
      giver,
      objective: q.objective,
      reward: q.reward,
      due: q.dueDay !== null ? shortDate(cal, q.dueDay) : undefined,
      owed: q.owed,
      notes: q.notes,
    }),
  );
}

export async function getQuests(db: Db, userId: string, input: { campaign_id?: string; status?: QuestStatus | "all" }) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id);
  return questList(db, campaign.id, input.status ?? "active", calendarOf(campaign));
}
