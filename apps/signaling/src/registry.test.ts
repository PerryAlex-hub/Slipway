import { randomUUID } from "node:crypto";
import {
  CODE_TTL_MS,
  MAX_PEERS_PER_LOCAL_ROOM,
  MAX_ROOMS_PER_PEER,
  SESSION_GRACE_MS,
  type ServerMessage,
} from "@slipway/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { Registry, type PeerHandle } from "./registry.js";

class FakePeer implements PeerHandle {
  readonly id = randomUUID();
  readonly sent: ServerMessage[] = [];
  constructor(
    readonly name = "Golden Hedgehog",
    readonly deviceType: PeerHandle["deviceType"] = "mobile",
  ) {}
  send(message: ServerMessage): void {
    this.sent.push(message);
  }
  typesSent(): string[] {
    return this.sent.map((m) => m.type);
  }
}

let clock = 1_700_000_000_000;
const now = () => clock;

beforeEach(() => {
  clock = 1_700_000_000_000;
});

describe("rooms", () => {
  it("returns existing members and tells them about the newcomer", () => {
    const registry = new Registry(now);
    const alice = new FakePeer("Swift Otter");
    const bob = new FakePeer("Quiet Lynx");
    registry.add(alice);
    registry.add(bob);

    registry.join(alice.id, "local:abc", "local");
    const result = registry.join(bob.id, "local:abc", "local");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.peers.map((p) => p.id)).toEqual([alice.id]);
      expect(result.peers[0]?.name).toBe("Swift Otter");
    }
    expect(alice.typesSent()).toEqual(["peer-joined"]);
    // The newcomer learns about others from the join result, not a broadcast.
    expect(bob.typesSent()).toEqual([]);
  });

  it("tells the room when a peer disconnects", () => {
    const registry = new Registry(now);
    const alice = new FakePeer();
    const bob = new FakePeer();
    registry.add(alice);
    registry.add(bob);
    registry.join(alice.id, "local:abc", "local");
    registry.join(bob.id, "local:abc", "local");
    alice.sent.length = 0;

    registry.remove(bob.id);

    expect(alice.sent).toContainEqual({
      type: "peer-left",
      roomId: "local:abc",
      peerId: bob.id,
    });
  });

  it("caps local rooms so a shared public IP cannot flood the radar", () => {
    const registry = new Registry(now);
    for (let i = 0; i < MAX_PEERS_PER_LOCAL_ROOM; i++) {
      const peer = new FakePeer();
      registry.add(peer);
      expect(registry.join(peer.id, "local:crowded", "local").ok).toBe(true);
    }

    const extra = new FakePeer();
    registry.add(extra);
    const result = registry.join(extra.id, "local:crowded", "local");
    expect(result).toEqual({ ok: false, reason: "room_full" });
  });

  it("does not cap invite rooms", () => {
    const registry = new Registry(now);
    const invite = registry.createInvite();
    for (let i = 0; i < MAX_PEERS_PER_LOCAL_ROOM + 5; i++) {
      const peer = new FakePeer();
      registry.add(peer);
      expect(registry.join(peer.id, invite.roomId, "invite").ok).toBe(true);
    }
  });

  it("limits how many rooms one peer can hold open", () => {
    const registry = new Registry(now);
    const peer = new FakePeer();
    registry.add(peer);
    for (let i = 0; i < MAX_ROOMS_PER_PEER; i++) {
      expect(registry.join(peer.id, `invite:${i}`, "invite").ok).toBe(true);
    }
    expect(registry.join(peer.id, "invite:one-too-many", "invite")).toEqual({
      ok: false,
      reason: "too_many_rooms",
    });
  });

  it("forgets a room once the last peer leaves", () => {
    const registry = new Registry(now);
    const peer = new FakePeer();
    registry.add(peer);
    registry.join(peer.id, "local:abc", "local");
    expect(registry.stats().rooms).toBe(1);

    registry.leave(peer.id, "local:abc");
    expect(registry.stats().rooms).toBe(0);
  });
});

describe("sharesRoom", () => {
  it("is the gate on relaying signals between peers", () => {
    const registry = new Registry(now);
    const alice = new FakePeer();
    const bob = new FakePeer();
    const stranger = new FakePeer();
    for (const p of [alice, bob, stranger]) registry.add(p);

    registry.join(alice.id, "invite:x", "invite");
    registry.join(bob.id, "invite:x", "invite");
    registry.join(stranger.id, "invite:y", "invite");

    expect(registry.sharesRoom(alice.id, bob.id)).toBe(true);
    expect(registry.sharesRoom(alice.id, stranger.id)).toBe(false);
    expect(registry.sharesRoom(alice.id, randomUUID())).toBe(false);
  });
});

describe("invites", () => {
  it("issues a distinct code and token for one room", () => {
    const registry = new Registry(now);
    const invite = registry.createInvite();

    expect(invite.code).toMatch(/^[0-9]{6}$/);
    expect(invite.token).toMatch(/^[A-Z2-9]{6}$/);
    expect(registry.redeemInvite("code", invite.code)).toEqual({
      ok: true,
      roomId: invite.roomId,
    });
    expect(registry.redeemInvite("token", invite.token)).toEqual({
      ok: true,
      roomId: invite.roomId,
    });
  });

  it("stays redeemable after use, so a dropped peer can rejoin", () => {
    const registry = new Registry(now);
    const invite = registry.createInvite();
    registry.redeemInvite("code", invite.code);
    expect(registry.redeemInvite("code", invite.code).ok).toBe(true);
  });

  it("reports an unknown code as not found", () => {
    const registry = new Registry(now);
    expect(registry.redeemInvite("code", "000000")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("expires a code once its lifetime passes", () => {
    const registry = new Registry(now);
    const invite = registry.createInvite();

    clock += CODE_TTL_MS - 1;
    expect(registry.redeemInvite("code", invite.code).ok).toBe(true);

    clock += 2;
    expect(registry.redeemInvite("code", invite.code)).toEqual({
      ok: false,
      reason: "expired",
    });
    // Both lookups are dropped together, not just the one that was used.
    expect(registry.redeemInvite("token", invite.token)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("sweeps expired invites out of memory", () => {
    const registry = new Registry(now);
    registry.createInvite();
    expect(registry.stats().invites).toBe(1);

    clock += CODE_TTL_MS + 1;
    registry.sweep();
    expect(registry.stats().invites).toBe(0);
  });
});

describe("transfer sessions", () => {
  const sessionId = "a".repeat(64);

  it("finds no one when the first peer announces", () => {
    const registry = new Registry(now);
    const alice = new FakePeer();
    registry.add(alice);
    expect(registry.announceSession(alice.id, sessionId)).toEqual([]);
  });

  it("reintroduces two peers that announce the same session", () => {
    const registry = new Registry(now);
    const alice = new FakePeer("Swift Otter");
    const bob = new FakePeer("Quiet Lynx");
    registry.add(alice);
    registry.add(bob);

    registry.announceSession(alice.id, sessionId);
    const matched = registry.announceSession(bob.id, sessionId);

    expect(matched.map((p) => p.id)).toEqual([alice.id]);
  });

  it("keeps different transfers apart", () => {
    const registry = new Registry(now);
    const alice = new FakePeer();
    const bob = new FakePeer();
    registry.add(alice);
    registry.add(bob);

    registry.announceSession(alice.id, "a".repeat(64));
    expect(registry.announceSession(bob.id, "b".repeat(64))).toEqual([]);
  });

  it("forgets an announcement once the grace period lapses", () => {
    const registry = new Registry(now);
    const alice = new FakePeer();
    const bob = new FakePeer();
    registry.add(alice);
    registry.add(bob);

    registry.announceSession(alice.id, sessionId);
    clock += SESSION_GRACE_MS + 1;

    expect(registry.announceSession(bob.id, sessionId)).toEqual([]);
    expect(registry.stats().sessions).toBe(1);
  });

  it("drops a peer's sessions when it disconnects", () => {
    const registry = new Registry(now);
    const alice = new FakePeer();
    registry.add(alice);
    registry.announceSession(alice.id, sessionId);

    registry.remove(alice.id);
    expect(registry.stats().sessions).toBe(0);
  });
});
