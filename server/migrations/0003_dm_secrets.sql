CREATE TYPE "public"."secret_about" AS ENUM('plot', 'npc', 'location', 'character');--> statement-breakpoint
CREATE TYPE "public"."secret_status" AS ENUM('hidden', 'hinted', 'revealed');--> statement-breakpoint
CREATE TABLE "secrets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"title" text NOT NULL,
	"text" text NOT NULL,
	"about_type" "secret_about" DEFAULT 'plot' NOT NULL,
	"about_id" uuid,
	"status" "secret_status" DEFAULT 'hidden' NOT NULL,
	"revealed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "secrets" ADD CONSTRAINT "secrets_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "secrets_title_idx" ON "secrets" USING btree ("campaign_id",lower("title"));--> statement-breakpoint
CREATE INDEX "secrets_about_idx" ON "secrets" USING btree ("about_type","about_id");--> statement-breakpoint
-- Carry over any secrets already saved on NPCs and locations before those columns go.
INSERT INTO "secrets" ("campaign_id", "title", "text", "about_type", "about_id")
SELECT "campaign_id", 'NPC: ' || "name", "secret_truth", 'npc', "id" FROM "npcs" WHERE "secret_truth" IS NOT NULL AND "secret_truth" <> '';--> statement-breakpoint
INSERT INTO "secrets" ("campaign_id", "title", "text", "about_type", "about_id")
SELECT "campaign_id", 'Location: ' || "name", "secret_truth", 'location', "id" FROM "locations" WHERE "secret_truth" IS NOT NULL AND "secret_truth" <> '';--> statement-breakpoint
ALTER TABLE "locations" DROP COLUMN "secret_truth";--> statement-breakpoint
ALTER TABLE "npcs" DROP COLUMN "secret_truth";