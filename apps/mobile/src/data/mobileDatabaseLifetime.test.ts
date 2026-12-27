import { describe, expect, test } from "bun:test";
import type { SQLiteDatabase } from "expo-sqlite";
import {
  MOBILE_DATABASE_RETIRED,
  createMobileDatabaseLifetime,
  isMobileDatabaseRetiredError,
} from "./mobileDatabaseLifetime";
import { NativeUserDataStore } from "./nativeStore";

// What expo-sqlite rejects with once the provider's connection is closed.
function closedResourceError(): Error {
  return Object.assign(new Error("Access to closed resource"), {
    code: "ERR_ACCESS_CLOSED_RESOURCE",
  });
}

/** A provider database that `close()` turns into a closed connection. */
function fakeProviderDatabase() {
  let closed = false;
  const calls: string[] = [];
  const query = (name: string) => async () => {
    calls.push(name);
    // A query already queued when the connection closes fails the same way.
    await Promise.resolve();
    if (closed) throw closedResourceError();
    return [];
  };
  const db = {
    databasePath: "/SQLite/nemu-profile.db",
    getAllAsync: query("getAllAsync"),
    getFirstAsync: async () => {
      calls.push("getFirstAsync");
      if (closed) throw closedResourceError();
      return null;
    },
    runAsync: query("runAsync"),
    execAsync: query("execAsync"),
    withExclusiveTransactionAsync: async (
      task: (txn: unknown) => Promise<void>,
    ) => {
      calls.push("withExclusiveTransactionAsync");
      if (closed) throw closedResourceError();
      await task({ runAsync: async () => ({}) });
    },
    isInTransactionSync: () => {
      if (closed) throw closedResourceError();
      return false;
    },
  };
  return {
    db: db as unknown as SQLiteDatabase,
    calls,
    close: () => {
      closed = true;
    },
  };
}

describe("mobile database lifetime", () => {
  test("passes results, properties and every error through while held", async () => {
    const provider = fakeProviderDatabase();
    const lifetime = createMobileDatabaseLifetime(provider.db);
    lifetime.hold();

    expect(lifetime.db.databasePath).toBe("/SQLite/nemu-profile.db");
    await expect(lifetime.db.getAllAsync("SELECT 1")).resolves.toEqual([]);
    // Closed under a live store is a real fault and stays visible.
    provider.close();
    await expect(lifetime.db.getAllAsync("SELECT 1")).rejects.toThrow(
      "Access to closed resource",
    );
    expect(() => lifetime.db.isInTransactionSync()).toThrow(
      "Access to closed resource",
    );
  });

  test("reproduces the profile switch: stale store work ends as retired", async () => {
    const provider = fakeProviderDatabase();
    const lifetime = createMobileDatabaseLifetime(provider.db);
    const release = lifetime.hold();
    const store = new NativeUserDataStore(lifetime.db);

    // A reload is in flight when the provider unmounts: the store provider's
    // cleanup lets go and SQLiteProvider closes its connection.
    const inFlight = store.getLibraryEntries();
    release();
    provider.close();
    await expect(inFlight).rejects.toThrow(MOBILE_DATABASE_RETIRED);

    // Work the old tree starts later (a sweep's write, the reload after it)
    // never reaches the closed native handle.
    const callsBefore = provider.calls.length;
    await expect(
      store.saveSourceLink({
        id: "link",
        libraryItemId: "item",
        registryId: "registry",
        sourceId: "source",
        sourceMangaId: "manga",
        createdAt: 1,
        updatedAt: 1,
      } as Parameters<NativeUserDataStore["saveSourceLink"]>[0]),
    ).rejects.toThrow(MOBILE_DATABASE_RETIRED);
    await expect(store.getLibraryEntries()).rejects.toThrow(
      MOBILE_DATABASE_RETIRED,
    );
    expect(provider.calls.length).toBe(callsBefore);
  });

  test("a retired handle keeps other failures as they are", async () => {
    const lifetime = createMobileDatabaseLifetime({
      runAsync: async () => {
        throw new Error("UNIQUE constraint failed");
      },
    });
    const release = lifetime.hold();
    const pending = lifetime.db.runAsync();
    release();
    await expect(pending).rejects.toThrow("UNIQUE constraint failed");
  });

  test("sync calls throw retired and a remount holds the handle again", () => {
    const provider = fakeProviderDatabase();
    const lifetime = createMobileDatabaseLifetime(provider.db);
    const release = lifetime.hold();
    release();
    let error: unknown;
    try {
      lifetime.db.isInTransactionSync();
    } catch (caught) {
      error = caught;
    }
    expect(isMobileDatabaseRetiredError(error)).toBe(true);
    expect(isMobileDatabaseRetiredError(closedResourceError())).toBe(false);

    // Fast Refresh re-runs the effect on the same provider database.
    lifetime.hold();
    expect(lifetime.db.isInTransactionSync()).toBe(false);
  });
});
