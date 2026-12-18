ALTER TABLE "characters" ADD COLUMN "inventory" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "resources" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "search" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', coalesce(name, '') || ' ' || coalesce(class_name, '') || ' ' || coalesce(race, '') || ' ' || coalesce(background, '') || ' ' || coalesce(backstory, '') || ' ' || coalesce(appearance, '') || ' ' || coalesce(personality, ''))) STORED;--> statement-breakpoint
CREATE UNIQUE INDEX "characters_name_idx" ON "characters" USING btree ("campaign_id",lower("name"));--> statement-breakpoint
CREATE INDEX "characters_search_idx" ON "characters" USING gin ("search");