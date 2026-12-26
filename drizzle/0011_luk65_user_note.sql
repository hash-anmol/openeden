ALTER TABLE "saved_posts" ADD COLUMN IF NOT EXISTS "user_note" text;--> statement-breakpoint
ALTER TABLE "list_posts" ADD COLUMN IF NOT EXISTS "user_note" text;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'saved_posts_user_note_length_check') THEN ALTER TABLE "saved_posts" ADD CONSTRAINT "saved_posts_user_note_length_check" CHECK (char_length("user_note") <= 2000); END IF; END $$;--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'list_posts_user_note_length_check') THEN ALTER TABLE "list_posts" ADD CONSTRAINT "list_posts_user_note_length_check" CHECK (char_length("user_note") <= 2000); END IF; END $$;
