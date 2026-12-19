/**
 * Score encoding for Redis sorted sets.
 *
 * Redis sorts members by a single double. To break ties so that the player who
 * reached a score first ranks higher, we pack two integers into that double:
 *
 *   encoded = points * 2^TIE_BITS + (TIE_MAX - secondsSinceEpoch)
 *
 * An earlier timestamp gives a larger tie component, so it sorts higher under
 * ZREVRANGE. Everything stays below 2^53, so the double holds the value exactly.
 */

export const TIE_BITS = 28;
export const TIE_MULTIPLIER = 2 ** TIE_BITS; // 268,435,456
export const TIE_MAX = TIE_MULTIPLIER - 1;
/** Largest points value a board can hold: 2^(53 - TIE_BITS) - 1. */
export const MAX_POINTS = 2 ** (53 - TIE_BITS) - 1; // 33,554,431
/** Tie-break clock starts here; 2^28 seconds lasts until mid-2034. */
export const TIE_EPOCH_MS = Date.UTC(2026, 0, 1);

export function tieComponent(nowMs: number): number {
  const seconds = Math.floor((nowMs - TIE_EPOCH_MS) / 1000);
  const clamped = Math.min(Math.max(seconds, 0), TIE_MAX);
  return TIE_MAX - clamped;
}

export function encodeScore(points: number, nowMs: number): number {
  return points * TIE_MULTIPLIER + tieComponent(nowMs);
}

export function decodePoints(encoded: number | string): number {
  return Math.floor(Number(encoded) / TIE_MULTIPLIER);
}
