import { Hono, type Context } from "hono";
import type { z } from "zod";
import {
  LeaderboardService,
  PointsLimitError,
} from "../leaderboard/service.js";
import { GLOBAL_BOARD } from "../leaderboard/keys.js";
import {
  BatchSchema,
  BoardSchema,
  GameIdSchema,
  ScoreEventSchema,
  TopQuerySchema,
  UserIdSchema,
} from "../leaderboard/schemas.js";
import { errorResponse, validationDetails } from "./errors.js";

export interface AppDeps {
  service: LeaderboardService;
  checkRedis: () => Promise<boolean>;
  checkDb: () => Promise<boolean>;
}

type Parsed<T> = { ok: true; data: T } | { ok: false; res: Response };

function parse<S extends z.ZodType>(
  c: Context,
  schema: S,
  input: unknown,
): Parsed<z.infer<S>> {
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    res: errorResponse(
      c,
      400,
      "VALIDATION_ERROR",
      "Request is invalid",
      validationDetails(result.error),
    ),
  };
}

async function readJson(c: Context): Promise<Parsed<unknown>> {
  try {
    return { ok: true, data: await c.req.json() };
  } catch {
    return {
      ok: false,
      res: errorResponse(c, 400, "INVALID_JSON", "Body must be valid JSON"),
    };
  }
}

export function createApp({ service, checkRedis, checkDb }: AppDeps): Hono {
  const app = new Hono();

  app.post("/scores", async (c) => {
    const body = await readJson(c);
    if (!body.ok) return body.res;
    const event = parse(c, ScoreEventSchema, body.data);
    if (!event.ok) return event.res;
    try {
      return c.json(await service.submitScore(event.data), 200);
    } catch (err) {
      if (err instanceof PointsLimitError) {
        return errorResponse(c, 422, "POINTS_LIMIT", err.message);
      }
      throw err;
    }
  });

  app.post("/scores/batch", async (c) => {
    const body = await readJson(c);
    if (!body.ok) return body.res;
    const batch = parse(c, BatchSchema, body.data);
    if (!batch.ok) return batch.res;
    return c.json(await service.submitBatch(batch.data.events), 200);
  });

  const leaderboard = async (c: Context, board: string) => {
    const query = parse(c, TopQuerySchema, c.req.query());
    if (!query.ok) return query.res;
    const entries = await service.top(board, query.data.top);
    return c.json({ board, top: query.data.top, entries });
  };

  app.get("/leaderboard/global", (c) => leaderboard(c, GLOBAL_BOARD));

  app.get("/leaderboard/:gameId", (c) => {
    const gameId = parse(c, GameIdSchema, c.req.param("gameId"));
    if (!gameId.ok) return gameId.res;
    return leaderboard(c, gameId.data);
  });

  app.get("/rank/:gameId/:userId", async (c) => {
    const board = parse(c, BoardSchema, c.req.param("gameId"));
    if (!board.ok) return board.res;
    const userId = parse(c, UserIdSchema, c.req.param("userId"));
    if (!userId.ok) return userId.res;
    const result = await service.rank(board.data, userId.data);
    if (!result) {
      return errorResponse(
        c,
        404,
        "NOT_FOUND",
        `Player "${userId.data}" has no score on board "${board.data}"`,
      );
    }
    return c.json(result);
  });

  app.get("/games", async (c) => c.json({ games: await service.listGames() }));

  app.get("/health", async (c) => {
    const [redis, postgres] = await Promise.all([
      checkRedis().catch(() => false),
      checkDb().catch(() => false),
    ]);
    const ok = redis && postgres;
    return c.json(
      { status: ok ? "ok" : "degraded", redis, postgres },
      ok ? 200 : 503,
    );
  });

  app.notFound((c) =>
    errorResponse(c, 404, "NOT_FOUND", `No route for ${c.req.method} ${c.req.path}`),
  );

  app.onError((err, c) => {
    console.error(err);
    return errorResponse(c, 500, "INTERNAL_ERROR", "Something went wrong");
  });

  return app;
}
