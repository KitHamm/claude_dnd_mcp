ALTER TABLE "locations" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN "notes" text;--> statement-breakpoint
-- The search columns are generated from the text columns, so they must be rebuilt to include notes.
-- Dropping a column drops its index, so each index is recreated.
ALTER TABLE "locations" DROP COLUMN "search";--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "search" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', coalesce(name, '') || ' ' || coalesce(public_description, '') || ' ' || coalesce(notes, ''))) STORED;--> statement-breakpoint
CREATE INDEX "locations_search_idx" ON "locations" USING gin ("search");--> statement-breakpoint
ALTER TABLE "npcs" DROP COLUMN "search";--> statement-breakpoint
ALTER TABLE "npcs" ADD COLUMN "search" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', coalesce(name, '') || ' ' || coalesce(role, '') || ' ' || coalesce(public_description, '') || ' ' || coalesce(notes, ''))) STORED;--> statement-breakpoint
CREATE INDEX "npcs_search_idx" ON "npcs" USING gin ("search");
