/** What the system's progress UI (iOS 26+) or the progress notification (Android) shows. */
export type NemuBackgroundDownloadProgress = {
  title: string;
  subtitle: string;
  completed: number;
  total: number;
};

/** Android: the notification channel's name and its action's label. */
export type NemuBackgroundDownloadLabels = {
  channel: string;
  stop: string;
};

/**
 * `continued`: the person (or the system) stopped the continued processing
 * task (Android: "Pause All" on the notification). `assertion`: the
 * background time ran out (Android: the system stopped the foreground
 * service). `at`: epoch ms.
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
  /** Android only. */
  setLabels?(labels: NemuBackgroundDownloadLabels): Promise<void>;
  /**
   * Android only: asks for POST_NOTIFICATIONS (13+) the first time; resolves
   * whether the notification can show. Downloads run either way.
   */
  requestNotificationPermission?(): Promise<boolean>;
  addListener<K extends keyof NemuBackgroundDownloadsEventsMap>(
    eventName: K,
    listener: NemuBackgroundDownloadsEventsMap[K],
  ): { remove(): void };
};
