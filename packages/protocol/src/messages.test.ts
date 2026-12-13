import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "./constants.js";
import { displayNameFor } from "./names.js";
import {
  encode,
  parseClientMessage,
  parseServerMessage,
  type ClientMessage,
} from "./messages.js";

const hello: ClientMessage = {
  type: "hello",
  protocolVersion: PROTOCOL_VERSION,
  deviceType: "mobile",
};

describe("parseClientMessage", () => {
  it("accepts a well-formed message", () => {
    const result = parseClientMessage(encode(hello));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.type).toBe("hello");
  });

  it("rejects malformed JSON without throwing", () => {
    const result = parseClientMessage("{not json");
    expect(result).toEqual({ ok: false, error: "Message is not valid JSON" });
  });

  it("rejects an unknown message type", () => {
    const result = parseClientMessage(JSON.stringify({ type: "drop-table" }));
    expect(result.ok).toBe(false);
  });

  it("rejects a mismatched protocol version", () => {
    const result = parseClientMessage(
      JSON.stringify({ ...hello, protocolVersion: 999 }),
    );
    expect(result.ok).toBe(false);
  });

  it("rejects a peer id that is not a uuid", () => {
    const result = parseClientMessage(
      JSON.stringify({ type: "signal", to: "../../etc/passwd", payload: {} }),
    );
    expect(result.ok).toBe(false);
  });

  it("names the offending field so clients can debug", () => {
    const result = parseClientMessage(
      JSON.stringify({ type: "hello", protocolVersion: PROTOCOL_VERSION, deviceType: "fridge" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("deviceType");
  });

  describe("pairing codes", () => {
    const redeem = (value: string) =>
      parseClientMessage(
        JSON.stringify({
          type: "redeem-invite",
          credential: { kind: "code", value },
        }),
      );

    it("accepts six digits, including leading zeros", () => {
      expect(redeem("000123").ok).toBe(true);
      expect(redeem("948201").ok).toBe(true);
    });

    it("rejects wrong lengths and non-digits", () => {
      expect(redeem("12345").ok).toBe(false);
      expect(redeem("1234567").ok).toBe(false);
      expect(redeem("12a456").ok).toBe(false);
      expect(redeem("").ok).toBe(false);
    });
  });

  describe("room tokens", () => {
    const redeem = (value: string) =>
      parseClientMessage(
        JSON.stringify({
          type: "redeem-invite",
          credential: { kind: "token", value },
        }),
      );

    it("accepts tokens from the unambiguous alphabet", () => {
      expect(redeem("K7F2QX").ok).toBe(true);
    });

    it("rejects easily confused characters", () => {
      // I, L, O and 0/1 are excluded so codes survive being read aloud.
      expect(redeem("K7F2QI").ok).toBe(false);
      expect(redeem("K7F2Q0").ok).toBe(false);
      expect(redeem("k7f2qx").ok).toBe(false);
    });
  });

  it("accepts a connection report", () => {
    const result = parseClientMessage(
      JSON.stringify({
        type: "report",
        outcome: "connected",
        candidateType: "srflx",
        networkType: "cellular",
        ipVersion: "ipv6",
        elapsedMs: 1840,
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("rejects a session id that is not a hash", () => {
    const result = parseClientMessage(
      JSON.stringify({ type: "resume", sessionId: "nope" }),
    );
    expect(result.ok).toBe(false);
  });
});

describe("parseServerMessage", () => {
  it("round-trips a welcome", () => {
    const id = randomUUID();
    const raw = encode({
      type: "welcome",
      protocolVersion: PROTOCOL_VERSION,
      self: { id, name: displayNameFor(id), deviceType: "desktop" },
      localRoomId: "local:abc123",
      heartbeatIntervalMs: 30_000,
    });

    const result = parseServerMessage(raw);
    expect(result.ok).toBe(true);
    if (result.ok && result.value.type === "welcome") {
      expect(result.value.self.id).toBe(id);
    }
  });
});

describe("displayNameFor", () => {
  it("is stable for the same peer id", () => {
    const id = randomUUID();
    expect(displayNameFor(id)).toBe(displayNameFor(id));
  });

  it("produces two capitalised words", () => {
    expect(displayNameFor(randomUUID())).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  });

  it("spreads across the name space rather than clustering", () => {
    const names = new Set(
      Array.from({ length: 500 }, () => displayNameFor(randomUUID())),
    );
    expect(names.size).toBeGreaterThan(300);
  });
});
