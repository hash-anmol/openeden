ALTER TABLE "workspace_settings" ADD COLUMN "scrape_caps" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "scrape_runs" ADD COLUMN "target_config_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "scrape_runs" ADD COLUMN "due_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "scrape_runs" ADD COLUMN "platforms" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "scrape_runs" ADD COLUMN "scrape_kind" text;