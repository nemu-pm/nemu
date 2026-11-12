import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import type { NativeKVStore } from "./contracts";
import {
  getMobileDataProfileSnapshot,
  getMobileProfileDatabaseName,
  loadMobileDataProfile,
  resetMobileDataProfileForTesting,
  retainMobileDataProfile,
  setMobileDataProfileStorageForTesting,
  type MobileDataProfileSnapshot,
} from "./mobileDataProfile";
import {
  resolveMobileDataRenderState,
  type MobileDataRenderInput,
} from "./mobileDataRenderState";
import { SecureNativeKVStore } from "./nativeKV";
import {
  MOBILE_ANONYMOUS_DATABASE_NAME,
  MOBILE_DATABASE_NAME,
} from "./nativeDatabase";

const unloaded: MobileDataProfileSnapshot = {
  loaded: false,
  retainedProfileId: null,
  legacyDatabaseOwner: null,
};
const loaded = (
  overrides: Partial<MobileDataProfileSnapshot> = {},
): MobileDataProfileSnapshot => ({
  loaded: true,
  retainedProfileId: null,
  legacyDatabaseOwner: null,
  pendingCleanupProfileId: null,
  ...overrides,
});
const keychainError = new Error("User interaction is not allowed.");

/** Signed out, record loaded, nothing retained: the device library. */
const anonymous: MobileDataRenderInput = {
  state: loaded(),
  sessionProfileId: null,
  loadError: null,
  persistError: null,
  requestProfileId: null,
  anonymousDatabaseExists: () => false,
};
const retainedA = loaded({
  retainedProfileId: "user:a",
  legacyDatabaseOwner: "user:a",
});

describe("resolveMobileDataRenderState", () => {
  test("not-loaded while the record is read, with or without a session", () => {
    expect(
      resolveMobileDataRenderState({ ...anonymous, state: unloaded }),
    ).toEqual({ kind: "not-loaded" });
    expect(
      resolveMobileDataRenderState({
        ...anonymous,
        state: unloaded,
        sessionProfileId: "user:a",
        requestProfileId: "user:a",
      }),
    ).toEqual({ kind: "not-loaded" });
  });

  test("ready: the anonymous library, or the retained account before and after its session", () => {
    expect(resolveMobileDataRenderState(anonymous)).toEqual({
      kind: "ready",
      profileId: null,
      databaseName: MOBILE_DATABASE_NAME,
    });
    expect(
      resolveMobileDataRenderState({ ...anonymous, state: retainedA }),
    ).toEqual({
      kind: "ready",
      profileId: "user:a",
      databaseName: MOBILE_DATABASE_NAME,
    });
    expect(
      resolveMobileDataRenderState({
        ...anonymous,
        state: retainedA,
        sessionProfileId: "user:a",
        requestProfileId: "user:a",
      }),
    ).toEqual({
      kind: "ready",
      profileId: "user:a",
      databaseName: MOBILE_DATABASE_NAME,
    });
  });

  test("no-selection while the session's account is not retained: first sign-in, or another account", () => {
    expect(
      resolveMobileDataRenderState({
        ...anonymous,
        sessionProfileId: "user:a",
        requestProfileId: "user:a",
      }),
    ).toEqual({
      kind: "no-selection",
      sessionProfileId: "user:a",
      retainedProfileId: null,
    });
    expect(
      resolveMobileDataRenderState({
        ...anonymous,
        state: retainedA,
        sessionProfileId: "user:b",
        requestProfileId: "user:b",
      }),
    ).toEqual({
      kind: "no-selection",
      sessionProfileId: "user:b",
      retainedProfileId: "user:a",
    });
  });

  test("an unreadable record runs local-only on the device library, whatever the session", () => {
    const loadFailed = {
      ...anonymous,
      state: unloaded,
      loadError: keychainError,
      sessionProfileId: "user:a",
      requestProfileId: "user:a",
    };
    expect(resolveMobileDataRenderState(loadFailed)).toEqual({
      kind: "local-only",
      failure: "profile-load",
      error: keychainError,
      databaseName: MOBILE_DATABASE_NAME,
    });
    expect(
      resolveMobileDataRenderState({
        ...loadFailed,
        anonymousDatabaseExists: () => true,
      }),
    ).toMatchObject({
      kind: "local-only",
      databaseName: MOBILE_ANONYMOUS_DATABASE_NAME,
    });
  });

  test("a retain failure for the current attempt runs local-only on the library the device shows signed out", () => {
    const persistError = { profileId: "user:b", error: keychainError };
    const retainFailed = {
      ...anonymous,
      state: retainedA,
      sessionProfileId: "user:b",
      requestProfileId: "user:b",
      persistError,
    };
    expect(resolveMobileDataRenderState(retainFailed)).toEqual({
      kind: "local-only",
      failure: "profile-persist",
      error: keychainError,
      databaseName: MOBILE_DATABASE_NAME,
    });
    // The error belongs to an earlier account attempt, or the retain effect
    // has not reset for this session yet: fail closed instead.
    expect(
      resolveMobileDataRenderState({
        ...retainFailed,
        sessionProfileId: "user:c",
        requestProfileId: "user:c",
      }).kind,
    ).toBe("no-selection");
    expect(
      resolveMobileDataRenderState({ ...retainFailed, requestProfileId: "user:a" })
        .kind,
    ).toBe("no-selection");
  });

  test("a removal fence keeps its profile mounted through a retain failure", () => {
    const fenced = loaded({
      retainedProfileId: "user:a",
      legacyDatabaseOwner: "user:a",
      pendingCleanupProfileId: "user:a",
    });
    expect(
      resolveMobileDataRenderState({
        ...anonymous,
        state: fenced,
        sessionProfileId: "user:b",
        requestProfileId: "user:b",
        persistError: { profileId: "user:b", error: keychainError },
      }),
    ).toEqual({
      kind: "ready",
      profileId: "user:a",
      databaseName: MOBILE_DATABASE_NAME,
    });
  });

  test("the anonymous database file is checked only when storage failed", () => {
    let checks = 0;
    const counted = () => {
      checks += 1;
      return false;
    };
    resolveMobileDataRenderState({ ...anonymous, anonymousDatabaseExists: counted });
    resolveMobileDataRenderState({
      ...anonymous,
      state: unloaded,
      anonymousDatabaseExists: counted,
    });
    expect(checks).toBe(0);
    resolveMobileDataRenderState({
      ...anonymous,
      state: unloaded,
      loadError: keychainError,
      anonymousDatabaseExists: counted,
    });
    expect(checks).toBe(1);
  });
});

class ControlledKVStore implements NativeKVStore {
  readonly values = new Map<string, string>();
  failKey: string | null = null;

  async getString(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async setString(key: string, value: string): Promise<void> {
    this.values.set(key, value);
    if (key === this.failKey) throw new Error(`injected failure for ${key}`);
  }

  async remove(key: string): Promise<void> {
    this.values.delete(key);
  }
}

describe("resolveMobileDataRenderState over the profile store", () => {
  let storage: ControlledKVStore;

  beforeEach(async () => {
    storage = new ControlledKVStore();
    await setMobileDataProfileStorageForTesting(storage);
    await resetMobileDataProfileForTesting();
  });

  afterAll(async () => {
    await setMobileDataProfileStorageForTesting(new SecureNativeKVStore());
  });

  /** The provider's sequence: load, sign in, retain fails, retry succeeds. */
  test("sign-in, keychain write failure, foreground retry, recovery", async () => {
    const render = (
      overrides: Partial<Omit<MobileDataRenderInput, "state">>,
    ) =>
      resolveMobileDataRenderState({
        ...anonymous,
        ...overrides,
        state: getMobileDataProfileSnapshot(),
      });

    expect(render({}).kind).toBe("not-loaded");
    await loadMobileDataProfile();
    expect(render({})).toEqual({
      kind: "ready",
      profileId: null,
      databaseName: MOBILE_DATABASE_NAME,
    });

    // The session arrives; the retain effect starts for it.
    const session = { sessionProfileId: "user:a", requestProfileId: "user:a" };
    expect(render(session).kind).toBe("no-selection");

    storage.failKey = "nemu.mobile.last-profile-id";
    const persistError = await retainMobileDataProfile("user:a").then(
      () => null,
      (error: Error) => ({ profileId: "user:a", error }),
    );
    if (!persistError) throw new Error("the retain should have failed");
    // The owner was written before the retained id failed, so the device
    // library now belongs to the account; signed out, the device shows the
    // anonymous library, and that is what local-only opens.
    expect(render({ ...session, persistError })).toEqual({
      kind: "local-only",
      failure: "profile-persist",
      error: persistError.error,
      databaseName: getMobileProfileDatabaseName(null, "user:a"),
    });
    expect(getMobileProfileDatabaseName(null, "user:a")).toBe(
      MOBILE_ANONYMOUS_DATABASE_NAME,
    );

    // Foreground: the retain runs again and the keychain works.
    storage.failKey = null;
    await retainMobileDataProfile("user:a");
    expect(render(session)).toEqual({
      kind: "ready",
      profileId: "user:a",
      databaseName: MOBILE_DATABASE_NAME,
    });
  });
});
