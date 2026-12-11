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
 */

export type SinkKind = "disk" | "opfs" | "memory";

export interface SinkResult {
  /** Null when the bytes already landed at a path the user chose. */
  blob: Blob | null;
  kind: SinkKind;
}

export interface FileSink {
  readonly kind: SinkKind;
  write(position: number, data: ArrayBuffer): Promise<void>;
  close(): Promise<SinkResult>;
  /** Abandons the transfer and removes anything partially written. */
  abort(): Promise<void>;
}

/* -------------------------------------------------------------------------
 * The File System Access API is not in TypeScript's DOM library yet.
 * ---------------------------------------------------------------------- */

interface WritableFileStream {
  write(chunk: { type: "write"; position: number; data: ArrayBuffer }): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

interface SaveFileHandle {
  createWritable(options?: { keepExistingData?: boolean }): Promise<WritableFileStream>;
}

interface SavePickerOptions {
  suggestedName?: string;
  startIn?: string;
}

type SavePicker = (options?: SavePickerOptions) => Promise<SaveFileHandle>;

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
      return await OpfsSink.open(name);
    } catch {
      // Quota, or a browser that reports the API but cannot use it.
    }
  }

  return new MemorySink();
}

const OPFS_PREFIX = "slipway-";

/**
 * Removes OPFS files left over from previous visits.
 *
 * A received file stays in origin-private storage because the download link
 * is backed by it — deleting it while the page is open would break Save. But
 * that link dies with the page, so anything still there at startup is dead
 * weight, and without this every file ever received would accumulate against
 * the origin's quota.
 */
export async function sweepStaleFiles(): Promise<number> {
  if (!opfsAvailable()) return 0;

  try {
    const directory =
      (await navigator.storage.getDirectory()) as IterableDirectoryHandle;
    const stale: string[] = [];
    for await (const [name] of directory.entries()) {
      if (name.startsWith(OPFS_PREFIX)) stale.push(name);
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

  private constructor(private readonly stream: WritableFileStream) {}

  static async open(handle: SaveFileHandle): Promise<DiskSink> {
    // keepExistingData matters for resume: a later run reopens the same file
    // and fills in the gaps rather than truncating what already arrived.
    const stream = await handle.createWritable({ keepExistingData: true });
    return new DiskSink(stream);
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
}

/* ---------------------------------------------------------------------- */

class OpfsSink implements FileSink {
  readonly kind = "opfs" as const;

  private constructor(
    private readonly directory: FileSystemDirectoryHandle,
    private readonly fileName: string,
    private readonly handle: FileSystemFileHandle,
    private readonly stream: WritableFileStream,
  ) {}

  static async open(name: string): Promise<OpfsSink> {
    const directory = await navigator.storage.getDirectory();
    // Namespaced so two transfers of the same filename cannot collide.
    const fileName = `${OPFS_PREFIX}${Date.now()}-${name}`;
    const handle = await directory.getFileHandle(fileName, { create: true });
    const stream = (await (
      handle as unknown as SaveFileHandle
    ).createWritable()) as WritableFileStream;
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
}
