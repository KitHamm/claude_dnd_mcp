import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import request from "supertest";
import { campaigns, events } from "../src/db/schema.js";
import { db, makeApp, pool, setup } from "./helpers.js";

beforeAll(setup);
afterAll(() => pool.end());

describe("schema", () => {
  it("full-text searches events through the generated tsvector", async () => {
    const [c] = await db.insert(campaigns).values({ name: "test" }).returning();
    await db.insert(events).values([
      { campaignId: c!.id, kind: "scene", text: "Farreikr meets Gunna the net-mender at the harbour" },
      { campaignId: c!.id, kind: "scene", text: "A cold wind crosses the marsh" },
    ]);
    const hits = await db.execute(
      sql`select text from events where campaign_id = ${c!.id} and search @@ plainto_tsquery('english', 'net mender')`,
    );
    expect(hits.rows).toHaveLength(1);
    await db.delete(campaigns).where(sql`id = ${c!.id}`);
  });
});

describe("health", () => {
  it("reports ok", async () => {
    const res = await request(makeApp()).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
});
