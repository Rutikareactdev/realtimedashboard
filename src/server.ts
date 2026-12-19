import { serve } from "@hono/node-server";
import { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { createApp } from "./http/app.js";
import { LeaderboardService } from "./leaderboard/service.js";

const config = loadConfig();
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2 });
const { db, pool } = createDb(config.DATABASE_URL);

const app = createApp({
  service: new LeaderboardService(redis),
  checkRedis: async () => (await redis.ping()) === "PONG",
  checkDb: async () => {
    await db.execute(sql`select 1`);
    return true;
  },
});

const server = serve({ fetch: app.fetch, port: config.PORT }, (info) => {
  console.log(`arcade-board listening on http://localhost:${info.port}`);
});

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close();
  await Promise.allSettled([redis.quit(), pool.end()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
