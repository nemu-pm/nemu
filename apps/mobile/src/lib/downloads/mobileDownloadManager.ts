import type { ChapterSummary, MangaMetadata } from "@/data/schema";
import type { MobileReaderPage } from "@/sources/mobileSourcePages";
import type { MobileDownloadFiles } from "./mobileDownloadFiles";
import {
  MOBILE_DOWNLOADS_STATE_FILE,
  mobileDownloadChapterDirectory,
  mobileDownloadMangaDirectory,
  mobileDownloadMangaKey,
  mobileDownloadMangaKeyOfChapter,
  mobileDownloadPartialDirectory,
  mobileDownloadScopeDirectory,
} from "./mobileDownloadPaths";
import {
  cancelMobileDownloads,
  completeMobileDownloadJob,
  createMobileDownloadState,
  enqueueMobileDownloads,
  failMobileDownloadJob,
  mobileDownloadJobKeysForManga,
  mobileDownloadedChapterKeysForManga,
  pauseMobileDownloads,
  pickRunnableMobileDownloads,
  progressMobileDownloadJob,
  removeMobileDownloadedChapters,
  requeueMobileDownloadJob,
  requeueMobileDownloadJobsFailedSince,
  restoreMobileDownloadState,
  resumeMobileDownloads,
  startMobileDownloadJob,
} from "./mobileDownloadQueue";
import {
  mobileDownloadedReaderPages,
  readMobileDownloadChapterIndex,
  readMobileDownloadCover,
  readMobileDownloadManifest,
  readMobileDownloadTitle,
} from "./mobileDownloadStore";
import {
  clearMobileDownloadedCovers,
  deleteMobileDownloadedCover,
  setMobileDownloadedCover,
  setMobileDownloadedCoversIndexed,
} from "./mobileDownloadedCovers";
import {
  isMobileDownloadNetworkError,
  mobileDownloadNetworkRetryDelayMs,
} from "./mobileDownloadRetry";
import {
  MobileDownloadPageError,
  runMobileChapterDownload,
  type MobileDownloadPageSource,
} from "./mobileDownloadRunner";
import type {
  MobileDownloadChapterRef,
  MobileDownloadJob,
  MobileDownloadMangaRef,
  MobileDownloadRequest,
  MobileDownloadState,
} from "./mobileDownloadTypes";

/**
 * The one download queue: owns the live state, persists it per account
 * profile, and runs queued chapters while the network allows. React reads it
 * through `useSyncExternalStore` (`useMobileDownloads.ts`).
 */

export type MobileDownloadSourceAccess = {
  loadPages(job: MobileDownloadJob, signal: AbortSignal): Promise<MobileDownloadPageSource>;
  fetchImage(
    request: { uri: string; headers?: Record<string, string> },
    signal: AbortSignal,
  ): Promise<{ fileUri: string }>;
  /** A file of a cover, from the cover image cache (fetched into it when missing); never moved. */
  fetchCover?(uri: string, signal: AbortSignal): Promise<{ fileUri: string }>;
};

/** `null`: not known yet (treated as allowed, so a slow probe never blocks). */
export type MobileDownloadNetwork = {
  connected: boolean | null;
  /** Wi-Fi or Ethernet, as opposed to cellular. */
  unmetered: boolean | null;
};

export type MobileDownloadedChapterPages = {
  pages: MobileReaderPage[];
  chapter: ChapterSummary;
  chapters: ChapterSummary[];
  fetchedAt: number;
};

/** A title with downloads, as its title page paints it with no network. */
export type MobileDownloadedTitle = {
  metadata: MangaMetadata;
  /** Only the title is known: the details were never saved with a download. */
  partialMetadata: boolean;
  chapters: ChapterSummary[];
  /** When the newest of its chapters finished. */
  fetchedAt: number;
};

type StopReason = "pause" | "cancel" | "scope" | "network" | "suspend";

/** Waits the queue keeps (tests shorten them). */
export type MobileDownloadTimings = {
  /** Before asking again for a page the source says is gone. */
  missingPageRetryMs?: number;
  /** Before the queue starts again after network failures in a row. */
  networkRetryMs?: (failures: number) => number;
};

const SAVE_DELAY_MS = 400;
/** A chapter that failed this shortly before the network went away failed because of it. */
export const MOBILE_DOWNLOAD_NETWORK_LOSS_WINDOW_MS = 15_000;

export class MobileDownloadManager {
  private state: MobileDownloadState = createMobileDownloadState();
  private scopeDirectory: string | null = null;
  private loading: Promise<void> = Promise.resolve();
  private readonly running = new Map<string, { controller: AbortController; stop?: StopReason }>();
  private readonly settling = new Set<Promise<void>>();
  private readonly listeners = new Set<() => void>();
  private access: MobileDownloadSourceAccess | null = null;
  private network: MobileDownloadNetwork = { connected: null, unmetered: null };
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> = Promise.resolve();
  /** Since when the app's background time ran out (epoch ms); null while it may run. */
  private suspendedAt: number | null = null;
  /** Network failures in a row (a saved page or a finished chapter resets it). */
  private networkFailures = 0;
  /** Set while the queue waits out a network failure before starting again. */
  private networkHold: ReturnType<typeof setTimeout> | null = null;
  private userStarts = 0;

  constructor(
    private readonly files: MobileDownloadFiles,
    private readonly now: () => number = Date.now,
    private readonly timings: MobileDownloadTimings = {},
  ) {}

  getState = (): MobileDownloadState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Resolves once the active profile's queue has been read from disk. */
  ready(): Promise<void> {
    return this.loading;
  }

  /** Downloads someone started or resumed (each one that changed the queue). */
  getUserStarts = (): number => this.userStarts;

  /** The source access the queue runs with; nothing starts before it is set. */
  setSourceAccess(access: MobileDownloadSourceAccess | null): void {
    this.access = access;
    this.pump();
  }

  setNetwork(network: MobileDownloadNetwork): void {
    const lost = network.connected === false && this.network.connected !== false;
    const changed =
      network.connected !== this.network.connected || network.unmetered !== this.network.unmetered;
    this.network = network;
    // Another network (back online, Wi-Fi to cellular): worth trying at once.
    if (changed && network.connected !== false) this.releaseNetworkHold(true);
    if (lost) {
      const now = this.now();
      this.update(requeueMobileDownloadJobsFailedSince(this.state, now - MOBILE_DOWNLOAD_NETWORK_LOSS_WINDOW_MS, now));
    }
    if (!this.canRun()) this.stopAll("network");
    this.pump();
  }

  /**
   * Switches to a profile's downloads. Running chapters stop (and stay
   * queued for that profile); the previous profile's state is saved first.
   */
  switchProfileScope(profileScope: string): Promise<void> {
    const directory = mobileDownloadScopeDirectory(profileScope);
    if (directory === this.scopeDirectory) return this.loading;
    this.loading = this.loading
      .catch(() => undefined)
      .then(async () => {
        this.stopAll("scope");
        this.releaseNetworkHold(true);
        await Promise.allSettled([...this.settling]);
        await this.flush();
        this.scopeDirectory = directory;
        try {
          this.files.prepareRoot();
        } catch {
          // Reading can still work; writes will report their own failure.
        }
        const text = await this.files.readText(`${directory}/${MOBILE_DOWNLOADS_STATE_FILE}`).catch(() => null);
        let parsed: unknown = null;
        try {
          parsed = text ? (JSON.parse(text) as unknown) : null;
        } catch {
          parsed = null;
        }
        this.state = restoreMobileDownloadState(parsed);
        this.emit();
        this.pump();
        clearMobileDownloadedCovers();
        await this.indexCovers(directory);
        setMobileDownloadedCoversIndexed();
      });
    return this.loading;
  }

  enqueue(requests: readonly MobileDownloadRequest[]): void {
    this.startedByUser(enqueueMobileDownloads(this.state, requests, this.now()));
    this.pump();
  }

  pause(keys: ReadonlySet<string> | null = null): void {
    for (const [key, run] of this.running) {
      if (!keys || keys.has(key)) this.stop(run, "pause");
    }
    this.update(pauseMobileDownloads(this.state, keys, this.now()));
  }

  resume(keys: ReadonlySet<string> | null = null): void {
    this.startedByUser(resumeMobileDownloads(this.state, keys, this.now()));
    this.pump();
  }

  /**
   * The app's background time ran out (at `at`): running chapters stop,
   * keep their saved pages and stay queued until `wake`.
   */
  suspend(at: number = this.now()): Promise<void> {
    this.suspendedAt ??= at;
    this.stopAll("suspend");
    return this.flush();
  }

  /**
   * Back in the foreground. Chapters that failed while the app was held up go
   * back in line, and a queue waiting out a network failure tries again now.
   */
  wake(): void {
    this.releaseNetworkHold(false);
    const since = this.suspendedAt;
    if (since !== null) {
      this.suspendedAt = null;
      this.update(requeueMobileDownloadJobsFailedSince(this.state, since, this.now()));
    }
    this.pump();
  }

  /** Drops queued or running chapters and their partial pages. */
  cancel(keys: ReadonlySet<string> | null = null): void {
    const directory = this.scopeDirectory;
    const cancelled = this.state.jobs.filter((job) => !keys || keys.has(job.key));
    for (const job of cancelled) {
      const run = this.running.get(job.key);
      if (run) {
        // The run removes its own partial pages once it has stopped writing.
        this.stop(run, "cancel");
      } else if (directory) {
        void this.files
          .remove(`${directory}/${mobileDownloadPartialDirectory({ ...job, chapterId: job.chapter.id })}`)
          .catch(() => undefined);
      }
    }
    this.update(cancelMobileDownloads(this.state, keys));
    this.pump();
  }

  async deleteChapters(keys: ReadonlySet<string>): Promise<void> {
    const directory = this.scopeDirectory;
    if (!directory) return;
    const removed = [...keys].map((key) => this.state.chapters[key]).filter(Boolean);
    this.update(removeMobileDownloadedChapters(this.state, keys));
    await Promise.all(
      removed.map((chapter) =>
        this.files
          .remove(`${directory}/${mobileDownloadChapterDirectory({ ...chapter!, chapterId: chapter!.chapter.id })}`)
          .catch(() => undefined),
      ),
    );
    // A title left with no chapters and nothing queued: its saved details,
    // index and cover go too.
    const titles = new Map(removed.map((chapter) => [mobileDownloadMangaKey(chapter!), chapter!]));
    for (const [mangaKey, chapter] of titles) {
      if (mobileDownloadedChapterKeysForManga(this.state, mangaKey).length) continue;
      if (this.state.jobs.some((job) => mobileDownloadMangaKey(job) === mangaKey)) continue;
      if ([...this.running.keys()].some((key) => mobileDownloadMangaKeyOfChapter(key) === mangaKey)) continue;
      deleteMobileDownloadedCover(mangaKey);
      await this.files.remove(`${directory}/${mobileDownloadMangaDirectory(chapter)}`).catch(() => undefined);
    }
  }

  /** Every chapter of a title: downloaded ones, and any still queued. */
  async deleteManga(mangaKey: string): Promise<void> {
    const directory = this.scopeDirectory;
    if (!directory) return;
    const jobs = mobileDownloadJobKeysForManga(this.state, mangaKey);
    if (jobs.length) this.cancel(new Set(jobs));
    const chapter = Object.values(this.state.chapters).find(
      (candidate) => mobileDownloadMangaKey(candidate) === mangaKey,
    );
    await this.deleteChapters(new Set(mobileDownloadedChapterKeysForManga(this.state, mangaKey)));
    if (chapter) {
      await Promise.allSettled([...this.settling]);
      await this.files.remove(`${directory}/${mobileDownloadMangaDirectory(chapter)}`).catch(() => undefined);
    }
    deleteMobileDownloadedCover(mangaKey);
  }

  async deleteAll(): Promise<void> {
    const directory = this.scopeDirectory;
    if (!directory) return;
    this.cancel(null);
    await Promise.allSettled([...this.settling]);
    this.update({ ...createMobileDownloadState(), wifiOnly: this.state.wifiOnly });
    clearMobileDownloadedCovers();
    for (const name of this.files.list(directory)) {
      if (name.startsWith("m-")) await this.files.remove(`${directory}/${name}`).catch(() => undefined);
    }
  }

  /**
   * "Clear All Data": every profile's downloads leave the device and the
   * queue empties. The active profile keeps its (now empty) state file.
   */
  async clearDevice(): Promise<void> {
    this.cancel(null);
    await Promise.allSettled([...this.settling]);
    this.update(createMobileDownloadState());
    clearMobileDownloadedCovers();
    for (const name of this.files.list("")) {
      await this.files.remove(name).catch(() => undefined);
    }
    await this.flush();
  }

  setWifiOnly(wifiOnly: boolean): void {
    if (this.state.wifiOnly === wifiOnly) return;
    this.update({ ...this.state, wifiOnly });
    if (!this.canRun()) this.stopAll("network");
    this.pump();
  }

  /** Chapters are downloading, or queued ones will start on their own. */
  isRunning(): boolean {
    const startable =
      this.access !== null &&
      this.scopeDirectory !== null &&
      this.canRun() &&
      this.suspendedAt === null &&
      this.networkHold === null;
    return this.state.jobs.some((job) => job.status === "downloading" || (startable && job.status === "queued"));
  }

  /**
   * Network failures in a row while the queue waits one out before starting
   * again on a network it may use; 0 otherwise.
   */
  getNetworkRetryFailures(): number {
    return this.networkHold !== null && this.canRun() ? this.networkFailures : 0;
  }

  /**
   * The queue waits for the network: none, Wi-Fi only on cellular, or a
   * network failure it is waiting out (for the Downloads page).
   */
  isWaitingForNetwork(): boolean {
    return this.access !== null && (!this.canRun() || this.networkHold !== null);
  }

  /**
   * A downloaded chapter's reader pages, or null to read it from the source
   * (not downloaded, or a page file has gone missing).
   */
  async loadDownloadedChapter(ref: MobileDownloadChapterRef): Promise<MobileDownloadedChapterPages | null> {
    await this.loading.catch(() => undefined);
    const directory = this.scopeDirectory;
    if (!directory) return null;
    const manifest = await readMobileDownloadManifest(this.files, directory, ref);
    if (!manifest) return null;
    const pages = mobileDownloadedReaderPages(this.files, directory, ref, manifest);
    if (!pages) return null;
    const chapters = (await readMobileDownloadChapterIndex(this.files, directory, ref)) ?? [];
    return { pages, chapter: manifest.chapter, chapters, fetchedAt: manifest.completedAt };
  }

  /**
   * A title's saved details and chapter index, or null when none of its
   * chapters is downloaded. Without a saved index the list is the downloaded
   * chapters themselves.
   */
  async loadDownloadedTitle(ref: MobileDownloadMangaRef): Promise<MobileDownloadedTitle | null> {
    await this.loading.catch(() => undefined);
    const directory = this.scopeDirectory;
    if (!directory) return null;
    const mangaKey = mobileDownloadMangaKey(ref);
    const downloaded = Object.values(this.state.chapters).filter(
      (chapter) => mobileDownloadMangaKey(chapter) === mangaKey,
    );
    if (downloaded.length === 0) return null;
    const saved = await readMobileDownloadTitle(this.files, directory, ref);
    const newest = downloaded.reduce((latest, chapter) => (chapter.completedAt > latest.completedAt ? chapter : latest));
    const chapters =
      saved.chapters ??
      [...downloaded]
        .sort(
          (left, right) =>
            (right.chapter.chapterNumber ?? -1) - (left.chapter.chapterNumber ?? -1) ||
            right.completedAt - left.completedAt,
        )
        .map((chapter) => chapter.chapter);
    return {
      metadata: saved.metadata ?? { title: newest.mangaTitle },
      partialMetadata: !saved.metadata,
      chapters,
      fetchedAt: newest.completedAt,
    };
  }

  /** Writes any pending state now (the app is going to the background). */
  flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.saving = this.saving.then(() => this.save());
    }
    return this.saving;
  }

  /** The saved covers of the profile's downloaded titles, for the cover image cache. */
  private async indexCovers(directory: string): Promise<void> {
    const titles = new Map(Object.values(this.state.chapters).map((chapter) => [mobileDownloadMangaKey(chapter), chapter]));
    for (const [mangaKey, ref] of titles) {
      const cover = await readMobileDownloadCover(this.files, directory, ref).catch(() => null);
      if (cover) this.registerCover(directory, ref, cover);
      else deleteMobileDownloadedCover(mangaKey);
    }
  }

  private registerCover(directory: string, ref: MobileDownloadMangaRef, cover: { uri: string; file: string }): void {
    setMobileDownloadedCover(mobileDownloadMangaKey(ref), {
      uri: cover.uri,
      fileUri: this.files.uri(`${directory}/${mobileDownloadMangaDirectory(ref)}/${cover.file}`),
    });
  }

  private canRun(): boolean {
    if (this.network.connected === false) return false;
    if (this.state.wifiOnly && this.network.unmetered === false) return false;
    return true;
  }

  private startedByUser(next: MobileDownloadState): void {
    if (next === this.state) return;
    this.userStarts += 1;
    this.releaseNetworkHold(false);
    this.update(next);
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private update(next: MobileDownloadState): void {
    if (next === this.state) return;
    this.state = next;
    this.emit();
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (!this.scopeDirectory || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saving = this.saving.then(() => this.save());
    }, SAVE_DELAY_MS);
  }

  private async save(): Promise<void> {
    const directory = this.scopeDirectory;
    if (!directory) return;
    try {
      await this.files.writeText(`${directory}/${MOBILE_DOWNLOADS_STATE_FILE}`, JSON.stringify(this.state));
    } catch {
      // The next change writes the whole state again.
    }
  }

  private stop(run: { controller: AbortController; stop?: StopReason }, reason: StopReason): void {
    if (run.stop) return;
    run.stop = reason;
    run.controller.abort(new DOMException(`Download stopped (${reason}).`, "AbortError"));
  }

  private stopAll(reason: StopReason): void {
    for (const run of this.running.values()) this.stop(run, reason);
  }

  /**
   * A chapter failed for the network's sake: nothing starts until the wait
   * runs out (longer per failure in a row). Chapters already running go on.
   */
  private holdForNetwork(): void {
    if (this.networkHold) return;
    this.networkFailures += 1;
    const delay = (this.timings.networkRetryMs ?? mobileDownloadNetworkRetryDelayMs)(this.networkFailures);
    this.networkHold = setTimeout(() => {
      this.networkHold = null;
      this.pump();
    }, delay);
  }

  /** `reset`: the next failure waits the shortest time again. */
  private releaseNetworkHold(reset: boolean): void {
    if (reset) this.networkFailures = 0;
    if (!this.networkHold) return;
    clearTimeout(this.networkHold);
    this.networkHold = null;
  }

  private pump(): void {
    const access = this.access;
    const directory = this.scopeDirectory;
    if (!access || !directory || !this.canRun() || this.suspendedAt !== null || this.networkHold) return;
    for (const job of pickRunnableMobileDownloads(this.state, new Set(this.running.keys()))) {
      this.start(job, access, directory);
    }
  }

  private start(job: MobileDownloadJob, access: MobileDownloadSourceAccess, directory: string): void {
    const run: { controller: AbortController; stop?: StopReason } = { controller: new AbortController() };
    this.running.set(job.key, run);
    this.update(startMobileDownloadJob(this.state, job.key, this.now()));
    const settled = (async () => {
      try {
        const result = await runMobileChapterDownload(
          job,
          {
            files: this.files,
            scopeDirectory: directory,
            loadPages: access.loadPages,
            fetchImage: access.fetchImage,
            fetchCover: access.fetchCover,
            now: this.now,
            missingPageRetryMs: this.timings.missingPageRetryMs,
            onProgress: (progress) => {
              if (this.running.get(job.key) !== run || run.stop) return;
              const saved = this.state.jobs.find((candidate) => candidate.key === job.key)?.pagesDone ?? 0;
              if (progress.pagesDone > saved) this.networkFailures = 0;
              this.update(progressMobileDownloadJob(this.state, job.key, progress));
            },
          },
          run.controller.signal,
        );
        // A run that finished just as it was stopped is whole: it is kept,
        // unless the chapter was cancelled.
        if (run.stop === "cancel") {
          await this.files
            .remove(`${directory}/${mobileDownloadChapterDirectory({ ...job, chapterId: job.chapter.id })}`)
            .catch(() => undefined);
          return;
        }
        if (this.scopeDirectory !== directory) return;
        this.networkFailures = 0;
        this.update(completeMobileDownloadJob(this.state, job.key, result));
        if (result.cover) this.registerCover(directory, job, result.cover);
      } catch (error) {
        if (run.stop === "cancel") {
          await this.files
            .remove(`${directory}/${mobileDownloadPartialDirectory({ ...job, chapterId: job.chapter.id })}`)
            .catch(() => undefined);
          return;
        }
        if (this.scopeDirectory !== directory || run.stop === "pause") return;
        // Not the chapter's fault: back in line, its saved pages kept.
        if (
          run.stop === "scope" ||
          run.stop === "network" ||
          run.stop === "suspend" ||
          this.network.connected === false
        ) {
          this.update(requeueMobileDownloadJob(this.state, job.key, this.now()));
          return;
        }
        // The network let the chapter down (Wi-Fi with no internet): back in
        // line, and the queue waits before trying again.
        if (isMobileDownloadNetworkError(error)) {
          this.holdForNetwork();
          this.update(requeueMobileDownloadJob(this.state, job.key, this.now()));
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        const missingPage = error instanceof MobileDownloadPageError ? error.missingPage : undefined;
        this.update(failMobileDownloadJob(this.state, job.key, message, this.now(), missingPage));
      } finally {
        if (this.running.get(job.key) === run) this.running.delete(job.key);
        this.pump();
      }
    })();
    this.settling.add(settled);
    void settled.finally(() => this.settling.delete(settled));
  }
}
