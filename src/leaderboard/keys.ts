export const GLOBAL_BOARD = "global";

export const globalKey = (): string => "lb:global";
export const gameKey = (gameId: string): string => `lb:game:${gameId}`;
/** Set of every gameId that has received a score. */
export const gamesKey = (): string => "lb:games";
/** Redis pub/sub channel for rank-change events. */
export const EVENTS_CHANNEL = "lb:events";
export const GAME_KEY_PREFIX = "lb:game:";

/** "global" maps to the global board; anything else is a game board. */
export const boardKey = (board: string): string =>
  board === GLOBAL_BOARD ? globalKey() : gameKey(board);

/** Inverse of boardKey for leaderboard keys; null for anything else. */
export const boardFromKey = (key: string): string | null => {
  if (key === globalKey()) return GLOBAL_BOARD;
  if (key.startsWith(GAME_KEY_PREFIX)) return key.slice(GAME_KEY_PREFIX.length);
  return null;
};
