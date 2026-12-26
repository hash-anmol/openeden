CREATE TABLE IF NOT EXISTS "creator_tags" (
	"creator_id" text NOT NULL,
	"tag_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creator_tags_creator_id_tag_id_pk" PRIMARY KEY("creator_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "post_tags" (
	"post_id" text NOT NULL,
	"tag_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_tags_post_id_tag_id_pk" PRIMARY KEY("post_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tags" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"color" text DEFAULT 'gray' NOT NULL,
	"source" text DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'creator_tags_creator_id_creators_id_fk') THEN ALTER TABLE "creator_tags" ADD CONSTRAINT "creator_tags_creator_id_creators_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creators"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'creator_tags_tag_id_tags_id_fk') THEN ALTER TABLE "creator_tags" ADD CONSTRAINT "creator_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'post_tags_post_id_posts_id_fk') THEN ALTER TABLE "post_tags" ADD CONSTRAINT "post_tags_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'post_tags_tag_id_tags_id_fk') THEN ALTER TABLE "post_tags" ADD CONSTRAINT "post_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tags_workspace_id_workspaces_id_fk') THEN ALTER TABLE "tags" ADD CONSTRAINT "tags_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action; END IF; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_tags_tag_idx" ON "creator_tags" USING btree ("tag_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "post_tags_tag_idx" ON "post_tags" USING btree ("tag_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tags_workspace_source_slug_unique" ON "tags" USING btree ("workspace_id","source","slug");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tags_workspace_source_idx" ON "tags" USING btree ("workspace_id","source");--> statement-breakpoint
-- tag-backfill:start
INSERT INTO "tags" ("id", "workspace_id", "name", "slug", "color", "source")
SELECT
	'tag-' || substr(md5(s.workspace_id || ':user:' || n.slug), 1, 24),
	s.workspace_id,
	n.name,
	n.slug,
	(ARRAY['gray','amber','orange','red','pink','purple','indigo','blue','teal','green'])[
		1 + ((SELECT COALESCE(SUM(ascii(substr(n.slug, i, 1))), 0)::int FROM generate_series(1, length(n.slug)) AS i) % 10)
	],
	'user'
FROM "workspace_settings" s
CROSS JOIN LATERAL (
	SELECT
		BTRIM(raw.value) AS name,
		COALESCE(
			NULLIF(BTRIM(REGEXP_REPLACE(LOWER(BTRIM(raw.value)), '[^a-z0-9]+', '-', 'g'), '-'), ''),
			'tag'
		) AS slug
	FROM jsonb_array_elements_text(
		CASE WHEN jsonb_typeof(s.creator_types) = 'array' THEN s.creator_types ELSE '[]'::jsonb END
	) AS raw(value)
) n
WHERE n.name <> ''
ON CONFLICT DO NOTHING;
--> statement-breakpoint
WITH creator_workspaces AS (
	SELECT DISTINCT tc.workspace_id, cpa.creator_id
	FROM tracking_configs tc
	JOIN creator_platform_accounts cpa ON cpa.id = tc.account_id
	UNION
	SELECT DISTINCT s.workspace_id, c.id
	FROM workspace_settings s
	JOIN creators c ON c.origin <> 'library'
	WHERE BTRIM(COALESCE(c.type, '')) <> ''
		AND NOT EXISTS (
			SELECT 1
			FROM tracking_configs tc2
			JOIN creator_platform_accounts cpa2 ON cpa2.id = tc2.account_id
			WHERE cpa2.creator_id = c.id
		)
)
INSERT INTO "tags" ("id", "workspace_id", "name", "slug", "color", "source")
SELECT DISTINCT ON (cw.workspace_id, n.slug)
	'tag-' || substr(md5(cw.workspace_id || ':user:' || n.slug), 1, 24),
	cw.workspace_id,
	n.name,
	n.slug,
	(ARRAY['gray','amber','orange','red','pink','purple','indigo','blue','teal','green'])[
		1 + ((SELECT COALESCE(SUM(ascii(substr(n.slug, i, 1))), 0)::int FROM generate_series(1, length(n.slug)) AS i) % 10)
	],
	'user'
FROM creator_workspaces cw
JOIN creators c ON c.id = cw.creator_id
CROSS JOIN LATERAL (
	SELECT
		BTRIM(c.type) AS name,
		COALESCE(
			NULLIF(BTRIM(REGEXP_REPLACE(LOWER(BTRIM(c.type)), '[^a-z0-9]+', '-', 'g'), '-'), ''),
			'tag'
		) AS slug
) n
WHERE n.name <> ''
ORDER BY cw.workspace_id, n.slug, n.name
ON CONFLICT DO NOTHING;
--> statement-breakpoint
WITH creator_workspaces AS (
	SELECT DISTINCT tc.workspace_id, cpa.creator_id
	FROM tracking_configs tc
	JOIN creator_platform_accounts cpa ON cpa.id = tc.account_id
	UNION
	SELECT DISTINCT s.workspace_id, c.id
	FROM workspace_settings s
	JOIN creators c ON c.origin <> 'library'
	WHERE BTRIM(COALESCE(c.type, '')) <> ''
		AND NOT EXISTS (
			SELECT 1
			FROM tracking_configs tc2
			JOIN creator_platform_accounts cpa2 ON cpa2.id = tc2.account_id
			WHERE cpa2.creator_id = c.id
		)
)
INSERT INTO "creator_tags" ("creator_id", "tag_id")
SELECT DISTINCT
	cw.creator_id,
	t.id
FROM creator_workspaces cw
JOIN creators c ON c.id = cw.creator_id
CROSS JOIN LATERAL (
	SELECT
		BTRIM(c.type) AS name,
		COALESCE(
			NULLIF(BTRIM(REGEXP_REPLACE(LOWER(BTRIM(c.type)), '[^a-z0-9]+', '-', 'g'), '-'), ''),
			'tag'
		) AS slug
) n
JOIN "tags" t
	ON t.workspace_id = cw.workspace_id
	AND t.source = 'user'
	AND t.slug = n.slug
WHERE n.name <> ''
ON CONFLICT DO NOTHING;
-- tag-backfill:end
