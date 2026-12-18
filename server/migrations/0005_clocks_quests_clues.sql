CREATE TYPE "public"."clock_status" AS ENUM('active', 'done', 'missed');--> statement-breakpoint
CREATE TYPE "public"."clue_kind" AS ENUM('clue', 'rumour');--> statement-breakpoint
CREATE TYPE "public"."clue_status" AS ENUM('unfound', 'found');--> statement-breakpoint
CREATE TYPE "public"."clue_truth" AS ENUM('true', 'false', 'partial');--> statement-breakpoint
CREATE TYPE "public"."quest_kind" AS ENUM('main', 'local', 'favour', 'side', 'mystery');--> statement-breakpoint
CREATE TYPE "public"."quest_owed" AS ENUM('to_player', 'from_player');--> statement-breakpoint
CREATE TYPE "public"."quest_status" AS ENUM('active', 'completed', 'failed', 'abandoned');--> statement-breakpoint
CREATE TABLE "clocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"name" text NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"due_day" integer,
	"segments" integer,
	"filled" integer DEFAULT 0 NOT NULL,
	"note" text,
	"status" "clock_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" "clue_kind" DEFAULT 'clue' NOT NULL,
	"text" text NOT NULL,
	"truth" "clue_truth" DEFAULT 'true' NOT NULL,
	"secret_id" uuid,
	"about_type" "secret_about" DEFAULT 'plot' NOT NULL,
	"about_id" uuid,
	"status" "clue_status" DEFAULT 'unfound' NOT NULL,
	"learned" text,
	"found_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" "quest_kind" DEFAULT 'side' NOT NULL,
	"giver_npc_id" uuid,
	"objective" text,
	"reward" text,
	"due_day" integer,
	"status" "quest_status" DEFAULT 'active' NOT NULL,
	"owed" "quest_owed",
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clocks" ADD CONSTRAINT "clocks_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clues" ADD CONSTRAINT "clues_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clues" ADD CONSTRAINT "clues_secret_id_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."secrets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quests" ADD CONSTRAINT "quests_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quests" ADD CONSTRAINT "quests_giver_npc_id_npcs_id_fk" FOREIGN KEY ("giver_npc_id") REFERENCES "public"."npcs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "clocks_name_idx" ON "clocks" USING btree ("campaign_id","hidden",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "clues_title_idx" ON "clues" USING btree ("campaign_id",lower("title"));--> statement-breakpoint
CREATE INDEX "clues_secret_idx" ON "clues" USING btree ("secret_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quests_title_idx" ON "quests" USING btree ("campaign_id",lower("title"));