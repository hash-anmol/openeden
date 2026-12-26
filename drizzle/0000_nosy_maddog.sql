CREATE TABLE IF NOT EXISTS "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "instance_settings" (
	"id" text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
	"instance_id" text NOT NULL,
	"setup_locked" boolean DEFAULT false NOT NULL,
	"admin_user_id" text,
	"default_workspace_id" text,
	"demo_mode" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "invitations" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"email" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"role" text DEFAULT 'admin' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_members" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'owner' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"timezone" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"daily_time" text DEFAULT '06:00' NOT NULL,
	"max_posts_per_run" integer DEFAULT 200 NOT NULL,
	"budget_cap_usd" numeric(10, 4) DEFAULT '5' NOT NULL,
	"default_include_replies" boolean DEFAULT true NOT NULL,
	"default_include_reposts" boolean DEFAULT false NOT NULL,
	"demo_mode" boolean DEFAULT false NOT NULL,
	"contributor_opt_in" boolean DEFAULT false NOT NULL,
	"outlier_rules" jsonb DEFAULT '{"breakoutX":5,"hiddenGemX":3,"hiddenFollowers":10000,"viralDays":14,"viralX":3,"allTimePercentile":0.99,"minBaselinePosts":20,"minSamples":5}'::jsonb NOT NULL,
	"creator_types" jsonb DEFAULT '["GTM Engineer","Founder","Content & Creative","AI & Automation"]'::jsonb NOT NULL,
	"actor_choices" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"owner_id" text NOT NULL,
	"role" text,
	"goal" text,
	"onboarding_complete" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "creator_platform_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"creator_id" text NOT NULL,
	"platform" text NOT NULL,
	"platform_user_id" text,
	"handle" text NOT NULL,
	"profile_url" text,
	"followers" integer DEFAULT 0 NOT NULL,
	"posts_count" integer DEFAULT 0 NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"location" text,
	"joined" text,
	"median_views" integer,
	"max_views" integer,
	"median_likes" integer,
	"last_scraped_at" timestamp with time zone,
	"enabled" boolean DEFAULT true NOT NULL,
	"frequency" text DEFAULT 'Daily' NOT NULL,
	"max_posts" integer DEFAULT 200 NOT NULL,
	"include_replies" boolean DEFAULT true NOT NULL,
	"include_reposts" boolean DEFAULT false NOT NULL,
	"exclude_from_feed" boolean DEFAULT false NOT NULL,
	"baseline" text DEFAULT 'all' NOT NULL,
	"raw" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "creators" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"handle" text NOT NULL,
	"bio" text DEFAULT '' NOT NULL,
	"avatar_url" text,
	"type" text DEFAULT 'Founder' NOT NULL,
	"origin" text DEFAULT 'local' NOT NULL,
	"profile_snapshot" jsonb,
	"contributor_count" integer,
	"public_post_count" integer,
	"last_contributed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "list_creators" (
	"list_id" text NOT NULL,
	"creator_id" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "list_creators_list_id_creator_id_pk" PRIMARY KEY("list_id","creator_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "list_posts" (
	"list_id" text NOT NULL,
	"post_id" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "list_posts_list_id_post_id_pk" PRIMARY KEY("list_id","post_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lists" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"builtin" boolean DEFAULT false NOT NULL,
	"kind" text DEFAULT 'creators' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "post_topics" (
	"post_id" text NOT NULL,
	"topic_id" text NOT NULL,
	"confidence" integer,
	CONSTRAINT "post_topics_post_id_topic_id_pk" PRIMARY KEY("post_id","topic_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "saved_posts" (
	"workspace_id" text NOT NULL,
	"post_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_posts_workspace_id_post_id_pk" PRIMARY KEY("workspace_id","post_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "topics" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"keywords" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "creator_baselines" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"kind" text DEFAULT 'post' NOT NULL,
	"metric" text NOT NULL,
	"sample_size" integer DEFAULT 0 NOT NULL,
	"non_null_samples" integer DEFAULT 0 NOT NULL,
	"median" double precision DEFAULT 0 NOT NULL,
	"p90" double precision,
	"p95" double precision,
	"p99" double precision,
	"window_days" integer DEFAULT 30 NOT NULL,
	"method_version" text DEFAULT 'v1' NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "post_metrics" (
	"id" text PRIMARY KEY NOT NULL,
	"post_id" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"views" integer,
	"likes" integer,
	"replies" integer,
	"reposts" integer,
	"quotes" integer,
	"bookmarks" integer,
	"shares" integer,
	"saves" integer,
	"source" text DEFAULT 'seed' NOT NULL,
	"scrape_run_id" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "post_scores" (
	"id" text PRIMARY KEY NOT NULL,
	"post_id" text NOT NULL,
	"metric" text NOT NULL,
	"baseline_id" text,
	"multiple" numeric(12, 4),
	"percentile" numeric(8, 6),
	"eligible" boolean DEFAULT false NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "posts" (
	"id" text PRIMARY KEY NOT NULL,
	"creator_id" text,
	"account_id" text,
	"platform" text NOT NULL,
	"platform_post_id" text NOT NULL,
	"url" text,
	"kind" text DEFAULT 'post' NOT NULL,
	"creator_name" text,
	"text" text DEFAULT '' NOT NULL,
	"language" text,
	"media" jsonb,
	"posted_at" timestamp with time zone NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"views" integer,
	"likes" integer,
	"replies" integer,
	"reposts" integer,
	"quotes" integer,
	"bookmarks" integer,
	"shares" integer,
	"saves" integer,
	"raw" jsonb,
	"origin" text DEFAULT 'local' NOT NULL,
	"collected_by_instance_id" text,
	"search" "tsvector",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "provider_connections" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"provider" text DEFAULT 'apify' NOT NULL,
	"label" text DEFAULT 'Apify' NOT NULL,
	"secret_ciphertext" text,
	"key_version" integer DEFAULT 1 NOT NULL,
	"last4" text,
	"status" text DEFAULT 'connected' NOT NULL,
	"tested_at" timestamp with time zone,
	"budget_cap_usd" numeric(10, 4) DEFAULT '5' NOT NULL,
	"actor_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "scrape_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"connection_id" text,
	"boss_job_id" text,
	"trigger" text DEFAULT 'manual' NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "scrape_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"provider" text DEFAULT 'apify' NOT NULL,
	"connection_id" text,
	"job_id" text,
	"apify_run_id" text,
	"dataset_id" text,
	"actor" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"trigger" text DEFAULT 'scheduled' NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"creators" integer DEFAULT 0 NOT NULL,
	"posts_scanned" integer DEFAULT 0 NOT NULL,
	"posts_new" integer DEFAULT 0 NOT NULL,
	"posts_by_platform" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
	"reserved_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
	"contributed_count" integer DEFAULT 0 NOT NULL,
	"error" text,
	"note" text,
	"logs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tracking_configs" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"account_id" text,
	"connection_id" text,
	"platform" text NOT NULL,
	"target_handle" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"cadence" text DEFAULT 'Daily' NOT NULL,
	"actor" text,
	"input" jsonb,
	"max_items" integer DEFAULT 200 NOT NULL,
	"next_run_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "usage_events" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"run_id" text,
	"kind" text NOT NULL,
	"amount_usd" numeric(10, 6) NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "change_log" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"op" text NOT NULL,
	"payload" jsonb,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ingest_instances" (
	"instance_id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"rate_limit" integer DEFAULT 500 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "library_contributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"platform" text NOT NULL,
	"platform_post_id" text NOT NULL,
	"payload_hash" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "library_creators" (
	"id" text PRIMARY KEY NOT NULL,
	"platform" text NOT NULL,
	"handle" text NOT NULL,
	"name" text NOT NULL,
	"avatar_url" text,
	"followers" integer DEFAULT 0 NOT NULL,
	"public_post_count" integer DEFAULT 0 NOT NULL,
	"contributor_count" integer DEFAULT 0 NOT NULL,
	"actor" text,
	"last_contributed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "library_sync_state" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"cursor" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_user_id_users_id_fk') THEN ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invitations_workspace_id_workspaces_id_fk') THEN ALTER TABLE "invitations" ADD CONSTRAINT "invitations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sessions_user_id_users_id_fk') THEN ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workspace_members_workspace_id_workspaces_id_fk') THEN ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workspace_members_user_id_users_id_fk') THEN ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workspace_settings_workspace_id_workspaces_id_fk') THEN ALTER TABLE "workspace_settings" ADD CONSTRAINT "workspace_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workspaces_owner_id_users_id_fk') THEN ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'creator_platform_accounts_creator_id_creators_id_fk') THEN ALTER TABLE "creator_platform_accounts" ADD CONSTRAINT "creator_platform_accounts_creator_id_creators_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creators"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'list_creators_list_id_lists_id_fk') THEN ALTER TABLE "list_creators" ADD CONSTRAINT "list_creators_list_id_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'list_posts_list_id_lists_id_fk') THEN ALTER TABLE "list_posts" ADD CONSTRAINT "list_posts_list_id_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'list_posts_post_id_posts_id_fk') THEN ALTER TABLE "list_posts" ADD CONSTRAINT "list_posts_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'post_topics_post_id_posts_id_fk') THEN ALTER TABLE "post_topics" ADD CONSTRAINT "post_topics_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'post_topics_topic_id_topics_id_fk') THEN ALTER TABLE "post_topics" ADD CONSTRAINT "post_topics_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'saved_posts_post_id_posts_id_fk') THEN ALTER TABLE "saved_posts" ADD CONSTRAINT "saved_posts_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'creator_baselines_account_id_creator_platform_accounts_id_fk') THEN ALTER TABLE "creator_baselines" ADD CONSTRAINT "creator_baselines_account_id_creator_platform_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."creator_platform_accounts"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'post_metrics_post_id_posts_id_fk') THEN ALTER TABLE "post_metrics" ADD CONSTRAINT "post_metrics_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'post_scores_post_id_posts_id_fk') THEN ALTER TABLE "post_scores" ADD CONSTRAINT "post_scores_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'post_scores_baseline_id_creator_baselines_id_fk') THEN ALTER TABLE "post_scores" ADD CONSTRAINT "post_scores_baseline_id_creator_baselines_id_fk" FOREIGN KEY ("baseline_id") REFERENCES "public"."creator_baselines"("id") ON DELETE set null ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'posts_creator_id_creators_id_fk') THEN ALTER TABLE "posts" ADD CONSTRAINT "posts_creator_id_creators_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creators"("id") ON DELETE set null ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'posts_account_id_creator_platform_accounts_id_fk') THEN ALTER TABLE "posts" ADD CONSTRAINT "posts_account_id_creator_platform_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."creator_platform_accounts"("id") ON DELETE set null ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scrape_jobs_connection_id_provider_connections_id_fk') THEN ALTER TABLE "scrape_jobs" ADD CONSTRAINT "scrape_jobs_connection_id_provider_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."provider_connections"("id") ON DELETE set null ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scrape_runs_connection_id_provider_connections_id_fk') THEN ALTER TABLE "scrape_runs" ADD CONSTRAINT "scrape_runs_connection_id_provider_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."provider_connections"("id") ON DELETE set null ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scrape_runs_job_id_scrape_jobs_id_fk') THEN ALTER TABLE "scrape_runs" ADD CONSTRAINT "scrape_runs_job_id_scrape_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."scrape_jobs"("id") ON DELETE set null ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tracking_configs_account_id_creator_platform_accounts_id_fk') THEN ALTER TABLE "tracking_configs" ADD CONSTRAINT "tracking_configs_account_id_creator_platform_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."creator_platform_accounts"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tracking_configs_connection_id_provider_connections_id_fk') THEN ALTER TABLE "tracking_configs" ADD CONSTRAINT "tracking_configs_connection_id_provider_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."provider_connections"("id") ON DELETE set null ON UPDATE no action; END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usage_events_run_id_scrape_runs_id_fk') THEN ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_run_id_scrape_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."scrape_runs"("id") ON DELETE set null ON UPDATE no action; END IF; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "accounts_user_idx" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "invitations_token_unique" ON "invitations" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sessions_token_unique" ON "sessions" USING btree ("token");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_email_unique" ON "users" USING btree ("email");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "verifications_identifier_idx" ON "verifications" USING btree ("identifier");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_members_unique" ON "workspace_members" USING btree ("workspace_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "workspaces_slug_unique" ON "workspaces" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "creator_accounts_platform_handle_unique" ON "creator_platform_accounts" USING btree ("platform","handle");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_accounts_creator_idx" ON "creator_platform_accounts" USING btree ("creator_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_accounts_enabled_idx" ON "creator_platform_accounts" USING btree ("enabled");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "creators_handle_unique" ON "creators" USING btree ("handle");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creators_origin_idx" ON "creators" USING btree ("origin");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creators_type_idx" ON "creators" USING btree ("type");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lists_workspace_id_unique" ON "lists" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "creator_baselines_unique" ON "creator_baselines" USING btree ("account_id","kind","metric");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "post_metrics_post_idx" ON "post_metrics" USING btree ("post_id","captured_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "post_metrics_run_idx" ON "post_metrics" USING btree ("scrape_run_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "post_scores_unique" ON "post_scores" USING btree ("post_id","metric");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "post_scores_multiple_idx" ON "post_scores" USING btree ("multiple");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "post_scores_percentile_idx" ON "post_scores" USING btree ("percentile");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "posts_platform_post_unique" ON "posts" USING btree ("platform","platform_post_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "posts_posted_at_idx" ON "posts" USING btree ("posted_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "posts_account_posted_idx" ON "posts" USING btree ("account_id","posted_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "posts_platform_kind_idx" ON "posts" USING btree ("platform","kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "posts_origin_idx" ON "posts" USING btree ("origin");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "posts_views_idx" ON "posts" USING btree ("views");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "posts_search_gin_idx" ON "posts" USING gin ("search");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "provider_connections_workspace_provider_unique" ON "provider_connections" USING btree ("workspace_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "scrape_jobs_idempotency_unique" ON "scrape_jobs" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scrape_jobs_workspace_idx" ON "scrape_jobs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scrape_runs_workspace_started_idx" ON "scrape_runs" USING btree ("workspace_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tracking_configs_workspace_account_unique" ON "tracking_configs" USING btree ("workspace_id","account_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracking_configs_due_idx" ON "tracking_configs" USING btree ("enabled","next_run_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "usage_events_idempotency_unique" ON "usage_events" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "usage_events_workspace_idx" ON "usage_events" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "change_log_seq_idx" ON "change_log" USING btree ("seq");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ingest_instances_token_hash_unique" ON "ingest_instances" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "library_contributions_status_idx" ON "library_contributions" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "library_contributions_dedupe_idx" ON "library_contributions" USING btree ("platform","platform_post_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "library_creators_platform_handle_unique" ON "library_creators" USING btree ("platform","handle");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "library_creators_platform_idx" ON "library_creators" USING btree ("platform");