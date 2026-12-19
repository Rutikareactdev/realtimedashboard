import { serve } from "@hono/node-server";
import { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrations.js";
import { createApp } from "./http/app.js";
import { registerStatic } from "./http/static.js";
import { LeaderboardService } from "./leaderboard/service.js";
import { LeaderboardHub } from "./realtime/hub.js";
import { registerWebSocket } from "./realtime/wsRoute.js";
import { restoreIfEmpty, startSnapshotJob } from "./snapshots/snapshots.js";

const config = loadConfig();
// family: 0 lets ioredis resolve IPv6 too, which Railway's private network needs.
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2, family: 0 });
// Pub/sub needs its own connection: a subscribed client can't run other commands.
const subscriber = redis.duplicate();
const { db, pool } = createDb(config.DATABASE_URL);
const service = new LeaderboardService(redis);

if (config.RUN_MIGRATIONS) {
  await runMigrations(pool);
  console.log("migrations up to date");
}

const restore = await restoreIfEmpty(redis, db);
console.log(
  restore.status === "restored"
    ? `restored snapshot ${restore.snapshotId}: ${restore.boardCount} boards, ${restore.memberCount} entries`
    : `restore skipped: ${restore.reason}`,
);

const app = createApp({
  service,
  checkRedis: async () => (await redis.ping()) === "PONG",
  checkDb: async () => {
    await db.execute(sql`select 1`);
    return true;
  },
});

const hub = new LeaderboardHub(subscriber, service);
await hub.start();
const injectWebSocket = registerWebSocket(app, hub);
const servingWeb = registerStatic(app, config.WEB_DIST);
const stopSnapshots = startSnapshotJob(redis, db, config.SNAPSHOT_INTERVAL_MS);

const server = serve({ fetch: app.fetch, port: config.PORT }, (info) => {
  console.log(`arcade-board listening on http://localhost:${info.port}`);
  console.log(servingWeb ? `serving web app from ${config.WEB_DIST}` : "web app not built; API only");
  console.log(`snapshots every ${config.SNAPSHOT_INTERVAL_MS / 1000}s`);
});
injectWebSocket(server);

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  stopSnapshots();
  await hub.stop();
  server.close();
  await Promise.allSettled([redis.quit(), subscriber.quit(), pool.end()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
