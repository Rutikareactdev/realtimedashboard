// Load test for Arcade Board. Usage:
//   node loadtest/run.mjs [baseUrl] [secondsPerScenario] [connections]
// Seeds players, then runs each scenario and prints requests/s and latency
// percentiles computed from every response's measured time.
import autocannon from "autocannon";

const BASE = process.argv[2] ?? "http://localhost:3000";
const SECONDS = Number(process.argv[3] ?? 15);
const CONNECTIONS = Number(process.argv[4] ?? 50);
const PLAYERS = 10_000;
const GAMES = ["pong", "snake", "tetris", "galaga", "dig"];

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const player = () => `lt-${Math.floor(Math.random() * PLAYERS)}`;
const event = () => ({ gameId: pick(GAMES), userId: player(), points: 1 + Math.floor(Math.random() * 100) });
const json = { "content-type": "application/json" };

async function seed() {
  for (let i = 0; i < PLAYERS * 2; i += 1000) {
    const events = Array.from({ length: 1000 }, (_, j) => ({
      gameId: GAMES[(i + j) % GAMES.length],
      userId: `lt-${(i + j) % PLAYERS}`,
      points: 1 + Math.floor(Math.random() * 1000),
    }));
    const res = await fetch(`${BASE}/scores/batch`, { method: "POST", headers: json, body: JSON.stringify({ events }) });
    if (!res.ok) throw new Error(`seed failed: HTTP ${res.status}`);
  }
}

const scenarios = [
  { name: "GET /leaderboard/global?top=10", request: () => ({ method: "GET", path: "/leaderboard/global?top=10" }) },
  {
    name: "GET /rank/:gameId/:userId",
    // Seeding puts player n in game n % GAMES.length, so every lookup hits.
    request: () => {
      const n = Math.floor(Math.random() * PLAYERS);
      return { method: "GET", path: `/rank/${GAMES[n % GAMES.length]}/lt-${n}` };
    },
  },
  { name: "POST /scores", request: () => ({ method: "POST", path: "/scores", headers: json, body: JSON.stringify(event()) }) },
  {
    name: "POST /scores/batch (100 events)",
    eventsPerRequest: 100,
    request: () => ({
      method: "POST", path: "/scores/batch", headers: json,
      body: JSON.stringify({ events: Array.from({ length: 100 }, event) }),
    }),
  },
];

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];

async function run(scenario) {
  const latencies = [];
  let non2xx = 0;
  const instance = autocannon({
    url: BASE,
    connections: CONNECTIONS,
    duration: SECONDS,
    requests: [{ setupRequest: (req) => ({ ...req, ...scenario.request() }) }],
  });
  instance.on("response", (_client, status, _bytes, ms) => {
    latencies.push(ms);
    if (status < 200 || status >= 300) non2xx++;
  });
  const result = await instance;
  latencies.sort((a, b) => a - b);
  const rps = latencies.length / result.duration;
  return {
    scenario: scenario.name,
    requests: latencies.length,
    rps: Math.round(rps),
    eventsPerSec: scenario.eventsPerRequest ? Math.round(rps * scenario.eventsPerRequest) : undefined,
    p50: percentile(latencies, 50).toFixed(1),
    p95: percentile(latencies, 95).toFixed(1),
    p99: percentile(latencies, 99).toFixed(1),
    errors: result.errors + result.timeouts,
    non2xx,
  };
}

console.log(`target ${BASE}, ${CONNECTIONS} connections, ${SECONDS}s per scenario`);
console.log(`seeding ${PLAYERS.toLocaleString()} players across ${GAMES.length} games...`);
await seed();
const rows = [];
for (const s of scenarios) {
  const row = await run(s);
  rows.push(row);
  console.log(JSON.stringify(row));
}
console.log("\n| Scenario | Requests/s | p50 ms | p95 ms | p99 ms | Errors | Non-2xx |");
console.log("|---|---:|---:|---:|---:|---:|---:|");
for (const r of rows) {
  const rps = r.eventsPerSec ? `${r.rps.toLocaleString()} (${r.eventsPerSec.toLocaleString()} events/s)` : r.rps.toLocaleString();
  console.log(`| ${r.scenario} | ${rps} | ${r.p50} | ${r.p95} | ${r.p99} | ${r.errors} | ${r.non2xx} |`);
}
