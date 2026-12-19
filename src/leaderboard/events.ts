import { z } from "zod";

/** One player's new position on one board after a score event. */
export const BoardChangeSchema = z.object({
  board: z.string(),
  userId: z.string(),
  score: z.number(),
  rank: z.number().int().min(1),
  /** null when the player was not on this board before. */
  previousRank: z.number().int().min(1).nullable(),
});

/** Payload published on the Redis events channel. */
export const ChangeMessageSchema = z.object({
  changes: z.array(BoardChangeSchema),
  at: z.number(),
});

export type BoardChange = z.infer<typeof BoardChangeSchema>;
export type ChangeMessage = z.infer<typeof ChangeMessageSchema>;

export function parseChangeMessage(raw: string): ChangeMessage | null {
  try {
    const result = ChangeMessageSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
