CREATE TYPE "public"."draw_kind" AS ENUM('name', 'table');--> statement-breakpoint
CREATE TYPE "public"."encounter_status" AS ENUM('active', 'ended');--> statement-breakpoint
CREATE TYPE "public"."name_kind" AS ENUM('male', 'female', 'family', 'place', 'tavern');--> statement-breakpoint
CREATE TABLE "draws" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"kind" "draw_kind" NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "encounters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"name" text,
	"status" "encounter_status" DEFAULT 'active' NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"turn_index" integer DEFAULT 0 NOT NULL,
	"combatants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"outcome" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "name_pools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"culture" text NOT NULL,
	"kind" "name_kind" NOT NULL,
	"names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "random_tables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"entries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "draws" ADD CONSTRAINT "draws_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "name_pools" ADD CONSTRAINT "name_pools_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "random_tables" ADD CONSTRAINT "random_tables_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "draws_lookup_idx" ON "draws" USING btree ("campaign_id","kind","key");--> statement-breakpoint
CREATE UNIQUE INDEX "encounters_one_active_idx" ON "encounters" USING btree ("campaign_id") WHERE status = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "name_pools_idx" ON "name_pools" USING btree ("campaign_id","culture","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "random_tables_name_idx" ON "random_tables" USING btree ("campaign_id",lower("name"));