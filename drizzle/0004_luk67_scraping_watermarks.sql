ALTER TABLE "creator_platform_accounts" ADD COLUMN IF NOT EXISTS "newest_post_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "creator_platform_accounts" ADD COLUMN IF NOT EXISTS "newest_post_id" text;--> statement-breakpoint
ALTER TABLE "scrape_runs" ADD COLUMN IF NOT EXISTS "skipped_duplicates" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN IF NOT EXISTS "instagram_transcript_actor" text DEFAULT 'firsthand/instagram-reel-transcripts' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN IF NOT EXISTS "instagram_transcript_cost_cap_usd" numeric(10, 4) DEFAULT '0.05' NOT NULL;--> statement-breakpoint
UPDATE "creator_platform_accounts" a
SET "newest_post_at" = latest."posted_at",
    "newest_post_id" = latest."id"
FROM (
  SELECT DISTINCT ON ("account_id") "account_id", "posted_at", "id"
  FROM "posts"
  WHERE "account_id" IS NOT NULL
  ORDER BY "account_id", "posted_at" DESC, "id" DESC
) latest
WHERE a."id" = latest."account_id"
  AND a."newest_post_at" IS NULL;
