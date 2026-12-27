CREATE TABLE IF NOT EXISTS "platform_circuit_breakers" (
	"workspace_id" text NOT NULL,
	"platform" text NOT NULL,
	"state" text DEFAULT 'closed' NOT NULL,
	"consecutive_errors" integer DEFAULT 0 NOT NULL,
	"opened_at" timestamp with time zone,
	"open_until" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_circuit_breakers_workspace_id_platform_pk" PRIMARY KEY("workspace_id","platform")
);
--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN IF NOT EXISTS "daily_budget_cap_usd" numeric(10, 4);--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN IF NOT EXISTS "scraping_paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN IF NOT EXISTS "scraping_paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN IF NOT EXISTS "scraping_pause_reason" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN IF NOT EXISTS "cache_dedup_ttl_hours" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "tracking_configs" ADD COLUMN IF NOT EXISTS "pin_active" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tracking_configs" ADD COLUMN IF NOT EXISTS "consecutive_empty_runs" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tracking_configs" ADD COLUMN IF NOT EXISTS "retry_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tracking_configs" ADD COLUMN IF NOT EXISTS "last_error_kind" text;--> statement-breakpoint
ALTER TABLE "tracking_configs" ADD COLUMN IF NOT EXISTS "last_error_code" text;--> statement-breakpoint
ALTER TABLE "tracking_configs" ADD COLUMN IF NOT EXISTS "last_error_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tracking_configs" ADD COLUMN IF NOT EXISTS "dead_letter_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_circuit_breakers_workspace_idx" ON "platform_circuit_breakers" USING btree ("workspace_id","state");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracking_configs_platform_idx" ON "tracking_configs" USING btree ("platform");
