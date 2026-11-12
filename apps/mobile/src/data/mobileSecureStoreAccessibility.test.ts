import { describe, expect, test } from "bun:test";
import { createMobileSecureStoreAccessibilityMigration } from "./mobileSecureStoreAccessibility";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("secure store accessibility migration", () => {
  test("rewrites a value read under the old accessibility once per key", () => {
    const rewrites: [string, string][] = [];
    const migration = createMobileSecureStoreAccessibilityMigration({
      enabled: true,
      rewrite: (key, value) => {
        rewrites.push([key, value]);
      },
    });

    for (let i = 0; i < 3; i += 1) {
      migration.afterRead("profile", "a", migration.readToken("profile"));
    }
    migration.afterRead("missing", null, migration.readToken("missing"));
    migration.afterRead("consent", "yes", migration.readToken("consent"));

    expect(rewrites).toEqual([
      ["profile", "a"],
      ["consent", "yes"],
    ]);
  });

  test("leaves items alone where the platform has no accessibility (Android)", () => {
    let rewrites = 0;
    const migration = createMobileSecureStoreAccessibilityMigration({
      enabled: false,
      rewrite: () => {
        rewrites += 1;
      },
    });
    migration.afterRead("profile", "a", migration.readToken("profile"));
    expect(rewrites).toBe(0);
  });

  test("a key written in this process is already current", async () => {
    let rewrites = 0;
    const migration = createMobileSecureStoreAccessibilityMigration({
      enabled: true,
      rewrite: () => {
        rewrites += 1;
      },
    });
    await migration.track("profile", async () => undefined);
    migration.track("cookie", () => undefined);
    migration.afterRead("profile", "b", migration.readToken("profile"));
    migration.afterRead("cookie", "c", migration.readToken("cookie"));
    expect(rewrites).toBe(0);
  });

  test("never rewrites over a write issued while the read was in flight", async () => {
    const rewrites: string[] = [];
    const migration = createMobileSecureStoreAccessibilityMigration({
      enabled: true,
      rewrite: (_key, value) => {
        rewrites.push(value);
      },
    });
    const token = migration.readToken("profile");
    // The read observed "old"; a newer value was written before it returned.
    await migration.track("profile", async () => undefined);
    migration.afterRead("profile", "old", token);
    expect(rewrites).toEqual([]);
  });

  test("never resurrects an item whose delete is still pending", async () => {
    const rewrites: string[] = [];
    const migration = createMobileSecureStoreAccessibilityMigration({
      enabled: true,
      rewrite: (_key, value) => {
        rewrites.push(value);
      },
    });
    const deletion = deferred();
    const pending = migration.track("cookie.1", () => deletion.promise);
    // A synchronous read can still see the item before the queued delete runs.
    migration.afterRead("cookie.1", "stale", migration.readToken("cookie.1"));
    expect(rewrites).toEqual([]);
    deletion.resolve();
    await pending;
  });

  test("a failed rewrite is tried again on a later read without failing the read", async () => {
    let attempts = 0;
    const migration = createMobileSecureStoreAccessibilityMigration({
      enabled: true,
      rewrite: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("User interaction is not allowed.");
      },
    });
    migration.afterRead("profile", "a", migration.readToken("profile"));
    await flush();
    migration.afterRead("profile", "a", migration.readToken("profile"));
    await flush();
    migration.afterRead("profile", "a", migration.readToken("profile"));
    expect(attempts).toBe(2);

    const syncMigration = createMobileSecureStoreAccessibilityMigration({
      enabled: true,
      rewrite: () => {
        throw new Error("User interaction is not allowed.");
      },
    });
    expect(() =>
      syncMigration.afterRead("cookie", "c", syncMigration.readToken("cookie")),
    ).not.toThrow();
  });

  test("track passes results and errors through", async () => {
    const migration = createMobileSecureStoreAccessibilityMigration({
      enabled: true,
      rewrite: () => undefined,
    });
    expect(migration.track("a", () => 1)).toBe(1);
    await expect(migration.track("a", async () => 2)).resolves.toBe(2);
    await expect(
      migration.track("a", async () => {
        throw new Error("write failed");
      }),
    ).rejects.toThrow("write failed");
    expect(() =>
      migration.track("a", () => {
        throw new Error("sync write failed");
      }),
    ).toThrow("sync write failed");
  });
});
