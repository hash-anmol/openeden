ALTER TABLE "creator_platform_accounts" ADD COLUMN IF NOT EXISTS "feed_url" text;--> statement-breakpoint
ALTER TABLE "creator_platform_accounts" ADD COLUMN IF NOT EXISTS "feed_etag" text;--> statement-breakpoint
ALTER TABLE "creator_platform_accounts" ADD COLUMN IF NOT EXISTS "feed_last_modified" text;
