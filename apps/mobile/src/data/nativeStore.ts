import type { SQLiteDatabase } from "expo-sqlite";
import type {
  InstalledSource,
  LibraryEntry,
  LocalChapterProgress,
  LocalCollection,
  LocalCollectionItem,
  LocalLibraryItem,
  LocalMangaProgress,
  MobileSyncSnapshotState,
  LocalSourceSettings,
  LocalSourceLink,
  SourceRegistry,
  UserSettings,
} from "./schema";
import {
  isMobileSyncSnapshotState,
  makeChapterProgressId,
  makeCollectionItemId,
  makeSourceLinkId,
} from "./schema";
import {
  clearInstalledSourcePackageCache,
  sourceHasCachedPackage,
} from "@/lib/mobileDataManagement";
import {
  mergeChapterProgressForSave,
  mergeMangaProgressForSave,
} from "./progressMerge";
import {
  decideSyncGeneration,
  decideSyncGenerationResetScope,
  mergeCollectionSnapshot,
  mergeChapterProgressSnapshot,
  mergeLibrarySnapshot,
  mergeMangaProgressSnapshot,
  nextSyncTimestamp,
  type ProgressSnapshotMerge,
} from "@nemu/core";
import {
  createPendingSyncDeletionGeneration,
  type CollectionsSnapshotApplyResult,
  type LibrarySnapshotApplyResult,
  type PendingSyncDeletion,
} from "./storeTypes";
import {
  recordMangaProgressBulkChange,
  recordMangaProgressWrite,
} from "./mangaProgressChangeLog";
import {
  createMobileSourceSettingsVault,
  decodeLegacyMobileSourceSettings,
  decodeMobileSourceSettingsVaultMarker,
  encodeMobileSourceSettingsVaultMarker,
  isMobileSourceSettingsVaultEntryMissingError,
  type MobileSourceSettingsVault,
} from "./mobileSourceSettingsVault";
import { withNativeWriteTransaction } from "./nativeDatabase";

type JsonRow = {
  json: string;
};

/** Source keys whose dangling secure reference was already reported. */
const reportedDanglingSourceSettings = new Set<string>();

type SyncHealthRow = JsonRow & {
  updatedAt: number;
};

function decodeMobileSyncSnapshotState(
  row: JsonRow | null | undefined,
): MobileSyncSnapshotState | null {
  if (!row) return null;
  const value: unknown = JSON.parse(row.json);
  if (!isMobileSyncSnapshotState(value)) {
    throw new TypeError("Invalid mobile sync snapshot state.");
  }
  return value;
}

type SQLiteExecutor = Pick<
  SQLiteDatabase,
  "execAsync" | "getAllAsync" | "getFirstAsync" | "runAsync"
>;

const DEFAULT_SETTINGS: UserSettings = {
  installedSources: [],
};

function scalarSettings(settings: UserSettings): UserSettings {
  return { ...settings, installedSources: [] };
}

let nativeStoreWriteQueue: Promise<unknown> = Promise.resolve();

/** Runs after every write already queued by any native store in this process. */
export function runNativeStoreWrite<T>(operation: () => Promise<T>): Promise<T> {
  const task = nativeStoreWriteQueue.then(operation);
  nativeStoreWriteQueue = task.catch(() => undefined);
  return task;
}

function encodeJson(value: unknown): string {
  return JSON.stringify(value);
}

function decodeJson<T>(row: JsonRow | null | undefined): T | null {
  if (!row) return null;
  return JSON.parse(row.json) as T;
}

function decodeJsonRows<T>(rows: JsonRow[]): T[] {
  return rows.map((row) => JSON.parse(row.json) as T);
}

function boolToInt(value: boolean | undefined): number {
  return value === false ? 0 : 1;
}

function sortSourcesForEntry(
  item: LocalLibraryItem,
  sources: LocalSourceLink[],
) {
  const positions = item.sourceOrder?.length
    ? new Map(item.sourceOrder.map((id, index) => [id, index]))
    : null;

  return [...sources].sort((a, b) => {
    if (positions) {
      const aPos = positions.get(a.id);
      const bPos = positions.get(b.id);
      if (aPos !== undefined && bPos !== undefined) return aPos - bPos;
      if (aPos !== undefined) return -1;
      if (bPos !== undefined) return 1;
    }
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id.localeCompare(b.id);
  });
}

export class NativeUserDataStore {
  private readonly sourceSettingsVault: MobileSourceSettingsVault;

  constructor(
    private readonly db: SQLiteDatabase,
    sourceSettingsVault?: MobileSourceSettingsVault,
  ) {
    this.sourceSettingsVault =
      sourceSettingsVault ??
      createMobileSourceSettingsVault(db.databasePath);
  }

  private async runWrite<T>(operation: () => Promise<T>): Promise<T> {
    return runNativeStoreWrite(operation);
  }

  private async runTransaction(
    operation: (txn: SQLiteExecutor) => Promise<void>,
  ): Promise<void> {
    await this.runWrite(() =>
      withNativeWriteTransaction(this.db, (txn) => operation(txn)),
    );
  }

  private async putInstalledSource(
    db: SQLiteExecutor,
    source: InstalledSource,
  ): Promise<void> {
    const updated: InstalledSource = {
      ...source,
      updatedAt: source.updatedAt ?? nextSyncTimestamp(),
      removed: source.removed ?? false,
    };
    await db.runAsync(
      `INSERT OR REPLACE INTO installed_sources
        (id, registryId, version, updatedAt, removed, json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      updated.id,
      updated.registryId,
      updated.version,
      updated.updatedAt ?? null,
      updated.removed ? 1 : 0,
      encodeJson(updated),
    );
  }

  private async putLibraryItem(
    db: SQLiteExecutor,
    item: LocalLibraryItem,
  ): Promise<void> {
    await db.runAsync(
      `INSERT OR REPLACE INTO library_items
        (libraryItemId, title, inLibrary, createdAt, updatedAt, json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      item.libraryItemId,
      item.overrides?.metadata?.title ?? item.metadata.title,
      boolToInt(item.inLibrary),
      item.createdAt,
      item.updatedAt,
      encodeJson(item),
    );
  }

  private async putSourceLink(
    db: SQLiteExecutor,
    link: LocalSourceLink,
  ): Promise<void> {
    await db.runAsync(
      `INSERT OR REPLACE INTO source_links
        (id, libraryItemId, registryId, sourceId, sourceMangaId, createdAt, updatedAt, json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      link.id,
      link.libraryItemId,
      link.registryId,
      link.sourceId,
      link.sourceMangaId,
      link.createdAt,
      link.updatedAt,
      encodeJson(link),
    );
  }

  private async getAllChapterProgressFrom(
    db: SQLiteExecutor,
  ): Promise<LocalChapterProgress[]> {
    const rows = await db.getAllAsync<JsonRow>(
      "SELECT json FROM chapter_progress ORDER BY lastReadAt DESC",
    );
    return decodeJsonRows<LocalChapterProgress>(rows);
  }

  private async putChapterProgress(
    db: SQLiteExecutor,
    progress: LocalChapterProgress,
  ): Promise<void> {
    await db.runAsync(
      `INSERT OR REPLACE INTO chapter_progress
        (id, registryId, sourceId, sourceMangaId, sourceChapterId, libraryItemId,
         progress, total, completed, lastReadAt, updatedAt, json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      progress.id,
      progress.registryId,
      progress.sourceId,
      progress.sourceMangaId,
      progress.sourceChapterId,
      progress.libraryItemId ?? null,
      progress.progress,
      progress.total,
      progress.completed ? 1 : 0,
      progress.lastReadAt,
      progress.updatedAt,
      encodeJson(progress),
    );
  }

  private async getMangaProgressFrom(
    db: SQLiteExecutor,
  ): Promise<LocalMangaProgress[]> {
    const rows = await db.getAllAsync<JsonRow>(
      "SELECT json FROM manga_progress ORDER BY lastReadAt DESC",
    );
    return decodeJsonRows<LocalMangaProgress>(rows);
  }

  private async putMangaProgress(
    db: SQLiteExecutor,
    progress: LocalMangaProgress,
  ): Promise<void> {
    // Every manga_progress write funnels through here, so this is the single
    // place that can tell subscribers which row moved. Without it a page turn
    // forces every listener back to a full table scan.
    recordMangaProgressWrite(progress.id);
    await db.runAsync(
      `INSERT OR REPLACE INTO manga_progress
        (id, registryId, sourceId, sourceMangaId, libraryItemId, lastReadAt, updatedAt, json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      progress.id,
      progress.registryId,
      progress.sourceId,
      progress.sourceMangaId,
      progress.libraryItemId ?? null,
      progress.lastReadAt,
      progress.updatedAt,
      encodeJson(progress),
    );
  }

  private async putCollection(
    db: SQLiteExecutor,
    collection: LocalCollection,
  ): Promise<void> {
    await db.runAsync(
      "INSERT OR REPLACE INTO collections (collectionId, name, createdAt, updatedAt, json) VALUES (?, ?, ?, ?, ?)",
      collection.collectionId,
      collection.name,
      collection.createdAt,
      collection.updatedAt,
      encodeJson(collection),
    );
  }

  private async putCollectionItem(
    db: SQLiteExecutor,
    item: LocalCollectionItem,
  ): Promise<void> {
    await db.runAsync(
      `INSERT OR REPLACE INTO collection_items
        (id, collectionId, libraryItemId, addedAt, updatedAt, json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      makeCollectionItemId(item.collectionId, item.libraryItemId),
      item.collectionId,
      item.libraryItemId,
      item.addedAt,
      item.updatedAt,
      encodeJson(item),
    );
  }

  async getSyncGeneration(): Promise<number | null> {
    const row = await this.db.getFirstAsync<{ generation: number }>(
      "SELECT generation FROM sync_state WHERE id = ?",
      "cloud",
    );
    return row?.generation ?? null;
  }

  async applySyncGeneration(
    generation: number,
  ): Promise<ReturnType<typeof decideSyncGeneration>> {
    let decision: ReturnType<typeof decideSyncGeneration> = "stale";
    await this.runTransaction(async (txn) => {
      const row = await txn.getFirstAsync<{ generation: number }>(
        "SELECT generation FROM sync_state WHERE id = ?",
        "cloud",
      );
      const storedGeneration = row?.generation ?? null;
      decision = decideSyncGeneration(storedGeneration, generation);
      if (decision === "stale" || decision === "current") return;

      if (decision === "reset") {
        const scope = decideSyncGenerationResetScope(
          storedGeneration,
          generation,
        );
        // An adoption is the first sign-in on a database that never carried a
        // generation — most importantly the anonymous database the first
        // signed-in account inherits. Its rows are the user's only copy and
        // nothing has been pushed yet, so wiping them here is unrecoverable
        // data loss. Retaining them lets the snapshot merges that follow apply
        // last-writer-wins against the cloud rows and report the local
        // survivors as winners to push. Only a true remote reset discards.
        if (scope === "discard-local") {
          const settingsRow = await txn.getFirstAsync<JsonRow>(
            "SELECT json FROM settings WHERE id = ?",
            "user",
          );
          const settings = decodeJson<UserSettings>(settingsRow);
          recordMangaProgressBulkChange();
          await txn.execAsync(`
DELETE FROM installed_sources;
DELETE FROM library_items;
DELETE FROM source_links;
DELETE FROM chapter_progress;
DELETE FROM manga_progress;
DELETE FROM collections;
DELETE FROM collection_items;
DELETE FROM pending_sync_deletions;
DELETE FROM sync_health;
`);
          if (settings) {
            await txn.runAsync(
              "UPDATE settings SET json = ? WHERE id = ?",
              encodeJson({ ...settings, installedSources: [] }),
              "user",
            );
          }
        } else {
          // Snapshot health is generation-scoped bookkeeping, never user data,
          // so it is dropped even when the local rows are adopted.
          await txn.execAsync("DELETE FROM sync_health;");
        }
      }

      await txn.runAsync(
        "INSERT OR REPLACE INTO sync_state (id, generation) VALUES (?, ?)",
        "cloud",
        generation,
      );
    });
    return decision;
  }

  async getSyncSnapshotState(): Promise<MobileSyncSnapshotState | null> {
    const row = await this.db.getFirstAsync<JsonRow>(
      "SELECT json FROM sync_health WHERE id = ?",
      "cloud",
    );
    return decodeMobileSyncSnapshotState(row);
  }

  async recordSyncSnapshotState(
    state: MobileSyncSnapshotState,
    shouldContinue: () => boolean = () => true,
  ): Promise<boolean> {
    if (!isMobileSyncSnapshotState(state)) {
      throw new TypeError("Invalid mobile sync snapshot state.");
    }

    let accepted = false;
    await this.runTransaction(async (txn) => {
      if (!shouldContinue()) return;
      const generationRow = await txn.getFirstAsync<{ generation: number }>(
        "SELECT generation FROM sync_state WHERE id = ?",
        "cloud",
      );
      if (
        generationRow?.generation !== undefined &&
        state.generation < generationRow.generation
      ) {
        return;
      }

      const existingRow = await txn.getFirstAsync<SyncHealthRow>(
        "SELECT json, updatedAt FROM sync_health WHERE id = ?",
        "cloud",
      );
      const existing = decodeMobileSyncSnapshotState(existingRow);
      if (existing && state.generation < existing.generation) {
        return;
      }
      if (!shouldContinue()) return;

      // Commit order, not wall-clock order, decides same-generation health.
      // A device clock corrected from the future must never keep a later
      // successful retry behind an older budget warning. The durable SQLite
      // sequence advances monotonically inside this exclusive transaction.
      const updatedAt = nextSyncTimestamp(
        existingRow?.updatedAt,
        existing?.observedAt,
      );
      const committedState = { ...state, observedAt: updatedAt };
      await txn.runAsync(
        `INSERT OR REPLACE INTO sync_health (id, json, updatedAt)
         VALUES (?, ?, ?)`,
        "cloud",
        encodeJson(committedState),
        updatedAt,
      );
      accepted = true;
    });
    return accepted;
  }

  async getSettings(): Promise<UserSettings> {
    const row = await this.db.getFirstAsync<JsonRow>(
      "SELECT json FROM settings WHERE id = ?",
      "user",
    );
    const settings = decodeJson<UserSettings>(row) ?? DEFAULT_SETTINGS;
    return {
      ...settings,
      installedSources: await this.getInstalledSources(),
    };
  }

  async getSyncSettings(): Promise<UserSettings> {
    const row = await this.db.getFirstAsync<JsonRow>(
      "SELECT json FROM settings WHERE id = ?",
      "user",
    );
    const settings = decodeJson<UserSettings>(row) ?? DEFAULT_SETTINGS;
    return {
      ...settings,
      installedSources: await this.getAllInstalledSources(),
    };
  }

  async updateSettings(
    updater: (current: UserSettings) => UserSettings,
  ): Promise<UserSettings> {
    let updated = DEFAULT_SETTINGS;
    await this.runTransaction(async (txn) => {
      const [row, installedSources] = await Promise.all([
        txn.getFirstAsync<JsonRow>(
          "SELECT json FROM settings WHERE id = ?",
          "user",
        ),
        txn.getAllAsync<JsonRow>(
          "SELECT json FROM installed_sources WHERE removed = 0 ORDER BY updatedAt DESC, id ASC",
        ),
      ]);
      const current = {
        ...(decodeJson<UserSettings>(row) ?? DEFAULT_SETTINGS),
        installedSources: decodeJsonRows<InstalledSource>(installedSources),
      };
      const candidate = updater(current);
      updated = {
        ...scalarSettings(candidate),
        installedSources: current.installedSources,
      };
      await txn.runAsync(
        "INSERT OR REPLACE INTO settings (id, json, updatedAt) VALUES (?, ?, ?)",
        "user",
        encodeJson(scalarSettings(updated)),
        Date.now(),
      );
    });
    return updated;
  }

  async saveSettings(settings: UserSettings): Promise<void> {
    await this.runTransaction(async (txn) => {
      await txn.runAsync(
        "INSERT OR REPLACE INTO settings (id, json, updatedAt) VALUES (?, ?, ?)",
        "user",
        encodeJson(scalarSettings(settings)),
        Date.now(),
      );
    });
  }

  async clearPackageCacheReferences(): Promise<void> {
    const sources = await this.getInstalledSources();
    const cachedSources = sources.filter(sourceHasCachedPackage);
    if (cachedSources.length === 0) return;

    await this.runTransaction(async (txn) => {
      for (const source of cachedSources) {
        await this.putInstalledSource(
          txn,
          clearInstalledSourcePackageCache(source),
        );
      }
    });
  }

  async clearAllUserData(): Promise<void> {
    await this.runWrite(async () => {
      // Clear platform-secure credentials before their SQLite references. If
      // database deletion then fails, the remaining markers fail closed.
      await this.sourceSettingsVault.clearAll();
      recordMangaProgressBulkChange();
      await withNativeWriteTransaction(this.db, async (txn) => {
        await txn.execAsync(`
DELETE FROM settings;
DELETE FROM installed_sources;
DELETE FROM source_settings;
DELETE FROM registries;
DELETE FROM library_items;
DELETE FROM source_links;
DELETE FROM chapter_progress;
DELETE FROM manga_progress;
DELETE FROM collections;
DELETE FROM collection_items;
DELETE FROM pending_sync_deletions;
DELETE FROM sync_state;
DELETE FROM sync_health;
`);
      });
    });
  }

  async clearAccountData(): Promise<void> {
    await this.runWrite(async () => {
      await this.sourceSettingsVault.clearAll();
      recordMangaProgressBulkChange();
      await withNativeWriteTransaction(this.db, async (txn) => {
        await txn.execAsync(`
DELETE FROM settings;
DELETE FROM installed_sources;
DELETE FROM source_settings;
DELETE FROM library_items;
DELETE FROM source_links;
DELETE FROM chapter_progress;
DELETE FROM manga_progress;
DELETE FROM collections;
DELETE FROM collection_items;
DELETE FROM pending_sync_deletions;
DELETE FROM sync_state;
DELETE FROM sync_health;
`);
      });
    });
  }

  async hasSyncedData(): Promise<boolean> {
    const row = await this.db.getFirstAsync<{ count: number }>(
      "SELECT COUNT(*) AS count FROM library_items",
    );
    return (row?.count ?? 0) > 0;
  }

  async getInstalledSources(): Promise<InstalledSource[]> {
    const rows = await this.db.getAllAsync<JsonRow>(
      "SELECT json FROM installed_sources WHERE removed = 0 ORDER BY updatedAt DESC, id ASC",
    );
    return decodeJsonRows<InstalledSource>(rows);
  }

  private async getAllInstalledSources(): Promise<InstalledSource[]> {
    const rows = await this.db.getAllAsync<JsonRow>(
      "SELECT json FROM installed_sources ORDER BY updatedAt DESC, id ASC",
    );
    return decodeJsonRows<InstalledSource>(rows);
  }

  async getInstalledSource(id: string): Promise<InstalledSource | null> {
    const row = await this.db.getFirstAsync<JsonRow>(
      "SELECT json FROM installed_sources WHERE id = ? AND removed = 0",
      id,
    );
    return decodeJson<InstalledSource>(row);
  }

  async saveInstalledSource(source: InstalledSource): Promise<void> {
    await this.runTransaction(async (txn) => {
      const row = await txn.getFirstAsync<JsonRow>(
        "SELECT json FROM installed_sources WHERE id = ? LIMIT 1",
        source.id,
      );
      const existing = decodeJson<InstalledSource>(row);
      await this.putInstalledSource(txn, {
        ...source,
        updatedAt: source.updatedAt ?? nextSyncTimestamp(existing?.updatedAt),
      });
    });
  }

  async removeInstalledSource(
    id: string,
    registryId?: string,
    updatedAt?: number,
  ): Promise<void> {
    const existing = (await this.getSyncSettings()).installedSources.find(
      (source) => source.id === id,
    );
    const tombstone: InstalledSource = {
      id,
      registryId:
        registryId ?? existing?.registryId ?? id.split(":")[0] ?? "unknown",
      version: existing?.version ?? 0,
      updatedAt: updatedAt ?? nextSyncTimestamp(existing?.updatedAt),
      removed: true,
    };
    await this.saveInstalledSource(tombstone);
  }

  async getSourceSettings(
    sourceKey: string,
  ): Promise<LocalSourceSettings | null> {
    const row = await this.db.getFirstAsync<JsonRow>(
      "SELECT json FROM source_settings WHERE sourceKey = ?",
      sourceKey,
    );
    if (!row) return null;
    const marker = decodeMobileSourceSettingsVaultMarker(row.json);
    if (marker) {
      try {
        return await this.sourceSettingsVault.get(marker.ref, sourceKey);
      } catch (error) {
        if (!isMobileSourceSettingsVaultEntryMissingError(error)) throw error;
        return this.dropDanglingSourceSettings(sourceKey, row.json, marker.ref);
      }
    }

    // Defensive lazy migration for stores created by tests or callers that did
    // not run the database initializer. Production performs this eagerly in
    // `migrateNativeDatabase` so plaintext is removed before UI mount.
    const legacy = decodeLegacyMobileSourceSettings(row.json, sourceKey);
    await this.saveSourceSettings(legacy);
    return legacy;
  }

  /**
   * The SQLite marker names a secure item the keychain no longer has (an old
   * install's database next to a fresh keychain, a wiped device-only item).
   * Nothing can ever be read back, so the reference is dropped and the source
   * runs on its defaults (what Settings → Reset leaves) instead of failing
   * every request. Only "item not found" gets here: a keychain that could not
   * be read at all (locked before first unlock) throws and is left alone.
   */
  private async dropDanglingSourceSettings(
    sourceKey: string,
    markerJson: string,
    ref: string,
  ): Promise<LocalSourceSettings | null> {
    return this.runWrite(async () => {
      // Serialized with saves: a save that landed since the read wrote the
      // same deterministic ref, which must survive.
      const current = await this.db.getFirstAsync<JsonRow>(
        "SELECT json FROM source_settings WHERE sourceKey = ?",
        sourceKey,
      );
      if (!current) return null;
      if (current.json !== markerJson) {
        // Rewritten meanwhile. Read it here: `getSourceSettings` could queue
        // another write behind this one and deadlock.
        const replaced = decodeMobileSourceSettingsVaultMarker(current.json);
        if (!replaced) return decodeLegacyMobileSourceSettings(current.json, sourceKey);
        return this.sourceSettingsVault
          .get(replaced.ref, sourceKey)
          .catch((error: unknown) => {
            if (isMobileSourceSettingsVaultEntryMissingError(error)) return null;
            throw error;
          });
      }
      try {
        return await this.sourceSettingsVault.get(ref, sourceKey);
      } catch (error) {
        if (!isMobileSourceSettingsVaultEntryMissingError(error)) throw error;
      }
      if (!reportedDanglingSourceSettings.has(sourceKey)) {
        reportedDanglingSourceSettings.add(sourceKey);
        console.warn(
          `[nemu] Dropped the settings of ${sourceKey}: their secure item no longer exists.`,
        );
      }
      // Index entry and orphaned chunks only; the row below is what matters.
      if (this.sourceSettingsVault.isValidRef(ref)) {
        await this.sourceSettingsVault.remove(ref).catch(() => undefined);
      }
      await this.db.runAsync(
        "DELETE FROM source_settings WHERE sourceKey = ? AND json = ?",
        sourceKey,
        markerJson,
      );
      return null;
    });
  }

  async saveSourceSettings(settings: LocalSourceSettings): Promise<void> {
    const updated: LocalSourceSettings = {
      ...settings,
      updatedAt: settings.updatedAt ?? Date.now(),
    };
    await this.runWrite(async () => {
      const previousRow = await this.db.getFirstAsync<JsonRow>(
        "SELECT json FROM source_settings WHERE sourceKey = ?",
        updated.sourceKey,
      );
      const previousMarker = previousRow
        ? decodeMobileSourceSettingsVaultMarker(previousRow.json)
        : null;
      // A dangling previous reference has nothing to roll back to; the new
      // value simply replaces it.
      const previousSettings = previousMarker
        ? await this.sourceSettingsVault
            .get(previousMarker.ref, updated.sourceKey)
            .catch((error: unknown) => {
              if (isMobileSourceSettingsVaultEntryMissingError(error)) return null;
              throw error;
            })
        : null;
      const ref = await this.sourceSettingsVault.put(updated);
      const marker = encodeMobileSourceSettingsVaultMarker(ref);
      try {
        await this.db.runAsync(
          "INSERT OR REPLACE INTO source_settings (sourceKey, updatedAt, json) VALUES (?, ?, ?)",
          updated.sourceKey,
          updated.updatedAt,
          marker,
        );
      } catch (writeError) {
        // Native persistence can report failure after committing. Read the
        // marker back before deciding whether to roll the secure value back.
        const committedRow = await this.db
          .getFirstAsync<JsonRow & { updatedAt: number }>(
            "SELECT json, updatedAt FROM source_settings WHERE sourceKey = ?",
            updated.sourceKey,
          )
          .catch(() => null);
        if (
          committedRow?.json === marker &&
          committedRow.updatedAt === updated.updatedAt
        ) {
          return;
        }

        try {
          if (
            previousMarker &&
            previousSettings &&
            previousMarker.ref === ref
          ) {
            await this.sourceSettingsVault.put(previousSettings);
          } else {
            await this.sourceSettingsVault.remove(ref);
          }
        } catch (rollbackError) {
          throw new AggregateError(
            [writeError, rollbackError],
            "Mobile source settings could not be committed or rolled back safely.",
          );
        }
        throw writeError;
      }
    });
  }

  async resetSourceSettings(sourceKey: string): Promise<void> {
    await this.runWrite(async () => {
      const row = await this.db.getFirstAsync<JsonRow>(
        "SELECT json FROM source_settings WHERE sourceKey = ?",
        sourceKey,
      );
      if (row) {
        const marker = decodeMobileSourceSettingsVaultMarker(row.json);
        if (marker && this.sourceSettingsVault.isValidRef(marker.ref)) {
          await this.sourceSettingsVault.remove(marker.ref);
        }
      }
      await this.db.runAsync(
        "DELETE FROM source_settings WHERE sourceKey = ?",
        sourceKey,
      );
    });
  }

  async getRegistries(): Promise<SourceRegistry[]> {
    const rows = await this.db.getAllAsync<JsonRow>(
      "SELECT json FROM registries ORDER BY name ASC, id ASC",
    );
    return decodeJsonRows<SourceRegistry>(rows);
  }

  async getRegistry(id: string): Promise<SourceRegistry | null> {
    const row = await this.db.getFirstAsync<JsonRow>(
      "SELECT json FROM registries WHERE id = ?",
      id,
    );
    return decodeJson<SourceRegistry>(row);
  }

  async saveRegistry(registry: SourceRegistry): Promise<void> {
    await this.runWrite(() =>
      this.db.runAsync(
        "INSERT OR REPLACE INTO registries (id, name, type, url, json) VALUES (?, ?, ?, ?, ?)",
        registry.id,
        registry.name,
        registry.type,
        registry.type === "url" ? registry.url : null,
        encodeJson(registry),
      ),
    );
  }

  async removeRegistry(id: string): Promise<void> {
    await this.runWrite(() =>
      this.db.runAsync("DELETE FROM registries WHERE id = ?", id),
    );
  }

  async getLibraryEntries(): Promise<LibraryEntry[]> {
    const items = await this.getAllLibraryItems();
    const links = await this.getAllSourceLinks();
    const linksByItem = new Map<string, LocalSourceLink[]>();
    for (const link of links) {
      if (link.removed) continue;
      const list = linksByItem.get(link.libraryItemId) ?? [];
      list.push(link);
      linksByItem.set(link.libraryItemId, list);
    }

    return items
      .map((item) => ({
        item,
        sources: sortSourcesForEntry(
          item,
          linksByItem.get(item.libraryItemId) ?? [],
        ),
      }))
      .filter((entry) => entry.item.inLibrary !== false)
      .sort((a, b) => b.item.updatedAt - a.item.updatedAt);
  }

  async countLibraryEntries(): Promise<number> {
    // Counting in SQLite avoids two full-table scans plus a JSON.parse
    // per row for a number the caller only reports.
    const row = await this.db.getFirstAsync<{ count: number }>(
      "SELECT COUNT(*) AS count FROM library_items WHERE inLibrary = 1",
    );
    return row?.count ?? 0;
  }

  async getLibraryItem(
    libraryItemId: string,
  ): Promise<LocalLibraryItem | null> {
    const row = await this.db.getFirstAsync<JsonRow>(
      "SELECT json FROM library_items WHERE libraryItemId = ?",
      libraryItemId,
    );
    return decodeJson<LocalLibraryItem>(row);
  }

  async getAllLibraryItems(options?: {
    includeRemoved?: boolean;
  }): Promise<LocalLibraryItem[]> {
    const rows = await this.db.getAllAsync<JsonRow>(
      options?.includeRemoved
        ? "SELECT json FROM library_items ORDER BY updatedAt DESC"
        : "SELECT json FROM library_items WHERE inLibrary = 1 ORDER BY updatedAt DESC",
    );
    return decodeJsonRows<LocalLibraryItem>(rows);
  }

  async getSourceLinksForItem(
    libraryItemId: string,
    options?: { includeRemoved?: boolean },
  ): Promise<LocalSourceLink[]> {
    const rows = await this.db.getAllAsync<JsonRow>(
      "SELECT json FROM source_links WHERE libraryItemId = ? ORDER BY createdAt ASC",
      libraryItemId,
    );
    const item = await this.getLibraryItem(libraryItemId);
    const sources = decodeJsonRows<LocalSourceLink>(rows).filter(
      (source) => options?.includeRemoved || !source.removed,
    );
    return item ? sortSourcesForEntry(item, sources) : sources;
  }

  async getSourceLink(id: string): Promise<LocalSourceLink | null> {
    const row = await this.db.getFirstAsync<JsonRow>(
      "SELECT json FROM source_links WHERE id = ? LIMIT 1",
      id,
    );
    return decodeJson<LocalSourceLink>(row);
  }

  async saveLibraryItem(item: LocalLibraryItem): Promise<void> {
    await this.runWrite(() => this.putLibraryItem(this.db, item));
  }

  async saveLibrarySnapshot(
    items: LocalLibraryItem[],
    links: LocalSourceLink[],
  ): Promise<void> {
    await this.runTransaction(async (txn) => {
      await txn.runAsync("DELETE FROM library_items");
      await txn.runAsync("DELETE FROM source_links");
      for (const item of items) {
        await this.putLibraryItem(txn, item);
      }
      for (const link of links) {
        await this.putSourceLink(txn, link);
      }
    });
  }

  async applyLibrarySnapshot(
    cloudItems: LocalLibraryItem[],
    cloudLinks: LocalSourceLink[],
  ): Promise<LibrarySnapshotApplyResult> {
    let changedItems: LocalLibraryItem[] = [];
    let changedLinks: LocalSourceLink[] = [];
    let localItemsToPush: LocalLibraryItem[] = [];
    let localLinksToPush: LocalSourceLink[] = [];
    // Read + merge + replace inside one queued transaction: a user write can
    // only run before the read (and be merged) or after the commit (and win
    // by INSERT OR REPLACE) — never between, where the old flow erased it.
    await this.runTransaction(async (txn) => {
      const localItems = decodeJsonRows<LocalLibraryItem>(
        await txn.getAllAsync<JsonRow>(
          "SELECT json FROM library_items ORDER BY updatedAt DESC",
        ),
      );
      const localLinks = decodeJsonRows<LocalSourceLink>(
        await txn.getAllAsync<JsonRow>(
          "SELECT json FROM source_links ORDER BY createdAt ASC",
        ),
      );
      const merged = mergeLibrarySnapshot(
        localItems,
        localLinks,
        cloudItems,
        cloudLinks,
      );
      await txn.runAsync("DELETE FROM library_items");
      await txn.runAsync("DELETE FROM source_links");
      for (const item of merged.items) {
        await this.putLibraryItem(txn, item);
      }
      for (const link of merged.links) {
        await this.putSourceLink(txn, link);
      }
      changedItems = merged.changedItems;
      changedLinks = merged.changedLinks;
      localItemsToPush = merged.localItemsToPush;
      localLinksToPush = merged.localLinksToPush;
    });
    return { changedItems, changedLinks, localItemsToPush, localLinksToPush };
  }

  async removeLibraryItem(
    libraryItemId: string,
    updatedAt?: number,
  ): Promise<void> {
    await this.runTransaction(async (txn) => {
      const item = await txn.getFirstAsync<JsonRow>(
        "SELECT json FROM library_items WHERE libraryItemId = ? LIMIT 1",
        libraryItemId,
      );
      const parsedItem = decodeJson<LocalLibraryItem>(item);
      const collectionRows = await txn.getAllAsync<JsonRow>(
        "SELECT json FROM collection_items WHERE libraryItemId = ?",
        libraryItemId,
      );
      const collectionItems =
        decodeJsonRows<LocalCollectionItem>(collectionRows);
      const now =
        updatedAt ??
        nextSyncTimestamp(
          parsedItem?.updatedAt,
          ...collectionItems.map((entry) => entry.updatedAt),
        );
      if (parsedItem) {
        await this.putLibraryItem(txn, {
          ...parsedItem,
          inLibrary: false,
          updatedAt: now,
        });
      }

      for (const collectionItem of collectionItems) {
        await this.putCollectionItem(txn, {
          ...collectionItem,
          removed: true,
          updatedAt: now,
        });
      }
    });
  }

  async restoreLibraryItem(
    libraryItemId: string,
    updatedAt?: number,
  ): Promise<void> {
    await this.runTransaction(async (txn) => {
      const item = await txn.getFirstAsync<JsonRow>(
        "SELECT json FROM library_items WHERE libraryItemId = ? LIMIT 1",
        libraryItemId,
      );
      const parsedItem = decodeJson<LocalLibraryItem>(item);
      // Removed memberships stay in the row set, so the undo can resurrect
      // exactly the collections the removal touched.
      const collectionRows = await txn.getAllAsync<JsonRow>(
        "SELECT json FROM collection_items WHERE libraryItemId = ?",
        libraryItemId,
      );
      const collectionItems =
        decodeJsonRows<LocalCollectionItem>(collectionRows);
      const now =
        updatedAt ??
        nextSyncTimestamp(
          parsedItem?.updatedAt,
          ...collectionItems.map((entry) => entry.updatedAt),
        );
      if (parsedItem) {
        await this.putLibraryItem(txn, {
          ...parsedItem,
          inLibrary: true,
          updatedAt: now,
        });
      }
      for (const collectionItem of collectionItems) {
        if (!collectionItem.removed) continue;
        await this.putCollectionItem(txn, {
          ...collectionItem,
          removed: false,
          updatedAt: now,
        });
      }
    });
  }

  async saveSourceLink(link: LocalSourceLink): Promise<void> {
    await this.runTransaction(async (txn) => {
      await this.putSourceLink(txn, link);
      await txn.runAsync(
        "DELETE FROM pending_sync_deletions WHERE id = ?",
        `source-link:${link.id}`,
      );
    });
  }

  async removeSourceLink(
    registryId: string,
    sourceId: string,
    sourceMangaId: string,
    updatedAt?: number,
  ): Promise<void> {
    const sourceLinkId = makeSourceLinkId(registryId, sourceId, sourceMangaId);
    await this.runTransaction(async (txn) => {
      const row = await txn.getFirstAsync<JsonRow>(
        "SELECT json FROM source_links WHERE id = ? LIMIT 1",
        sourceLinkId,
      );
      const existing = decodeJson<LocalSourceLink>(row);
      const deletionId = `source-link:${sourceLinkId}`;
      const pendingRow = await txn.getFirstAsync<JsonRow>(
        "SELECT json FROM pending_sync_deletions WHERE id = ? LIMIT 1",
        deletionId,
      );
      const pending = decodeJson<PendingSyncDeletion>(pendingRow);
      const now =
        updatedAt ?? nextSyncTimestamp(existing?.updatedAt, pending?.createdAt);
      const deletion: PendingSyncDeletion = {
        id: deletionId,
        kind: "source-link",
        generation: createPendingSyncDeletionGeneration(),
        registryId,
        sourceId,
        sourceMangaId,
        createdAt: now,
      };
      if (existing) {
        await this.putSourceLink(txn, {
          ...existing,
          removed: true,
          updatedAt: now,
        });
      }
      await txn.runAsync(
        `INSERT OR REPLACE INTO pending_sync_deletions (id, kind, json, createdAt)
         VALUES (?, ?, ?, ?)`,
        deletion.id,
        deletion.kind,
        encodeJson(deletion),
        deletion.createdAt,
      );
    });
  }

  async getChapterProgress(
    registryId: string,
    sourceId: string,
    mangaId: string,
    chapterId: string,
  ): Promise<LocalChapterProgress | null> {
    const id = makeChapterProgressId(registryId, sourceId, mangaId, chapterId);
    const row = await this.db.getFirstAsync<JsonRow>(
      "SELECT json FROM chapter_progress WHERE id = ?",
      id,
    );
    return decodeJson<LocalChapterProgress>(row);
  }

  async getMangaChapterProgress(
    registryId: string,
    sourceId: string,
    mangaId: string,
  ): Promise<Record<string, LocalChapterProgress>> {
    const rows = await this.db.getAllAsync<JsonRow>(
      `SELECT json FROM chapter_progress
       WHERE registryId = ? AND sourceId = ? AND sourceMangaId = ?
       ORDER BY lastReadAt DESC`,
      registryId,
      sourceId,
      mangaId,
    );
    return Object.fromEntries(
      decodeJsonRows<LocalChapterProgress>(rows).map((entry) => [
        entry.sourceChapterId,
        entry,
      ]),
    );
  }

  async getAllChapterProgress(): Promise<LocalChapterProgress[]> {
    return this.getAllChapterProgressFrom(this.db);
  }

  async saveChapterProgress(progress: LocalChapterProgress): Promise<void> {
    await this.runWrite(async () => {
      const existing = await this.getChapterProgress(
        progress.registryId,
        progress.sourceId,
        progress.sourceMangaId,
        progress.sourceChapterId,
      );
      const merged = mergeChapterProgressForSave(existing, progress);
      await this.putChapterProgress(this.db, merged);
    });
  }

  private async mergeChapterProgressBatch(
    progress: LocalChapterProgress[],
  ): Promise<ProgressSnapshotMerge<LocalChapterProgress>> {
    let result = mergeChapterProgressSnapshot<LocalChapterProgress>([], []);
    await this.runTransaction(async (txn) => {
      const existing = await this.getAllChapterProgressFrom(txn);
      result = mergeChapterProgressSnapshot(existing, progress);
      for (const entry of result.changed) {
        await this.putChapterProgress(txn, entry);
      }
    });
    return result;
  }

  async saveChapterProgressBatch(
    progress: LocalChapterProgress[],
  ): Promise<void> {
    await this.mergeChapterProgressBatch(progress);
  }

  async getMangaProgress(): Promise<LocalMangaProgress[]> {
    return this.getMangaProgressFrom(this.db);
  }

  async getAllMangaProgress(): Promise<LocalMangaProgress[]> {
    return this.getMangaProgress();
  }

  private async getMangaProgressByIdFrom(
    db: SQLiteExecutor,
    id: string,
  ): Promise<LocalMangaProgress | null> {
    const row = await db.getFirstAsync<JsonRow>(
      "SELECT json FROM manga_progress WHERE id = ?",
      id,
    );
    return decodeJson<LocalMangaProgress>(row);
  }

  async getMangaProgressById(id: string): Promise<LocalMangaProgress | null> {
    return this.getMangaProgressByIdFrom(this.db, id);
  }

  async saveMangaProgress(progress: LocalMangaProgress): Promise<void> {
    await this.runWrite(async () => {
      const existing =
        (await this.getMangaProgressByIdFrom(this.db, progress.id)) ??
        undefined;
      const merged = mergeMangaProgressForSave(existing, progress);
      await this.putMangaProgress(this.db, merged);
    });
  }

  private async mergeMangaProgressBatch(
    progress: LocalMangaProgress[],
  ): Promise<ProgressSnapshotMerge<LocalMangaProgress>> {
    let result = mergeMangaProgressSnapshot<LocalMangaProgress>([], []);
    await this.runTransaction(async (txn) => {
      const existing = await this.getMangaProgressFrom(txn);
      result = mergeMangaProgressSnapshot(existing, progress);
      for (const entry of result.changed) {
        await this.putMangaProgress(txn, entry);
      }
    });
    return result;
  }

  async saveMangaProgressBatch(progress: LocalMangaProgress[]): Promise<void> {
    await this.mergeMangaProgressBatch(progress);
  }

  async getCollections(): Promise<LocalCollection[]> {
    const rows = await this.db.getAllAsync<JsonRow>(
      "SELECT json FROM collections ORDER BY createdAt DESC, collectionId ASC",
    );
    return decodeJsonRows<LocalCollection>(rows);
  }

  async getCollection(collectionId: string): Promise<LocalCollection | null> {
    const row = await this.db.getFirstAsync<JsonRow>(
      "SELECT json FROM collections WHERE collectionId = ?",
      collectionId,
    );
    return decodeJson<LocalCollection>(row);
  }

  async getCollectionItems(): Promise<LocalCollectionItem[]> {
    const rows = await this.db.getAllAsync<JsonRow>(
      "SELECT json FROM collection_items ORDER BY addedAt DESC",
    );
    return decodeJsonRows<LocalCollectionItem>(rows);
  }

  async saveCollectionsSnapshot(
    collections: LocalCollection[],
    collectionItems: LocalCollectionItem[],
  ): Promise<void> {
    await this.runTransaction(async (txn) => {
      await txn.runAsync("DELETE FROM collections");
      await txn.runAsync("DELETE FROM collection_items");
      for (const collection of collections) {
        await this.putCollection(txn, collection);
      }
      for (const collectionItem of collectionItems) {
        await this.putCollectionItem(txn, collectionItem);
      }
    });
  }

  async applyCollectionsSnapshot(
    cloudCollections: LocalCollection[],
    cloudCollectionItems: LocalCollectionItem[],
  ): Promise<CollectionsSnapshotApplyResult> {
    let changedCollections: LocalCollection[] = [];
    let changedCollectionItems: LocalCollectionItem[] = [];
    let localCollectionsToPush: LocalCollection[] = [];
    let localCollectionItemsToPush: LocalCollectionItem[] = [];
    // Same atomicity contract as applyLibrarySnapshot: read + merge + replace
    // in one queued transaction so concurrent user writes can't be erased.
    await this.runTransaction(async (txn) => {
      const localCollections = decodeJsonRows<LocalCollection>(
        await txn.getAllAsync<JsonRow>(
          "SELECT json FROM collections ORDER BY createdAt DESC, collectionId ASC",
        ),
      );
      const localCollectionItems = decodeJsonRows<LocalCollectionItem>(
        await txn.getAllAsync<JsonRow>(
          "SELECT json FROM collection_items ORDER BY addedAt DESC",
        ),
      );
      const merged = mergeCollectionSnapshot(
        localCollections,
        localCollectionItems,
        cloudCollections,
        cloudCollectionItems,
      );
      await txn.runAsync("DELETE FROM collections");
      await txn.runAsync("DELETE FROM collection_items");
      for (const collection of merged.collections) {
        await this.putCollection(txn, collection);
      }
      for (const collectionItem of merged.collectionItems) {
        await this.putCollectionItem(txn, collectionItem);
      }
      changedCollections = merged.changedCollections;
      changedCollectionItems = merged.changedCollectionItems;
      localCollectionsToPush = merged.localCollectionsToPush;
      localCollectionItemsToPush = merged.localCollectionItemsToPush;
    });
    return {
      changedCollections,
      changedCollectionItems,
      localCollectionsToPush,
      localCollectionItemsToPush,
    };
  }

  async saveCollection(collection: LocalCollection): Promise<void> {
    await this.runTransaction(async (txn) => {
      await this.putCollection(txn, collection);
      await txn.runAsync(
        "DELETE FROM pending_sync_deletions WHERE id = ?",
        `collection:${collection.collectionId}`,
      );
    });
  }

  async removeCollection(
    collectionId: string,
    updatedAt?: number,
  ): Promise<void> {
    await this.runTransaction(async (txn) => {
      const collectionRow = await txn.getFirstAsync<JsonRow>(
        "SELECT json FROM collections WHERE collectionId = ? LIMIT 1",
        collectionId,
      );
      const collection = decodeJson<LocalCollection>(collectionRow);
      const itemRows = await txn.getAllAsync<JsonRow>(
        "SELECT json FROM collection_items WHERE collectionId = ?",
        collectionId,
      );
      const items = decodeJsonRows<LocalCollectionItem>(itemRows);
      const deletionId = `collection:${collectionId}`;
      const pendingRow = await txn.getFirstAsync<JsonRow>(
        "SELECT json FROM pending_sync_deletions WHERE id = ? LIMIT 1",
        deletionId,
      );
      const pending = decodeJson<PendingSyncDeletion>(pendingRow);
      const now =
        updatedAt ??
        nextSyncTimestamp(
          collection?.updatedAt,
          pending?.createdAt,
          ...items.map((item) => item.updatedAt),
        );
      const deletion: PendingSyncDeletion = {
        id: deletionId,
        kind: "collection",
        generation: createPendingSyncDeletionGeneration(),
        collectionId,
        createdAt: now,
      };
      if (collection) {
        await this.putCollection(txn, {
          ...collection,
          removed: true,
          updatedAt: now,
        });
      }
      for (const item of items) {
        await this.putCollectionItem(txn, {
          ...item,
          removed: true,
          updatedAt: now,
        });
      }
      await txn.runAsync(
        `INSERT OR REPLACE INTO pending_sync_deletions (id, kind, json, createdAt)
         VALUES (?, ?, ?, ?)`,
        deletion.id,
        deletion.kind,
        encodeJson(deletion),
        deletion.createdAt,
      );
    });
  }

  async getPendingSyncDeletions(): Promise<PendingSyncDeletion[]> {
    const rows = await this.db.getAllAsync<JsonRow>(
      "SELECT json FROM pending_sync_deletions ORDER BY createdAt ASC, id ASC",
    );
    return decodeJsonRows<PendingSyncDeletion>(rows);
  }

  async clearPendingSyncDeletion(deletion: PendingSyncDeletion): Promise<void> {
    await this.runWrite(() =>
      this.db.runAsync(
        "DELETE FROM pending_sync_deletions WHERE id = ? AND json = ?",
        deletion.id,
        encodeJson(deletion),
      ),
    );
  }

  private async getCollectionItemFrom(
    db: SQLiteExecutor,
    collectionId: string,
    libraryItemId: string,
  ): Promise<LocalCollectionItem | null> {
    const row = await db.getFirstAsync<JsonRow>(
      "SELECT json FROM collection_items WHERE id = ? LIMIT 1",
      makeCollectionItemId(collectionId, libraryItemId),
    );
    return decodeJson<LocalCollectionItem>(row);
  }

  async addCollectionItems(
    collectionId: string,
    libraryItemIds: string[],
    updatedAt?: number,
  ): Promise<void> {
    await this.runTransaction(async (txn) => {
      const collectionRow = await txn.getFirstAsync<JsonRow>(
        "SELECT json FROM collections WHERE collectionId = ? LIMIT 1",
        collectionId,
      );
      const collection = decodeJson<LocalCollection>(collectionRow);
      if (!collection || collection.removed) return;
      const existingItems = await Promise.all(
        libraryItemIds.map((libraryItemId) =>
          this.getCollectionItemFrom(txn, collectionId, libraryItemId),
        ),
      );
      const now =
        updatedAt ??
        nextSyncTimestamp(...existingItems.map((item) => item?.updatedAt));
      for (const [index, libraryItemId] of libraryItemIds.entries()) {
        // Preserve the original addedAt on re-add — the Convex counterpart
        // keeps it, and getCollectionItems orders by addedAt, so fabricating
        // a new timestamp makes item order drift across devices.
        const existing = existingItems[index];
        const item: LocalCollectionItem = {
          collectionId,
          libraryItemId,
          addedAt: existing?.addedAt ?? now,
          updatedAt: now,
          removed: false,
        };
        await this.putCollectionItem(txn, item);
      }
    });
  }

  async removeCollectionItems(
    collectionId: string,
    libraryItemIds: string[],
    updatedAt?: number,
  ): Promise<void> {
    await this.runTransaction(async (txn) => {
      const existingItems = await Promise.all(
        libraryItemIds.map((libraryItemId) =>
          this.getCollectionItemFrom(txn, collectionId, libraryItemId),
        ),
      );
      const now =
        updatedAt ??
        nextSyncTimestamp(...existingItems.map((item) => item?.updatedAt));
      for (const [index, libraryItemId] of libraryItemIds.entries()) {
        const existing = existingItems[index];
        await this.putCollectionItem(txn, {
          collectionId,
          libraryItemId,
          // Keep the row's original addedAt on the tombstone (cloud does the
          // same); only updatedAt reflects the removal.
          addedAt: existing?.addedAt ?? now,
          updatedAt: now,
          removed: true,
        });
      }
    });
  }

  async getAllSourceLinks(options?: {
    includeRemoved?: boolean;
  }): Promise<LocalSourceLink[]> {
    // `removed` only lives inside the JSON blob (there is no column for it), so
    // the predicate goes through SQLite's JSON1 extension. Filtering in SQL
    // keeps tombstones off the bridge and out of `JSON.parse` on every library
    // hydration; sync merges opt back in with `includeRemoved`.
    const rows = await this.db.getAllAsync<JsonRow>(
      options?.includeRemoved
        ? "SELECT json FROM source_links ORDER BY createdAt ASC"
        : "SELECT json FROM source_links WHERE json_extract(json, '$.removed') IS NOT 1 ORDER BY createdAt ASC",
    );
    return decodeJsonRows<LocalSourceLink>(rows);
  }

  applyChapterProgressSnapshot(
    progress: LocalChapterProgress[],
  ): Promise<ProgressSnapshotMerge<LocalChapterProgress>> {
    return this.mergeChapterProgressBatch(progress);
  }

  applyMangaProgressSnapshot(
    progress: LocalMangaProgress[],
  ): Promise<ProgressSnapshotMerge<LocalMangaProgress>> {
    return this.mergeMangaProgressBatch(progress);
  }

  async applyInstalledSourcesSnapshot(
    sources: InstalledSource[],
  ): Promise<void> {
    await this.runTransaction(async (txn) => {
      for (const source of sources) {
        // The snapshot was merged (and hydrated over the network) outside this
        // transaction, so guard by updatedAt: a source installed/updated/
        // uninstalled concurrently has a newer row that must not be rolled
        // back to the snapshot's stale view.
        const existingRow = await txn.getFirstAsync<JsonRow>(
          "SELECT json FROM installed_sources WHERE id = ? LIMIT 1",
          source.id,
        );
        const existing = decodeJson<InstalledSource>(existingRow);
        if (existing && (existing.updatedAt ?? 0) > (source.updatedAt ?? 0)) {
          continue;
        }
        await this.putInstalledSource(txn, source);
      }
    });
  }
}
