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
 * The session's calls on the native module. A download someone starts asks
 * for Android's notification permission (the module asks only the first
 * time), after `begin`, so the foreground service starts while the app is
 * still in front. Native failures never reach the queue.
 */
export function mobileDownloadBackgroundHost(
  native: Pick<NemuBackgroundDownloadsNativeModule, "begin" | "update" | "end" | "requestNotificationPermission">,
): MobileDownloadBackgroundHost {
  return {
    begin(progress, userInitiated) {
      void native.begin(progress, userInitiated).catch(() => undefined);
      if (userInitiated) void native.requestNotificationPermission?.().catch(() => false);
    },
    update: (progress) => void native.update(progress).catch(() => undefined),
    end: (success) => void native.end(success).catch(() => undefined),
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
