import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { campaignMembers, campaigns, players, users } from "../db/schema.js";
import { ToolError } from "./errors.js";

export type Membership = {
  campaign: typeof campaigns.$inferSelect;
  role: "dm_owner" | "player";
  playerId: string;
};

/** The user's player identity, created on first use. */
export async function ensurePlayer(db: Db, userId: string) {
  const [user] = await db.select({ displayName: users.displayName }).from(users).where(eq(users.id, userId));
  if (!user) throw new ToolError("Unknown user.");
  await db.insert(players).values({ userId, name: user.displayName }).onConflictDoNothing();
  const [player] = await db.select().from(players).where(eq(players.userId, userId));
  return player!;
}

export async function listMemberships(db: Db, userId: string): Promise<Membership[]> {
  const player = await ensurePlayer(db, userId);
  const rows = await db
    .select({ campaign: campaigns, role: campaignMembers.role })
    .from(campaignMembers)
    .innerJoin(campaigns, eq(campaigns.id, campaignMembers.campaignId))
    .where(eq(campaignMembers.playerId, player.id))
    .orderBy(desc(campaigns.updatedAt));
  return rows.map((r) => ({ ...r, playerId: player.id }));
}

/**
 * Find the campaign a tool call is about. With no id, use the user's only unfinished campaign.
 * A campaign the user is not a member of is reported as not found, so its existence is not revealed.
 */
export async function resolveCampaign(
  db: Db,
  userId: string,
  campaignId?: string,
  opts: { owner?: boolean } = {},
): Promise<Membership> {
  const memberships = await listMemberships(db, userId);
  let found: Membership | undefined;
  if (campaignId) {
    found = memberships.find((m) => m.campaign.id === campaignId);
    if (!found) throw new ToolError("Campaign not found.");
  } else {
    const open = memberships.filter((m) => m.campaign.status !== "finished");
    if (open.length === 0) throw new ToolError("No campaigns yet. Call create_campaign first.");
    if (open.length > 1) {
      const list = open.map((m) => `${m.campaign.name} (${m.campaign.id})`).join("; ");
      throw new ToolError(`Several campaigns exist. Ask the player which one, then pass campaign_id. Options: ${list}`);
    }
    found = open[0]!;
  }
  if (opts.owner && found.role !== "dm_owner") {
    throw new ToolError("Only the campaign owner can do this.");
  }
  return found;
}
