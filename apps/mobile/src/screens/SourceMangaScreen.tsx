import { useMobileAdaptiveLayout } from "@/lib/MobileWindowLayoutContext";
import { formatMobileDetailDate } from "@/lib/mobileMangaDetailInfo";
import { getMobileDetailLanguageNames, getMobileDetailSourceLicense } from "@/lib/mobileMangaDetailSourceInfo";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Stack,
  router,
  useFocusEffect,
  useLocalSearchParams,
} from "expo-router";
import { type FlatList, type NativeScrollEvent, type NativeSyntheticEvent, Platform, Share, type ListRenderItemInfo } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useSharedValue, withTiming } from "react-native-reanimated";
import { getMobileExploreBarTitleShown, MOBILE_EXPLORE_BAR_TITLE_FADE_MS } from "@/lib/mobileExploreBarTitle";
import { EmptyLibrary } from "@/components/EmptyLibrary";
import { useMobileToast } from "@/components/MobileToastContext";
import {
  buildMobileChapterReadMarks,
  buildMobileChapterUnreadMarks,
  resolveMobileShareUrl,
  selectMobileChapterProgressToMarkUnread,
  selectMobileChaptersToMarkRead,
  type MobileChapterReadMarks,
  type MobileChapterReadMarkScope,
  type MobileChapterUnreadMarkScope,
} from "@/lib/mobileChapterReadMarks";
import { clearMobileReaderResumePositions } from "@/lib/mobileReaderResumePosition";
import { renderExploreDetailBarMenu } from "@/components/explore/ExploreDetailBarMenu";
import {
  renderMobileDownloadBarMenu,
  renderMobileDownloadSelectionToolbars,
} from "@/components/MobileDownloadBarMenu";
import { getMobileDownloadedSourceDetail } from "@/lib/downloads/mobileDownloads";
import { useMobileMangaDownloads } from "@/lib/downloads/useMobileMangaDownloads";
import {
  MobileMangaDownloadSheet,
  type MobileMangaDownloadSheetTarget,
} from "@/components/MobileMangaDownloadSheet";
import { mobileDownloads } from "@/lib/downloads/mobileDownloads";
import { mobileDownloadChapterKey } from "@/lib/downloads/mobileDownloadPaths";
import { mobileExploreDetailRailHasButtons, splitMobileExploreDetailBarActions } from "@/lib/mobileExploreDetailRail";
import { MobileMetadataEditorSheet } from "@/components/MobileMetadataEditorSheet";
import { MobileSourceManagerSheet } from "@/components/MobileSourceManagerSheet";
import { getMobileMetadataEditorSaveResultAction } from "@/lib/mobileMetadataEditorBackBehavior";
import {
  buildMobileMetadataEditedItem,
  type MobileMetadataFormValues,
} from "@/lib/mobileMetadataOverrides";
import { sortMobileSourceLinks } from "@/lib/mobileSourceLinks";
import { withMobileSourceOperationTimeout } from "@/sources/mobileSourceOperationTimeout";
import { MobileNemuAgentSheet } from "@/components/MobileNemuAgentSheet";
import { MobileCollectionMembershipSheet } from "@/components/MobileCollectionMembershipSheet";
import { MobileConfirmationSheet } from "@/components/MobileConfirmationSheet";
import { MobileLibraryOptionsSheet } from "@/components/MobileLibraryOptionsSheet";
import { withMobileExploreZoom } from "@/components/explore/mobileExploreCover";
import {
  formatMobileExploreChapterLabel,
  withoutMobileZeroVolume,
} from "@/lib/mobileContinueReadingCopy";
import { mobileDesignExploreFlag } from "@/lib/mobileDesignExplore";
import {
  MobileExploreChapterRow,
  type MobileExploreChapterAction,
} from "@/components/explore/MobileExploreChapterRow";
import { MobileExploreBarTitle } from "@/components/explore/MobileExploreBarTitle";
import { MobileExploreChapterMenu } from "@/components/explore/MobileExploreChapterMenu";
import {
  buildMobileExploreChapterRows,
  findMobileUpNextIndex,
  getMobileChapterListCommonGroup,
  getMobileChapterVolumeHeaders,
  getMobileExploreChapterRowLayoutKind,
} from "@/lib/mobileExploreChapterList";
import { MobileInlineErrorBanner } from "@/components/MobileInlineErrorBanner";
import {
  MobileMangaChapterRow,
  MobileMangaChapterSectionHeader,
  MobileMangaChapterSortAction,
  MobileMangaChapterToolbar,
} from "@/components/MobileMangaChapterSection";
import { MobileMangaDetailSplitLayout } from "@/components/MobileMangaDetailSplitLayout";
import { MobileMangaDetailSurface } from "@/components/MobileMangaDetailSurface";
import { MobileChapterGridSkeleton, MobileMangaPageSkeleton } from "@/components/MobileMangaPageSkeleton";
import { MobileSourceErrorNotice } from "@/components/MobileSourceErrorNotice";
import { useMobileDataStore } from "@/data/mobileDataContext";
import {
  emitMobileDataChanged,
  emitMobileLibraryDataChanged,
} from "@/data/mobileDataEvents";
import {
  useInstalledSources,
  useMobileLanguageSettings,
} from "@/data/mobileHooks";
import {
  rememberMobileSourceCoverOwner,
  resolveMobileEntryCoverSources,
  resolveMobileEntryDisplayCover,
} from "@/lib/mobileEntryCover";
import { mobileSourceDetailRequests } from "@/lib/mobileSourceDetailRevalidation";
import {
  makeSourceLinkId,
  sourceHasUpdate,
  type ChapterSummary,
  type InstalledSource,
  type LibraryEntry,
  type LocalChapterProgress,
  type LocalMangaProgress,
  type LocalSourceLink,
  type MangaMetadata,
} from "@/data/schema";
import {
  PageScaffold,
  createNemuNativeScreenOptions,
  type NemuNativeHeaderAction,
  renderNemuNativeToolbarButtons,
  useNemuTheme,
} from "@/design-system";
import { formatContinueActionLabel } from "@/lib/formatChapter";
import { hapticConfirm, hapticError } from "@/lib/haptics";
import {
  MOBILE_CHAPTER_LIST_PERFORMANCE,
  buildMobileChapterRows,
  mobileChapterRowKeyExtractor,
  type MobileChapterRow,
} from "@/lib/mobileChapterRows";
import {
  DEFAULT_MOBILE_CHAPTER_LIST_PREFERENCE,
  filterAndSortMobileChapters,
  getMobileChapterLanguages,
  normalizeMobileChapterListPreference,
  type MobileChapterListPreference,
} from "@/lib/mobileChapterFilters";
import {
  formatMobileString,
  getMobileStrings,
  type MobileStrings,
} from "@/lib/mobileI18n";
import {
  getMobileSourceLinkRegistryKeys,
  getMobileInstalledSourceSettingsKeys,
  mobileInstalledSourceMatchesLink,
  mobileInstalledSourceMatchesRoute,
} from "@/lib/mobileInstalledSourceKeys";
import { applyMobileSourceDetailsRefresh } from "@/lib/mobileLibraryDetails";
import {
  makeSourceDetailsLibraryImport,
  makeSourceDetailsSnapshotLibraryImport,
} from "@/lib/mobileLibraryImport";
import {
  findMobileMangaProgressForSource,
  loadMobileChapterProgressForSource,
} from "@/lib/mobileMangaDetailProgress";
import { toSearchSourceDisplay } from "@/lib/mobileSearch";
import { getMobileSourceMangaContinueTarget } from "@/lib/mobileSourceMangaContinue";
import { mobileContinueReaderPage } from "@/lib/mobileReaderEndExit";
import {
  canOpenMobileSourceMangaReader,
  canPressMobileSourceMangaLibraryAction,
  getMobileSourceMangaMutationResultAction,
  isMobileSourceMangaLibraryActionBusy,
  isMobileSourceMangaReaderActionBusy,
  shouldRenderMobileSourceMangaReaderAction,
  shouldRenderMobileSourceMangaSkeleton,
  shouldShowMobileSourceMangaDetailLoadError,
  type MobileSourceMangaReaderActionState,
} from "@/lib/mobileSourceMangaActions";
import {
  getCachedMobileSourceDetail,
  makeMobileSourceDetailCacheKey,
  setCachedMobileSourceDetail,
} from "@/lib/mobileSourceDetailCache";
import { getMobileSourceDisplayRouteRef } from "@/lib/mobileSourceRouteRef";
import { nextSyncTimestamp } from "@nemu/core";
import {
  makeMobileSourceKey,
  loadMobileSourceSettingsByKeys,
  mergeSourceSettingValues,
} from "@/lib/mobileSourceSettings";
import {
  getMobileSourceMangaBackAction,
  getMobileSourceReaderHref,
  normalizeMobileReaderRouteLabel,
  normalizeMobileSourceRouteParam,
} from "@/lib/mobileSourceRoutes";
import {
  describeMobileErrorDetail,
  getMobileSourceErrorPresentation,
  getMobileSourceErrorRecoveryAction,
  getMobileSourceErrorRecoveryHref,
  type MobileSourceErrorRecoveryAction,
} from "@/lib/mobileSourceErrors";
import { useNemuAgentSheet } from "@/lib/useNemuAgentSheet";
import type { NemuAgentSheetContext } from "@/lib/nemuAgentSheetReducer";
import { readMobileCloudflareUserAgent } from "@/sources/mobileAidokuUserAgent";
import { useMobileStickySourceCover } from "@/lib/useMobileSourceImageRequest";
import { takeMobileSourceDetailSeed } from "@/lib/mobileSourceDetailSeed";
import {
  mergeDefinedMangaMetadata,
  resolveMobileSeedCoverHeaders,
} from "@/lib/mobileLibraryDetails";
import { normalizeReaderProcessPageImages } from "@/lib/mobileReaderSettings";
import { refreshMobileReaderPages } from "@/sources/mobileSourcePages";
import {
  disposeMobileReaderPagesPrefetchResult,
  makeMobileReaderPagesPrefetchKey,
  mobileReaderPagesPrefetchCache,
} from "@/sources/mobileReaderPagesPrefetch";
import {
  refreshMobileSourceDetails,
  refreshMobileSourceMetadata,
  resolveMobileSourceMangaMetadataTitle,
  type MobileSourceDetailsRefresh,
} from "@/sources/mobileSourceDetails";
import {
  makeMobileRuntimeSourceKey,
  normalizeInstalledSource,
} from "@/sources/mobileSourceRuntime";
import {
  applyMobileSourcePackageHydration,
  type MobileSourcePackageHydration,
} from "@/sources/mobileSourcePackageLoader";

/** Design-explore: the sort direction is a glass capsule like the list's other controls. */

type SourceMangaDetailState =
  | { status: "idle"; detail: string }
  | { status: "loading"; detail: string }
  | {
      status: "ready";
      // A live source refresh (network-backed). Null when rendered from the
      // persisted detail cache, which carries no source runtime.
      refresh: Extract<MobileSourceDetailsRefresh, { status: "ready" }> | null;
      metadata: MangaMetadata;
      chapters: ChapterSummary[];
      detail: string;
      // Set when the persisted copy was painted (fetchedAt of that snapshot).
      cachedFetchedAt?: number;
      // The painted copy came from a chapter-only refresh: `metadata` is a
      // title placeholder, so the header keeps what else it knows.
      partialMetadata?: boolean;
      // A background/forced refresh failed while cached content is on
      // screen: keep the content and surface a standard inline notice.
      staleError?: {
        title?: string;
        detail: string;
        error: boolean;
        recoveryAction?: MobileSourceErrorRecoveryAction | null;
      };
    }
  | {
      status: "blocked";
      detail: string;
      title?: string;
      recoveryAction?: MobileSourceErrorRecoveryAction | null;
    }
  | {
      status: "error";
      detail: string;
      title?: string;
      recoveryAction?: MobileSourceErrorRecoveryAction | null;
    };

type SourceMangaLocalState = {
  installedSource: InstalledSource | null;
  libraryEntry: LibraryEntry | null;
  mangaProgress: LocalMangaProgress | null;
  chapterProgress: Record<string, LocalChapterProgress>;
};

function findInstalledSource(
  sources: InstalledSource[],
  registryId: string,
  sourceId: string,
): InstalledSource | null {
  return (
    sources.find((item) =>
      mobileInstalledSourceMatchesRoute(item, registryId, sourceId),
    ) ?? null
  );
}

function sourceLinkReference(
  registryId: string,
  sourceId: string,
  mangaId: string,
): LocalSourceLink {
  return {
    id: makeSourceLinkId(registryId, sourceId, mangaId),
    libraryItemId: "",
    registryId,
    sourceId,
    sourceMangaId: mangaId,
    createdAt: 0,
    updatedAt: 0,
  };
}

function findLibrarySourceForKeys(
  entry: LibraryEntry | null | undefined,
  sourceKeys: Iterable<string>,
  mangaId: string,
): LocalSourceLink | undefined {
  const sourceKeySet = new Set(sourceKeys);
  return entry?.sources.find(
    (source) =>
      source.sourceMangaId === mangaId &&
      sourceKeySet.has(makeMobileSourceKey(source.registryId, source.sourceId)),
  );
}

function findLibraryEntryForSourceKeys(
  entries: LibraryEntry[],
  sourceKeys: Iterable<string>,
  mangaId: string,
): LibraryEntry | null {
  return (
    entries.find((entry) =>
      findLibrarySourceForKeys(entry, sourceKeys, mangaId),
    ) ?? null
  );
}

function loadedChapterCountText(count: number, strings: MobileStrings): string {
  return formatMobileString(
    count === 1
      ? strings.sourceManga.chapterLoadedOne
      : strings.sourceManga.chapterLoadedOther,
    { count },
  );
}

export function SourceMangaScreen() {
  const adaptiveLayout = useMobileAdaptiveLayout();
  const params = useLocalSearchParams<{
    registryId: string;
    sourceId: string;
    mangaId: string;
    mangaTitle?: string | string[];
    /** Design-explore: add to the library as soon as the details are in. */
    add?: string;
  }>();
  const registryId = normalizeMobileSourceRouteParam(params.registryId);
  const sourceId = normalizeMobileSourceRouteParam(params.sourceId);
  const mangaId = normalizeMobileSourceRouteParam(params.mangaId);
  const navigationTitle = normalizeMobileReaderRouteLabel(
    params.mangaTitle,
    mangaId,
  );
  const { tokens } = useNemuTheme();
  const { appLanguage } = useMobileLanguageSettings();
  const strings = getMobileStrings(appLanguage);
  const store = useMobileDataStore();
  const saveSourcePackageHydration = useCallback(
    async (
      sourceRecord: InstalledSource,
      hydration: MobileSourcePackageHydration,
    ) => {
      const hydratedSource = applyMobileSourcePackageHydration(
        sourceRecord,
        hydration,
      );
      if (hydratedSource === sourceRecord) return;
      const saved = await store.saveInstalledSourceIfCurrent?.(
        hydratedSource,
        sourceRecord.updatedAt,
      );
      if (!saved) return;
      emitMobileDataChanged("sources");
    },
    [store],
  );
  const [localState, setLocalState] = useState<SourceMangaLocalState>({
    installedSource: null,
    libraryEntry: null,
    mangaProgress: null,
    chapterProgress: {},
  });
  const [detailState, setDetailState] = useState<SourceMangaDetailState>({
    status: "idle",
    detail: strings.sourceManga.detailsNotLoaded,
  });
  const [chapterListPreference, setChapterListPreference] =
    useState<MobileChapterListPreference>(
      DEFAULT_MOBILE_CHAPTER_LIST_PREFERENCE,
    );
  const chapterListPreferenceKey = `${registryId}:${sourceId}:${mangaId}`;
  useEffect(() => {
    let active = true;
    void store
      .getSettings()
      .then((settings) => {
        if (!active) return;
        setChapterListPreference(
          normalizeMobileChapterListPreference(
            settings.mobileChapterListPreferences?.[chapterListPreferenceKey],
          ),
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [chapterListPreferenceKey, store]);
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  const [removing, setRemoving] = useState(false);
  const removingRef = useRef(false);
  const [openingReader, setOpeningReader] = useState(false);
  const openingReaderRef = useRef(false);
  const [retryingData, setRetryingData] = useState(false);
  const retryDataGuardRef = useRef(false);
  const [retryRun, setRetryRun] = useState(0);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const [collectionSheetOpen, setCollectionSheetOpen] = useState(false);
  const [collectionSheetPresentation, setCollectionSheetPresentation] =
    useState<{ libraryItemId: string; title: string } | null>(null);
  const [libraryOptionsOpen, setLibraryOptionsOpen] = useState(false);
  // The ··· menu's editors, as on the library title page.
  const [metadataEditorOpen, setMetadataEditorOpen] = useState(false);
  const [metadataEditorPresentation, setMetadataEditorPresentation] =
    useState<LibraryEntry | null>(null);
  const [savingMetadata, setSavingMetadata] = useState(false);
  const savingMetadataRef = useRef(false);
  const [sourceManagerOpen, setSourceManagerOpen] = useState(false);
  const [sourceManagerPresentation, setSourceManagerPresentation] =
    useState<LibraryEntry | null>(null);
  const [libraryOptionsPresentationMode, setLibraryOptionsPresentationMode] =
    useState<"add" | "in-library" | null>(null);
  const libraryOptionsNextSheetRef = useRef<
    | "close-only"
    | "collections"
    | "remove-confirm"
    | { kind: "reader"; chapter: ChapterSummary }
    | null
  >(null);
  // Lets the detail-refresh effect report Cloudflare failures to the bypass
  // sheet without adding the sheet controller to the effect's deps (which
  // would re-trigger the refresh on every render).
  const cloudflareSheetRef = useRef<{
    reportError: (
      error: unknown,
      context?: NemuAgentSheetContext,
    ) => boolean;
  } | null>(null);
  // NOTE: despite the legacy name, this drives the Nemu Agent sheet
  // (`useNemuAgentSheet` / `MobileNemuAgentSheet`) — kept to minimize churn in
  // the focus-effect error seam below.
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(
    () => () => {
      libraryOptionsNextSheetRef.current = null;
    },
    [],
  );

  const reloadLocalState = useCallback(
    async (options?: { includeInstalledSource?: boolean }) => {
      const [installedSources, entries, progressItems] = await Promise.all([
        options?.includeInstalledSource
          ? store.getInstalledSources()
          : Promise.resolve(null),
        store.getLibraryEntries(),
        store.getMangaProgress(),
      ]);
      const installedSource = installedSources
        ? findInstalledSource(installedSources, registryId, sourceId)
        : undefined;
      const sourceLink = sourceLinkReference(registryId, sourceId, mangaId);
      const sourceKeys = getMobileSourceLinkRegistryKeys(
        sourceLink,
        installedSource,
      );
      const chapterProgress = await loadMobileChapterProgressForSource(
        store,
        sourceLink,
        installedSource ? [installedSource] : [],
      );
      const existingEntry = findLibraryEntryForSourceKeys(
        entries,
        sourceKeys,
        mangaId,
      );
      const progressIndex = new Map(
        progressItems.map((item) => [item.id, item]),
      );
      const mangaProgress =
        findMobileMangaProgressForSource(
          sourceLink,
          installedSource ? [installedSource] : [],
          progressIndex,
        ) ?? null;

      return {
        installedSource,
        libraryEntry: existingEntry,
        mangaProgress,
        chapterProgress,
      };
    },
    [mangaId, registryId, sourceId, store],
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      openingReaderRef.current = false;
      setOpeningReader(false);
      void reloadLocalState({ includeInstalledSource: true })
        .then((nextState) => {
          if (!active) return;
          setLocalState((current) => ({
            installedSource:
              nextState.installedSource ?? current.installedSource,
            libraryEntry: nextState.libraryEntry,
            mangaProgress: nextState.mangaProgress,
            chapterProgress: nextState.chapterProgress,
          }));
        })
        .catch(() => undefined);
      return () => {
        active = false;
      };
    }, [reloadLocalState]),
  );

  const detailCacheKey = makeMobileSourceDetailCacheKey(
    registryId,
    sourceId,
    mangaId,
  );
  // Shared with the library detail screen: opening a source page while that
  // screen (or its background sweep) is fetching the same manga joins the
  // in-flight request instead of running the source twice.
  // The user is looking at this page: its request goes first on the source
  // runtime (and promotes a matching background request it joins).
  const fetchSourceDetails = useCallback(
    async (installedSource: InstalledSource, signal?: AbortSignal) =>
      mobileSourceDetailRequests.run(
        detailCacheKey,
        (ticket) =>
          refreshMobileSourceDetails(installedSource, mangaId, {
            priority: ticket,
            timeoutMessage: strings.sourceBrowse.sourceOperationTimedOut,
            getSourceSettings: async (_sourceKey, sourceRecord) => {
              const normalized = normalizeInstalledSource(sourceRecord);
              const runtimeSourceKey = makeMobileRuntimeSourceKey(normalized);
              const saved = await loadMobileSourceSettingsByKeys(store, [
                runtimeSourceKey,
                ...getMobileInstalledSourceSettingsKeys(sourceRecord),
              ]);
              return mergeSourceSettingValues(
                sourceRecord.packageMetadata?.settings ?? [],
                saved?.values,
              );
            },
            onSourcePackageHydrated: saveSourcePackageHydration,
          }),
        "user",
        signal,
      ),
    [
      detailCacheKey,
      mangaId,
      saveSourcePackageHydration,
      store,
      strings.sourceBrowse.sourceOperationTimedOut,
    ],
  );
  const applyDetailsRefreshToLibrary = useCallback(
    async (
      installedSource: InstalledSource,
      existingEntry: LibraryEntry | null,
      refreshed: Extract<MobileSourceDetailsRefresh, { status: "ready" }>,
    ): Promise<LibraryEntry | null> => {
      let nextEntry = existingEntry;
      const existingSource = existingEntry?.sources.find(
        (source) =>
          mobileInstalledSourceMatchesLink(installedSource, source) &&
          source.sourceMangaId === mangaId,
      );
      if (existingEntry && existingSource) {
        const applied = applyMobileSourceDetailsRefresh(
          existingEntry,
          existingSource,
          refreshed,
        );
        await Promise.all([
          // Unchanged library metadata (a non-primary source, or nothing
          // new) keeps the row as is: no write, no sync round-trip.
          applied.item === existingEntry.item
            ? Promise.resolve()
            : store.saveLibraryItem(applied.item),
          store.saveSourceLink(applied.sourceLink),
        ]);
        emitMobileDataChanged("library");
        nextEntry = {
          item: applied.item,
          sources: existingEntry.sources.map((source) =>
            source.id === applied.sourceLink.id ? applied.sourceLink : source,
          ),
        };
      }
      return nextEntry;
    },
    [mangaId, store],
  );
  const persistFetchedDetails = useCallback(
    (refreshed: Extract<MobileSourceDetailsRefresh, { status: "ready" }>) => {
      rememberMobileSourceCoverOwner(refreshed.metadata.cover, {
        registryId,
        sourceId,
      });
      void setCachedMobileSourceDetail(detailCacheKey, {
        metadata: refreshed.metadata,
        chapters: refreshed.chapters,
        fetchedAt: refreshed.fetchedAt,
      }).catch(() => undefined);
    },
    [detailCacheKey, registryId, sourceId],
  );

  useEffect(() => {
    let cancelled = false;
    // Withdrawn on leave: a request nobody waits for drops to `background`.
    const interest = new AbortController();
    const reportRetryResult = retryDataGuardRef.current;

    setActionError(null);
    setDetailState({
      status: "loading",
      detail: strings.sourceManga.loadingDetails,
    });

    void (async () => {
      // Cached-copy resilience: with a cache hit the network failure stays
      // silent and the error banner only appears with no cached copy at all.
      let hadCachedDetails = false;
      // Hoisted so the catch below can tell the Nemu Agent sheet which source
      // jar a solved clearance cookie belongs in; `localState.installedSource`
      // is still the render-time value on a first load.
      let requestSourceKey: string | undefined;
      try {
        // A title with downloads keeps its own copy: it still opens offline
        // once the detail cache has let it go (Clear Cache, eviction).
        const cachedEntry =
          (await getCachedMobileSourceDetail(detailCacheKey)) ??
          (await getMobileDownloadedSourceDetail({ registryId, sourceId, mangaId }));
        if (cancelled) return;
        hadCachedDetails = cachedEntry !== null;
        if (cachedEntry) {
          setDetailState({
            status: "ready",
            refresh: null,
            metadata: cachedEntry.payload.metadata,
            ...(cachedEntry.payload.partialMetadata
              ? { partialMetadata: true }
              : {}),
            chapters: cachedEntry.payload.chapters,
            detail: loadedChapterCountText(
              cachedEntry.payload.chapters.length,
              strings,
            ),
            cachedFetchedAt: cachedEntry.payload.fetchedAt,
          });
        }

        const nextLocalState = await reloadLocalState({
          includeInstalledSource: true,
        });
        const installedSource = nextLocalState.installedSource ?? null;
        const existingEntry = nextLocalState.libraryEntry;
        if (installedSource) {
          requestSourceKey = makeMobileRuntimeSourceKey(
            normalizeInstalledSource(installedSource),
          );
        }

        if (cancelled) return;
        setLocalState({
          installedSource,
          libraryEntry: existingEntry,
          mangaProgress: nextLocalState.mangaProgress,
          chapterProgress: nextLocalState.chapterProgress,
        });

        if (!installedSource) {
          setDetailState({
            status: "blocked",
            detail: strings.sourceManga.installSourceBeforeDetails,
          });
          if (reportRetryResult) {
            await hapticError();
          }
          return;
        }

        // A fresh cached copy answers the screen by itself; a stale one is
        // painted immediately and revalidated below in the background.
        // A chapter-only entry (library update check) has no real metadata
        // yet: its chapters paint, but the details still load.
        if (
          cachedEntry &&
          !cachedEntry.isStale &&
          !cachedEntry.payload.partialMetadata &&
          !reportRetryResult
        ) {
          return;
        }

        const refreshed = await fetchSourceDetails(
          installedSource,
          interest.signal,
        );

        if (cancelled) return;
        if (refreshed.status === "blocked") {
          if (hadCachedDetails) return;
          // `detail` is an untranslated technical sentence; the presentation
          // layer is what turns a marked one (disabled source, unsupported
          // runtime) into localized copy.
          const blocked = getMobileSourceErrorPresentation(
            refreshed.detail,
            strings,
          );
          setDetailState({
            status: "blocked",
            title: blocked.title,
            detail: blocked.detail,
            recoveryAction: getMobileSourceErrorRecoveryAction(
              blocked,
              strings,
            ),
          });
          if (reportRetryResult) {
            await hapticError();
          }
          return;
        }

        const nextEntry = await applyDetailsRefreshToLibrary(
          installedSource,
          existingEntry,
          refreshed,
        );

        if (cancelled) return;
        setLocalState((current) => ({
          ...current,
          libraryEntry: nextEntry,
        }));
        persistFetchedDetails(refreshed);
        setDetailState({
          status: "ready",
          refresh: refreshed,
          metadata: refreshed.metadata,
          chapters: refreshed.chapters,
          detail: loadedChapterCountText(refreshed.chapters.length, strings),
        });
        if (reportRetryResult) {
          await hapticConfirm();
        }
      } catch (error) {
        if (cancelled) return;
        if (hadCachedDetails) {
          // Cached content stays on screen. An explicit retry still reports
          // the failure; a background revalidation stays fully silent.
          if (reportRetryResult) {
            const presentation = getMobileSourceErrorPresentation(
              error,
              strings,
            );
            setDetailState((current) =>
              current.status === "ready"
                ? {
                    ...current,
                    staleError: {
                      title: presentation.title,
                      detail: presentation.detail,
                      error: true,
                      recoveryAction: getMobileSourceErrorRecoveryAction(
                        presentation,
                        strings,
                      ),
                    },
                  }
                : current,
            );
            await hapticError();
          }
          return;
        }
        const presentation = getMobileSourceErrorPresentation(error, strings);
        setDetailState({
          status: "error",
          title: presentation.title,
          detail: presentation.detail,
          recoveryAction: getMobileSourceErrorRecoveryAction(
            presentation,
            strings,
          ),
        });
        // Surface Cloudflare-classified failures on the Nemu Agent sheet.
        // The blocking HTTP call never runs the solver inline; this is where
        // the explicit, non-blocking verification starts.
        cloudflareSheetRef.current?.reportError(error, {
          sourceKey: requestSourceKey,
          userAgent: readMobileCloudflareUserAgent(error),
        });
        if (reportRetryResult) {
          await hapticError();
        }
      } finally {
        if (!cancelled && reportRetryResult) {
          retryDataGuardRef.current = false;
          setRetryingData(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      interest.abort();
    };
  }, [
    applyDetailsRefreshToLibrary,
    detailCacheKey,
    fetchSourceDetails,
    mangaId,
    persistFetchedDetails,
    registryId,
    reloadLocalState,
    retryRun,
    sourceId,
    strings,
  ]);

  const sourceDisplay = useMemo(
    () =>
      localState.installedSource
        ? toSearchSourceDisplay(localState.installedSource)
        : null,
    [localState.installedSource],
  );
  const routeRef = getMobileSourceDisplayRouteRef(sourceDisplay, {
    registryId,
    sourceId,
  });
  const sourceName = localState.installedSource?.name ?? sourceId;
  const librarySourceKeys = getMobileSourceLinkRegistryKeys(
    sourceLinkReference(registryId, sourceId, mangaId),
    localState.installedSource,
  );
  const librarySource = findLibrarySourceForKeys(
    localState.libraryEntry,
    librarySourceKeys.length > 0
      ? librarySourceKeys
      : [makeMobileSourceKey(routeRef.registryId, routeRef.sourceId)],
    mangaId,
  );
  const inLibrary = Boolean(librarySource);
  // Consume the listing seed once: the tapped card already knew the title,
  // cover, and authors, so paint them instead of a blank skeleton.
  const seedMetadata = useMemo(
    () => takeMobileSourceDetailSeed(registryId, sourceId, mangaId),
    [mangaId, registryId, sourceId],
  );
  const listingMetadata = seedMetadata
    ? {
        title: seedMetadata.title,
        cover: seedMetadata.cover,
        authors: seedMetadata.authors,
        description: seedMetadata.description,
        tags: seedMetadata.tags,
        status: seedMetadata.status,
        url: seedMetadata.url,
      }
    : null;
  const metadataBase =
    detailState.status === "ready" && detailState.partialMetadata
      ? (listingMetadata ?? localState.libraryEntry?.item.metadata ?? null)
      : listingMetadata;
  const metadata =
    detailState.status === "ready"
      ? metadataBase
        ? mergeDefinedMangaMetadata(metadataBase, detailState.metadata)
        : detailState.metadata
      : (localState.libraryEntry?.item.metadata ?? listingMetadata);
  const title = resolveMobileSourceMangaMetadataTitle(
    metadata?.title,
    mangaId,
    navigationTitle,
  );
  // A library title keeps its own cover here too (never this source's), and
  // it is requested through the source that owns it: this page's source may
  // well be the wrong one (see `mobileEntryCover`).
  const libraryEntry = localState.libraryEntry;
  const thisSourceLinkId = libraryEntry?.sources.find(
    (source) =>
      source.sourceMangaId === mangaId &&
      (localState.installedSource
        ? mobileInstalledSourceMatchesLink(localState.installedSource, source)
        : source.registryId === registryId && source.sourceId === sourceId),
  )?.id;
  const thisSourceCover =
    detailState.status === "ready" ? detailState.metadata.cover : undefined;
  const knownSourceCovers = useMemo(
    () =>
      thisSourceLinkId && thisSourceCover
        ? { [thisSourceLinkId]: thisSourceCover }
        : {},
    [thisSourceCover, thisSourceLinkId],
  );
  const cover = libraryEntry
    ? resolveMobileEntryDisplayCover(libraryEntry, knownSourceCovers)
    : metadata?.cover;
  const allInstalledSources = useInstalledSources({ includeLocalArchive: true });
  const libraryCoverSources = useMemo(
    () =>
      libraryEntry
        ? resolveMobileEntryCoverSources(
            libraryEntry,
            allInstalledSources.data,
            { cover, knownSourceCovers },
          )
        : null,
    [allInstalledSources.data, cover, knownSourceCovers, libraryEntry],
  );
  // The tapped card's cover was already rewritten by the source runtime, so
  // reuse its headers while the cover URL is still that one. Details return a
  // raw cover, which re-triggers the rewrite; the sticky hook keeps the cover
  // that is on screen until the new request settles, so a finished detail load
  // can no longer blank the hero image.
  const seedCoverHeaders = resolveMobileSeedCoverHeaders({
    cover,
    seedCover: seedMetadata?.cover,
    seedCoverHeaders: seedMetadata?.coverHeaders,
  });
  const coverImage = useMobileStickySourceCover({
    source: localState.installedSource,
    sources: libraryCoverSources,
    // Hold a library cover until its owner is known rather than paint it
    // through this page's (possibly wrong) source first.
    cover:
      libraryEntry && allInstalledSources.loading ? undefined : cover,
    coverPending: Boolean(libraryEntry && allInstalledSources.loading),
    coverHeaders: seedCoverHeaders,
  });
  const chapters = useMemo(
    () => (detailState.status === "ready" ? detailState.chapters : []),
    [detailState],
  );
  const chapterLanguages = useMemo(
    () => getMobileChapterLanguages(chapters),
    [chapters],
  );
  const effectiveChapterListPreference = useMemo(
    () => ({
      ...chapterListPreference,
      languages: chapterListPreference.languages.filter((language) =>
        chapterLanguages.includes(language),
      ),
    }),
    [chapterLanguages, chapterListPreference],
  );
  // The 作品信息 sheet's languages: the ones the chapter list shows.
  const detailLanguageNames = useMemo(
    () =>
      getMobileDetailLanguageNames(
        (effectiveChapterListPreference.languages.length
          ? effectiveChapterListPreference.languages
          : chapterLanguages
        ).map((lang) => ({ lang })),
        localState.installedSource,
        appLanguage,
        strings,
      ),
    [appLanguage, chapterLanguages, effectiveChapterListPreference.languages, localState.installedSource, strings],
  );
  // The chapter subtitle only repeats the language while the visible list can
  // actually mix languages: one selected language makes it noise.
  const showChapterLanguage =
    chapterLanguages.length > 1 &&
    effectiveChapterListPreference.languages.length !== 1;
  const visibleChapters = useMemo(
    () =>
      filterAndSortMobileChapters(
        chapters,
        localState.chapterProgress,
        effectiveChapterListPreference,
      ),
    [chapters, effectiveChapterListPreference, localState.chapterProgress],
  );
  const unreadChapterCount = useMemo(
    () =>
      chapters.reduce(
        (count, chapter) =>
          count + (localState.chapterProgress[chapter.id]?.completed ? 0 : 1),
        0,
      ),
    [chapters, localState.chapterProgress],
  );
  // Design-explore: the same one-chapter rows as the library title page.
  const chapterRows = useMemo(
    () =>
      mobileDesignExploreFlag
        ? buildMobileExploreChapterRows(visibleChapters)
        : buildMobileChapterRows(visibleChapters),
    [visibleChapters],
  );
  const chapterVolumeHeaders = useMemo(
    () => (mobileDesignExploreFlag ? getMobileChapterVolumeHeaders(visibleChapters) : null),
    [visibleChapters],
  );
  // …and the group every chapter shares, which the rows leave out.
  const chapterCommonGroup = useMemo(
    () => (mobileDesignExploreFlag ? getMobileChapterListCommonGroup(visibleChapters) : null),
    [visibleChapters],
  );
  const chapterListRef = useRef<FlatList<MobileChapterRow> | null>(null);
  const changeChapterListPreference = useCallback(
    (nextPreference: MobileChapterListPreference) => {
      setChapterListPreference(nextPreference);
      void store
        .updateSettings((settings) => ({
          ...settings,
          mobileChapterListPreferences: {
            ...settings.mobileChapterListPreferences,
            [chapterListPreferenceKey]: nextPreference,
          },
        }))
        .then(() => emitMobileDataChanged("settings"))
        .catch(() => undefined);
    },
    [chapterListPreferenceKey, store],
  );
  const continueTarget = getMobileSourceMangaContinueTarget(
    chapters,
    localState.mangaProgress,
    localState.chapterProgress,
  );
  const continueChapter = continueTarget.chapter;
  const isContinuation = continueTarget.isContinuation;
  const libraryActionState = {
    adding,
    removing,
    inLibrary,
    detailReady: detailState.status === "ready",
  };
  const libraryPressState = {
    ...libraryActionState,
    openingReader,
  };
  const libraryActionBusy =
    isMobileSourceMangaLibraryActionBusy(libraryActionState);
  const libraryActionDisabled =
    !canPressMobileSourceMangaLibraryAction(libraryPressState);
  const readerActionState: MobileSourceMangaReaderActionState = {
    openingReader,
    adding,
    removing,
  };
  const readerActionBusy =
    isMobileSourceMangaReaderActionBusy(readerActionState);
  const canOpenContinueChapter = canOpenMobileSourceMangaReader({
    hasChapter: Boolean(continueChapter),
    state: readerActionState,
  });
  const showReaderAction = shouldRenderMobileSourceMangaReaderAction({
    hasChapter: Boolean(continueChapter),
    // New design: the Start capsule is there (disabled) from the first frame.
    holdWhileLoading: mobileDesignExploreFlag && detailState.status === "loading",
  });
  const continueActionAvailable =
    Boolean(continueChapter) && !adding && !removing;
  const continueActionLabel = continueChapter
    ? formatContinueActionLabel({
        // Design-explore: a placeholder volume of 0 is never shown.
        chapter: mobileDesignExploreFlag ? withoutMobileZeroVolume(continueChapter) : continueChapter,
        isContinuation,
        caughtUp: continueTarget.caughtUp,
        strings,
        labels: strings.sourceManga,
      })
    : strings.sourceManga.startReading;
  const showSkeleton = shouldRenderMobileSourceMangaSkeleton({
    loading: detailState.status === "loading",
    hasMetadata: Boolean(metadata),
  });
  const showLoadError = shouldShowMobileSourceMangaDetailLoadError({
    status: detailState.status,
    hasMetadata: Boolean(metadata),
  });
  const getGuardedReaderActionState = useCallback(
    (): MobileSourceMangaReaderActionState => ({
      openingReader: openingReaderRef.current || openingReader,
      adding: addingRef.current || adding,
      removing: removingRef.current || removing,
    }),
    [adding, openingReader, removing],
  );

  const openReader = useCallback(
    // Design-explore "Read from the beginning": the reader opens on `page`.
    (chapter: ChapterSummary | null, page?: number) => {
      if (!chapter) {
        void hapticError();
        return;
      }
      if (
        !canOpenMobileSourceMangaReader({
          hasChapter: Boolean(chapter),
          state: getGuardedReaderActionState(),
        })
      ) {
        return;
      }
      openingReaderRef.current = true;
      setOpeningReader(true);
      const installedSource = localState.installedSource;
      // A downloaded chapter opens from its files: nothing to warm up.
      const downloaded = Boolean(
        mobileDownloads.getState().chapters[
          mobileDownloadChapterKey({
            registryId: routeRef.registryId,
            sourceId: routeRef.sourceId,
            mangaId,
            chapterId: chapter.id,
          })
        ],
      );
      if (installedSource && !downloaded) {
        void Promise.all([
          store.getSettings(),
          loadMobileSourceSettingsByKeys(store, [
            makeMobileRuntimeSourceKey(normalizeInstalledSource(installedSource)),
            ...getMobileInstalledSourceSettingsKeys(installedSource),
          ]),
        ]).then(([settings, saved]) => {
          const processPageImages = normalizeReaderProcessPageImages(
            settings.readerProcessPageImages,
          );
          const key = makeMobileReaderPagesPrefetchKey({
            registryId: routeRef.registryId,
            sourceId: routeRef.sourceId,
            mangaId,
            chapterId: chapter.id,
            processPageImages,
          });
          mobileReaderPagesPrefetchCache.start(
            key,
            () =>
              refreshMobileReaderPages(installedSource, mangaId, chapter, {
                processPageImages,
                getSourceSettings: async () =>
                  mergeSourceSettingValues(
                    installedSource.packageMetadata?.settings ?? [],
                    saved?.values,
                  ),
                onSourcePackageHydrated: saveSourcePackageHydration,
              }),
            disposeMobileReaderPagesPrefetchResult,
          );
        }).catch(() => undefined);
      }
      try {
        router.push(
          withMobileExploreZoom(
            getMobileSourceReaderHref({
              registryId: routeRef.registryId,
              sourceId: routeRef.sourceId,
              mangaId,
              chapter,
              page,
              mangaTitle: title,
            }),
            mobileDesignExploreFlag ? `source:${routeRef.sourceId}:${mangaId}` : null,
            coverImage.source,
          ),
        );
      } catch {
        openingReaderRef.current = false;
        setOpeningReader(false);
        void hapticError();
      }
    },
    [
      coverImage.source,
      getGuardedReaderActionState,
      localState.installedSource,
      mangaId,
      routeRef.registryId,
      routeRef.sourceId,
      saveSourcePackageHydration,
      store,
      title,
    ],
  );
  // Design-explore list: up next, the context menu's actions and the jump.
  const upNextChapterIndex = useMemo(
    () =>
      mobileDesignExploreFlag
        ? findMobileUpNextIndex(visibleChapters, localState.chapterProgress, {
            chapter: continueChapter,
            sameSource: true,
          })
        : null,
    [continueChapter, localState.chapterProgress, visibleChapters],
  );
  const upNextChapterId =
    upNextChapterIndex !== null ? (visibleChapters[upNextChapterIndex]?.id ?? null) : null;
  // The library title page's chapter and ··· actions: read marks go through
  // the synced store as reading does (`mobileChapterReadMarks.ts`), on the
  // library's link for this source when the title is in the library.
  const markSource = useMemo(
    () =>
      librarySource ??
      sourceLinkReference(routeRef.registryId, routeRef.sourceId, mangaId),
    [librarySource, mangaId, routeRef.registryId, routeRef.sourceId],
  );
  const saveChapterMarks = useCallback(
    async (marks: MobileChapterReadMarks) => {
      if (marks.chapterProgress.length === 0) return;
      try {
        await store.saveChapterProgressBatch(marks.chapterProgress);
        if (marks.mangaProgress) await store.saveMangaProgress(marks.mangaProgress);
        const next = await reloadLocalState({ includeInstalledSource: true });
        setLocalState((current) => ({
          ...current,
          mangaProgress: next.mangaProgress,
          chapterProgress: next.chapterProgress,
        }));
        emitMobileDataChanged("progress");
        await hapticConfirm();
      } catch {
        await hapticError();
      }
    },
    [reloadLocalState, store],
  );
  const markChaptersRead = useCallback(
    async (scope: MobileChapterReadMarkScope) => {
      await saveChapterMarks(
        buildMobileChapterReadMarks({
          marked: selectMobileChaptersToMarkRead(chapters, localState.chapterProgress, scope),
          chapters,
          progressById: localState.chapterProgress,
          source: markSource,
          libraryItemId: localState.libraryEntry?.item.libraryItemId,
          mangaProgress: localState.mangaProgress,
          now: Date.now(),
        }),
      );
    },
    [
      chapters,
      localState.chapterProgress,
      localState.libraryEntry?.item.libraryItemId,
      localState.mangaProgress,
      markSource,
      saveChapterMarks,
    ],
  );
  const markChaptersUnread = useCallback(
    async (scope: MobileChapterUnreadMarkScope) => {
      const marked = selectMobileChapterProgressToMarkUnread(chapters, localState.chapterProgress, scope);
      // This device's own resume spots go too (local only).
      clearMobileReaderResumePositions(marked.map((progress) => progress.id));
      await saveChapterMarks(
        buildMobileChapterUnreadMarks({
          marked,
          progressById: localState.chapterProgress,
          mangaProgress: localState.mangaProgress,
        }),
      );
    },
    [chapters, localState.chapterProgress, localState.mangaProgress, saveChapterMarks],
  );
  const hasChapterReading = useMemo(
    () =>
      selectMobileChapterProgressToMarkUnread(chapters, localState.chapterProgress, { kind: "all" })
        .length > 0,
    [chapters, localState.chapterProgress],
  );
  const toast = useMobileToast();
  const downloadSourceLink = useMemo(
    () => ({ registryId: routeRef.registryId, sourceId: routeRef.sourceId, sourceMangaId: mangaId }),
    [mangaId, routeRef.registryId, routeRef.sourceId],
  );
  const downloads = useMobileMangaDownloads({
    source: downloadSourceLink,
    chapters,
    progressById: localState.chapterProgress,
    title,
    strings,
    toast,
  });
  const { chapterAction: downloadChapterAction, selection: downloadSelection } = downloads;
  const selectedChapterIds = downloadSelection.selected;
  // Android: the bar's Download button and a long-pressed chapter open the
  // download actions as a sheet, as on the library title page (iOS uses the
  // bar's and the row's menus).
  const [downloadSheet, setDownloadSheet] = useState<MobileMangaDownloadSheetTarget | null>(null);
  const closeDownloadSheet = useCallback(() => setDownloadSheet(null), []);
  const openChapterDownloadSheet = useCallback((chapter: ChapterSummary) => setDownloadSheet({ chapter }), []);
  // The row is memoized, so its props have to keep their identity across a
  // re-render of this screen; an inline `renderItem` re-rendered every mounted
  // chapter row on each state change. Android: a long press opens the
  // chapter's download sheet (without it the press fell through to the reader).
  const renderChapterRow = useCallback(
    ({ item, index }: ListRenderItemInfo<MobileChapterRow>) => (
      <MobileMangaChapterRow
        busy={readerActionBusy}
        chapters={item.chapters}
        first={index === 0}
        openChapterTemplate={strings.sourceManga.openChapter}
        progressByChapterId={localState.chapterProgress}
        strings={strings}
        onPressChapter={openReader}
        appLanguage={appLanguage}
        showLanguage={showChapterLanguage}
        downloadManga={downloads.manga}
        onLongPressChapter={downloads.manga ? openChapterDownloadSheet : undefined}
      />
    ),
    [
      appLanguage,
      downloads.manga,
      localState.chapterProgress,
      openChapterDownloadSheet,
      openReader,
      readerActionBusy,
      showChapterLanguage,
      strings,
    ],
  );
  const shareLink = useCallback(async (url: string | null) => {
    if (!url) return;
    try {
      await Share.share(Platform.OS === "ios" ? { url } : { message: url });
    } catch {
      await hapticError();
    }
  }, []);
  const copyLink = useCallback(
    async (url: string | null) => {
      if (!url) return;
      try {
        await Clipboard.setStringAsync(url);
        toast.show({ id: "detail-copy-link", tone: "success", title: strings.designExplore.menuLinkCopied });
      } catch {
        await hapticError();
      }
    },
    [strings.designExplore.menuLinkCopied, toast],
  );
  const workUrl = resolveMobileShareUrl(metadata?.url);
  const onExploreChapterAction = useCallback(
    (chapter: ChapterSummary, action: MobileExploreChapterAction) => {
      switch (action) {
        case "markRead":
          void markChaptersRead({ kind: "chapter", chapterId: chapter.id });
          return;
        case "markUnread":
          void markChaptersUnread({ kind: "chapter", chapterId: chapter.id });
          return;
        case "markPreviousRead":
          void markChaptersRead({ kind: "previous", chapterId: chapter.id });
          return;
        case "share":
          void shareLink(resolveMobileShareUrl(chapter.url));
          return;
        case "copyLink":
          void copyLink(resolveMobileShareUrl(chapter.url));
          return;
        case "download":
        case "cancelDownload":
        case "removeDownload":
          downloadChapterAction(chapter, action);
          return;
        case "toggleSelected":
          downloadSelection.toggleSelected(chapter);
          return;
        default:
          openReader(chapter, action === "start" ? 1 : undefined);
      }
    },
    [copyLink, downloadChapterAction, downloadSelection, markChaptersRead, markChaptersUnread, openReader, shareLink],
  );
  const renderExploreChapterRow = useCallback(
    ({ item }: ListRenderItemInfo<MobileChapterRow>) => {
      const chapter = item.chapters[0];
      return (
        <MobileExploreChapterRow
          chapter={chapter}
          progress={localState.chapterProgress[chapter.id]}
          header={chapterVolumeHeaders?.get(chapter.id) ?? null}
          commonGroup={chapterCommonGroup}
          upNext={chapter.id === upNextChapterId}
          dropVolume={Boolean(chapterVolumeHeaders?.size)}
          busy={readerActionBusy}
          strings={strings}
          onAction={onExploreChapterAction}
          moreActions
          downloadManga={downloads.manga}
          selected={selectedChapterIds ? selectedChapterIds.has(chapter.id) : null}
        />
      );
    },
    [
      chapterCommonGroup,
      chapterVolumeHeaders,
      downloads.manga,
      localState.chapterProgress,
      onExploreChapterAction,
      selectedChapterIds,
      readerActionBusy,
      strings,
      upNextChapterId,
    ],
  );
  const jumpToUpNext = useCallback(() => {
    if (upNextChapterIndex === null) return;
    chapterListRef.current?.scrollToIndex({ index: upNextChapterIndex, viewPosition: 0.3, animated: true });
  }, [upNextChapterIndex]);
  const chapterRowLayoutKind = useCallback(
    (row: MobileChapterRow) => getMobileExploreChapterRowLayoutKind(chapterVolumeHeaders?.get(row.chapters[0].id) ?? null),
    [chapterVolumeHeaders],
  );
  const onChapterScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      chapterListRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
      setTimeout(() => {
        chapterListRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.3, animated: true });
      }, 120);
    },
    [],
  );

  const addToLibrary = useCallback(
    async (afterClose?: {
      kind: "reader";
      chapter: ChapterSummary;
    }): Promise<boolean> => {
      if (openingReaderRef.current || addingRef.current || removingRef.current) {
        return false;
      }

      const claimedTransition = afterClose ?? "close-only";
      if (libraryOptionsNextSheetRef.current) return false;

      if (inLibrary) {
        libraryOptionsNextSheetRef.current = claimedTransition;
        setLibraryOptionsOpen(false);
        return true;
      }

      if (!sourceDisplay || detailState.status !== "ready") {
        setActionError(strings.sourceManga.actionFailedDetail);
        await hapticError();
        return false;
      }
      libraryOptionsNextSheetRef.current = claimedTransition;
      addingRef.current = true;
      setAdding(true);
      setActionError(null);
      try {
        const imported =
          detailState.refresh !== null
            ? makeSourceDetailsLibraryImport(
                sourceDisplay,
                mangaId,
                detailState.refresh,
                nextSyncTimestamp(),
              )
            : makeSourceDetailsSnapshotLibraryImport(
                sourceDisplay,
                mangaId,
                {
                  metadata: detailState.metadata,
                  latestChapter: detailState.chapters[0],
                  fetchedAt: detailState.cachedFetchedAt,
                },
                nextSyncTimestamp(),
              );
        await store.saveLibraryItem(imported.item);
        await store.saveSourceLink(imported.sourceLink);
        emitMobileDataChanged("library");
        setLocalState((current) => ({
          ...current,
          libraryEntry: {
            item: imported.item,
            sources: [imported.sourceLink],
          },
        }));
        setRemoveConfirmOpen(false);
        await hapticConfirm();
        // The queued reader opens from the native sheet's post-dismiss callback.
        // Release the mutation guard before requesting that dismissal so the
        // reader action cannot be rejected if the native animation is fast.
        addingRef.current = false;
        setAdding(false);
        setLibraryOptionsOpen(false);
        return true;
      } catch (error) {
        if (libraryOptionsNextSheetRef.current === claimedTransition) {
          libraryOptionsNextSheetRef.current = null;
        }
        setActionError(
          describeMobileErrorDetail(
            error,
            strings.sourceManga.actionFailedDetail,
          ),
        );
        await hapticError();
        return false;
      } finally {
        addingRef.current = false;
        setAdding(false);
      }
    },
    [
      detailState,
      inLibrary,
      mangaId,
      sourceDisplay,
      store,
      strings.sourceManga.actionFailedDetail,
    ],
  );

  const openLibraryOptions = useCallback(() => {
    const guardedActionState = {
      adding: addingRef.current || adding,
      removing: removingRef.current || removing,
      inLibrary,
      detailReady: detailState.status === "ready",
      openingReader: openingReaderRef.current || openingReader,
    };
    if (!canPressMobileSourceMangaLibraryAction(guardedActionState)) return;

    setActionError(null);
    libraryOptionsNextSheetRef.current = null;
    setLibraryOptionsPresentationMode(inLibrary ? "in-library" : "add");
    setLibraryOptionsOpen(true);
  }, [adding, detailState.status, inLibrary, openingReader, removing]);

  const closeLibraryOptionsTo = useCallback(
    (nextSheet: "collections" | "remove-confirm") => {
      if (libraryActionBusy) return;
      if (libraryOptionsNextSheetRef.current) return;
      setActionError(null);
      libraryOptionsNextSheetRef.current = nextSheet;
      setLibraryOptionsOpen(false);
    },
    [libraryActionBusy],
  );

  const handleLibraryOptionsClosed = useCallback(() => {
    setLibraryOptionsOpen(false);
    const nextSheet = libraryOptionsNextSheetRef.current;
    libraryOptionsNextSheetRef.current = null;
    setLibraryOptionsPresentationMode(null);
    if (nextSheet === "collections") {
      const libraryItemId = localState.libraryEntry?.item.libraryItemId;
      if (libraryItemId) {
        setCollectionSheetPresentation({ libraryItemId, title });
        setCollectionSheetOpen(true);
      }
    } else if (nextSheet === "remove-confirm") {
      setRemoveConfirmOpen(true);
    } else if (
      nextSheet !== null &&
      typeof nextSheet === "object" &&
      nextSheet.kind === "reader"
    ) {
      openReader(nextSheet.chapter);
    }
  }, [localState.libraryEntry?.item.libraryItemId, openReader, title]);

  // Design-explore: opened from a listing cell's "Add to Library", the page
  // adds itself once (through the button's own write path) when its details
  // are in. No sheet is shown, so the sheet hand-off it claims is released.
  const autoAddRequested = mobileDesignExploreFlag && params.add === "1";
  const autoAddDoneRef = useRef(false);
  useEffect(() => {
    // Details can be ready (from the cache) before the installed source's
    // display is: adding then fails with "could not be saved", so wait for both.
    if (!autoAddRequested || autoAddDoneRef.current || inLibrary || detailState.status !== "ready" || !sourceDisplay) {
      return;
    }
    autoAddDoneRef.current = true;
    void addToLibrary().then(() => {
      libraryOptionsNextSheetRef.current = null;
    });
  }, [addToLibrary, autoAddRequested, detailState.status, inLibrary, sourceDisplay]);

  const addToLibraryAndRead = useCallback(async () => {
    if (!continueChapter) {
      await hapticError();
      return;
    }
    await addToLibrary({ kind: "reader", chapter: continueChapter });
  }, [addToLibrary, continueChapter]);

  const removeFromLibrary = useCallback(async () => {
    if (openingReaderRef.current || addingRef.current || removingRef.current)
      return;

    if (!localState.libraryEntry) {
      setActionError(strings.sourceManga.actionFailedDetail);
      await hapticError();
      return;
    }
    removingRef.current = true;
    setRemoving(true);
    setActionError(null);
    try {
      await store.removeLibraryItem(localState.libraryEntry.item.libraryItemId);
      emitMobileLibraryDataChanged({ collectionsChanged: true });
      setLocalState((current) => ({
        ...current,
        libraryEntry: null,
      }));
      setCollectionSheetOpen(false);
      setLibraryOptionsOpen(false);
      if (
        getMobileSourceMangaMutationResultAction({ succeeded: true }) ===
        "close-confirmation"
      ) {
        setRemoveConfirmOpen(false);
      }
      await hapticConfirm();
    } catch (error) {
      if (
        getMobileSourceMangaMutationResultAction({ succeeded: false }) ===
        "close-confirmation"
      ) {
        setRemoveConfirmOpen(false);
      }
      setActionError(
        describeMobileErrorDetail(
          error,
          strings.sourceManga.actionFailedDetail,
        ),
      );
      await hapticError();
    } finally {
      removingRef.current = false;
      setRemoving(false);
    }
  }, [localState.libraryEntry, store, strings.sourceManga.actionFailedDetail]);

  // The library title page's ··· editors, on this page's library record.
  const detailActionBusy = adding || removing || openingReader || savingMetadata;
  const librarySources = useMemo(
    () =>
      libraryEntry
        ? sortMobileSourceLinks(libraryEntry.sources, libraryEntry.item.sourceOrder)
        : [],
    [libraryEntry],
  );
  const findInstalledSourceForLink = useCallback(
    (source: LocalSourceLink) =>
      allInstalledSources.data.find((installed) =>
        mobileInstalledSourceMatchesLink(installed, source),
      ),
    [allInstalledSources.data],
  );
  const metadataSourceChoices = useMemo(
    () =>
      librarySources.map((source) => {
        const installedSource = findInstalledSourceForLink(source);
        return {
          id: source.id,
          label:
            installedSource?.name ??
            (source.sourceId.split(".").slice(1).join(".") || source.sourceId),
          detail: source.sourceId,
          icon: installedSource?.icon,
          installedSource,
        };
      }),
    [findInstalledSourceForLink, librarySources],
  );
  const fetchMetadataFromSource = useCallback(
    async (choiceId: string) => {
      const sourceLink = librarySources.find((source) => source.id === choiceId);
      const installedSource = sourceLink
        ? findInstalledSourceForLink(sourceLink)
        : undefined;
      if (!sourceLink || !installedSource) {
        throw new Error(strings.mangaDetail.sourcePackageUnavailable);
      }
      const refreshed = await withMobileSourceOperationTimeout(
        refreshMobileSourceMetadata(installedSource, sourceLink.sourceMangaId, {
          getSourceSettings: async (_sourceKey, sourceRecord) => {
            const normalized = normalizeInstalledSource(sourceRecord);
            const runtimeSourceKey = makeMobileRuntimeSourceKey(normalized);
            const saved = await loadMobileSourceSettingsByKeys(store, [
              runtimeSourceKey,
              ...getMobileInstalledSourceSettingsKeys(sourceRecord),
            ]);
            return mergeSourceSettingValues(
              sourceRecord.packageMetadata?.settings ?? [],
              saved?.values,
            );
          },
          onSourcePackageHydrated: saveSourcePackageHydration,
        }),
        { message: strings.sourceBrowse.sourceOperationTimedOut },
      );
      if (refreshed.status === "blocked") {
        throw new Error(refreshed.detail);
      }
      return refreshed.metadata;
    },
    [
      findInstalledSourceForLink,
      librarySources,
      saveSourcePackageHydration,
      store,
      strings.mangaDetail.sourcePackageUnavailable,
      strings.sourceBrowse.sourceOperationTimedOut,
    ],
  );
  const saveMetadata = async (form: MobileMetadataFormValues) => {
    const entry = localState.libraryEntry;
    if (
      !entry ||
      savingMetadataRef.current ||
      openingReaderRef.current ||
      addingRef.current ||
      removingRef.current
    ) {
      return;
    }
    savingMetadataRef.current = true;
    setSavingMetadata(true);
    setActionError(null);
    try {
      const updated = buildMobileMetadataEditedItem(
        entry,
        form,
        nextSyncTimestamp(entry.item.updatedAt),
      );
      await store.saveLibraryItem(updated);
      emitMobileDataChanged("library");
      setLocalState((current) =>
        current.libraryEntry?.item.libraryItemId === updated.libraryItemId
          ? { ...current, libraryEntry: { ...current.libraryEntry, item: updated } }
          : current,
      );
      if (
        getMobileMetadataEditorSaveResultAction({ saved: true }) ===
        "close-sheet"
      ) {
        setMetadataEditorOpen(false);
      }
      await hapticConfirm();
    } catch (error) {
      if (
        getMobileMetadataEditorSaveResultAction({ saved: false }) ===
        "close-sheet"
      ) {
        setMetadataEditorOpen(false);
      }
      setActionError(
        describeMobileErrorDetail(error, strings.mangaDetail.actionFailedDetail),
      );
      await hapticError();
    } finally {
      savingMetadataRef.current = false;
      setSavingMetadata(false);
    }
  };
  const openCollectionMembership = () => {
    const entry = localState.libraryEntry;
    if (detailActionBusy || !entry) return;
    setActionError(null);
    setCollectionSheetPresentation({ libraryItemId: entry.item.libraryItemId, title });
    setCollectionSheetOpen(true);
  };
  const openMetadataEditor = () => {
    if (detailActionBusy || !localState.libraryEntry) return;
    setActionError(null);
    setMetadataEditorPresentation(localState.libraryEntry);
    setMetadataEditorOpen(true);
  };
  const openSourceManager = () => {
    if (detailActionBusy || !localState.libraryEntry) return;
    setActionError(null);
    setSourceManagerPresentation(localState.libraryEntry);
    setSourceManagerOpen(true);
  };
  const confirmRemoveFromLibrary = () => {
    if (detailActionBusy || !localState.libraryEntry) return;
    setActionError(null);
    setRemoveConfirmOpen(true);
  };
  // The library title page's ··· menu: the same items in the same order,
  // those that need the library record disabled until the title is in it.
  const nativeHeaderActions: NemuNativeHeaderAction[] = [
    {
      icon: "rectangle.stack.badge.plus",
      label: strings.designExplore.menuAddToCollection,
      disabled: !inLibrary || detailActionBusy,
      onPress: openCollectionMembership,
    },
    {
      icon: "checkmark.circle",
      label: strings.designExplore.menuMarkFinished,
      disabled: !inLibrary || detailActionBusy,
      onPress: () => void markChaptersRead({ kind: "all" }),
    },
    {
      icon: "circle",
      label: strings.designExplore.menuMarkUnread,
      disabled: !inLibrary || !hasChapterReading || detailActionBusy,
      onPress: () => void markChaptersUnread({ kind: "all" }),
    },
    ...(workUrl
      ? [
          {
            icon: "square.and.arrow.up" as const,
            label: strings.designExplore.menuShare,
            onPress: () => void shareLink(workUrl),
          },
          {
            icon: "link" as const,
            label: strings.designExplore.menuCopyLink,
            onPress: () => void copyLink(workUrl),
          },
        ]
      : []),
    {
      icon: "pencil",
      label: strings.mangaDetail.editMetadata,
      disabled: !inLibrary || detailActionBusy,
      onPress: openMetadataEditor,
    },
    {
      icon: "square.stack.3d.up",
      label: strings.mangaDetail.manageSources,
      hint: strings.mangaDetail.manageSourcesHint,
      disabled: !inLibrary || detailActionBusy,
      onPress: openSourceManager,
    },
    {
      icon: "trash",
      label: strings.mangaDetail.removeFromLibrary,
      hint: strings.mangaDetail.removeFromLibraryHint,
      disabled: !inLibrary || detailActionBusy,
      onPress: confirmRemoveFromLibrary,
    },
  ];
  // Beside the Duo's inner rail, Add to Collection and Share stand as their
  // own buttons above the ··· menu, as on the library title page.
  const barActions = splitMobileExploreDetailBarActions(
    nativeHeaderActions,
    mobileExploreDetailRailHasButtons(adaptiveLayout),
  );

  const retrySourceMangaDetails = () => {
    if (retryDataGuardRef.current) return;
    retryDataGuardRef.current = true;
    setRetryingData(true);
    setRetryRun((current) => current + 1);
  };
  const [refreshingDetails, setRefreshingDetails] = useState(false);
  const pullRefreshGuardRef = useRef(false);
  // Pull-to-refresh always bypasses the detail-cache staleness check and
  // forces a network fetch. Cached content stays on screen the whole time:
  // success silently refreshes it, failure swaps in the standard retryable
  // inline notice instead of an error screen.
  const pullRefreshSourceMangaDetails = useCallback(async () => {
    const installedSource = localState.installedSource;
    if (!installedSource || pullRefreshGuardRef.current) return;
    pullRefreshGuardRef.current = true;
    setRefreshingDetails(true);
    try {
      const refreshed = await fetchSourceDetails(installedSource);
      if (refreshed.status === "blocked") {
        const blocked = getMobileSourceErrorPresentation(
          refreshed.detail,
          strings,
        );
        setDetailState((current) =>
          current.status === "ready"
            ? {
                ...current,
                staleError: {
                  title: blocked.title,
                  detail: blocked.detail,
                  error: false,
                  recoveryAction: getMobileSourceErrorRecoveryAction(
                    blocked,
                    strings,
                  ),
                },
              }
            : current,
        );
        return;
      }
      const nextEntry = await applyDetailsRefreshToLibrary(
        installedSource,
        localState.libraryEntry,
        refreshed,
      );
      persistFetchedDetails(refreshed);
      setLocalState((current) => ({
        ...current,
        libraryEntry: nextEntry,
      }));
      setDetailState((current) =>
        current.status === "ready"
          ? {
              ...current,
              refresh: refreshed,
              metadata: refreshed.metadata,
              chapters: refreshed.chapters,
              detail: loadedChapterCountText(refreshed.chapters.length, strings),
              cachedFetchedAt: undefined,
              staleError: undefined,
            }
          : current,
      );
    } catch (error) {
      const presentation = getMobileSourceErrorPresentation(error, strings);
      setDetailState((current) =>
        current.status === "ready"
          ? {
              ...current,
              staleError: {
                title: presentation.title,
                detail: presentation.detail,
                error: true,
                recoveryAction: getMobileSourceErrorRecoveryAction(
                  presentation,
                  strings,
                ),
              },
            }
          : current,
      );
      cloudflareSheetRef.current?.reportError(error, {
        sourceKey: makeMobileRuntimeSourceKey(
          normalizeInstalledSource(installedSource),
        ),
        userAgent: readMobileCloudflareUserAgent(error),
      });
      await hapticError();
    } finally {
      pullRefreshGuardRef.current = false;
      setRefreshingDetails(false);
    }
  }, [
    applyDetailsRefreshToLibrary,
    fetchSourceDetails,
    localState.installedSource,
    localState.libraryEntry,
    persistFetchedDetails,
    strings,
  ]);
  const cloudflareSheet = useNemuAgentSheet({
    onSuccess: retrySourceMangaDetails,
  });
  cloudflareSheetRef.current = cloudflareSheet;
  // New design: the bar says nothing while the title page's own title is on
  // screen; once that title has scrolled under the bar the manga's title and
  // a small cover fade in. In two panes the info pane's scroll decides (the
  // chapters scrolling beside it never does), so the source's name never
  // sits over the "Chapters" heading.
  const [heroInPane, setHeroInPane] = useState(false);
  const [heroTitleBottom, setHeroTitleBottom] = useState<number | null>(null);
  const [heroTitleAway, setHeroTitleAway] = useState(false);
  const barTitleShown = useSharedValue(0);
  const heroTitleThreshold = heroTitleBottom ?? Number.POSITIVE_INFINITY;
  const followTitleScroll = useCallback(
    (y: number) => {
      setHeroTitleAway((current) => {
        const past = getMobileExploreBarTitleShown(current, y, heroTitleThreshold);
        if (past !== current) barTitleShown.value = withTiming(past ? 1 : 0, { duration: MOBILE_EXPLORE_BAR_TITLE_FADE_MS });
        return past;
      });
    },
    [barTitleShown, heroTitleThreshold],
  );
  const onListScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentInset } = event.nativeEvent;
      if (!heroInPane) followTitleScroll(contentOffset.y + (contentInset?.top ?? 0));
    },
    [followTitleScroll, heroInPane],
  );
  const onPaneScroll = useCallback(
    (offsetFromHeroTop: number) => {
      if (heroInPane) followTitleScroll(offsetFromHeroTop);
    },
    [followTitleScroll, heroInPane],
  );
  // Unfolding moves a scrolled hero back into a pane, at its top: the bar's title
  // would otherwise stay over the chapters until the pane next scrolled.
  useEffect(() => {
    if (heroInPane) followTitleScroll(0);
  }, [followTitleScroll, heroInPane]);
  const renderBarTitle = useCallback(
    () => (
      <MobileExploreBarTitle
        title={title}
        cover={coverImage.source ?? null}
        // Centred between Back and the ··· menu, as on the library title page.
        trailingItems={barActions.buttons.length + 2}
        centred
        shown={barTitleShown}
        hidden={!heroTitleAway}
      />
    ),
    [barActions.buttons.length, barTitleShown, coverImage.source, heroTitleAway, title],
  );
  const nativeHeaderOptions = mobileDesignExploreFlag
    ? { ...createNemuNativeScreenOptions(tokens, sourceName), headerTitle: renderBarTitle }
    : createNemuNativeScreenOptions(tokens, sourceName);
  const navigateBack = useCallback(() => {
    const action = getMobileSourceMangaBackAction({
      canGoBack: router.canGoBack(),
      registryId: routeRef.registryId,
      sourceId: routeRef.sourceId,
    });
    if (action.type === "back") {
      router.back();
      return;
    }
    router.replace(action.href);
  }, [routeRef.registryId, routeRef.sourceId]);
  // Selection mode puts its Cancel where Back is.
  const nativeBackToolbar = selectedChapterIds ? null : (
    <Stack.Toolbar placement="left">
      {renderNemuNativeToolbarButtons([
        {
          icon: "chevron.left",
          label: strings.common.back,
          onPress: navigateBack,
        },
      ])}
    </Stack.Toolbar>
  );
  const nativeMenuToolbar = !mobileDesignExploreFlag ? (
    downloads.manga ? (
      <Stack.Toolbar placement="right">
        {renderNemuNativeToolbarButtons([
          {
            icon: "square.and.arrow.down",
            label: strings.downloads.menu,
            disabled: readerActionBusy || chapters.length === 0,
            onPress: () => setDownloadSheet({ chapter: null }),
          },
        ])}
      </Stack.Toolbar>
    ) : null
  ) : selectedChapterIds ? (
    renderMobileDownloadSelectionToolbars(downloads, strings)
  ) : (
    <Stack.Toolbar placement="right">
      {renderNemuNativeToolbarButtons(barActions.buttons)}
      {renderMobileDownloadBarMenu(downloads, strings, readerActionBusy || chapters.length === 0)}
      {renderExploreDetailBarMenu(barActions.menu, strings.designExplore.moreActions)}
    </Stack.Toolbar>
  );

  if (showLoadError) {
    return (
      <>
        <Stack.Screen options={nativeHeaderOptions} />
        {nativeBackToolbar}
        <PageScaffold nativeHeader>
          <EmptyLibrary
            title={strings.sourceManga.sourceDetailsUnavailable}
            description={detailState.detail}
            actionLabel={strings.common.retry}
            actionDisabled={retryingData}
            actionLoading={retryingData}
            onActionPress={retrySourceMangaDetails}
          />
        </PageScaffold>
      </>
    );
  }

  if (showSkeleton) {
    return (
      <>
        <Stack.Screen options={nativeHeaderOptions} />
        {nativeBackToolbar}
        {nativeMenuToolbar}
        {/* Laid out by the loaded page's split layout, so its panes hand off in place. */}
        <MobileMangaPageSkeleton
          accessibilityLabel={strings.sourceManga.loadingDetails}
          actionsPlacement="copy"
          tabStrip={false}
        />
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={nativeHeaderOptions} />
      {nativeBackToolbar}
      {nativeMenuToolbar}
      {collectionSheetPresentation ? (
        <MobileCollectionMembershipSheet
          visible={collectionSheetOpen}
          libraryItemId={collectionSheetPresentation.libraryItemId}
          title={collectionSheetPresentation.title}
          onClose={() => setCollectionSheetOpen(false)}
          onDismiss={() => setCollectionSheetPresentation(null)}
        />
      ) : null}
      {metadataEditorPresentation ? (
        <MobileMetadataEditorSheet
          visible={metadataEditorOpen}
          entry={
            libraryEntry?.item.libraryItemId ===
            metadataEditorPresentation.item.libraryItemId
              ? libraryEntry
              : metadataEditorPresentation
          }
          saving={savingMetadata}
          coverSource={libraryCoverSources?.[0] ?? null}
          sourceChoices={metadataSourceChoices}
          onClose={() => setMetadataEditorOpen(false)}
          onDismiss={() => setMetadataEditorPresentation(null)}
          onFetchFromSource={fetchMetadataFromSource}
          onSave={saveMetadata}
        />
      ) : null}
      {sourceManagerPresentation ? (
        <MobileSourceManagerSheet
          visible={sourceManagerOpen}
          entry={
            libraryEntry?.item.libraryItemId ===
            sourceManagerPresentation.item.libraryItemId
              ? libraryEntry
              : sourceManagerPresentation
          }
          selectedSourceId={librarySource?.id ?? null}
          onClose={() => setSourceManagerOpen(false)}
          onDismiss={() => setSourceManagerPresentation(null)}
          // This page shows one source's chapters: there is no tab to switch.
          onSelectSource={() => undefined}
          onEntryChange={(nextEntry) => {
            setSourceManagerPresentation(nextEntry);
            setLocalState((current) => ({ ...current, libraryEntry: nextEntry }));
          }}
        />
      ) : null}
      <MobileConfirmationSheet
        visible={removeConfirmOpen}
        title={strings.sourceManga.removeTitle}
        description={
          // Design-explore names the title in the sheet's header; the line
          // under it says what is kept instead of repeating the name.
          mobileDesignExploreFlag
            ? strings.mangaDetail.removeDescription
            : formatMobileString(strings.sourceManga.removeDescription, {
                name: title,
              })
        }
        subject={title}
        iconName="trash-outline"
        cancelLabel={strings.common.cancel}
        confirmLabel={strings.common.remove}
        confirmAccessibilityLabel={strings.sourceManga.removeFromLibrary}
        loading={removing}
        destructive
        onCancel={() => setRemoveConfirmOpen(false)}
        onConfirm={() => {
          void removeFromLibrary();
        }}
      >
        {actionError ? (
          <MobileInlineErrorBanner
            title={strings.sourceManga.actionFailed}
            detail={actionError}
            dismissLabel={strings.common.clear}
            onDismiss={() => setActionError(null)}
          />
        ) : null}
      </MobileConfirmationSheet>
      {!mobileDesignExploreFlag ? (
        <MobileMangaDownloadSheet
          target={downloadSheet}
          downloads={downloads}
          strings={strings}
          title={title}
          cover={coverImage.source}
          onClose={closeDownloadSheet}
        />
      ) : null}
      <MobileLibraryOptionsSheet
        visible={libraryOptionsOpen}
        mode={libraryOptionsPresentationMode}
        strings={strings}
        busy={libraryActionBusy}
        adding={adding}
        canAddAndRead={Boolean(continueChapter)}
        error={actionError}
        onClearError={() => setActionError(null)}
        onClose={() => setLibraryOptionsOpen(false)}
        onDismiss={handleLibraryOptionsClosed}
        onAdd={() => {
          void addToLibrary();
        }}
        onAddAndRead={() => {
          void addToLibraryAndRead();
        }}
        onManageCollections={() => {
          closeLibraryOptionsTo("collections");
        }}
        onRemove={() => {
          closeLibraryOptionsTo("remove-confirm");
        }}
      />

      <MobileMangaDetailSplitLayout
        nativeHeader
        tabStrip={false}
        data={chapterRows}
        keyExtractor={mobileChapterRowKeyExtractor}
        initialNumToRender={MOBILE_CHAPTER_LIST_PERFORMANCE.initialNumToRender}
        onRefresh={() => {
          void pullRefreshSourceMangaDetails();
        }}
        refreshDisabled={!localState.installedSource}
        refreshLabel={strings.sourceBrowse.refreshSource}
        refreshing={refreshingDetails}
        maxToRenderPerBatch={
          MOBILE_CHAPTER_LIST_PERFORMANCE.maxToRenderPerBatch
        }
        windowSize={MOBILE_CHAPTER_LIST_PERFORMANCE.windowSize}
        removeClippedSubviews={Platform.OS === "android"}
        onScroll={mobileDesignExploreFlag ? onListScroll : undefined}
        onScrollEndDrag={mobileDesignExploreFlag ? onListScroll : undefined}
        onMomentumScrollEnd={mobileDesignExploreFlag ? onListScroll : undefined}
        scrollEventThrottle={mobileDesignExploreFlag ? 64 : undefined}
        onLeadingScroll={mobileDesignExploreFlag ? onPaneScroll : undefined}
        renderItem={mobileDesignExploreFlag ? renderExploreChapterRow : renderChapterRow}
        listRef={mobileDesignExploreFlag ? chapterListRef : undefined}
        onScrollToIndexFailed={mobileDesignExploreFlag ? onChapterScrollToIndexFailed : undefined}
        rowLayoutKind={mobileDesignExploreFlag ? chapterRowLayoutKind : undefined}
        leading={
          <>
            <MobileMangaDetailSurface
              readerZoomId={mobileDesignExploreFlag ? `source:${routeRef.sourceId}:${mangaId}` : null}
              pending={detailState.status === "loading"}
              onHeroPaneChange={setHeroInPane}
              onHeroTitleBottom={setHeroTitleBottom}
              infoTitle={sourceName}
              infoLatest={chapters[0] ? formatMobileExploreChapterLabel(chapters[0], strings) : null}
              infoLanguages={detailLanguageNames}
              infoLicense={getMobileDetailSourceLicense(localState.installedSource)}
              infoAdded={inLibrary ? formatMobileDetailDate(localState.libraryEntry?.item.createdAt, appLanguage) : null}
              infoLastRead={formatMobileDetailDate(localState.mangaProgress?.lastReadAt, appLanguage)}
              title={title}
              authors={metadata?.authors}
              coverSource={coverImage.source}
              onCoverError={coverImage.onCoverError}
              onCoverLoad={coverImage.onCoverLoad}
              status={metadata?.status}
              strings={strings}
              badges={[
                ...(librarySource && sourceHasUpdate(librarySource)
                  ? [
                      {
                        key: "updated",
                        label: strings.sourceManga.updated,
                        tone: "primary" as const,
                      },
                    ]
                  : []),
              ]}
              primaryAction={
                showReaderAction
                  ? {
                      label: continueActionLabel,
                      compactLabel: isContinuation && !continueTarget.caughtUp ? strings.sourceManga.continueReading : undefined,
                      accessibilityLabel: continueActionLabel,
                      accessibilityHint: strings.sourceManga.readActionHint,
                      available: continueActionAvailable,
                      disabled: !canOpenContinueChapter,
                      iconName: isContinuation
                        ? "play-forward-outline"
                        : "play-outline",
                      // Caught up: the finished chapter opens at its last page, never page 1.
                      onPress: () => openReader(continueChapter, mobileContinueReaderPage(continueTarget)),
                    }
                  : null
              }
              secondaryActions={[
                {
                  key: "library",
                  accessibilityLabel: inLibrary
                    ? strings.sourceManga.libraryOptionsTitle
                    : strings.sourceManga.addToLibrary,
                  accessibilityHint: inLibrary
                    ? strings.sourceManga.libraryOptionsDescription
                    : strings.sourceManga.addToLibraryHint,
                  busy: libraryActionBusy,
                  disabled: libraryActionDisabled,
                  iconName: inLibrary ? "bookmark-outline" : "add-outline",
                  color: inLibrary ? tokens.mutedForeground : tokens.primary,
                  onPress: openLibraryOptions,
                },
              ]}
              actionsPlacement="copy"
              tags={metadata?.tags}
              description={metadata?.description}
            />

            {actionError ? (
              <MobileInlineErrorBanner
                title={strings.sourceManga.actionFailed}
                detail={actionError}
                dismissLabel={strings.common.clear}
                onDismiss={() => setActionError(null)}
              />
            ) : null}

            {detailState.status === "blocked" ||
            detailState.status === "error" ? (
              <MobileSourceErrorNotice
                title={detailState.title}
                detail={detailState.detail}
                error={detailState.status === "error"}
                actionLabel={detailState.recoveryAction?.label}
                onActionPress={() => {
                  if (!detailState.recoveryAction) return;
                  router.navigate(
                    getMobileSourceErrorRecoveryHref(
                      detailState.recoveryAction,
                    ),
                  );
                }}
              />
            ) : detailState.status === "ready" && detailState.staleError ? (
              <MobileSourceErrorNotice
                title={detailState.staleError.title}
                detail={detailState.staleError.detail}
                error={detailState.staleError.error}
                actionLabel={detailState.staleError.recoveryAction?.label}
                onActionPress={() => {
                  const action = detailState.staleError?.recoveryAction;
                  if (!action) return;
                  router.navigate(getMobileSourceErrorRecoveryHref(action));
                }}
              />
            ) : null}

          </>
        }
        chapterHeader={
          <MobileMangaChapterSectionHeader
            title={strings.sourceManga.chapters}
            loading={detailState.status === "loading"}
            hasChapters={visibleChapters.length > 0}
              // The new design: flat placeholder rows where the list will be.
              loadingPlaceholder={
                mobileDesignExploreFlag ? (
                  <MobileChapterGridSkeleton accessibilityLabel={detailState.detail} />
                ) : undefined
              }
              alignedControl={mobileDesignExploreFlag}
              sortAction={
                chapters.length > 0 ? (
                  mobileDesignExploreFlag ? (
                    <MobileExploreChapterMenu
                      sourceName={sourceName}
                      fallbackCount={chapters.length}
                      appLanguage={appLanguage}
                      languages={chapterLanguages}
                      preference={effectiveChapterListPreference}
                      strings={strings}
                      unreadCount={unreadChapterCount}
                      onChange={changeChapterListPreference}
                      jump={upNextChapterIndex !== null ? { label: formatMobileExploreChapterLabel(visibleChapters[upNextChapterIndex]!, strings), onPress: jumpToUpNext } : null}
                    />
                  ) : (
                    <MobileMangaChapterSortAction
                      preference={effectiveChapterListPreference}
                      strings={strings}
                      onChange={changeChapterListPreference}
                    />
                  )
                ) : null
              }
              toolbar={
                chapters.length > 0 && !mobileDesignExploreFlag ? (
                  <MobileMangaChapterToolbar
                    appLanguage={appLanguage}
                    languages={chapterLanguages}
                    preference={effectiveChapterListPreference}
                    strings={strings}
                    unreadCount={unreadChapterCount}
                    onChange={changeChapterListPreference}
                  />
                ) : null
              }
            emptyTitle={
              detailState.status === "loading"
                ? detailState.detail
                : strings.sourceManga.noChapters
            }
          />
        }
      />
      <MobileNemuAgentSheet
        visible={cloudflareSheet.visible}
        status={cloudflareSheet.status}
        url={cloudflareSheet.url}
        failureReason={cloudflareSheet.failureReason}
        interactive={cloudflareSheet.interactive}
        failedAt={cloudflareSheet.failedAt}
        onVerify={cloudflareSheet.verify}
        onDismiss={cloudflareSheet.dismiss}
      />
    </>
  );
}
