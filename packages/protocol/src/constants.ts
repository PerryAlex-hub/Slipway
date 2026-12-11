/**
 * Protocol-wide constants.
 *
 * These are shared by the signaling server and the browser client so that both
 * ends agree on limits without either having to guess.
 */

/** Bumped whenever a breaking change is made to the message schemas. */
export const PROTOCOL_VERSION = 1;

// ---------------------------------------------------------------------------
// Chunking
// ---------------------------------------------------------------------------

export const KIB = 1024;
export const MIB = 1024 * 1024;

/** Smallest chunk we will ever use. Below this, per-chunk overhead dominates. */
export const MIN_CHUNK_SIZE = 256 * KIB;

/** Largest chunk we will ever use. Above this, resume granularity gets coarse. */
export const MAX_CHUNK_SIZE = 8 * MIB;

/**
 * Chunk size is chosen to land near this many chunks.
 *
 * The manifest carries one 32-byte hash per chunk, so chunk count drives how
 * much has to be transferred before any payload moves. At 20,000 chunks the
 * manifest is roughly 640 KB and the progress bitmap is 2.5 KB — both small
 * enough to send eagerly, for a file of any size.
 */
export const TARGET_CHUNK_COUNT = 20_000;

/**
 * Maximum size of a single frame written to a data channel.
 *
 * 16 KiB is the largest message every SCTP implementation handles reliably, so
 * chunks are fragmented to this size on the wire regardless of chunk size.
 */
export const WIRE_FRAME_SIZE = 16 * KIB;

/** Stop sending once the data channel's send buffer exceeds this. */
export const BUFFER_HIGH_WATER = 4 * MIB;

/** Resume sending once the send buffer drains below this. */
export const BUFFER_LOW_WATER = 1 * MIB;

/** Length of a BLAKE3 hash in bytes, as used throughout the manifest. */
export const HASH_BYTES = 32;

// ---------------------------------------------------------------------------
// Pairing
// ---------------------------------------------------------------------------

/** Digits in a pairing code. */
export const CODE_LENGTH = 6;

/** How long a pairing code stays redeemable. */
export const CODE_TTL_MS = 10 * 60 * 1000;

/** Characters used in link/QR room tokens. Excludes easily confused glyphs. */
export const TOKEN_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Length of a link/QR room token. */
export const TOKEN_LENGTH = 6;

// ---------------------------------------------------------------------------
// Rooms and limits
// ---------------------------------------------------------------------------

/**
 * Most peers shown in a network-local room.
 *
 * Behind campus Wi-Fi or carrier-grade NAT, hundreds of unrelated devices share
 * one public IP. Capping the list keeps the radar usable and avoids leaking the
 * size of a network to everyone on it.
 */
export const MAX_PEERS_PER_LOCAL_ROOM = 20;

/** Most rooms a single peer may be in at once. */
export const MAX_ROOMS_PER_PEER = 8;

/** Largest accepted signaling message, in bytes. */
export const MAX_MESSAGE_BYTES = 64 * KIB;

/** Heartbeat interval. Peers that miss two in a row are dropped. */
export const HEARTBEAT_INTERVAL_MS = 30_000;

/** How long a disconnected peer's transfer session stays resumable server-side. */
export const SESSION_GRACE_MS = 5 * 60 * 1000;
