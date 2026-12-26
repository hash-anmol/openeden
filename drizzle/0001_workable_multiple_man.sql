CREATE TABLE IF NOT EXISTS "ingest_idempotency" (
	"idempotency_key" text PRIMARY KEY NOT NULL,
	"instance_id" text NOT NULL,
	"payload_hash" text NOT NULL,
	"response" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "library_contributor_marks" (
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"instance_id" text NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "library_contributor_marks_entity_type_entity_id_instance_id_pk" PRIMARY KEY("entity_type","entity_id","instance_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ingest_idempotency_instance_idx" ON "ingest_idempotency" USING btree ("instance_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "library_contributor_marks_entity_idx" ON "library_contributor_marks" USING btree ("entity_type","entity_id");