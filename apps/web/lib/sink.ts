/**
 * Where a received file is written while it arrives.
 *
 * The first version of this assembled every chunk in an array and built a
 * Blob at the end, which caps a transfer at roughly the tab's memory — a few
 * hundred megabytes before the tab dies. That makes the project's central
 * claim untrue. A sink writes each chunk at its byte offset as it is
 * verified, so memory stays flat no matter how large the file is.
 *
 * Three backends, best first:
 *
 *   disk   — the File System Access API. The user picks a real path up front
 *            and bytes go straight there. Chromium only, today.
 *   opfs   — the origin-private file system. Not a path the user chose, but
 *            it is real storage rather than RAM, so size is bounded by the
 *            disk; the file is handed over as a download at the end.
 *   memory — the old behaviour. Only when neither of the above exists.
 *
 * A sink can also describe itself well enough to be reopened in a later
 * visit, which is what makes resume across a closed tab possible. Only the
 * two real-storage backends can: memory has nothing left to reopen.
 */

export type SinkKind = "disk" | "opfs" | "memory";

export interface SinkResult {
  /** Null when the bytes already landed at a path the user chose. */
  blob: Blob | null;
  kind: SinkKind;
}

/** Enough to find the same partially written file again next time. */
export type SinkDescriptor =
  | { kind: "disk"; handle: FileSystemFileHandle }
  | { kind: "opfs"; fileName: string }
  | { kind: "memory" };

export interface FileSink {
  readonly kind: SinkKind;
  write(position: number, data: ArrayBuffer): Promise<void>;
  close(): Promise<SinkResult>;
  /** Abandons the transfer and removes anything partially written. */
  abort(): Promise<void>;
  /** Stops writing but keeps what is there, so it can be resumed. */
  release(): Promise<void>;
  describe(): SinkDescriptor;
}

/* -------------------------------------------------------------------------
 * Parts of the File System Access API are not in TypeScript's DOM library.
 * ---------------------------------------------------------------------- */

type PermissionMode = { mode?: "read" | "readwrite" };

/** The handle itself is typed; its permission methods are not. */
interface WritableFileHandle extends FileSystemFileHandle {
  queryPermission?(options?: PermissionMode): Promise<PermissionState>;
  requestPermission?(options?: PermissionMode): Promise<PermissionState>;
}

interface SavePickerOptions {
  suggestedName?: string;
}

type SavePicker = (options?: SavePickerOptions) => Promise<WritableFileHandle>;

/** `entries()` is in the spec but not yet in TypeScript's DOM library. */
interface IterableDirectoryHandle extends FileSystemDirectoryHandle {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
}

function savePicker(): SavePicker | null {
  const picker = (globalThis as { showSaveFilePicker?: SavePicker })
    .showSaveFilePicker;
  return typeof picker === "function" ? picker : null;
}

function opfsAvailable(): boolean {
  return typeof navigator !== "undefined" && !!navigator.storage?.getDirectory;
}

/** What the receiving device can actually do, for the interface to explain. */
export function bestSinkKind(): SinkKind {
  if (savePicker()) return "disk";
  if (opfsAvailable()) return "opfs";
  return "memory";
}

/** Whether an interrupted transfer could be picked up again on this device. */
export function canResume(): boolean {
  return bestSinkKind() !== "memory";
}

const OPFS_PREFIX = "slipway-";

/**
 * Opens somewhere to put the incoming file.
 *
 * Must be called from a user gesture — the accept click — or the save picker
 * is blocked. If the user dismisses the picker we fall back rather than
 * failing the transfer: they accepted the file, they just did not choose a
 * path for it.
 */
export async function openSink(name: string): Promise<FileSink> {
  const picker = savePicker();
  if (picker) {
    try {
      const handle = await picker({ suggestedName: name });
      return await DiskSink.open(handle);
    } catch {
      // Dismissed, or the API refused. Fall through.
    }
  }

  if (opfsAvailable()) {
    try {
      return await OpfsSink.open(`${OPFS_PREFIX}${Date.now()}-${name}`);
    } catch {
      // Quota, or a browser that reports the API but cannot use it.
    }
  }

  return new MemorySink();
}

/**
 * Reopens the file a previous visit was part-way through writing.
 *
 * Returns null when it cannot be had — the user revoked permission, the file
 * was deleted, or it was only ever in memory. The caller then starts over
 * rather than failing, since a slow transfer beats no transfer.
 *
 * Like openSink, this needs a user gesture: regaining write permission on a
 * handle stored in a previous session prompts.
 */
export async function reopenSink(
  descriptor: SinkDescriptor,
): Promise<FileSink | null> {
  try {
    if (descriptor.kind === "disk") {
      const handle = descriptor.handle as WritableFileHandle;
      const granted = await ensureWritable(handle);
      if (!granted) return null;
      return await DiskSink.open(handle);
    }
    if (descriptor.kind === "opfs") {
      return await OpfsSink.open(descriptor.fileName);
    }
  } catch {
    return null;
  }
  return null;
}

async function ensureWritable(handle: WritableFileHandle): Promise<boolean> {
  const query = await handle.queryPermission?.({ mode: "readwrite" });
  if (query === "granted") return true;
  const request = await handle.requestPermission?.({ mode: "readwrite" });
  return request === "granted";
}

/**
 * Removes OPFS files no longer referenced by a resumable transfer.
 *
 * A received file stays in origin-private storage because the download link
 * is backed by it — deleting it on completion would break Save. But that link
 * dies with the page, so anything still there at startup is dead weight
 * unless a partial transfer still points at it. Without this, every file ever
 * received would accumulate against the origin's quota.
 */
export async function sweepStaleFiles(keep: Set<string>): Promise<number> {
  if (!opfsAvailable()) return 0;

  try {
    const directory =
      (await navigator.storage.getDirectory()) as IterableDirectoryHandle;
    const stale: string[] = [];
    for await (const [name] of directory.entries()) {
      if (name.startsWith(OPFS_PREFIX) && !keep.has(name)) stale.push(name);
    }
    await Promise.all(
      stale.map((name) => directory.removeEntry(name).catch(() => {})),
    );
    return stale.length;
  } catch {
    return 0;
  }
}

/* ---------------------------------------------------------------------- */

class DiskSink implements FileSink {
  readonly kind = "disk" as const;

  private constructor(
    private readonly handle: WritableFileHandle,
    private readonly stream: FileSystemWritableFileStream,
  ) {}

  static async open(handle: WritableFileHandle): Promise<DiskSink> {
    // keepExistingData is what makes resume work: reopening the same file
    // fills in the gaps rather than truncating what already arrived.
    const stream = await handle.createWritable({ keepExistingData: true });
    return new DiskSink(handle, stream);
  }

  async write(position: number, data: ArrayBuffer): Promise<void> {
    await this.stream.write({ type: "write", position, data });
  }

  async close(): Promise<SinkResult> {
    await this.stream.close();
    return { blob: null, kind: this.kind };
  }

  async abort(): Promise<void> {
    try {
      await this.stream.abort();
    } catch {
      // Already closed.
    }
  }

  /**
   * Commits what has arrived so far.
   *
   * A writable stream's writes are not visible in the file until it closes,
   * so keeping a partial transfer means closing the stream, not aborting it.
   */
  async release(): Promise<void> {
    try {
      await this.stream.close();
    } catch {
      // Already closed.
    }
  }

  describe(): SinkDescriptor {
    return { kind: "disk", handle: this.handle };
  }
}

/* ---------------------------------------------------------------------- */

class OpfsSink implements FileSink {
  readonly kind = "opfs" as const;

  private constructor(
    private readonly directory: FileSystemDirectoryHandle,
    private readonly fileName: string,
    private readonly handle: WritableFileHandle,
    private readonly stream: FileSystemWritableFileStream,
  ) {}

  static async open(fileName: string): Promise<OpfsSink> {
    const directory = await navigator.storage.getDirectory();
    const handle = (await directory.getFileHandle(fileName, {
      create: true,
    })) as WritableFileHandle;
    const stream = await handle.createWritable({ keepExistingData: true });
    return new OpfsSink(directory, fileName, handle, stream);
  }

  async write(position: number, data: ArrayBuffer): Promise<void> {
    await this.stream.write({ type: "write", position, data });
  }

  async close(): Promise<SinkResult> {
    await this.stream.close();
    const file = await this.handle.getFile();
    return { blob: file, kind: this.kind };
  }

  async abort(): Promise<void> {
    try {
      await this.stream.abort();
    } catch {
      // Already closed.
    }
    await this.directory.removeEntry(this.fileName).catch(() => {});
  }

  async release(): Promise<void> {
    try {
      await this.stream.close();
    } catch {
      // Already closed.
    }
  }

  describe(): SinkDescriptor {
    return { kind: "opfs", fileName: this.fileName };
  }
}

/* ---------------------------------------------------------------------- */

class MemorySink implements FileSink {
  readonly kind = "memory" as const;
  private parts: Array<{ position: number; data: ArrayBuffer }> = [];

  write(position: number, data: ArrayBuffer): Promise<void> {
    this.parts.push({ position, data });
    return Promise.resolve();
  }

  close(): Promise<SinkResult> {
    this.parts.sort((a, b) => a.position - b.position);
    const blob = new Blob(this.parts.map((part) => part.data));
    this.parts = [];
    return Promise.resolve({ blob, kind: this.kind });
  }

  abort(): Promise<void> {
    this.parts = [];
    return Promise.resolve();
  }

  release(): Promise<void> {
    this.parts = [];
    return Promise.resolve();
  }

  describe(): SinkDescriptor {
    return { kind: "memory" };
  }
}
