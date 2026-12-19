import {
  bigserial,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
} from "drizzle-orm/pg-core";

/**
 * One row per snapshot. `boards` maps a Redis key (e.g. "lb:game:pong") to
 * its members as [userId, encodedScore] pairs, so a restore is a plain ZADD.
 */
export type SnapshotBoards = Record<string, [string, string][]>;

export const leaderboardSnapshots = pgTable(
  "leaderboard_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    boardCount: integer("board_count").notNull(),
    memberCount: integer("member_count").notNull(),
    boards: jsonb("boards").$type<SnapshotBoards>().notNull(),
  },
  (t) => [index("leaderboard_snapshots_created_at_idx").on(t.createdAt)],
);
