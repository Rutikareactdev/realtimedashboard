# Decisions

Short notes on choices made while building. Newest at the bottom of each milestone.

## Milestone 1

- **Global score rule.** Global = sum of a player's scores across all games. `increment` adds the event's points to both the game board and the global board; `set` replaces the game score and moves the global score by the difference (new − old).
- **Ties: first to reach a score ranks higher.** Each sorted-set score packs two integers: `points * 2^28 + (2^28 − 1 − secondsSince 2026-01-01)`. An earlier time gives a bigger tie value, so it sorts higher. All values stay below 2^53, so doubles hold them exactly. The timestamp updates only when a player's points change, so re-sending the same `set` keeps their priority. Two players reaching the same score in the same second fall back to Redis's member order.
- **Limits that follow from the encoding.** A board holds at most 33,554,431 points per player (2^25 − 1), and the tie clock runs until mid-2034. A single event is capped at 1,000,000 points. An event that would push a board past the cap gets 422 `POINTS_LIMIT`, and nothing is written.
- **Lua instead of ZINCRBY.** The spec suggests ZINCRBY, but the packed score has to be read, changed and re-written with a new timestamp. One Lua script does that for both boards atomically, so the game and global boards can't drift apart.
- **Batch semantics.** The whole batch is validated first: one invalid event means 400 and nothing is applied. Valid events then run in order in one pipeline. Each event is atomic; the batch as a whole is not. Per-event failures (only `POINTS_LIMIT` today) come back as `rejected: [{index, error}]`.
- **`global` is a reserved board name.** `gameId` can't be `global`, so `GET /rank/global/:userId` reads the global board with no extra route.
- **Ids.** `gameId` and `userId` are 1–64 characters from `[A-Za-z0-9_.:-]`, which keeps Redis keys predictable.
- **Error shape.** Every error is `{ "error": { "code", "message", "details?" } }`. Codes: `VALIDATION_ERROR` (400), `INVALID_JSON` (400), `NOT_FOUND` (404), `POINTS_LIMIT` (422), `INTERNAL_ERROR` (500).
- **Snapshot table.** One row per snapshot, with every board stored as `[userId, encodedScore]` pairs in a `jsonb` column, so a restore is a plain ZADD that keeps tie order.
- **Tests run against a real Redis** (database 15), not a mock, because the Lua script and sorted-set ordering are what we need to verify. The health check's Postgres probe is stubbed in the HTTP tests.
- **Milestone 1 Dockerfile runs TypeScript with `tsx`.** Milestone 3 replaces it with the multi-stage `tsc` build.

## Milestone 2

- **Hono 4, not 5.** `@hono/node-ws` (the WebSocket adapter the spec names) only supports Hono 4, so Hono is pinned to `^4`.
- **Rank-change events.** The score script also returns each player's old and new rank on both boards. Every API request publishes one message on Redis channel `lb:events` (`{ changes: [{ board, userId, score, rank, previousRank }], at }`), so a 1,000-event batch is one publish, not 2,000.
- **WebSocket hub per instance.** Each API instance has its own Redis subscriber connection and forwards changes to its own clients, so any number of instances stay in sync. Verified with two instances: a score posted to one reached a socket on the other.
- **What clients receive.** `changes` messages are forwarded immediately. A fresh `top` list for each changed board is re-read and pushed at most every 250 ms per instance, so a burst of updates costs one ZREVRANGE per board instead of one per event.
- **Protocol.** Connect to `/ws?board=global` (or a gameId), or send `{"type":"subscribe","board":"…"}` to switch. One board per socket.
- **Snapshot lock.** `SET lb:lock:snapshot <id> NX EX (interval − 2s)` and the lock is left to expire, not released. Across instances that means at most one snapshot per interval, not one at a time back to back. Two instances whose timers land within the last 2 seconds of a window could both snapshot; that's harmless (two rows).
- **Empty Redis is never snapshotted**, so a flushed Redis can't overwrite the last good snapshot before the restart that restores it.
- **Restore** runs once at startup, before the server listens, and only when there are no `lb:global` / `lb:game:*` keys. It loads the newest row with ZADD in chunks of 500 and rebuilds the `lb:games` set. Scores are stored encoded, so tie order survives the round trip.
- **Snapshots store whole boards.** Simple and fine at demo scale; a very large board would want streaming or per-board rows.
- **`GET /games`** lists games from a Redis set that the score script maintains, so the page can build its tabs.
- **Simulator runs in the browser.** "Simulate players" sends 8 random scores every 250 ms to the real `POST /scores/batch`, so the demo uses the same path a game would.
- **Stats line.** "Updates per second" counts rank changes received on the current board over the last second. "Last query" is the round-trip time of the latest REST read (the games list, polled every 5 s, or a player search).
- **One deployable.** The API serves `web/dist` when it exists. Browser navigations to unknown paths get `index.html`; API clients still get JSON 404s.

## Milestone 3

- **Migrations run at app startup** (`RUN_MIGRATIONS=true`) under `pg_advisory_lock`, so the image can start with exactly `node dist/server.js` and several replicas can boot together. Tested with three concurrent migrators on an empty database.
- **Runtime image** keeps only production dependencies (`npm prune --omit=dev`), runs as the `node` user, and has a `wget`-based `HEALTHCHECK` on `/health`.
- **CI smoke-tests the built image** against the job's Redis and Postgres service containers. The dev sandbox can't pull images from Docker Hub, so this is where the Dockerfile is actually exercised.
- **Deploy via GitHub Actions + Railway CLI, not Railway's repo integration.** `deploy.yml` triggers on `workflow_run` of CI, deploys only when CI passed for a push to `main`, and uploads the exact commit CI tested (`head_sha`). It skips with a warning, rather than failing, until the Railway secret and variable exist.
- **`ioredis` uses `family: 0`** so hostnames resolve over IPv6 too, which Railway's private network needs.
- **Action versions** pinned to current major tags (checkout v7, setup-node v7, setup-buildx v4, build-push v7), checked against the action repos' tags.

## Milestone 4

- **Load test with autocannon**, with p50/p95/p99 computed from every recorded response time (autocannon's summary doesn't include p95). Run locally against the compiled build; where and how is recorded in `docs/loadtest.md`.
- **Live URL and live verification wait for the owner's Railway and GitHub accounts.** Everything up to that point is in `docs/deploy.md`.
