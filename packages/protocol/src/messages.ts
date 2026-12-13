import { z } from "zod";
import {
  CODE_LENGTH,
  PROTOCOL_VERSION,
  TOKEN_ALPHABET,
  TOKEN_LENGTH,
} from "./constants.js";

/**
 * Signaling messages.
 *
 * The server's entire job is pairing: it introduces two peers and forwards
 * opaque blobs between them until they have a direct connection. It never sees
 * file data, and it never parses the contents of a `signal` payload.
 */

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

export const deviceTypeSchema = z.enum([
  "mobile",
  "tablet",
  "desktop",
  "unknown",
]);
export type DeviceType = z.infer<typeof deviceTypeSchema>;

/** How a room came to exist. Clients render each kind differently. */
export const roomKindSchema = z.enum(["local", "invite"]);
export type RoomKind = z.infer<typeof roomKindSchema>;

export const peerIdSchema = z.uuid();
export const roomIdSchema = z.string().min(1).max(64);
export const sessionIdSchema = z.string().regex(/^[0-9a-f]{64}$/, {
  message: "Session id must be a 64-character hex hash",
});

export const pairingCodeSchema = z
  .string()
  .regex(new RegExp(`^[0-9]{${CODE_LENGTH}}$`), {
    message: `Pairing code must be ${CODE_LENGTH} digits`,
  });

export const roomTokenSchema = z
  .string()
  .regex(new RegExp(`^[${TOKEN_ALPHABET}]{${TOKEN_LENGTH}}$`), {
    message: `Room token must be ${TOKEN_LENGTH} characters`,
  });

export const peerInfoSchema = z.object({
  id: peerIdSchema,
  /** Human-readable label, e.g. "Golden Hedgehog". Assigned by the server. */
  name: z.string().min(1).max(64),
  deviceType: deviceTypeSchema,
});
export type PeerInfo = z.infer<typeof peerInfoSchema>;

/** Whether a peer connection was established, and how. */
export const connectionOutcomeSchema = z.enum(["connected", "failed", "timeout"]);
export type ConnectionOutcome = z.infer<typeof connectionOutcomeSchema>;

/** ICE candidate type that won. `relay` would mean a TURN server was used. */
export const candidateTypeSchema = z.enum([
  "host",
  "srflx",
  "prflx",
  "relay",
  "none",
]);
export type CandidateType = z.infer<typeof candidateTypeSchema>;

export const networkTypeSchema = z.enum([
  "wifi",
  "cellular",
  "ethernet",
  "unknown",
]);
export type NetworkType = z.infer<typeof networkTypeSchema>;

export const ipVersionSchema = z.enum(["ipv4", "ipv6", "unknown"]);
export type IpVersion = z.infer<typeof ipVersionSchema>;

export const errorCodeSchema = z.enum([
  "bad_request",
  "unsupported_version",
  "not_found",
  "expired",
  "rate_limited",
  "room_full",
  "too_many_rooms",
  "peer_unreachable",
  "internal",
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/**
 * Optional request id. When a client sets one, the server echoes it on the
 * reply so the client can correlate without tracking message order.
 */
const rid = z.string().min(1).max(64).optional();

// ---------------------------------------------------------------------------
// Client -> server
// ---------------------------------------------------------------------------

export const clientMessageSchema = z.discriminatedUnion("type", [
  /** First message on every connection. Answered with `welcome`. */
  z.object({
    type: z.literal("hello"),
    rid,
    protocolVersion: z.literal(PROTOCOL_VERSION),
    deviceType: deviceTypeSchema,
  }),

  /** Create a room reachable by pairing code or link/QR token. */
  z.object({
    type: z.literal("create-invite"),
    rid,
  }),

  /** Join a room using a code or a link/QR token. */
  z.object({
    type: z.literal("redeem-invite"),
    rid,
    credential: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("code"), value: pairingCodeSchema }),
      z.object({ kind: z.literal("token"), value: roomTokenSchema }),
    ]),
  }),

  z.object({
    type: z.literal("leave"),
    rid,
    roomId: roomIdSchema,
  }),

  /**
   * Forward an opaque payload to one peer. Carries SDP offers, answers and ICE
   * candidates; the server treats it as bytes.
   */
  z.object({
    type: z.literal("signal"),
    to: peerIdSchema,
    payload: z.unknown(),
  }),

  /**
   * Re-announce an interrupted transfer. When both peers announce the same
   * session id, the server reintroduces them so the transfer can resume.
   */
  z.object({
    type: z.literal("resume"),
    rid,
    sessionId: sessionIdSchema,
  }),

  /**
   * Reports how connection establishment went.
   *
   * Slipway runs without a TURN relay, so the share of direct connections that
   * succeed decides whether the product works at all. This is the only
   * telemetry the server collects, it is aggregate-only, and it carries no
   * addresses or identifiers.
   */
  z.object({
    type: z.literal("report"),
    rid,
    outcome: connectionOutcomeSchema,
    candidateType: candidateTypeSchema,
    networkType: networkTypeSchema,
    ipVersion: ipVersionSchema,
    elapsedMs: z.number().int().nonnegative().max(600_000),
  }),

  z.object({
    type: z.literal("ping"),
    rid,
  }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

// ---------------------------------------------------------------------------
// Server -> client
// ---------------------------------------------------------------------------

export const serverMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("welcome"),
    rid,
    protocolVersion: z.literal(PROTOCOL_VERSION),
    self: peerInfoSchema,
    /**
     * Room shared with other peers behind the same public IP — the radar. The
     * server derives it from a hash of the connection's source address.
     */
    localRoomId: roomIdSchema,
    heartbeatIntervalMs: z.number().int().positive(),
  }),

  /** Full membership snapshot, sent on joining and never partially. */
  z.object({
    type: z.literal("room"),
    rid,
    roomId: roomIdSchema,
    kind: roomKindSchema,
    peers: z.array(peerInfoSchema),
    /** True when membership was capped, so the client can say so. */
    truncated: z.boolean(),
  }),

  z.object({
    type: z.literal("peer-joined"),
    roomId: roomIdSchema,
    peer: peerInfoSchema,
  }),

  z.object({
    type: z.literal("peer-left"),
    roomId: roomIdSchema,
    peerId: peerIdSchema,
  }),

  z.object({
    type: z.literal("invite"),
    rid,
    roomId: roomIdSchema,
    code: pairingCodeSchema,
    token: roomTokenSchema,
    expiresAt: z.number().int().positive(),
  }),

  z.object({
    type: z.literal("signal"),
    from: peerIdSchema,
    payload: z.unknown(),
  }),

  /** The other side of a resumable transfer is back online. */
  z.object({
    type: z.literal("session-peer"),
    rid,
    sessionId: sessionIdSchema,
    peer: peerInfoSchema,
  }),

  z.object({
    type: z.literal("error"),
    rid,
    code: errorCodeSchema,
    message: z.string(),
  }),

  z.object({
    type: z.literal("pong"),
    rid,
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function parseWith<T>(schema: z.ZodType<T>, raw: string): ParseResult<T> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Message is not valid JSON" };
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path.join(".");
    return {
      ok: false,
      error: path
        ? `${path}: ${first?.message ?? "invalid"}`
        : (first?.message ?? "Message failed validation"),
    };
  }
  return { ok: true, value: result.data };
}

/** Parses an inbound client message. Never throws. */
export function parseClientMessage(raw: string): ParseResult<ClientMessage> {
  return parseWith(clientMessageSchema, raw);
}

/** Parses an inbound server message. Never throws. */
export function parseServerMessage(raw: string): ParseResult<ServerMessage> {
  return parseWith(serverMessageSchema, raw);
}

export function encode(message: ClientMessage | ServerMessage): string {
  return JSON.stringify(message);
}
