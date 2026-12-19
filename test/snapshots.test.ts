import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "../src/db/client.js";
import { leaderboardSnapshots } from "../src/db/schema.js";
import { LeaderboardService } from "../src/leaderboard/service.js";
import {
  SNAPSHOT_LOCK_KEY,
  restoreIfEmpty,
  takeSnapshot,
} from "../src/snapshots/snapshots.js";
import { TEST_DATABASE_URL, createTestRedis, fakeClock } from "./helpers.js";

const redis = createTestRedis();
const { db, pool } = createDb(TEST_DATABASE_URL);
let service: LeaderboardService;
let clock: ReturnType<typeof fakeClock>;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});

beforeEach(async () => {
  await redis.flushdb();
  await db.delete(leaderboardSnapshots);
  clock = fakeClock();
  service = new LeaderboardService(redis, clock.now);
});

afterAll(async () => {
  await redis.flushdb();
  await redis.quit();
  await pool.end();
});

async function seed() {
  await service.submitScore({ gameId: "pong", userId: "zed", points: 50, mode: "set" });
  clock.advance(2000);
  await service.submitScore({ gameId: "pong", userId: "amy", points: 50, mode: "set" });
  await service.submitScore({ gameId: "tetris", userId: "amy", points: 30, mode: "set" });
}

describe("takeSnapshot", () => {
  it("saves every board to Postgres", async () => {
    await seed();
    const outcome = await takeSnapshot(redis, db, 55);
    expect(outcome).toMatchObject({ status: "saved", boardCount: 3, memberCount: 5 });

    const rows = await db.select().from(leaderboardSnapshots);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!.boards).sort()).toEqual(["lb:game:pong", "lb:game:tetris", "lb:global"]);
  });

  it("only one caller wins the lock", async () => {
    await seed();
    const outcomes = await Promise.all([
      takeSnapshot(redis, db, 55, "instance-a"),
      takeSnapshot(redis, db, 55, "instance-b"),
      takeSnapshot(redis, db, 55, "instance-c"),
    ]);
    expect(outcomes.filter((o) => o.status === "saved")).toHaveLength(1);
    expect(outcomes.filter((o) => o.status === "skipped")).toHaveLength(2);
    expect(await redis.ttl(SNAPSHOT_LOCK_KEY)).toBeGreaterThan(50);
    expect(await db.$count(leaderboardSnapshots)).toBe(1);
  });

  it("never saves an empty Redis", async () => {
    expect(await takeSnapshot(redis, db, 55)).toEqual({ status: "skipped", reason: "empty" });
    expect(await db.$count(leaderboardSnapshots)).toBe(0);
  });
});

describe("restoreIfEmpty", () => {
  it("restores the latest snapshot after a flush, keeping scores and tie order", async () => {
    await seed();
    await takeSnapshot(redis, db, 55);
    const before = {
      pong: await service.top("pong", 10),
      global: await service.top("global", 10),
      games: await service.listGames(),
    };

    await redis.flushdb();
    expect(await service.top("pong", 10)).toEqual([]);

    const outcome = await restoreIfEmpty(redis, db);
    expect(outcome).toMatchObject({ status: "restored", boardCount: 3, memberCount: 5 });
    expect(await service.top("pong", 10)).toEqual(before.pong);
    expect(await service.top("global", 10)).toEqual(before.global);
    expect(await service.listGames()).toEqual(before.games);
    expect(before.pong.map((e) => e.userId)).toEqual(["zed", "amy"]);
  });

  it("uses the newest snapshot", async () => {
    await seed();
    await takeSnapshot(redis, db, 55);
    await redis.del(SNAPSHOT_LOCK_KEY);
    await service.submitScore({ gameId: "pong", userId: "new", points: 99, mode: "set" });
    await takeSnapshot(redis, db, 55);

    await redis.flushdb();
    await restoreIfEmpty(redis, db);
    expect((await service.top("pong", 1))[0]?.userId).toBe("new");
  });

  it("does nothing when Redis already has boards or no snapshot exists", async () => {
    expect(await restoreIfEmpty(redis, db)).toEqual({ status: "skipped", reason: "no-snapshot" });
    await seed();
    expect(await restoreIfEmpty(redis, db)).toEqual({ status: "skipped", reason: "not-empty" });
  });
});
