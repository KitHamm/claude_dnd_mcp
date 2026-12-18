import { eq } from "drizzle-orm";
import * as svc from "../campaign/service.js";
import type { Db } from "../db/client.js";
import { campaigns, events, sessions } from "../db/schema.js";
import type { ParsedTracker } from "./tracker.js";

/** The first sentence, without splitting on abbreviations such as "St. Ellowen's". */
export function firstSentence(text: string, max = 120): string {
  const cut = text.split(/(?<!\bSt)(?<!\bMr)(?<!\bMrs)(?<!\bDr)(?<!\bSgt)\.\s+(?=[A-Z])/)[0]!.replace(/\.$/, "").trim();
  return cut.length > max ? `${cut.slice(0, max - 1).trimEnd()}…` : cut;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export type ImportStats = {
  campaignId: string;
  npcs: number;
  locations: number;
  characters: number;
  quests: number;
  clocks: number;
  events: number;
};

/**
 * Create a campaign from a parsed tracker. Everything imported is a fact the player already knows.
 * No secrets are created: the hidden story is planned later by the DM (get_guide('build_campaign')).
 * Runs in one transaction, so a failure leaves nothing behind.
 */
export async function importTracker(db: Db, userId: string, t: ParsedTracker, opts: { name: string }): Promise<ImportStats> {
  if (!t.character) throw new Error("The tracker has no character sheet, so there is nothing to import as the player.");
  const existing = await svc.listCampaigns(db, userId);
  if (existing.some((c) => norm(c.name) === norm(opts.name))) {
    throw new Error(`A campaign called "${opts.name}" already exists for this user. Rename it or pass a different --name.`);
  }

  return db.transaction(async (trx) => {
    const tx = trx as unknown as Db;
    const created = await svc.createCampaign(tx, userId, { name: opts.name, tone: t.tone });
    const campaignId = created.campaign_id;
    await svc.updateCampaign(tx, userId, { campaign_id: campaignId, status: "active" });
    await tx
      .update(campaigns)
      .set({ currentDay: t.day ?? 1, currentTime: t.time ?? null })
      .where(eq(campaigns.id, campaignId));

    // Places first, so parents exist before children are linked.
    for (const l of t.locations) {
      await svc.upsertLocation(tx, userId, {
        campaign_id: campaignId,
        name: l.name,
        kind: l.kind,
        public_description: l.description,
        known_state: l.knownState,
        confirm_new: true,
      });
    }
    for (const l of t.locations.filter((x) => x.parent)) {
      await svc.upsertLocation(tx, userId, { campaign_id: campaignId, name: l.name, parent: l.parent! });
    }

    for (const n of t.npcs) {
      await svc.upsertNpc(tx, userId, {
        campaign_id: campaignId,
        name: n.name,
        role: n.role,
        public_description: n.knows,
        mannerisms: n.attitude,
        status: n.missing ? "missing" : "alive",
        // The tracker records what the player knows. "Unmet" rows are people they only know of.
        known_state: /^unmet/i.test(n.attitude) ? "heard_of" : "met",
        confirm_new: true,
      });
    }

    const c = t.character!;
    await svc.upsertCharacter(tx, userId, {
      campaign_id: campaignId,
      name: c.name,
      class_name: c.className,
      level: c.level,
      race: c.race,
      background: c.background,
      appearance: c.appearance,
      abilities: c.abilities,
      hp_current: c.hpCurrent,
      hp_max: c.hpMax,
      armor_class: c.armorClass,
      speed: c.speed,
      proficiencies: c.proficiencies,
      features: c.features,
      resources: c.resources,
      inventory_add: c.gear,
      confirm_new: true,
    });
    let characters = 1;
    for (const name of t.companions) {
      const npc = t.npcs.find((n) => norm(n.name) === norm(name));
      await svc.upsertCharacter(tx, userId, {
        campaign_id: campaignId,
        name,
        is_companion: true,
        background: npc?.role,
        confirm_new: true,
      });
      characters++;
    }

    // One closed session holds the imported history. The next session_start opens session 2.
    const firstDay = t.journal.find((j) => j.day !== null)?.day ?? null;
    const [session] = await tx
      .insert(sessions)
      .values({
        campaignId,
        number: 1,
        endedAt: new Date(),
        summary: [
          t.intro,
          `Imported from the earlier chat tracker, covering Day ${firstDay ?? "?"} to Day ${t.day ?? "?"}.`,
          t.where && `At the end: ${t.where}`,
        ]
          .filter(Boolean)
          .join(" "),
        nextHook: t.doingNow ?? null,
        inGameStartDay: firstDay,
        inGameEndDay: t.day ?? null,
      })
      .returning({ id: sessions.id });

    // What the player is trying to do, as quests, and the deadline they know about, as a clock.
    for (const lead of t.leads) {
      await svc.upsertQuest(tx, userId, {
        campaign_id: campaignId,
        title: firstSentence(lead.text),
        kind: "main",
        objective: lead.text,
        due_day: lead.dueDay,
        confirm_new: true,
      });
    }
    for (const question of t.questions) {
      await svc.upsertQuest(tx, userId, {
        campaign_id: campaignId,
        title: firstSentence(question),
        kind: "mystery",
        objective: question,
        confirm_new: true,
      });
    }
    if (t.deadline) {
      await svc.setClock(tx, userId, { campaign_id: campaignId, name: t.deadline.name, due_day: t.deadline.dueDay, note: t.deadline.note }, false);
    }

    // Oldest first, with ascending timestamps so the recap shows the latest events.
    type Row = typeof events.$inferInsert;
    const rows: Array<Omit<Row, "campaignId" | "sessionId" | "createdAt">> = [
      ...t.known.map((text) => ({ kind: "discovery" as const, text, inGameDay: null })),
      ...(t.direction ? [{ kind: "note" as const, text: `Direction as recorded so far:\n${t.direction}`, inGameDay: null, canon: false }] : []),
      ...t.journal.map((j) => ({ kind: "scene" as const, text: j.text, inGameDay: j.day, inGameTime: j.time })),
    ];
    const base = Date.now() - (rows.length + 1) * 1000;
    if (rows.length) {
      await tx.insert(events).values(
        rows.map((r, i) => ({ ...r, campaignId, sessionId: session!.id, createdAt: new Date(base + i * 1000) })),
      );
    }

    return {
      campaignId,
      npcs: t.npcs.length,
      locations: t.locations.length,
      characters,
      quests: t.leads.length + t.questions.length,
      clocks: t.deadline ? 1 : 0,
      events: rows.length,
    };
  });
}
