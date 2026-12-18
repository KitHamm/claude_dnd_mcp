import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { events } from "../db/schema.js";

const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The latest canon events whose `refs` mention this name under any key (for example
 * { npcs: ["Corwen"], places: ["Thornquay"] }). Case and punctuation are ignored.
 * Oldest first, so it reads as a short history. Tolerates malformed refs.
 */
export async function linkedEvents(db: Db, campaignId: string, name: string, limit = 5) {
  const rows = await db
    .select({ id: events.id, day: events.inGameDay, text: events.text })
    .from(events)
    .where(
      and(
        eq(events.campaignId, campaignId),
        eq(events.canon, true),
        sql`exists (
          select 1
          from jsonb_each(case when jsonb_typeof(${events.refs}) = 'object' then ${events.refs} else '{}'::jsonb end) as r(key, value),
               jsonb_array_elements_text(case when jsonb_typeof(r.value) = 'array' then r.value else '[]'::jsonb end) as v(val)
          where trim(regexp_replace(lower(v.val), '[^a-z0-9]+', ' ', 'g')) = ${normalise(name)}
        )`,
      ),
    )
    .orderBy(desc(events.createdAt))
    .limit(limit);
  return rows.reverse().map((e) => ({ id: e.id.slice(0, 8), day: e.day, text: e.text }));
}
