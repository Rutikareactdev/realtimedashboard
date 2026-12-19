import type { Redis } from "ioredis";
import { APPLY_SCORE_LUA } from "./applyScore.lua.js";
import {
  MAX_POINTS,
  TIE_MULTIPLIER,
  decodePoints,
  tieComponent,
} from "./encoding.js";
import { boardKey, gameKey, globalKey } from "./keys.js";
import type { ScoreEvent } from "./schemas.js";

export interface ScoreResult {
  gameId: string;
  userId: string;
  score: number;
  rank: number;
  globalScore: number;
  globalRank: number;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  score: number;
}

export interface RankResult {
  board: string;
  userId: string;
  rank: number;
  score: number;
  totalPlayers: number;
}

export interface BatchResult {
  accepted: number;
  rejected: { index: number; error: string }[];
}

export class PointsLimitError extends Error {
  readonly code = "POINTS_LIMIT";
}

type ApplyScoreArgs = [
  gameKey: string,
  globalKey: string,
  userId: string,
  points: string,
  mode: string,
  tie: string,
  multiplier: string,
  maxPoints: string,
];

interface WithApplyScore {
  applyScore(...args: ApplyScoreArgs): Promise<[string, string]>;
}

export type Clock = () => number;

export class LeaderboardService {
  constructor(
    private readonly redis: Redis,
    private readonly now: Clock = Date.now,
  ) {
    if (!("applyScore" in redis)) {
      redis.defineCommand("applyScore", {
        numberOfKeys: 2,
        lua: APPLY_SCORE_LUA,
      });
    }
  }

  private argsFor(event: ScoreEvent): ApplyScoreArgs {
    return [
      gameKey(event.gameId),
      globalKey(),
      event.userId,
      String(event.points),
      event.mode,
      String(tieComponent(this.now())),
      String(TIE_MULTIPLIER),
      String(MAX_POINTS),
    ];
  }

  async submitScore(event: ScoreEvent): Promise<ScoreResult> {
    const client = this.redis as unknown as WithApplyScore;
    let reply: [string, string];
    try {
      reply = await client.applyScore(...this.argsFor(event));
    } catch (err) {
      throw toDomainError(err);
    }
    const [rank, globalRank] = await Promise.all([
      this.redis.zrevrank(gameKey(event.gameId), event.userId),
      this.redis.zrevrank(globalKey(), event.userId),
    ]);
    return {
      gameId: event.gameId,
      userId: event.userId,
      score: Number(reply[0]),
      rank: (rank ?? 0) + 1,
      globalScore: Number(reply[1]),
      globalRank: (globalRank ?? 0) + 1,
    };
  }

  /** Applies events in order. Each event is atomic; the batch is not. */
  async submitBatch(events: ScoreEvent[]): Promise<BatchResult> {
    const pipeline = this.redis.pipeline() as unknown as WithApplyScore & {
      exec(): Promise<[Error | null, unknown][] | null>;
    };
    for (const event of events) {
      void pipeline.applyScore(...this.argsFor(event));
    }
    const replies = (await pipeline.exec()) ?? [];
    const rejected: BatchResult["rejected"] = [];
    replies.forEach(([err], index) => {
      if (err) rejected.push({ index, error: toDomainError(err).message });
    });
    return { accepted: events.length - rejected.length, rejected };
  }

  async top(board: string, count: number): Promise<LeaderboardEntry[]> {
    const flat = await this.redis.zrevrange(
      boardKey(board),
      0,
      count - 1,
      "WITHSCORES",
    );
    const entries: LeaderboardEntry[] = [];
    for (let i = 0; i < flat.length; i += 2) {
      entries.push({
        rank: i / 2 + 1,
        userId: flat[i] as string,
        score: decodePoints(flat[i + 1] as string),
      });
    }
    return entries;
  }

  async rank(board: string, userId: string): Promise<RankResult | null> {
    const key = boardKey(board);
    const [rank, encoded, total] = await Promise.all([
      this.redis.zrevrank(key, userId),
      this.redis.zscore(key, userId),
      this.redis.zcard(key),
    ]);
    if (rank === null || encoded === null) return null;
    return {
      board,
      userId,
      rank: rank + 1,
      score: decodePoints(encoded),
      totalPlayers: total,
    };
  }
}

function toDomainError(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes("POINTS_LIMIT")) {
    return new PointsLimitError(
      message.replace(/^.*POINTS_LIMIT\s*/, "points limit: "),
    );
  }
  return err instanceof Error ? err : new Error(message);
}
