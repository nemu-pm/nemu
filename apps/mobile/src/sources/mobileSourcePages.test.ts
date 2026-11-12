import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import type { InstalledSource } from "@/data/schema";
import {
  createMobileReaderRestoredPageProcessor,
  detectProcessedImageMimeType,
  MOBILE_READER_PROCESSED_IMAGE_MAX_BYTES,
  mapAidokuPageToReaderPage,
  refreshMobileReaderPages,
  resolveMobileReaderChapterIndex,
  type MobileReaderPage,
  type MobileReaderPageWindowResult,
  type MobileReaderProcessedPageStore,
} from "./mobileSourcePages";
import { defaultMobileSourceSessionCache } from "./mobileSourceExecutorCache";
import type {
  MobileAidokuExecutorBridge,
  MobileAidokuExecutorSource,
  MobileSourcePage,
} from "./mobileSourceExecutor";

const VALID_PNG_BYTES = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10,
  0, 0, 0, 13, 73, 72, 68, 82,
  0, 0, 0, 2, 0, 0, 0, 3,
]);
const VALID_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAAD";
const VALID_PNG_DATA_URI = `data:image/png;base64,${VALID_PNG_BASE64}`;

function makeAixPackage(): Uint8Array {
  return zipSync({
    "Payload/source.json": strToU8(
      JSON.stringify({
        info: {
          id: "en.example",
          name: "Example",
          version: 2,
          languages: ["en"],
        },
      })
    ),
    "Payload/main.wasm": new Uint8Array([0, 97, 115, 109]),
  });
}

function installedSource(overrides: Partial<InstalledSource> = {}): InstalledSource {
  return {
    id: "aidoku-community:en.example",
    registryId: "aidoku-community",
    sourceId: "en.example",
    name: "Example",
    version: 2,
    packageUri: "file:///cache/example.aix",
    packageCacheKey: "aix:aidoku-community:en.example",
    packageMetadata: {
      sourceId: "en.example",
      name: "Example",
      version: 2,
      listings: [],
      filters: [],
      settings: [],
      hasWasm: true,
    },
    ...overrides,
  };
}


function makeExecutorSource(
  onDispose?: () => void,
  overrides: Partial<MobileAidokuExecutorSource> = {},
): MobileAidokuExecutorSource {
  return {
    id: "en.example",
    async getSearchMangaList() {
      return { entries: [], hasNextPage: false };
    },
    async getMangaDetails(manga) {
      return { key: manga.key, title: manga.key };
    },
    async getChapterList() {
      return [
        // Oldest first: the reader's list comes back newest first.
        { key: "c1", chapterNumber: 1, title: "Start" },
        { key: "c2", chapterNumber: 2, title: "Selected", lang: "ja" },
        { key: "c3", chapterNumber: 3, title: "Latest" },
      ];
    },
    async getPageList(_manga, chapter) {
      return [
        { index: 0, url: `https://example.test/${chapter.key}/001.jpg` },
        { index: 1, url: `https://example.test/${chapter.key}/002.jpg` },
      ];
    },
    async getFilters() {
      return [];
    },
    async getListings() {
      return [];
    },
    async getMangaListForListing() {
      return { entries: [], hasNextPage: false };
    },
    async hasListingProvider() {
      return false;
    },
    async hasHomeProvider() {
      return false;
    },
    async hasListings() {
      return false;
    },
    async isOnlySearch() {
      return true;
    },
    async handlesBasicLogin() {
      return false;
    },
    async handlesWebLogin() {
      return false;
    },
    async getHome() {
      return null;
    },
    async getHomeWithPartials() {
      return null;
    },
    async modifyImageRequest(url) {
      return { url, headers: { Referer: "https://example.test" } };
    },
    async hasImageProcessor() {
      return false;
    },
    async processPageImage() {
      return null;
    },
    updateSettings() {},
    dispose() {
      onDispose?.();
    },
    ...overrides,
  };
}

function fetchResponse(response: Response): typeof fetch {
  return Object.assign(async () => response, {
    preconnect: () => undefined,
  }) as typeof fetch;
}

describe("mobile source reader pages", () => {
  test("detects processed image formats from their byte signatures", () => {
    expect(
      detectProcessedImageMimeType(
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      ),
    ).toBe("image/png");
    expect(
      detectProcessedImageMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])),
    ).toBe("image/jpeg");
    expect(
      detectProcessedImageMimeType(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
        ]),
      ),
    ).toBe("image/webp");
    expect(detectProcessedImageMimeType(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  beforeEach(async () => {
    await defaultMobileSourceSessionCache.clear();
  });

  afterEach(async () => {
    await defaultMobileSourceSessionCache.clear();
  });

  test("keeps a page size the server reported before download", () => {
    expect(mapAidokuPageToReaderPage({ index: 0, url: "https://k.test/p/1", id: "b:1", width: 2264, height: 1600 }, 0))
      .toMatchObject({ id: "b:1", sourceSize: { width: 2264, height: 1600 } });
    expect(mapAidokuPageToReaderPage({ index: 0, url: "https://k.test/p/1", width: 0, height: 1600 }, 0))
      .not.toHaveProperty("sourceSize");
  });

  test("maps Aidoku page URLs and base64 data into renderable reader pages", () => {
    expect(mapAidokuPageToReaderPage({ index: 3, url: "https://example.test/p.jpg" }, 0)).toEqual({
      id: "3:https://example.test/p.jpg",
      index: 3,
      imageUri: "https://example.test/p.jpg",
      imageUriOwnership: "source",
      headers: undefined,
      text: undefined,
      context: undefined,
    });
    expect(
      mapAidokuPageToReaderPage(
        { index: 4, url: "https://example.test/p2.jpg" },
        0,
        { url: "https://proxy.test/p2.jpg", headers: { Referer: "https://example.test" } }
      )
    ).toMatchObject({
      id: "4:https://proxy.test/p2.jpg",
      imageUri: "https://proxy.test/p2.jpg",
      imageUriOwnership: "source",
      headers: { Referer: "https://example.test" },
    });
    expect(
      mapAidokuPageToReaderPage({ index: 0, base64: VALID_PNG_BASE64 }, 0),
    ).toMatchObject({
      id: "b:0:0",
      index: 0,
      imageUri: VALID_PNG_DATA_URI,
      imageUriOwnership: "app",
    });
    const rejectedDataPage = mapAidokuPageToReaderPage(
      { index: 1, base64: "data:text/html;base64,PHNjcmlwdD4=" },
      1,
    );
    expect(rejectedDataPage).toMatchObject({
      id: "1:1",
      index: 1,
    });
    expect(rejectedDataPage.imageUri).toBeUndefined();
    expect(rejectedDataPage.imageUriOwnership).toBeUndefined();
    const mismatchedMimePage = mapAidokuPageToReaderPage(
      { index: 2, base64: "data:image/png;base64,/9j/4A==" },
      2,
    );
    expect(mismatchedMimePage.imageUri).toBeUndefined();
    expect(mismatchedMimePage.imageUriOwnership).toBeUndefined();
    const oversizedDimensionPage = mapAidokuPageToReaderPage(
      { index: 3, base64: "iVBORw0KGgoAAAANSUhEUgAAQAEAAAAB" },
      3,
    );
    expect(oversizedDimensionPage.imageUri).toBeUndefined();
    expect(oversizedDimensionPage.imageUriOwnership).toBeUndefined();
  });

  test("fetches pages using the matched source chapter and retains the cached session", async () => {
    let disposed = false;
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(() => {
            disposed = true;
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: {
          bridge,
          readBytes: async () => makeAixPackage(),
        },
        now: () => 1234,
      },
    );
    expect(result).toMatchObject({
      status: "ready",
      runtime: "native-aidoku",
      chapter: { id: "c2", title: "Selected", chapterNumber: 2, lang: "ja" },
      fetchedAt: 1234,
      chapters: [
        { id: "c3", title: "Latest", chapterNumber: 3 },
        { id: "c2", title: "Selected", chapterNumber: 2, lang: "ja" },
        { id: "c1", title: "Start", chapterNumber: 1 },
      ],
      pages: [
        {
          id: "0:https://example.test/c2/001.jpg",
          index: 0,
          imageUri: "https://example.test/c2/001.jpg",
          headers: undefined,
          imageProcessing: "pending",
        },
        {
          id: "1:https://example.test/c2/002.jpg",
          index: 1,
          imageUri: "https://example.test/c2/002.jpg",
          headers: undefined,
          imageProcessing: "pending",
        },
      ],
    });
    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a lazy page processor");
    }
    expect((await result.pageProcessor.processWindow(0))?.pages).toMatchObject([
      {
        headers: { Referer: "https://example.test" },
        imageProcessing: "fallback",
      },
      {
        headers: { Referer: "https://example.test" },
        imageProcessing: "fallback",
      },
    ]);
    expect(disposed).toBe(false);
    await defaultMobileSourceSessionCache.clear();
    expect(disposed).toBe(true);
  });

  test("starts the requested page list before the full chapter list resolves", async () => {
    let chapterListResolved = false;
    let pageListStartedBeforeChapterListResolved = false;
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getChapterList() {
              await Promise.resolve();
              chapterListResolved = true;
              return [{ key: "c2", chapterNumber: 2 }];
            },
            async getPageList(_manga, chapter) {
              pageListStartedBeforeChapterListResolved = !chapterListResolved;
              return [
                {
                  index: 0,
                  url: `https://example.test/${chapter.key}/001.jpg`,
                },
              ];
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      { executor: { bridge, readBytes: async () => makeAixPackage() } },
    );

    expect(result.status).toBe("ready");
    expect(pageListStartedBeforeChapterListResolved).toBe(true);
  });

  test("hands over the first paint before the chapter index resolves", async () => {
    let chapterListSettled = false;
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getChapterList() {
              await new Promise((resolve) => setTimeout(resolve, 20));
              chapterListSettled = true;
              return [{ key: "c2", chapterNumber: 2, title: "Selected" }];
            },
          }),
        };
      },
    };

    const firstPaints: {
      pages: number;
      chapterId: string;
      fetchedAt: number;
      chapterListSettled: boolean;
    }[] = [];
    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        now: () => 1234,
        onPagesReady: (firstPaint) => {
          firstPaints.push({
            pages: firstPaint.pages.length,
            chapterId: firstPaint.chapter.id,
            fetchedAt: firstPaint.fetchedAt,
            chapterListSettled,
          });
        },
      },
    );

    // The page list is handed over while the chapter index is still in flight.
    expect(firstPaints).toEqual([
      {
        pages: 2,
        chapterId: "c2",
        fetchedAt: 1234,
        chapterListSettled: false,
      },
    ]);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error("expected ready");
    // Both halves describe the same fetch, so the reader's restore identity
    // does not change when the index lands.
    expect(result.fetchedAt).toBe(1234);
    expect(result.pages).toHaveLength(2);
    expect(result.chapters.map((item) => item.id)).toEqual(["c2"]);
  });

  test("keeps the pages when the chapter index request fails", async () => {
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getChapterList() {
              throw new Error("chapter index unavailable");
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      { executor: { bridge, readBytes: async () => makeAixPackage() } },
    );

    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error("expected ready");
    expect(result.pages).toHaveLength(2);
    // No adjacent-chapter navigation, but the chapter still reads.
    expect(result.chapters).toEqual([]);
    expect(result.chapter.id).toBe("c2");
  });

  test("retries the page list with the listed chapter when the source needs its url", async () => {
    const pageListUrls: (string | undefined)[] = [];
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getChapterList() {
              return [
                {
                  key: "57356/424746",
                  chapterNumber: 1,
                  url: "https://soraraw.test/manga/hanako/ch-1",
                },
              ];
            },
            async getPageList(_manga, chapter) {
              pageListUrls.push(chapter.url);
              if (!chapter.url) throw new Error("no url to read the image key");
              return [{ index: 0, url: "https://img.test/001.jpg" }];
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "hanako",
      { id: "57356/424746" },
      { executor: { bridge, readBytes: async () => makeAixPackage() } },
    );

    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error("expected ready");
    expect(pageListUrls).toEqual([undefined, "https://soraraw.test/manga/hanako/ch-1"]);
    expect(result.pages).toHaveLength(1);
  });

  test("does not retry a page list failure the listed chapter cannot fix", async () => {
    let calls = 0;
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              calls += 1;
              throw new Error("source down");
            },
          }),
        };
      },
    };

    await expect(
      refreshMobileReaderPages(
        installedSource(),
        "blue-lock",
        { id: "c2", chapterNumber: 2 },
        { executor: { bridge, readBytes: async () => makeAixPackage() } },
      ),
    ).rejects.toThrow("source down");
    expect(calls).toBe(1);
  });

  test("trusts only validated resolvePageImage data as app-owned", async () => {
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return [
                { index: 0, url: "https://example.test/resolved.jpg" },
              ];
            },
            async resolvePageImage() {
              return VALID_PNG_BASE64;
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      { executor: { bridge, readBytes: async () => makeAixPackage() } },
    );
    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a page processor");
    }

    expect((await result.pageProcessor.processWindow(0))?.pages[0]).toMatchObject({
      imageUri: VALID_PNG_DATA_URI,
      imageUriOwnership: "app",
      imageProcessing: "ready",
    });
  });

  test("processes context pages with the source image processor", async () => {
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return [
                {
                  index: 0,
                  url: "https://example.test/scrambled.jpg",
                  context: { mode: "descramble" },
                },
              ];
            },
            async hasImageProcessor() {
              return true;
            },
            async processPageImage(imageData, context, requestUrl, requestHeaders, responseCode, responseHeaders) {
              expect(imageData).toEqual(new Uint8Array([1, 2, 3]));
              expect(context).toEqual({ mode: "descramble" });
              expect(requestUrl).toBe("https://example.test/scrambled.jpg");
              expect(requestHeaders).toEqual({ Referer: "https://example.test" });
              expect(responseCode).toBe(200);
              expect(responseHeaders).toEqual({ "content-type": "image/jpeg" });
              return VALID_PNG_BYTES.slice();
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: {
          bridge,
          readBytes: async () => makeAixPackage(),
        },
        processPageImages: true,
        fetchImpl: fetchResponse(
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { "content-type": "image/jpeg" },
          }),
        ),
      }
    );

    expect(result).toMatchObject({
      status: "ready",
      pages: [
        {
          id: "0:https://example.test/scrambled.jpg",
          index: 0,
          imageProcessing: "pending",
          context: { mode: "descramble" },
        },
      ],
    });
    if (result.status !== "ready") throw new Error("expected ready pages");
    const processed = await result.pageProcessor?.processWindow(0);
    expect(processed?.pages).toMatchObject([
      {
        id: "0:https://example.test/scrambled.jpg",
        index: 0,
        imageUri: VALID_PNG_DATA_URI,
        imageUriOwnership: "app",
        headers: undefined,
        imageProcessing: "ready",
        context: { mode: "descramble" },
      },
    ]);
  });

  test("processes remote pages without a context like Aidoku and the web reader", async () => {
    // Shonen Jump+ style: the source descrambles every page but its page list
    // carries no per-page context.
    const processedContexts: unknown[] = [];
    let hasImageProcessorCalls = 0;
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return [
                { index: 0, url: "https://example.test/no-context.jpg" },
              ];
            },
            async hasImageProcessor() {
              hasImageProcessorCalls += 1;
              return true;
            },
            async processPageImage(imageData, context, requestUrl) {
              expect(imageData).toEqual(new Uint8Array([1, 2, 3]));
              expect(requestUrl).toBe("https://example.test/no-context.jpg");
              processedContexts.push(context);
              return VALID_PNG_BYTES.slice();
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        processPageImages: true,
        fetchImpl: fetchResponse(
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { "content-type": "image/jpeg" },
          }),
        ),
      },
    );
    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a page processor");
    }

    expect(hasImageProcessorCalls).toBe(1);
    expect((await result.pageProcessor.processWindow(0))?.pages[0]).toMatchObject({
      id: "0:https://example.test/no-context.jpg",
      imageUri: VALID_PNG_DATA_URI,
      imageUriOwnership: "app",
      imageProcessing: "ready",
    });
    expect(processedContexts).toEqual([null]);
  });

  test("falls back before base64-expanding an oversized processor result", async () => {
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return [
                {
                  index: 0,
                  url: "https://example.test/oversized.jpg",
                  context: { mode: "descramble" },
                },
              ];
            },
            async hasImageProcessor() {
              return true;
            },
            async processPageImage() {
              return new Uint8Array(
                MOBILE_READER_PROCESSED_IMAGE_MAX_BYTES + 1,
              );
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        processPageImages: true,
        fetchImpl: Object.assign(
          async () =>
            new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
          { preconnect: () => undefined },
        ) as typeof fetch,
      },
    );
    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a page processor");
    }

    expect((await result.pageProcessor.processWindow(0))?.pages[0]).toMatchObject({
      imageUri: "https://example.test/oversized.jpg",
      imageProcessing: "failed",
    });
    expect(result.pageProcessor.cacheByteSize?.()).toBe(0);
  });

  test("does not trust processor output with unsafe decoded dimensions", async () => {
    const unsafePng = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10,
      0, 0, 0, 13, 73, 72, 68, 82,
      0, 0, 0x40, 0x01, 0, 0, 0, 1,
    ]);
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return [
                {
                  index: 0,
                  url: "https://example.test/unsafe-dimensions.jpg",
                  context: { mode: "descramble" },
                },
              ];
            },
            async hasImageProcessor() {
              return true;
            },
            async processPageImage() {
              return unsafePng;
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        processPageImages: true,
        fetchImpl: Object.assign(
          async () =>
            new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
          { preconnect: () => undefined },
        ) as typeof fetch,
      },
    );
    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a page processor");
    }

    expect((await result.pageProcessor.processWindow(0))?.pages[0]).toMatchObject({
      imageUri: "https://example.test/unsafe-dimensions.jpg",
      imageUriOwnership: "source",
      imageProcessing: "failed",
    });
    expect(result.pageProcessor.cacheByteSize?.()).toBe(0);
  });

  test("accepts the exact aggregate byte limit and evicts the next data URI", async () => {
    const processedUri = VALID_PNG_DATA_URI;
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return [0, 1].map((index) => ({
                index,
                url: `https://example.test/${index}.jpg`,
                context: { mode: "descramble" },
              }));
            },
            async hasImageProcessor() {
              return true;
            },
            async processPageImage() {
              return VALID_PNG_BYTES.slice();
            },
          }),
        };
      },
    };
    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        processPageImages: true,
        pageProcessingWindowRadius: 0,
        pageProcessingCacheSize: 7,
        pageProcessingCacheMaxBytes: processedUri.length * 2,
        fetchImpl: Object.assign(
          async () =>
            new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
          { preconnect: () => undefined },
        ) as typeof fetch,
      },
    );
    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a page processor");
    }

    expect((await result.pageProcessor.processWindow(0))?.pages[0]).toMatchObject({
      imageUri: processedUri,
      imageProcessing: "ready",
    });
    const second = await result.pageProcessor.processWindow(1);
    expect(result.pageProcessor.cacheSize()).toBe(1);
    expect(result.pageProcessor.cacheByteSize?.()).toBe(processedUri.length * 2);
    expect(second?.pages[0]?.imageProcessing).toBe("pending");
    expect(second?.pages[1]).toMatchObject({
      imageUri: processedUri,
      imageProcessing: "ready",
    });
  });

  test("defers processing until requested and keeps a bounded near-page window", async () => {
    let fetchCalls = 0;
    let requestRewriteCalls = 0;
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return Array.from({ length: 10 }, (_, index) => ({
                index,
                url: `https://example.test/${index}.jpg`,
                context: { mode: "descramble" },
              }));
            },
            async hasImageProcessor() {
              return true;
            },
            async modifyImageRequest(url) {
              requestRewriteCalls += 1;
              return { url, headers: { Referer: "https://example.test" } };
            },
            async processPageImage() {
              return VALID_PNG_BYTES.slice();
            },
          }),
        };
      },
    };
    const neighborsGate = Promise.withResolvers<void>();
    const fetchImpl = Object.assign(
      async () => {
        fetchCalls += 1;
        if (fetchCalls > 1) await neighborsGate.promise;
        return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      },
      { preconnect: () => undefined },
    ) as typeof fetch;

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        processPageImages: true,
        pageProcessingWindowRadius: 1,
        pageProcessingCacheSize: 3,
        fetchImpl,
      },
    );
    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a page processor");
    }
    expect(fetchCalls).toBe(0);
    expect(requestRewriteCalls).toBe(0);
    expect(result.pages.every((page) => page.imageProcessing === "pending")).toBe(true);

    const firstVisible = Promise.withResolvers<
      NonNullable<Awaited<ReturnType<typeof result.pageProcessor.processWindow>>>
    >();
    const firstPending = result.pageProcessor.processWindow(5, {
      onUpdate: firstVisible.resolve,
    });
    const firstVisibleResult = await firstVisible.promise;
    expect(firstVisibleResult.processedIndexes).toEqual([5]);
    expect(firstVisibleResult.pages[5]?.imageProcessing).toBe("ready");
    neighborsGate.resolve();
    const first = await firstPending;
    expect(first?.processedIndexes).toEqual([5, 4, 6]);
    expect(fetchCalls).toBe(3);
    expect(requestRewriteCalls).toBe(3);
    expect(result.pageProcessor.cacheSize()).toBe(3);

    const second = await result.pageProcessor.processWindow(8);
    expect(second?.processedIndexes).toEqual([8, 7, 9]);
    expect(fetchCalls).toBe(6);
    expect(requestRewriteCalls).toBe(6);
    expect(result.pageProcessor.cacheSize()).toBe(3);
    expect(second?.pages[5]?.imageProcessing).toBe("pending");
    expect(second?.pages[8]?.imageProcessing).toBe("ready");
  });

  test("skips stale page work after it waits in the per-source session queue", async () => {
    const firstEntered = Promise.withResolvers<void>();
    const releaseFirst = Promise.withResolvers<void>();
    const rewrittenIndexes: number[] = [];
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return [0, 1, 2].map((index) => ({
                index,
                url: `https://example.test/${index}.jpg`,
              }));
            },
            async modifyImageRequest(url) {
              const index = Number(url.match(/\/(\d+)\.jpg$/)?.[1]);
              rewrittenIndexes.push(index);
              if (index === 0) {
                firstEntered.resolve();
                await releaseFirst.promise;
              }
              return { url, headers: {} };
            },
          }),
        };
      },
    };
    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        pageProcessingWindowRadius: 0,
      },
    );
    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a page processor");
    }

    const first = result.pageProcessor.processWindow(0);
    await firstEntered.promise;
    const staleQueued = result.pageProcessor.processWindow(1);
    const latest = result.pageProcessor.processWindow(2);
    releaseFirst.resolve();

    expect(await first).toBeNull();
    expect(await staleQueued).toBeNull();
    expect((await latest)?.processedIndexes).toEqual([2]);
    expect(rewrittenIndexes).toEqual([0, 2]);
  });


  test("drops stale page-processing generations", async () => {
    const firstFetch = Promise.withResolvers<void>();
    let fetchCalls = 0;
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return Array.from({ length: 4 }, (_, index) => ({
                index,
                url: `https://example.test/${index}.jpg`,
                context: { mode: "descramble" },
              }));
            },
            async hasImageProcessor() {
              return true;
            },
            async processPageImage() {
              return VALID_PNG_BYTES.slice();
            },
          }),
        };
      },
    };
    const fetchImpl = Object.assign(
      async () => {
        fetchCalls += 1;
        if (fetchCalls === 1) {
          await firstFetch.promise;
        }
        return new Response(new Uint8Array([1]), { status: 200 });
      },
      { preconnect: () => undefined },
    ) as typeof fetch;
    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        processPageImages: true,
        pageProcessingWindowRadius: 0,
        pageProcessingCacheSize: 1,
        fetchImpl,
      },
    );
    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a page processor");
    }

    const stale = result.pageProcessor.processWindow(0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const current = result.pageProcessor.processWindow(3);
    firstFetch.resolve();
    expect(await stale).toBeNull();
    expect((await current)?.pages[3]?.imageProcessing).toBe("ready");
  });

  test("scroll reading resolves wanted pages in priority order and keeps request-only results for the chapter", async () => {
    const rewritten: number[] = [];
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return Array.from({ length: 40 }, (_, index) => ({
                index,
                url: `https://example.test/${index}.jpg`,
              }));
            },
            async modifyImageRequest(url) {
              rewritten.push(Number(url.match(/\/(\d+)\.jpg$/)?.[1]));
              return { url, headers: { Referer: "https://example.test" } };
            },
          }),
        };
      },
    };
    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        pageProcessingCacheSize: 1,
      },
    );
    const processor = result.status === "ready" ? result.pageProcessor : undefined;
    if (!processor?.processPages) throw new Error("expected processPages");

    const updates: number[][] = [];
    const firstBatch = [10, 11, 9, 12, 13];
    const done = Promise.withResolvers<void>();
    processor.processPages(firstBatch, {
      onUpdate: (update) => {
        updates.push(update.processedIndexes);
        if (updates.length === firstBatch.length) done.resolve();
      },
    });
    await done.promise;
    // One update per page, as each one finishes, nearest first.
    expect(updates.flat()).toEqual(firstBatch);
    expect(rewritten).toEqual(firstBatch);

    const later = Promise.withResolvers<MobileReaderPageWindowResult>();
    processor.processPages([20, 10, 11], { onUpdate: later.resolve });
    const update = await later.promise;
    expect(update.processedIndexes).toEqual([20]);
    // Already-resolved pages are not resolved again, and request-only
    // results outlive a one-entry image cache.
    expect(rewritten).toEqual([...firstBatch, 20]);
    expect(update.pages[9]?.imageProcessing).toBe("fallback");
    expect(update.pages[13]?.imageProcessing).toBe("fallback");
    expect(processor.cacheSize()).toBe(6);
  });

  test("scroll reading keeps in-flight work for pages still wanted and drops the rest", async () => {
    const gates = new Map<number, PromiseWithResolvers<void>>();
    const entered = new Map<number, PromiseWithResolvers<void>>();
    const fetched: number[] = [];
    for (const index of [0, 1, 2, 3, 4, 5]) {
      gates.set(index, Promise.withResolvers<void>());
      entered.set(index, Promise.withResolvers<void>());
    }
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return Array.from({ length: 6 }, (_, index) => ({
                index,
                url: `https://example.test/${index}.jpg`,
              }));
            },
            async hasImageProcessor() {
              return true;
            },
            async processPageImage() {
              return VALID_PNG_BYTES.slice();
            },
          }),
        };
      },
    };
    const fetchImpl = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        const index = Number(url.match(/\/(\d+)\.jpg$/)?.[1]);
        fetched.push(index);
        entered.get(index)?.resolve();
        await Promise.race([
          gates.get(index)!.promise,
          new Promise<void>((_, reject) =>
            init?.signal?.addEventListener("abort", () =>
              reject(new Error("aborted")),
            ),
          ),
        ]);
        return new Response(new Uint8Array([1]), { status: 200 });
      },
      { preconnect: () => undefined },
    ) as typeof fetch;
    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        processPageImages: true,
        fetchImpl,
      },
    );
    const processor = result.status === "ready" ? result.pageProcessor : undefined;
    if (!processor?.processPages) throw new Error("expected processPages");

    const ready: number[] = [];
    const onUpdate = (update: MobileReaderPageWindowResult) => {
      ready.push(...update.processedIndexes);
    };
    processor.processPages([0, 1, 2, 3], { onUpdate });
    // Byte fetches run outside the source session, several at once.
    await entered.get(0)!.promise;
    await entered.get(1)!.promise;
    await entered.get(2)!.promise;
    expect(fetched).toEqual([0, 1, 2]);

    // The reader moved on: 1 is still wanted, 0 and 2 are not.
    processor.processPages([5, 1, 4], { onUpdate });
    await entered.get(5)!.promise;
    await entered.get(4)!.promise;
    gates.get(1)!.resolve();
    gates.get(5)!.resolve();
    gates.get(4)!.resolve();
    gates.get(0)!.resolve();
    gates.get(2)!.resolve();
    for (let attempt = 0; attempt < 20 && ready.length < 3; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(ready.sort()).toEqual([1, 4, 5]);
    expect(fetched.filter((index) => index === 1)).toHaveLength(1);
    expect(fetched).not.toContain(3);
    processor.dispose();
  });

  test("keeps processed pages in the page store and shows them from a file on later visits", async () => {
    let fetchCalls = 0;
    let processCalls = 0;
    let rewriteCalls = 0;
    const files = new Map<string, Uint8Array>();
    const present = new Set<string>();
    const store: MobileReaderProcessedPageStore = {
      async get(identity) {
        const uri = `file:///cache/${encodeURIComponent(identity.url + identity.variant)}`;
        return files.has(uri) && present.has(uri) ? uri : null;
      },
      async put(identity, bytes, mimeType) {
        expect(mimeType).toBe("image/png");
        const uri = `file:///cache/${encodeURIComponent(identity.url + identity.variant)}`;
        files.set(uri, bytes);
        present.add(uri);
        return uri;
      },
      has: (uri) => present.has(uri),
    };
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return [0, 1].map((index) => ({
                index,
                url: `https://example.test/${index}.jpg`,
                context: { mode: "descramble" },
              }));
            },
            async hasImageProcessor() {
              return true;
            },
            async modifyImageRequest(url) {
              rewriteCalls += 1;
              return { url, headers: { Cookie: `session=${rewriteCalls}` } };
            },
            async processPageImage() {
              processCalls += 1;
              return VALID_PNG_BYTES.slice();
            },
          }),
        };
      },
    };
    const fetchImpl = Object.assign(
      async () => {
        fetchCalls += 1;
        return new Response(new Uint8Array([1]), { status: 200 });
      },
      { preconnect: () => undefined },
    ) as typeof fetch;
    const open = async () => {
      const result = await refreshMobileReaderPages(
        installedSource(),
        "blue-lock",
        { id: "c2", chapterNumber: 2 },
        {
          executor: { bridge, readBytes: async () => makeAixPackage() },
          processPageImages: true,
          pageProcessingWindowRadius: 0,
          processedPageStore: store,
          fetchImpl,
        },
      );
      if (result.status !== "ready" || !result.pageProcessor) {
        throw new Error("expected a page processor");
      }
      return result.pageProcessor;
    };

    const first = await open();
    const page = (await first.processWindow(0))?.pages[0];
    expect(page?.imageUri?.startsWith("file:///cache/")).toBe(true);
    expect(page?.imageUriOwnership).toBe("app");
    expect(page?.imageProcessing).toBe("ready");
    expect(page?.headers).toBeUndefined();
    // A file is not image data in the JS heap.
    expect(first.cacheByteSize?.()).toBe(0);
    expect([fetchCalls, processCalls, rewriteCalls]).toEqual([1, 1, 1]);
    first.dispose();

    // Reopened (new cookie and all): straight from the store.
    const second = await open();
    expect((await second.processWindow(0))?.pages[0]?.imageUri).toBe(page?.imageUri);
    expect([fetchCalls, processCalls, rewriteCalls]).toEqual([1, 1, 1]);

    // The cache evicted the file: the page is processed again.
    present.delete(page!.imageUri!);
    expect((await second.processWindow(0))?.pages[0]?.imageUri).toBe(page?.imageUri);
    expect([fetchCalls, processCalls, rewriteCalls]).toEqual([2, 2, 2]);
  });

  test("resolves a far page for Nemu Chat without moving, cancelling or evicting the window", async () => {
    const windowFetch = Promise.withResolvers<void>();
    const fetched: string[] = [];
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return Array.from({ length: 8 }, (_, index) => ({
                index,
                url: `https://example.test/${index}.jpg`,
                context: { mode: "descramble" },
              }));
            },
            async hasImageProcessor() {
              return true;
            },
            async processPageImage() {
              return VALID_PNG_BYTES.slice();
            },
          }),
        };
      },
    };
    const fetchImpl = Object.assign(
      async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        fetched.push(url);
        if (url.endsWith("/0.jpg")) await windowFetch.promise;
        return new Response(new Uint8Array([1]), { status: 200 });
      },
      { preconnect: () => undefined },
    ) as typeof fetch;
    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        processPageImages: true,
        pageProcessingWindowRadius: 0,
        pageProcessingCacheSize: 1,
        fetchImpl,
      },
    );
    const processor = result.status === "ready" ? result.pageProcessor : undefined;
    if (!processor?.resolvePage) throw new Error("expected resolvePage");

    const window = processor.processWindow(0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const far = processor.resolvePage(6);
    windowFetch.resolve();
    // The window finishes (not cancelled as a stale generation).
    expect((await window)?.pages[0]?.imageProcessing).toBe("ready");
    const page = await far;
    expect(page).toMatchObject({
      id: result.status === "ready" ? result.pages[6]!.id : "",
      imageUri: VALID_PNG_DATA_URI,
      imageUriOwnership: "app",
      imageProcessing: "ready",
    });
    // Page 6 never entered the window cache, so page 0 was not evicted.
    expect(processor.cacheSize()).toBe(1);
    expect((await processor.processWindow(0))?.processedIndexes).toEqual([0]);
    expect(fetched.filter((url) => url.endsWith("/0.jpg"))).toHaveLength(1);
    // A processed window page is reused; a disposed processor resolves nothing.
    expect((await processor.resolvePage(0))?.imageUri).toBe(VALID_PNG_DATA_URI);
    processor.dispose();
    expect(await processor.resolvePage(6)).toBeNull();
  });

  test("a page whose processing fails is a load failure (never the scrambled original); retry processes it again", async () => {
    let processCalls = 0;
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return [
                {
                  index: 0,
                  url: "https://example.test/scrambled.jpg",
                  context: { mode: "descramble" },
                },
              ];
            },
            async hasImageProcessor() {
              return true;
            },
            async processPageImage() {
              processCalls += 1;
              return processCalls > 1 ? VALID_PNG_BYTES : null;
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: {
          bridge,
          readBytes: async () => makeAixPackage(),
        },
        // A fresh body per fetch: the retry downloads the page again.
        fetchImpl: Object.assign(
          async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
          { preconnect: () => undefined },
        ) as typeof fetch,
        processPageImages: true,
      }
    );

    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a lazy page processor");
    }
    expect(result.pages[0]?.imageProcessing).toBe("pending");
    expect((await result.pageProcessor.processWindow(0))?.pages).toMatchObject([
      {
        id: "0:https://example.test/scrambled.jpg",
        imageUri: "https://example.test/scrambled.jpg",
        headers: { Referer: "https://example.test" },
        context: { mode: "descramble" },
        imageProcessing: "failed",
      },
    ]);
    const processor = result.pageProcessor;
    // Cached as failed: the window does not loop on it.
    expect((await processor.processWindow(0))?.pages[0]?.imageProcessing).toBe("failed");
    expect(processCalls).toBe(1);
    // Retry: shown pending at once, then processed again.
    const shown: Array<string | undefined> = [];
    const retried = await processor.retryPage?.(0, {
      onUpdate: (update) => shown.push(update.pages[0]?.imageProcessing),
    });
    expect(shown).toEqual(["pending"]);
    expect(processCalls).toBe(2);
    expect(retried?.processedIndexes).toEqual([0]);
    expect(retried?.pages[0]).toMatchObject({ imageProcessing: "ready", imageUriOwnership: "app" });
    // Nothing to retry on a page that did not fail.
    expect(await processor.retryPage?.(0)).toBeNull();
  });

  test("pages that arrive with headers go through the source's native decoration", async () => {
    const decorated: Array<{ url: string; headers: Record<string, string> }> = [];
    let modified = 0;
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getPageList() {
              return [
                {
                  index: 0,
                  url: "https://cdn.example.test/001.jpg",
                  headers: { Referer: "https://example.test" },
                },
                {
                  index: 1,
                  url: "https://cdn.example.test/002.jpg",
                  headers: { Referer: "https://example.test" },
                },
              ];
            },
            async modifyImageRequest(url) {
              modified += 1;
              return { url, headers: {} };
            },
            async decorateImageRequest(request) {
              decorated.push(request);
              if (request.url.endsWith("002.jpg")) throw new Error("native failed");
              return {
                url: request.url,
                headers: { ...request.headers, Cookie: "cf_clearance=abc", "User-Agent": "Source/17" },
              };
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      { executor: { bridge, readBytes: async () => makeAixPackage() } },
    );
    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a lazy page processor");
    }
    const pages = (await result.pageProcessor.processWindow(0))?.pages;
    // The page's own request is kept (no hook round trip), decorated natively;
    // a failed decoration keeps the page's headers exactly as they came.
    expect(modified).toBe(0);
    expect(decorated.map((request) => request.url)).toEqual([
      "https://cdn.example.test/001.jpg",
      "https://cdn.example.test/002.jpg",
    ]);
    expect(pages).toMatchObject([
      {
        imageUri: "https://cdn.example.test/001.jpg",
        headers: {
          Referer: "https://example.test",
          Cookie: "cf_clearance=abc",
          "User-Agent": "Source/17",
        },
      },
      {
        imageUri: "https://cdn.example.test/002.jpg",
        headers: { Referer: "https://example.test" },
      },
    ]);
  });

  test("keeps reader pages loadable when image request metadata fails", async () => {
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async modifyImageRequest() {
              throw new Error("request metadata failed");
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      {
        executor: {
          bridge,
          readBytes: async () => makeAixPackage(),
        },
      }
    );

    if (result.status !== "ready" || !result.pageProcessor) {
      throw new Error("expected a lazy page processor");
    }
    expect((await result.pageProcessor.processWindow(0))?.pages).toMatchObject([
      {
        id: "0:https://example.test/c2/001.jpg",
        imageUri: "https://example.test/c2/001.jpg",
        headers: undefined,
        imageProcessing: "fallback",
      },
      {
        id: "1:https://example.test/c2/002.jpg",
        imageUri: "https://example.test/c2/002.jpg",
        headers: undefined,
        imageProcessing: "fallback",
      },
    ]);
  });

  test("issues the page list before the chapter index", async () => {
    // iOS runs sandbox operations on one serial queue, so the request issued
    // first owns it. The page list is the only half that gates the first paint.
    const issued: string[] = [];
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getChapterList() {
              issued.push("chapters");
              return [{ key: "c2", chapterNumber: 2 }];
            },
            async getPageList(_manga, chapter) {
              issued.push("pages");
              return [
                { index: 0, url: `https://example.test/${chapter.key}/001.jpg` },
              ];
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      { executor: { bridge, readBytes: async () => makeAixPackage() } },
    );

    expect(result.status).toBe("ready");
    expect(issued).toEqual(["pages", "chapters"]);
  });

  test("reports a resolved chapter index as ready", async () => {
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      { executor: { bridge, readBytes: async () => makeAixPackage() } },
    );

    expect(result).toMatchObject({
      status: "ready",
      chapterIndexStatus: "ready",
    });
    expect(
      result.status === "ready" ? result.chapters.length : 0,
    ).toBeGreaterThan(0);
  });

  test("an empty chapter index is still ready, not unavailable", async () => {
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getChapterList() {
              return [];
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      { executor: { bridge, readBytes: async () => makeAixPackage() } },
    );

    expect(result).toMatchObject({
      status: "ready",
      chapters: [],
      chapterIndexStatus: "ready",
    });
  });

  test("marks a failed chapter index unavailable instead of an empty list", async () => {
    // The reader persists ready refreshes into a 7-day page-list cache; an
    // index failure must be distinguishable from a genuinely empty index.
    const bridge: MobileAidokuExecutorBridge = {
      async loadSource() {
        return {
          status: "ready",
          runtime: "native-aidoku",
          source: makeExecutorSource(undefined, {
            async getChapterList() {
              throw new Error("chapter index unavailable");
            },
          }),
        };
      },
    };

    const result = await refreshMobileReaderPages(
      installedSource(),
      "blue-lock",
      { id: "c2", chapterNumber: 2 },
      { executor: { bridge, readBytes: async () => makeAixPackage() } },
    );

    expect(result).toMatchObject({
      status: "ready",
      chapters: [],
      chapterIndexStatus: "unavailable",
    });
    // The pages still paint: a failed index never fails the refresh.
    expect(result.status === "ready" ? result.pages.length : 0).toBe(2);
  });

  describe("a page list restored from the cache that the source cannot refresh", () => {
    // The cached list keeps each page as the source listed it, still pending.
    const restored = (pages: MobileSourcePage[]): MobileReaderPage[] =>
      pages.map((page, index) => ({
        ...mapAidokuPageToReaderPage(page, index),
        imageProcessing: "pending" as const,
      }));
    const offlineFetch = Object.assign(
      async () => {
        throw new TypeError("Network request failed");
      },
      { preconnect: () => undefined },
    ) as typeof fetch;

    test("resolves its pending pages as the live list does, with no page-list request", async () => {
      let pageListCalls = 0;
      const bridge: MobileAidokuExecutorBridge = {
        async loadSource() {
          return {
            status: "ready",
            runtime: "native-aidoku",
            source: makeExecutorSource(undefined, {
              async getPageList() {
                pageListCalls += 1;
                throw new TypeError("Network request failed");
              },
            }),
          };
        },
      };
      const pages = restored([
        { index: 0, url: "https://example.test/c2/001.jpg" },
        { index: 1, url: "https://example.test/c2/002.jpg" },
      ]);

      const processor = await createMobileReaderRestoredPageProcessor(installedSource(), pages, {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        imageProcessor: false,
        pageProcessingWindowRadius: 0,
      });

      // The source's rewritten request (its headers): the page cache's key
      // for the page, so one read before shows from disk.
      expect((await processor?.processWindow(0))?.pages[0]).toMatchObject({
        id: pages[0]!.id,
        imageUri: "https://example.test/c2/001.jpg",
        headers: { Referer: "https://example.test" },
        imageProcessing: "fallback",
      });
      expect(pageListCalls).toBe(0);
    });

    test("an image-processing source shows stored pages and fails the rest with Retry", async () => {
      let processCalls = 0;
      const storedUri = "file:///cache/processed-001.png";
      const store: MobileReaderProcessedPageStore = {
        async get(identity) {
          return identity.url === "https://example.test/001.jpg" ? storedUri : null;
        },
        async put() {
          return null;
        },
        has: (uri) => uri === storedUri,
      };
      const bridge: MobileAidokuExecutorBridge = {
        async loadSource() {
          return {
            status: "ready",
            runtime: "native-aidoku",
            source: makeExecutorSource(undefined, {
              async hasImageProcessor() {
                return true;
              },
              async processPageImage() {
                processCalls += 1;
                return VALID_PNG_BYTES.slice();
              },
            }),
          };
        },
      };
      const pages = restored(
        [0, 1].map((index) => ({
          index,
          url: `https://example.test/00${index + 1}.jpg`,
          context: { mode: "descramble" },
        })),
      );

      const processor = await createMobileReaderRestoredPageProcessor(installedSource(), pages, {
        executor: { bridge, readBytes: async () => makeAixPackage() },
        imageProcessor: true,
        processPageImages: true,
        processedPageStore: store,
        fetchImpl: offlineFetch,
        pageProcessingWindowRadius: 1,
      });

      const resolved = (await processor?.processWindow(0))?.pages;
      expect(resolved?.[0]).toMatchObject({ imageUri: storedUri, imageProcessing: "ready" });
      expect(resolved?.[1]).toMatchObject({ imageProcessing: "failed" });
      expect(processCalls).toBe(0);
    });

    test("needs no processor when no page is pending", async () => {
      const pages = restored([{ index: 0, url: "https://example.test/001.jpg" }]).map((page) => ({
        ...page,
        imageProcessing: "fallback" as const,
      }));
      expect(
        await createMobileReaderRestoredPageProcessor(installedSource(), pages, { imageProcessor: false }),
      ).toBeUndefined();
    });
  });

  test("returns blocked pages when the executor cannot load", async () => {
    await expect(
      refreshMobileReaderPages(installedSource(), "blue-lock", { id: "c1" }, {
        executor: {
          readBytes: async () => makeAixPackage(),
        },
      })
    ).resolves.toMatchObject({
      status: "blocked",
      reason: "native-bridge-missing",
    });
  });
});

describe("resolveMobileReaderChapterIndex", () => {
  const chapters = [{ id: "c1" }, { id: "c2" }];
  const cached = [{ id: "c0" }];

  test("a ready index always wins, even when it is legitimately empty", () => {
    expect(
      resolveMobileReaderChapterIndex({
        chapterIndexStatus: "ready",
        chapters,
        persistedChapters: cached,
      }),
    ).toBe(chapters);
    expect(
      resolveMobileReaderChapterIndex({
        chapterIndexStatus: "ready",
        chapters: [],
        persistedChapters: cached,
      }),
    ).toEqual([]);
  });

  test("an unavailable index keeps the last known chapters", () => {
    // Regression: the cache preserved them but the in-memory state took the
    // empty list, so adjacent-chapter navigation vanished for the session.
    expect(
      resolveMobileReaderChapterIndex({
        chapterIndexStatus: "unavailable",
        chapters: [],
        previousChapters: chapters,
        persistedChapters: cached,
      }),
    ).toBe(chapters);
    expect(
      resolveMobileReaderChapterIndex({
        chapterIndexStatus: "unavailable",
        chapters: [],
        persistedChapters: cached,
      }),
    ).toBe(cached);
  });

  test("empty fallbacks are skipped so first paint cannot pin an empty index", () => {
    // The reader blanks `chapters` on first paint, before the index lands.
    expect(
      resolveMobileReaderChapterIndex({
        chapterIndexStatus: "unavailable",
        chapters: [],
        previousChapters: [],
        persistedChapters: cached,
      }),
    ).toBe(cached);
    expect(
      resolveMobileReaderChapterIndex({
        chapterIndexStatus: "unavailable",
        chapters: [],
        previousChapters: [],
        persistedChapters: [],
      }),
    ).toBeUndefined();
  });
});

describe("imported archive pages", () => {
  test("a localUri page is an app-owned image with no source request", () => {
    expect(
      mapAidokuPageToReaderPage({ index: 2, localUri: "file:///docs/local-archives/v/pages/000003.jpg", id: "v:3" }, 0),
    ).toEqual({
      id: "v:3",
      index: 2,
      imageUri: "file:///docs/local-archives/v/pages/000003.jpg",
      imageUriOwnership: "app",
    });
  });
});
