import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Redis } from "ioredis";
import { MAX_POINTS } from "../src/leaderboard/encoding.js";
import {
  LeaderboardService,
  PointsLimitError,
} from "../src/leaderboard/service.js";
import { createTestRedis, fakeClock } from "./helpers.js";

const redis: Redis = createTestRedis();
let clock: ReturnType<typeof fakeClock>;
let lb: LeaderboardService;

beforeEach(async () => {
  await redis.flushdb();
  clock = fakeClock();
  lb = new LeaderboardService(redis, clock.now);
});

afterAll(async () => {
  await redis.flushdb();
  await redis.quit();
});

describe("scoring", () => {
  it("increments by default and sums across games on the global board", async () => {
    await lb.submitScore({ gameId: "pong", userId: "ana", points: 10, mode: "increment" });
    await lb.submitScore({ gameId: "pong", userId: "ana", points: 5, mode: "increment" });
    const r = await lb.submitScore({ gameId: "tetris", userId: "ana", points: 7, mode: "increment" });

    expect(r.score).toBe(7);
    expect(r.globalScore).toBe(22);
    expect((await lb.rank("pong", "ana"))?.score).toBe(15);
    expect((await lb.rank("global", "ana"))?.score).toBe(22);
  });

  it("set replaces the game score and moves global by the difference", async () => {
    await lb.submitScore({ gameId: "pong", userId: "ana", points: 100, mode: "increment" });
    await lb.submitScore({ gameId: "tetris", userId: "ana", points: 50, mode: "increment" });

    const down = await lb.submitScore({ gameId: "pong", userId: "ana", points: 30, mode: "set" });
    expect(down.score).toBe(30);
    expect(down.globalScore).toBe(80);

    const up = await lb.submitScore({ gameId: "pong", userId: "ana", points: 120, mode: "set" });
    expect(up.globalScore).toBe(170);
  });

  it("rejects a score that would exceed the board limit and leaves data unchanged", async () => {
    // The HTTP layer caps single events at 1,000,000; the service itself accepts up to MAX_POINTS.
    await lb.submitScore({ gameId: "pong", userId: "ana", points: MAX_POINTS, mode: "set" });
    expect((await lb.rank("pong", "ana"))?.score).toBe(MAX_POINTS);
    await expect(
      lb.submitScore({ gameId: "pong", userId: "ana", points: 1, mode: "increment" }),
    ).rejects.toBeInstanceOf(PointsLimitError);
    expect((await lb.rank("pong", "ana"))?.score).toBe(MAX_POINTS);
    expect((await lb.rank("global", "ana"))?.score).toBe(MAX_POINTS);
  });
});

describe("ties", () => {
  it("ranks the player who reached the score first higher", async () => {
    await lb.submitScore({ gameId: "pong", userId: "zed", points: 50, mode: "set" });
    clock.advance(2000);
    await lb.submitScore({ gameId: "pong", userId: "amy", points: 50, mode: "set" });

    const top = await lb.top("pong", 10);
    expect(top.map((e) => e.userId)).toEqual(["zed", "amy"]);
    expect(top.map((e) => e.score)).toEqual([50, 50]);
  });

  it("a player who catches up later still ranks below the earlier one", async () => {
    await lb.submitScore({ gameId: "pong", userId: "amy", points: 40, mode: "increment" });
    await lb.submitScore({ gameId: "pong", userId: "zed", points: 50, mode: "increment" });
    clock.advance(5000);
    await lb.submitScore({ gameId: "pong", userId: "amy", points: 10, mode: "increment" });

    expect((await lb.rank("pong", "zed"))?.rank).toBe(1);
    expect((await lb.rank("pong", "amy"))?.rank).toBe(2);
  });

  it("re-setting the same score keeps the original tie priority", async () => {
    await lb.submitScore({ gameId: "pong", userId: "zed", points: 50, mode: "set" });
    clock.advance(1000);
    await lb.submitScore({ gameId: "pong", userId: "amy", points: 50, mode: "set" });
    clock.advance(1000);
    await lb.submitScore({ gameId: "pong", userId: "zed", points: 50, mode: "set" });

    expect((await lb.rank("pong", "zed"))?.rank).toBe(1);
  });
});

describe("rank and top", () => {
  it("returns 1-based ranks, scores and player count", async () => {
    for (const [userId, points] of [["a", 30], ["b", 10], ["c", 20]] as const) {
      await lb.submitScore({ gameId: "pong", userId, points, mode: "set" });
    }
    expect(await lb.rank("pong", "a")).toEqual({
      board: "pong", userId: "a", rank: 1, score: 30, totalPlayers: 3,
    });
    expect((await lb.rank("pong", "b"))?.rank).toBe(3);
    expect(await lb.top("pong", 2)).toEqual([
      { rank: 1, userId: "a", score: 30 },
      { rank: 2, userId: "c", score: 20 },
    ]);
  });

  it("returns null for an unknown player and [] for an empty board", async () => {
    expect(await lb.rank("pong", "nobody")).toBeNull();
    expect(await lb.top("empty-game", 10)).toEqual([]);
  });

  it("submitScore reports the new game and global rank", async () => {
    await lb.submitScore({ gameId: "pong", userId: "a", points: 30, mode: "set" });
    const r = await lb.submitScore({ gameId: "pong", userId: "b", points: 40, mode: "set" });
    expect(r).toMatchObject({ rank: 1, globalRank: 1, score: 40, globalScore: 40 });
    expect((await lb.rank("pong", "a"))?.rank).toBe(2);
  });
});

describe("batch", () => {
  it("applies 1,000 events in order with correct totals", async () => {
    const events = Array.from({ length: 1000 }, (_, i) => ({
      gameId: `g${i % 3}`,
      userId: `u${i % 10}`,
      points: 1,
      mode: "increment" as const,
    }));
    const result = await lb.submitBatch(events);
    expect(result).toEqual({ accepted: 1000, rejected: [] });

    const global = await lb.top("global", 100);
    expect(global).toHaveLength(10);
    expect(global.reduce((sum, e) => sum + e.score, 0)).toBe(1000);
    expect((await lb.rank("global", "u0"))?.score).toBe(100);
  });

  it("respects order for set then increment within one batch", async () => {
    await lb.submitBatch([
      { gameId: "pong", userId: "ana", points: 100, mode: "set" },
      { gameId: "pong", userId: "ana", points: 5, mode: "increment" },
      { gameId: "pong", userId: "ana", points: 10, mode: "set" },
    ]);
    expect((await lb.rank("pong", "ana"))?.score).toBe(10);
    expect((await lb.rank("global", "ana"))?.score).toBe(10);
  });

  it("reports rejected events by index and still applies the rest", async () => {
    await lb.submitScore({ gameId: "pong", userId: "max", points: MAX_POINTS, mode: "set" });
    const result = await lb.submitBatch([
      { gameId: "pong", userId: "ana", points: 1, mode: "increment" },
      { gameId: "pong", userId: "max", points: 1, mode: "increment" },
      { gameId: "pong", userId: "bob", points: 2, mode: "increment" },
    ]);
    expect(result.accepted).toBe(2);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]?.index).toBe(1);
    expect(result.rejected[0]?.error).toMatch(/points limit/);
  });
});
