import { describe, expect, test } from "bun:test";
import type { ChapterSummary, MangaMetadata } from "@/data/schema";
import type { MobileReaderPage } from "@/sources/mobileSourcePages";
import { createMemoryMobileDownloadFiles } from "./mobileDownloadFilesMemory";
import { MobileDownloadManager, type MobileDownloadSourceAccess } from "./mobileDownloadManager";
import {
  MOBILE_DOWNLOADS_STATE_FILE,
  mobileDownloadChapterKey,
  mobileDownloadMangaKey,
  mobileDownloadPartialDirectory,
  mobileDownloadScopeDirectory,
} from "./mobileDownloadPaths";
import {
  clearMobileDownloadedCovers,
  findMobileDownloadedCoverFileUri,
  getMobileDownloadedCoverFileUri,
} from "./mobileDownloadedCovers";
import { MOBILE_DOWNLOAD_MISSING_PAGE_ATTEMPTS } from "./mobileDownloadRetry";
import { runMobileChapterDownload } from "./mobileDownloadRunner";
import type { MobileDownloadJob } from "./mobileDownloadTypes";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);
const HTML = new TextEncoder().encode("<!DOCTYPE html><title>Just a moment</title>");

const manga = { registryId: "aidoku", sourceId: "en.demo", mangaId: "m1" };
const chapter = (id: string): ChapterSummary => ({ id, title: `Chapter ${id}` });
const scope = mobileDownloadScopeDirectory("local");

function remotePages(count: number): MobileReaderPage[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index}`,
    index,
    imageUri: `https://img.example/${index}.jpg`,
    imageUriOwnership: "source" as const,
    imageProcessing: "pending" as const,
  }));
}

type FakeOptions = {
  pages?: (chapterId: string) => MobileReaderPage[];
  body?: (uri: string) => Uint8Array;
  /** Holds every image fetch until released. */
  gate?: Promise<void>;
  /** Fails an image fetch with this error instead. */
  fail?: (uri: string) => Error | null;
  /** The title's cover as the cover cache hands it over (absent: no cover access). */
  cover?: (uri: string) => Uint8Array | Error;
  /** The work's chapter index the source returns (default: c2, c1). */
  chapters?: () => ChapterSummary[] | null;
  metadata?: () => MangaMetadata | null;
};

function setup(options: FakeOptions = {}) {
  const files = createMemoryMobileDownloadFiles();
  const fetched: Array<{ uri: string; headers?: Record<string, string> }> = [];
  const coversFetched: string[] = [];
  let tempId = 0;
  let disposed = 0;
  const access: MobileDownloadSourceAccess = {
    async loadPages(job) {
      const pages = options.pages?.(job.chapter.id) ?? remotePages(3);
      return {
        pages,
        chapter: { ...job.chapter, title: `${job.chapter.title} (source)` },
        chapters: options.chapters ? options.chapters() : [chapter("c2"), chapter("c1")],
        metadata: options.metadata?.() ?? null,
        // The processor decorates the request, as the reader's does.
        resolvePage: async (index) => ({ ...pages[index]!, headers: { Referer: "https://site.example/" } }),
        dispose: () => {
          disposed += 1;
        },
      };
    },
    async fetchImage(request, signal) {
      fetched.push(request);
      await options.gate;
      if (signal.aborted) throw signal.reason;
      const failure = options.fail?.(request.uri);
      if (failure) throw failure;
      const uri = `file:///tmp/nemu-http-${(tempId += 1)}.part`;
      files.putExternal(uri, options.body?.(request.uri) ?? JPEG);
      return { fileUri: uri };
    },
    ...(options.cover
      ? {
          async fetchCover(uri: string) {
            coversFetched.push(uri);
            const body = options.cover!(uri);
            if (body instanceof Error) throw body;
            const fileUri = `file:///cache/nemu-image-cache/cover-${coversFetched.length}.jpg`;
            files.putExternal(fileUri, body);
            return { fileUri };
          },
        }
      : {}),
  };
  return { files, access, fetched, coversFetched, disposedCount: () => disposed };
}

const flush = async (times = 20) => {
  for (let index = 0; index < times; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const job = (id: string): MobileDownloadJob => ({
  key: mobileDownloadChapterKey({ ...manga, chapterId: id }),
  ...manga,
  chapter: chapter(id),
  mangaTitle: "Demo",
  status: "downloading",
  pagesDone: 0,
  pageCount: 0,
  bytes: 0,
  createdAt: 0,
  updatedAt: 0,
});

describe("chapter download runner", () => {
  test("saves every page with the decorated request, then renames the chapter into place", async () => {
    const { files, access, fetched, disposedCount } = setup({
      body: (uri) => (uri.endsWith("1.jpg") ? PNG : JPEG),
    });
    const progress: number[] = [];
    const result = await runMobileChapterDownload(
      job("c1"),
      {
        files,
        scopeDirectory: scope,
        loadPages: access.loadPages,
        fetchImage: access.fetchImage,
        now: () => 42,
        onProgress: ({ pagesDone }) => progress.push(pagesDone),
      },
      new AbortController().signal,
    );
    expect(result).toEqual({ pageCount: 3, bytes: JPEG.length * 2 + PNG.length, completedAt: 42 });
    expect(fetched.every((request) => request.headers?.Referer === "https://site.example/")).toBe(true);
    expect(progress.at(-1)).toBe(3);
    expect(disposedCount()).toBe(1);
    const names = [...files.files.keys()].map((path) => path.split("/").slice(-2).join("/"));
    expect(names.some((name) => name.endsWith(".partial/0001.jpg"))).toBe(false);
    expect(names.filter((name) => /\/000\d\.(jpg|png)$/.test(name)).sort()).toHaveLength(3);
  });

  test("keeps a text page, decodes a data page and refuses a non-image answer", async () => {
    const base = setup({
      pages: () => [
        { id: "t", index: 0, text: "Afterword" },
        { id: "d", index: 1, imageUri: `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`, imageUriOwnership: "app" },
      ],
    });
    const deps = {
      files: base.files,
      scopeDirectory: scope,
      loadPages: base.access.loadPages,
      fetchImage: base.access.fetchImage,
      now: () => 1,
      onProgress: () => undefined,
    };
    await expect(runMobileChapterDownload(job("c1"), deps, new AbortController().signal)).resolves.toMatchObject({
      pageCount: 2,
      bytes: PNG.length,
    });

    const html = setup({ body: () => HTML });
    await expect(
      runMobileChapterDownload(
        job("c2"),
        { ...deps, files: html.files, loadPages: html.access.loadPages, fetchImage: html.access.fetchImage },
        new AbortController().signal,
      ),
    ).rejects.toThrow("something other than an image");
  });

  test("a stopped run keeps its saved pages and the next run fetches only the rest", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = setup({ pages: () => remotePages(4) });
    const controller = new AbortController();
    let calls = 0;
    const deps = {
      files: first.files,
      scopeDirectory: scope,
      loadPages: first.access.loadPages,
      fetchImage: async (request: { uri: string }, signal: AbortSignal) => {
        calls += 1;
        // Two pages land, then the run is stopped while the next two wait.
        if (calls > 2) await gate;
        return first.access.fetchImage(request, signal);
      },
      now: () => 1,
      onProgress: () => undefined,
      pageConcurrency: 1,
    };
    const run = runMobileChapterDownload(job("c1"), deps, controller.signal);
    await flush();
    controller.abort(new DOMException("stop", "AbortError"));
    release();
    await expect(run).rejects.toThrow();
    const before = calls;
    await runMobileChapterDownload(job("c1"), deps, new AbortController().signal);
    expect(calls - before).toBe(2);
  });

  test("a page the source says is gone is asked for a few times, then fails the chapter naming it", async () => {
    const missing = setup({
      fail: (uri) => (uri.endsWith("/1.jpg") ? new Error("HTTP file download failed with status 404.") : null),
    });
    const run = runMobileChapterDownload(
      job("c1"),
      {
        files: missing.files,
        scopeDirectory: scope,
        loadPages: missing.access.loadPages,
        fetchImage: missing.access.fetchImage,
        now: () => 1,
        onProgress: () => undefined,
        missingPageRetryMs: 0,
      },
      new AbortController().signal,
    );
    await expect(run).rejects.toMatchObject({ name: "MobileDownloadPageError", missingPage: 2 });
    expect(missing.fetched.filter((request) => request.uri.endsWith("/1.jpg"))).toHaveLength(
      MOBILE_DOWNLOAD_MISSING_PAGE_ATTEMPTS,
    );
  });

  test("a page that fails once with a 404 and then arrives is saved", async () => {
    let answered = 0;
    const flaky = setup({
      fail: (uri) =>
        uri.endsWith("/0.jpg") && (answered += 1) === 1 ? new Error("HTTP file download failed with status 404.") : null,
    });
    await expect(
      runMobileChapterDownload(
        job("c1"),
        {
          files: flaky.files,
          scopeDirectory: scope,
          loadPages: flaky.access.loadPages,
          fetchImage: flaky.access.fetchImage,
          now: () => 1,
          onProgress: () => undefined,
          missingPageRetryMs: 0,
        },
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({ pageCount: 3 });
  });
});

describe("download manager", () => {
  async function ready(options: FakeOptions = {}) {
    const fake = setup(options);
    const manager = new MobileDownloadManager(fake.files, () => 7);
    await manager.switchProfileScope("local");
    manager.setSourceAccess(fake.access);
    return { ...fake, manager };
  }

  const request = (id: string) => ({ ...manga, chapter: chapter(id), mangaTitle: "Demo" });

  test("downloads queued chapters and serves them to the reader offline", async () => {
    const { manager } = await ready();
    manager.enqueue([request("c1")]);
    await flush();
    const key = mobileDownloadChapterKey({ ...manga, chapterId: "c1" });
    expect(manager.getState().chapters[key]).toMatchObject({ pageCount: 3, mangaTitle: "Demo" });
    const opened = await manager.loadDownloadedChapter({ ...manga, chapterId: "c1" });
    expect(opened?.pages.map((page) => [page.imageUriOwnership, page.id])).toEqual([
      ["app", "p0"],
      ["app", "p1"],
      ["app", "p2"],
    ]);
    expect(opened?.chapter.title).toBe("Chapter c1 (source)");
    expect(opened?.chapters.map((item) => item.id)).toEqual(["c2", "c1"]);
  });

  test("a missing page file sends the reader back to the source", async () => {
    const { manager, files } = await ready();
    manager.enqueue([request("c1")]);
    await flush();
    const page = [...files.files.keys()].find((path) => path.endsWith("0002.jpg"))!;
    files.files.delete(page);
    expect(await manager.loadDownloadedChapter({ ...manga, chapterId: "c1" })).toBeNull();
  });

  test("persists the queue and restores it for the same profile only", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { manager, files, access } = await ready({ gate });
    manager.enqueue([request("c1"), request("c2")]);
    await flush();
    await manager.flush();
    const saved = JSON.parse((await files.readText(`${scope}/${MOBILE_DOWNLOADS_STATE_FILE}`))!);
    expect(saved.jobs.map((job: MobileDownloadJob) => job.status)).toEqual(["downloading", "queued"]);

    // A relaunch: the running chapter is queued again.
    const relaunched = new MobileDownloadManager(files, () => 8);
    await relaunched.switchProfileScope("local");
    expect(relaunched.getState().jobs.map((job) => job.status)).toEqual(["queued", "queued"]);

    // Another account sees none of it.
    await relaunched.switchProfileScope("account-b");
    expect(relaunched.getState().jobs).toEqual([]);
    release();
    void access;
  });

  test("waits for the network and for Wi-Fi when asked", async () => {
    const { manager, fetched } = await ready();
    manager.setNetwork({ connected: false, unmetered: false });
    manager.enqueue([request("c1")]);
    await flush();
    expect(fetched).toHaveLength(0);
    manager.setWifiOnly(true);
    manager.setNetwork({ connected: true, unmetered: false });
    await flush();
    expect(fetched).toHaveLength(0);
    expect(manager.isWaitingForNetwork()).toBe(true);
    manager.setNetwork({ connected: true, unmetered: true });
    await flush();
    expect(Object.keys(manager.getState().chapters)).toHaveLength(1);
  });

  test("a chapter whose pages failed just before the network was reported gone resumes with it", async () => {
    let offline = true;
    let clock = 100_000;
    const fake = setup({ body: () => (offline ? HTML : JPEG) });
    const manager = new MobileDownloadManager(fake.files, () => clock);
    await manager.switchProfileScope("local");
    manager.setSourceAccess(fake.access);
    manager.setNetwork({ connected: true, unmetered: true });
    manager.enqueue([request("c1")]);
    await flush();
    expect(manager.getState().jobs[0]?.status).toBe("failed");
    clock += 1_000;
    manager.setNetwork({ connected: false, unmetered: null });
    expect(manager.getState().jobs[0]?.status).toBe("queued");
    offline = false;
    manager.setNetwork({ connected: true, unmetered: true });
    await flush();
    expect(Object.keys(manager.getState().chapters)).toHaveLength(1);
  });

  test("a chapter that failed long before the network went away stays failed", async () => {
    let clock = 100_000;
    const fake = setup({ body: () => HTML });
    const manager = new MobileDownloadManager(fake.files, () => clock);
    await manager.switchProfileScope("local");
    manager.setSourceAccess(fake.access);
    manager.enqueue([request("c1")]);
    await flush();
    clock += 60_000;
    manager.setNetwork({ connected: false, unmetered: null });
    expect(manager.getState().jobs[0]?.status).toBe("failed");
  });

  test("says while the queue runs, and counts the downloads someone starts", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { manager } = await ready({ gate });
    expect(manager.isRunning()).toBe(false);
    manager.enqueue([request("c1"), request("c2")]);
    expect(manager.getUserStarts()).toBe(1);
    expect(manager.isRunning()).toBe(true);
    // Already queued: nothing started.
    manager.enqueue([request("c1")]);
    expect(manager.getUserStarts()).toBe(1);
    await flush();
    manager.setNetwork({ connected: false, unmetered: null });
    release();
    await flush();
    expect(manager.getState().jobs.map((job) => job.status)).toEqual(["queued", "queued"]);
    expect(manager.isRunning()).toBe(false);
    manager.pause(null);
    manager.resume(null);
    expect(manager.getUserStarts()).toBe(2);
    expect(manager.isRunning()).toBe(false);
  });

  test("background time running out holds the queue until the app is back", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { manager, fetched } = await ready({ gate });
    manager.enqueue([request("c1"), request("c2")]);
    await flush();
    await manager.suspend();
    release();
    await flush();
    expect(manager.getState().jobs.map((job) => job.status)).toEqual(["queued", "queued"]);
    expect(manager.isRunning()).toBe(false);
    const fetchedWhileSuspended = fetched.length;
    manager.setNetwork({ connected: true, unmetered: true });
    await flush();
    expect(fetched).toHaveLength(fetchedWhileSuspended);
    manager.wake();
    await flush();
    expect(Object.keys(manager.getState().chapters)).toHaveLength(2);
  });

  test("a chapter that failed after the background time ran out is retried when the app is back", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let clock = 100_000;
    let body = HTML;
    const fake = setup({ gate, body: () => body });
    const manager = new MobileDownloadManager(fake.files, () => clock);
    await manager.switchProfileScope("local");
    manager.setSourceAccess(fake.access);
    manager.enqueue([request("c1")]);
    await flush();
    // The app was held up: its request failed before JS heard the time ran out.
    clock = 101_000;
    release();
    await flush();
    expect(manager.getState().jobs[0]?.status).toBe("failed");
    await manager.suspend(100_500);
    body = JPEG;
    manager.wake();
    await flush();
    expect(Object.keys(manager.getState().chapters)).toHaveLength(1);
  });

  test("pause holds the chapter, cancel drops it and its partial pages", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { manager, files } = await ready({ gate });
    const key = mobileDownloadChapterKey({ ...manga, chapterId: "c1" });
    manager.enqueue([request("c1")]);
    await flush();
    manager.pause(new Set([key]));
    release();
    await flush();
    expect(manager.getState().jobs[0]?.status).toBe("paused");
    manager.cancel(new Set([key]));
    await flush();
    expect(manager.getState().jobs).toEqual([]);
    const partial = `${scope}/${mobileDownloadPartialDirectory({ ...manga, chapterId: "c1" })}`;
    expect(files.exists(partial)).toBe(false);
  });

  test("a failing chapter is marked failed and can be retried", async () => {
    let body = HTML;
    const { manager } = await ready({ body: () => body });
    const key = mobileDownloadChapterKey({ ...manga, chapterId: "c1" });
    manager.enqueue([request("c1")]);
    await flush();
    expect(manager.getState().jobs[0]).toMatchObject({ status: "failed" });
    body = JPEG;
    manager.resume(new Set([key]));
    await flush();
    expect(manager.getState().chapters[key]).toBeDefined();
  });

  test("a chapter with a missing page fails, says which, and the queue moves on", async () => {
    let clock = 100_000;
    const fake = setup({
      fail: (uri) => (uri.endsWith("/1.jpg") ? new Error("HTTP file download failed with status 410.") : null),
      pages: (chapterId) => (chapterId === "c1" ? remotePages(3) : remotePages(1)),
    });
    const manager = new MobileDownloadManager(fake.files, () => clock, { missingPageRetryMs: 0 });
    await manager.switchProfileScope("local");
    manager.setSourceAccess(fake.access);
    manager.enqueue([request("c1"), request("c2")]);
    await flush(60);
    expect(manager.getState().jobs).toMatchObject([{ status: "failed", missingPage: 2 }]);
    expect(Object.values(manager.getState().chapters).map((item) => item.chapter.id)).toEqual(["c2"]);
    // Not the network's fault: it stays failed when the network goes away.
    clock += 1_000;
    manager.setNetwork({ connected: false, unmetered: null });
    expect(manager.getState().jobs[0]).toMatchObject({ status: "failed", missingPage: 2 });
    // A retry starts clean.
    manager.resume(null);
    expect(manager.getState().jobs[0]?.missingPage).toBeUndefined();
  });

  test("a chapter the network let down goes back in line, and the queue waits longer per failure", async () => {
    let answer = false;
    const waits: number[] = [];
    const fake = setup({ fail: () => (answer ? null : new Error("The request timed out.")) });
    const manager = new MobileDownloadManager(fake.files, () => 7, {
      networkRetryMs: (failures) => {
        waits.push(failures);
        return failures === 1 ? 50 : 60_000;
      },
    });
    await manager.switchProfileScope("local");
    manager.setSourceAccess(fake.access);
    manager.setNetwork({ connected: true, unmetered: true });
    manager.enqueue([request("c1")]);
    await flush();
    expect(manager.getState().jobs[0]?.status).toBe("queued");
    expect(manager.isWaitingForNetwork()).toBe(true);
    expect(manager.isRunning()).toBe(false);
    expect(manager.getNetworkRetryFailures()).toBe(1);
    // The wait runs out and the chapter fails again: the next wait is longer.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await flush();
    expect(waits).toEqual([1, 2]);
    expect(manager.getNetworkRetryFailures()).toBe(2);
    answer = true;
    manager.setNetwork({ connected: true, unmetered: false });
    await flush();
    expect(Object.keys(manager.getState().chapters)).toHaveLength(1);
    expect(manager.isWaitingForNetwork()).toBe(false);
    expect(manager.getNetworkRetryFailures()).toBe(0);
  });

  test("a network the queue may not use is no retry: Wi-Fi only on cellular, or offline", async () => {
    const fake = setup({ fail: () => new Error("The request timed out.") });
    const manager = new MobileDownloadManager(fake.files, () => 7, { networkRetryMs: () => 60_000 });
    await manager.switchProfileScope("local");
    manager.setSourceAccess(fake.access);
    manager.setNetwork({ connected: true, unmetered: true });
    manager.setWifiOnly(true);
    manager.enqueue([request("c1")]);
    await flush();
    expect(manager.getNetworkRetryFailures()).toBe(1);
    manager.setNetwork({ connected: true, unmetered: false });
    expect(manager.getNetworkRetryFailures()).toBe(0);
    manager.setNetwork({ connected: false, unmetered: null });
    expect(manager.getNetworkRetryFailures()).toBe(0);
    manager.cancel(null);
  });

  test("a queue waiting out a network failure starts at once when the network changes or someone retries", async () => {
    let answer = false;
    const fake = setup({ fail: () => (answer ? null : new Error("The network connection was lost.")) });
    const manager = new MobileDownloadManager(fake.files, () => 7, { networkRetryMs: () => 60_000 });
    await manager.switchProfileScope("local");
    manager.setSourceAccess(fake.access);
    manager.setNetwork({ connected: true, unmetered: true });
    manager.enqueue([request("c1")]);
    await flush();
    expect(manager.getState().jobs[0]?.status).toBe("queued");
    // The same network again (a repeated listener event) changes nothing.
    const fetchedWhileWaiting = fake.fetched.length;
    manager.setNetwork({ connected: true, unmetered: true });
    await flush();
    expect(manager.getState().jobs[0]?.status).toBe("queued");
    expect(fake.fetched).toHaveLength(fetchedWhileWaiting);
    answer = true;
    manager.setNetwork({ connected: true, unmetered: false });
    await flush();
    expect(Object.keys(manager.getState().chapters)).toHaveLength(1);

    // Back to the app, or a download someone starts, ends the wait too.
    answer = false;
    manager.enqueue([request("c2")]);
    await flush();
    expect(manager.isWaitingForNetwork()).toBe(true);
    answer = true;
    manager.wake();
    await flush();
    expect(Object.keys(manager.getState().chapters)).toHaveLength(2);
    answer = false;
    manager.enqueue([request("c3")]);
    await flush();
    answer = true;
    manager.enqueue([request("c4")]);
    await flush(60);
    expect(Object.keys(manager.getState().chapters)).toHaveLength(4);
  });

  test("saves the cover with the title's first chapter and keeps it for the cover cache", async () => {
    const cover = "https://img.example/cover.jpg";
    const { manager, files, coversFetched } = await ready({
      metadata: () => ({ title: "Demo", cover }),
      cover: () => PNG,
    });
    manager.enqueue([request("c1"), request("c2")]);
    await flush(60);
    expect(coversFetched).toEqual([cover]);
    const saved = getMobileDownloadedCoverFileUri(cover);
    expect(saved).toMatch(/\/cover\.png$/);
    expect(files.files.get(saved!.replace("memory://nemu-downloads/", ""))).toEqual(PNG);
    expect(getMobileDownloadedCoverFileUri("https://img.example/other.jpg")).toBeNull();

    // A relaunch finds it again.
    await manager.flush();
    clearMobileDownloadedCovers();
    const relaunched = new MobileDownloadManager(files, () => 8);
    await relaunched.switchProfileScope("local");
    expect(await findMobileDownloadedCoverFileUri(cover)).toBe(saved);

    // The title's last chapter deleted: the cover goes with it.
    await relaunched.deleteChapters(new Set([mobileDownloadChapterKey({ ...manga, chapterId: "c1" })]));
    expect(getMobileDownloadedCoverFileUri(cover)).toBe(saved);
    await relaunched.deleteChapters(new Set([mobileDownloadChapterKey({ ...manga, chapterId: "c2" })]));
    expect(getMobileDownloadedCoverFileUri(cover)).toBeNull();
    expect([...files.files.keys()].filter((path) => !path.endsWith(MOBILE_DOWNLOADS_STATE_FILE))).toEqual([]);
  });

  test("a cover that cannot be saved leaves the chapter downloaded; deleting the title drops a saved one", async () => {
    let body: Uint8Array | Error = new Error("The request timed out.");
    const cover = "https://img.example/cover.jpg";
    const { manager, coversFetched } = await ready({ metadata: () => ({ title: "Demo", cover }), cover: () => body });
    manager.enqueue([request("c1")]);
    await flush();
    expect(Object.keys(manager.getState().chapters)).toHaveLength(1);
    expect(getMobileDownloadedCoverFileUri(cover)).toBeNull();
    // The next chapter tries again; something that is not an image is never kept.
    body = HTML;
    manager.enqueue([request("c2")]);
    await flush();
    expect(getMobileDownloadedCoverFileUri(cover)).toBeNull();
    body = JPEG;
    manager.enqueue([request("c3")]);
    await flush();
    expect(coversFetched).toHaveLength(3);
    expect(getMobileDownloadedCoverFileUri(cover)).toMatch(/\/cover\.jpg$/);
    await manager.deleteManga(mobileDownloadMangaKey(manga));
    expect(getMobileDownloadedCoverFileUri(cover)).toBeNull();
  });

  test("deletes a title's chapters and every download", async () => {
    const { manager, files } = await ready();
    manager.enqueue([request("c1"), request("c2"), { ...request("x1"), mangaId: "m2" }]);
    await flush(60);
    expect(Object.keys(manager.getState().chapters)).toHaveLength(3);
    await manager.deleteManga(mobileDownloadMangaKey(manga));
    expect(Object.values(manager.getState().chapters).map((item) => item.chapter.id)).toEqual(["x1"]);
    await manager.deleteAll();
    expect(manager.getState().chapters).toEqual({});
    expect([...files.files.keys()].filter((path) => !path.endsWith(MOBILE_DOWNLOADS_STATE_FILE))).toEqual([]);
  });

  test("keeps the title's details and chapter index for the title page offline", async () => {
    let metadata: MangaMetadata | null = { title: "Demo", description: "A demo.", tags: ["Comedy"], cover: "https://img.example/c.jpg" };
    const { manager } = await ready({ metadata: () => metadata });
    expect(await manager.loadDownloadedTitle(manga)).toBeNull();
    manager.enqueue([request("c1")]);
    await flush();
    // A later chapter whose run had no details keeps the saved ones.
    metadata = null;
    manager.enqueue([request("c2")]);
    await flush();
    expect(await manager.loadDownloadedTitle(manga)).toEqual({
      metadata: { title: "Demo", description: "A demo.", tags: ["Comedy"], cover: "https://img.example/c.jpg" },
      partialMetadata: false,
      chapters: [chapter("c2"), chapter("c1")],
      fetchedAt: 7,
    });
    expect(await manager.loadDownloadedTitle({ ...manga, mangaId: "m2" })).toBeNull();
  });

  test("without saved details or index the title page lists the downloaded chapters", async () => {
    const { manager } = await ready({ chapters: () => null });
    manager.enqueue([
      { ...request("c1"), chapter: { ...chapter("c1"), chapterNumber: 1 } },
      { ...request("c2"), chapter: { ...chapter("c2"), chapterNumber: 2 } },
    ]);
    await flush(60);
    const title = await manager.loadDownloadedTitle(manga);
    expect(title?.metadata).toEqual({ title: "Demo" });
    expect(title?.partialMetadata).toBe(true);
    expect(title?.chapters.map((item) => item.id)).toEqual(["c2", "c1"]);
  });

  test("Clear All Data removes every profile's downloads", async () => {
    const { manager, files } = await ready();
    manager.enqueue([request("c1")]);
    await flush();
    await manager.switchProfileScope("account-b");
    await manager.switchProfileScope("local");
    expect(Object.keys(manager.getState().chapters)).toHaveLength(1);
    await manager.clearDevice();
    expect(manager.getState().chapters).toEqual({});
    expect([...files.files.keys()].filter((path) => !path.endsWith(MOBILE_DOWNLOADS_STATE_FILE))).toEqual([]);
  });
});
