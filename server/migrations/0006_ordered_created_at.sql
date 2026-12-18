ALTER TABLE "content_limits" ALTER COLUMN "created_at" SET DEFAULT clock_timestamp();--> statement-breakpoint
ALTER TABLE "quests" ALTER COLUMN "created_at" SET DEFAULT clock_timestamp();