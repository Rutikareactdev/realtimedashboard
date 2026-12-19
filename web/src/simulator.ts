import type { ScoreEvent } from "./api";

export const DEMO_GAMES = ["pong", "snake", "tetris"] as const;

const PLAYERS = [
  "ana", "bo", "cass", "dev", "eli", "fern", "gus", "hana", "ivo", "jun",
  "kai", "lena", "milo", "nia", "oto", "pia", "quin", "rio", "sol", "tess",
  "uma", "vik", "wren", "xia", "yuri", "zane", "ada", "ben", "cleo", "dax",
];

/** Earlier players play more often, so a few names lead and the rest chase. */
function pickPlayer(): string {
  const skewed = Math.floor(Math.random() ** 1.8 * PLAYERS.length);
  return PLAYERS[skewed]!;
}

export function randomEvents(count: number): ScoreEvent[] {
  return Array.from({ length: count }, () => ({
    gameId: DEMO_GAMES[Math.floor(Math.random() * DEMO_GAMES.length)]!,
    userId: pickPlayer(),
    points: 5 + Math.floor(Math.random() * 55),
    mode: "increment" as const,
  }));
}
