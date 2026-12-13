import { describe, expect, it } from "vitest";
import { validateManifest, type Manifest } from "./manifest.js";

const hash = (seed: number) => seed.toString(16).padStart(64, "0");

function manifestOf(overrides: Partial<Manifest> = {}): Manifest {
  const base: Manifest = {
    rootHash: hash(1),
    totalSize: 2500,
    chunkSize: 1024,
    chunkCount: 3,
    chunkHashes: [hash(2), hash(3), hash(4)],
    files: [{ path: "notes.pdf", size: 2500, firstChunk: 0 }],
  };
  return { ...base, ...overrides };
}

describe("validateManifest", () => {
  it("passes a consistent manifest", () => {
    expect(validateManifest(manifestOf())).toEqual([]);
  });

  it("catches a chunk count that disagrees with the size", () => {
    const problems = validateManifest(manifestOf({ chunkCount: 2 }));
    expect(problems.join(" ")).toContain("chunkCount");
  });

  it("catches a hash list of the wrong length", () => {
    const problems = validateManifest(manifestOf({ chunkHashes: [hash(2)] }));
    expect(problems.join(" ")).toContain("hashes");
  });

  it("catches files that do not sum to the total size", () => {
    const problems = validateManifest(
      manifestOf({ files: [{ path: "a.bin", size: 10, firstChunk: 0 }] }),
    );
    expect(problems.join(" ")).toContain("sum");
  });

  it("reports every problem at once", () => {
    const problems = validateManifest(
      manifestOf({ chunkCount: 99, chunkHashes: [], files: [{ path: "a", size: 1, firstChunk: 0 }] }),
    );
    expect(problems).toHaveLength(3);
  });

  it("accepts a multi-file transfer", () => {
    const problems = validateManifest(
      manifestOf({
        files: [
          { path: "lecture/slides.pdf", size: 1500, firstChunk: 0 },
          { path: "lecture/notes.md", size: 1000, firstChunk: 1 },
        ],
      }),
    );
    expect(problems).toEqual([]);
  });
});
