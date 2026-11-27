import type { MobileDataStore } from "@/data/storeTypes";
import type { AidokuBackup } from "./backup";
import type {
  AidokuImportCatalogSource,
  AidokuImportNewDirectory,
  AidokuImportPlan,
  AidokuImportState,
} from "./importPlan";

/** Rows per progress batch: one transaction, and one cloud push per row. */
const CHAPTER_PROGRESS_BATCH_SIZE = 200;

export type AidokuImportDirectoryPreview<TPreview> = AidokuImportNewDirectory & {
  preview: TPreview;
};

/**
 * Reads what the plan is decided against. `previewDirectory` fetches one of
 * the backup's source lists without saving it and throws for a list nemu
 * already has, cannot reach, or cannot use; those are left out.
 */
export async function loadAidokuImportState<TPreview>(
  store: MobileDataStore,
  backup: AidokuBackup,
  deps: {
    loadCatalog: () => Promise<readonly AidokuImportCatalogSource[]>;
    previewDirectory: (url: string) => Promise<Omit<AidokuImportDirectoryPreview<TPreview>, "url">>;
  },
): Promise<{
  state: AidokuImportState;
  directories: Array<AidokuImportDirectoryPreview<TPreview>>;
}> {
  const [
    installedSources,
    catalog,
    libraryItems,
    sourceLinks,
    collections,
    collectionItems,
    chapterProgress,
    previews,
  ] = await Promise.all([
    store.getInstalledSources(),
    deps.loadCatalog().catch(() => []),
    store.getAllLibraryItems({ includeRemoved: true }),
    store.getAllSourceLinks({ includeRemoved: true }),
    store.getCollections(),
    store.getCollectionItems(),
    store.getAllChapterProgress(),
    Promise.allSettled(backup.sourceLists.map((url) => deps.previewDirectory(url))),
  ]);
  const directories: Array<AidokuImportDirectoryPreview<TPreview>> = [];
  previews.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    if (directories.some((directory) => directory.id === result.value.id)) return;
    directories.push({ ...result.value, url: backup.sourceLists[index]! });
  });
  return {
    state: {
      installedSources,
      catalog,
      newDirectories: directories,
      libraryItems,
      sourceLinks,
      collections,
      collectionItems,
      chapterProgress,
    },
    directories,
  };
}

export type AidokuImportResult = {
  titles: number;
  collections: number;
  chapters: number;
  directories: number;
};

/**
 * Writes a plan through the synced store with the calls the app's own
 * actions make (add to library, new collection, add to collection, reading),
 * so every row reaches the account the same way.
 */
export async function applyAidokuBackupImport(
  store: MobileDataStore,
  plan: AidokuImportPlan,
  deps: {
    /** Saves one previewed source list; a failure leaves it out. */
    addDirectory: (id: string) => Promise<void>;
  },
): Promise<AidokuImportResult> {
  let directories = 0;
  for (const id of plan.directoriesToAdd) {
    try {
      await deps.addDirectory(id);
      directories += 1;
    } catch {
      // Added meanwhile, or over the directory limit: the titles still link.
    }
  }

  for (const { item, link } of plan.library) {
    await store.saveLibraryItem(item);
    await store.saveSourceLink(link);
  }

  for (const collection of plan.collectionsToCreate) {
    await store.saveCollection(collection);
  }
  for (const { collectionId, libraryItemIds } of plan.collectionAdditions) {
    await store.addCollectionItems(collectionId, libraryItemIds);
  }

  for (let index = 0; index < plan.chapterProgress.length; index += CHAPTER_PROGRESS_BATCH_SIZE) {
    await store.saveChapterProgressBatch(
      plan.chapterProgress.slice(index, index + CHAPTER_PROGRESS_BATCH_SIZE),
    );
  }

  return {
    titles: plan.library.length,
    collections: plan.collectionsToCreate.length,
    chapters: plan.chapterProgress.length,
    directories,
  };
}
