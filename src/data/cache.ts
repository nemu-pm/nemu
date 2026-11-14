/**
 * Cache store for local-only data (WASMs, metadata, images, JSON)
 * Can be cleared without losing user data
 */
import { ProfileWriteFence } from "./profile-write-fence";

export interface CacheStore {
  get(key: string): Promise<ArrayBuffer | null>;
  set(key: string, data: ArrayBuffer): Promise<void>;
  getJson<T>(key: string): Promise<T | null>;
  setJson<T>(key: string, data: T): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

const PROFILE_CACHE_PREFIX = "profile-cache";

/** Key prefix owning every user-content cache entry of one data profile. */
export function profileCacheKeyPrefix(profileId: string | undefined): string {
  const profile =
    profileId === undefined
      ? "anonymous"
      : `owned:${encodeURIComponent(profileId)}`;
  return `${PROFILE_CACHE_PREFIX}:${profile}:`;
}

function profileCacheKey(profileId: string | undefined, key: string): string {
  return `${profileCacheKeyPrefix(profileId)}${key}`;
}

/**
 * True for entries written before user content was namespaced per profile
 * (`image:…`, `manga:…`, `chapters:…`, …). Nothing reads them any more — the
 * profile-scoped store only ever looks under `profile-cache:…` — so they are
 * unreachable bytes that must be swept instead of leaking authenticated source
 * content forward forever. Executable AIX packages are profile-owned too:
 * custom/private registries can reuse public IDs, so sharing by ID would let
 * one account supply bytes that another account later executes.
 */
export function isLegacyUnscopedCacheKey(key: string): boolean {
  return !key.startsWith(`${PROFILE_CACHE_PREFIX}:`);
}

/**
 * Bulk key maintenance, implemented by the real IndexedDB store only. It is
 * deliberately not part of `CacheStore`: read/write consumers (and their test
 * doubles) have no business enumerating other profiles' keys.
 */
export interface CacheStoreMaintenance {
  deleteMatchingKeys(predicate: (key: string) => boolean): Promise<number>;
}

/**
 * Binds user-content cache operations to one immutable data profile.
 *
 * The immutable binding is important during account switches: an async write
 * from a disposed source runtime continues writing to its original profile and
 * can never land in the newly-active account's namespace.
 */
export class ProfileScopedCacheStore implements CacheStore {
  private readonly store: CacheStore;
  private readonly profileId: string | undefined;
  private readonly writeFence: ProfileWriteFence;

  constructor(store: CacheStore, profileId: string | undefined) {
    this.store = store;
    this.profileId = profileId;
    this.writeFence = new ProfileWriteFence(profileId);
  }

  private key(key: string): string {
    return profileCacheKey(this.profileId, key);
  }

  get(key: string): Promise<ArrayBuffer | null> {
    return this.store.get(this.key(key));
  }

  set(key: string, data: ArrayBuffer): Promise<void> {
    return this.writeFence.run(() => this.store.set(this.key(key), data));
  }

  getJson<T>(key: string): Promise<T | null> {
    return this.store.getJson<T>(this.key(key));
  }

  setJson<T>(key: string, data: T): Promise<void> {
    return this.writeFence.run(() => this.store.setJson(this.key(key), data));
  }

  delete(key: string): Promise<void> {
    return this.writeFence.run(() => this.store.delete(this.key(key)));
  }

  /** Explicit cache clearing remains device-wide, matching the existing UI. */
  clear(): Promise<void> {
    return this.store.clear();
  }
}

const DB_NAME = "nemu-cache";
const DB_VERSION = 1;
const STORE_NAME = "cache";

/**
 * `transaction()` throws InvalidStateError only when the connection is closed
 * or closing (or during an upgrade, which this store never transacts in).
 */
function isClosingConnectionError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "InvalidStateError"
  );
}

/**
 * IndexedDB-backed cache store
 *
 * The connection is opened once and reused, but the browser can close it
 * underneath us: WebKit does after backgrounding or losing its IndexedDB
 * process, and another tab's upgrade or delete asks us to via `versionchange`.
 * A closed connection is forgotten so the next operation opens a fresh one;
 * an operation that reaches it before the `close` event does is retried once
 * on a fresh connection. Any other failure rejects as before.
 */
export class IndexedDBCacheStore implements CacheStore, CacheStoreMaintenance {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private getDB(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      const opening: Promise<IDBDatabase> = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          db.onclose = () => this.forgetDB(opening);
          db.onversionchange = () => {
            db.close();
            this.forgetDB(opening);
          };
          resolve(db);
        };

        request.onupgradeneeded = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
      });
      // A failed open is not cached: the next operation tries again.
      opening.catch(() => this.forgetDB(opening));
      this.dbPromise = opening;
    }
    return this.dbPromise;
  }

  private forgetDB(connection: Promise<IDBDatabase>): void {
    if (this.dbPromise === connection) this.dbPromise = null;
  }

  /**
   * Run `operation` in a fresh transaction. It is called synchronously after
   * the transaction is created, so its requests are placed while it is active.
   */
  private async withStore<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => Promise<T>,
  ): Promise<T> {
    const connection = this.getDB();
    const db = await connection;
    let tx: IDBTransaction;
    try {
      tx = db.transaction(STORE_NAME, mode);
    } catch (error) {
      if (!isClosingConnectionError(error)) throw error;
      this.forgetDB(connection);
      tx = (await this.getDB()).transaction(STORE_NAME, mode);
    }
    return operation(tx.objectStore(STORE_NAME));
  }

  async get(key: string): Promise<ArrayBuffer | null> {
    return this.withStore("readonly", (store) => {
      return new Promise((resolve, reject) => {
        const request = store.get(key);

        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result ?? null);
      });
    });
  }

  async set(key: string, data: ArrayBuffer): Promise<void> {
    return this.withStore("readwrite", (store) => {
      return new Promise((resolve, reject) => {
        const request = store.put(data, key);

        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve();
      });
    });
  }

  async getJson<T>(key: string): Promise<T | null> {
    try {
      return await this.withStore("readonly", (store) => {
        return new Promise<T | null>((resolve, reject) => {
          const request = store.get(key);

          request.onerror = () => reject(request.error);
          request.onsuccess = () => resolve(request.result ?? null);
        });
      });
    } catch {
      return null;
    }
  }

  async setJson<T>(key: string, data: T): Promise<void> {
    try {
      await this.withStore("readwrite", (store) => {
        return new Promise<void>((resolve, reject) => {
          const request = store.put(data, key);

          request.onerror = () => reject(request.error);
          request.onsuccess = () => resolve();
        });
      });
    } catch {
      // Silently fail - cache is best-effort
    }
  }

  async delete(key: string): Promise<void> {
    return this.withStore("readwrite", (store) => {
      return new Promise((resolve, reject) => {
        const request = store.delete(key);

        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve();
      });
    });
  }

  async clear(): Promise<void> {
    return this.withStore("readwrite", (store) => {
      return new Promise((resolve, reject) => {
        const request = store.clear();

        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve();
      });
    });
  }

  /**
   * Delete every entry whose key satisfies `predicate`, in one transaction.
   * Resolves with the number of deleted entries.
   */
  async deleteMatchingKeys(
    predicate: (key: string) => boolean,
  ): Promise<number> {
    return this.withStore("readwrite", (store) => {
      return new Promise((resolve, reject) => {
        const tx = store.transaction;
        const request = store.openKeyCursor();
        let deleted = 0;

        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          const key = cursor.key;
          if (typeof key === "string" && predicate(key)) {
            store.delete(key);
            deleted += 1;
          }
          cursor.continue();
        };

        tx.onerror = () =>
          reject(tx.error ?? new Error("Cache key sweep failed."));
        tx.onabort = () =>
          reject(tx.error ?? new Error("Cache key sweep aborted."));
        tx.oncomplete = () => resolve(deleted);
      });
    });
  }
}

let sharedMaintenanceStore: IndexedDBCacheStore | null = null;

function defaultMaintenanceStore(): CacheStoreMaintenance {
  sharedMaintenanceStore ??= new IndexedDBCacheStore();
  return sharedMaintenanceStore;
}

/**
 * Delete every cached user-content entry belonging to one data profile.
 *
 * Cached pages, covers and metadata for an authenticated profile can be
 * authenticated source content, so removing an account from this device has to
 * remove them too, including executable source packages from private/custom
 * registries.
 */
export function deleteProfileCacheEntries(
  profileId: string | undefined,
  store: CacheStoreMaintenance = defaultMaintenanceStore(),
): Promise<number> {
  const prefix = profileCacheKeyPrefix(profileId);
  return store.deleteMatchingKeys((key) => key.startsWith(prefix));
}

// v2 additionally removes legacy unscoped AIX executables; v1 treated them as
// globally shareable and therefore cannot suppress this security sweep.
const LEGACY_SWEEP_FLAG = "nemu:cache-legacy-sweep:v2";
let legacySweepPromise: Promise<number> | null = null;

/**
 * One-time garbage collection of pre-namespacing cache entries.
 *
 * Namespacing user content under `profile-cache:…` orphaned every entry written
 * by an older build: unreachable, unbounded, and potentially authenticated
 * source data. They cannot be attributed to a profile after the fact, so they
 * are deleted rather than migrated. Best-effort and idempotent — the flag only
 * avoids repeating the scan.
 */
export function sweepLegacyCacheEntries(
  store: CacheStoreMaintenance = defaultMaintenanceStore(),
): Promise<number> {
  return store.deleteMatchingKeys(isLegacyUnscopedCacheKey);
}

export function sweepLegacyCacheEntriesOnce(
  store: CacheStoreMaintenance = defaultMaintenanceStore(),
): Promise<number> {
  if (legacySweepPromise) return legacySweepPromise;

  let alreadySwept = false;
  try {
    alreadySwept = localStorage.getItem(LEGACY_SWEEP_FLAG) === "1";
  } catch {
    // No localStorage (private mode, RN): fall back to once per session.
  }
  if (alreadySwept) return Promise.resolve(0);

  legacySweepPromise = sweepLegacyCacheEntries(store)
    .then((deleted) => {
      try {
        localStorage.setItem(LEGACY_SWEEP_FLAG, "1");
      } catch {
        // ignore
      }
      if (deleted > 0) {
        console.log(
          `[cache] Removed ${deleted} un-namespaced legacy cache entries.`,
        );
      }
      return deleted;
    })
    .catch((error) => {
      // Do not persist the flag: retry on the next launch.
      console.error("[cache] Legacy cache sweep failed:", error);
      legacySweepPromise = null;
      return 0;
    });

  return legacySweepPromise;
}

// Re-export CacheKeys from centralized keys module
export { CacheKeys } from "./keys";
