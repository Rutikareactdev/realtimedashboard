import { describe, expect, it } from "vitest";
import {
  MAX_POINTS,
  TIE_EPOCH_MS,
  TIE_MAX,
  decodePoints,
  encodeScore,
  tieComponent,
} from "../src/leaderboard/encoding.js";

describe("score encoding", () => {
  it("round-trips points exactly, up to MAX_POINTS", () => {
    const now = Date.UTC(2026, 11, 19);
    for (const points of [0, 1, 42, 999_999, MAX_POINTS]) {
      expect(decodePoints(encodeScore(points, now))).toBe(points);
    }
  });

  it("stays within the exact range of a double", () => {
    expect(encodeScore(MAX_POINTS, TIE_EPOCH_MS)).toBeLessThanOrEqual(
      Number.MAX_SAFE_INTEGER,
    );
  });

  it("sorts higher points above lower points regardless of time", () => {
    const early = TIE_EPOCH_MS;
    const late = TIE_EPOCH_MS + 5 * 365 * 24 * 3600 * 1000;
    expect(encodeScore(101, late)).toBeGreaterThan(encodeScore(100, early));
  });

  it("sorts an earlier timestamp above a later one at equal points", () => {
    const t = Date.UTC(2026, 11, 19);
    expect(encodeScore(500, t)).toBeGreaterThan(encodeScore(500, t + 1000));
  });

  it("clamps times outside the supported window", () => {
    expect(tieComponent(TIE_EPOCH_MS - 10_000)).toBe(TIE_MAX);
    expect(tieComponent(Number.MAX_SAFE_INTEGER)).toBe(0);
  });
});
