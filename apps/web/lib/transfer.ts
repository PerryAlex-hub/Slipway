import {
  BUFFER_HIGH_WATER,
  BUFFER_LOW_WATER,
  WIRE_FRAME_SIZE,
  chunkCountFor,
  chunkRange,
  chunkSizeFor,
} from "@slipway/protocol";

/**
 * File transfer over an open data channel.
 *
 * Provisional. It has the pieces that are hard to retrofit — backpressure,
 * per-chunk verification, an accept step before any bytes move — but not the
 * manifest with BLAKE3 hashes, positional disk writes or resume. The receiver
 * assembles in memory, so this is not yet the unlimited-size path the
 * architecture describes.
 *
 * Chunks are hashed as they are read rather than up front, so the sender
 * never holds the whole file in memory. The receiver still does.
 */

export interface Progress {
  bytes: number;
  totalBytes: number;
  chunks: number;
  totalChunks: number;
  bytesPerSecond: number;
}

export interface ReceivedFile {
  name: string;
  size: number;
  blob: Blob;
}

export interface ReceivedText {
  body: string;
  at: number;
}

export interface IncomingOffer {
  name: string;
  size: number;
  accept: () => void;
  decline: () => void;
}

type Control =
  | { t: "offer"; name: string; size: number; chunkSize: number; chunkCount: number }
  | { t: "accept" }
  | { t: "decline" }
  | { t: "chunk"; index: number; length: number; digest: string }
  | { t: "end" }
  | { t: "text"; body: string }
  | { t: "cancel"; reason: string };

export interface TransferHandlers {
  onIncomingOffer?: (offer: IncomingOffer) => void;
  onProgress?: (progress: Progress) => void;
  onReceived?: (file: ReceivedFile) => void;
  onText?: (text: ReceivedText) => void;
  onSent?: () => void;
  onDeclined?: () => void;
  onError?: (error: Error) => void;
}

export class TransferSession {
  private readonly channel: RTCDataChannel;
  private readonly handlers: TransferHandlers;

  private cancelled = false;
  private accepted?: (ok: boolean) => void;

  // Receiving state.
  private incoming?: Extract<Control, { t: "offer" }>;
  private pendingChunk: Extract<Control, { t: "chunk" }> | undefined;
  private pendingFrames: ArrayBuffer[] = [];
  private pendingBytes = 0;
  private chunks: ArrayBuffer[] = [];
  private receivedBytes = 0;
  private startedAt = 0;

  constructor(channel: RTCDataChannel, handlers: TransferHandlers) {
    this.channel = channel;
    this.handlers = handlers;
    channel.binaryType = "arraybuffer";
    channel.addEventListener("message", (event) => this.onMessage(event));
    channel.addEventListener("close", () => {
      if (this.incoming && this.receivedBytes < this.incoming.size) {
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
      name: file.name,
      size: file.size,
      chunkSize,
      chunkCount,
    });

    const accepted = await new Promise<boolean>((resolve) => {
      this.accepted = resolve;
    });
    if (!accepted) {
      this.handlers.onDeclined?.();
      return;
    }

    const startedAt = performance.now();
    let sent = 0;

    for (let index = 0; index < chunkCount; index++) {
      if (this.cancelled) throw new Error("Transfer cancelled");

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
        bytes: sent,
        totalBytes: file.size,
        chunks: index + 1,
        totalChunks: chunkCount,
        bytesPerSecond: rate(sent, startedAt),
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
    this.accepted?.(false);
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
      case "offer": {
        this.incoming = control;
        this.chunks = new Array<ArrayBuffer>(control.chunkCount);
        this.receivedBytes = 0;
        this.handlers.onIncomingOffer?.({
          name: control.name,
          size: control.size,
          accept: () => {
            this.startedAt = performance.now();
            this.post({ t: "accept" });
          },
          decline: () => this.post({ t: "decline" }),
        });
        return;
      }
      case "accept":
        this.accepted?.(true);
        return;
      case "decline":
        this.accepted?.(false);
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
        this.fail(new Error(`The other device cancelled: ${control.reason}`));
        return;
    }
  }

  private onFrame(frame: ArrayBuffer): void {
    const header = this.pendingChunk;
    if (!header || !this.incoming) return;

    this.pendingFrames.push(frame);
    this.pendingBytes += frame.byteLength;
    this.receivedBytes += frame.byteLength;

    this.handlers.onProgress?.({
      bytes: this.receivedBytes,
      totalBytes: this.incoming.size,
      chunks: header.index + 1,
      totalChunks: this.incoming.chunkCount,
      bytesPerSecond: rate(this.receivedBytes, this.startedAt),
    });

    if (this.pendingBytes < header.length) return;

    const chunk = concat(this.pendingFrames, this.pendingBytes);
    this.pendingChunk = undefined;
    this.pendingFrames = [];

    // Verify before keeping it. A corrupt chunk should surface here, not as a
    // broken file after an hour of transfer.
    void sha256Hex(chunk).then((digest) => {
      if (digest !== header.digest) {
        this.fail(new Error(`Chunk ${header.index} failed verification`));
        return;
      }
      this.chunks[header.index] = chunk;
    });
  }

  private async finish(): Promise<void> {
    const offer = this.incoming;
    if (!offer) return;

    // Let any in-flight chunk verification settle.
    await new Promise((resolve) => setTimeout(resolve, 50));

    const missing = this.chunks.findIndex((chunk) => chunk === undefined);
    if (missing !== -1) {
      this.fail(new Error(`Chunk ${missing} never arrived`));
      return;
    }

    const blob = new Blob(this.chunks);
    if (blob.size !== offer.size) {
      this.fail(
        new Error(`Expected ${offer.size} bytes but assembled ${blob.size}`),
      );
      return;
    }
    this.handlers.onReceived?.({ name: offer.name, size: offer.size, blob });
  }

  private post(control: Control): void {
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
