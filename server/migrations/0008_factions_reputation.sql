CREATE TYPE "public"."faction_kind" AS ENUM('faction', 'religion', 'order', 'guild', 'government', 'other');--> statement-breakpoint
CREATE TYPE "public"."reputation_kind" AS ENUM('faction', 'location');--> statement-breakpoint
ALTER TYPE "public"."secret_about" ADD VALUE 'faction';--> statement-breakpoint
CREATE TABLE "factions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" "faction_kind" DEFAULT 'faction' NOT NULL,
	"public_description" text,
	"notes" text,
	"known_state" text DEFAULT 'unknown' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', coalesce(name, '') || ' ' || coalesce(public_description, '') || ' ' || coalesce(notes, ''))) STORED
);
--> statement-breakpoint
CREATE TABLE "reputation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"character_id" uuid NOT NULL,
	"kind" "reputation_kind" NOT NULL,
	"faction_id" uuid,
	"location_id" uuid,
	"score" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN "faction_id" uuid;--> statement-breakpoint
ALTER TABLE "factions" ADD CONSTRAINT "factions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation" ADD CONSTRAINT "reputation_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation" ADD CONSTRAINT "reputation_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation" ADD CONSTRAINT "reputation_faction_id_factions_id_fk" FOREIGN KEY ("faction_id") REFERENCES "public"."factions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation" ADD CONSTRAINT "reputation_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "factions_name_idx" ON "factions" USING btree ("campaign_id",lower("name"));--> statement-breakpoint
CREATE INDEX "factions_search_idx" ON "factions" USING gin ("search");--> statement-breakpoint
CREATE UNIQUE INDEX "reputation_faction_idx" ON "reputation" USING btree ("character_id","faction_id") WHERE faction_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "reputation_location_idx" ON "reputation" USING btree ("character_id","location_id") WHERE location_id is not null;--> statement-breakpoint
ALTER TABLE "npcs" ADD CONSTRAINT "npcs_faction_id_factions_id_fk" FOREIGN KEY ("faction_id") REFERENCES "public"."factions"("id") ON DELETE set null ON UPDATE no action;