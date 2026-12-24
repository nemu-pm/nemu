import { boundedLegacySyncTimestamp } from "@nemu/core";
import {
  makeChapterProgressId,
  makeSourceLinkId,
  type ChapterSummary,
  type InstalledSource,
  type LocalChapterProgress,
  type LocalCollection,
  type LocalCollectionItem,
  type LocalLibraryItem,
  type LocalSourceLink,
  type MangaMetadata,
} from "@/data/schema";
import { makeSourceKey, parseSourceKey } from "@/sources/aidokuRegistry";
import { normalizeInstalledSource } from "@/sources/mobileSourceRuntime";
import {
  getMobileInstalledSourceRegistryKeys,
  getMobileInstalledSourceRegistryRef,
} from "@/lib/mobileInstalledSourceKeys";
import { makeChapterSortKey } from "@/lib/mobileLibraryDetails";
import type {
  AidokuBackup,
  AidokuBackupChapter,
  AidokuBackupHistory,
  AidokuBackupManga,
} from "./backup";

/** A catalog entry, from a directory already added or one the backup lists. */
export type AidokuImportCatalogSource = {
  id: string;
  registryId: string;
  sourceKind?: "aidoku" | "tachiyomi";
};

/** A source list from the backup that nemu does not have yet, already fetched. */
export type AidokuImportNewDirectory = {
  id: string;
  name: string;
  url: string;
  sources: readonly AidokuImportCatalogSource[];
};

export type AidokuImportState = {
  installedSources: readonly InstalledSource[];
  /** The catalog of the directories nemu already has. */
  catalog: readonly AidokuImportCatalogSource[];
  newDirectories: readonly AidokuImportNewDirectory[];
  /** Tombstones included. */
  libraryItems: readonly LocalLibraryItem[];
  /** Tombstones included. */
  sourceLinks: readonly LocalSourceLink[];
  collections: readonly LocalCollection[];
  collectionItems: readonly LocalCollectionItem[];
  chapterProgress: readonly LocalChapterProgress[];
};

export type AidokuImportOptions = {
  /** Add `newDirectories` first, so their sources resolve. */
  addDirectories: boolean;
  /** Sync clock for the rows written now (`nextSyncTimestamp()`). */
  now: number;
  newCollectionId: () => string;
};

/** How an Aidoku source id was matched in nemu. */
type ResolvedSource = {
  registryId: string;
  sourceId: string;
  /** Every `registryId:sourceId` an existing link may use for this source. */
  keys: ReadonlySet<string>;
  installed: boolean;
};

export type AidokuImportMissingSource = {
  sourceId: string;
  titles: number;
  chapters: number;
};

export type AidokuImportPlan = {
  /** Library items and links to save, in the order the app's add does. */
  library: Array<{ item: LocalLibraryItem; link: LocalSourceLink }>;
  /** Backup titles already in the nemu library (left as they are). */
  libraryExisting: number;
  /** Titles whose source is known to a directory but not installed. */
  titlesNotInstalled: number;
  collectionsToCreate: LocalCollection[];
  /** Backup categories that matched a nemu collection by name. */
  collectionsMatched: number;
  collectionAdditions: Array<{ collectionId: string; libraryItemIds: string[] }>;
  /** Chapter rows to save, oldest read first so the newest sets Continue. */
  chapterProgress: LocalChapterProgress[];
  /** History rows nemu already has as recent or more recent. */
  chapterProgressExisting: number;
  directoriesToAdd: string[];
  /** Sources no installed source or directory has; their rows are skipped. */
  missingSources: AidokuImportMissingSource[];
  skippedTitles: number;
  skippedChapters: number;
};

const AIDOKU_STATUS_VALUES = new Set([1, 2, 3, 4]);

function mangaKey(sourceId: string, mangaId: string): string {
  return `${sourceId}\u0000${mangaId}`;
}

function chapterKey(sourceId: string, mangaId: string, chapterId: string): string {
  return `${sourceId}\u0000${mangaId}\u0000${chapterId}`;
}

/** Collections merge by name, as a person reads them. */
function collectionNameKey(name: string): string {
  return name.trim().normalize("NFC").toLocaleLowerCase();
}

/** A backup event time no later than now, else undefined. */
function eventTime(value: number | undefined, now: number): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0 || value > now) {
    return undefined;
  }
  return Math.floor(value);
}

function isRunnableAidokuSource(source: InstalledSource): boolean {
  if (source.removed || source.selfHosted) return false;
  return normalizeInstalledSource(source).sourceKind !== "tachiyomi";
}

/** The ids an installed source answers to, as Aidoku would name it. */
function installedSourceAidokuIds(source: InstalledSource): Set<string> {
  const ids = new Set<string>();
  const add = (id: string | undefined) => {
    if (id) ids.add(id);
  };
  add(source.sourceId);
  add(source.packageMetadata?.sourceId);
  add(normalizeInstalledSource(source).sourceId);
  add(getMobileInstalledSourceRegistryRef(source).sourceId);
  return ids;
}

function createSourceResolver(state: AidokuImportState, options: AidokuImportOptions) {
  const installed = state.installedSources.filter(isRunnableAidokuSource);
  const catalog: AidokuImportCatalogSource[] = [
    ...state.catalog,
    ...(options.addDirectories ? state.newDirectories.flatMap((directory) => directory.sources) : []),
  ].filter((source) => source.sourceKind !== "tachiyomi");
  const cache = new Map<string, ResolvedSource | null>();

  return (aidokuSourceId: string): ResolvedSource | null => {
    const cached = cache.get(aidokuSourceId);
    if (cached !== undefined) return cached;
    let resolved: ResolvedSource | null = null;
    // An enabled install first; a disabled one still keeps its links.
    const matches = installed.filter((source) => installedSourceAidokuIds(source).has(aidokuSourceId));
    const match = matches.find((source) => !source.disabled) ?? matches[0];
    if (match) {
      const ref = getMobileInstalledSourceRegistryRef(match);
      const keys = new Set<string>([makeSourceKey(ref.registryId, ref.sourceId)]);
      for (const key of getMobileInstalledSourceRegistryKeys(match)) {
        const parsed = parseSourceKey(key);
        keys.add(
          parsed.registryId === "unknown"
            ? makeSourceKey(ref.registryId, key)
            : makeSourceKey(parsed.registryId, parsed.sourceId),
        );
      }
      resolved = { ...ref, keys, installed: true };
    } else {
      const entry = catalog.find((source) => source.id === aidokuSourceId);
      if (entry) {
        resolved = {
          registryId: entry.registryId,
          sourceId: entry.id,
          keys: new Set([makeSourceKey(entry.registryId, entry.id)]),
          installed: false,
        };
      }
    }
    cache.set(aidokuSourceId, resolved);
    return resolved;
  };
}

function metadataFor(mangaId: string, manga: AidokuBackupManga | undefined): MangaMetadata {
  const authors = [...new Set([manga?.author, manga?.artist].filter((name): name is string => Boolean(name)))];
  const metadata: MangaMetadata = { title: manga?.title ?? mangaId };
  if (manga?.cover) metadata.cover = manga.cover;
  if (authors.length > 0) metadata.authors = authors;
  if (manga?.desc) metadata.description = manga.desc;
  if (manga?.tags) metadata.tags = manga.tags;
  if (manga?.status !== undefined && AIDOKU_STATUS_VALUES.has(manga.status)) {
    metadata.status = manga.status;
  }
  if (manga?.url) metadata.url = manga.url;
  return metadata;
}

function chapterSummary(chapter: AidokuBackupChapter): ChapterSummary {
  const summary: ChapterSummary = { id: chapter.id };
  if (chapter.title) summary.title = chapter.title;
  if (chapter.chapter !== undefined && chapter.chapter >= 0) summary.chapterNumber = chapter.chapter;
  if (chapter.volume !== undefined && chapter.volume >= 0) summary.volumeNumber = chapter.volume;
  if (chapter.lang) summary.lang = chapter.lang;
  if (chapter.scanlator) summary.scanlator = chapter.scanlator;
  return summary;
}

/** One row per chapter: the latest read, with the furthest page and any finish. */
function collapseHistory(history: readonly AidokuBackupHistory[]): AidokuBackupHistory[] {
  const byChapter = new Map<string, AidokuBackupHistory>();
  for (const entry of history) {
    const key = chapterKey(entry.sourceId, entry.mangaId, entry.chapterId);
    const current = byChapter.get(key);
    if (!current) {
      byChapter.set(key, entry);
      continue;
    }
    const newer = (entry.dateRead ?? 0) > (current.dateRead ?? 0) ? entry : current;
    byChapter.set(key, {
      ...newer,
      progress: Math.max(entry.progress ?? 0, current.progress ?? 0) || undefined,
      total: Math.max(entry.total ?? 0, current.total ?? 0) || undefined,
      completed: entry.completed || current.completed,
    });
  }
  return [...byChapter.values()];
}

/**
 * Aidoku counts pages from 1 and nemu from 0; a finished chapter sits on its
 * last page, as the reader records it.
 */
function pagePosition(entry: AidokuBackupHistory): { progress: number; total: number } {
  const total = entry.total !== undefined && entry.total > 0 ? Math.floor(entry.total) : 0;
  const lastIndex = total > 0 ? total - 1 : Number.POSITIVE_INFINITY;
  if (entry.completed) return { progress: total > 0 ? total - 1 : 0, total };
  const page = entry.progress !== undefined && entry.progress >= 1 ? Math.floor(entry.progress) : 0;
  return { progress: Math.max(0, Math.min(page - 1, lastIndex)), total };
}

/**
 * What importing `backup` would write, decided against nemu's current data.
 *
 * - A title links to the installed source with the Aidoku source id, else to
 *   a directory that lists it (the title page offers the install), else to a
 *   link nemu already has for it; with none of these it is skipped.
 * - A title nemu already has in its library is left alone; one that was
 *   removed comes back under its old ids.
 * - Categories become collections, merged by name with existing ones; only
 *   missing memberships are added.
 * - A chapter's reading is imported only when it is newer than nemu's record
 *   of that chapter (its last read and any Mark as Unread), and with the
 *   read's own clock, so it never outranks newer reading on another device.
 *
 * Running the plan twice writes nothing the second time.
 */
export function planAidokuBackupImport(
  backup: AidokuBackup,
  state: AidokuImportState,
  options: AidokuImportOptions,
): AidokuImportPlan {
  const { now } = options;
  const resolveSource = createSourceResolver(state, options);
  const itemsById = new Map(state.libraryItems.map((item) => [item.libraryItemId, item]));
  const mangaByKey = new Map(backup.manga.map((manga) => [mangaKey(manga.sourceId, manga.id), manga]));
  const chaptersByKey = new Map(
    backup.chapters.map((chapter) => [chapterKey(chapter.sourceId, chapter.mangaId, chapter.id), chapter]),
  );
  const newestChapterByManga = new Map<string, AidokuBackupChapter>();
  for (const chapter of backup.chapters) {
    const key = mangaKey(chapter.sourceId, chapter.mangaId);
    const current = newestChapterByManga.get(key);
    // Aidoku keeps a source's chapter order; 0 is the top (newest) row.
    if (!current || (chapter.sourceOrder ?? Infinity) < (current.sourceOrder ?? Infinity)) {
      newestChapterByManga.set(key, chapter);
    }
  }

  const findLink = (keys: ReadonlySet<string>, sourceMangaId: string) =>
    state.sourceLinks.find(
      (link) =>
        link.sourceMangaId === sourceMangaId &&
        keys.has(makeSourceKey(link.registryId, link.sourceId)),
    );
  // A title nemu already has under this Aidoku id, though nothing resolves it.
  const findLinkByAidokuId = (aidokuSourceId: string, sourceMangaId: string) =>
    state.sourceLinks.find(
      (link) => link.sourceMangaId === sourceMangaId && link.sourceId === aidokuSourceId,
    );

  type MangaTarget = {
    registryId: string;
    sourceId: string;
    link?: LocalSourceLink;
    installed: boolean;
  };
  const targets = new Map<string, MangaTarget | null>();
  const targetFor = (aidokuSourceId: string, mangaId: string): MangaTarget | null => {
    const key = mangaKey(aidokuSourceId, mangaId);
    if (targets.has(key)) return targets.get(key) ?? null;
    const resolved = resolveSource(aidokuSourceId);
    let target: MangaTarget | null = null;
    if (resolved) {
      const link = findLink(resolved.keys, mangaId);
      target = link
        ? { registryId: link.registryId, sourceId: link.sourceId, link, installed: resolved.installed }
        : { registryId: resolved.registryId, sourceId: resolved.sourceId, installed: resolved.installed };
    } else {
      const link = findLinkByAidokuId(aidokuSourceId, mangaId);
      if (link) {
        target = { registryId: link.registryId, sourceId: link.sourceId, link, installed: false };
      }
    }
    targets.set(key, target);
    return target;
  };

  const missing = new Map<string, AidokuImportMissingSource>();
  const noteMissing = (sourceId: string, field: "titles" | "chapters") => {
    const entry = missing.get(sourceId) ?? { sourceId, titles: 0, chapters: 0 };
    entry[field] += 1;
    missing.set(sourceId, entry);
  };

  // Library.
  const library: AidokuImportPlan["library"] = [];
  const libraryItemIdByManga = new Map<string, string>();
  let libraryExisting = 0;
  let titlesNotInstalled = 0;
  let skippedTitles = 0;
  const seenManga = new Set<string>();
  for (const entry of backup.library) {
    const key = mangaKey(entry.sourceId, entry.mangaId);
    if (seenManga.has(key)) continue;
    seenManga.add(key);
    const target = targetFor(entry.sourceId, entry.mangaId);
    if (!target) {
      skippedTitles += 1;
      noteMissing(entry.sourceId, "titles");
      continue;
    }
    if (!target.installed) titlesNotInstalled += 1;
    const existingLink = target.link;
    const existingItem = existingLink ? itemsById.get(existingLink.libraryItemId) : undefined;
    if (existingLink && !existingLink.removed && existingItem?.inLibrary) {
      libraryExisting += 1;
      libraryItemIdByManga.set(key, existingItem.libraryItemId);
      continue;
    }

    const linkId =
      existingLink?.id ?? makeSourceLinkId(target.registryId, target.sourceId, entry.mangaId);
    const libraryItemId = existingLink?.libraryItemId ?? `source:${linkId}`;
    const createdAt = eventTime(entry.dateAdded, now) ?? now;
    const newest = newestChapterByManga.get(key);
    const latestChapter = newest ? chapterSummary(newest) : undefined;
    const latestChapterSortKey = latestChapter ? makeChapterSortKey(latestChapter) : undefined;
    const item: LocalLibraryItem = existingItem
      ? {
          ...existingItem,
          inLibrary: true,
          sourceOrder: existingItem.sourceOrder?.includes(linkId)
            ? existingItem.sourceOrder
            : [...(existingItem.sourceOrder ?? []), linkId],
          updatedAt: now,
        }
      : {
          libraryItemId,
          metadata: metadataFor(entry.mangaId, mangaByKey.get(key)),
          inLibrary: true,
          sourceOrder: [linkId],
          createdAt,
          updatedAt: now,
        };
    let link: LocalSourceLink;
    if (existingLink) {
      link = { ...existingLink, updatedAt: now };
      delete link.removed;
    } else {
      link = {
        id: linkId,
        libraryItemId,
        registryId: target.registryId,
        sourceId: target.sourceId,
        sourceMangaId: entry.mangaId,
        createdAt,
        updatedAt: now,
      };
      // The backup's newest chapter is the one already seen, so it does
      // not show as an update.
      if (latestChapter) {
        Object.assign(link, {
          latestChapter,
          latestChapterSortKey,
          updateAckChapter: latestChapter,
          updateAckChapterSortKey: latestChapterSortKey,
        });
      }
    }
    library.push({ item, link });
    libraryItemIdByManga.set(key, item.libraryItemId);
  }

  // Collections.
  const activeCollections = new Map<string, LocalCollection>();
  for (const collection of state.collections) {
    if (collection.removed) continue;
    const nameKey = collectionNameKey(collection.name);
    if (!activeCollections.has(nameKey)) activeCollections.set(nameKey, collection);
  }
  const members = new Set(
    state.collectionItems
      .filter((item) => !item.removed)
      .map((item) => `${item.collectionId}\u0000${item.libraryItemId}`),
  );
  const categoryTitles = [...backup.categories];
  for (const entry of backup.library) {
    for (const title of entry.categories) {
      if (!categoryTitles.includes(title)) categoryTitles.push(title);
    }
  }
  const collectionsToCreate: LocalCollection[] = [];
  const collectionAdditions: AidokuImportPlan["collectionAdditions"] = [];
  let collectionsMatched = 0;
  const handledNames = new Set<string>();
  for (const title of categoryTitles) {
    const nameKey = collectionNameKey(title);
    if (!nameKey || handledNames.has(nameKey)) continue;
    handledNames.add(nameKey);
    let collection = activeCollections.get(nameKey);
    if (collection) {
      collectionsMatched += 1;
    } else {
      collection = {
        collectionId: options.newCollectionId(),
        name: title.trim(),
        createdAt: now,
        updatedAt: now,
      };
      collectionsToCreate.push(collection);
    }
    const libraryItemIds: string[] = [];
    for (const entry of backup.library) {
      if (!entry.categories.some((category) => collectionNameKey(category) === nameKey)) continue;
      const libraryItemId = libraryItemIdByManga.get(mangaKey(entry.sourceId, entry.mangaId));
      if (!libraryItemId || libraryItemIds.includes(libraryItemId)) continue;
      if (members.has(`${collection.collectionId}\u0000${libraryItemId}`)) continue;
      libraryItemIds.push(libraryItemId);
    }
    if (libraryItemIds.length > 0) {
      collectionAdditions.push({ collectionId: collection.collectionId, libraryItemIds });
    }
  }

  // Reading history.
  const progressById = new Map(state.chapterProgress.map((row) => [row.id, row]));
  const chapterProgress: LocalChapterProgress[] = [];
  let chapterProgressExisting = 0;
  let skippedChapters = 0;
  for (const entry of collapseHistory(backup.history)) {
    const target = targetFor(entry.sourceId, entry.mangaId);
    if (!target) {
      skippedChapters += 1;
      noteMissing(entry.sourceId, "chapters");
      continue;
    }
    const { progress, total } = pagePosition(entry);
    const lastReadAt = eventTime(entry.dateRead, now) ?? 0;
    if (!entry.completed && progress === 0 && lastReadAt === 0) continue;
    const id = makeChapterProgressId(target.registryId, target.sourceId, entry.mangaId, entry.chapterId);
    const existing = progressById.get(id);
    if (
      existing &&
      (existing.lastReadAt >= lastReadAt || (existing.resetAt ?? 0) >= lastReadAt)
    ) {
      chapterProgressExisting += 1;
      continue;
    }
    const chapter = chaptersByKey.get(chapterKey(entry.sourceId, entry.mangaId, entry.chapterId));
    const libraryItemId =
      libraryItemIdByManga.get(mangaKey(entry.sourceId, entry.mangaId)) ??
      target.link?.libraryItemId ??
      existing?.libraryItemId;
    const row: LocalChapterProgress = {
      id,
      registryId: target.registryId,
      sourceId: target.sourceId,
      sourceMangaId: entry.mangaId,
      sourceChapterId: entry.chapterId,
      progress,
      total,
      completed: entry.completed,
      lastReadAt,
      // The read's own clock (as the web's legacy import uses): the import
      // never outranks a newer write on another device, and re-running it
      // reproduces the same row.
      updatedAt: boundedLegacySyncTimestamp(lastReadAt, now),
    };
    if (libraryItemId) row.libraryItemId = libraryItemId;
    if (chapter?.chapter !== undefined && chapter.chapter >= 0) row.chapterNumber = chapter.chapter;
    if (chapter?.volume !== undefined && chapter.volume >= 0) row.volumeNumber = chapter.volume;
    if (chapter?.title) row.chapterTitle = chapter.title;
    chapterProgress.push(row);
  }
  chapterProgress.sort((left, right) => left.lastReadAt - right.lastReadAt);

  return {
    library,
    libraryExisting,
    titlesNotInstalled,
    collectionsToCreate,
    collectionsMatched,
    collectionAdditions,
    chapterProgress,
    chapterProgressExisting,
    directoriesToAdd: options.addDirectories
      ? state.newDirectories.map((directory) => directory.id)
      : [],
    missingSources: [...missing.values()].sort((left, right) =>
      left.sourceId.localeCompare(right.sourceId),
    ),
    skippedTitles,
    skippedChapters,
  };
}

/** Whether the plan writes anything at all. */
export function aidokuImportPlanHasChanges(plan: AidokuImportPlan): boolean {
  return (
    plan.library.length > 0 ||
    plan.collectionsToCreate.length > 0 ||
    plan.collectionAdditions.length > 0 ||
    plan.chapterProgress.length > 0 ||
    plan.directoriesToAdd.length > 0
  );
}
