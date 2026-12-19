# Arcade Board

A real-time leaderboard service. Games send score updates to an HTTP API, Redis sorted sets keep the rankings, and Postgres stores snapshots.

> Work in progress. Milestone 1 (core API) is done. The full README comes in Milestone 4.

## Run locally

```bash
docker compose up --build
```

This starts Redis (AOF on), Postgres, and the API on http://localhost:3000. The API applies migrations at startup.

Without Docker for the API (Redis and Postgres still have to be running):

```bash
cp .env.example .env   # optional; the defaults match docker compose
npm install
npm run db:migrate
npm run dev
```

## Tests

```bash
npm test          # needs Redis on localhost:6379 (uses database 15)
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
| GET | `/health` | 200 if Redis and Postgres are reachable, otherwise 503 |

```bash
curl -X POST localhost:3000/scores -H 'content-type: application/json' \
  -d '{"gameId":"pong","userId":"alice","points":120}'
curl 'localhost:3000/leaderboard/global?top=10'
curl localhost:3000/rank/pong/alice
```

Ranks are 1-based. Errors look like `{ "error": { "code", "message", "details?" } }`. See `docs/decisions.md` for the scoring and tie rules.
