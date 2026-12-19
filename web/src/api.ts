export interface Entry {
  rank: number;
  userId: string;
  score: number;
}

export interface BoardChange {
  board: string;
  userId: string;
  score: number;
  rank: number;
  previousRank: number | null;
}

export type ServerMessage =
  | { type: "subscribed"; board: string }
  | { type: "top"; board: string; entries: Entry[]; at: number }
  | { type: "changes"; board: string; changes: BoardChange[]; at: number }
  | { type: "error"; message: string };

export interface RankResult {
  board: string;
  userId: string;
  rank: number;
  score: number;
  totalPlayers: number;
}

export interface ScoreEvent {
  gameId: string;
  userId: string;
  points: number;
  mode?: "set" | "increment";
}

/** Fetches JSON and reports how long the request took. */
async function timed<T>(input: string, init?: RequestInit): Promise<{ status: number; body: T; ms: number }> {
  const start = performance.now();
  const res = await fetch(input, init);
  const body = (await res.json()) as T;
  return { status: res.status, body, ms: Math.round(performance.now() - start) };
}

export const api = {
  games: () => timed<{ games: string[] }>("/games"),
  top: (board: string, top = 10) =>
    timed<{ entries: Entry[] }>(
      board === "global" ? `/leaderboard/global?top=${top}` : `/leaderboard/${encodeURIComponent(board)}?top=${top}`,
    ),
  rank: (board: string, userId: string) =>
    timed<RankResult | { error: { code: string; message: string } }>(
      `/rank/${encodeURIComponent(board)}/${encodeURIComponent(userId)}`,
    ),
  batch: (events: ScoreEvent[]) =>
    timed<{ accepted: number }>("/scores/batch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ events }),
    }),
};
