import { beforeEach, describe, expect, mock, test } from "bun:test";

const files = new Map<string, Uint8Array>();
const directories = new Set<string>(["/cache"]);

const pathFrom = (value: unknown): string => {
  if (value instanceof FakeDirectory || value instanceof FakeFile)
    return value.path;
  return String(value).replace(/^file:\/\//, "").replace(/\/+$/, "") || "/";
};

class FakeFile {
  path: string;
  constructor(parent: unknown, name?: string) {
    const base = pathFrom(parent);
    this.path = name == null ? base : `${base}/${name}`;
  }
  get uri() {
    return `file://${this.path}`;
  }
  get name() {
    return this.path.slice(this.path.lastIndexOf("/") + 1);
  }
  get exists() {
    return files.has(this.path);
  }
  info() {
    return { size: files.get(this.path)?.byteLength ?? 0, modificationTime: 0 };
  }
  async bytes() {
    const value = files.get(this.path);
    if (!value) throw new Error("missing file");
    return value.slice();
  }
  writeSync(value: Uint8Array) {
    files.set(this.path, value.slice());
  }
  delete() {
    files.delete(this.path);
  }
  async move(destination: FakeFile) {
    const value = files.get(this.path);
    if (!value) throw new Error("missing source");
    files.set(destination.path, value);
    files.delete(this.path);
    this.path = destination.path;
  }
}

class FakeDirectory {
  readonly path: string;
  constructor(parent: unknown, name?: string) {
    const base = pathFrom(parent);
    this.path = name == null ? base : `${base}/${name}`;
  }
  get exists() {
    return directories.has(this.path);
  }
  create() {
    directories.add(this.path);
  }
  list() {
    const prefix = `${this.path}/`;
    return [...files.keys()]
      .filter((path) => path.startsWith(prefix))
      .map((path) => new FakeFile(path));
  }
}

mock.module("expo-file-system", () => ({
  Directory: FakeDirectory,
  File: FakeFile,
  Paths: { cache: "/cache" },
}));

const downloadRequests: Array<Record<string, unknown>> = [];
mock.module("./mobileNativeHttpFile", () => ({
  downloadMobileNativeHttpFile: async (request: Record<string, unknown>) => {
    downloadRequests.push(request);
    return {
      kind: "file",
      status: 200,
      headers: {},
      fileUri: "file:///tmp/raw-cover",
      byteLength: files.get("/tmp/raw-cover")?.byteLength ?? 0,
    };
  },
  releaseMobileNativeHttpFile: () => {},
}));

const { resolveMobileProcessedCoverUri } = await import(
  "./mobileSourceCoverImages.native"
);

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, 6, 0, 0, 0], 24);
  return bytes;
}

// Ciphertext: no image container at all until the source decrypts it.
const ENCRYPTED_COVER = new Uint8Array([0x3a, 0x91, 0x07, 0xee, 0x52, 0x10, 0xc4, 0x7b]);

function sourceReturning(output: Uint8Array | null) {
  const inputs: Uint8Array[] = [];
  return {
    inputs,
    source: {
      hasCoverImageProcessor: async () => true,
      processCoverImage: async (bytes: Uint8Array) => {
        inputs.push(bytes);
        return output;
      },
    },
  };
}

describe("resolveMobileProcessedCoverUri", () => {
  beforeEach(() => {
    files.clear();
    directories.clear();
    directories.add("/cache");
    downloadRequests.length = 0;
    files.set("/tmp/raw-cover", ENCRYPTED_COVER);
  });

  test("hands bytes that are not an image yet to the cover processor", async () => {
    const { source, inputs } = sourceReturning(png(300, 450));
    const uri = await resolveMobileProcessedCoverUri({
      source,
      request: { url: "https://covers.example/a.jpg", headers: {} },
      cacheKey: "encrypted-a",
    });
    expect(inputs).toEqual([ENCRYPTED_COVER]);
    expect(uri).toMatch(/^file:\/\/\/cache\/nemu-processed-covers\/cover-.*\.png$/);
  });

  test("bounds the raw download by bytes only, not by image checks", async () => {
    const { source } = sourceReturning(png(300, 450));
    await resolveMobileProcessedCoverUri({
      source,
      request: { url: "https://covers.example/b.jpg", headers: {} },
      cacheKey: "encrypted-b",
    });
    expect(downloadRequests).toHaveLength(1);
    expect(downloadRequests[0]!.maxResponseBytes).toBe(8 * 1024 * 1024);
    expect(downloadRequests[0]).not.toHaveProperty("maxImageDimension");
    expect(downloadRequests[0]).not.toHaveProperty("maxImagePixels");
  });

  test("rejects processed output that is not a safe image", async () => {
    for (const [cacheKey, output] of [
      ["still-encrypted", ENCRYPTED_COVER],
      ["oversized", png(20_000, 20_000)],
    ] as const) {
      const { source } = sourceReturning(output);
      const uri = await resolveMobileProcessedCoverUri({
        source,
        request: { url: `https://covers.example/${cacheKey}.jpg`, headers: {} },
        cacheKey,
      });
      expect(uri).toBeNull();
    }
    expect([...files.keys()].some((path) => path.includes("nemu-processed-covers"))).toBe(false);
  });
});
