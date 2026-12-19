import { z } from "zod";
import { GLOBAL_BOARD } from "./keys.js";

export const MAX_BATCH_SIZE = 1000;
export const MAX_EVENT_POINTS = 1_000_000;
export const MAX_TOP = 100;

const idPattern = /^[A-Za-z0-9_.:-]+$/;

export const UserIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(idPattern, "only letters, digits, and _ . : - are allowed");

export const GameIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(idPattern, "only letters, digits, and _ . : - are allowed")
  .refine((v) => v !== GLOBAL_BOARD, {
    message: `"${GLOBAL_BOARD}" is reserved for the global board`,
  });

/** A board is either a game id or the reserved word "global". */
export const BoardSchema = z.union([z.literal(GLOBAL_BOARD), GameIdSchema]);

export const ScoreEventSchema = z.object({
  gameId: GameIdSchema,
  userId: UserIdSchema,
  points: z.number().int().min(0).max(MAX_EVENT_POINTS),
  mode: z.enum(["set", "increment"]).default("increment"),
});

export const BatchSchema = z.object({
  events: z.array(ScoreEventSchema).min(1).max(MAX_BATCH_SIZE),
});

export const TopQuerySchema = z.object({
  top: z.coerce.number().int().min(1).max(MAX_TOP).default(10),
});

export type ScoreEvent = z.infer<typeof ScoreEventSchema>;
export type ScoreMode = ScoreEvent["mode"];
