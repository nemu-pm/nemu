// Keychain items Nemu writes must stay readable in a launch that starts while
// the device is locked (an iOS prewarm, background sync, a continued download).
// Expo SecureStore writes `WHEN_UNLOCKED` by default, which fails those reads
// with "User interaction is not allowed" and drops the app to local-only, so
// every item is written `AFTER_FIRST_UNLOCK` (`…_THIS_DEVICE_ONLY` where the
// item was device-only) instead.
//
// Items written by earlier builds keep their old accessibility until they are
// written again. SecureStore's lookup does not match on accessibility and its
// update of an existing item sets the requested one, so writing back a value
// that was just read moves it over. That rewrite happens once per key per
// process, only on iOS (Android Keystore has no such attribute), and never when
// a write or delete of the same key has been issued since the read started, so
// it cannot bring back an older value or a deleted item.

export type MobileSecureStoreAccessibilityMigration = {
  /** Taken before a read; hand it to `afterRead`. */
  readToken(key: string): number;
  /** Rewrites a value read under the old accessibility, at most once. */
  afterRead(key: string, value: string | null, token: number): void;
  /** Runs a write or delete of `key` made with the new accessibility. */
  track<T>(key: string, operation: () => T): T;
};

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

export function createMobileSecureStoreAccessibilityMigration({
  enabled,
  rewrite,
}: {
  enabled: boolean;
  /** Writes `value` back to `key` with the new accessibility. */
  rewrite: (key: string, value: string) => unknown;
}): MobileSecureStoreAccessibilityMigration {
  // Keys already written with the new accessibility in this process.
  const current = new Set<string>();
  const generations = new Map<string, number>();
  const pending = new Map<string, number>();

  const settle = (key: string) => {
    const count = (pending.get(key) ?? 1) - 1;
    if (count > 0) pending.set(key, count);
    else pending.delete(key);
  };

  function track<T>(key: string, operation: () => T): T {
    generations.set(key, (generations.get(key) ?? 0) + 1);
    pending.set(key, (pending.get(key) ?? 0) + 1);
    let result: T;
    try {
      result = operation();
    } catch (error) {
      settle(key);
      throw error;
    }
    if (!isPromiseLike(result)) {
      settle(key);
      current.add(key);
      return result;
    }
    return Promise.resolve(result).then(
      (value) => {
        settle(key);
        current.add(key);
        return value;
      },
      (error: unknown) => {
        settle(key);
        throw error;
      },
    ) as T;
  }

  return {
    readToken(key) {
      return generations.get(key) ?? 0;
    },
    afterRead(key, value, token) {
      if (
        !enabled ||
        value === null ||
        current.has(key) ||
        pending.has(key) ||
        (generations.get(key) ?? 0) !== token
      ) {
        return;
      }
      current.add(key);
      // The read already succeeded; a failed rewrite only leaves the item as
      // it was, to be tried again on a later read.
      const forget = () => current.delete(key);
      try {
        const result = track(key, () => rewrite(key, value));
        if (isPromiseLike(result)) result.then(undefined, forget);
      } catch {
        forget();
      }
    },
    track,
  };
}
