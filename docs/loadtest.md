# Load test

Script: [`loadtest/run.mjs`](../loadtest/run.mjs) (autocannon). It seeds 10,000 players across 5 games (20,000 score events), then runs each scenario for 15 seconds with 50 connections. Every response's latency is recorded and p50, p95 and p99 are computed from that full list; requests per second is responses divided by the run's duration.

```bash
npm run loadtest -- http://localhost:3000 15 50   # baseUrl, seconds per scenario, connections
```

## Results

Run on 2026-12-19 at 06:59 UTC against the **production build** (`node dist/server.js`, compiled with `tsc`). It ran **locally**, not on the live deployment:

- Machine: cloud dev sandbox with 2 vCPUs (Intel Xeon @ 2.10 GHz) and 7.8 GB RAM
- Node 22.23.5, Redis 7.0.15 and PostgreSQL 16, all on the same machine
- The load generator shared those 2 CPUs with the API and Redis
- No network hop

| Scenario | Requests/s | p50 ms | p95 ms | p99 ms | Errors | Non-2xx |
|---|---:|---:|---:|---:|---:|---:|
| GET /leaderboard/global?top=10 | 17,138 | 2.6 | 5.3 | 7.9 | 0 | 0 |
| GET /rank/:gameId/:userId | 15,856 | 2.7 | 6.1 | 8.2 | 0 | 0 |
| POST /scores | 10,965 | 4.1 | 7.5 | 11.6 | 0 | 0 |
| POST /scores/batch (100 events) | 340 (33,987 events/s) | 149.1 | 193.2 | 242.9 | 0 | 0 |

Total: 665,114 requests, 0 errors, 0 non-2xx responses.

## Reading the numbers

- These are single-instance numbers on a small, shared machine. They show the relative cost of each endpoint more than absolute capacity; a live deployment adds network latency and runs on different hardware.
- Each `POST /scores` runs one Lua script (both boards, atomically), two rank reads and one pub/sub publish.
- A 100-event batch is one pipeline of 100 scripts plus one publish of 200 changes. It moves about 3x more events per second than single writes, at the cost of higher per-request latency.
- WebSocket fan-out was not part of this test.
- An earlier run had a bug in the rank scenario (80% of lookups asked for a game the player never played and correctly got 404). It was fixed and everything was re-run; only the clean run is reported.
