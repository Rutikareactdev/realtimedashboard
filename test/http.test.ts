import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, createTestRedis, jsonRequest } from "./helpers.js";

const redis = createTestRedis();
let app: ReturnType<typeof buildTestApp>["app"];

beforeEach(async () => {
  await redis.flushdb();
  app = buildTestApp(redis).app;
});

afterAll(async () => {
  await redis.flushdb();
  await redis.quit();
});

describe("POST /scores", () => {
  it("accepts a valid event and defaults mode to increment", async () => {
    await app.request(jsonRequest("/scores", { gameId: "pong", userId: "ana", points: 10 }));
    const res = await app.request(jsonRequest("/scores", { gameId: "pong", userId: "ana", points: 5 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      gameId: "pong", userId: "ana", score: 15, rank: 1, globalScore: 15, globalRank: 1,
    });
  });

  it("returns 400 with field details for invalid input", async () => {
    const res = await app.request(
      jsonRequest("/scores", { gameId: "pong", userId: "", points: -1, mode: "double" }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; details: { path: string }[] } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect([...new Set(body.error.details.map((d) => d.path))].sort()).toEqual(["mode", "points", "userId"]);
  });

  it("rejects non-integer points, over-cap points and the reserved gameId", async () => {
    for (const body of [
      { gameId: "pong", userId: "a", points: 1.5 },
      { gameId: "pong", userId: "a", points: 1_000_001 },
      { gameId: "global", userId: "a", points: 1 },
    ]) {
      expect((await app.request(jsonRequest("/scores", body))).status).toBe(400);
    }
  });

  it("returns 400 INVALID_JSON for a malformed body", async () => {
    const res = await app.request(jsonRequest("/scores", "{not json"));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("INVALID_JSON");
  });
});

describe("POST /scores/batch", () => {
  it("accepts up to 1,000 events", async () => {
    const events = Array.from({ length: 1000 }, (_, i) => ({
      gameId: "pong", userId: `u${i % 50}`, points: 2,
    }));
    const res = await app.request(jsonRequest("/scores/batch", { events }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1000, rejected: [] });
  });

  it("rejects 1,001 events and an empty batch", async () => {
    const events = Array.from({ length: 1001 }, () => ({ gameId: "pong", userId: "a", points: 1 }));
    expect((await app.request(jsonRequest("/scores/batch", { events }))).status).toBe(400);
    expect((await app.request(jsonRequest("/scores/batch", { events: [] }))).status).toBe(400);
  });

  it("rejects the whole batch if any event is invalid, applying nothing", async () => {
    const res = await app.request(jsonRequest("/scores/batch", {
      events: [{ gameId: "pong", userId: "a", points: 1 }, { gameId: "pong", userId: "b" }],
    }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { details: { path: string }[] } };
    expect(body.error.details[0]?.path).toBe("events.1.points");
    expect(await redis.exists("lb:game:pong")).toBe(0);
  });
});

describe("GET leaderboards and rank", () => {
  beforeEach(async () => {
    await app.request(jsonRequest("/scores/batch", {
      events: [
        { gameId: "pong", userId: "a", points: 30 },
        { gameId: "pong", userId: "b", points: 10 },
        { gameId: "tetris", userId: "b", points: 50 },
      ],
    }));
  });

  it("GET /leaderboard/global sums across games", async () => {
    const res = await app.request("/leaderboard/global?top=10");
    expect(await res.json()).toEqual({
      board: "global", top: 10,
      entries: [{ rank: 1, userId: "b", score: 60 }, { rank: 2, userId: "a", score: 30 }],
    });
  });

  it("GET /leaderboard/:gameId defaults to top 10 and validates top", async () => {
    const res = await app.request("/leaderboard/pong");
    expect(((await res.json()) as { top: number; entries: unknown[] })).toMatchObject({
      top: 10, entries: [{ rank: 1, userId: "a", score: 30 }, { rank: 2, userId: "b", score: 10 }],
    });
    expect((await app.request("/leaderboard/pong?top=0")).status).toBe(400);
    expect((await app.request("/leaderboard/pong?top=101")).status).toBe(400);
    expect((await app.request("/leaderboard/pong?top=abc")).status).toBe(400);
  });

  it("GET /rank/:gameId/:userId returns rank, and works for global", async () => {
    expect(await (await app.request("/rank/pong/b")).json()).toEqual({
      board: "pong", userId: "b", rank: 2, score: 10, totalPlayers: 2,
    });
    expect(await (await app.request("/rank/global/b")).json()).toMatchObject({ rank: 1, score: 60 });
  });

  it("GET /rank returns 404 for an unknown player", async () => {
    const res = await app.request("/rank/pong/nobody");
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("NOT_FOUND");
  });
});

describe("GET /health", () => {
  it("reports both dependencies", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", redis: true, postgres: true });
  });
});
