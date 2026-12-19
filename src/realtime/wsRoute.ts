import { createNodeWebSocket } from "@hono/node-ws";
import type { Hono } from "hono";
import { z } from "zod";
import { BoardSchema } from "../leaderboard/schemas.js";
import { send, type HubClient, type LeaderboardHub } from "./hub.js";

const ClientMessageSchema = z.object({
  type: z.literal("subscribe"),
  board: BoardSchema,
});

/**
 * Adds GET /ws to the app. Clients send {"type":"subscribe","board":"global"}
 * (or a gameId) and can also pass ?board= on connect.
 * Returns injectWebSocket, which must be called with the HTTP server.
 */
export function registerWebSocket(app: Hono, hub: LeaderboardHub) {
  const { upgradeWebSocket, injectWebSocket } = createNodeWebSocket({ app });

  app.get(
    "/ws",
    upgradeWebSocket((c) => {
      const initialBoard = c.req.query("board");
      let client: HubClient | undefined;

      const subscribe = (board: unknown) => {
        if (!client) return;
        const parsed = BoardSchema.safeParse(board);
        if (!parsed.success) {
          send(client, { type: "error", message: `Invalid board: ${String(board)}` });
          return;
        }
        hub.subscribe(client, parsed.data).catch((err) => {
          console.error("ws: subscribe failed", err);
          if (client) send(client, { type: "error", message: "Subscribe failed" });
        });
      };

      return {
        onOpen(_event, ws) {
          client = { send: (data) => ws.send(data) };
          if (initialBoard) subscribe(initialBoard);
        },
        onMessage(event, _ws) {
          if (!client) return;
          let body: unknown;
          try {
            body = JSON.parse(String(event.data));
          } catch {
            send(client, { type: "error", message: "Messages must be JSON" });
            return;
          }
          const parsed = ClientMessageSchema.safeParse(body);
          if (!parsed.success) {
            send(client, {
              type: "error",
              message: 'Expected {"type":"subscribe","board":"global" | gameId}',
            });
            return;
          }
          subscribe(parsed.data.board);
        },
        onClose() {
          if (client) hub.remove(client);
        },
        onError() {
          if (client) hub.remove(client);
        },
      };
    }),
  );

  return injectWebSocket;
}
