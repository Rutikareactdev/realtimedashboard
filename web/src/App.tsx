import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type RankResult } from "./api";
import { Board } from "./components/Board";
import { DEMO_GAMES, randomEvents } from "./simulator";
import { useLiveBoard, type ConnectionState } from "./useLiveBoard";

const SIM_INTERVAL_MS = 250;
const SIM_BATCH = 8;

export function App() {
  const [board, setBoard] = useState("global");
  const [games, setGames] = useState<string[]>([]);
  const [lastQueryMs, setLastQueryMs] = useState<number | null>(null);
  const live = useLiveBoard(board);

  // Discover games as they appear; also keeps the "last query" stat honest.
  useEffect(() => {
    const load = async () => {
      try {
        const res = await api.games();
        setGames(res.body.games);
        setLastQueryMs(res.ms);
      } catch {
        /* the connection indicator already shows offline */
      }
    };
    void load();
    const id = window.setInterval(load, 5000);
    return () => window.clearInterval(id);
  }, []);

  const tabs = ["global", ...new Set([...DEMO_GAMES.filter((g) => games.includes(g)), ...games])];

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-marquee text-4xl leading-none text-butter sm:text-6xl">Arcade Board</h1>
          <p className="mt-3 max-w-xl text-haze">
            A live leaderboard. Scores go into Redis sorted sets, and rank changes reach every open page over WebSockets.
          </p>
        </div>
        <Connection state={live.connection} />
      </header>

      <nav role="tablist" aria-label="Boards" className="mb-4 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={board === t}
            onClick={() => setBoard(t)}
            className={[
              "narrow rounded-sm px-4 py-2 text-lg font-semibold",
              board === t ? "bg-paper text-ink" : "bg-deep text-paper hover:bg-ink",
            ].join(" ")}
          >
            {t === "global" ? "All games" : t}
          </button>
        ))}
      </nav>

      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <div>
          <SearchHighlightBoard board={board} live={live} onQuery={setLastQueryMs} />
          <p className="narrow mt-3 flex flex-wrap gap-x-6 gap-y-1 text-haze">
            <span>
              Updates per second <span className="digits text-paper">{live.updatesPerSecond}</span>
            </span>
            <span>
              Last query{" "}
              <span className="digits text-paper">{lastQueryMs === null ? "–" : `${lastQueryMs} ms`}</span>
            </span>
          </p>
        </div>
        <aside className="order-first flex flex-col gap-6 lg:order-none">
          <Simulator />
        </aside>
      </div>
    </div>
  );
}

/** Board plus the player search, which highlights the found row. */
function SearchHighlightBoard({
  board,
  live,
  onQuery,
}: {
  board: string;
  live: ReturnType<typeof useLiveBoard>;
  onQuery: (ms: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<RankResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setResult(null);
    setNotice(null);
  }, [board]);

  const search = async (e: FormEvent) => {
    e.preventDefault();
    const userId = query.trim();
    if (!userId) return;
    const res = await api.rank(board, userId);
    onQuery(res.ms);
    if ("error" in res.body) {
      setResult(null);
      setNotice(
        res.status === 404
          ? `${userId} has no score on this board yet.`
          : "Player names use letters, digits and _ . : - only.",
      );
    } else {
      setResult(res.body);
      setNotice(null);
    }
  };

  const label = board === "global" ? "All games" : board;
  return (
    <>
      <form onSubmit={search} className="mb-4 flex gap-2" role="search">
        <label htmlFor="player" className="sr-only">Find a player on {label}</label>
        <input
          id="player"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Find a player on ${label}`}
          className="min-w-0 flex-1 rounded-sm border-2 border-ink bg-paper px-3 py-2 text-lg text-ink placeholder:text-ink/50"
          autoComplete="off"
        />
        <button className="narrow rounded-sm bg-ink px-4 py-2 text-lg font-semibold hover:bg-deep">Find</button>
      </form>
      {(result || notice) && (
        <p className="mb-4 text-lg" aria-live="polite">
          {result ? (
            <>
              <strong>{result.userId}</strong> is <span className="digits text-butter">#{result.rank}</span> of{" "}
              {result.totalPlayers.toLocaleString()} players with{" "}
              <span className="digits text-butter">{result.score.toLocaleString()}</span> points.
            </>
          ) : (
            notice
          )}
        </p>
      )}
      <Board entries={live.entries} climbed={live.climbed} highlight={result?.userId ?? null} boardLabel={label} />
    </>
  );
}

function Simulator() {
  const [running, setRunning] = useState(false);
  const [sent, setSent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(async () => {
      if (inFlight.current) return;
      inFlight.current = true;
      try {
        const res = await api.batch(randomEvents(SIM_BATCH));
        if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
        setSent((n) => n + res.body.accepted);
        setError(null);
      } catch (err) {
        setError(`Scores aren't getting through (${(err as Error).message}). Simulation paused.`);
        setRunning(false);
      } finally {
        inFlight.current = false;
      }
    }, SIM_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [running]);

  return (
    <section className="rounded-sm border-2 border-ink bg-deep p-5">
      <button
        onClick={() => setRunning((r) => !r)}
        aria-pressed={running}
        className={[
          "font-marquee w-full rounded-sm px-4 py-4 text-xl",
          running ? "bg-signal text-ink" : "bg-butter text-ink hover:brightness-105",
        ].join(" ")}
      >
        {running ? "Stop simulating" : "Simulate players"}
      </button>
      <p className="mt-4 text-haze">
        Sends {SIM_BATCH} random scores every {SIM_INTERVAL_MS} ms across pong, snake and tetris.
      </p>
      <p className="mt-2">
        <span className="digits text-butter">{sent.toLocaleString()}</span> scores sent
      </p>
      {error && <p className="mt-3 text-signal" role="alert">{error}</p>}
    </section>
  );
}

function Connection({ state }: { state: ConnectionState }) {
  const text = { connecting: "Connecting", live: "Live", offline: "Reconnecting" }[state];
  return (
    <p className="narrow flex items-center gap-2 text-lg" aria-live="polite">
      <span
        className={`inline-block size-3 rounded-full ${state === "live" ? "bg-butter" : "bg-signal"}`}
        aria-hidden="true"
      />
      {text}
    </p>
  );
}

// commit 