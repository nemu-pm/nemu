import type { SyncSnapshotResourceKey } from "@nemu/core";
import type { MobileReaderPageSpacing } from "@/lib/mobileReaderPageSpacing";

export {
  makeChapterProgressId,
  makeCollectionItemId,
  makeMangaProgressId,
  makeSourceLinkId,
} from "@nemu/core";

export type ChapterSummary = {
  id: string;
  title?: string;
  chapterNumber?: number;
  volumeNumber?: number;
  dateUploaded?: number;
  locked?: boolean;
  lang?: string;
  /** Scanlation group, when the source names one. */
  scanlator?: string;
  /** The chapter's web page, when the source gives one (share, copy link). */
  url?: string;
};

export type ExternalIds = {
  mangaUpdates?: number;
  aniList?: number;
  mal?: number;
};

export type MangaMetadata = {
  title: string;
  cover?: string;
  authors?: string[];
  description?: string;
  tags?: string[];
  status?: number;
  url?: string;
};

export type InstalledSource = {
  id: string;
  registryId: string;
  sourceKind?: "aidoku" | "tachiyomi";
  sourceId?: string;
  name?: string;
  icon?: string;
  languages?: string[];
  contentRating?: number;
  /**
   * SPDX-style licence of the content ("CC-BY-4.0"), copied from the
   * directory entry at install. Local only: cloud sync does not carry it, so
   * readers fall back to the catalog (see getMobileInstalledSourceContentLicense).
   */
  contentLicense?: string;
  hasAuthentication?: boolean;
  hasCloudflare?: boolean;
  downloadUrl?: string;
  packageUri?: string | null;
  packageCacheKey?: string | null;
  packageMetadata?: SourcePackageMetadata | null;
  version: number;
  updatedAt?: number;
  removed?: boolean;
  /** User-disabled install: kept and synced, but never run. */
  disabled?: boolean;
  /**
   * Set only on a built-in self-hosted server source (Komga, Kavita,
   * Suwayomi). The server address syncs with the row; the login never does
   * (it lives in this device's secure storage), so another device shows the
   * source as needing a sign-in.
   */
  selfHosted?: { kind: "komga" | "kavita" | "suwayomi"; server: string };
};

export type SourcePackageListing = {
  id: string;
  name: string;
  kind?: 0 | 1;
};

export type SourcePackageField = {
  id?: string;
  /** Check-filter choice label; distinct from the section title. */
  name?: string;
  title: string;
  type: string;
  hideFromHeader?: boolean;
  optionCount?: number;
  options?: string[];
  ids?: string[];
  placeholder?: string;
  default?: boolean | number | { index: number; ascending: boolean };
  canAscend?: boolean;
  canExclude?: boolean;
};

export type SourcePackageSetting = {
  key: string;
  title: string;
  type: string;
  subtitle?: string;
  footer?: string;
  optionCount?: number;
  values?: string[];
  titles?: string[];
  /** Array-backed single-choice mode used by Aidoku multi-single-select. */
  single?: boolean;
  default?: string | string[] | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  formatValue?: (value: number) => string;
  placeholder?: string;
  secure?: boolean;
  requires?: string;
  requiresFalse?: string;
  requiresFeature?: string;
  /**
   * App-defined (reader plugin) settings only — never read from a source
   * package: the feature uses nemu's servers, so signed out the row stays
   * visible but disabled (see `applyMobileReaderPluginSignInState`).
   */
  requiresSignIn?: boolean;
  /** Shown but not editable (set by the app, never by a source package). */
  disabled?: boolean;
  notification?: string;
  refreshes?: Array<"content" | "listings" | "settings" | "filters">;
  action?: string;
  url?: string;
  urlKey?: string;
  method?: "basic" | "web" | "oauth";
  logoutTitle?: string;
  localStorageKeys?: string[];
  useEmail?: boolean;
  /**
   * `Setting::Login { clear_cookies_on_log_out }` in aidoku-rs: drop the
   * source's native cookie jars on logout, not just its stored credentials.
   */
  clearCookiesOnLogOut?: boolean;
  external?: boolean;
  destructive?: boolean;
  confirmTitle?: string;
  confirmMessage?: string;
  callbackScheme?: string;
  tokenUrl?: string;
  pkce?: boolean;
  info?: string;
  icon?: {
    type?: "system" | "url";
    name?: string;
    url?: string;
    color?: string;
  };
  items?: SourcePackageSetting[];
};

export type SourcePackageMetadata = {
  sourceId: string;
  name: string;
  version: number;
  languages?: string[];
  contentRating?: number;
  urls?: string[];
  listings: SourcePackageListing[];
  filters: SourcePackageField[];
  settings: SourcePackageSetting[];
  hasWasm: boolean;
  /**
   * The runtime's last answer to "search only?" (no home, no listings), kept
   * so the browse page opens in its final chrome. Absent until the source has
   * run once; a package update drops it with the rest of the runtime fields.
   */
  onlySearch?: boolean;
};

export type ReadingMode = "rtl" | "ltr" | "scrolling";
/** The reading-mode setting: a mode, or the source's direction per title. */
export type ReadingModeSetting = ReadingMode | "auto";
export type PagePairingMode = "manga" | "book";
export type ThemePreference = "system" | "light" | "dark";
export type AppLanguage = "en" | "zh" | "ja";
export type MetadataLanguagePreference = "auto" | AppLanguage;

export type ReaderPluginSettings = {
  enabled?: boolean;
  values?: Record<string, unknown>;
  updatedAt?: number;
};

export type UserSettings = {
  installedSources: InstalledSource[];
  appLanguage?: AppLanguage;
  metadataLanguagePreference?: MetadataLanguagePreference;
  /** Before Automatic; read only when `readerReadingMode` is unset. */
  readingMode?: ReadingMode;
  readerReadingMode?: ReadingModeSetting;
  readerScrollWidthPct?: number;
  /** Space between pages when scrolling, per title (set in the reader). Absent titles use "auto". */
  readerTitleScrollPageSpacing?: Record<string, MobileReaderPageSpacing>;
  readerTwoPageMode?: boolean;
  /**
   * Page layout for paged reading: single, double or auto (a spread when the
   * window is wide enough). Supersedes `readerTwoPageMode`, which stays read
   * as the fallback for profiles saved before the three-way choice.
   */
  readerSpreadMode?: "single" | "double" | "auto";
  /**
   * Page fit for paged reading, remembered per window shape (narrow, wide,
   * large) rather than per title. Absent shapes use "page" (the whole page).
   */
  readerFitModes?: Partial<Record<"narrow" | "wide" | "large", "page" | "width" | "height" | "fill">>;
  readerPagePairingMode?: PagePairingMode;
  /**
   * Spread pairing: automatic (from the pages' binding margins), the cover
   * alone or the cover paired. Supersedes `readerPagePairingMode`, read as
   * the fallback for profiles saved before it.
   */
  readerSpreadPairing?: "auto" | "cover-alone" | "cover-paired";
  /**
   * "Shift by One Page", per manga (`mobileReaderPairingShiftKey`): the
   * latest choice, which a chapter without its own takes, and each chapter's.
   */
  readerPairingShifts?: Record<string, { chapters?: Record<string, boolean>; learned?: boolean; shift?: boolean }>;
  /**
   * Around the page: white, black, or the page's own border colour. Absent
   * (never chosen) reads as white; a stored value is never rewritten.
   */
  readerPageBackground?: "black" | "white" | "page";
  /** 翻页: curl (default) or slide. */
  readerPageTurn?: "curl" | "slide" | "push";
  readerProcessPageImages?: boolean;
  themePreference?: ThemePreference;
  searchSelectedSourceIds?: string[];
  readerPlugins?: Record<string, ReaderPluginSettings>;
  mobileWelcomeCompleted?: boolean;
  /**
   * Set once the source-directory list has been seeded (nemu recommended) and
   * the legacy Community/ZH directories have been migrated for profiles that
   * installed from them. Without it a removed migrated directory would be
   * re-created on every launch.
   */
  sourceDirectoriesSeeded?: boolean;
  /**
   * Install updates for sources whose directory lists a newer version as soon
   * as the catalog is refreshed; `undefined` means enabled (the long-standing
   * behaviour). Refreshing a directory never installs new sources either way.
   */
  autoUpdateSources?: boolean;
  /** Master switch for transient haptic feedback; `undefined` means enabled. */
  hapticsFeedbackEnabled?: boolean;
  /** End-of-chapter check animation; `undefined` means disabled. */
  chapterCompleteCelebration?: boolean;
  /** Keep the screen awake while reading; `undefined` means enabled. */
  readerKeepAwake?: boolean;
  /** What the Duo's outer display shows in the reader; `undefined` means the cover. */
  readerOuterDisplayView?: "cover" | "pages";
  /** A tap with every page turn; `undefined` means disabled. */
  readerPageTurnHaptics?: boolean;
  /** Swipe the left edge for brightness; `undefined` means disabled. */
  readerBrightnessSwipe?: boolean;
  /** Lock the reader to portrait; `undefined` means disabled. */
  readerLockPortrait?: boolean;
  /** Outer foldable display: keep the physical camera clear (default false: full screen). */
  readerAvoidCamera?: boolean;
  /** Library: blur the covers of titles from sources rated NSFW; `undefined` means off. */
  libraryBlurNsfwCovers?: boolean;
  /**
   * Library: the reader's own blur choice per library item (true: blurred),
   * used while `libraryBlurNsfwCovers` is on. Absent when it matches the setting.
   */
  libraryCoverBlurChoices?: Record<string, boolean>;
  mobileChapterListPreferences?: Record<
    string,
    {
      sortDirection: "asc" | "desc";
      unreadOnly: boolean;
      languages: string[];
    }
  >;
};

/**
 * Durable, account-scoped outcome of the bounded cloud snapshot collector.
 *
 * The state deliberately carries no auth subject. Native stores live inside an
 * already account-scoped SQLite profile, and Expo web uses a hashed profile
 * storage key. Keeping the subject out of this record prevents diagnostics from
 * becoming another surface that can disclose account identity.
 */
export type MobileSyncSnapshotState = {
  status: "healthy" | "budget-exceeded";
  generation: number;
  origin: "foreground" | "background";
  resourceKey?: SyncSnapshotResourceKey | "total";
  totalRows?: number;
  totalEstimatedBytes?: number;
  /** Durable per-profile transition order. Stores normalize this with a
   * monotonic clock, so it must not be interpreted as wall-clock telemetry. */
  observedAt: number;
};

const MOBILE_SYNC_SNAPSHOT_RESOURCE_KEYS = new Set<
  SyncSnapshotResourceKey | "total"
>([
  "libraryItems",
  "sourceLinks",
  "collections",
  "collectionItems",
  "chapterProgress",
  "mangaProgress",
  "settings",
  "total",
]);

function isOptionalNonNegativeSafeInteger(value: unknown): boolean {
  return (
    value === undefined ||
    (Number.isSafeInteger(value) && (value as number) >= 0)
  );
}

export function isMobileSyncSnapshotState(
  value: unknown,
): value is MobileSyncSnapshotState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<MobileSyncSnapshotState>;
  return (
    (candidate.status === "healthy" ||
      candidate.status === "budget-exceeded") &&
    Number.isSafeInteger(candidate.generation) &&
    (candidate.generation ?? -1) >= 0 &&
    (candidate.origin === "foreground" || candidate.origin === "background") &&
    (candidate.resourceKey === undefined ||
      MOBILE_SYNC_SNAPSHOT_RESOURCE_KEYS.has(candidate.resourceKey)) &&
    isOptionalNonNegativeSafeInteger(candidate.totalRows) &&
    isOptionalNonNegativeSafeInteger(candidate.totalEstimatedBytes) &&
    Number.isFinite(candidate.observedAt) &&
    (candidate.observedAt ?? -1) >= 0
  );
}

export type LocalSourceSettings = {
  sourceKey: string;
  values: Record<string, unknown>;
  updatedAt: number;
};

export type SourceRegistry =
  | {
      id: string;
      name: string;
      type: "builtin";
    }
  | {
      id: string;
      name: string;
      type: "url";
      url: string;
      /** Shipped with the app: can be disabled but not removed. */
      builtIn?: boolean;
      /** Skipped by catalog loads and source updates; absent means enabled. */
      disabled?: boolean;
      addedAt?: number;
      /** The user typed `name`: catalog refreshes never replace it. */
      customName?: boolean;
      /**
       * Sync clock of the last change. Set only by the sync layer: a row that
       * arrives with one came from the cloud and is not pushed back.
       */
      updatedAt?: number;
    };

export type UserOverrides = {
  metadata?: Partial<MangaMetadata> | null;
  coverUrl?: string | null;
};

export type LocalLibraryItem = {
  libraryItemId: string;
  metadata: MangaMetadata;
  externalIds?: ExternalIds;
  inLibrary: boolean;
  overrides?: UserOverrides;
  sourceOrder?: string[];
  createdAt: number;
  updatedAt: number;
};

export type LocalSourceLink = {
  id: string;
  libraryItemId: string;
  registryId: string;
  sourceId: string;
  sourceMangaId: string;
  latestChapter?: ChapterSummary;
  latestChapterSortKey?: string;
  latestFetchedAt?: number;
  updateAckChapter?: ChapterSummary;
  updateAckChapterSortKey?: string;
  updateAckAt?: number;
  createdAt: number;
  updatedAt: number;
  removed?: boolean;
};

export type LocalChapterProgress = {
  id: string;
  registryId: string;
  sourceId: string;
  sourceMangaId: string;
  sourceChapterId: string;
  libraryItemId?: string;
  progress: number;
  total: number;
  completed: boolean;
  lastReadAt: number;
  chapterNumber?: number;
  volumeNumber?: number;
  chapterTitle?: string;
  /** Normalized position inside a single logical long-strip page. */
  intraPageProgress?: number;
  /** Content identity that must match before `intraPageProgress` is restored. */
  intraPageContentIdentity?: string;
  /** Sync clock of the newest Mark as Unread; reading before it is discarded. */
  resetAt?: number;
  updatedAt: number;
};

export type LocalMangaProgress = {
  id: string;
  registryId: string;
  sourceId: string;
  sourceMangaId: string;
  libraryItemId?: string;
  lastReadAt: number;
  lastReadSourceChapterId?: string;
  lastReadChapterNumber?: number;
  lastReadVolumeNumber?: number;
  lastReadChapterTitle?: string;
  updatedAt: number;
};

export type LocalCollection = {
  collectionId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  removed?: boolean;
};

export type LocalCollectionItem = {
  collectionId: string;
  libraryItemId: string;
  addedAt: number;
  updatedAt: number;
  removed?: boolean;
};

export type LibraryEntry = {
  item: LocalLibraryItem;
  sources: LocalSourceLink[];
};

// Library view helpers are single-sourced in `@nemu/core/library` (structural
// types accept both apps' concrete LibraryEntry/LocalSourceLink). Re-exported
// here so existing `@/data/schema` imports keep working unchanged.
export {
  getEntryTitle,
  getEntryCover,
  sourceHasUpdate,
  entryHasAnyUpdate,
} from "@nemu/core/library";
