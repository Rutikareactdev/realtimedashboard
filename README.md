# Arcade Board

A real-time leaderboard service with a live demo page. Games send scores to an HTTP API; Redis sorted sets keep the rankings; every open browser sees rank changes over WebSockets; Postgres keeps a snapshot every 60 seconds so the boards survive a Redis restart.

**Live demo:** _not deployed yet. Add the URL here after the first deploy ([docs/deploy.md](docs/deploy.md))._

![Arcade Board demo page: the all-games top 10 after a short simulation](docs/screenshot.png)

<sub>Screenshot from a local run. It shows fallback system fonts because the capture machine had no internet; the real page loads Bungee and Archivo from Google Fonts.</sub>

## Architecture

```mermaid
flowchart LR
  game[Games / curl] -->|POST /scores, /scores/batch| api
  browser[Browser demo page] -->|GET leaderboards, rank| api
  browser <-->|WebSocket /ws| hub

  subgraph api_instance[API instance - Node 22, Hono]
    api[HTTP routes + Zod] --> svc[Leaderboard service]
    hub[WebSocket hub]
    snap[Snapshot job every 60s]
  end

  svc -->|Lua script: game + global board, atomic| redis[(Redis<br/>sorted sets, AOF)]
  svc -->|PUBLISH lb:events| redis
  redis -->|SUBSCRIBE lb:events| hub
  snap -->|SET NX EX lock, read boards| redis
  snap -->|INSERT snapshot| pg[(Postgres<br/>leaderboard_snapshots)]
  pg -.->|restore on startup if Redis is empty| redis
```

- **Scoring.** One Lua script updates a player's game board and the global board atomically (`set` or `increment`; global = sum across games) and returns old and new ranks.
- **Ties.** The player who reached a score first ranks higher. The sorted-set score packs points and a timestamp into one exact double.
- **Live updates.** Each request publishes one message on Redis pub/sub. Every API instance subscribes and forwards matching changes to its own WebSocket clients, plus a fresh top 10 at most every 250 ms. This works with any number of instances.
- **Durability.** Redis runs with AOF. A snapshot job (one instance at a time via a Redis lock) saves every board to Postgres each minute. On startup, if Redis has no boards, the newest snapshot is loaded back.
- **One deployable.** The API also serves the built React app.

Design decisions and trade-offs are in [docs/decisions.md](docs/decisions.md).

## API

| Method | Path | Notes |
|---|---|---|
| POST | `/scores` | `{ gameId, userId, points, mode? }`. `mode` is `increment` (default) or `set`. Returns new score and rank on the game and global boards. |
| POST | `/scores/batch` | `{ events: [...] }`, 1–1,000 events. Invalid input rejects the whole batch; returns `{ accepted, rejected: [{index, error}] }`. |
| GET | `/leaderboard/global?top=10` | `top` is 1–100, default 10. |
| GET | `/leaderboard/:gameId?top=10` | |
| GET | `/rank/:gameId/:userId` | Rank, score and player count. Use `global` as the gameId for the global board. |
| GET | `/games` | Game ids that have scores. |
| GET | `/health` | `{ status, redis, postgres }`: 200 when both are reachable, otherwise 503. |
| WS | `/ws?board=global` | Server sends `top` and `changes` messages. Send `{"type":"subscribe","board":"pong"}` to switch boards. |

Rules: points are integers from 0 to 1,000,000 per event; ids are 1–64 characters of `A–Z a–z 0–9 _ . : -`; ranks are 1-based. Errors look like `{ "error": { "code", "message", "details?" } }` with codes `VALIDATION_ERROR`, `INVALID_JSON` (400), `NOT_FOUND` (404), `POINTS_LIMIT` (422) and `INTERNAL_ERROR` (500).

```bash
curl -X POST localhost:3000/scores -H 'content-type: application/json' \
  -d '{"gameId":"pong","userId":"alice","points":120}'
curl 'localhost:3000/leaderboard/global?top=10'
curl localhost:3000/rank/pong/alice
```

## Run locally

**Everything in Docker:**

```bash
docker compose up --build
```

Open http://localhost:3000 and press **Simulate players**. Compose starts Redis (AOF on), Postgres 16 and the production app image; the app applies migrations at startup.

**With hot reload** (databases in Docker, app on your machine):

```bash
docker compose up -d redis postgres
npm install
npm run start:dev     # API on :3000 (tsx)
npm run dev:web       # page on :5173, proxies API and WebSocket calls to :3000
```

**Tests** need Redis on `localhost:6379` (they use database 15) and a Postgres database called `arcade_test`:

```bash
docker compose exec postgres createdb -U arcade arcade_test
npm test
npm run typecheck
```

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port (Railway sets this) |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection |
| `DATABASE_URL` | `postgres://arcade:arcade@localhost:5432/arcade` | Postgres connection |
| `SNAPSHOT_INTERVAL_MS` | `60000` | How often to save boards to Postgres |
| `RUN_MIGRATIONS` | `true` | Apply migrations at startup |
| `WEB_DIST` | `web/dist` | Built React app to serve |
| `TEST_REDIS_URL` | `redis://localhost:6379/15` | Tests only |
| `TEST_DATABASE_URL` | `postgres://arcade:arcade@localhost:5432/arcade_test` | Tests only |

`.env.example` has the same list. Never commit a real `.env`.

## Deploy

Railway, with Postgres and Redis services and the app built from the Dockerfile. Step-by-step instructions, including the GitHub secrets to add: [docs/deploy.md](docs/deploy.md).

## CI/CD

- **`ci.yml`** runs on every push and pull request: install, typecheck (API and web), tests against real Redis 7 and Postgres 16 service containers, the production build, a Docker image build (with layer caching), and a smoke test that starts the image and checks `/health`, a score write, a rank read and the web page.
- **`deploy.yml`** runs when CI finishes on `main`. If CI passed, it deploys that exact commit to Railway with `railway up --ci`, then polls `/health` on the live URL. It can also be started by hand from the Actions tab. Until the `RAILWAY_TOKEN` secret and `RAILWAY_SERVICE` variable exist, it skips with a warning instead of failing.
- **Image:** multi-stage `node:22-alpine`. The build stage compiles the API with `tsc` and builds the web app with Vite; the runtime stage has only production dependencies, runs as the `node` user, and starts with `node dist/server.js`.

## Load test

Run locally against the production build on a 2-vCPU sandbox, with the load generator, API, Redis and Postgres all on the same machine. 50 connections, 15 s per scenario, 10,000 seeded players. Details and method: [docs/loadtest.md](docs/loadtest.md).

| Scenario | Requests/s | p50 ms | p95 ms |
|---|---:|---:|---:|
| GET /leaderboard/global?top=10 | 17,138 | 2.6 | 5.3 |
| GET /rank/:gameId/:userId | 15,856 | 2.7 | 6.1 |
| POST /scores | 10,965 | 4.1 | 7.5 |
| POST /scores/batch (100 events) | 340 (33,987 events/s) | 149.1 | 193.2 |

0 errors and 0 non-2xx responses across 665,114 requests.

## Project layout

```
src/            API: config, Hono routes, leaderboard service + Lua, WebSocket hub, snapshots, Drizzle
web/            React + Vite + Tailwind demo page
drizzle/        SQL migrations
test/           Vitest: encoding, scoring, ties, rank, batch, HTTP, events, hub, WebSocket, snapshots, migrations
loadtest/       autocannon script
docs/           decisions, deploy guide, load-test results
.github/        CI and deploy workflows
```

## Known limitations

- **Tie timing is to the second.** Two players reaching the same score within the same second are ordered by Redis's member order instead.
- **Score ceiling.** A player can hold up to 33,554,431 points on any one board, and the tie clock lasts until mid-2034. Both come from packing points and time into one double.
- **Batches aren't all-or-nothing** once validated: each event is atomic, and a rare per-event failure (points limit) is reported by index.
- **Snapshots copy whole boards** into one JSON row. That's fine at demo scale; large boards would want per-board or streamed snapshots.
- **Restore runs only at startup.** If Redis is flushed while the app is running, the boards stay empty until the next restart. Empty Redis is never snapshotted, so the last good snapshot is kept.
- **Snapshot lock is per interval.** Two instances whose timers fall within the same 2-second edge of a window could both write a snapshot. That's harmless.
- **No auth or rate limiting.** Anyone with the URL can submit scores. This was out of scope for this version.
- **One WebSocket board per connection**, and each instance re-reads the top 10 for changed boards every 250 ms.

## Resume bullets

- Built a real-time leaderboard service in TypeScript (Node 22, Hono, Redis sorted sets, Postgres/Drizzle, React) with set/increment scoring, first-to-reach tie-breaking, and atomic per-event updates to game and global boards via a Redis Lua script.
- Streamed live rank changes to browsers over WebSockets through Redis pub/sub, and verified that an update written to one API instance reached a client connected to a second instance.
- Added durability with 60-second Postgres snapshots guarded by a Redis `SET NX EX` lock, plus automatic restore at startup; verified that flushing Redis and restarting restored all 4 boards and 113 entries unchanged, tie order included.
- Wrote 44 Vitest tests against real Redis and Postgres (scoring, ties, batches, validation, pub/sub, WebSocket end to end, snapshot locking, restore, concurrent migrations), run in GitHub Actions with service containers.
- Load-tested the production build with autocannon on a 2-vCPU machine: about 17,100 leaderboard reads/s (p95 5.3 ms), 15,900 rank lookups/s (p95 6.1 ms) and 11,000 single score writes/s (p95 7.5 ms), with 0 errors in 665,114 requests.
- Packaged the app as a multi-stage `node:22-alpine` image and set up GitHub Actions CI (typecheck, tests, image build and smoke test) with automatic Railway deploys after CI passes on `main`.
