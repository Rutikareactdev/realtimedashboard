# Arcade Board

A real-time leaderboard service. Games send score updates to an HTTP API, Redis sorted sets keep the rankings, and Postgres stores snapshots.

> Work in progress. Milestones 1 (core API) and 2 (live updates, snapshots, demo page) are done. The full README comes in Milestone 4.

## Run locally

```bash
docker compose up --build
```

This starts Redis (AOF on), Postgres, and the API on http://localhost:3000. The API applies migrations at startup, restores the latest snapshot if Redis is empty, and serves the demo page at http://localhost:3000. Press **Simulate players** to watch the board move.

Without Docker for the API (Redis and Postgres still have to be running):

```bash
cp .env.example .env   # optional; the defaults match docker compose
npm install
npm run db:migrate
npm run build:web     # or: npm run dev:web for the Vite dev server on :5173
npm run dev
```

## Tests

```bash
npm test          # needs Redis (database 15) and a Postgres database named arcade_test
npm run typecheck
```

## API

| Method | Path | Notes |
|---|---|---|
| POST | `/scores` | `{ gameId, userId, points, mode? }`; `mode` is `increment` (default) or `set` |
| POST | `/scores/batch` | `{ events: [...] }`, 1–1,000 events |
| GET | `/leaderboard/global?top=10` | `top` 1–100, default 10 |
| GET | `/leaderboard/:gameId?top=10` | |
| GET | `/rank/:gameId/:userId` | use `global` as the gameId for the global board |
| GET | `/games` | game ids that have scores |
| GET | `/health` | 200 if Redis and Postgres are reachable, otherwise 503 |
| WS | `/ws?board=global` | live `top` and `changes` messages; send `{"type":"subscribe","board":"pong"}` to switch |

Every 60 seconds the boards are saved to the `leaderboard_snapshots` table in Postgres.

```bash
curl -X POST localhost:3000/scores -H 'content-type: application/json' \
  -d '{"gameId":"pong","userId":"alice","points":120}'
curl 'localhost:3000/leaderboard/global?top=10'
curl localhost:3000/rank/pong/alice
```

Ranks are 1-based. Errors look like `{ "error": { "code", "message", "details?" } }`. See `docs/decisions.md` for the scoring and tie rules.
