/** What the system's progress UI shows (iOS 26+). */
export type NemuBackgroundDownloadProgress = {
  title: string;
  subtitle: string;
  completed: number;
  total: number;
};

/**
 * `continued`: the person (or the system) stopped the continued processing
 * task. `assertion`: the background time ran out. `at`: epoch ms.
 */
export type NemuBackgroundDownloadExpiry = {
  kind: "continued" | "assertion";
  at: number;
};

export type NemuBackgroundDownloadsEventsMap = {
  onExpire: (event: NemuBackgroundDownloadExpiry) => void;
};

export type NemuBackgroundDownloadsNativeModule = {
  /**
   * The queue is running. `userInitiated` (someone just started a download)
   * may start a continued processing task; otherwise only background time is
   * requested.
   */
  begin(progress: NemuBackgroundDownloadProgress, userInitiated: boolean): Promise<void>;
  update(progress: NemuBackgroundDownloadProgress): Promise<void>;
  end(success: boolean): Promise<void>;
  addListener<K extends keyof NemuBackgroundDownloadsEventsMap>(
    eventName: K,
    listener: NemuBackgroundDownloadsEventsMap[K],
  ): { remove(): void };
};
