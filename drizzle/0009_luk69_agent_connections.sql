CREATE TABLE IF NOT EXISTS "agent_connections" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"provider" text DEFAULT 'openbot_webhook' NOT NULL,
	"endpoint_url" text,
	"secret_ciphertext" text,
	"secret_last4" text,
	"model" text,
	"system_prompt" text DEFAULT '' NOT NULL,
	"avatar_color" text DEFAULT '#8bb6ee' NOT NULL,
	"avatar_emoji" text DEFAULT '🤖' NOT NULL,
	"quick_actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_ping_at" timestamp with time zone,
	"last_ping_status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_connections_workspace_id_workspaces_id_fk') THEN ALTER TABLE "agent_connections" ADD CONSTRAINT "agent_connections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_connections_workspace_slug_unique" ON "agent_connections" USING btree ("workspace_id","slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_connections_workspace_idx" ON "agent_connections" USING btree ("workspace_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_connections_workspace_default_idx" ON "agent_connections" USING btree ("workspace_id","is_default");
