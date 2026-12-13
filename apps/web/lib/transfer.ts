import {
  BUFFER_HIGH_WATER,
  BUFFER_LOW_WATER,
  ChunkBitmap,
  WIRE_FRAME_SIZE,
  bytesHeldBy,
  chunkCountFor,
  chunkRange,
  chunkSizeFor,
} from "@slipway/protocol";
import {
  dropPartial,
  loadPartial,
  savePartial,
  transferIdFor,
  type Partial,
} from "./partials";
import { openSink, reopenSink, type FileSink, type SinkKind } from "./sink";

/**
 * File transfer over an open data channel.
 *
 * Neither side holds the file in memory. The sender hashes each chunk as it
 * reads it; the receiver writes each verified chunk straight to its sink at
 * the right offset.
 *
 * A transfer is resumable because the receiver persists one bit per chunk as
 * it goes. Offered the same file again, it reopens the partially written file
 * and tells the sender which chunks it already holds, and the sender skips
 * them. Nothing else is needed: the bitmap is the whole of the state.
 *
 * Still missing: the manifest with BLAKE3 hashes, and folder transfers.
 */

export interface Progress {
  bytes: number;
  totalBytes: number;
  chunks: number;
  totalChunks: number;
  bytesPerSecond: number;
  /** Bytes that were already present when this run started. */
  carried: number;
}

export interface ReceivedFile {
  name: string;
  size: number;
  /** Null when the bytes went straight to a path the user chose. */
  blob: Blob | null;
  where: SinkKind;
}

/** What a receiver already holds from an earlier attempt. */
export interface ResumeOffer {
  chunks: number;
  totalChunks: number;
  bytes: number;
}

export interface IncomingOffer {
  name: string;
  size: number;
  /** Null when this is a fresh file rather than a second attempt. */
  resume: ResumeOffer | null;
  /** Resolves once somewhere to write has been opened. */
  accept: () => Promise<void>;
  decline: () => void;
}

type Control =
  | {
      t: "offer";
      transferId: string;
      name: string;
      size: number;
      chunkSize: number;
      chunkCount: number;
    }
  | { t: "accept"; have?: string }
  | { t: "decline" }
  | { t: "chunk"; index: number; length: number; digest: string }
  | { t: "end" }
  | { t: "text"; body: string }
  | { t: "cancel"; reason: string };

type Acceptance = { ok: false } | { ok: true; have: ChunkBitmap | null };

export interface TransferHandlers {
  onIncomingOffer?: (offer: IncomingOffer) => void;
  onProgress?: (progress: Progress) => void;
  onReceived?: (file: ReceivedFile) => void;
  onText?: (text: ReceivedText) => void;
  onSent?: () => void;
  onDeclined?: () => void;
  onError?: (error: Error) => void;
}

export interface ReceivedText {
  body: string;
  at: number;
}

/** How often the chunk bitmap is written to storage while receiving. */
const PERSIST_INTERVAL_MS = 1500;

export class TransferSession {
  private readonly channel: RTCDataChannel;
  private readonly handlers: TransferHandlers;

  private cancelled = false;
  private accepted?: (acceptance: Acceptance) => void;

  // Receiving state.
  private incoming?: Extract<Control, { t: "offer" }>;
  private pendingChunk: Extract<Control, { t: "chunk" }> | undefined;
  private pendingFrames: ArrayBuffer[] = [];
  private pendingBytes = 0;
  private sink: FileSink | undefined;
  private bitmap?: ChunkBitmap;
  private writes: Array<Promise<void>> = [];
  private carried = 0;
  private receivedBytes = 0;
  private startedAt = 0;
  private lastPersist = 0;

  constructor(channel: RTCDataChannel, handlers: TransferHandlers) {
    this.channel = channel;
    this.handlers = handlers;
    channel.binaryType = "arraybuffer";
    channel.addEventListener("message", (event) => this.onMessage(event));
    channel.addEventListener("close", () => {
      if (this.incoming && this.receivedBytes < this.incoming.size) {
        // Keep what arrived, so the next attempt can carry on from here.
        void this.preserve();
        this.fail(new Error("The connection closed mid-transfer"));
      }
    });
  }

  /** Offers a file, waits for the other side to accept, then sends it. */
  async send(file: File): Promise<void> {
    const chunkSize = chunkSizeFor(file.size);
    const chunkCount = chunkCountFor(file.size, chunkSize);

    this.post({
      t: "offer",
      transferId: await transferIdFor(file),
      name: file.name,
      size: file.size,
      chunkSize,
      chunkCount,
    });

    const acceptance = await new Promise<Acceptance>((resolve) => {
      this.accepted = resolve;
    });
    if (!acceptance.ok) {
      this.handlers.onDeclined?.();
      return;
    }

    // Anything the receiver already holds is skipped. On a fresh transfer
    // this is simply empty.
    const have = acceptance.have;
    const carried = have ? bytesHeldBy(have, chunkSize, file.size) : 0;

    const startedAt = performance.now();
    let sent = 0;

    for (let index = 0; index < chunkCount; index++) {
      if (this.cancelled) throw new Error("Transfer cancelled");
      if (have?.has(index)) continue;

      const { start, end } = chunkRange(index, chunkSize, file.size);
      const buffer = await file.slice(start, end).arrayBuffer();

      this.post({
        t: "chunk",
        index,
        length: buffer.byteLength,
        digest: await sha256Hex(buffer),
      });

      for (let offset = 0; offset < buffer.byteLength; offset += WIRE_FRAME_SIZE) {
        await this.waitForDrain();
        const frame = buffer.slice(offset, offset + WIRE_FRAME_SIZE);
        this.channel.send(frame);
        sent += frame.byteLength;
      }

      this.handlers.onProgress?.({
        bytes: carried + sent,
        totalBytes: file.size,
        chunks: index + 1,
        totalChunks: chunkCount,
        // Rate reflects this run only; carried bytes cost no time.
        bytesPerSecond: rate(sent, startedAt),
        carried,
      });
    }

    // Drain fully before the footer, or it overtakes queued payload frames.
    await this.waitForDrain(0);
    this.post({ t: "end" });
    this.handlers.onSent?.();
  }

  /**
   * Sends a text message.
   *
   * No accept step and no chunking: it is one control frame, so it lands the
   * moment the channel is open. A link pasted from a phone should not need
   * the same ceremony as a 2 GB file.
   */
  sendText(body: string): void {
    this.post({ t: "text", body });
    this.handlers.onSent?.();
  }

  /**
   * Feeds in messages the link held while this session was being built.
   *
   * Safe to call only immediately after construction, and only once.
   */
  replay(events: MessageEvent[]): void {
    for (const event of events) this.onMessage(event);
  }

  cancel(reason = "Cancelled"): void {
    this.cancelled = true;
    this.accepted?.({ ok: false });
    // An outright cancel discards the partial file; only an interruption
    // keeps it. Someone who cancels does not want the bytes.
    if (this.incoming) void dropPartial(this.incoming.transferId);
    void this.sink?.abort();
    this.sink = undefined;
    if (this.channel.readyState === "open") this.post({ t: "cancel", reason });
  }

  // -------------------------------------------------------------------------

  private onMessage(event: MessageEvent): void {
    try {
      if (typeof event.data === "string") {
        this.onControl(JSON.parse(event.data) as Control);
        return;
      }
      this.onFrame(event.data as ArrayBuffer);
    } catch (error) {
      this.fail(error as Error);
    }
  }

  private onControl(control: Control): void {
    switch (control.t) {
      case "offer":
        void this.onOffer(control);
        return;
      case "accept":
        this.accepted?.({
          ok: true,
          have: control.have
            ? new ChunkBitmap(
                // The sender knows the count; trust its own offer, not the
                // byte length, which rounds up to a whole byte.
                this.sentChunkCount ?? 0,
                fromBase64(control.have),
              )
            : null,
        });
        return;
      case "decline":
        this.accepted?.({ ok: false });
        return;
      case "chunk":
        this.pendingChunk = control;
        this.pendingFrames = [];
        this.pendingBytes = 0;
        return;
      case "end":
        void this.finish();
        return;
      case "text":
        this.handlers.onText?.({ body: control.body, at: Date.now() });
        return;
      case "cancel":
        void this.preserve();
        this.fail(new Error(`The other device cancelled: ${control.reason}`));
        return;
    }
  }

  /** Set when this side is sending, so it can size an incoming bitmap. */
  private sentChunkCount: number | undefined;

  private async onOffer(control: Extract<Control, { t: "offer" }>): Promise<void> {
    this.incoming = control;
    this.writes = [];

    const partial = await this.findPartial(control);
    const held = partial ? new ChunkBitmap(control.chunkCount, partial.bitmap) : null;
    this.carried = held
      ? bytesHeldBy(held, control.chunkSize, control.size)
      : 0;
    this.receivedBytes = this.carried;

    this.handlers.onIncomingOffer?.({
      name: control.name,
      size: control.size,
      resume: held
        ? {
            chunks: held.received,
            totalChunks: control.chunkCount,
            bytes: this.carried,
          }
        : null,
      accept: async () => {
        // Opening the sink has to happen inside the click that accepted, or
        // the browser blocks the save picker as unprompted.
        const reopened = partial ? await reopenSink(partial.sink) : null;

        if (reopened && held) {
          this.sink = reopened;
          this.bitmap = held;
        } else {
          // The old file is gone or permission was refused: start over
          // rather than fail, since a slow transfer beats no transfer.
          if (partial) await dropPartial(control.transferId);
          this.sink = await openSink(control.name);
          this.bitmap = new ChunkBitmap(control.chunkCount);
          this.carried = 0;
          this.receivedBytes = 0;
        }

        this.startedAt = performance.now();
        this.lastPersist = Date.now();
        this.post({
          t: "accept",
          ...(this.bitmap.received > 0
            ? { have: toBase64(this.bitmap.toBytes()) }
            : {}),
        });
      },
      decline: () => this.post({ t: "decline" }),
    });
  }

  /** A saved partial only counts if it describes the very same file. */
  private async findPartial(
    control: Extract<Control, { t: "offer" }>,
  ): Promise<Partial | null> {
    const found = await loadPartial(control.transferId);
    if (!found) return null;
    const matches =
      found.size === control.size &&
      found.chunkSize === control.chunkSize &&
      found.chunkCount === control.chunkCount;
    if (!matches) {
      await dropPartial(control.transferId);
      return null;
    }
    return found;
  }

  private onFrame(frame: ArrayBuffer): void {
    const header = this.pendingChunk;
    const offer = this.incoming;
    if (!header || !offer) return;

    this.pendingFrames.push(frame);
    this.pendingBytes += frame.byteLength;
    this.receivedBytes += frame.byteLength;

    this.handlers.onProgress?.({
      bytes: this.receivedBytes,
      totalBytes: offer.size,
      chunks: (this.bitmap?.received ?? 0) + 1,
      totalChunks: offer.chunkCount,
      bytesPerSecond: rate(this.receivedBytes - this.carried, this.startedAt),
      carried: this.carried,
    });

    if (this.pendingBytes < header.length) return;

    const chunk = concat(this.pendingFrames, this.pendingBytes);
    this.pendingChunk = undefined;
    this.pendingFrames = [];

    // Verify before keeping it. A corrupt chunk should surface here, not as a
    // broken file after an hour of transfer.
    const write = sha256Hex(chunk).then(async (digest) => {
      if (digest !== header.digest) {
        this.fail(new Error(`Chunk ${header.index} failed verification`));
        return;
      }
      await this.sink?.write(header.index * offer.chunkSize, chunk);
      this.bitmap?.add(header.index);
      await this.maybePersist();
    });
    this.writes.push(write);
  }

  /** Writes the bitmap out, at most every PERSIST_INTERVAL_MS. */
  private async maybePersist(force = false): Promise<void> {
    const offer = this.incoming;
    const sink = this.sink;
    const bitmap = this.bitmap;
    if (!offer || !sink || !bitmap) return;
    if (sink.kind === "memory") return; // Nothing to come back to.
    if (!force && Date.now() - this.lastPersist < PERSIST_INTERVAL_MS) return;

    this.lastPersist = Date.now();
    await savePartial({
      transferId: offer.transferId,
      name: offer.name,
      size: offer.size,
      chunkSize: offer.chunkSize,
      chunkCount: offer.chunkCount,
      bitmap: bitmap.toBytes(),
      sink: sink.describe(),
      updatedAt: Date.now(),
    });
  }

  /**
   * Commits a partial transfer so a later attempt can carry on.
   *
   * The writes a stream has taken are not visible in the file until it is
   * closed, so an interruption has to close rather than abort.
   */
  private async preserve(): Promise<void> {
    if (!this.sink || !this.incoming) return;
    try {
      await Promise.all(this.writes);
      await this.maybePersist(true);
      await this.sink.release();
    } catch {
      // Nothing useful to do: the transfer has already failed.
    }
    this.sink = undefined;
  }

  private async finish(): Promise<void> {
    const offer = this.incoming;
    const sink = this.sink;
    if (!offer || !sink) return;

    // Verification and the writes it gates are async, so the footer can
    // arrive before the last chunk has landed.
    await Promise.all(this.writes);

    if (this.bitmap && !this.bitmap.complete) {
      const missing = this.bitmap.size - this.bitmap.received;
      await this.preserve();
      this.fail(new Error(`${missing} chunk(s) never arrived`));
      return;
    }

    const result = await sink.close();
    this.sink = undefined;
    await dropPartial(offer.transferId);

    this.handlers.onReceived?.({
      name: offer.name,
      size: offer.size,
      blob: result.blob,
      where: result.kind,
    });
  }

  private post(control: Control): void {
    if (control.t === "offer") this.sentChunkCount = control.chunkCount;
    if (this.channel.readyState === "open") {
      this.channel.send(JSON.stringify(control));
    }
  }

  private fail(error: Error): void {
    this.handlers.onError?.(error);
  }

  /**
   * Blocks while the send buffer is full.
   *
   * `send()` never blocks on its own, so an unthrottled loop queues the whole
   * file in memory and kills the tab. This is the difference between working
   * on a 10 MB test file and working on a 2 GB one.
   */
  private waitForDrain(lowWater = BUFFER_LOW_WATER): Promise<void> {
    if (this.channel.bufferedAmount < BUFFER_HIGH_WATER) return Promise.resolve();

    return new Promise((resolve) => {
      this.channel.bufferedAmountLowThreshold = lowWater;
      this.channel.addEventListener("bufferedamountlow", () => resolve(), {
        once: true,
      });
    });
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function concat(parts: ArrayBuffer[], total: number): ArrayBuffer {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(new Uint8Array(part), offset);
    offset += part.byteLength;
  }
  return out.buffer;
}

function rate(bytes: number, startedAt: number): number {
  const seconds = (performance.now() - startedAt) / 1000;
  return seconds > 0 ? bytes / seconds : 0;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}
