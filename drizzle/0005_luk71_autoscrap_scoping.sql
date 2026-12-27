ALTER TABLE "workspace_settings" ADD COLUMN IF NOT EXISTS "scrape_caps" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "scrape_runs" ADD COLUMN IF NOT EXISTS "target_config_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "scrape_runs" ADD COLUMN IF NOT EXISTS "due_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "scrape_runs" ADD COLUMN IF NOT EXISTS "platforms" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "scrape_runs" ADD COLUMN IF NOT EXISTS "scrape_kind" text;