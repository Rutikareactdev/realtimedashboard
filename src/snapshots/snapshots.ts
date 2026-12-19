import { randomUUID } from "node:crypto";
import { desc } from "drizzle-orm";
import type { Redis } from "ioredis";
import type { Db } from "../db/client.js";
import { leaderboardSnapshots, type SnapshotBoards } from "../db/schema.js";
import {
  GAME_KEY_PREFIX,
  boardFromKey,
  gamesKey,
  globalKey,
} from "../leaderboard/keys.js";

export const SNAPSHOT_LOCK_KEY = "lb:lock:snapshot";
export const RESTORE_LOCK_KEY = "lb:lock:restore";
const ZADD_CHUNK = 500;

export type SnapshotOutcome =
  | { status: "saved"; id: number; boardCount: number; memberCount: number }
  | { status: "skipped"; reason: "locked" | "empty" };

export type RestoreOutcome =
  | { status: "restored"; snapshotId: number; boardCount: number; memberCount: number }
  | { status: "skipped"; reason: "not-empty" | "no-snapshot" | "locked" };

/** Lists every leaderboard key: lb:global plus each lb:game:*. */
async function leaderboardKeys(redis: Redis): Promise<string[]> {
  const keys = new Set<string>();
  let cursor = "0";
  do {
    const [next, batch] = await redis.scan(cursor, "MATCH", `${GAME_KEY_PREFIX}*`, "COUNT", 500);
    batch.forEach((k) => keys.add(k));
    cursor = next;
  } while (cursor !== "0");
  if ((await redis.exists(globalKey())) === 1) keys.add(globalKey());
  return [...keys].sort();
}

/** Reads every board as [userId, encodedScore] pairs, keeping tie order. */
export async function readBoards(redis: Redis): Promise<SnapshotBoards> {
  const boards: SnapshotBoards = {};
  for (const key of await leaderboardKeys(redis)) {
    const flat = await redis.zrange(key, 0, -1, "WITHSCORES");
    const pairs: [string, string][] = [];
    for (let i = 0; i < flat.length; i += 2) {
      pairs.push([flat[i] as string, flat[i + 1] as string]);
    }
    boards[key] = pairs;
  }
  return boards;
}

/**
 * Saves all boards to Postgres if this instance wins the lock.
 * The lock is not released: it expires after `lockTtlSeconds`, so across
 * instances at most one snapshot is taken per window. Empty Redis is never
 * saved, so a flushed Redis can't overwrite the last good snapshot.
 */
export async function takeSnapshot(
  redis: Redis,
  db: Db,
  lockTtlSeconds: number,
  owner = randomUUID(),
): Promise<SnapshotOutcome> {
  const locked = await redis.set(SNAPSHOT_LOCK_KEY, owner, "EX", lockTtlSeconds, "NX");
  if (locked !== "OK") return { status: "skipped", reason: "locked" };

  const boards = await readBoards(redis);
  const boardCount = Object.keys(boards).length;
  if (boardCount === 0) return { status: "skipped", reason: "empty" };

  const memberCount = Object.values(boards).reduce((n, b) => n + b.length, 0);
  const [row] = await db
    .insert(leaderboardSnapshots)
    .values({ boards, boardCount, memberCount })
    .returning({ id: leaderboardSnapshots.id });
  return { status: "saved", id: row!.id, boardCount, memberCount };
}

/** Loads the latest snapshot into Redis, but only when Redis has no boards. */
export async function restoreIfEmpty(redis: Redis, db: Db): Promise<RestoreOutcome> {
  if ((await leaderboardKeys(redis)).length > 0) {
    return { status: "skipped", reason: "not-empty" };
  }
  const locked = await redis.set(RESTORE_LOCK_KEY, randomUUID(), "EX", 30, "NX");
  if (locked !== "OK") return { status: "skipped", reason: "locked" };

  try {
    const [latest] = await db
      .select()
      .from(leaderboardSnapshots)
      .orderBy(desc(leaderboardSnapshots.id))
      .limit(1);
    if (!latest) return { status: "skipped", reason: "no-snapshot" };

    const pipeline = redis.pipeline();
    let memberCount = 0;
    for (const [key, pairs] of Object.entries(latest.boards)) {
      const board = boardFromKey(key);
      if (board === null || pairs.length === 0) continue;
      for (let i = 0; i < pairs.length; i += ZADD_CHUNK) {
        const args = pairs.slice(i, i + ZADD_CHUNK).flatMap(([member, score]) => [score, member]);
        pipeline.zadd(key, ...args);
      }
      if (key !== globalKey()) pipeline.sadd(gamesKey(), board);
      memberCount += pairs.length;
    }
    await pipeline.exec();
    return {
      status: "restored",
      snapshotId: latest.id,
      boardCount: Object.keys(latest.boards).length,
      memberCount,
    };
  } finally {
    await redis.del(RESTORE_LOCK_KEY);
  }
}

/** Runs takeSnapshot every `intervalMs`. Returns a stop function. */
export function startSnapshotJob(
  redis: Redis,
  db: Db,
  intervalMs: number,
  log: (msg: string) => void = console.log,
): () => void {
  // Expire a little before our own next tick so we don't lock ourselves out.
  const ttl = Math.max(1, Math.floor(intervalMs / 1000) - 2);
  const tick = async () => {
    try {
      const outcome = await takeSnapshot(redis, db, ttl);
      if (outcome.status === "saved") {
        log(`snapshot ${outcome.id}: ${outcome.boardCount} boards, ${outcome.memberCount} entries`);
      }
    } catch (err) {
      console.error("snapshot failed", err);
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  return () => clearInterval(timer);
}
