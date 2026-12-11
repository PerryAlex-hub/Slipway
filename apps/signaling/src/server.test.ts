import type { AddressInfo } from "node:net";
import {
  PROTOCOL_VERSION,
  encode,
  parseServerMessage,
  type ClientMessage,
  type ServerMessage,
} from "@slipway/protocol";
import type { FastifyInstance } from "fastify";
import WebSocket from "ws";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { config as baseConfig } from "./config.js";
import { buildServer } from "./server.js";

let app: FastifyInstance;
let port: number;
const clients: TestClient[] = [];

/** A WebSocket client that lets tests await specific server messages. */
class TestClient {
  private readonly received: ServerMessage[] = [];
  private readonly waiters: Array<() => void> = [];
  private readonly socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (raw: Buffer) => {
      const parsed = parseServerMessage(raw.toString("utf8"));
      if (!parsed.ok) throw new Error(`Server sent junk: ${parsed.error}`);
      this.received.push(parsed.value);
      for (const notify of this.waiters.splice(0)) notify();
    });
  }

  static async connect(): Promise<TestClient> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const client = new TestClient(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    clients.push(client);
    return client;
  }

  send(message: ClientMessage | Record<string, unknown>): void {
    this.socket.send(
      typeof message === "object" && "type" in message
        ? encode(message as ClientMessage)
        : JSON.stringify(message),
    );
  }

  sendRaw(raw: string): void {
    this.socket.send(raw);
  }

  /**
   * Waits for a message of a type, optionally one matching a predicate.
   *
   * The predicate matters because a peer receives several messages of the same
   * type: joining an invite room produces a second `room` after the local one
   * from the handshake.
   */
  async waitFor<T extends ServerMessage["type"]>(
    type: T,
    match?: (message: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs = 2000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const deadline = Date.now() + timeoutMs;
    const matches = (m: ServerMessage) =>
      m.type === type && (!match || match(m as Extract<ServerMessage, { type: T }>));

    for (;;) {
      const found = this.received.find(matches);
      if (found) return found as Extract<ServerMessage, { type: T }>;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(
          `Timed out waiting for "${type}". Got: ${this.received
            .map((m) => m.type)
            .join(", ")}`,
        );
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, remaining);
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  /** Completes the handshake and returns the peer id the server assigned. */
  async hello(deviceType: ClientMessage extends { deviceType: infer D } ? D : never = "desktop"): Promise<string> {
    this.send({ type: "hello", protocolVersion: PROTOCOL_VERSION, deviceType });
    const welcome = await this.waitFor("welcome");
    await this.waitFor("room");
    return welcome.self.id;
  }

  seen(type: ServerMessage["type"]): boolean {
    return this.received.some((m) => m.type === type);
  }

  clear(): void {
    this.received.length = 0;
  }

  close(): void {
    this.socket.close();
  }
}

beforeEach(async () => {
  app = await buildServer({
    config: { ...baseConfig, logLevel: "silent", ipSalt: "test-salt" },
  });
  await app.listen({ host: "127.0.0.1", port: 0 });
  port = (app.server.address() as AddressInfo).port;
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await app.close();
});

describe("http", () => {
  it("answers /health, which is what keeps Render awake", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "ok" });
  });

  it("reports metrics with an empty connection breakdown at rest", async () => {
    const response = await app.inject({ method: "GET", url: "/metrics" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      peerConnections: { attempted: 0, successRate: null },
    });
  });
});

describe("handshake", () => {
  it("welcomes a peer and puts it in a local room", async () => {
    const client = await TestClient.connect();
    client.send({ type: "hello", protocolVersion: PROTOCOL_VERSION, deviceType: "mobile" });

    const welcome = await client.waitFor("welcome");
    expect(welcome.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(welcome.self.deviceType).toBe("mobile");
    expect(welcome.self.name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(welcome.localRoomId).toMatch(/^local:[0-9a-f]{16}$/);

    const room = await client.waitFor("room");
    expect(room.kind).toBe("local");
  });

  it("refuses everything until hello arrives", async () => {
    const client = await TestClient.connect();
    client.send({ type: "create-invite" });

    const error = await client.waitFor("error");
    expect(error.code).toBe("bad_request");
    expect(error.message).toContain("hello");
  });

  it("rejects a second hello", async () => {
    const client = await TestClient.connect();
    await client.hello();
    client.send({ type: "hello", protocolVersion: PROTOCOL_VERSION, deviceType: "mobile" });
    expect((await client.waitFor("error")).code).toBe("bad_request");
  });

  it("rejects junk without dropping the connection", async () => {
    const client = await TestClient.connect();
    client.sendRaw("{{{");
    expect((await client.waitFor("error")).code).toBe("bad_request");
  });
});

describe("local discovery", () => {
  it("shows peers behind the same address to each other", async () => {
    const alice = await TestClient.connect();
    const aliceId = await alice.hello();

    const bob = await TestClient.connect();
    await bob.hello();

    // Bob sees Alice in his room snapshot...
    const bobsRoom = await bob.waitFor("room");
    expect(bobsRoom.peers.map((p) => p.id)).toContain(aliceId);

    // ...and Alice is told Bob arrived.
    const joined = await alice.waitFor("peer-joined");
    expect(joined.roomId).toBe(bobsRoom.roomId);
  });

  it("announces a departure to the rest of the room", async () => {
    const alice = await TestClient.connect();
    await alice.hello();
    const bob = await TestClient.connect();
    const bobId = await bob.hello();
    await alice.waitFor("peer-joined");

    bob.close();
    const left = await alice.waitFor("peer-left");
    expect(left.peerId).toBe(bobId);
  });
});

describe("pairing by invite", () => {
  it("issues a code and token, and lets a second peer redeem either", async () => {
    const sender = await TestClient.connect();
    await sender.hello();
    sender.send({ type: "create-invite" });

    const invite = await sender.waitFor("invite");
    expect(invite.code).toMatch(/^[0-9]{6}$/);
    expect(invite.token).toMatch(/^[A-Z2-9]{6}$/);
    expect(invite.expiresAt).toBeGreaterThan(Date.now());

    const receiver = await TestClient.connect();
    const receiverId = await receiver.hello();
    receiver.send({
      type: "redeem-invite",
      credential: { kind: "code", value: invite.code },
    });

    const room = await receiver.waitFor("room", (m) => m.kind === "invite");
    expect(room.roomId).toBe(invite.roomId);

    const joined = await sender.waitFor("peer-joined");
    expect(joined.peer.id).toBe(receiverId);
  });

  it("rejects an unknown code", async () => {
    const client = await TestClient.connect();
    await client.hello();
    client.send({
      type: "redeem-invite",
      credential: { kind: "code", value: "000000" },
    });
    expect((await client.waitFor("error")).code).toBe("not_found");
  });
});

describe("signal relay", () => {
  it("forwards an opaque payload between paired peers", async () => {
    const sender = await TestClient.connect();
    const senderId = await sender.hello();
    sender.send({ type: "create-invite" });
    const invite = await sender.waitFor("invite");

    const receiver = await TestClient.connect();
    const receiverId = await receiver.hello();
    receiver.send({
      type: "redeem-invite",
      credential: { kind: "code", value: invite.code },
    });
    await receiver.waitFor("room", (m) => m.kind === "invite");

    const offer = { sdp: "v=0 ... fake offer", kind: "offer" };
    sender.send({ type: "signal", to: receiverId, payload: offer });

    const relayed = await receiver.waitFor("signal");
    expect(relayed.from).toBe(senderId);
    expect(relayed.payload).toEqual(offer);
  });

  it("refuses to relay to a peer in no shared room", async () => {
    // Both peers are on 127.0.0.1, so they share a local room. Give the
    // target a different local room by rebuilding with a distinct salt is
    // overkill — instead aim at a peer id that does not exist at all.
    const sender = await TestClient.connect();
    await sender.hello();

    sender.send({
      type: "signal",
      to: "00000000-0000-4000-8000-000000000000",
      payload: {},
    });
    expect((await sender.waitFor("error")).code).toBe("peer_unreachable");
  });
});

describe("resume", () => {
  const sessionId = "c".repeat(64);

  it("reintroduces two peers that re-announce the same transfer", async () => {
    const sender = await TestClient.connect();
    const senderId = await sender.hello();
    sender.send({ type: "resume", sessionId });

    const receiver = await TestClient.connect();
    const receiverId = await receiver.hello();
    receiver.send({ type: "resume", sessionId });

    const toReceiver = await receiver.waitFor("session-peer");
    expect(toReceiver.sessionId).toBe(sessionId);
    expect(toReceiver.peer.id).toBe(senderId);

    const toSender = await sender.waitFor("session-peer");
    expect(toSender.peer.id).toBe(receiverId);
  });

  it("stays quiet for a transfer only one side knows about", async () => {
    const sender = await TestClient.connect();
    await sender.hello();
    sender.send({ type: "resume", sessionId: "d".repeat(64) });
    sender.send({ type: "ping", rid: "probe" });

    // The pong proves the resume was processed; no session-peer should follow.
    const pong = await sender.waitFor("pong");
    expect(pong.rid).toBe("probe");
    expect(sender.seen("session-peer")).toBe(false);
  });
});

describe("connection reports", () => {
  it("feeds the metrics that decide whether TURN is needed", async () => {
    const client = await TestClient.connect();
    await client.hello();

    client.send({
      type: "report",
      outcome: "connected",
      candidateType: "srflx",
      networkType: "cellular",
      ipVersion: "ipv6",
      elapsedMs: 1200,
    });
    client.send({
      type: "report",
      outcome: "failed",
      candidateType: "none",
      networkType: "cellular",
      ipVersion: "ipv4",
      elapsedMs: 30_000,
    });
    client.send({ type: "ping", rid: "flush" });
    await client.waitFor("pong");

    const metrics = (await app.inject({ method: "GET", url: "/metrics" })).json();
    expect(metrics.peerConnections.attempted).toBe(2);
    expect(metrics.peerConnections.connected).toBe(1);
    expect(metrics.peerConnections.successRate).toBe(0.5);
  });
});
