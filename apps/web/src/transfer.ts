import {
  BUFFER_HIGH_WATER,
  BUFFER_LOW_WATER,
  WIRE_FRAME_SIZE,
  chunkCountFor,
  chunkRange,
  chunkSizeFor,
} from "@slipway/protocol";

/**
 * Chunked file transfer over a data channel.
 *
 * Provisional: this is the minimum needed to prove a cross-network connection
 * moves bytes correctly. It has backpressure and end-to-end verification, but
 * not yet the manifest, per-chunk hashes, positional disk writes or resume —
 * those land with the transfer engine. The receiver assembles in memory, so
 * keep test files to a few hundred megabytes for now.
 */

export interface Progress {
  bytes: number;
  totalBytes: number;
  chunks: number;
  totalChunks: number;
  bytesPerSecond: number;
}

interface Header {
  kind: "start";
  name: string;
  size: number;
  chunkSize: number;
  chunkCount: number;
  /** SHA-256 of the whole file, hex. Replaced by BLAKE3 per chunk later. */
  digest: string;
}

interface Footer {
  kind: "end";
}

type Control = Header | Footer;

export async function sendFile(
  channel: RTCDataChannel,
  file: File,
  onProgress: (progress: Progress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const chunkSize = chunkSizeFor(file.size);
  const chunkCount = chunkCountFor(file.size, chunkSize);
  const digest = await sha256Hex(await file.arrayBuffer());

  const header: Header = {
    kind: "start",
    name: file.name,
    size: file.size,
    chunkSize,
    chunkCount,
    digest,
  };
  channel.send(JSON.stringify(header));

  const startedAt = performance.now();
  let sent = 0;

  for (let index = 0; index < chunkCount; index++) {
    signal?.throwIfAborted();

    const { start, end } = chunkRange(index, chunkSize, file.size);
    const buffer = await file.slice(start, end).arrayBuffer();

    // Fragment to the size every SCTP implementation handles reliably.
    for (let offset = 0; offset < buffer.byteLength; offset += WIRE_FRAME_SIZE) {
      const frame = buffer.slice(offset, offset + WIRE_FRAME_SIZE);
      await waitForDrain(channel, signal);
      channel.send(frame);
      sent += frame.byteLength;
    }

    onProgress({
      bytes: sent,
      totalBytes: file.size,
      chunks: index + 1,
      totalChunks: chunkCount,
      bytesPerSecond: rate(sent, startedAt),
    });
  }

  // Let the buffer empty before signalling completion, or the footer can
  // arrive while payload frames are still queued behind it.
  await waitForDrain(channel, signal, 0);
  channel.send(JSON.stringify({ kind: "end" } satisfies Footer));
}

export interface ReceivedFile {
  name: string;
  blob: Blob;
  verified: boolean;
}

export function receiveFile(
  channel: RTCDataChannel,
  onProgress: (progress: Progress) => void,
): Promise<ReceivedFile> {
  return new Promise((resolve, reject) => {
    let header: Header | undefined;
    const parts: ArrayBuffer[] = [];
    let received = 0;
    let startedAt = 0;

    const finish = async () => {
      if (!header) {
        reject(new Error("Transfer ended before it started"));
        return;
      }
      const blob = new Blob(parts);
      if (blob.size !== header.size) {
        reject(
          new Error(
            `Expected ${header.size} bytes but assembled ${blob.size}`,
          ),
        );
        return;
      }
      const digest = await sha256Hex(await blob.arrayBuffer());
      resolve({
        name: header.name,
        blob,
        verified: digest === header.digest,
      });
    };

    channel.addEventListener("message", (event: MessageEvent) => {
      if (typeof event.data === "string") {
        const control = JSON.parse(event.data) as Control;
        if (control.kind === "start") {
          header = control;
          startedAt = performance.now();
          onProgress({
            bytes: 0,
            totalBytes: control.size,
            chunks: 0,
            totalChunks: control.chunkCount,
            bytesPerSecond: 0,
          });
          return;
        }
        void finish();
        return;
      }

      const frame = event.data as ArrayBuffer;
      parts.push(frame);
      received += frame.byteLength;

      if (header) {
        onProgress({
          bytes: received,
          totalBytes: header.size,
          chunks: Math.floor(received / header.chunkSize),
          totalChunks: header.chunkCount,
          bytesPerSecond: rate(received, startedAt),
        });
      }
    });

    channel.addEventListener("close", () => {
      if (parts.length > 0 && header && received < header.size) {
        reject(new Error("Connection closed mid-transfer"));
      }
    });
  });
}

/**
 * Blocks while the channel's send buffer is full.
 *
 * Without this a transfer works on a 10 MB test file and kills the tab on a
 * 2 GB one: `send()` never blocks, so an unthrottled loop queues the whole
 * file in memory.
 */
function waitForDrain(
  channel: RTCDataChannel,
  signal?: AbortSignal,
  lowWater = BUFFER_LOW_WATER,
): Promise<void> {
  if (channel.bufferedAmount < BUFFER_HIGH_WATER) return Promise.resolve();

  return new Promise((resolve, reject) => {
    channel.bufferedAmountLowThreshold = lowWater;
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onAbort = () => {
      cleanup();
      reject(signal?.reason ?? new Error("Transfer cancelled"));
    };
    const cleanup = () => {
      channel.removeEventListener("bufferedamountlow", onDrain);
      signal?.removeEventListener("abort", onAbort);
    };
    channel.addEventListener("bufferedamountlow", onDrain, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
  });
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
