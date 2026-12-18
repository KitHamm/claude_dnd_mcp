ALTER TABLE "campaigns" ADD COLUMN "journal_ready_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN "known_state" text DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
-- NPCs get a three-state "what the character knows of them", replacing the unreliable yes/no `met`.
UPDATE "npcs" SET "known_state" = 'met' WHERE "met" = true;--> statement-breakpoint
-- System messages are not part of the record the player and DM read. canon = false already hides an
-- event from recaps, search and links, so no query needs to change.
UPDATE "events" SET "canon" = false WHERE "kind" = 'note' AND ("text" LIKE 'Content limits updated.%' OR "text" LIKE 'Direction as recorded so far:%');--> statement-breakpoint
-- A campaign with nothing to classify is ready now. Any other is reviewed once by the DM.
UPDATE "campaigns" c SET "journal_ready_at" = now()
WHERE NOT EXISTS (SELECT 1 FROM "npcs" n WHERE n."campaign_id" = c."id")
  AND NOT EXISTS (SELECT 1 FROM "locations" l WHERE l."campaign_id" = c."id")
  AND NOT EXISTS (SELECT 1 FROM "factions" f WHERE f."campaign_id" = c."id");
