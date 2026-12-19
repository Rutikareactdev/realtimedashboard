import type { Redis } from "ioredis";
import { APPLY_SCORE_LUA } from "./applyScore.lua.js";
import {
  MAX_POINTS,
  TIE_MULTIPLIER,
  decodePoints,
  tieComponent,
} from "./encoding.js";
import type { BoardChange, ChangeMessage } from "./events.js";
import {
  EVENTS_CHANNEL,
  GLOBAL_BOARD,
  boardKey,
  gameKey,
  gamesKey,
  globalKey,
} from "./keys.js";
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
  gamesKey: string,
  userId: string,
  points: string,
  mode: string,
  tie: string,
  multiplier: string,
  maxPoints: string,
  gameId: string,
];

/** Raw script reply: scores then 0-based ranks (-1 = not on board before). */
type ApplyScoreReply = [string, string, string, string, string, string];

interface WithApplyScore {
  applyScore(...args: ApplyScoreArgs): Promise<ApplyScoreReply>;
}

export type Clock = () => number;

export class LeaderboardService {
  constructor(
    private readonly redis: Redis,
    private readonly now: Clock = Date.now,
  ) {
    redis.defineCommand("applyScore", {
      numberOfKeys: 3,
      lua: APPLY_SCORE_LUA,
    });
  }

  private argsFor(event: ScoreEvent): ApplyScoreArgs {
    return [
      gameKey(event.gameId),
      globalKey(),
      gamesKey(),
      event.userId,
      String(event.points),
      event.mode,
      String(tieComponent(this.now())),
      String(TIE_MULTIPLIER),
      String(MAX_POINTS),
      event.gameId,
    ];
  }

  async submitScore(event: ScoreEvent): Promise<ScoreResult> {
    const client = this.redis as unknown as WithApplyScore;
    let reply: ApplyScoreReply;
    try {
      reply = await client.applyScore(...this.argsFor(event));
    } catch (err) {
      throw toDomainError(err);
    }
    const changes = toChanges(event, reply);
    await this.publish(changes);
    const [game, global] = changes as [BoardChange, BoardChange];
    return {
      gameId: event.gameId,
      userId: event.userId,
      score: game.score,
      rank: game.rank,
      globalScore: global.score,
      globalRank: global.rank,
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
    const changes: BoardChange[] = [];
    replies.forEach(([err, reply], index) => {
      if (err) {
        rejected.push({ index, error: toDomainError(err).message });
      } else {
        changes.push(...toChanges(events[index]!, reply as ApplyScoreReply));
      }
    });
    await this.publish(changes);
    return { accepted: events.length - rejected.length, rejected };
  }

  /** Publishes one message per request so a 1,000-event batch is one publish. */
  private async publish(changes: BoardChange[]): Promise<void> {
    if (changes.length === 0) return;
    const message: ChangeMessage = { changes, at: this.now() };
    await this.redis.publish(EVENTS_CHANNEL, JSON.stringify(message));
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

  async listGames(): Promise<string[]> {
    const games = await this.redis.smembers(gamesKey());
    return games.sort();
  }
}

/** Converts a script reply into 1-based changes for the game and global boards. */
function toChanges(event: ScoreEvent, reply: ApplyScoreReply): BoardChange[] {
  const [gameScore, globalScore, oldGame, newGame, oldGlobal, newGlobal] =
    reply.map(Number) as [number, number, number, number, number, number];
  const previous = (r: number) => (r < 0 ? null : r + 1);
  return [
    {
      board: event.gameId,
      userId: event.userId,
      score: gameScore,
      rank: newGame + 1,
      previousRank: previous(oldGame),
    },
    {
      board: GLOBAL_BOARD,
      userId: event.userId,
      score: globalScore,
      rank: newGlobal + 1,
      previousRank: previous(oldGlobal),
    },
  ];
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
