import type { SinkDescriptor } from "./sink";

/**
 * What survives a closed tab, so a transfer can pick up where it stopped.
 *
 * Deliberately tiny. The bitmap is the whole of a transfer's resumable state
 * — one bit per chunk, about 1.5 KB for a 100 GB file — so writing it after
 * every batch of chunks costs nothing. Everything else here exists only to
 * recognise the same file again and find where its bytes were going.
 *
 * IndexedDB rather than localStorage because a FileSystemFileHandle is
 * structured-cloneable but not serialisable to a string: storing the handle
 * is what lets a later visit keep writing to the file the user chose.
 */

const DB_NAME = "slipway";
const STORE = "partials";
const DB_VERSION = 1;

/** Partials older than this are not worth keeping around. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface Partial {
  /** Stable across sends of the same file from the same device. */
  transferId: string;
  name: string;
  size: number;
  chunkSize: number;
  chunkCount: number;
  /** One bit per chunk: set means verified and written. */
  bitmap: Uint8Array;
  sink: SinkDescriptor;
  updatedAt: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "transferId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB failed"));
  });
}

function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const request = work(transaction.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
          reject(request.error ?? new Error("IndexedDB request failed"));
        transaction.oncomplete = () => db.close();
      }),
  );
}

/**
 * Identifies a file well enough to recognise a second attempt at sending it.
 *
 * Name, size and last-modified time, which is what the sender has without
 * reading a byte. Hashing the content would be exact, but it would mean
 * reading the whole file before offering it — minutes of disk for a large
 * one, before anything appears to happen.
 */
export async function transferIdFor(file: File): Promise<string> {
  const material = `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(material),
  );
  return [...new Uint8Array(digest)]
    .slice(0, 16)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function loadPartial(transferId: string): Promise<Partial | null> {
  try {
    const found = await run<Partial | undefined>("readonly", (store) =>
      store.get(transferId),
    );
    if (!found) return null;
    if (Date.now() - found.updatedAt > MAX_AGE_MS) {
      await dropPartial(transferId);
      return null;
    }
    return found;
  } catch {
    return null;
  }
}

export async function savePartial(partial: Partial): Promise<void> {
  try {
    await run("readwrite", (store) => store.put(partial));
  } catch {
    // Storage is a convenience here: failing to persist costs resume, not
    // the transfer in progress.
  }
}

export async function dropPartial(transferId: string): Promise<void> {
  try {
    await run("readwrite", (store) => store.delete(transferId));
  } catch {
    // As above.
  }
}

export async function allPartials(): Promise<Partial[]> {
  try {
    const found = await run<Partial[]>("readonly", (store) => store.getAll());
    return found ?? [];
  } catch {
    return [];
  }
}

/**
 * Drops expired partials and reports the OPFS files still spoken for.
 *
 * The caller passes that set to sweepStaleFiles, so the two stores stay
 * consistent: a file is only deleted once nothing claims it.
 */
export async function sweepPartials(): Promise<Set<string>> {
  const keep = new Set<string>();
  const now = Date.now();

  for (const partial of await allPartials()) {
    if (now - partial.updatedAt > MAX_AGE_MS) {
      await dropPartial(partial.transferId);
      continue;
    }
    if (partial.sink.kind === "opfs") keep.add(partial.sink.fileName);
  }

  return keep;
}
