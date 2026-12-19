import type { Redis } from "ioredis";
import { parseChangeMessage, type BoardChange } from "../leaderboard/events.js";
import { EVENTS_CHANNEL } from "../leaderboard/keys.js";
import type {
  LeaderboardEntry,
  LeaderboardService,
} from "../leaderboard/service.js";

/** The part of a WebSocket the hub needs. Lets tests use plain objects. */
export interface HubClient {
  send(data: string): void;
}

export type ServerMessage =
  | { type: "subscribed"; board: string }
  | { type: "top"; board: string; entries: LeaderboardEntry[]; at: number }
  | { type: "changes"; board: string; changes: BoardChange[]; at: number }
  | { type: "error"; message: string };

export interface HubOptions {
  /** How often to push a fresh top list for boards that changed. */
  flushMs?: number;
  topSize?: number;
}

/**
 * Fans rank-change events from Redis pub/sub out to WebSocket clients.
 *
 * Every API instance runs one hub with its own subscriber connection, so an
 * update written by any instance reaches clients connected to every instance.
 * Each client watches one board. Raw changes are forwarded right away; the
 * board's top list is re-read and pushed at most once per `flushMs`.
 */
export class LeaderboardHub {
  private readonly boardOf = new Map<HubClient, string>();
  private readonly clientsOf = new Map<string, Set<HubClient>>();
  private readonly dirty = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private readonly flushMs: number;
  private readonly topSize: number;

  constructor(
    private readonly subscriber: Redis,
    private readonly service: LeaderboardService,
    options: HubOptions = {},
  ) {
    this.flushMs = options.flushMs ?? 250;
    this.topSize = options.topSize ?? 10;
  }

  async start(): Promise<void> {
    this.subscriber.on("message", (channel: string, raw: string) => {
      if (channel === EVENTS_CHANNEL) this.dispatch(raw);
    });
    await this.subscriber.subscribe(EVENTS_CHANNEL);
    this.timer = setInterval(() => void this.flush(), this.flushMs);
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    await this.subscriber.unsubscribe(EVENTS_CHANNEL).catch(() => {});
  }

  /** Moves a client to `board` and sends it the current top list. */
  async subscribe(client: HubClient, board: string): Promise<void> {
    this.remove(client);
    this.boardOf.set(client, board);
    let set = this.clientsOf.get(board);
    if (!set) this.clientsOf.set(board, (set = new Set()));
    set.add(client);
    send(client, { type: "subscribed", board });
    const entries = await this.service.top(board, this.topSize);
    send(client, { type: "top", board, entries, at: Date.now() });
  }

  remove(client: HubClient): void {
    const board = this.boardOf.get(client);
    if (board === undefined) return;
    this.boardOf.delete(client);
    const set = this.clientsOf.get(board);
    set?.delete(client);
    if (set?.size === 0) this.clientsOf.delete(board);
  }

  get clientCount(): number {
    return this.boardOf.size;
  }

  private dispatch(raw: string): void {
    const message = parseChangeMessage(raw);
    if (!message) return;
    const byBoard = new Map<string, BoardChange[]>();
    for (const change of message.changes) {
      if (!this.clientsOf.has(change.board)) continue;
      const list = byBoard.get(change.board) ?? [];
      list.push(change);
      byBoard.set(change.board, list);
    }
    for (const [board, changes] of byBoard) {
      this.broadcast(board, { type: "changes", board, changes, at: message.at });
      this.dirty.add(board);
    }
  }

  private async flush(): Promise<void> {
    const boards = [...this.dirty];
    this.dirty.clear();
    await Promise.all(
      boards.map(async (board) => {
        if (!this.clientsOf.has(board)) return;
        try {
          const entries = await this.service.top(board, this.topSize);
          this.broadcast(board, { type: "top", board, entries, at: Date.now() });
        } catch (err) {
          console.error(`hub: failed to read top for ${board}`, err);
        }
      }),
    );
  }

  private broadcast(board: string, message: ServerMessage): void {
    const data = JSON.stringify(message);
    for (const client of this.clientsOf.get(board) ?? []) {
      try {
        client.send(data);
      } catch {
        this.remove(client);
      }
    }
  }
}

export function send(client: HubClient, message: ServerMessage): void {
  try {
    client.send(JSON.stringify(message));
  } catch {
    // Client went away; the close handler removes it.
  }
}
