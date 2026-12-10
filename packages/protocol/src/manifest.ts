import { z } from "zod";

/**
 * Transfer manifest and the control messages exchanged over the data channel.
 *
 * None of this reaches the signaling server — these travel peer to peer once a
 * direct connection is open.
 */

export const hashHexSchema = z.string().regex(/^[0-9a-f]{64}$/, {
  message: "Expected a 64-character hex BLAKE3 hash",
});

export const fileEntrySchema = z.object({
  /** Relative path, so folder structure survives. Always forward slashes. */
  path: z.string().min(1).max(1024),
  size: z.number().int().nonnegative(),
  /** Index of this file's first chunk within the transfer. */
  firstChunk: z.number().int().nonnegative(),
  lastModified: z.number().int().nonnegative().optional(),
  mimeType: z.string().max(255).optional(),
});
export type FileEntry = z.infer<typeof fileEntrySchema>;

/**
 * Describes everything about a transfer except its contents.
 *
 * The root hash doubles as the session id: it identifies this exact payload, so
 * a resumed transfer is provably the same transfer.
 */
export const manifestSchema = z.object({
  rootHash: hashHexSchema,
  totalSize: z.number().int().nonnegative(),
  chunkSize: z.number().int().positive(),
  chunkCount: z.number().int().nonnegative(),
  /** One BLAKE3 hash per chunk, in order. */
  chunkHashes: z.array(hashHexSchema),
  files: z.array(fileEntrySchema).min(1),
});
export type Manifest = z.infer<typeof manifestSchema>;

/** Control messages sent over the data channel. Chunk bodies are binary. */
export const transferMessageSchema = z.discriminatedUnion("type", [
  /** Sender opens with the manifest. */
  z.object({
    type: z.literal("manifest"),
    manifest: manifestSchema,
  }),

  /**
   * Receiver replies with what it already has, base64-encoded.
   * Empty on a first run; partially filled when resuming.
   */
  z.object({
    type: z.literal("have"),
    rootHash: hashHexSchema,
    bitmap: z.string(),
  }),

  /** Precedes the binary frames carrying one chunk. */
  z.object({
    type: z.literal("chunk-header"),
    index: z.number().int().nonnegative(),
    length: z.number().int().positive(),
  }),

  /** Receiver confirms chunks landed and were verified. */
  z.object({
    type: z.literal("ack"),
    indices: z.array(z.number().int().nonnegative()).max(4096),
  }),

  /** Receiver rejects a chunk whose hash did not match. Sender resends. */
  z.object({
    type: z.literal("nack"),
    index: z.number().int().nonnegative(),
    reason: z.enum(["hash_mismatch", "write_failed"]),
  }),

  z.object({
    type: z.literal("paused"),
    reason: z.enum(["metered_connection", "backgrounded", "user"]),
  }),

  z.object({
    type: z.literal("complete"),
    rootHash: hashHexSchema,
  }),
]);
export type TransferMessage = z.infer<typeof transferMessageSchema>;

/**
 * Checks a manifest's internal consistency.
 *
 * Worth doing on receipt: a manifest whose chunk count disagrees with its size
 * would otherwise surface as a corrupt file hours into a transfer.
 */
export function validateManifest(manifest: Manifest): string[] {
  const problems: string[] = [];

  const expectedChunks = Math.ceil(manifest.totalSize / manifest.chunkSize);
  if (manifest.chunkCount !== expectedChunks) {
    problems.push(
      `chunkCount is ${manifest.chunkCount}, but ${manifest.totalSize} bytes at ` +
        `${manifest.chunkSize} per chunk needs ${expectedChunks}`,
    );
  }

  if (manifest.chunkHashes.length !== manifest.chunkCount) {
    problems.push(
      `chunkCount is ${manifest.chunkCount} but ${manifest.chunkHashes.length} hashes were given`,
    );
  }

  const summed = manifest.files.reduce((total, file) => total + file.size, 0);
  if (summed !== manifest.totalSize) {
    problems.push(
      `files sum to ${summed} bytes but totalSize is ${manifest.totalSize}`,
    );
  }

  return problems;
}
