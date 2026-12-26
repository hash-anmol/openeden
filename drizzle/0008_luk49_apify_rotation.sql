ALTER TABLE "provider_connections" DROP CONSTRAINT IF EXISTS "provider_connections_workspace_provider_unique";--> statement-breakpoint
DROP INDEX IF EXISTS "provider_connections_workspace_provider_unique";--> statement-breakpoint
ALTER TABLE "provider_connections" ALTER COLUMN "budget_cap_usd" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "priority" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "cooldown_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "last_error" text;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD COLUMN IF NOT EXISTS "last_error_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "provider_connections_workspace_provider_unique" ON "provider_connections" USING btree ("workspace_id","provider") WHERE "provider" <> 'apify';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_connections_workspace_provider_idx" ON "provider_connections" USING btree ("workspace_id","provider");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_connections_priority_idx" ON "provider_connections" USING btree ("workspace_id","provider","priority");--> statement-breakpoint
ALTER TABLE "usage_events" ADD COLUMN IF NOT EXISTS "connection_id" text;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'usage_events_connection_id_provider_connections_id_fk'
  ) THEN
    ALTER TABLE "usage_events"
      ADD CONSTRAINT "usage_events_connection_id_provider_connections_id_fk"
      FOREIGN KEY ("connection_id") REFERENCES "provider_connections"("id") ON DELETE SET NULL;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "usage_events_connection_idx" ON "usage_events" USING btree ("workspace_id","connection_id","created_at");--> statement-breakpoint
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY workspace_id, provider
           ORDER BY created_at ASC, id ASC
         )::integer AS rn
  FROM "provider_connections"
)
UPDATE "provider_connections" pc
   SET "priority" = ranked.rn
  FROM ranked
 WHERE pc.id = ranked.id;--> statement-breakpoint
UPDATE "usage_events" ue
   SET "connection_id" = sr."connection_id"
  FROM "scrape_runs" sr
 WHERE ue."connection_id" IS NULL
   AND ue."run_id" = sr."id"
   AND sr."connection_id" IS NOT NULL;--> statement-breakpoint
WITH primary_account AS (
  SELECT DISTINCT ON (workspace_id) workspace_id, id
    FROM "provider_connections"
   WHERE provider = 'apify'
   ORDER BY workspace_id, priority ASC, created_at ASC, id ASC
)
UPDATE "usage_events" ue
   SET "connection_id" = pa.id
  FROM primary_account pa
 WHERE ue."connection_id" IS NULL
   AND ue."workspace_id" = pa.workspace_id;
