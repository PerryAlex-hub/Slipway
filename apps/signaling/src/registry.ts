import { randomBytes, randomInt } from "node:crypto";
import {
  CODE_LENGTH,
  CODE_TTL_MS,
  MAX_PEERS_PER_LOCAL_ROOM,
  MAX_ROOMS_PER_PEER,
  SESSION_GRACE_MS,
  TOKEN_ALPHABET,
  TOKEN_LENGTH,
  type DeviceType,
  type PeerInfo,
  type RoomKind,
  type ServerMessage,
} from "@slipway/protocol";

export interface PeerHandle {
  readonly id: string;
  readonly name: string;
  readonly deviceType: DeviceType;
  send(message: ServerMessage): void;
}

interface Invite {
  roomId: string;
  code: string;
  token: string;
  expiresAt: number;
}

interface Room {
  kind: RoomKind;
  members: Set<string>;
}

export type JoinFailure =
  | { ok: false; reason: "too_many_rooms" }
  | { ok: false; reason: "room_full" };

export type JoinResult =
  | { ok: true; peers: PeerInfo[]; truncated: boolean }
  | JoinFailure;

/**
 * All signaling state, held in memory.
 *
 * There is no database and nothing is written to disk. A restart drops every
 * room, which is safe by design: clients detect the disconnect, reconnect, and
 * re-announce both their presence and any in-flight transfer sessions.
 *
 * Kept free of transport concerns so it can be tested without sockets.
 */
export class Registry {
  private readonly peers = new Map<string, PeerHandle>();
  private readonly rooms = new Map<string, Room>();
  private readonly peerRooms = new Map<string, Set<string>>();

  private readonly invitesByCode = new Map<string, Invite>();
  private readonly invitesByToken = new Map<string, Invite>();

  /** sessionId -> peers that have announced it, with the time they did. */
  private readonly sessions = new Map<string, Map<string, number>>();

  constructor(private readonly now: () => number = Date.now) {}

  // -------------------------------------------------------------------------
  // Peers
  // -------------------------------------------------------------------------

  add(peer: PeerHandle): void {
    this.peers.set(peer.id, peer);
    this.peerRooms.set(peer.id, new Set());
  }

  get(peerId: string): PeerHandle | undefined {
    return this.peers.get(peerId);
  }

  get peerCount(): number {
    return this.peers.size;
  }

  /** Removes a peer and tells every room it was in. */
  remove(peerId: string): void {
    const rooms = this.peerRooms.get(peerId);
    if (rooms) {
      for (const roomId of rooms) this.detach(peerId, roomId);
    }
    this.peerRooms.delete(peerId);
    this.peers.delete(peerId);

    for (const [sessionId, members] of this.sessions) {
      if (members.delete(peerId) && members.size === 0) {
        this.sessions.delete(sessionId);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Rooms
  // -------------------------------------------------------------------------

  join(peerId: string, roomId: string, kind: RoomKind): JoinResult {
    const peer = this.peers.get(peerId);
    if (!peer) return { ok: false, reason: "too_many_rooms" };

    const joined = this.peerRooms.get(peerId) ?? new Set<string>();
    if (!joined.has(roomId) && joined.size >= MAX_ROOMS_PER_PEER) {
      return { ok: false, reason: "too_many_rooms" };
    }

    let room = this.rooms.get(roomId);
    if (!room) {
      room = { kind, members: new Set() };
      this.rooms.set(roomId, room);
    }

    // Local rooms are shared by everyone behind one public IP, which on campus
    // Wi-Fi or carrier-grade NAT can be hundreds of unrelated people. Cap them
    // so the radar stays usable and the size of a network is not advertised.
    const cap = kind === "local" ? MAX_PEERS_PER_LOCAL_ROOM : Infinity;
    if (!room.members.has(peerId) && room.members.size >= cap) {
      return { ok: false, reason: "room_full" };
    }

    const existing = [...room.members]
      .map((id) => this.peers.get(id))
      .filter((p): p is PeerHandle => p !== undefined)
      .map(toPeerInfo);

    room.members.add(peerId);
    joined.add(roomId);
    this.peerRooms.set(peerId, joined);

    this.broadcast(roomId, { type: "peer-joined", roomId, peer: toPeerInfo(peer) }, peerId);

    return {
      ok: true,
      peers: existing,
      truncated: cap !== Infinity && room.members.size >= cap,
    };
  }

  leave(peerId: string, roomId: string): void {
    this.detach(peerId, roomId);
    this.peerRooms.get(peerId)?.delete(roomId);
  }

  members(roomId: string): string[] {
    return [...(this.rooms.get(roomId)?.members ?? [])];
  }

  /** Sends to everyone in a room, optionally skipping one peer. */
  broadcast(roomId: string, message: ServerMessage, exceptPeerId?: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    for (const memberId of room.members) {
      if (memberId === exceptPeerId) continue;
      this.peers.get(memberId)?.send(message);
    }
  }

  /** True when both peers share at least one room — the check before relaying. */
  sharesRoom(a: string, b: string): boolean {
    const roomsOfA = this.peerRooms.get(a);
    const roomsOfB = this.peerRooms.get(b);
    if (!roomsOfA || !roomsOfB) return false;
    for (const roomId of roomsOfA) {
      if (roomsOfB.has(roomId)) return true;
    }
    return false;
  }

  private detach(peerId: string, roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room || !room.members.delete(peerId)) return;

    if (room.members.size === 0) {
      this.rooms.delete(roomId);
      return;
    }
    this.broadcast(roomId, { type: "peer-left", roomId, peerId });
  }

  // -------------------------------------------------------------------------
  // Invites
  // -------------------------------------------------------------------------

  createInvite(): Invite {
    this.sweep();
    const invite: Invite = {
      roomId: `invite:${randomBytes(12).toString("base64url")}`,
      code: this.mintCode(),
      token: this.mintToken(),
      expiresAt: this.now() + CODE_TTL_MS,
    };
    this.invitesByCode.set(invite.code, invite);
    this.invitesByToken.set(invite.token, invite);
    return invite;
  }

  redeemInvite(
    kind: "code" | "token",
    value: string,
  ): { ok: true; roomId: string } | { ok: false; reason: "not_found" | "expired" } {
    const map = kind === "code" ? this.invitesByCode : this.invitesByToken;
    const invite = map.get(value);
    if (!invite) return { ok: false, reason: "not_found" };
    if (invite.expiresAt <= this.now()) {
      this.dropInvite(invite);
      return { ok: false, reason: "expired" };
    }
    // Deliberately not consumed on redemption: a dropped connection has to be
    // able to rejoin the same room with the same code.
    return { ok: true, roomId: invite.roomId };
  }

  /** Six digits, zero-padded. Retries on the rare collision. */
  private mintCode(): string {
    for (let attempt = 0; attempt < 32; attempt++) {
      const code = String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, "0");
      if (!this.invitesByCode.has(code)) return code;
    }
    throw new Error("Could not allocate a free pairing code");
  }

  private mintToken(): string {
    for (let attempt = 0; attempt < 32; attempt++) {
      let token = "";
      for (let i = 0; i < TOKEN_LENGTH; i++) {
        token += TOKEN_ALPHABET[randomInt(0, TOKEN_ALPHABET.length)];
      }
      if (!this.invitesByToken.has(token)) return token;
    }
    throw new Error("Could not allocate a free room token");
  }

  private dropInvite(invite: Invite): void {
    this.invitesByCode.delete(invite.code);
    this.invitesByToken.delete(invite.token);
  }

  // -------------------------------------------------------------------------
  // Transfer sessions
  // -------------------------------------------------------------------------

  /**
   * Announces an interrupted transfer and returns the peers already waiting on
   * it. This is what lets a transfer resume after both sides have reconnected
   * on new sockets, without the server knowing anything about the file.
   */
  announceSession(peerId: string, sessionId: string): PeerInfo[] {
    this.sweep();
    let members = this.sessions.get(sessionId);
    if (!members) {
      members = new Map();
      this.sessions.set(sessionId, members);
    }
    members.set(peerId, this.now());

    return [...members.keys()]
      .filter((id) => id !== peerId)
      .map((id) => this.peers.get(id))
      .filter((p): p is PeerHandle => p !== undefined)
      .map(toPeerInfo);
  }

  // -------------------------------------------------------------------------
  // Housekeeping
  // -------------------------------------------------------------------------

  /** Drops expired invites and stale session announcements. */
  sweep(): void {
    const now = this.now();

    for (const invite of new Set(this.invitesByCode.values())) {
      if (invite.expiresAt <= now) this.dropInvite(invite);
    }

    for (const [sessionId, members] of this.sessions) {
      for (const [peerId, announcedAt] of members) {
        if (now - announcedAt > SESSION_GRACE_MS || !this.peers.has(peerId)) {
          members.delete(peerId);
        }
      }
      if (members.size === 0) this.sessions.delete(sessionId);
    }
  }

  stats(): { peers: number; rooms: number; invites: number; sessions: number } {
    return {
      peers: this.peers.size,
      rooms: this.rooms.size,
      invites: this.invitesByCode.size,
      sessions: this.sessions.size,
    };
  }
}

function toPeerInfo(peer: PeerHandle): PeerInfo {
  return { id: peer.id, name: peer.name, deviceType: peer.deviceType };
}
