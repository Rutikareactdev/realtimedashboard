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
