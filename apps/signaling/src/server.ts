import { randomUUID } from "node:crypto";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import {
  HEARTBEAT_INTERVAL_MS,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  type ClientMessage,
  type DeviceType,
  type ErrorCode,
  type ServerMessage,
  displayNameFor,
  encode,
  parseClientMessage,
} from "@slipway/protocol";
import { config as defaultConfig, type Config } from "./config.js";
import { localRoomIdFor } from "./localRoom.js";
import { Metrics } from "./metrics.js";
import { Registry, type PeerHandle } from "./registry.js";

interface Connection extends PeerHandle {
  socket: WebSocket;
  deviceType: DeviceType;
  localRoomId: string;
  greeted: boolean;
  alive: boolean;
  windowStartedAt: number;
  messagesInWindow: number;
}

export interface BuildOptions {
  config?: Config;
  registry?: Registry;
  metrics?: Metrics;
}

export async function buildServer(
  options: BuildOptions = {},
): Promise<FastifyInstance> {
  const config = options.config ?? defaultConfig;
  const registry = options.registry ?? new Registry();
  const metrics = options.metrics ?? new Metrics();

  const app = Fastify({
    logger: { level: config.logLevel },
    // Render terminates TLS and proxies to us, so the socket address is the
    // proxy's. Trusting the forwarded header is what makes local-network
    // discovery group the right peers together.
    trustProxy: true,
  });

  await app.register(websocket, {
    options: { maxPayload: MAX_MESSAGE_BYTES },
  });

  const connections = new Set<Connection>();

  app.get("/health", async () => ({
    status: "ok",
    uptimeSeconds: Math.floor(process.uptime()),
  }));

  app.get("/metrics", async () => metrics.snapshot(registry.stats()));

  app.get("/ws", { websocket: true }, (socket, request) => {
    if (registry.peerCount >= config.maxConnections) {
      metrics.connectionsRejected++;
      socket.close(1013, "Server at capacity");
      return;
    }

    const id = randomUUID();
    const connection: Connection = {
      id,
      name: displayNameFor(id),
      deviceType: "unknown",
      localRoomId: localRoomIdFor(request.ip, config.ipSalt),
      socket,
      greeted: false,
      alive: true,
      windowStartedAt: Date.now(),
      messagesInWindow: 0,
      send(message: ServerMessage) {
        if (socket.readyState === socket.OPEN) socket.send(encode(message));
      },
    };

    registry.add(connection);
    connections.add(connection);
    metrics.connectionsOpened++;

    socket.on("pong", () => {
      connection.alive = true;
    });

    socket.on("message", (raw: Buffer) => {
      metrics.messagesReceived++;

      if (!withinRateLimit(connection, config)) {
        metrics.messagesRejected++;
        fail(connection, "rate_limited", "Slow down");
        socket.close(1008, "Rate limited");
        return;
      }

      const parsed = parseClientMessage(raw.toString("utf8"));
      if (!parsed.ok) {
        metrics.messagesRejected++;
        fail(connection, "bad_request", parsed.error);
        return;
      }

      try {
        handle(connection, parsed.value, { registry, metrics });
      } catch (error) {
        app.log.error({ err: error }, "Failed to handle message");
        fail(connection, "internal", "Could not handle that message");
      }
    });

    const close = () => {
      connections.delete(connection);
      registry.remove(connection.id);
    };
    socket.on("close", close);
    socket.on("error", close);
  });

  // Drop connections that stop answering, so rooms do not fill with ghosts.
  // A peer whose phone slept mid-transfer will fail this and be removed; that
  // is fine, because resume works by re-announcing the session on reconnect.
  const heartbeat = setInterval(() => {
    for (const connection of connections) {
      if (!connection.alive) {
        connection.socket.terminate();
        continue;
      }
      connection.alive = false;
      connection.socket.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();

  const sweeper = setInterval(() => registry.sweep(), 60_000);
  sweeper.unref();

  app.addHook("onReady", async () => {
    app.log.info(
      { protocolVersion: PROTOCOL_VERSION },
      "Slipway signaling server ready",
    );
  });

  app.addHook("onClose", async () => {
    clearInterval(heartbeat);
    clearInterval(sweeper);
    connections.clear();
  });

  return app;
}

// ---------------------------------------------------------------------------
// Message handling
// ---------------------------------------------------------------------------

interface Context {
  registry: Registry;
  metrics: Metrics;
}

function handle(
  connection: Connection,
  message: ClientMessage,
  { registry, metrics }: Context,
): void {
  if (message.type !== "hello" && !connection.greeted) {
    fail(connection, "bad_request", "Send hello first", ridOf(message));
    return;
  }

  switch (message.type) {
    case "hello": {
      if (connection.greeted) {
        fail(connection, "bad_request", "Already greeted", message.rid);
        return;
      }
      connection.greeted = true;
      connection.deviceType = message.deviceType;

      connection.send({
        type: "welcome",
        rid: message.rid,
        protocolVersion: PROTOCOL_VERSION,
        self: {
          id: connection.id,
          name: connection.name,
          deviceType: connection.deviceType,
        },
        localRoomId: connection.localRoomId,
        heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
      });

      const joined = registry.join(connection.id, connection.localRoomId, "local");
      if (!joined.ok) {
        // A full local room is not fatal: pairing by code still works.
        connection.send({
          type: "room",
          roomId: connection.localRoomId,
          kind: "local",
          peers: [],
          truncated: true,
        });
        return;
      }
      connection.send({
        type: "room",
        roomId: connection.localRoomId,
        kind: "local",
        peers: joined.peers,
        truncated: joined.truncated,
      });
      return;
    }

    case "create-invite": {
      const invite = registry.createInvite();
      const joined = registry.join(connection.id, invite.roomId, "invite");
      if (!joined.ok) {
        fail(connection, joined.reason, "Could not open an invite room", message.rid);
        return;
      }
      metrics.invitesCreated++;
      connection.send({
        type: "invite",
        rid: message.rid,
        roomId: invite.roomId,
        code: invite.code,
        token: invite.token,
        expiresAt: invite.expiresAt,
      });
      return;
    }

    case "redeem-invite": {
      const { kind, value } = message.credential;
      const redeemed = registry.redeemInvite(kind, value);
      if (!redeemed.ok) {
        metrics.invitesFailed++;
        fail(
          connection,
          redeemed.reason === "expired" ? "expired" : "not_found",
          redeemed.reason === "expired"
            ? "That code has expired"
            : "No transfer found for that code",
          message.rid,
        );
        return;
      }

      const joined = registry.join(connection.id, redeemed.roomId, "invite");
      if (!joined.ok) {
        fail(connection, joined.reason, "Could not join that room", message.rid);
        return;
      }
      metrics.invitesRedeemed++;
      connection.send({
        type: "room",
        rid: message.rid,
        roomId: redeemed.roomId,
        kind: "invite",
        peers: joined.peers,
        truncated: joined.truncated,
      });
      return;
    }

    case "leave": {
      registry.leave(connection.id, message.roomId);
      return;
    }

    case "signal": {
      // Only relay between peers that share a room. Without this check any
      // peer could spray offers at every other peer on the server.
      if (!registry.sharesRoom(connection.id, message.to)) {
        metrics.signalsDropped++;
        fail(connection, "peer_unreachable", "That peer is not reachable");
        return;
      }
      const target = registry.get(message.to);
      if (!target) {
        metrics.signalsDropped++;
        fail(connection, "peer_unreachable", "That peer has gone");
        return;
      }
      metrics.signalsForwarded++;
      target.send({ type: "signal", from: connection.id, payload: message.payload });
      return;
    }

    case "resume": {
      const waiting = registry.announceSession(connection.id, message.sessionId);
      metrics.sessionsAnnounced++;

      for (const peer of waiting) {
        registry.get(peer.id)?.send({
          type: "session-peer",
          sessionId: message.sessionId,
          peer: {
            id: connection.id,
            name: connection.name,
            deviceType: connection.deviceType,
          },
        });
        connection.send({
          type: "session-peer",
          rid: message.rid,
          sessionId: message.sessionId,
          peer,
        });
        metrics.sessionsRematched++;
      }
      return;
    }

    case "report": {
      metrics.recordConnectionReport(message);
      return;
    }

    case "ping": {
      connection.send({ type: "pong", rid: message.rid });
      return;
    }
  }
}

function ridOf(message: ClientMessage): string | undefined {
  return "rid" in message ? message.rid : undefined;
}

function fail(
  connection: Connection,
  code: ErrorCode,
  message: string,
  rid?: string,
): void {
  connection.send({ type: "error", rid, code, message });
}

function withinRateLimit(connection: Connection, config: Config): boolean {
  const now = Date.now();
  if (now - connection.windowStartedAt >= config.rateLimitWindowMs) {
    connection.windowStartedAt = now;
    connection.messagesInWindow = 0;
  }
  connection.messagesInWindow++;
  return connection.messagesInWindow <= config.rateLimitMessages;
}
