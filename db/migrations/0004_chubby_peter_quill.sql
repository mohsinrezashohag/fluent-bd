CREATE TABLE "progress_applied" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"session_id" uuid NOT NULL,
	"learner_user_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "progress_applied_session_uq" ON "progress_applied" USING btree ("session_id");