import { describe, expect, it } from "vitest";
import {
  ChunkBitmap,
  bytesHeldBy,
  chunkCountFor,
  chunkRange,
  chunkSizeFor,
} from "./chunking.js";
import { MAX_CHUNK_SIZE, MIB, MIN_CHUNK_SIZE } from "./constants.js";

describe("chunkSizeFor", () => {
  it("uses the minimum for small files", () => {
    expect(chunkSizeFor(0)).toBe(MIN_CHUNK_SIZE);
    expect(chunkSizeFor(1024)).toBe(MIN_CHUNK_SIZE);
    expect(chunkSizeFor(50 * MIB)).toBe(MIN_CHUNK_SIZE);
  });

  it("caps at the maximum for very large files", () => {
    expect(chunkSizeFor(100 * 1000 ** 3)).toBe(MAX_CHUNK_SIZE);
    expect(chunkSizeFor(5 * 1000 ** 4)).toBe(MAX_CHUNK_SIZE);
  });

  it("always returns a power of two within bounds", () => {
    for (const size of [0, 1, 1e6, 1e8, 1e9, 1e10, 1e12, 1e15]) {
      const chunk = chunkSizeFor(size);
      expect(Number.isInteger(Math.log2(chunk))).toBe(true);
      expect(chunk).toBeGreaterThanOrEqual(MIN_CHUNK_SIZE);
      expect(chunk).toBeLessThanOrEqual(MAX_CHUNK_SIZE);
    }
  });

  it("keeps the manifest small at every file size", () => {
    // One 32-byte hash per chunk. The manifest has to transfer before any
    // payload does, so it must stay small even for enormous files.
    for (const size of [1e6, 1e9, 1e11, 1e12, 1e13]) {
      const chunks = chunkCountFor(size, chunkSizeFor(size));
      expect(chunks * 32).toBeLessThan(50 * MIB);
    }
  });

  it("rejects nonsense sizes", () => {
    expect(() => chunkSizeFor(-1)).toThrow(RangeError);
    expect(() => chunkSizeFor(Number.NaN)).toThrow(RangeError);
  });
});

describe("chunkCountFor", () => {
  it("rounds up partial chunks", () => {
    expect(chunkCountFor(0, 1024)).toBe(0);
    expect(chunkCountFor(1, 1024)).toBe(1);
    expect(chunkCountFor(1024, 1024)).toBe(1);
    expect(chunkCountFor(1025, 1024)).toBe(2);
  });

  it("rejects invalid chunk sizes", () => {
    expect(() => chunkCountFor(100, 0)).toThrow(RangeError);
    expect(() => chunkCountFor(100, -5)).toThrow(RangeError);
  });
});

describe("chunkRange", () => {
  it("covers the file exactly, with a short final chunk", () => {
    const fileSize = 2500;
    const chunkSize = 1024;
    const count = chunkCountFor(fileSize, chunkSize);
    expect(count).toBe(3);

    const ranges = Array.from({ length: count }, (_, i) =>
      chunkRange(i, chunkSize, fileSize),
    );
    expect(ranges[0]).toEqual({ start: 0, end: 1024, length: 1024 });
    expect(ranges[2]).toEqual({ start: 2048, end: 2500, length: 452 });
    expect(ranges.reduce((sum, r) => sum + r.length, 0)).toBe(fileSize);
  });

  it("rejects out-of-range indices", () => {
    expect(() => chunkRange(3, 1024, 2500)).toThrow(RangeError);
    expect(() => chunkRange(-1, 1024, 2500)).toThrow(RangeError);
  });
});

describe("ChunkBitmap", () => {
  it("tracks arrivals and reports what is missing", () => {
    const bitmap = new ChunkBitmap(10);
    expect(bitmap.received).toBe(0);
    expect(bitmap.complete).toBe(false);

    bitmap.add(0);
    bitmap.add(3);
    bitmap.add(3); // repeats must not double-count
    expect(bitmap.received).toBe(2);
    expect(bitmap.has(3)).toBe(true);
    expect(bitmap.has(4)).toBe(false);
    expect([...bitmap.missing()]).toEqual([1, 2, 4, 5, 6, 7, 8, 9]);
  });

  it("becomes complete once every chunk has arrived", () => {
    const bitmap = new ChunkBitmap(5);
    for (let i = 0; i < 5; i++) bitmap.add(i);
    expect(bitmap.complete).toBe(true);
    expect([...bitmap.missing()]).toEqual([]);
  });

  it("round-trips through bytes, which is how resume works", () => {
    const original = new ChunkBitmap(20);
    for (const i of [0, 7, 8, 19]) original.add(i);

    const restored = new ChunkBitmap(20, original.toBytes());
    expect(restored.received).toBe(4);
    expect([...restored.missing()]).toEqual([...original.missing()]);
    expect(restored.has(19)).toBe(true);
  });

  it("stays tiny for a 100 GB transfer", () => {
    const size = 100 * 1000 ** 3;
    const count = chunkCountFor(size, chunkSizeFor(size));
    expect(new ChunkBitmap(count).toBytes().byteLength).toBeLessThan(4096);
  });

  it("rejects a byte array of the wrong length", () => {
    expect(() => new ChunkBitmap(20, new Uint8Array(2))).toThrow(RangeError);
  });

  it("rejects out-of-range indices", () => {
    const bitmap = new ChunkBitmap(4);
    expect(() => bitmap.add(4)).toThrow(RangeError);
    expect(() => bitmap.has(-1)).toThrow(RangeError);
  });

  it("counts held bytes without overstating a short final chunk", () => {
    // 10 chunks, the last one a quarter full.
    const chunkSize = 1024;
    const fileSize = chunkSize * 9 + 256;
    const bitmap = new ChunkBitmap(chunkCountFor(fileSize, chunkSize));

    expect(bytesHeldBy(bitmap, chunkSize, fileSize)).toBe(0);

    bitmap.add(0);
    bitmap.add(1);
    expect(bytesHeldBy(bitmap, chunkSize, fileSize)).toBe(2048);

    // The final chunk contributes 256, not a whole 1024.
    bitmap.add(9);
    expect(bytesHeldBy(bitmap, chunkSize, fileSize)).toBe(2304);

    for (const index of [...bitmap.missing()]) bitmap.add(index);
    expect(bytesHeldBy(bitmap, chunkSize, fileSize)).toBe(fileSize);
  });
});
