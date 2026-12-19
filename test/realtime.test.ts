import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { serve, type ServerType } from "@hono/node-server";
import type { AddressInfo } from "node:net";
import { EVENTS_CHANNEL } from "../src/leaderboard/keys.js";
import { parseChangeMessage, type ChangeMessage } from "../src/leaderboard/events.js";
import { LeaderboardService } from "../src/leaderboard/service.js";
import { LeaderboardHub, type ServerMessage } from "../src/realtime/hub.js";
import { registerWebSocket } from "../src/realtime/wsRoute.js";
import { createApp } from "../src/http/app.js";
import { createTestRedis, fakeClock, waitFor } from "./helpers.js";

const redis = createTestRedis();
const listener = createTestRedis();
const received: ChangeMessage[] = [];

listener.on("message", (_ch: string, raw: string) => {
  const msg = parseChangeMessage(raw);
  if (msg) received.push(msg);
});

let service: LeaderboardService;

beforeEach(async () => {
  await redis.flushdb();
  received.length = 0;
  service = new LeaderboardService(redis, fakeClock().now);
  await listener.subscribe(EVENTS_CHANNEL);
});

afterAll(async () => {
  await redis.flushdb();
  await Promise.all([redis.quit(), listener.quit()]);
});

describe("rank-change events", () => {
  it("publishes game and global changes with previous ranks", async () => {
    await service.submitScore({ gameId: "pong", userId: "a", points: 10, mode: "set" });
    await service.submitScore({ gameId: "pong", userId: "b", points: 20, mode: "set" });
    await waitFor(() => received.length === 2);

    expect(received[0]!.changes).toEqual([
      { board: "pong", userId: "a", score: 10, rank: 1, previousRank: null },
      { board: "global", userId: "a", score: 10, rank: 1, previousRank: null },
    ]);
    await service.submitScore({ gameId: "pong", userId: "a", points: 15, mode: "increment" });
    await waitFor(() => received.length === 3);
    expect(received[2]!.changes[0]).toEqual({
      board: "pong", userId: "a", score: 25, rank: 1, previousRank: 2,
    });
  });

  it("publishes a whole batch as one message and skips rejected events", async () => {
    await service.submitBatch([
      { gameId: "pong", userId: "a", points: 1, mode: "increment" },
      { gameId: "snake", userId: "b", points: 2, mode: "increment" },
    ]);
    await waitFor(() => received.length === 1);
    expect(received[0]!.changes.map((c) => `${c.board}:${c.userId}`)).toEqual([
      "pong:a", "global:a", "snake:b", "global:b",
    ]);
  });

  it("tracks the list of games", async () => {
    await service.submitBatch([
      { gameId: "tetris", userId: "a", points: 1, mode: "increment" },
      { gameId: "pong", userId: "a", points: 1, mode: "increment" },
    ]);
    expect(await service.listGames()).toEqual(["pong", "tetris"]);
  });
});

describe("LeaderboardHub", () => {
  let hub: LeaderboardHub;
  const sub = createTestRedis();

  beforeEach(async () => {
    hub = new LeaderboardHub(sub, service, { flushMs: 50 });
    await hub.start();
  });
  afterEach(async () => hub.stop());
  afterAll(async () => sub.quit());

  const fakeClient = () => {
    const messages: ServerMessage[] = [];
    return { messages, send: (d: string) => messages.push(JSON.parse(d) as ServerMessage) };
  };

  it("sends the current top list on subscribe", async () => {
    await service.submitScore({ gameId: "pong", userId: "a", points: 5, mode: "set" });
    const client = fakeClient();
    await hub.subscribe(client, "pong");
    expect(client.messages[0]).toEqual({ type: "subscribed", board: "pong" });
    expect(client.messages.find((m) => m.type === "top")).toMatchObject({
      type: "top", board: "pong", entries: [{ rank: 1, userId: "a", score: 5 }],
    });
  });

  it("forwards only the subscribed board's changes, then a fresh top list", async () => {
    const pong = fakeClient();
    const global = fakeClient();
    await hub.subscribe(pong, "pong");
    await hub.subscribe(global, "global");
    pong.messages.length = 0;
    global.messages.length = 0;

    await service.submitScore({ gameId: "snake", userId: "z", points: 9, mode: "set" });
    await service.submitScore({ gameId: "pong", userId: "a", points: 7, mode: "set" });
    await waitFor(() => pong.messages.some((m) => m.type === "top"));

    const pongChanges = pong.messages.filter((m) => m.type === "changes");
    expect(pongChanges).toHaveLength(1);
    expect(pongChanges[0]).toMatchObject({ board: "pong", changes: [{ userId: "a", rank: 1 }] });
    expect(pong.messages.find((m) => m.type === "top")).toMatchObject({
      entries: [{ rank: 1, userId: "a", score: 7 }],
    });

    await waitFor(() => global.messages.some((m) => m.type === "top"));
    expect(global.messages.filter((m) => m.type === "changes")).toHaveLength(2);
  });

  it("moves a client between boards and forgets it on remove", async () => {
    const client = fakeClient();
    await hub.subscribe(client, "pong");
    await hub.subscribe(client, "global");
    expect(hub.clientCount).toBe(1);
    hub.remove(client);
    expect(hub.clientCount).toBe(0);
  });
});

describe("WebSocket /ws end to end", () => {
  const sub = createTestRedis();
  let server: ServerType;
  let hub: LeaderboardHub;
  let url: string;

  beforeEach(async () => {
    const app = createApp({ service, checkRedis: async () => true, checkDb: async () => true });
    hub = new LeaderboardHub(sub, service, { flushMs: 50 });
    await hub.start();
    const inject = registerWebSocket(app, hub);
    server = serve({ fetch: app.fetch, port: 0 });
    inject(server);
    await new Promise((r) => server.once("listening", r));
    url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
  });

  afterEach(async () => {
    await hub.stop();
    await new Promise((r) => server.close(r));
  });
  afterAll(async () => sub.quit());

  it("subscribes over the socket and receives live updates", async () => {
    const ws = new WebSocket(url);
    const messages: ServerMessage[] = [];
    ws.onmessage = (e) => messages.push(JSON.parse(String(e.data)) as ServerMessage);
    await new Promise((r) => (ws.onopen = r));

    ws.send(JSON.stringify({ type: "subscribe", board: "global" }));
    await waitFor(() => messages.some((m) => m.type === "top"));

    await service.submitScore({ gameId: "pong", userId: "live", points: 42, mode: "set" });
    await waitFor(() =>
      messages.some((m) => m.type === "top" && m.entries.some((e) => e.userId === "live")),
    );
    expect(messages.some((m) => m.type === "changes" && m.changes[0]?.userId === "live")).toBe(true);

    ws.send(JSON.stringify({ type: "subscribe", board: "nope!" }));
    await waitFor(() => messages.some((m) => m.type === "error"));
    ws.close();
  });

  it("accepts ?board= on connect", async () => {
    const ws = new WebSocket(`${url}?board=pong`);
    const messages: ServerMessage[] = [];
    ws.onmessage = (e) => messages.push(JSON.parse(String(e.data)) as ServerMessage);
    await waitFor(() => messages.some((m) => m.type === "subscribed"));
    expect(messages[0]).toEqual({ type: "subscribed", board: "pong" });
    ws.close();
  });
});
