import type {
  InstalledSource,
  LibraryEntry,
  LocalSourceLink,
} from "@/data/schema";
import { sanitizeMobileErrorDiagnostic } from "./mobileSourceErrors";
import { makeChapterSortKey } from "@/lib/mobileLibraryDetails";
import type { ChapterSummary } from "@/data/schema";
import {
  refreshMobileSourceChapters,
  type MobileSourceDetailsOptions,
  type MobileSourceLatestChapterRefresh,
} from "@/sources/mobileSourceDetails";
import {
  makeMobileSourceDetailCacheKey,
  setCachedMobileSourceDetailChapters,
} from "./mobileSourceDetailCache";
import {
  buildMobileSourcePackageLoadPlan,
  isMobileInstalledSourceDisabled,
  normalizeInstalledSource,
} from "@/sources/mobileSourceRuntime";
import { mobileInstalledSourceMatchesLink } from "./mobileInstalledSourceKeys";
import { markMobilePerformance } from "./mobilePerformance";

export const MOBILE_LIBRARY_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
export const MOBILE_LIBRARY_REFRESH_MAX_CONCURRENT_REQUESTS = 1;

export type MobileLibraryRefreshLifecycleDecision = {
  abortCurrent: boolean;
  refreshNow: boolean;
  refreshAfterInFlight: boolean;
};

export function isMobileLibraryRefreshAppActive(appState: string): boolean {
  return appState === "active";
}

/** Pure AppState transition contract used by LibraryScreen and unit tests. */
export function getMobileLibraryRefreshLifecycleDecision(options: {
  previous: string;
  next: string;
  inFlight: boolean;
}): MobileLibraryRefreshLifecycleDecision {
  if (!isMobileLibraryRefreshAppActive(options.next)) {
    return {
      abortCurrent: true,
      refreshNow: false,
      refreshAfterInFlight: false,
    };
  }
  const resumed = /inactive|background/.test(options.previous);
  return {
    abortCurrent: false,
    refreshNow: resumed && !options.inFlight,
    refreshAfterInFlight: resumed && options.inFlight,
  };
}

export type MobileLibraryRefreshSignal = { aborted: boolean };

export type MobileLibraryRefreshRuns = {
  /** A run has started and not returned yet (aborted or not). */
  readonly inFlight: boolean;
  /** Starts a run, or returns null while another one has not returned. */
  start(): MobileLibraryRefreshSignal | null;
  /** Leaving the Library or the app: the run stops and its spinner ends now. */
  abort(): void;
  /** The run returned. */
  finish(signal: MobileLibraryRefreshSignal): void;
};

/**
 * The Library's one refresh run at a time, and its spinner.
 *
 * An aborted run only returns once the source request it is waiting on
 * does; a rate-limited source (Chikari) held one for half a minute. The
 * spinner used to follow the run to that return, and iOS freezes a refresh
 * control whose list left the window, so the Library came back with a still
 * spinner over the grid until the request settled. The spinner now ends with
 * the abort; the run still keeps a second one from starting until it returns.
 */
export function createMobileLibraryRefreshRuns(
  setRefreshing: (refreshing: boolean) => void,
): MobileLibraryRefreshRuns {
  let current: MobileLibraryRefreshSignal | null = null;
  return {
    get inFlight() {
      return current !== null;
    },
    start() {
      if (current) return null;
      const signal = { aborted: false };
      current = signal;
      setRefreshing(true);
      return signal;
    },
    abort() {
      if (!current || current.aborted) return;
      current.aborted = true;
      setRefreshing(false);
    },
    finish(signal) {
      if (current !== signal) return;
      current = null;
      if (!signal.aborted) setRefreshing(false);
    },
  };
}

export type MobileLibraryRefreshResult = {
  checked: number;
  refreshed: number;
  updated: number;
  skippedFresh: number;
  skippedMissingSource: number;
  blocked: number;
  failed: number;
  /**
   * Present only when the run was interrupted by an abort signal. The
   * refresh runs at `background` priority on the shared source runtime, so an
   * interactive tap's operations go first; aborting between chunks also stops
   * it from queueing more work while the user is elsewhere.
   */
  aborted?: boolean;
};

type MobileLibraryRefreshTask = {
  sourceLink: LocalSourceLink;
  installedSource: InstalledSource;
  title: string;
};

/**
 * The update check fetches each title's complete chapter list anyway; keeping
 * it in the source-detail cache is what makes opening a library title
 * instant (the detail screen paints the cached list and only revalidates).
 * Metadata already cached for the title is kept.
 */
export async function persistMobileLibraryChapterList(
  sourceLink: LocalSourceLink,
  title: string,
  chapters: ChapterSummary[],
  fetchedAt: number,
): Promise<void> {
  await setCachedMobileSourceDetailChapters(
    makeMobileSourceDetailCacheKey(
      sourceLink.registryId,
      sourceLink.sourceId,
      sourceLink.sourceMangaId,
    ),
    { chapters, fetchedAt, fallbackTitle: title },
  );
}

export type RefreshMobileLibraryLatestChaptersOptions = {
  entries: LibraryEntry[];
  installedSources: InstalledSource[];
  getSourceSettings?: MobileSourceDetailsOptions["getSourceSettings"];
  saveSourceLink: (sourceLink: LocalSourceLink) => Promise<void>;
  /**
   * Fetches one link's chapters. A result that carries the full `chapters`
   * list is also persisted (see `persistChapterList`).
   */
  refreshLatestChapter?: (
    source: InstalledSource,
    mangaId: string,
    options?: MobileSourceDetailsOptions
  ) => Promise<
    | MobileSourceLatestChapterRefresh
    | (MobileSourceLatestChapterRefresh & { chapters?: ChapterSummary[] })
  >;
  persistChapterList?: typeof persistMobileLibraryChapterList;
  force?: boolean;
  now?: () => number;
  intervalMs?: number;
  maxConcurrentRequests?: number;
  /**
   * Mutable flag an interactive caller can flip to `true` to interrupt the
   * run between chunks. Checked after each chunk yields to the JS thread.
   */
  signal?: { aborted: boolean };
};

export function sourceLinkNeedsLatestRefresh(
  sourceLink: LocalSourceLink,
  now: number,
  intervalMs = MOBILE_LIBRARY_REFRESH_INTERVAL_MS
): boolean {
  return sourceLink.latestFetchedAt == null || now - sourceLink.latestFetchedAt > intervalMs;
}

export function hasMobileLibraryStaleSourceLinks(
  entries: LibraryEntry[],
  now: number,
  intervalMs = MOBILE_LIBRARY_REFRESH_INTERVAL_MS,
  installedSources?: InstalledSource[]
): boolean {
  return entries.some((entry) =>
    entry.sources.some((sourceLink) => {
      if (!sourceLinkNeedsLatestRefresh(sourceLink, now, intervalMs)) {
        return false;
      }
      if (!installedSources) return true;
      const installedSource = findInstalledSourceForLink(installedSources, sourceLink);
      return installedSource ? canRefreshInstalledSource(installedSource) : false;
    })
  );
}

export function findInstalledSourceForLink(
  installedSources: InstalledSource[],
  sourceLink: LocalSourceLink
): InstalledSource | null {
  return (
    installedSources.find((source) =>
      mobileInstalledSourceMatchesLink(source, sourceLink)
    ) ?? null
  );
}

export function canRefreshInstalledSource(source: InstalledSource): boolean {
  // A disabled source is counted as blocked, not missing: the entry keeps its
  // link and its cached chapters, the batch just never fetches through it.
  if (isMobileInstalledSourceDisabled(source)) return false;
  return buildMobileSourcePackageLoadPlan(normalizeInstalledSource(source)).status === "ready";
}

export function applyMobileLatestChapterRefresh(
  sourceLink: LocalSourceLink,
  refresh: Extract<MobileSourceLatestChapterRefresh, { status: "ready" }>
): LocalSourceLink {
  const latestChapter = refresh.latestChapter;
  const latestChapterSortKey = latestChapter ? makeChapterSortKey(latestChapter) : undefined;

  return {
    ...sourceLink,
    ...(latestChapter
      ? {
          latestChapter,
          latestChapterSortKey,
          updateAckChapter: sourceLink.updateAckChapter ?? latestChapter,
          updateAckChapterSortKey: sourceLink.updateAckChapterSortKey ?? latestChapterSortKey,
        }
      : {}),
    latestFetchedAt: refresh.fetchedAt,
    updatedAt: refresh.fetchedAt,
  };
}

export function applyMobileLatestChapterRefreshAttempt(
  sourceLink: LocalSourceLink,
  attemptedAt: number
): LocalSourceLink {
  return {
    ...sourceLink,
    latestFetchedAt: attemptedAt,
  };
}

function latestChanged(
  previous: LocalSourceLink,
  next: LocalSourceLink
): boolean {
  return (
    previous.latestChapter?.id !== next.latestChapter?.id ||
    previous.latestChapter?.chapterNumber !== next.latestChapter?.chapterNumber
  );
}

async function saveMobileLatestChapterRefreshAttempt(
  saveSourceLink: (sourceLink: LocalSourceLink) => Promise<void>,
  sourceLink: LocalSourceLink,
  attemptedAt: number
) {
  try {
    await saveSourceLink(
      applyMobileLatestChapterRefreshAttempt(sourceLink, attemptedAt)
    );
  } catch (error) {
    console.warn(
      "[MobileLibrary] Failed to record latest chapter refresh attempt",
      error
    );
  }
}

export async function refreshMobileLibraryLatestChapters({
  entries,
  installedSources,
  getSourceSettings,
  saveSourceLink,
  refreshLatestChapter = refreshMobileSourceChapters,
  persistChapterList = persistMobileLibraryChapterList,
  force = false,
  now = () => Date.now(),
  intervalMs = MOBILE_LIBRARY_REFRESH_INTERVAL_MS,
  maxConcurrentRequests = MOBILE_LIBRARY_REFRESH_MAX_CONCURRENT_REQUESTS,
  signal,
}: RefreshMobileLibraryLatestChaptersOptions): Promise<MobileLibraryRefreshResult> {
  const checkedAt = now();
  const chunkSize = Math.max(1, maxConcurrentRequests);
  const result: MobileLibraryRefreshResult = {
    checked: 0,
    refreshed: 0,
    updated: 0,
    skippedFresh: 0,
    skippedMissingSource: 0,
    blocked: 0,
    failed: 0,
  };
  const tasks: MobileLibraryRefreshTask[] = [];

  for (const entry of entries) {
    for (const sourceLink of entry.sources) {
      if (!force && !sourceLinkNeedsLatestRefresh(sourceLink, checkedAt, intervalMs)) {
        result.skippedFresh += 1;
        continue;
      }

      const installedSource = findInstalledSourceForLink(installedSources, sourceLink);
      if (!installedSource) {
        result.skippedMissingSource += 1;
        continue;
      }
      if (!canRefreshInstalledSource(installedSource)) {
        result.blocked += 1;
        continue;
      }

      tasks.push({
        sourceLink,
        installedSource,
        title:
          entry.item.overrides?.metadata?.title ?? entry.item.metadata.title,
      });
    }
  }

  result.checked = tasks.length;
  markMobilePerformance("library.refresh.start", { tasks: tasks.length });

  let aborted = false;
  for (let i = 0; i < tasks.length; i += chunkSize) {
    if (signal?.aborted) {
      aborted = true;
      break;
    }
    const chunk = tasks.slice(i, i + chunkSize);
    await Promise.all(
      chunk.map(async ({ sourceLink, installedSource, title }) => {
        try {
          // Nobody is waiting on an update check: every screen the user is
          // looking at goes first on the shared source runtime.
          const refresh = await refreshLatestChapter(
            installedSource,
            sourceLink.sourceMangaId,
            { getSourceSettings, now, priority: "background" }
          );
          if (refresh.status === "blocked") {
            result.blocked += 1;
            await saveMobileLatestChapterRefreshAttempt(
              saveSourceLink,
              sourceLink,
              checkedAt
            );
            return;
          }

          if ("chapters" in refresh && Array.isArray(refresh.chapters)) {
            await persistChapterList(
              sourceLink,
              title,
              refresh.chapters,
              refresh.fetchedAt,
            ).catch(() => undefined);
          }
          const updatedSourceLink = applyMobileLatestChapterRefresh(sourceLink, refresh);
          await saveSourceLink(updatedSourceLink);
          result.refreshed += 1;
          if (latestChanged(sourceLink, updatedSourceLink)) {
            result.updated += 1;
          }
        } catch (error) {
          // Native source HTTP is intentionally cancelled when the app enters
          // the background. Treat that lifecycle cancellation as an interrupt,
          // not a network failure: advancing latestFetchedAt here would apply
          // the normal failure cooldown and suppress the foreground catch-up.
          if (signal?.aborted) return;
          result.failed += 1;
          await saveMobileLatestChapterRefreshAttempt(
            saveSourceLink,
            sourceLink,
            checkedAt
          );
          console.warn(
            "[MobileLibrary] Failed to refresh latest chapter",
            sanitizeMobileErrorDiagnostic(error) ?? "Unknown source error.",
          );
        }
      })
    );

    // Yield to the JS thread between chunks so queued interactive taps (and
    // the abort signal) can run instead of waiting for the whole library.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (signal?.aborted) {
      aborted = true;
      break;
    }
  }

  markMobilePerformance("library.refresh.done", {
    refreshed: result.refreshed,
    failed: result.failed,
    aborted,
  });
  return aborted ? { ...result, aborted: true } : result;
}
