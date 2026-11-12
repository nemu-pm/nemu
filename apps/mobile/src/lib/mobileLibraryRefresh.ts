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
import { isLibraryRefreshStale, LIBRARY_REFRESH_INTERVAL_MS } from "@nemu/core/library";

export const MOBILE_LIBRARY_REFRESH_INTERVAL_MS = LIBRARY_REFRESH_INTERVAL_MS;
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

/**
 * The Library screen's refresh lifecycle (audit library-refresh.md A/B): one
 * run at a time, the launch check that waited for the rows, the foreground
 * catch-up, focus and app state. The screen keeps one of these in a ref,
 * dispatches, and runs the effects the reducer hands back; the timers, the
 * abort flag and the spinner's state stay in the screen.
 *
 * The spinner ends with the abort, not with the run. An aborted run only
 * returns once the source request it is waiting on does; a rate-limited
 * source (Chikari) held one for half a minute. The spinner used to follow the
 * run to that return, and iOS freezes a refresh control whose list left the
 * window, so the Library came back with a still spinner over the grid until
 * the request settled. The phase stays `running` until `finished`, so no
 * second run starts on top of the aborted one.
 */
export type MobileLibraryRefreshState = {
  phase: "idle" | "running";
  /** The current (or last) run; a `finished` for any other run is stale. */
  run: number;
  /** The run's spinner is showing: on at start, off at its abort or its return. */
  spinning: boolean;
  /** A launch check asked before the library rows had loaded. */
  launchPending: boolean;
  /** The app came to the foreground while a run was in flight. */
  catchupPending: boolean;
  focused: boolean;
  /** Kept by the AppState listener; RN updates `currentState` and emits `change` together. */
  appState: string;
};

export type MobileLibraryRefreshEvent =
  | {
      type: "refresh-requested";
      interactive: boolean;
      force: boolean;
      /** The library rows or the installed sources are still loading. */
      loading: boolean;
      hasEntries: boolean;
      /** Read only when the other guards pass. */
      stale: () => boolean;
    }
  /** The idle task after the rows loaded, for the launch check that waited. */
  | { type: "launch-refresh" }
  | { type: "finished"; run: number }
  | { type: "focused" }
  | { type: "blurred" }
  | { type: "app-state"; next: string };

export type MobileLibraryRefreshEffect =
  /** Run the sweep now (the request passed every guard) and show the spinner. */
  | "start"
  /** Flip the current run's abort flag. */
  | "abort"
  /** End the spinner. */
  | "spinner-off"
  /** Ask for a refresh (goes through `refresh-requested` and its guards). */
  | "refresh"
  /** Ask for a refresh once the finishing run has unwound. */
  | "catch-up"
  | "stop-schedule"
  | "start-schedule";

export function initialMobileLibraryRefreshState(appState: string): MobileLibraryRefreshState {
  return {
    phase: "idle",
    run: 0,
    spinning: false,
    launchPending: false,
    catchupPending: false,
    focused: true,
    appState,
  };
}

/** The abort effects: a spinning run's spinner ends now, its phase does not. */
function abortEffects(state: MobileLibraryRefreshState): {
  state: MobileLibraryRefreshState;
  effects: MobileLibraryRefreshEffect[];
} {
  if (!state.spinning) return { state, effects: ["abort"] };
  return { state: { ...state, spinning: false }, effects: ["abort", "spinner-off"] };
}

export function reduceMobileLibraryRefresh(
  state: MobileLibraryRefreshState,
  event: MobileLibraryRefreshEvent,
): { state: MobileLibraryRefreshState; effects: MobileLibraryRefreshEffect[] } {
  switch (event.type) {
    case "refresh-requested": {
      if (event.loading) {
        // The launch sweep fires on the first idle frame, usually before the
        // rows have loaded; it runs once they have instead of being skipped.
        if (event.interactive || state.launchPending) return { state, effects: [] };
        return { state: { ...state, launchPending: true }, effects: [] };
      }
      if (
        !isMobileLibraryRefreshAppActive(state.appState) ||
        state.phase === "running" ||
        !event.hasEntries ||
        !state.focused ||
        (!event.force && !event.stale())
      ) {
        return { state, effects: [] };
      }
      return {
        state: { ...state, phase: "running", run: state.run + 1, spinning: true },
        effects: ["start"],
      };
    }
    case "launch-refresh":
      if (!state.launchPending) return { state, effects: [] };
      return { state: { ...state, launchPending: false }, effects: ["refresh"] };
    case "finished": {
      if (state.phase !== "running" || event.run !== state.run) return { state, effects: [] };
      const catchUp =
        state.catchupPending && isMobileLibraryRefreshAppActive(state.appState) && state.focused;
      const effects: MobileLibraryRefreshEffect[] = [];
      // An aborted run's spinner already ended; its return leaves it alone.
      if (state.spinning) effects.push("spinner-off");
      if (catchUp) effects.push("catch-up");
      return {
        state: {
          ...state,
          phase: "idle",
          spinning: false,
          catchupPending: catchUp ? false : state.catchupPending,
        },
        effects,
      };
    }
    case "focused":
      return { state: { ...state, focused: true }, effects: [] };
    case "blurred": {
      // Leaving the library yields the shared source runtime to the screen
      // the user went to; the flag on a finished run is inert.
      const aborted = abortEffects(state);
      return { state: { ...aborted.state, focused: false }, effects: aborted.effects };
    }
    case "app-state": {
      const decision = getMobileLibraryRefreshLifecycleDecision({
        previous: state.appState,
        next: event.next,
        inFlight: state.phase === "running",
      });
      let base = state;
      const effects: MobileLibraryRefreshEffect[] = [];
      if (decision.abortCurrent) {
        const aborted = abortEffects(state);
        base = aborted.state;
        effects.push(...aborted.effects, "stop-schedule");
      }
      if (decision.refreshNow) effects.push("refresh");
      if (isMobileLibraryRefreshAppActive(event.next)) effects.push("start-schedule");
      return {
        state: {
          ...base,
          appState: event.next,
          catchupPending: decision.refreshAfterInFlight || state.catchupPending,
        },
        effects,
      };
    }
  }
}

/**
 * Reduces in place on the screen's ref and hands back the effects. A module
 * function rather than a `useCallback` so the effects that dispatch keep their
 * empty dependency lists (the AppState scheduler must not resubscribe on
 * callback identity).
 */
export function dispatchMobileLibraryRefresh(
  holder: { current: MobileLibraryRefreshState },
  event: MobileLibraryRefreshEvent,
): MobileLibraryRefreshEffect[] {
  const next = reduceMobileLibraryRefresh(holder.current, event);
  holder.current = next.state;
  return next.effects;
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
  // Same rule as the web library's single timestamp.
  return isLibraryRefreshStale(sourceLink.latestFetchedAt, now, intervalMs);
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
