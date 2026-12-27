import type { NemuBackgroundDownloadsNativeModule } from "../../../modules/nemu-background-downloads";
import type { MobileDownloadState } from "./mobileDownloadTypes";

/**
 * Keeps downloads running after the app leaves the foreground (native side
 * in `nemu-background-downloads`). A session lasts while the queue runs; on
 * iOS 26+ one that someone started shows in the system's progress UI with
 * the chapters done so far, and on Android every session runs as a
 * foreground service with a progress notification. This decides when a
 * session begins, what it shows and when it ends.
 */

export type MobileDownloadBackgroundProgress = {
  title: string;
  subtitle: string;
  /** Hundredths of a chapter: pages move the bar between chapters. */
  completed: number;
  total: number;
};

export type MobileDownloadBackgroundHost = {
  begin(progress: MobileDownloadBackgroundProgress, userInitiated: boolean): void;
  update(progress: MobileDownloadBackgroundProgress): void;
  /** `success`: every chapter of the session finished or was paused. */
  end(success: boolean): void;
};

export type MobileDownloadBackgroundCopy = (done: number, total: number) => { title: string; subtitle: string };

const UNITS_PER_CHAPTER = 100;

/**
 * Android keeps a session through this many network failures in a row (the
 * queue waits 10, 20, then 40 s before each retry): a dropped request does
 * not stop downloads in the background. Past that, as on iOS, the session
 * ends and the queue starts again in the foreground.
 */
export const MOBILE_DOWNLOAD_BACKGROUND_RETRIES = 3;

/** Whether a session runs: the queue runs, or (Android) it waits out a short network failure. */
export function mobileDownloadSessionRunning(
  queueRunning: boolean,
  networkRetryFailures: number,
  keepThroughRetries: boolean,
): boolean {
  return (
    queueRunning ||
    (keepThroughRetries && networkRetryFailures > 0 && networkRetryFailures <= MOBILE_DOWNLOAD_BACKGROUND_RETRIES)
  );
}

/** The headless JS task the Android module starts for a session (`NemuBackgroundDownloadsModule.kt`). */
export const MOBILE_DOWNLOADS_HEADLESS_TASK = "NemuChapterDownloads";

/**
 * Android pauses JS timers once the activity is paused, unless a headless JS
 * task runs (React Native's `JavaTimerManager`); the queue's saves, retries
 * and network waits are timers. The module starts a task per session and
 * this is its body: it lasts until no session runs.
 */
export class MobileDownloadKeepAlive {
  private active = false;
  private holds = 0;
  private waiters: Array<() => void> = [];

  /** Returns the hold's number, for `release`. */
  hold(): number {
    this.active = true;
    this.holds += 1;
    return this.holds;
  }

  /** Ends hold `held`; a later session's hold stays. */
  release(held: number): void {
    if (held !== this.holds) return;
    this.active = false;
    const waiters = this.waiters;
    this.waiters = [];
    for (const resolve of waiters) resolve();
  }

  task = (): Promise<void> =>
    this.active ? new Promise<void>((resolve) => this.waiters.push(resolve)) : Promise.resolve();
}

/**
 * The session's calls on the native module. A download someone starts asks
 * for Android's notification permission (the module asks only the first
 * time), after `begin`, so the foreground service starts while the app is
 * still in front. At the end the queue's state is written (`flush`) before
 * the keep-alive lets JS timers stop. Native failures never reach the queue.
 */
export function mobileDownloadBackgroundHost(
  native: Pick<NemuBackgroundDownloadsNativeModule, "begin" | "update" | "end" | "requestNotificationPermission">,
  keepAlive?: { keepAlive: MobileDownloadKeepAlive; flush: () => Promise<void> },
): MobileDownloadBackgroundHost {
  let held = 0;
  return {
    begin(progress, userInitiated) {
      if (keepAlive) held = keepAlive.keepAlive.hold();
      void native.begin(progress, userInitiated).catch(() => undefined);
      if (userInitiated) void native.requestNotificationPermission?.().catch(() => false);
    },
    update: (progress) => void native.update(progress).catch(() => undefined),
    end(success) {
      void native.end(success).catch(() => undefined);
      if (!keepAlive) return;
      const ending = held;
      void keepAlive
        .flush()
        .catch(() => undefined)
        .finally(() => keepAlive.keepAlive.release(ending));
    },
  };
}

export class MobileDownloadBackgroundSession {
  /** Every chapter queued while the session runs, so finished ones still count. */
  private keys: Set<string> | null = null;
  private progress: MobileDownloadBackgroundProgress | null = null;
  private userStarts: number | null = null;

  constructor(
    private readonly host: MobileDownloadBackgroundHost,
    private readonly copy: MobileDownloadBackgroundCopy,
  ) {}

  /**
   * `running`: chapters are downloading or will start on their own.
   * `userStarts` counts downloads someone started or resumed; a new one
   * may begin a session the system shows.
   */
  sync(state: MobileDownloadState, running: boolean, userStarts: number): void {
    const userInitiated = this.userStarts !== null && userStarts !== this.userStarts;
    this.userStarts = userStarts;
    const keys = this.keys;
    if (!running) {
      if (!keys) return;
      this.keys = null;
      this.progress = null;
      this.host.end(state.jobs.every((job) => !keys.has(job.key) || job.status === "paused"));
      return;
    }
    const session = keys ?? new Set<string>();
    for (const job of state.jobs) {
      if (job.status === "queued" || job.status === "downloading") session.add(job.key);
    }
    const progress = this.progressFor(state, session);
    if (!keys || userInitiated) {
      this.keys = session;
      this.progress = progress;
      this.host.begin(progress, userInitiated);
      return;
    }
    const last = this.progress;
    if (
      last &&
      last.completed === progress.completed &&
      last.total === progress.total &&
      last.title === progress.title &&
      last.subtitle === progress.subtitle
    ) {
      return;
    }
    this.progress = progress;
    this.host.update(progress);
  }

  /** Ends a running session (the bridge unmounts). */
  close(): void {
    if (!this.keys) return;
    this.keys = null;
    this.progress = null;
    this.host.end(false);
  }

  private progressFor(state: MobileDownloadState, keys: ReadonlySet<string>): MobileDownloadBackgroundProgress {
    let done = 0;
    let pending = 0;
    let partial = 0;
    for (const key of keys) if (state.chapters[key]) done += 1;
    for (const job of state.jobs) {
      if (!keys.has(job.key) || (job.status !== "queued" && job.status !== "downloading")) continue;
      pending += 1;
      if (job.pageCount > 0) partial += Math.floor((Math.min(job.pagesDone, job.pageCount) / job.pageCount) * UNITS_PER_CHAPTER);
    }
    const total = done + pending;
    return {
      ...this.copy(done, total),
      completed: done * UNITS_PER_CHAPTER + partial,
      total: total * UNITS_PER_CHAPTER,
    };
  }
}
