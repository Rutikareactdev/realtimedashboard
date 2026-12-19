import { useEffect, useRef, useState } from "react";
import type { Entry, ServerMessage } from "./api";

export type ConnectionState = "connecting" | "live" | "offline";

export interface LiveBoard {
  entries: Entry[] | null;
  connection: ConnectionState;
  /** Rank changes per second on this board, over the last second. */
  updatesPerSecond: number;
  /** Players who just moved up (or arrived), for a brief highlight. */
  climbed: Set<string>;
}

const CLIMB_HIGHLIGHT_MS = 900;

function socketUrl(board: string): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws?board=${encodeURIComponent(board)}`;
}

/**
 * Keeps one WebSocket open, subscribed to `board`. Reconnects with backoff.
 * Switching boards sends a subscribe message on the same socket.
 */
export function useLiveBoard(board: string): LiveBoard {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [updatesPerSecond, setUpdatesPerSecond] = useState(0);
  const [climbed, setClimbed] = useState<Set<string>>(new Set());

  const socket = useRef<WebSocket | null>(null);
  const boardRef = useRef(board);
  const changeTimes = useRef<number[]>([]);

  useEffect(() => {
    let closed = false;
    let retry = 0;
    let timer: number | undefined;

    const connect = () => {
      const ws = new WebSocket(socketUrl(boardRef.current));
      socket.current = ws;
      setConnection("connecting");
      ws.onopen = () => {
        retry = 0;
        setConnection("live");
      };
      ws.onmessage = (event) => handle(JSON.parse(String(event.data)) as ServerMessage);
      ws.onclose = () => {
        if (closed) return;
        setConnection("offline");
        timer = window.setTimeout(connect, Math.min(5000, 500 * 2 ** retry++));
      };
    };

    const handle = (message: ServerMessage) => {
      if (message.type === "error") return console.warn("ws:", message.message);
      if ("board" in message && message.board !== boardRef.current) return;
      if (message.type === "top") setEntries(message.entries);
      if (message.type === "changes") {
        const now = performance.now();
        for (let i = 0; i < message.changes.length; i++) changeTimes.current.push(now);
        const up = message.changes
          .filter((c) => c.rank <= 10 && (c.previousRank === null || c.rank < c.previousRank))
          .map((c) => c.userId);
        if (up.length > 0) {
          setClimbed((prev) => new Set([...prev, ...up]));
          window.setTimeout(() => {
            setClimbed((prev) => {
              const next = new Set(prev);
              up.forEach((u) => next.delete(u));
              return next;
            });
          }, CLIMB_HIGHLIGHT_MS);
        }
      }
    };

    connect();
    const rate = window.setInterval(() => {
      const cutoff = performance.now() - 1000;
      changeTimes.current = changeTimes.current.filter((t) => t >= cutoff);
      setUpdatesPerSecond(changeTimes.current.length);
    }, 250);

    return () => {
      closed = true;
      window.clearTimeout(timer);
      window.clearInterval(rate);
      socket.current?.close();
    };
  }, []);

  useEffect(() => {
    boardRef.current = board;
    setEntries(null);
    setClimbed(new Set());
    changeTimes.current = [];
    const ws = socket.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "subscribe", board }));
    }
  }, [board]);

  return { entries, connection, updatesPerSecond, climbed };
}
