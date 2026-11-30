import {
  resolveMobileReaderPageSpacing,
  type MobileReaderPageSpacing,
  type MobileReaderTitleSpacing,
} from "@/lib/mobileReaderPageSpacing";
import { mobileProfilePreferenceCarry } from "@/lib/mobileProfilePreferences";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { syncMobileJapaneseLearningEnginePreference } from "@/lib/mobileJapaneseLearningEngineSettings";
import {
  addNetworkStateListener,
  getNetworkStateAsync,
} from "expo-network";
import { AppState, Platform } from "react-native";
import { followMobileSupersedingReload } from "./mobileReloadHandover";
import {
  classifyMobileNetworkState,
  shouldRetryAfterMobileConnectivityChange,
  type MobileConnectivityStatus,
} from "@/lib/mobileConnectivity";
import {
  keepMapOfSetsIfUnchanged,
  keepReferenceIfUnchanged,
  stabilizeListReferences,
} from "@/lib/mobileStableData";
import NemuAidokuModule from "../../modules/nemu-aidoku/src/NemuAidokuModule";
import type { NemuNetworkAccessState } from "../../modules/nemu-aidoku/src/NemuAidoku.types";
import { useMobileDataStore } from "./mobileDataContext";
import {
  applyMangaProgressPatch,
  mangaProgressWriteCursor,
  mangaProgressWritesSince,
} from "./mangaProgressChangeLog";
import type {
  AppLanguage,
  InstalledSource,
  LibraryEntry,
  LocalChapterProgress,
  LocalCollection,
  LocalLibraryItem,
  LocalMangaProgress,
  MetadataLanguagePreference,
  PagePairingMode,
  ReadingModeSetting,
  SourcePackageSetting,
} from "./schema";
import { getMobileReadingModeSetting } from "@/lib/mobileReaderTitleReadingMode";
import { LOCAL_ARCHIVE_REGISTRY_ID } from "@/lib/localArchives/policy";
import {
  mobileLibraryChapterKey,
  type MobileLibraryChapterRef,
  type MobileLibraryCompletedChapters,
} from "@/lib/mobileLibraryPresentation";
import type { MobileDataStore } from "./storeTypes";
import {
  fetchAllAidokuRegistrySources,
  makeSourceKey,
  type AidokuRegistryFetchResult,
  type MobileRegistrySource,
} from "@/sources/aidokuRegistry";
import { getNemuRecommendedDirectoryFallbackSources } from "@/sources/nemuRecommendedDirectory";
import { NEMU_RECOMMENDED_REGISTRY_ID } from "@nemu/core/sources";
import {
  enabledSourceDirectories,
  isMobileSourceAutoUpdateEnabled,
  loadMobileSourceDirectories,
  refreshMobileSourceDirectoryNames,
} from "./mobileSourceDirectories";
import {
  loadCachedRegistryIndex,
  loadCachedRegistryIndexSnapshot,
  saveCachedRegistryIndex,
} from "@/sources/mobileRegistryIndexCache";
import {
  createMobileRegistryCatalogScheduler,
  MOBILE_REGISTRY_CATALOG_FRESHNESS_MS,
} from "./mobileRegistryCatalogScheduler";
import {
  cacheSourcePackage,
  clearCachedSourcePackage,
  clearCachedSourcePackages,
} from "@/sources/sourcePackageCache";
import { runMobileCacheClearSteps } from "./mobileCacheClear";
import { getSourcePackageKind } from "@/sources/sourcePackageCacheTypes";
import {
  makeMobileRuntimeSourceKey,
  normalizeInstalledSource,
  resolveMobileSourcePackageCacheKey,
} from "@/sources/mobileSourceRuntime";
import { defaultMobileSourceSessionCache } from "@/sources/mobileSourceExecutorCache";
import { registerMobileSourceProfileTransitionHandler } from "@/sources/mobileSourceProfileScope";
import {
  clearMobileAidokuSandboxDataForProfile,
  clearMobileAidokuSandboxDataForSource,
} from "@/sources/mobileAidokuSandboxData";
import { clearMobileSourceImageRequestCache } from "@/sources/mobileSourceImages";
import { getMobileInstalledSourceSettingsKeys } from "@/lib/mobileInstalledSourceKeys";
import { clearMobileImageCache } from "@/lib/mobileImageCache";
import { clearMobileReaderPageListCache } from "@/sources/mobileReaderPageListCache";
import { clearMobileSourceListingCache } from "@/lib/mobileSourceListingCache";
import {
  clearMobileSourceDetailCache,
  clearMobileSourceDetailCacheForSource,
} from "@/lib/mobileSourceDetailCache";
import { clearMobileJapaneseLearningTtsCache } from "@/lib/mobileJapaneseLearningTts";
import { clearMobileDualReaderDhashCache } from "@/lib/mobileDualReaderDhashCache";
import { findMobileInstalledSourceForRegistrySource } from "@/lib/mobileBrowseSources";
import {
  buildCollectionMembership,
  buildRenamedCollection,
  sortCollections,
} from "@/lib/mobileCollections";
import {
  clampReaderScrollWidthPct,
  DEFAULT_READER_PAGE_PAIRING_MODE,
  DEFAULT_READER_PROCESS_PAGE_IMAGES,
  DEFAULT_READER_SCROLL_WIDTH_PCT,
  DEFAULT_READER_TWO_PAGE_MODE,
  normalizeReaderPagePairingMode,
  normalizeReaderProcessPageImages,
  normalizeReaderTwoPageMode,
} from "@/lib/mobileReaderSettings";
import { useMobileLanguageContext } from "./mobileLanguageState";
import { findMobileSourceUpdates } from "@/lib/mobileSourceUpdates";
import {
  findMobileCatalogEntryForInstalledSource,
  findMobileSourceCatalogRepairs,
  mobileInstalledSourceNeedsCatalogRepair,
} from "@/lib/mobileInstalledSourceCatalogRepair";
import {
  markMobilePerformance,
  measureMobilePerformance,
  runAfterMobileInteractions,
} from "@/lib/mobilePerformance";
import {
  getMobileReaderPluginStates,
  setMobileReaderPluginEnabled,
  setMobileReaderPluginValue,
  resetMobileReaderPluginValues,
  type MobileReaderPluginId,
  type MobileReaderPluginState,
} from "@/lib/mobileReaderPlugins";
import { getMobileStrings } from "@/lib/mobileI18n";
import { sanitizeMobileErrorDiagnostic } from "@/lib/mobileSourceErrors";
import { unregisterMobileBackgroundSyncAsync } from "@/sync/mobileBackgroundSync";
import { signOutAndUnregisterMobileBackgroundSync } from "@/sync/mobileBackgroundSyncLifecycle";
import { MobileSourceOperationTimeoutError } from "@/sources/mobileSourceOperationTimeout";
import {
  applyMobileSourceSettingsPatch,
  loadMobileSourceSettingsByKeys,
  mergeSourceSettingValues,
  normalizeMobileSourceSettingsKeys,
} from "@/lib/mobileSourceSettings";
import { removeMobileSourceAfterSettingsCleanup } from "@/lib/mobileSourceUninstall";
import { setMobileInstalledSourceDisabled } from "./mobileSourceEnablement";
import {
  emitMobileDataChanged,
  emitMobileSettingsDataChanged,
  useMobileDataRevision,
} from "./mobileDataEvents";
import {
  isMobileSourceSettingsLoadPending,
  makeMobileSourceSettingsLoadSignature,
} from "./mobileSourceSettingsLoad";
import {
  clearMobileCloudData,
  mobileIsAuthenticatedRef,
  runWithMobileSyncSuspended,
} from "@/sync/mobileSyncRuntime";
import { mobileAuthClient } from "@/sync/mobileAuthClient";
import {
  getMobileDataProfileSnapshot,
  MOBILE_LOCAL_FULL_RESET_PROFILE_ID,
} from "./mobileDataProfile";
import {
  MOBILE_LOCAL_DATA_CLEANUP_UNAVAILABLE,
  prepareMobileDataProfileCleanupBeforeSignOut,
  removeMobileDataProfileAfterSignOut,
} from "./mobileDataProfileCleanup";
import { clearAllMobileDeviceData } from "./mobileDeviceDataClear";
import {
  assertMobileSourceInstallActive,
  persistMobileRegistrySourceInstall,
} from "./mobileSourceInstallPersistence";
import { nextSyncTimestamp } from "@nemu/core";

type LoadState<T> = {
  data: T;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
};

const EMPTY_SOURCE_SETTINGS_KEYS: Array<string | null | undefined> = [];

export type MobileDataClearMode = "cache" | "all";

export type MobileSourceUpdateNotice = {
  id: number;
  names: string[];
};

function errorMessage(error: unknown): string {
  // Hook errors are rendered by several top-level screens as optional
  // diagnostics beneath localized recovery copy. Normalize them once so a
  // native/store exception cannot leak credentials through any of those paths.
  return sanitizeMobileErrorDiagnostic(error) ?? "Error";
}

function ignoreReloadError(reload: () => Promise<void>) {
  void reload().catch(() => undefined);
}

function makeLocalId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

async function saveMobileRegistrySourceInstall(
  store: MobileDataStore,
  source: MobileRegistrySource,
  options: { signal?: AbortSignal; updateOnly?: boolean } = {},
): Promise<boolean> {
  const key = makeSourceKey(source.registryId, source.id);
  const isAccountMutationBlocked = () =>
    Boolean(getMobileDataProfileSnapshot().pendingCleanupProfileId);
  assertMobileSourceInstallActive(
    options.signal,
    isAccountMutationBlocked,
  );
  const existing = findMobileInstalledSourceForRegistrySource(
    (await store.getSyncSettings()).installedSources,
    source,
  );
  assertMobileSourceInstallActive(
    options.signal,
    isAccountMutationBlocked,
  );
  const packageResult = await cacheSourcePackage(source, {
    signal: options.signal,
  });
  assertMobileSourceInstallActive(
    options.signal,
    isAccountMutationBlocked,
  );
  const packageKind = getSourcePackageKind(source);
  const packageMetadata =
    packageResult.metadata ?? source.packageMetadata ?? null;
  const installedSource: InstalledSource = {
    id: existing?.id ?? key,
    registryId: source.registryId,
    sourceKind: packageKind === "tachiyomi-extension" ? "tachiyomi" : "aidoku",
    sourceId: packageMetadata?.sourceId ?? source.id,
    name: packageMetadata?.name ?? source.name,
    icon: source.icon,
    languages: packageMetadata?.languages ?? source.languages,
    contentRating: packageMetadata?.contentRating ?? source.contentRating,
    ...(source.contentLicense ? { contentLicense: source.contentLicense } : {}),
    ...(source.hasAuthentication == null
      ? {}
      : { hasAuthentication: source.hasAuthentication }),
    ...(source.hasCloudflare == null
      ? {}
      : { hasCloudflare: source.hasCloudflare }),
    downloadUrl: source.downloadUrl,
    packageUri: packageResult.packageUri,
    packageCacheKey: packageResult.packageCacheKey,
    packageMetadata,
    version: packageMetadata?.version ?? source.version,
    updatedAt: nextSyncTimestamp(existing?.updatedAt),
    removed: false,
    // A reinstall or an update rewrites the whole record; carry the user's
    // disable toggle across so it is not silently dropped. Re-enabling stays
    // an explicit action in Settings › Sources.
    ...(existing?.disabled == null ? {} : { disabled: existing.disabled }),
  };
  const persisted = await persistMobileRegistrySourceInstall({
    store,
    registry:
      packageKind === "tachiyomi-extension"
      ? {
          id: source.registryId,
          name: source.registryName,
          type: "builtin",
        }
      : (await store.getRegistry(source.registryId)) ?? {
          id: source.registryId,
          name: source.registryName,
          type: "url",
          url: "",
        },
    source: installedSource,
    signal: options.signal,
    updateOnly: options.updateOnly,
    expectedInstalledUpdatedAt: existing?.updatedAt,
    isAccountMutationBlocked,
  });
  if (!persisted) return false;
  // A live cached session would keep executing the previous version's WASM —
  // session-cache hits bypass the package loader's version check entirely.
  defaultMobileSourceSessionCache.remove(key);
  if (existing) {
    defaultMobileSourceSessionCache.remove(
      makeMobileRuntimeSourceKey(normalizeInstalledSource(existing)),
    );
  }
  const runtimeSourceId = packageMetadata?.sourceId ?? source.id;
  if (runtimeSourceId !== source.id) {
    defaultMobileSourceSessionCache.remove(
      makeSourceKey(source.registryId, runtimeSourceId),
    );
  }
  return true;
}

const mobileSourceCatalogRepairs = new Map<string, Promise<boolean>>();

/**
 * Installs a catalog entry over an installed record that has no package URL
 * (see `mobileInstalledSourceNeedsCatalogRepair`). Concurrent callers — the
 * registry update pass and an open source screen — share one download.
 */
function repairMobileInstalledSourceFromCatalog(
  store: MobileDataStore,
  source: MobileRegistrySource,
  options: { signal?: AbortSignal } = {},
): Promise<boolean> {
  const key = makeSourceKey(source.registryId, source.id);
  const inFlight = mobileSourceCatalogRepairs.get(key);
  if (inFlight) return inFlight;
  const run = saveMobileRegistrySourceInstall(store, source, {
    signal: options.signal,
    updateOnly: true,
  }).finally(() => {
    mobileSourceCatalogRepairs.delete(key);
  });
  mobileSourceCatalogRepairs.set(key, run);
  return run;
}

export type MobileSourceCatalogRepairState =
  | { status: "idle" }
  | { status: "installing"; entry: MobileRegistrySource | null }
  | { status: "unavailable" }
  | { status: "failed"; entry: MobileRegistrySource | null; detail: string };

/**
 * Installs an installed-but-bare source (a synced record with no package URL)
 * from the registry catalog the first time its screen opens, so the screen can
 * show progress and then the source instead of a blank page.
 */
export function useMobileInstalledSourceCatalogRepair(
  installedSource: InstalledSource | null | undefined,
): MobileSourceCatalogRepairState & { retry: () => void } {
  const store = useMobileDataStore();
  const needsRepair = Boolean(
    installedSource && mobileInstalledSourceNeedsCatalogRepair(installedSource),
  );
  const installedSourceRef = useRef(installedSource);
  useEffect(() => {
    installedSourceRef.current = installedSource;
  }, [installedSource]);
  const repairKey = needsRepair ? (installedSource?.id ?? null) : null;
  const [attempt, setAttempt] = useState(0);
  const runKey = repairKey ? `${repairKey}#${attempt}` : null;
  // Results are keyed by run, so a new source or a retry reads as
  // "installing" until its own run reports — no synchronous reset needed.
  const [result, setResult] = useState<{
    key: string;
    state: MobileSourceCatalogRepairState;
  } | null>(null);

  useEffect(() => {
    const source = installedSourceRef.current;
    if (!runKey || !source) return;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted;
    const report = (state: MobileSourceCatalogRepairState) => {
      if (isCurrent()) setResult({ key: runKey, state });
    };
    void (async () => {
      let entry: MobileRegistrySource | null = null;
      try {
        const cached = await loadCachedRegistryIndex().catch(() => null);
        entry = cached
          ? findMobileCatalogEntryForInstalledSource(source, cached)
          : null;
        if (!entry) {
          const { value: catalog } = await registryCatalogScheduler.fetch(
            (signal) => loadMobileRegistryCatalog(store, signal),
            {
              ttlMs: attempt > 0 ? 0 : MOBILE_REGISTRY_CATALOG_FRESHNESS_MS,
              signal: controller.signal,
            },
          );
          entry = findMobileCatalogEntryForInstalledSource(source, catalog);
        }
        if (!entry) {
          report({ status: "unavailable" });
          return;
        }
        report({ status: "installing", entry });
        await repairMobileInstalledSourceFromCatalog(store, entry, {
          signal: controller.signal,
        });
        if (!isCurrent()) return;
        // Whether this call or a concurrent pass wrote the record, reload it:
        // the screen leaves this state once the record has a package URL.
        emitMobileDataChanged("sources");
        const refreshed = (await store.getInstalledSources()).find(
          (item) => item.id === source.id,
        );
        if (refreshed && mobileInstalledSourceNeedsCatalogRepair(refreshed)) {
          report({
            status: "failed",
            entry,
            detail: "The source record was not updated.",
          });
        }
      } catch (nextError) {
        if (isMobileSourceInstallCancellation(nextError)) return;
        report({ status: "failed", entry, detail: errorMessage(nextError) });
      }
    })();
    return () => controller.abort();
  }, [attempt, runKey, store]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  if (!runKey) return { status: "idle", retry };
  if (result?.key === runKey) return { ...result.state, retry };
  return { status: "installing", entry: null, retry };
}

export function useLibraryEntries(): LoadState<LibraryEntry[]> {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["library"]);
  const [data, setData] = useState<LibraryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setError(null);
      const entries = await store.getLibraryEntries();
      // Library emits fire for single-item changes; keep sibling entry
      // references so grid cards and detail memos only recompute for the
      // entry that actually changed.
      setData(
        (current) =>
          stabilizeListReferences(
            current,
            entries,
            (entry) => entry.item.libraryItemId,
          ) as LibraryEntry[],
      );
    } catch (nextError) {
      setError(errorMessage(nextError));
      throw nextError;
    } finally {
      setLoading(false);
    }
  }, [store]);

  useEffect(() => {
    ignoreReloadError(reload);
  }, [reload, revision]);

  return { data, loading, error, reload };
}

export function useMangaProgress(): LoadState<LocalMangaProgress[]> {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["progress"]);
  const [data, setData] = useState<LocalMangaProgress[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // `null` means "never read this store", which forces the first full scan.
  const writeCursorRef = useRef<number | null>(null);

  const reload = useCallback(async () => {
    try {
      setError(null);
      // Capture the cursor before the read so a write that lands during it is
      // replayed by the next delta instead of being silently skipped.
      const cursor = mangaProgressWriteCursor();
      const progress = await store.getMangaProgress();
      writeCursorRef.current = cursor;
      setData(
        (current) =>
          stabilizeListReferences(
            current,
            progress,
            (item) => item.id,
          ) as LocalMangaProgress[],
      );
    } catch (nextError) {
      setError(errorMessage(nextError));
      throw nextError;
    } finally {
      setLoading(false);
    }
  }, [store]);

  /**
   * Persisting a page turn emits `"progress"` about twice a second while
   * reading, and this hook stays mounted behind the Library tab. Re-reading and
   * re-parsing every stored manga row on each of those events costs more the
   * longer the user's history is, so re-read only the rows the stores recorded
   * as written and fall back to the full scan when the delta is unknown.
   */
  const refresh = useCallback(async () => {
    const cursor = writeCursorRef.current;
    const delta =
      cursor === null ? null : mangaProgressWritesSince(cursor);
    if (!delta) {
      await reload();
      return;
    }
    if (delta.ids.length === 0) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const rows = await Promise.all(
        delta.ids.map((id) => store.getMangaProgressById(id)),
      );
      writeCursorRef.current = delta.cursor;
      setData(
        (current) =>
          stabilizeListReferences(
            current,
            applyMangaProgressPatch(current, delta.ids, rows),
            (item) => item.id,
          ) as LocalMangaProgress[],
      );
    } catch (nextError) {
      setError(errorMessage(nextError));
      throw nextError;
    } finally {
      setLoading(false);
    }
  }, [reload, store]);

  useEffect(() => {
    // A store swap (profile change) invalidates the cursor with it.
    writeCursorRef.current = null;
  }, [store]);

  useEffect(() => {
    ignoreReloadError(refresh);
  }, [refresh, revision]);

  return { data, loading, error, reload };
}

export function useInstalledSources(
  options: { includeLocalArchive?: boolean } = {},
): LoadState<InstalledSource[]> {
  // The imported-archive source is not something to browse, search or manage as
  // a source; only screens that open library entries ask for it.
  const includeLocalArchive = options.includeLocalArchive === true;
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["sources"]);
  const [data, setData] = useState<InstalledSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setError(null);
      const sources = (await store.getInstalledSources()).filter(
        (source) =>
          includeLocalArchive || source.registryId !== LOCAL_ARCHIVE_REGISTRY_ID,
      );
      // Per-item reference stability: hydrating one source's package must not
      // invalidate memos (and through them screen load effects) keyed on its
      // siblings; an unchanged list keeps the previous array reference.
      setData(
        (current) =>
          stabilizeListReferences(
            current,
            sources,
            (source) => source.id,
          ) as InstalledSource[],
      );
    } catch (nextError) {
      setError(errorMessage(nextError));
      throw nextError;
    } finally {
      setLoading(false);
    }
  }, [includeLocalArchive, store]);

  useEffect(() => {
    ignoreReloadError(reload);
  }, [reload, revision]);

  return { data, loading, error, reload };
}

export function useInstalledSource(
  sourceId: string | null | undefined,
): LoadState<InstalledSource | null> {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["sources"]);
  const normalizedSourceId = sourceId?.trim() || null;
  const [data, setData] = useState<InstalledSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setError(null);
      const source = normalizedSourceId
        ? await store.getInstalledSource(normalizedSourceId)
        : null;
      setData((current) => keepReferenceIfUnchanged(current, source));
    } catch (nextError) {
      setError(errorMessage(nextError));
      throw nextError;
    } finally {
      setLoading(false);
    }
  }, [normalizedSourceId, store]);

  useEffect(() => {
    ignoreReloadError(reload);
  }, [reload, revision]);

  return { data, loading, error, reload };
}

export function useLibraryItem(
  libraryItemId: string | null | undefined,
): LoadState<LocalLibraryItem | null> {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["library"]);
  const normalizedLibraryItemId = libraryItemId?.trim() || null;
  const [data, setData] = useState<LocalLibraryItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setError(null);
      const item = normalizedLibraryItemId
        ? await store.getLibraryItem(normalizedLibraryItemId)
        : null;
      setData((current) => keepReferenceIfUnchanged(current, item));
    } catch (nextError) {
      setError(errorMessage(nextError));
      throw nextError;
    } finally {
      setLoading(false);
    }
  }, [normalizedLibraryItemId, store]);

  useEffect(() => {
    ignoreReloadError(reload);
  }, [reload, revision]);

  return { data, loading, error, reload };
}

const NO_COMPLETED_CHAPTERS: MobileLibraryCompletedChapters = new Set();

/**
 * Which of `chapters` are read (their chapter progress is `completed`), as
 * `mobileLibraryChapterKey`s: the Library's "Caught up" reads only the
 * newest chapters titles were last in, not every chapter's progress.
 */
export function useCompletedChapters(
  chapters: readonly MobileLibraryChapterRef[],
): MobileLibraryCompletedChapters {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["progress"]);
  const signature = JSON.stringify(chapters.map(mobileLibraryChapterKey));
  const [completed, setCompleted] = useState<MobileLibraryCompletedChapters>(NO_COMPLETED_CHAPTERS);

  useEffect(() => {
    let current = true;
    const refs = (JSON.parse(signature) as string[]).map((key) => {
      const [registryId, sourceId, mangaId, chapterId] = JSON.parse(key) as string[];
      return { registryId, sourceId, mangaId, chapterId };
    });
    void Promise.all(
      refs.map((ref) =>
        store
          .getChapterProgress(ref.registryId, ref.sourceId, ref.mangaId, ref.chapterId)
          .then((progress) => (progress?.completed ? mobileLibraryChapterKey(ref) : null))
          .catch(() => null),
      ),
    ).then((keys) => {
      if (!current) return;
      const next = keys.filter((key): key is string => key !== null);
      setCompleted((previous) =>
        previous.size === next.length && next.every((key) => previous.has(key))
          ? previous
          : next.length ? new Set(next) : NO_COMPLETED_CHAPTERS,
      );
    });
    return () => {
      current = false;
    };
  }, [revision, signature, store]);

  return completed;
}

export function useMangaChapterProgress(
  registryId: string | null | undefined,
  sourceId: string | null | undefined,
  mangaId: string | null | undefined,
): LoadState<Record<string, LocalChapterProgress>> {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["progress"]);
  const normalizedRegistryId = registryId?.trim() || null;
  const normalizedSourceId = sourceId?.trim() || null;
  const normalizedMangaId = mangaId?.trim() || null;
  const [data, setData] = useState<Record<string, LocalChapterProgress>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setError(null);
      const progress =
        normalizedRegistryId && normalizedSourceId && normalizedMangaId
          ? await store.getMangaChapterProgress(
              normalizedRegistryId,
              normalizedSourceId,
              normalizedMangaId,
            )
          : {};
      // Progress emits fire on every page turn; an unchanged map must not
      // re-key chapter-list memos.
      setData((current) => keepReferenceIfUnchanged(current, progress));
    } catch (nextError) {
      setError(errorMessage(nextError));
      throw nextError;
    } finally {
      setLoading(false);
    }
  }, [normalizedMangaId, normalizedRegistryId, normalizedSourceId, store]);

  useEffect(() => {
    ignoreReloadError(reload);
  }, [reload, revision]);

  return { data, loading, error, reload };
}

export function useSourceSettings(
  sourceKey: string | null | undefined,
  schema: SourcePackageSetting[],
  sourceKeys: Iterable<string | null | undefined> = EMPTY_SOURCE_SETTINGS_KEYS,
): LoadState<Record<string, unknown>> & {
  setSetting: (key: string, value: unknown) => Promise<void>;
  setSettings: (
    patch: Record<string, unknown>,
    deleteKeys?: string[],
  ) => Promise<void>;
  resetSettings: () => Promise<void>;
} {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["sourceSettings"]);
  const [data, setData] = useState<Record<string, unknown>>(() =>
    mergeSourceSettingValues(schema, null),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mutationRun = useRef(0);
  const dataRef = useRef<Record<string, unknown>>(
    mergeSourceSettingValues(schema, null),
  );
  const savedData = useRef<Record<string, unknown>>(
    mergeSourceSettingValues(schema, null),
  );
  const userDataRef = useRef<Record<string, unknown>>({});
  const savedUserData = useRef<Record<string, unknown>>({});
  const mutationQueue = useRef(Promise.resolve());
  const activeSourceKey = useRef<string | null>(sourceKey ?? null);
  const loadRun = useRef(0);
  const sourceSettingsKeys = useMemo(
    () => normalizeMobileSourceSettingsKeys(sourceKey, sourceKeys),
    [sourceKey, sourceKeys],
  );
  const sourceSettingsLoadSignature = useMemo(
    () =>
      makeMobileSourceSettingsLoadSignature({
        sourceKey,
        sourceKeys: sourceSettingsKeys,
        schema,
      }),
    [schema, sourceKey, sourceSettingsKeys],
  );
  const loadedSourceSettingsSignature = useRef<string | null>(null);

  const reload = useCallback(async () => {
    const currentSourceKey = sourceKey ?? null;
    const run = loadRun.current + 1;
    const sourceChanged = activeSourceKey.current !== currentSourceKey;
    loadRun.current = run;
    activeSourceKey.current = currentSourceKey;
    if (sourceChanged) {
      mutationRun.current += 1;
      const defaults = mergeSourceSettingValues(schema, null);
      dataRef.current = defaults;
      savedData.current = defaults;
      userDataRef.current = {};
      savedUserData.current = {};
      setData(defaults);
    }
    // Only a new source (or schema) starts from a loading state. A revision
    // reload for the same source refreshes in the background, so consumers
    // keyed on `loading` (browse search/filter effects, the login probe) do
    // not reset on every settings write.
    if (
      sourceChanged ||
      loadedSourceSettingsSignature.current !== sourceSettingsLoadSignature
    ) {
      setLoading(true);
    }
    try {
      setError(null);
      if (!currentSourceKey) {
        const defaults = mergeSourceSettingValues(schema, null);
        if (
          activeSourceKey.current === currentSourceKey &&
          loadRun.current === run
        ) {
          dataRef.current = defaults;
          savedData.current = defaults;
          userDataRef.current = {};
          savedUserData.current = {};
          setData(defaults);
        }
        return;
      }
      const settings = await loadMobileSourceSettingsByKeys(
        store,
        sourceSettingsKeys,
      );
      const userValues = settings?.values ?? {};
      const values = mergeSourceSettingValues(schema, userValues);
      if (
        activeSourceKey.current === currentSourceKey &&
        loadRun.current === run &&
        dataRef.current === savedData.current
      ) {
        dataRef.current = values;
        savedData.current = values;
        userDataRef.current = userValues;
        savedUserData.current = userValues;
        setData((current) => keepReferenceIfUnchanged(current, values));
      }
    } catch (nextError) {
      if (
        activeSourceKey.current === currentSourceKey &&
        loadRun.current === run
      ) {
        setError(errorMessage(nextError));
        throw nextError;
      }
    } finally {
      if (
        activeSourceKey.current === currentSourceKey &&
        loadRun.current === run
      ) {
        loadedSourceSettingsSignature.current = sourceSettingsLoadSignature;
        setLoading(false);
      }
    }
  }, [
    schema,
    sourceKey,
    sourceSettingsKeys,
    sourceSettingsLoadSignature,
    store,
  ]);

  useEffect(() => {
    ignoreReloadError(reload);
  }, [reload, revision]);

  const setSettings = useCallback(
    async (patch: Record<string, unknown>, deleteKeys: string[] = []) => {
      if (!sourceKey) return;
      const operationSourceKey = sourceKey;
      const { values, userValues } = applyMobileSourceSettingsPatch(
        schema,
        userDataRef.current,
        patch,
        deleteKeys,
      );
      const run = mutationRun.current + 1;
      mutationRun.current = run;
      setError(null);
      dataRef.current = values;
      userDataRef.current = userValues;
      setData(values);
      const operation = mutationQueue.current
        .catch(() => undefined)
        .then(async () => {
          await store.saveSourceSettings({
            sourceKey: operationSourceKey,
            values: userValues,
            updatedAt: Date.now(),
          });
          if (activeSourceKey.current === operationSourceKey) {
            savedData.current = values;
            savedUserData.current = userValues;
          }
          emitMobileDataChanged("sourceSettings");
        });
      mutationQueue.current = operation.catch(() => undefined);
      try {
        await operation;
        if (mutationRun.current === run) {
          setError(null);
        }
      } catch (nextError) {
        if (
          activeSourceKey.current === operationSourceKey &&
          mutationRun.current === run
        ) {
          dataRef.current = savedData.current;
          userDataRef.current = savedUserData.current;
          setData(savedData.current);
          setError(errorMessage(nextError));
        }
        throw nextError;
      }
    },
    [schema, sourceKey, store],
  );

  const setSetting = useCallback(
    (key: string, value: unknown) => setSettings({ [key]: value }),
    [setSettings],
  );

  const resetSettings = useCallback(async () => {
    if (!sourceKey) return;
    const operationSourceKey = sourceKey;
    const operationSourceKeys = sourceSettingsKeys;
    const run = mutationRun.current + 1;
    mutationRun.current = run;
    const values = mergeSourceSettingValues(schema, null);
    setError(null);
    dataRef.current = values;
    userDataRef.current = {};
    setData(values);
    const operation = mutationQueue.current
      .catch(() => undefined)
      .then(async () => {
        await Promise.all(
          operationSourceKeys.map((key) => store.resetSourceSettings(key)),
        );
        if (activeSourceKey.current === operationSourceKey) {
          savedData.current = values;
          savedUserData.current = {};
        }
        emitMobileDataChanged("sourceSettings");
      });
    mutationQueue.current = operation.catch(() => undefined);
    try {
      await operation;
      if (mutationRun.current === run) {
        setError(null);
      }
    } catch (nextError) {
      if (
        activeSourceKey.current === operationSourceKey &&
        mutationRun.current === run
      ) {
        dataRef.current = savedData.current;
        userDataRef.current = savedUserData.current;
        setData(savedData.current);
        setError(errorMessage(nextError));
      }
      throw nextError;
    }
  }, [schema, sourceKey, sourceSettingsKeys, store]);

  return {
    data,
    loading: isMobileSourceSettingsLoadPending({
      loading,
      loadedSignature: loadedSourceSettingsSignature.current,
      currentSignature: sourceSettingsLoadSignature,
    }),
    error,
    reload,
    setSetting,
    setSettings,
    resetSettings,
  };
}

export function useCollections(): LoadState<LocalCollection[]> & {
  membership: Map<string, Set<string>>;
  createCollection: (name: string) => Promise<LocalCollection>;
  renameCollection: (
    collectionId: string,
    name: string,
  ) => Promise<LocalCollection | null>;
  removeCollection: (collectionId: string) => Promise<void>;
  addBooksToCollection: (
    collectionId: string,
    libraryItemIds: string[],
  ) => Promise<void>;
  removeBooksFromCollection: (
    collectionId: string,
    libraryItemIds: string[],
  ) => Promise<void>;
} {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["collections"]);
  const [data, setData] = useState<LocalCollection[]>([]);
  const [membership, setMembership] = useState<Map<string, Set<string>>>(
    new Map(),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setError(null);
      const [collections, collectionItems] = await Promise.all([
        store.getCollections(),
        store.getCollectionItems(),
      ]);
      const sorted = sortCollections(
        collections.filter((collection) => !collection.removed),
      );
      const nextMembership = buildCollectionMembership(collectionItems);
      setData(
        (current) =>
          stabilizeListReferences(
            current,
            sorted,
            (collection) => collection.collectionId,
          ) as LocalCollection[],
      );
      setMembership((current) =>
        keepMapOfSetsIfUnchanged(current, nextMembership),
      );
    } catch (nextError) {
      setError(errorMessage(nextError));
      throw nextError;
    } finally {
      setLoading(false);
    }
  }, [store]);

  useEffect(() => {
    ignoreReloadError(reload);
  }, [reload, revision]);

  const createCollection = useCallback(
    async (name: string) => {
      const now = nextSyncTimestamp();
      const collection: LocalCollection = {
        collectionId: makeLocalId(),
        name,
        createdAt: now,
        updatedAt: now,
      };
      await store.saveCollection(collection);
      emitMobileDataChanged("collections");
      await reload();
      return collection;
    },
    [reload, store],
  );

  const removeCollection = useCallback(
    async (collectionId: string) => {
      await store.removeCollection(collectionId);
      emitMobileDataChanged("collections");
      await reload();
    },
    [reload, store],
  );

  const renameCollection = useCallback(
    async (collectionId: string, name: string) => {
      const existing = data.find(
        (collection) => collection.collectionId === collectionId,
      );
      if (!existing) return null;

      const updated = buildRenamedCollection(
        existing,
        name,
        nextSyncTimestamp(existing.updatedAt),
      );
      if (!updated) return null;

      await store.saveCollection(updated);
      emitMobileDataChanged("collections");
      await reload();
      return updated;
    },
    [data, reload, store],
  );

  const addBooksToCollection = useCallback(
    async (collectionId: string, libraryItemIds: string[]) => {
      await store.addCollectionItems(collectionId, [
        ...new Set(libraryItemIds),
      ]);
      emitMobileDataChanged("collections");
      await reload();
    },
    [reload, store],
  );

  const removeBooksFromCollection = useCallback(
    async (collectionId: string, libraryItemIds: string[]) => {
      await store.removeCollectionItems(collectionId, [
        ...new Set(libraryItemIds),
      ]);
      emitMobileDataChanged("collections");
      await reload();
    },
    [reload, store],
  );

  return {
    data,
    membership,
    loading,
    error,
    reload,
    createCollection,
    renameCollection,
    removeCollection,
    addBooksToCollection,
    removeBooksFromCollection,
  };
}

const DEFAULT_HAPTICS_FEEDBACK_ENABLED = true;
const DEFAULT_CHAPTER_COMPLETE_CELEBRATION = false;

/**
 * User-facing feedback switches: the haptics master gate and the
 * end-of-chapter celebration. Both default per product spec and persist
 * through the shared settings row.
 */
export function useMobileFeedbackSettings(): {
  hapticsFeedbackEnabled: boolean;
  chapterCompleteCelebration: boolean;
  setHapticsFeedbackEnabled: (enabled: boolean) => Promise<void>;
  setChapterCompleteCelebration: (enabled: boolean) => Promise<void>;
} {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["settings"]);
  const [hapticsFeedbackEnabled, setHapticsState] = useState(
    DEFAULT_HAPTICS_FEEDBACK_ENABLED,
  );
  const [chapterCompleteCelebration, setCelebrationState] = useState(
    DEFAULT_CHAPTER_COMPLETE_CELEBRATION,
  );
  const hapticsRun = useRef(0);
  const celebrationRun = useRef(0);
  const savedHaptics = useRef(DEFAULT_HAPTICS_FEEDBACK_ENABLED);
  const savedCelebration = useRef(DEFAULT_CHAPTER_COMPLETE_CELEBRATION);

  useEffect(() => {
    let mounted = true;
    store
      .getSettings()
      .then((settings) => {
        if (!mounted) return;
        const nextHaptics = settings.hapticsFeedbackEnabled ?? DEFAULT_HAPTICS_FEEDBACK_ENABLED;
        setHapticsState(nextHaptics);
        savedHaptics.current = nextHaptics;
        const nextCelebration =
          settings.chapterCompleteCelebration ?? DEFAULT_CHAPTER_COMPLETE_CELEBRATION;
        setCelebrationState(nextCelebration);
        savedCelebration.current = nextCelebration;
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [revision, store]);

  const setHapticsFeedbackEnabled = useCallback(
    async (enabled: boolean) => {
      if (enabled === hapticsFeedbackEnabled) return;
      const run = hapticsRun.current + 1;
      hapticsRun.current = run;
      setHapticsState(enabled);
      try {
        await store.updateSettings((settings) => ({
          ...settings,
          hapticsFeedbackEnabled: enabled,
        }));
        savedHaptics.current = enabled;
        emitMobileDataChanged("settings");
      } catch (error) {
        if (hapticsRun.current === run) {
          setHapticsState(savedHaptics.current);
        }
        throw error;
      }
    },
    [hapticsFeedbackEnabled, store],
  );

  const setChapterCompleteCelebration = useCallback(
    async (enabled: boolean) => {
      if (enabled === chapterCompleteCelebration) return;
      const run = celebrationRun.current + 1;
      celebrationRun.current = run;
      setCelebrationState(enabled);
      try {
        await store.updateSettings((settings) => ({
          ...settings,
          chapterCompleteCelebration: enabled,
        }));
        savedCelebration.current = enabled;
        emitMobileDataChanged("settings");
      } catch (error) {
        if (celebrationRun.current === run) {
          setCelebrationState(savedCelebration.current);
        }
        throw error;
      }
    },
    [chapterCompleteCelebration, store],
  );

  return {
    hapticsFeedbackEnabled,
    chapterCompleteCelebration,
    setHapticsFeedbackEnabled,
    setChapterCompleteCelebration,
  };
}

export function useMobileReaderPageSpacing(titleKey?: string) {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["settings"]);
  const [loaded, setLoaded] = useState<{ store: typeof store; settings: Awaited<ReturnType<typeof store.getSettings>> } | null>(null);
  const settings = loaded?.store === store ? loaded.settings : null;

  useEffect(() => {
    let active = true;
    void store.getSettings().then((settings) => {
      if (active) setLoaded({ store, settings });
    }).catch(() => {
      // Automatic spacing is safe when settings cannot be loaded.
    });
    return () => { active = false; };
  }, [revision, store]);

  const setGlobalSpacing = useCallback(async (value: MobileReaderPageSpacing) => {
    await store.updateSettings((current) => ({ ...current, readerScrollPageSpacing: value }));
    emitMobileDataChanged("settings");
  }, [store]);

  const setTitleSpacing = useCallback(async (value: MobileReaderTitleSpacing) => {
    if (!titleKey) return;
    await store.updateSettings((current) => {
      const overrides = { ...current.readerTitleScrollPageSpacing };
      if (value === "global") delete overrides[titleKey];
      else overrides[titleKey] = value;
      return { ...current, readerTitleScrollPageSpacing: overrides };
    });
    emitMobileDataChanged("settings");
  }, [store, titleKey]);

  return {
    ...resolveMobileReaderPageSpacing(
      settings?.readerScrollPageSpacing,
      titleKey ? settings?.readerTitleScrollPageSpacing?.[titleKey] : undefined,
    ),
    setGlobalSpacing,
    setTitleSpacing,
  };
}

export function useReadingMode(): {
  /** The Settings value; a title's own mode comes from `useMobileReaderTitleReadingMode`. */
  mode: ReadingModeSetting;
  /** The stored reading mode has been read (until then `mode` is the default). */
  modeLoaded: boolean;
  setMode: (mode: ReadingModeSetting) => Promise<void>;
  scrollWidthPct: number;
  setScrollWidthPct: (value: number) => Promise<void>;
  twoPageMode: boolean;
  setTwoPageMode: (enabled: boolean) => Promise<void>;
  pagePairingMode: PagePairingMode;
  setPagePairingMode: (mode: PagePairingMode) => Promise<void>;
  processPageImages: boolean;
  setProcessPageImages: (enabled: boolean) => Promise<void>;
} {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["settings"]);
  const [mode, setModeState] = useState<ReadingModeSetting>("auto");
  const [modeLoaded, setModeLoaded] = useState(false);
  const [scrollWidthPct, setScrollWidthPctState] = useState(
    DEFAULT_READER_SCROLL_WIDTH_PCT,
  );
  const [twoPageMode, setTwoPageModeState] = useState(
    DEFAULT_READER_TWO_PAGE_MODE,
  );
  const [pagePairingMode, setPagePairingModeState] = useState<PagePairingMode>(
    DEFAULT_READER_PAGE_PAIRING_MODE,
  );
  const [processPageImages, setProcessPageImagesState] = useState(
    DEFAULT_READER_PROCESS_PAGE_IMAGES,
  );
  const modeRun = useRef(0);
  const scrollWidthRun = useRef(0);
  const twoPageRun = useRef(0);
  const pagePairingRun = useRef(0);
  const pageImageProcessingRun = useRef(0);
  const savedMode = useRef<ReadingModeSetting>("auto");
  const savedScrollWidthPct = useRef(DEFAULT_READER_SCROLL_WIDTH_PCT);
  const savedTwoPageMode = useRef(DEFAULT_READER_TWO_PAGE_MODE);
  const savedPagePairingMode = useRef<PagePairingMode>(
    DEFAULT_READER_PAGE_PAIRING_MODE,
  );
  const savedProcessPageImages = useRef(DEFAULT_READER_PROCESS_PAGE_IMAGES);

  useEffect(() => {
    let mounted = true;
    store
      .getSettings()
      .then((settings) => {
        if (!mounted) return;
        const storedMode = getMobileReadingModeSetting(settings);
        setModeState(storedMode);
        savedMode.current = storedMode;
        const nextScrollWidthPct = clampReaderScrollWidthPct(
          settings.readerScrollWidthPct,
        );
        setScrollWidthPctState(nextScrollWidthPct);
        savedScrollWidthPct.current = nextScrollWidthPct;
        const nextTwoPageMode = normalizeReaderTwoPageMode(
          settings.readerTwoPageMode,
        );
        setTwoPageModeState(nextTwoPageMode);
        savedTwoPageMode.current = nextTwoPageMode;
        const nextPagePairingMode = normalizeReaderPagePairingMode(
          settings.readerPagePairingMode,
        );
        setPagePairingModeState(nextPagePairingMode);
        savedPagePairingMode.current = nextPagePairingMode;
        const nextProcessPageImages = normalizeReaderProcessPageImages(
          settings.readerProcessPageImages,
        );
        setProcessPageImagesState(nextProcessPageImages);
        savedProcessPageImages.current = nextProcessPageImages;
        setModeLoaded(true);
      })
      .catch(() => {
        // The default mode stands.
        if (mounted) setModeLoaded(true);
      });
    return () => {
      mounted = false;
    };
  }, [revision, store]);

  const setMode = useCallback(
    async (nextMode: ReadingModeSetting) => {
      if (nextMode === mode) return;
      const run = modeRun.current + 1;
      modeRun.current = run;
      setModeState(nextMode);
      try {
        await store.updateSettings((settings) => ({
          ...settings,
          readerReadingMode: nextMode,
        }));
        savedMode.current = nextMode;
        emitMobileDataChanged("settings");
      } catch (error) {
        if (modeRun.current === run) {
          setModeState(savedMode.current);
        }
        throw error;
      }
    },
    [mode, store],
  );

  const setScrollWidthPct = useCallback(
    async (value: number) => {
      const nextValue = clampReaderScrollWidthPct(value);
      if (nextValue === scrollWidthPct) return;
      const run = scrollWidthRun.current + 1;
      scrollWidthRun.current = run;
      setScrollWidthPctState(nextValue);
      try {
        await store.updateSettings((settings) => ({
          ...settings,
          readerScrollWidthPct: nextValue,
        }));
        savedScrollWidthPct.current = nextValue;
        emitMobileDataChanged("settings");
      } catch (error) {
        if (scrollWidthRun.current === run) {
          setScrollWidthPctState(savedScrollWidthPct.current);
        }
        throw error;
      }
    },
    [scrollWidthPct, store],
  );

  const setTwoPageMode = useCallback(
    async (enabled: boolean) => {
      if (enabled === twoPageMode) return;
      const run = twoPageRun.current + 1;
      twoPageRun.current = run;
      setTwoPageModeState(enabled);
      try {
        await store.updateSettings((settings) => ({
          ...settings,
          readerTwoPageMode: enabled,
        }));
        savedTwoPageMode.current = enabled;
        emitMobileDataChanged("settings");
      } catch (error) {
        if (twoPageRun.current === run) {
          setTwoPageModeState(savedTwoPageMode.current);
        }
        throw error;
      }
    },
    [store, twoPageMode],
  );

  const setPagePairingMode = useCallback(
    async (nextMode: PagePairingMode) => {
      if (nextMode === pagePairingMode) return;
      const run = pagePairingRun.current + 1;
      pagePairingRun.current = run;
      setPagePairingModeState(nextMode);
      try {
        await store.updateSettings((settings) => ({
          ...settings,
          readerPagePairingMode: nextMode,
        }));
        savedPagePairingMode.current = nextMode;
        emitMobileDataChanged("settings");
      } catch (error) {
        if (pagePairingRun.current === run) {
          setPagePairingModeState(savedPagePairingMode.current);
        }
        throw error;
      }
    },
    [pagePairingMode, store],
  );

  const setProcessPageImages = useCallback(
    async (enabled: boolean) => {
      if (enabled === processPageImages) return;
      const run = pageImageProcessingRun.current + 1;
      pageImageProcessingRun.current = run;
      setProcessPageImagesState(enabled);
      try {
        await store.updateSettings((settings) => ({
          ...settings,
          readerProcessPageImages: enabled,
        }));
        savedProcessPageImages.current = enabled;
        emitMobileDataChanged("settings");
      } catch (error) {
        if (pageImageProcessingRun.current === run) {
          setProcessPageImagesState(savedProcessPageImages.current);
        }
        throw error;
      }
    },
    [processPageImages, store],
  );

  return {
    mode,
    modeLoaded,
    setMode,
    scrollWidthPct,
    setScrollWidthPct,
    twoPageMode,
    setTwoPageMode,
    pagePairingMode,
    setPagePairingMode,
    processPageImages,
    setProcessPageImages,
  };
}

export function useMobileLanguageSettings(): {
  appLanguage: AppLanguage;
  metadataLanguagePreference: MetadataLanguagePreference;
  effectiveMetadataLanguage: AppLanguage;
  setAppLanguage: (language: AppLanguage) => Promise<void>;
  setMetadataLanguagePreference: (
    preference: MetadataLanguagePreference,
  ) => Promise<void>;
} {
  return useMobileLanguageContext();
}

export function useMobileDataManagement(): {
  clearingMode: MobileDataClearMode | null;
  clearCache: () => Promise<void>;
  clearAllData: (options?: { clearCloud?: boolean }) => Promise<void>;
} {
  const store = useMobileDataStore();
  const [clearingMode, setClearingMode] = useState<MobileDataClearMode | null>(
    null,
  );

  const clearCache = useCallback(async () => {
    setClearingMode("cache");
    try {
      try {
        await runMobileCacheClearSteps([
          clearCachedSourcePackages,
          () => defaultMobileSourceSessionCache.clear(),
          clearMobileImageCache,
          clearMobileReaderPageListCache,
          clearMobileSourceListingCache,
          clearMobileSourceDetailCache,
          clearMobileJapaneseLearningTtsCache,
          clearMobileDualReaderDhashCache,
          clearMobileSourceImageRequestCache,
          () => store.clearPackageCacheReferences(),
        ]);
      } finally {
        // Earlier steps may have succeeded even if another backend failed.
        // Refresh dependents so the UI never keeps stale package/settings data.
        emitMobileSettingsDataChanged({
          sourceSettingsChanged: true,
          installedSourcesChanged: true,
        });
      }
    } finally {
      setClearingMode(null);
    }
  }, [store]);

  const clearAllData = useCallback(
    async (options?: { clearCloud?: boolean }) => {
      setClearingMode("all");
      try {
        await runWithMobileSyncSuspended(async () => {
          if (options?.clearCloud) {
            const cleared = await clearMobileCloudData(store);
            if (!cleared) {
              throw new Error("Cloud data could not be cleared safely.");
            }
          }
          if (mobileIsAuthenticatedRef.current) {
            const profileId = getMobileDataProfileSnapshot().retainedProfileId;
            if (!profileId) {
              throw new Error(MOBILE_LOCAL_DATA_CLEANUP_UNAVAILABLE);
            }
            await prepareMobileDataProfileCleanupBeforeSignOut({
              profileId,
              mode: "all",
              signOutAndUnregister: (onSignOutConfirmed) =>
                signOutAndUnregisterMobileBackgroundSync({
                  signOut: () => mobileAuthClient.signOut(),
                  unregister: unregisterMobileBackgroundSyncAsync,
                  onSignOutConfirmed,
                }),
              clearSandboxData: clearMobileAidokuSandboxDataForProfile,
              clearAccountData: () => store.clearAccountData(),
              clearAllData: () => clearAllMobileDeviceData(store),
            });
          } else {
            await removeMobileDataProfileAfterSignOut({
              profileId: MOBILE_LOCAL_FULL_RESET_PROFILE_ID,
              mode: "all",
              clearSandboxData: clearMobileAidokuSandboxDataForProfile,
              clearAccountData: () => store.clearAccountData(),
              clearAllData: () => clearAllMobileDeviceData(store),
            });
          }
          mobileProfilePreferenceCarry.forget();
          emitMobileDataChanged("all");
        });
      } finally {
        setClearingMode(null);
      }
    },
    [store],
  );

  return { clearingMode, clearCache, clearAllData };
}

export function useMobileReaderPlugins(): LoadState<
  MobileReaderPluginState[]
> & {
  setPluginEnabled: (
    pluginId: MobileReaderPluginId,
    enabled: boolean,
  ) => Promise<void>;
  setPluginValue: (
    pluginId: MobileReaderPluginId,
    key: string,
    value: unknown,
  ) => Promise<void>;
  resetPluginValues: (pluginId: MobileReaderPluginId) => Promise<void>;
} {
  const store = useMobileDataStore();
  const { appLanguage } = useMobileLanguageSettings();
  const strings = getMobileStrings(appLanguage);
  const revision = useMobileDataRevision(["settings"]);
  const [data, setData] = useState<MobileReaderPluginState[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mutationRun = useRef(0);

  const reload = useCallback(async () => {
    try {
      setError(null);
      const settings = await store.getSettings();
      const plugins = getMobileReaderPluginStates(settings, strings);
      syncMobileJapaneseLearningEnginePreference(plugins);
      // Plugin state is plain data derived from settings; every settings
      // write reloads it, so unchanged plugins must keep their references or
      // the reader re-derives its plugin pipeline on each write.
      setData(
        (current) =>
          stabilizeListReferences(
            current,
            plugins,
            (plugin) => plugin.id,
          ) as MobileReaderPluginState[],
      );
    } catch (nextError) {
      setError(errorMessage(nextError));
      throw nextError;
    } finally {
      setLoading(false);
    }
  }, [store, strings]);

  useEffect(() => {
    ignoreReloadError(reload);
  }, [reload, revision]);

  const setPluginEnabled = useCallback(
    async (pluginId: MobileReaderPluginId, enabled: boolean) => {
      const run = mutationRun.current + 1;
      mutationRun.current = run;
      setError(null);
      setData((current) =>
        current.map((plugin) =>
          plugin.id === pluginId ? { ...plugin, enabled } : plugin,
        ),
      );
      try {
        await store.updateSettings((settings) =>
          setMobileReaderPluginEnabled(settings, pluginId, enabled),
        );
        emitMobileDataChanged("settings");
      } catch (nextError) {
        const message = errorMessage(nextError);
        await reload().catch(() => undefined);
        if (mutationRun.current === run) {
          setError(message);
        }
        throw nextError;
      }
    },
    [reload, store],
  );

  const setPluginValue = useCallback(
    async (pluginId: MobileReaderPluginId, key: string, value: unknown) => {
      const run = mutationRun.current + 1;
      mutationRun.current = run;
      setError(null);
      setData((current) =>
        current.map((plugin) =>
          plugin.id === pluginId
            ? { ...plugin, values: { ...plugin.values, [key]: value } }
            : plugin,
        ),
      );
      try {
        await store.updateSettings((settings) =>
          setMobileReaderPluginValue(settings, pluginId, key, value),
        );
        emitMobileDataChanged("settings");
      } catch (nextError) {
        const message = errorMessage(nextError);
        await reload().catch(() => undefined);
        if (mutationRun.current === run) {
          setError(message);
        }
        throw nextError;
      }
    },
    [reload, store],
  );

  const resetPluginValues = useCallback(
    async (pluginId: MobileReaderPluginId) => {
      const run = mutationRun.current + 1;
      mutationRun.current = run;
      setError(null);
      try {
        const nextSettings = await store.updateSettings((settings) =>
          resetMobileReaderPluginValues(settings, pluginId),
        );
        emitMobileDataChanged("settings");
        setData(getMobileReaderPluginStates(nextSettings, strings));
      } catch (nextError) {
        const message = errorMessage(nextError);
        await reload().catch(() => undefined);
        if (mutationRun.current === run) {
          setError(message);
        }
        throw nextError;
      }
    },
    [reload, store, strings],
  );

  return {
    data,
    loading,
    error,
    reload,
    setPluginEnabled,
    setPluginValue,
    resetPluginValues,
  };
}

/**
 * The one registry catalog every `useAvailableSources` consumer shares. Browse,
 * the welcome wizard, and the Settings sources section can all be mounted at
 * once; without this they each downloaded every registry index and each ran the
 * silent source auto-update pass.
 */
const registryCatalogScheduler =
  createMobileRegistryCatalogScheduler<MobileRegistrySource[]>();

// A profile switch inside the freshness window would otherwise hand the new
// account the previous profile's snapshot: `fetch` returns it without loading,
// so `saveRegistry` never runs against the new profile database and the
// "registries" event never fires.
registerMobileSourceProfileTransitionHandler("registry-catalog-scheduler", () =>
  registryCatalogScheduler.reset(),
);

async function loadMobileRegistryCatalog(
  store: MobileDataStore,
  signal: AbortSignal,
): Promise<MobileRegistrySource[]> {
  const isAccountMutationBlocked = () =>
    Boolean(getMobileDataProfileSnapshot().pendingCleanupProfileId);
  const directories = enabledSourceDirectories(
    await loadMobileSourceDirectories(store),
  );
  assertMobileSourceInstallActive(signal, isAccountMutationBlocked);
  let report: AidokuRegistryFetchResult[] = [];
  let sources: MobileRegistrySource[];
  try {
    sources = await fetchAllAidokuRegistrySources(directories, {
      signal,
      onResults: (results) => {
        report = results;
      },
    });
  } catch (error) {
    // Every directory failed (offline). The recommended directory still has
    // its bundled snapshot, so the welcome list and Browse stay usable; the
    // install itself reports a network failure if it cannot download.
    if (
      isMobileSourceInstallCancellation(error) ||
      !directories.some((directory) => directory.id === NEMU_RECOMMENDED_REGISTRY_ID)
    ) {
      throw error;
    }
    return getNemuRecommendedDirectoryFallbackSources();
  }
  assertMobileSourceInstallActive(signal, isAccountMutationBlocked);
  void saveCachedRegistryIndex(sources);
  // Directories still named after their URL take their index's own name (or
  // the readable OWNER/REPO fallback). Best effort: never fails the catalog.
  try {
    await refreshMobileSourceDirectoryNames(store, report);
  } catch (error) {
    if (typeof __DEV__ !== "undefined" && __DEV__) {
      console.warn("[sources] directory name refresh failed:", error);
    }
  }
  // The recommended directory is the welcome list and the first thing a new
  // user sees; a failed fetch of it must not leave that empty.
  const recommendedLoaded = report.some(
    (result) =>
      result.registryId === NEMU_RECOMMENDED_REGISTRY_ID && result.ok,
  );
  const recommendedEnabled = directories.some(
    (directory) => directory.id === NEMU_RECOMMENDED_REGISTRY_ID,
  );
  if (recommendedEnabled && !recommendedLoaded) {
    return [...sources, ...getNemuRecommendedDirectoryFallbackSources()];
  }
  return sources;
}

/**
 * Download every package whose installed copy is behind the catalog. Runs at
 * most once per catalog fetch across all mounted consumers.
 */
async function runMobileRegistrySourceUpdatePass(
  store: MobileDataStore,
  sources: MobileRegistrySource[],
  signal: AbortSignal,
): Promise<string[]> {
  const isAccountMutationBlocked = () =>
    Boolean(getMobileDataProfileSnapshot().pendingCleanupProfileId);
  const installedSources = await store.getInstalledSources();
  assertMobileSourceInstallActive(signal, isAccountMutationBlocked);
  const updateSources = findMobileSourceUpdates(installedSources, sources);
  const updateKeys = new Set(
    updateSources.map((source) => makeSourceKey(source.registryId, source.id)),
  );
  // Bare synced records (no download URL) at the catalog's version are not
  // "updates", but they cannot run until installed from the catalog. Repair
  // them silently alongside the update pass; they are not announced as
  // updated.
  const repairSources = findMobileSourceCatalogRepairs(
    installedSources,
    sources,
  ).filter(
    (source) => !updateKeys.has(makeSourceKey(source.registryId, source.id)),
  );
  if (repairSources.length > 0) {
    const repaired = await Promise.all(
      repairSources.map(async (source) => {
        try {
          return await repairMobileInstalledSourceFromCatalog(store, source, {
            signal,
          });
        } catch (nextError) {
          if (isMobileSourceInstallCancellation(nextError)) throw nextError;
          console.warn(
            `[MobileSources] Failed to install synced source ${source.registryId}:${source.id}:`,
            errorMessage(nextError),
          );
          return false;
        }
      }),
    );
    assertMobileSourceInstallActive(signal, isAccountMutationBlocked);
    if (repaired.some(Boolean)) emitMobileDataChanged("sources");
  }
  if (updateSources.length === 0) return [];

  const updatedNames = await Promise.all(
    updateSources.map(async (source) => {
      try {
        const saved = await saveMobileRegistrySourceInstall(store, source, {
          signal,
          updateOnly: true,
        });
        return saved ? source.name : null;
      } catch (nextError) {
        if (isMobileSourceInstallCancellation(nextError)) throw nextError;
        console.warn(
          `[MobileSources] Failed to update ${source.registryId}:${source.id}:`,
          errorMessage(nextError),
        );
        return null;
      }
    }),
  );
  assertMobileSourceInstallActive(signal, isAccountMutationBlocked);
  return updatedNames.filter((name): name is string => name !== null);
}

export function useAvailableSources(
  options: {
    /**
     * Screens that only need the catalog for one section pass `false` while
     * that section is closed, so opening Settings never starts registry
     * discovery on its own.
     */
    enabled?: boolean;
  } = {},
): LoadState<MobileRegistrySource[]> & {
  sourceUpdateNotice: MobileSourceUpdateNotice | null;
  /** Installed sources whose directory lists a newer version. */
  sourceUpdates: MobileRegistrySource[];
  /** Installs every pending update now; resolves with the updated names. */
  updateInstalledSources: () => Promise<string[]>;
  networkAccessState: NemuNetworkAccessState;
  catalogCachedAt: number | null;
} {
  const enabled = options.enabled ?? true;
  const store = useMobileDataStore();
  const [data, setData] = useState<MobileRegistrySource[]>([]);
  // A disabled consumer never starts a load, so it must not report one either.
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [sourceUpdateNotice, setSourceUpdateNotice] =
    useState<MobileSourceUpdateNotice | null>(null);
  const [catalogCachedAt, setCatalogCachedAt] = useState<number | null>(null);
  const [sourceUpdates, setSourceUpdates] = useState<MobileRegistrySource[]>(
    [],
  );
  const [networkAccessState, setNetworkAccessState] =
    useState<NemuNetworkAccessState>(() =>
      Platform.OS === "ios"
        ? NemuAidokuModule.getNetworkAccessState()
        : "notRestricted",
    );
  const reloadAbortRef = useRef<AbortController | null>(null);
  const reloadRunRef = useRef(0);
  const dataRef = useRef(data);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const runReloadOnce = useCallback(
    async (ttlMs: number) => {
      reloadAbortRef.current?.abort();
      const controller = new AbortController();
      const run = reloadRunRef.current + 1;
      reloadRunRef.current = run;
      reloadAbortRef.current = controller;
      const isCurrent = () =>
        reloadAbortRef.current === controller && reloadRunRef.current === run;
      const hasPaintedData = dataRef.current.length > 0;
      try {
        if (!hasPaintedData) {
          setLoading(true);
        }
        setError(null);
        setSourceUpdateNotice(null);

        // Stale-while-revalidate: paint the persisted catalog immediately so
        // cold starts and offline launches see a usable source list while the
        // network refresh is still in flight.
        if (!hasPaintedData) {
          const cachedSnapshot = await loadCachedRegistryIndexSnapshot();
          const cached = cachedSnapshot?.sources ?? (await loadCachedRegistryIndex());
          if (!isCurrent()) return;
          if (cached && cached.length > 0) {
            setData(cached);
            setCatalogCachedAt(cachedSnapshot?.savedAt ?? null);
            setLoading(false);
          } else {
            // Nothing cached yet (first launch, offline): the bundled snapshot
            // of the recommended directory keeps the list usable.
            const fallback = getNemuRecommendedDirectoryFallbackSources();
            if (fallback.length > 0) {
              setData(fallback);
              setLoading(false);
            }
          }
        }

        const { fetchId, value: sources } = await registryCatalogScheduler.fetch(
          (signal) => loadMobileRegistryCatalog(store, signal),
          { ttlMs, signal: controller.signal },
        );

        // Paint the fresh catalog before downloading update packages so slow
        // or sequential-feeling updates can't hold the list hostage.
        if (!isCurrent()) return;
        setSourceUpdateNotice(null);
        setCatalogCachedAt(null);
        setData(
          (current) =>
            stabilizeListReferences(
              current,
              sources,
              (source) => `${source.registryId}:${source.id}`,
            ) as MobileRegistrySource[],
        );

        // Refreshing the directories and updating installed sources are two
        // steps: with auto-update off the user decides when installed sources
        // are replaced (`updateInstalledSources`), and a new source appearing
        // in a directory is never installed either way.
        const autoUpdate = isMobileSourceAutoUpdateEnabled(
          await store.getSettings(),
        );
        setSourceUpdates(
          findMobileSourceUpdates(
            await store.getInstalledSources(),
            sources,
          ),
        );
        if (!autoUpdate) return;
        const pass = await registryCatalogScheduler.runUpdatePass(
          fetchId,
          // The pass runs on the scheduler's own signal: this consumer
          // unmounting must not cancel the install pass every other consumer
          // is waiting on (and permanently mark this snapshot as passed).
          (passSignal) =>
            runMobileRegistrySourceUpdatePass(store, sources, passSignal),
          { signal: controller.signal },
        );
        if (!isCurrent() || !pass.ran) return;
        const names = pass.value ?? [];
        if (names.length > 0) {
          emitMobileDataChanged("sources");
          setSourceUpdateNotice({ id: Date.now(), names });
          setSourceUpdates([]);
        }
      } catch (nextError) {
        if (isCurrent() && !isMobileSourceInstallCancellation(nextError)) {
          setError(errorMessage(nextError));
        }
        throw nextError;
      } finally {
        if (isCurrent()) {
          reloadAbortRef.current = null;
          setLoading(false);
        }
      }
    },
    [store],
  );

  // A newer reload aborts the one in flight (the foreground stale check, a
  // connectivity change, a second pull). The superseded caller (typically the
  // user's own refresh) must not see that cancellation as a failure: its
  // promise is handed over to the superseding reload and settles with that
  // run's result instead.
  const latestReloadRef = useRef<Promise<void> | null>(null);
  const runReload = useCallback(
    (ttlMs: number) => {
      const started = runReloadOnce(ttlMs);
      latestReloadRef.current = started;
      return followMobileSupersedingReload(started, () => latestReloadRef.current);
    },
    [runReloadOnce],
  );

  // The public reload is always an explicit user action (pull-to-refresh, an
  // error retry), so it bypasses the shared freshness window.
  const reload = useCallback(() => runReload(0), [runReload]);

  // Adding, removing or toggling a directory changes what the catalog is.
  const directoriesRevision = useMobileDataRevision(["registries"]);
  const seenDirectoriesRevision = useRef(directoriesRevision);
  useEffect(() => {
    if (seenDirectoriesRevision.current === directoriesRevision) return;
    seenDirectoriesRevision.current = directoriesRevision;
    if (enabled) ignoreReloadError(reload);
  }, [directoriesRevision, enabled, reload]);

  // Explicit "update installed sources": installs every pending update now,
  // whatever the auto-update preference says.
  const updateInstalledSources = useCallback(async (): Promise<string[]> => {
    const pending = dataRef.current;
    const names = await runMobileRegistrySourceUpdatePass(
      store,
      pending,
      new AbortController().signal,
    );
    if (names.length > 0) {
      emitMobileDataChanged("sources");
      setSourceUpdateNotice({ id: Date.now(), names });
    }
    setSourceUpdates(
      findMobileSourceUpdates(await store.getInstalledSources(), pending),
    );
    return names;
  }, [store]);

  useEffect(() => {
    if (!enabled) {
      // Disabling mid-load aborts the run, and the aborted run's `finally`
      // sees a stale `isCurrent()` so it never clears the flag. Without this
      // a consumer that closes its section while the catalog is still loading
      // reports `loading: true` until it is re-enabled.
      setLoading(false);
      return;
    }
    const reloadIfStale = () =>
      ignoreReloadError(() =>
        runReload(MOBILE_REGISTRY_CATALOG_FRESHNESS_MS),
      );
    reloadIfStale();

    let previousAppState = AppState.currentState;
    const appStateSubscription = AppState.addEventListener(
      "change",
      (nextAppState) => {
        const returnedToForeground =
          previousAppState !== "active" && nextAppState === "active";
        previousAppState = nextAppState;
        // The freshness window itself is shared, so a second mounted consumer
        // returning to the foreground cannot re-trigger the fetch.
        if (returnedToForeground) reloadIfStale();
      },
    );

    // A load that failed while offline self-heals as soon as connectivity
    // returns, instead of waiting for the user to background the app or find
    // a retry button.
    let previousConnectivity: MobileConnectivityStatus | null = null;
    void getNetworkStateAsync()
      .then((state) => {
        if (previousConnectivity === null) {
          previousConnectivity = classifyMobileNetworkState(state);
        }
      })
      .catch(() => undefined);
    const connectivitySubscription = addNetworkStateListener((state) => {
      const next = classifyMobileNetworkState(state);
      const shouldRetry = shouldRetryAfterMobileConnectivityChange({
        previous: previousConnectivity,
        next,
      });
      previousConnectivity = next;
      if (shouldRetry) ignoreReloadError(reload);
    });

    let cellularSubscription: { remove: () => void } | null = null;
    if (Platform.OS === "ios") {
      let previousNetworkAccessState = NemuAidokuModule.getNetworkAccessState();
      setNetworkAccessState(previousNetworkAccessState);
      cellularSubscription = NemuAidokuModule.addListener(
        "nemuNetworkAccessChanged",
        ({ state }) => {
          const shouldRetry =
            state === "notRestricted" &&
            previousNetworkAccessState !== "notRestricted";
          previousNetworkAccessState = state;
          setNetworkAccessState(state);
          if (shouldRetry) ignoreReloadError(reload);
        },
      );
    }

    return () => {
      cellularSubscription?.remove();
      connectivitySubscription.remove();
      appStateSubscription.remove();
      reloadAbortRef.current?.abort();
      reloadAbortRef.current = null;
      reloadRunRef.current += 1;
    };
  }, [enabled, reload, runReload]);

  return {
    data,
    loading,
    error,
    reload,
    sourceUpdateNotice,
    sourceUpdates,
    updateInstalledSources,
    networkAccessState,
    catalogCachedAt,
  };
}

/**
 * A source package is an unbounded download over whatever connection the phone
 * happens to have. Bound it so a stalled cellular transfer cannot hold the
 * install sheet open forever.
 */
export const MOBILE_SOURCE_INSTALL_TIMEOUT_MS = 60_000;

export function isMobileSourceInstallCancellation(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function useSourceInstaller(): {
  installingKey: string | null;
  installSource: (source: MobileRegistrySource) => Promise<void>;
  /** Aborts the in-flight package download, if any. */
  cancelInstall: () => void;
  uninstallSource: (source: MobileRegistrySource) => Promise<void>;
} {
  const store = useMobileDataStore();
  const [installingKey, setInstallingKey] = useState<string | null>(null);
  const installAbortRef = useRef<AbortController | null>(null);

  const cancelInstall = useCallback(() => {
    const controller = installAbortRef.current;
    installAbortRef.current = null;
    setInstallingKey(null);
    controller?.abort();
  }, []);

  useEffect(() => {
    return () => {
      installAbortRef.current?.abort();
      installAbortRef.current = null;
    };
  }, []);

  const installSource = useCallback(
    async (source: MobileRegistrySource) => {
      const key = makeSourceKey(source.registryId, source.id);
      const startedAt = markMobilePerformance("source.install.action.start", {
        key,
      });
      // A second install replaces the first; never leave an orphaned download
      // running against a controller nobody can reach.
      installAbortRef.current?.abort();
      const controller = new AbortController();
      installAbortRef.current = controller;
      const armTimeout = () =>
        setTimeout(() => {
          controller.abort(
            new MobileSourceOperationTimeoutError(
              "Source installation timed out.",
            ),
          );
        }, MOBILE_SOURCE_INSTALL_TIMEOUT_MS);
      let timeout = armTimeout();
      // Time spent suspended in the background is not a stalled transfer:
      // the deadline starts over when the app is back (the interrupted
      // download is retried once then, `runMobileHttpRequestWithRetry`).
      let wentToBackground = false;
      const appStateSubscription = AppState.addEventListener(
        "change",
        (next) => {
          if (next === "background") wentToBackground = true;
          if (next !== "active" || !wentToBackground || controller.signal.aborted) {
            return;
          }
          wentToBackground = false;
          clearTimeout(timeout);
          timeout = armTimeout();
        },
      );
      setInstallingKey(key);
      try {
        await runAfterMobileInteractions(() =>
          saveMobileRegistrySourceInstall(store, source, {
            signal: controller.signal,
          }),
        );
        emitMobileDataChanged("sources");
        measureMobilePerformance("source.install.action.complete", startedAt, {
          key,
        });
      } finally {
        clearTimeout(timeout);
        appStateSubscription.remove();
        if (installAbortRef.current === controller) {
          installAbortRef.current = null;
        }
        setInstallingKey(null);
      }
    },
    [store],
  );

  const uninstallSource = useCallback(
    async (source: MobileRegistrySource) => {
      const key = makeSourceKey(source.registryId, source.id);
      const startedAt = markMobilePerformance("source.uninstall.action.start", {
        key,
      });
      setInstallingKey(key);
      try {
        await runAfterMobileInteractions(async () => {
          const installedSources = await store.getInstalledSources();
          const existing =
            findMobileInstalledSourceForRegistrySource(
              installedSources,
              source,
            ) ?? (await store.getInstalledSource(key));
          const removeId = existing?.id ?? key;
          await clearCachedSourcePackage(
            resolveMobileSourcePackageCacheKey(
              existing ? normalizeInstalledSource(existing) : null,
            ),
          );
          // Evict the live session too — an uninstalled source must not stay
          // runnable from the session cache until its idle TTL expires.
          defaultMobileSourceSessionCache.remove(
            existing
              ? makeMobileRuntimeSourceKey(normalizeInstalledSource(existing))
              : key,
          );
          await clearMobileAidokuSandboxDataForSource(
            existing
              ? makeMobileRuntimeSourceKey(normalizeInstalledSource(existing))
              : key,
          );
          clearMobileSourceImageRequestCache();
          const settingsKeys = existing
            ? getMobileInstalledSourceSettingsKeys(existing)
            : [key];
          await removeMobileSourceAfterSettingsCleanup({
            settingsKeys,
            resetSourceSettings: (settingsKey) =>
              store.resetSourceSettings(settingsKey),
            clearSourceDetailCache: () =>
              clearMobileSourceDetailCacheForSource(
                existing
                  ? makeMobileRuntimeSourceKey(
                      normalizeInstalledSource(existing),
                    )
                  : key,
              ),
            removeInstalledSource: () =>
              store.removeInstalledSource(
                removeId,
                existing?.registryId ?? source.registryId,
              ),
          });
        });
        emitMobileDataChanged("sources");
        emitMobileDataChanged("sourceSettings");
        measureMobilePerformance(
          "source.uninstall.action.complete",
          startedAt,
          {
            key,
          },
        );
      } finally {
        setInstallingKey(null);
      }
    },
    [store],
  );

  return { installingKey, installSource, cancelInstall, uninstallSource };
}

export function useInstalledSourceDisabler(): {
  togglingSourceId: string | null;
  setSourceDisabled: (
    source: InstalledSource,
    disabled: boolean,
  ) => Promise<void>;
} {
  const store = useMobileDataStore();
  const [togglingSourceId, setTogglingSourceId] = useState<string | null>(null);

  const setSourceDisabled = useCallback(
    async (source: InstalledSource, disabled: boolean) => {
      setTogglingSourceId(source.id);
      try {
        const changed = await setMobileInstalledSourceDisabled(
          store,
          source,
          disabled,
          (evicted) => {
            defaultMobileSourceSessionCache.remove(
              makeMobileRuntimeSourceKey(normalizeInstalledSource(evicted)),
            );
          },
        );
        if (!changed) return;
        // Also emits the "sources" scope, so every installed-source consumer
        // reloads alongside the settings screen.
        emitMobileSettingsDataChanged({ installedSourcesChanged: true });
      } finally {
        setTogglingSourceId(null);
      }
    },
    [store],
  );

  return { togglingSourceId, setSourceDisabled };
}
