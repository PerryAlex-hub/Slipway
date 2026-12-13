import {
  MAX_CHUNK_SIZE,
  MIN_CHUNK_SIZE,
  TARGET_CHUNK_COUNT,
} from "./constants.js";

/** Rounds up to the next power of two. */
function nextPowerOfTwo(n: number): number {
  if (n <= 1) return 1;
  return 2 ** Math.ceil(Math.log2(n));
}

/**
 * Picks a chunk size for a file.
 *
 * Fixed chunk sizes do not work across the range of files Slipway targets. At
 * 256 KB a 100 GB file needs 400,000 chunks, and its manifest — one hash per
 * chunk — would be about 13 MB that has to transfer before a single byte of
 * payload. Scaling with file size keeps the manifest small at every size.
 *
 * The result is a power of two clamped to [256 KiB, 8 MiB], so a 100 GB file
 * uses 8 MiB chunks (~12,500 of them, a ~400 KB manifest) while a 2 MB file
 * still uses 256 KiB chunks and resumes at fine granularity.
 */
export function chunkSizeFor(fileSize: number): number {
  if (!Number.isFinite(fileSize) || fileSize < 0) {
    throw new RangeError(`Invalid file size: ${fileSize}`);
  }
  const ideal = nextPowerOfTwo(Math.ceil(fileSize / TARGET_CHUNK_COUNT));
  return Math.min(MAX_CHUNK_SIZE, Math.max(MIN_CHUNK_SIZE, ideal));
}

/** Number of chunks a file of this size splits into. Empty files have none. */
export function chunkCountFor(fileSize: number, chunkSize: number): number {
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
    throw new RangeError(`Invalid chunk size: ${chunkSize}`);
  }
  if (!Number.isFinite(fileSize) || fileSize < 0) {
    throw new RangeError(`Invalid file size: ${fileSize}`);
  }
  return Math.ceil(fileSize / chunkSize);
}

/** Byte range covered by a chunk. The final chunk is usually short. */
export function chunkRange(
  index: number,
  chunkSize: number,
  fileSize: number,
): { start: number; end: number; length: number } {
  const count = chunkCountFor(fileSize, chunkSize);
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new RangeError(`Chunk index ${index} out of range (0..${count - 1})`);
  }
  const start = index * chunkSize;
  const end = Math.min(start + chunkSize, fileSize);
  return { start, end, length: end - start };
}

/**
 * How many bytes the chunks in a bitmap account for.
 *
 * Not just `received * chunkSize`: the final chunk of a file is usually
 * short, so a bitmap that includes it would overstate the total. This is what
 * tells a resumed transfer how much it can skip.
 */
export function bytesHeldBy(
  bitmap: ChunkBitmap,
  chunkSize: number,
  fileSize: number,
): number {
  let total = 0;
  for (let index = 0; index < bitmap.size; index++) {
    if (bitmap.has(index)) total += chunkRange(index, chunkSize, fileSize).length;
  }
  return total;
}

/**
 * Tracks which chunks have arrived.
 *
 * This is the whole of a transfer's resumable state. For a 100 GB file it is
 * about 1.5 KB, small enough to persist after every chunk and to send in full
 * when reconnecting, which is what makes resume cheap.
 */
export class ChunkBitmap {
  readonly size: number;
  private readonly bits: Uint8Array;
  private count = 0;

  constructor(size: number, bits?: Uint8Array) {
    if (!Number.isInteger(size) || size < 0) {
      throw new RangeError(`Invalid bitmap size: ${size}`);
    }
    const byteLength = Math.ceil(size / 8);
    if (bits && bits.length !== byteLength) {
      throw new RangeError(
        `Bitmap needs ${byteLength} bytes for ${size} chunks, got ${bits.length}`,
      );
    }
    this.size = size;
    this.bits = bits ? new Uint8Array(bits) : new Uint8Array(byteLength);
    if (bits) {
      for (let i = 0; i < size; i++) if (this.has(i)) this.count++;
    }
  }

  has(index: number): boolean {
    this.assertIndex(index);
    return ((this.bits[index >> 3] ?? 0) & (1 << (index & 7))) !== 0;
  }

  add(index: number): void {
    this.assertIndex(index);
    if (this.has(index)) return;
    this.bits[index >> 3] = (this.bits[index >> 3] ?? 0) | (1 << (index & 7));
    this.count++;
  }

  /** How many chunks have arrived. */
  get received(): number {
    return this.count;
  }

  get complete(): boolean {
    return this.count === this.size;
  }

  /** Indices still outstanding — exactly what the sender needs to transmit. */
  *missing(): Generator<number> {
    for (let i = 0; i < this.size; i++) {
      if (!this.has(i)) yield i;
    }
  }

  /** Raw bytes, for persistence or for sending to the other peer. */
  toBytes(): Uint8Array {
    return new Uint8Array(this.bits);
  }

  private assertIndex(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.size) {
      throw new RangeError(`Chunk index ${index} out of range (0..${this.size - 1})`);
    }
  }
}
