CREATE TABLE "leaderboard_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"board_count" integer NOT NULL,
	"member_count" integer NOT NULL,
	"boards" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "leaderboard_snapshots_created_at_idx" ON "leaderboard_snapshots" USING btree ("created_at");