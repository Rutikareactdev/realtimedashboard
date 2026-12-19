import { Redis } from "ioredis";
import { LeaderboardService } from "../src/leaderboard/service.js";
import { createApp } from "../src/http/app.js";

/** Tests use database 15 by default so they never touch dev data. */
export const TEST_REDIS_URL =
  process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15";

export function createTestRedis(): Redis {
  return new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: 1 });
}

/** A clock the test can move forward, in milliseconds. */
export function fakeClock(startMs = Date.UTC(2026, 11, 19, 12, 0, 0)) {
  let now = startMs;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

export function buildTestApp(redis: Redis, clock = fakeClock()) {
  const service = new LeaderboardService(redis, clock.now);
  const app = createApp({
    service,
    checkRedis: async () => (await redis.ping()) === "PONG",
    checkDb: async () => true,
  });
  return { app, service, clock };
}

export function jsonRequest(path: string, body: unknown, method = "POST") {
  return new Request(`http://test${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://arcade:arcade@localhost:5432/arcade_test";

/** Polls until `check` returns true or the timeout passes. */
export async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}
