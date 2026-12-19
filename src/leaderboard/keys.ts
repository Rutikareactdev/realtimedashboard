export const GLOBAL_BOARD = "global";

export const globalKey = (): string => "lb:global";
export const gameKey = (gameId: string): string => `lb:game:${gameId}`;

/** "global" maps to the global board; anything else is a game board. */
export const boardKey = (board: string): string =>
  board === GLOBAL_BOARD ? globalKey() : gameKey(board);
