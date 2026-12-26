CREATE TABLE "post_transcripts" (
	"post_id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"full_text" text DEFAULT '' NOT NULL,
	"segments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "youtube_strategy" text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "youtube_transcript_actor" text DEFAULT 'streamers/youtube-scraper' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "youtube_transcript_cost_cap_usd" numeric(10, 4) DEFAULT '0.05' NOT NULL;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "thumbnail_url" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "duration_seconds" integer;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "media_kind" text;--> statement-breakpoint
ALTER TABLE "post_transcripts" ADD CONSTRAINT "post_transcripts_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "posts_search_vector_update"() RETURNS trigger AS $$
BEGIN
  NEW."search" := to_tsvector('english', coalesce(NEW."title", '') || ' ' || coalesce(NEW."text", '') || ' ' || coalesce(NEW."creator_name", ''));
  RETURN NEW;
END
$$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS "posts_search_vector_trigger" ON "posts";--> statement-breakpoint
CREATE TRIGGER "posts_search_vector_trigger" BEFORE INSERT OR UPDATE OF "title", "text", "creator_name" ON "posts" FOR EACH ROW EXECUTE FUNCTION "posts_search_vector_update"();--> statement-breakpoint
UPDATE "posts" SET "search" = to_tsvector('english', coalesce("title", '') || ' ' || coalesce("text", '') || ' ' || coalesce("creator_name", ''));
