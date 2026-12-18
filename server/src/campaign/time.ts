import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { campaigns, clocks } from "../db/schema.js";
import { resolveCampaign } from "./access.js";
import { calendarSchema, describeDay, parseCalendar, type Calendar, type DateInfo } from "./calendar.js";
import { ToolError } from "./errors.js";

/** The campaign's calendar, or null if none is set. */
export const calendarOf = (campaign: { calendar: unknown }): Calendar | null => parseCalendar(campaign.calendar);

/** "14 Harvestmoon" when there is a calendar, otherwise "day 15". */
export function shortDate(cal: Calendar | null, day: number): string {
  return describeDay(cal, day)?.short ?? `day ${day}`;
}

function dateFields(info: DateInfo | null) {
  return info ? { date: info.long, season: info.season, moon: info.moon } : {};
}

export async function setCalendar(db: Db, userId: string, input: { campaign_id?: string; calendar: unknown }) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  const parsed = calendarSchema.safeParse(input.calendar);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".") || "calendar"}: ${i.message}`).join("; ");
    throw new ToolError(`That calendar is not valid. ${problems}`);
  }
  await db.update(campaigns).set({ calendar: parsed.data }).where(eq(campaigns.id, campaign.id));
  const today = describeDay(parsed.data, campaign.currentDay);
  return {
    ok: true,
    day: campaign.currentDay,
    ...dateFields(today),
    reminder: "From now on speak to the player in dates, seasons and moon phases, not day numbers.",
  };
}

/**
 * Move the in-game clock forward. Reports visible deadlines that are due or close. It never mentions
 * hidden clocks, so this result is safe for the player to read; it only reminds the DM to check them.
 */
export async function advanceTime(
  db: Db,
  userId: string,
  input: { campaign_id?: string; days?: number; to_day?: number; time?: string },
) {
  const { campaign } = await resolveCampaign(db, userId, input.campaign_id, { owner: true });
  if (input.days !== undefined && input.to_day !== undefined) throw new ToolError("Pass either days or to_day, not both.");
  if (input.days === undefined && input.to_day === undefined && input.time === undefined) {
    throw new ToolError("Pass days, to_day or time.");
  }
  const day = input.days !== undefined ? campaign.currentDay + input.days : (input.to_day ?? campaign.currentDay);
  if (day < campaign.currentDay) {
    throw new ToolError(`Time only moves forward. It is day ${campaign.currentDay}; to_day ${day} is in the past. Use retcon_event if the record is wrong.`);
  }
  const time = input.time ?? (day > campaign.currentDay ? null : campaign.currentTime);
  await db.update(campaigns).set({ currentDay: day, currentTime: time }).where(eq(campaigns.id, campaign.id));

  const cal = calendarOf(campaign);
  const active = await db
    .select()
    .from(clocks)
    .where(and(eq(clocks.campaignId, campaign.id), eq(clocks.hidden, false), eq(clocks.status, "active")));
  const due = active
    .filter((c) => c.dueDay !== null && c.dueDay <= day)
    .map((c) => ({ name: c.name, due: shortDate(cal, c.dueDay!), overdue_by_days: day - c.dueDay!, note: c.note ?? undefined }));
  const soon = active
    .filter((c) => c.dueDay !== null && c.dueDay > day && c.dueDay - day <= 3)
    .map((c) => ({ name: c.name, due: shortDate(cal, c.dueDay!), in_days: c.dueDay! - day }));

  return {
    day,
    ...dateFields(describeDay(cal, day)),
    time: time ?? undefined,
    ...(due.length && { clocks_due: due }),
    ...(soon.length && { clocks_soon: soon }),
    reminder:
      "Time has passed. Check dm_get_clocks with due_only to see whether any hidden plans have moved, and mark visible clocks above as done or missed with set_clock.",
  };
}
