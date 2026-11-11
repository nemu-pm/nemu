import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  AidokuResultError,
  AidokuResultErrorCode,
  CloudflareBlockedError,
} from "@nemu.pm/aidoku-runtime";
import { parseMobileAidokuSandboxResponse } from "./mobileAidokuSandboxProtocol";
import type { MobileAidokuExecutorSource } from "./mobileSourceExecutor";
import type { MobileSourceSessionCache } from "./mobileSourceExecutorCache";
import type { MobileRuntimeSource } from "./mobileSourceRuntime";
import {
  AIDOKU_RESULT_ERROR_MESSAGE_CODE,
  completeMobileSourceLogin,
  completeMobileSourceLogout,
  getMobileSourceLoginCapabilities,
  isMobileSourceLoginRejection,
  resetMobileSourceRuntimeSettings,
  runMobileSourceSettingsOperation,
} from "./mobileSourceSettingsExecutor";
import {
  resetMobileSourceProfileScopeForTesting,
  transitionMobileSourceProfile,
} from "./mobileSourceProfileScope";

const runtimeSource = {
  id: "aidoku-community:en.example",
  registryId: "aidoku-community",
  sourceId: "en.example",
  sourceKind: "aidoku",
  name: "Example",
  version: 1,
} as MobileRuntimeSource;

function readyCache(
  source: Partial<MobileAidokuExecutorSource>,
  observedSettings: Record<string, unknown>[],
): MobileSourceSessionCache {
  return {
    async withSession(_source, options, fn) {
      observedSettings.push(options.settings ?? {});
      return fn({
        status: "ready",
        sourceKey: runtimeSource.id,
        runtime: "native-aidoku",
        source: {
          async handlesBasicLogin() {
            return true;
          },
          async handlesWebLogin() {
            return true;
          },
          ...source,
        } as MobileAidokuExecutorSource,
      });
    },
  } as MobileSourceSessionCache;
}

describe("mobile source settings executor", () => {
  beforeEach(resetMobileSourceProfileScopeForTesting);
  afterEach(resetMobileSourceProfileScopeForTesting);

  test("runs basic login in a settings-matched cached session", async () => {
    const calls: unknown[][] = [];
    const observedSettings: Record<string, unknown>[] = [];
    const cache = readyCache(
      {
        async handleBasicLogin(...args) {
          calls.push(args);
          return true;
        },
      },
      observedSettings,
    );

    const result = await runMobileSourceSettingsOperation({
      cache,
      source: runtimeSource,
      settings: { baseUrl: "https://example.com" },
      operation: {
        kind: "basic-login",
        key: "login",
        username: "reader",
        password: "secret",
      },
    });

    expect(result).toEqual({ status: "complete" });
    expect(calls).toEqual([["login", "reader", "secret"]]);
    expect(observedSettings).toEqual([{ baseUrl: "https://example.com" }]);
  });

  test("does not report a rejected login as complete", async () => {
    const cache = readyCache(
      { async handleBasicLogin() { return false; } },
      [],
    );
    expect(
      await runMobileSourceSettingsOperation({
        cache,
        source: runtimeSource,
        settings: {},
        operation: {
          kind: "basic-login",
          key: "login",
          username: "reader",
          password: "wrong",
        },
      }),
    ).toEqual({ status: "rejected", reason: "credentials-rejected" });
  });

  /**
   * The error a sandboxed login throws, as the React Native side sees it: the
   * isolate flattens it to a JSON envelope and the protocol rebuilds a plain
   * Error with only `name` and `code` restored.
   */
  function sandboxEnvelopeError(fields: Record<string, unknown>): unknown {
    try {
      parseMobileAidokuSandboxResponse(
        JSON.stringify({ status: "error", code: "runtime-failed", ...fields }),
      );
    } catch (error) {
      return error;
    }
    throw new Error("expected the sandbox envelope to throw");
  }

  test("pins the runtime's source-message result code", () => {
    expect(AIDOKU_RESULT_ERROR_MESSAGE_CODE).toBe(AidokuResultErrorCode.Message);
  });

  test("reports a source's login refusal as rejected with its message", async () => {
    const cache = readyCache(
      {
        async handleBasicLogin() {
          throw new AidokuResultError(
            AidokuResultErrorCode.Message,
            "Invalid username or password",
          );
        },
      },
      [],
    );
    expect(
      await runMobileSourceSettingsOperation({
        cache,
        source: runtimeSource,
        settings: {},
        operation: {
          kind: "basic-login",
          key: "login",
          username: "reader",
          password: "wrong",
        },
      }),
    ).toEqual({
      status: "rejected",
      reason: "credentials-rejected",
      detail: "Invalid username or password",
    });
  });

  test("recognizes a refusal rebuilt from the native sandbox envelope", async () => {
    const refusal = sandboxEnvelopeError({
      detail: "Session cookie expired",
      errorName: "AidokuResultError",
      errorCode: AidokuResultErrorCode.Message,
    });
    expect(refusal).not.toBeInstanceOf(AidokuResultError);
    expect(isMobileSourceLoginRejection(refusal)).toBe(true);

    const cache = readyCache(
      {
        async handleWebLogin() {
          throw refusal;
        },
      },
      [],
    );
    expect(
      await runMobileSourceSettingsOperation({
        cache,
        source: runtimeSource,
        settings: {},
        operation: {
          kind: "web-login",
          key: "login",
          cookies: { session: "stale" },
        },
      }),
    ).toEqual({
      status: "rejected",
      reason: "credentials-rejected",
      detail: "Session cookie expired",
    });
  });

  test("keeps other login failures as retryable operation errors", async () => {
    const failures: unknown[] = [
      new AidokuResultError(AidokuResultErrorCode.RequestError),
      sandboxEnvelopeError({
        detail: "Request error",
        errorName: "AidokuResultError",
        errorCode: AidokuResultErrorCode.RequestError,
      }),
      // A code-less rebuild cannot be told apart from a decode bug.
      sandboxEnvelopeError({
        detail: "Source error",
        errorName: "AidokuResultError",
      }),
      // A name outside the envelope allow-list is never rebuilt.
      sandboxEnvelopeError({
        detail: "Invalid password",
        errorName: "SourceLoginError",
        errorCode: AidokuResultErrorCode.Message,
      }),
      new CloudflareBlockedError("https://example.com/login", 403),
      new Error("Invalid password"),
    ];
    for (const failure of failures) {
      expect(isMobileSourceLoginRejection(failure)).toBe(false);
      const cache = readyCache(
        {
          async handleBasicLogin() {
            throw failure;
          },
        },
        [],
      );
      await expect(
        runMobileSourceSettingsOperation({
          cache,
          source: runtimeSource,
          settings: {},
          operation: {
            kind: "basic-login",
            key: "login",
            username: "reader",
            password: "secret",
          },
        }),
      ).rejects.toBe(failure);
    }
  });

  test("keeps a notification failure an operation error", async () => {
    const failure = new AidokuResultError(
      AidokuResultErrorCode.Message,
      "Unknown callback",
    );
    const cache = readyCache(
      {
        async handleNotification() {
          throw failure;
        },
      },
      [],
    );
    await expect(
      runMobileSourceSettingsOperation({
        cache,
        source: runtimeSource,
        settings: {},
        operation: { kind: "notification", notification: "nemu://oauth" },
      }),
    ).rejects.toBe(failure);
  });

  test("blocks a login method the source runtime does not implement", async () => {
    const cache = readyCache(
      {
        async handlesBasicLogin() {
          return false;
        },
        async handleBasicLogin() {
          throw new Error("must not run");
        },
      },
      [],
    );

    expect(
      await runMobileSourceSettingsOperation({
        cache,
        source: runtimeSource,
        settings: {},
        operation: {
          kind: "basic-login",
          key: "login",
          username: "reader",
          password: "secret",
        },
      }),
    ).toEqual({
      status: "blocked",
      detail: "This source runtime does not support basic login.",
    });
  });

  test("reports the runtime login capabilities used to disable unsupported rows", async () => {
    const cache = readyCache(
      {
        async handlesBasicLogin() {
          return false;
        },
        async handlesWebLogin() {
          return true;
        },
      },
      [],
    );

    expect(
      await getMobileSourceLoginCapabilities({
        cache,
        source: runtimeSource,
        settings: {},
      }),
    ).toEqual({ basic: false, web: true });
  });

  test("runs web login and notifications through the same boundary", async () => {
    const calls: unknown[][] = [];
    const cache = readyCache(
      {
        async handleWebLogin(...args) {
          calls.push(args);
          return true;
        },
        async handleNotification(...args) {
          calls.push(args);
        },
      },
      [],
    );

    expect(
      await runMobileSourceSettingsOperation({
        cache,
        source: runtimeSource,
        settings: {},
        operation: {
          kind: "web-login",
          key: "login",
          cookies: { session: "abc" },
        },
      }),
    ).toEqual({ status: "complete" });
    expect(
      await runMobileSourceSettingsOperation({
        cache,
        source: runtimeSource,
        settings: {},
        operation: { kind: "notification", notification: "didLogin" },
      }),
    ).toEqual({ status: "complete" });
    expect(calls).toEqual([
      ["login", { session: "abc" }],
      ["didLogin"],
    ]);
  });

  test("commits and notifies login before a later logout notification", async () => {
    // The source's own settings: what its handlers write, and where the login
    // is committed, so the notification reads it there.
    const persistedDefaults: Record<string, unknown> = {};
    const visibleSettings: Record<string, unknown> = {};
    const observedSettings: Record<string, unknown>[] = [];
    const cache = readyCache(
      {
        async handleBasicLogin() {
          persistedDefaults.token = "native-token";
          persistedDefaults.just_logged_in = true;
          return true;
        },
        async handleNotification(notification) {
          if (notification === "login-changed") {
            if (
              persistedDefaults.auth === "logged_in" &&
              persistedDefaults.just_logged_in === true
            ) {
              delete persistedDefaults.just_logged_in;
            } else if (persistedDefaults.auth === undefined) {
              delete persistedDefaults.token;
            }
          }
        },
      },
      observedSettings,
    );

    const result = await completeMobileSourceLogin({
      cache,
      source: runtimeSource,
      schema: [
        {
          key: "auth",
          type: "login",
          title: "Log in",
          notification: "login-changed",
        },
      ],
      setting: {
        key: "auth",
        type: "login",
        title: "Log in",
        notification: "login-changed",
      },
      submission: {
        method: "basic",
        username: "reader",
        password: "secret",
      },
      currentSettings: {},
      async clearSandbox() {},
      async commitSandboxSettings(_sourceKey, patch, deleteKeys) {
        for (const key of deleteKeys) delete persistedDefaults[key];
        Object.assign(persistedDefaults, patch);
      },
      async persistSettings(patch, deleteKeys) {
        for (const key of deleteKeys) delete visibleSettings[key];
        Object.assign(visibleSettings, patch);
      },
    });

    expect(result).toEqual({ status: "complete" });
    expect(persistedDefaults).toEqual({
      token: "native-token",
      auth: "logged_in",
      "auth.username": "reader",
      "auth.password": "secret",
    });
    expect(visibleSettings).toEqual({});
    expect(observedSettings.at(-1)?.auth).toBeUndefined();

    delete persistedDefaults.auth;
    delete persistedDefaults["auth.username"];
    delete persistedDefaults["auth.password"];
    expect(
      await runMobileSourceSettingsOperation({
        cache,
        source: runtimeSource,
        settings: visibleSettings,
        operation: {
          kind: "notification",
          notification: "login-changed",
        },
      }),
    ).toEqual({ status: "complete" });
    expect(persistedDefaults).toEqual({});
  });

  test("rolls back profile credentials and clears native state when login notification fails", async () => {
    const visibleSettings: Record<string, unknown> = { theme: "dark" };
    const nativeState: Record<string, unknown> = {};
    const removedSessions: string[] = [];
    const cache = readyCache(
      {
        async handleBasicLogin() {
          nativeState.token = "native-token";
          nativeState.just_logged_in = true;
          return true;
        },
        async handleNotification() {
          throw new Error("notification failed");
        },
      },
      [],
    );
    cache.remove = (sourceKey) => {
      removedSessions.push(sourceKey);
    };

    await expect(
      completeMobileSourceLogin({
        cache,
        source: runtimeSource,
        schema: [
          {
            key: "auth",
            type: "login",
            title: "Log in",
            notification: "login-changed",
          },
        ],
        setting: {
          key: "auth",
          type: "login",
          title: "Log in",
          notification: "login-changed",
        },
        submission: {
          method: "basic",
          username: "reader",
          password: "secret",
        },
        currentSettings: { ...visibleSettings },
        async clearSandbox() {
          for (const key of Object.keys(nativeState)) delete nativeState[key];
        },
        async commitSandboxSettings(_sourceKey, patch) {
          Object.assign(nativeState, patch);
        },
        async persistSettings(patch, deleteKeys) {
          for (const key of deleteKeys) delete visibleSettings[key];
          Object.assign(visibleSettings, patch);
        },
      }),
    ).rejects.toThrow("notification failed");

    expect(visibleSettings).toEqual({ theme: "dark" });
    expect(nativeState).toEqual({});
    expect(removedSessions).toEqual(["aidoku-community:en.example"]);
  });

  test("clears native state when a login handler mutates state before rejecting", async () => {
    const nativeState: Record<string, unknown> = {};
    const removedSessions: string[] = [];
    const cache = readyCache(
      {
        async handleBasicLogin() {
          nativeState.token = "rejected-token";
          return false;
        },
      },
      [],
    );
    cache.remove = (sourceKey) => removedSessions.push(sourceKey);

    const result = await completeMobileSourceLogin({
      cache,
      source: runtimeSource,
      schema: [{ key: "auth", type: "login", title: "Log in" }],
      setting: { key: "auth", type: "login", title: "Log in" },
      submission: {
        method: "basic",
        username: "reader",
        password: "wrong",
      },
      currentSettings: {},
      async clearSandbox() {
        for (const key of Object.keys(nativeState)) delete nativeState[key];
      },
      async commitSandboxSettings() {
        throw new Error("must not persist rejected credentials");
      },
      async persistSettings() {
        throw new Error("must not persist rejected credentials");
      },
    });

    expect(result).toEqual({
      status: "rejected",
      reason: "credentials-rejected",
    });
    expect(nativeState).toEqual({});
    expect(removedSessions).toEqual(["aidoku-community:en.example"]);
  });

  test("clears native state and skips persistence when a source throws its refusal", async () => {
    const nativeState: Record<string, unknown> = {};
    const removedSessions: string[] = [];
    const cache = readyCache(
      {
        async handleBasicLogin() {
          nativeState.token = "rejected-token";
          throw new AidokuResultError(
            AidokuResultErrorCode.Message,
            "Wrong password",
          );
        },
      },
      [],
    );
    cache.remove = (sourceKey) => removedSessions.push(sourceKey);

    const result = await completeMobileSourceLogin({
      cache,
      source: runtimeSource,
      schema: [{ key: "auth", type: "login", title: "Log in" }],
      setting: { key: "auth", type: "login", title: "Log in" },
      submission: {
        method: "basic",
        username: "reader",
        password: "wrong",
      },
      currentSettings: {},
      async clearSandbox() {
        for (const key of Object.keys(nativeState)) delete nativeState[key];
      },
      async commitSandboxSettings() {
        throw new Error("must not persist rejected credentials");
      },
      async persistSettings() {
        throw new Error("must not persist rejected credentials");
      },
    });

    expect(result).toEqual({
      status: "rejected",
      reason: "credentials-rejected",
      detail: "Wrong password",
    });
    expect(nativeState).toEqual({});
    expect(removedSessions).toEqual(["aidoku-community:en.example"]);
  });

  test("cancels an in-flight login before persistence and clears native state", async () => {
    let releaseHandler!: (accepted: boolean) => void;
    let markHandlerStarted!: () => void;
    const handlerStarted = new Promise<void>((resolve) => {
      markHandlerStarted = resolve;
    });
    const handlerGate = new Promise<boolean>((resolve) => {
      releaseHandler = resolve;
    });
    const nativeState: Record<string, unknown> = {};
    const removedSessions: string[] = [];
    const persistedPatches: Record<string, unknown>[] = [];
    const cache = readyCache(
      {
        async handleBasicLogin() {
          nativeState.token = "native-token";
          markHandlerStarted();
          return handlerGate;
        },
      },
      [],
    );
    cache.remove = (sourceKey) => removedSessions.push(sourceKey);
    const controller = new AbortController();

    const login = completeMobileSourceLogin({
      cache,
      source: runtimeSource,
      schema: [{ key: "auth", type: "login", title: "Log in" }],
      setting: { key: "auth", type: "login", title: "Log in" },
      submission: {
        method: "basic",
        username: "reader",
        password: "secret",
      },
      currentSettings: {},
      signal: controller.signal,
      async clearSandbox() {
        for (const key of Object.keys(nativeState)) delete nativeState[key];
      },
      async commitSandboxSettings(_sourceKey, patch) {
        persistedPatches.push(patch);
      },
      async persistSettings(patch) {
        persistedPatches.push(patch);
      },
    });

    await handlerStarted;
    controller.abort();
    releaseHandler(true);

    await expect(login).rejects.toMatchObject({ name: "AbortError" });
    expect(persistedPatches).toEqual([]);
    expect(nativeState).toEqual({});
    expect(removedSessions).toEqual(["aidoku-community:en.example"]);
  });

  test("rolls back credentials when cancellation races with persistence", async () => {
    let releasePersistence!: () => void;
    let markPersistenceStarted!: () => void;
    const persistenceStarted = new Promise<void>((resolve) => {
      markPersistenceStarted = resolve;
    });
    const persistenceGate = new Promise<void>((resolve) => {
      releasePersistence = resolve;
    });
    // A login an older build stored among the user settings.
    const visibleSettings: Record<string, unknown> = {
      theme: "dark",
      auth: "logged_in",
    };
    const nativeState: Record<string, unknown> = {};
    let persistenceCalls = 0;
    const cache = readyCache(
      {
        async handleBasicLogin() {
          nativeState.token = "native-token";
          return true;
        },
      },
      [],
    );
    cache.remove = () => undefined;
    const controller = new AbortController();

    const login = completeMobileSourceLogin({
      cache,
      source: runtimeSource,
      schema: [{ key: "auth", type: "login", title: "Log in" }],
      setting: { key: "auth", type: "login", title: "Log in" },
      submission: {
        method: "basic",
        username: "reader",
        password: "secret",
      },
      currentSettings: { ...visibleSettings },
      signal: controller.signal,
      async clearSandbox() {
        for (const key of Object.keys(nativeState)) delete nativeState[key];
      },
      async commitSandboxSettings(_sourceKey, patch) {
        Object.assign(nativeState, patch);
      },
      async persistSettings(patch, deleteKeys) {
        persistenceCalls += 1;
        for (const key of deleteKeys) delete visibleSettings[key];
        Object.assign(visibleSettings, patch);
        if (persistenceCalls === 1) {
          markPersistenceStarted();
          await persistenceGate;
        }
      },
    });

    await persistenceStarted;
    controller.abort();
    releasePersistence();

    await expect(login).rejects.toMatchObject({ name: "AbortError" });
    expect(visibleSettings).toEqual({ theme: "dark", auth: "logged_in" });
    expect(nativeState).toEqual({});
    expect(persistenceCalls).toBe(2);
  });

  test("clears native state when a login handler mutates state before throwing", async () => {
    const nativeState: Record<string, unknown> = {};

    await expect(
      completeMobileSourceLogin({
        cache: readyCache(
          {
            async handleBasicLogin() {
              nativeState.token = "partial-token";
              throw new Error("handler failed");
            },
          },
          [],
        ),
        source: runtimeSource,
        schema: [{ key: "auth", type: "login", title: "Log in" }],
        setting: { key: "auth", type: "login", title: "Log in" },
        submission: {
          method: "basic",
          username: "reader",
          password: "secret",
        },
        currentSettings: {},
        async clearSandbox() {
          for (const key of Object.keys(nativeState)) delete nativeState[key];
        },
        async commitSandboxSettings() {
          throw new Error("must not persist failed credentials");
        },
        async persistSettings() {
          throw new Error("must not persist failed credentials");
        },
      }),
    ).rejects.toThrow("handler failed");

    expect(nativeState).toEqual({});
  });

  test("keeps an interleaved login inside its original profile scope", async () => {
    const executionScopes: Array<string | undefined> = [];
    const removedScopes: Array<string | undefined> = [];
    const clearedScopes: Array<string | undefined> = [];
    let persisted = false;
    const cache = readyCache(
      {
        async handlesWebLogin() {
          return false;
        },
        async handleBasicLogin() {
          await transitionMobileSourceProfile("profile:b");
          return true;
        },
        async handleNotification() {
          throw new Error("must not notify the new profile");
        },
      },
      [],
    );
    const withSession = cache.withSession.bind(cache);
    cache.withSession = async (source, options, fn) => {
      executionScopes.push(options.executionScope);
      return withSession(source, options, fn);
    };
    cache.remove = (_sourceKey, executionScope) => {
      removedScopes.push(executionScope);
    };

    await expect(
      completeMobileSourceLogin({
        cache,
        source: runtimeSource,
        schema: [
          {
            key: "auth",
            type: "login",
            title: "Log in",
            notification: "login-changed",
          },
        ],
        setting: {
          key: "auth",
          type: "login",
          title: "Log in",
          notification: "login-changed",
        },
        submission: {
          method: "basic",
          username: "account-a-reader",
          password: "account-a-secret",
        },
        currentSettings: {},
        async clearSandbox(_sourceKey, executionScope) {
          clearedScopes.push(executionScope);
        },
        async commitSandboxSettings() {
          persisted = true;
        },
        async persistSettings() {
          persisted = true;
        },
      }),
    ).rejects.toThrow("profile changed");

    expect(executionScopes).toEqual(["local"]);
    expect(removedScopes).toEqual(["local"]);
    expect(clearedScopes).toEqual(["local"]);
    expect(persisted).toBe(false);
  });

  test("falls back to clearing native state when logout notification fails", async () => {
    const visibleSettings: Record<string, unknown> = {
      auth: "logged_in",
      "auth.username": "reader",
      "auth.password": "secret",
      theme: "dark",
    };
    const nativeState: Record<string, unknown> = { token: "native-token" };
    const removedSessions: string[] = [];
    const cache = readyCache(
      {
        async handleNotification() {
          throw new Error("notification failed");
        },
      },
      [],
    );
    cache.remove = (sourceKey) => {
      removedSessions.push(sourceKey);
    };

    const result = await completeMobileSourceLogout({
      cache,
      source: runtimeSource,
      schema: [
        {
          key: "auth",
          type: "login",
          title: "Log in",
          notification: "login-changed",
        },
      ],
      setting: {
        key: "auth",
        type: "login",
        title: "Log in",
        notification: "login-changed",
      },
      currentSettings: { ...visibleSettings },
      async clearSandbox() {
        for (const key of Object.keys(nativeState)) delete nativeState[key];
      },
      async persistSettings(patch, deleteKeys) {
        for (const key of deleteKeys) delete visibleSettings[key];
        Object.assign(visibleSettings, patch);
      },
    });

    expect(result).toEqual({ status: "complete" });
    expect(visibleSettings).toEqual({ theme: "dark" });
    expect(nativeState).toEqual({});
    expect(removedSessions).toEqual(["aidoku-community:en.example"]);
  });

  test("clears what the source's login persisted after its logout notification succeeds", async () => {
    // Pika writes the credentials and its token into its own sandbox settings
    // and leaves them there when told about the logout.
    const visibleSettings: Record<string, unknown> = {
      auth: "logged_in",
      "auth.username": "reader",
      "auth.password": "secret",
    };
    const nativeState: Record<string, unknown> = {
      username: "reader",
      password: "secret",
      token: "native-token",
    };
    const order: string[] = [];
    const cache = readyCache(
      {
        async handleNotification() {
          order.push("notification");
        },
      },
      [],
    );
    cache.remove = () => undefined;

    const result = await completeMobileSourceLogout({
      cache,
      source: runtimeSource,
      schema: [
        {
          key: "auth",
          type: "login",
          title: "Log in",
          notification: "login-changed",
        },
      ],
      setting: {
        key: "auth",
        type: "login",
        title: "Log in",
        notification: "login-changed",
      },
      currentSettings: { ...visibleSettings },
      async clearSandbox() {
        order.push("sandbox");
        for (const key of Object.keys(nativeState)) delete nativeState[key];
      },
      async persistSettings(patch, deleteKeys) {
        for (const key of deleteKeys) delete visibleSettings[key];
        Object.assign(visibleSettings, patch);
      },
    });

    expect(result).toEqual({ status: "complete" });
    expect(visibleSettings).toEqual({});
    expect(nativeState).toEqual({});
    expect(order).toEqual(["notification", "sandbox"]);
  });

  test("clears native state when logout has no notification", async () => {
    const visibleSettings: Record<string, unknown> = {
      auth: "logged_in",
      "auth.username": "reader",
    };
    const nativeState: Record<string, unknown> = { token: "native-token" };
    const removedSessions: string[] = [];
    const cache = readyCache({}, []);
    cache.remove = (sourceKey) => removedSessions.push(sourceKey);

    const result = await completeMobileSourceLogout({
      cache,
      source: runtimeSource,
      schema: [{ key: "auth", type: "login", title: "Log in" }],
      setting: { key: "auth", type: "login", title: "Log in" },
      currentSettings: { ...visibleSettings },
      async clearSandbox() {
        for (const key of Object.keys(nativeState)) delete nativeState[key];
      },
      async persistSettings(patch, deleteKeys) {
        for (const key of deleteKeys) delete visibleSettings[key];
        Object.assign(visibleSettings, patch);
      },
    });

    expect(result).toEqual({ status: "complete" });
    expect(visibleSettings).toEqual({});
    expect(nativeState).toEqual({});
    expect(removedSessions).toEqual(["aidoku-community:en.example"]);
  });

  test("clears the native cookie jars when the login asks for it", async () => {
    const visibleSettings: Record<string, unknown> = {
      auth: "logged_in",
      "auth.username": "reader",
    };
    const clearedScopes: string[] = [];
    const cache = readyCache({}, []);
    cache.remove = () => undefined;

    const result = await completeMobileSourceLogout({
      cache,
      source: runtimeSource,
      schema: [
        {
          key: "auth",
          type: "login",
          title: "Log in",
          clearCookiesOnLogOut: true,
        },
      ],
      setting: {
        key: "auth",
        type: "login",
        title: "Log in",
        clearCookiesOnLogOut: true,
      },
      currentSettings: { ...visibleSettings },
      async clearSandbox() {},
      async persistSettings(patch, deleteKeys) {
        for (const key of deleteKeys) delete visibleSettings[key];
        Object.assign(visibleSettings, patch);
      },
      async clearNativeCookies(cookieScope) {
        clearedScopes.push(cookieScope);
      },
    });

    expect(result).toEqual({ status: "complete" });
    expect(visibleSettings).toEqual({});
    // Only the logging-out source's own profile-scoped execution key, which
    // is exactly what its requests pass as their native `cookieScope`.
    expect(clearedScopes).toEqual(["local::aidoku-community:en.example"]);
  });

  test("clears the cookie jars after the source logout notification runs", async () => {
    const order: string[] = [];
    const cache = readyCache(
      {
        async handleNotification() {
          order.push("notification");
        },
      },
      [],
    );
    cache.remove = () => undefined;

    const setting = {
      key: "auth",
      type: "login",
      title: "Log in",
      notification: "login-changed",
      clearCookiesOnLogOut: true,
    } as const;

    const result = await completeMobileSourceLogout({
      cache,
      source: runtimeSource,
      schema: [{ ...setting }],
      setting: { ...setting },
      currentSettings: { auth: "logged_in" },
      async clearSandbox() {},
      async persistSettings() {},
      async clearNativeCookies() {
        order.push("cookies");
      },
    });

    expect(result).toEqual({ status: "complete" });
    expect(order).toEqual(["notification", "cookies"]);
  });

  test("leaves the cookie jars alone without the flag", async () => {
    let cookieClears = 0;
    const cache = readyCache({}, []);
    cache.remove = () => undefined;

    await completeMobileSourceLogout({
      cache,
      source: runtimeSource,
      schema: [{ key: "auth", type: "login", title: "Log in" }],
      setting: { key: "auth", type: "login", title: "Log in" },
      currentSettings: { auth: "logged_in" },
      async clearSandbox() {},
      async persistSettings() {},
      async clearNativeCookies() {
        cookieClears += 1;
      },
    });

    expect(cookieClears).toBe(0);
  });

  test("completes the logout when the native cookie clear fails", async () => {
    // The credentials are already deleted and the sandbox already cleared by
    // the time the jars are dropped, so the user IS logged out. Treating a
    // transport cleanup failure as a logout failure would run the rollback and
    // write those credentials straight back.
    const originalSettings: Record<string, unknown> = {
      auth: "logged_in",
      "auth.username": "reader",
      "auth.password": "secret",
    };
    const visibleSettings = { ...originalSettings };
    const cache = readyCache({}, []);
    cache.remove = () => undefined;

    const result = await completeMobileSourceLogout({
      cache,
      source: runtimeSource,
      schema: [
        {
          key: "auth",
          type: "login",
          title: "Log in",
          clearCookiesOnLogOut: true,
        },
      ],
      setting: {
        key: "auth",
        type: "login",
        title: "Log in",
        clearCookiesOnLogOut: true,
      },
      currentSettings: { ...visibleSettings },
      async clearSandbox() {},
      async persistSettings(patch, deleteKeys) {
        for (const key of deleteKeys) delete visibleSettings[key];
        Object.assign(visibleSettings, patch);
      },
      async clearNativeCookies() {
        throw new Error("native cookie store unavailable");
      },
    });

    expect(result).toEqual({ status: "complete" });
    expect(visibleSettings).toEqual({});
  });

  test("keeps the logout when the cookie clear fails after the notification", async () => {
    const cache = readyCache(
      {
        async handleNotification() {},
      },
      [],
    );
    cache.remove = () => undefined;
    const visibleSettings: Record<string, unknown> = { auth: "logged_in" };

    const setting = {
      key: "auth",
      type: "login",
      title: "Log in",
      notification: "login-changed",
      clearCookiesOnLogOut: true,
    } as const;

    const result = await completeMobileSourceLogout({
      cache,
      source: runtimeSource,
      schema: [{ ...setting }],
      setting: { ...setting },
      currentSettings: { ...visibleSettings },
      async clearSandbox() {},
      async persistSettings(patch, deleteKeys) {
        for (const key of deleteKeys) delete visibleSettings[key];
        Object.assign(visibleSettings, patch);
      },
      async clearNativeCookies() {
        throw new Error("native cookie store unavailable");
      },
    });

    expect(result.status).toBe("complete");
    expect(visibleSettings).toEqual({});
  });

  test("restores visible credentials when native logout cleanup fails", async () => {
    const originalSettings: Record<string, unknown> = {
      auth: "logged_in",
      "auth.username": "reader",
      "auth.password": "secret",
      theme: "dark",
    };
    const visibleSettings = { ...originalSettings };
    let persistenceCalls = 0;
    const cache = readyCache({}, []);
    cache.remove = () => undefined;

    await expect(
      completeMobileSourceLogout({
        cache,
        source: runtimeSource,
        schema: [{ key: "auth", type: "login", title: "Log in" }],
        setting: { key: "auth", type: "login", title: "Log in" },
        currentSettings: { ...visibleSettings },
        async clearSandbox() {
          throw new Error("native cleanup unavailable");
        },
        async persistSettings(patch, deleteKeys) {
          persistenceCalls += 1;
          for (const key of deleteKeys) delete visibleSettings[key];
          Object.assign(visibleSettings, patch);
        },
      }),
    ).rejects.toThrow("native cleanup unavailable");

    expect(visibleSettings).toEqual(originalSettings);
    expect(persistenceCalls).toBe(2);
  });

  test("does not notify a new profile after an interleaved logout", async () => {
    const executionScopes: Array<string | undefined> = [];
    const visibleSettings: Record<string, unknown> = {
      auth: "logged_in",
      "auth.username": "account-a-reader",
    };
    let persistenceCalls = 0;
    const cache = readyCache(
      {
        async handleNotification() {
          throw new Error("must not notify the new profile");
        },
      },
      [],
    );
    const withSession = cache.withSession.bind(cache);
    cache.withSession = async (source, options, fn) => {
      executionScopes.push(options.executionScope);
      return withSession(source, options, fn);
    };

    await expect(
      completeMobileSourceLogout({
        cache,
        source: runtimeSource,
        schema: [
          {
            key: "auth",
            type: "login",
            title: "Log in",
            notification: "login-changed",
          },
        ],
        setting: {
          key: "auth",
          type: "login",
          title: "Log in",
          notification: "login-changed",
        },
        currentSettings: { ...visibleSettings },
        async clearSandbox() {
          throw new Error("must not clear the new profile");
        },
        async persistSettings(patch, deleteKeys) {
          persistenceCalls += 1;
          for (const key of deleteKeys) delete visibleSettings[key];
          Object.assign(visibleSettings, patch);
          if (persistenceCalls === 1) {
            await transitionMobileSourceProfile("profile:b");
          }
        },
      }),
    ).rejects.toThrow("profile changed");

    expect(executionScopes).toEqual([]);
    expect(visibleSettings).toEqual({
      auth: "logged_in",
      "auth.username": "account-a-reader",
    });
  });

  test("keeps profile credentials deleted when the profile changes during native logout", async () => {
    const visibleSettings: Record<string, unknown> = {
      auth: "logged_in",
      "auth.username": "account-a-reader",
    };
    const nativeState: Record<string, unknown> = { token: "account-a-token" };
    const clearedScopes: string[] = [];
    const cache = readyCache(
      {
        async handleNotification() {
          delete nativeState.token;
          await transitionMobileSourceProfile("profile:b");
        },
      },
      [],
    );
    cache.remove = () => undefined;

    await expect(
      completeMobileSourceLogout({
        cache,
        source: runtimeSource,
        schema: [
          {
            key: "auth",
            type: "login",
            title: "Log in",
            notification: "login-changed",
          },
        ],
        setting: {
          key: "auth",
          type: "login",
          title: "Log in",
          notification: "login-changed",
        },
        currentSettings: { ...visibleSettings },
        async clearSandbox(_sourceKey, executionScope) {
          clearedScopes.push(executionScope);
          for (const key of Object.keys(nativeState)) delete nativeState[key];
        },
        async persistSettings(patch, deleteKeys) {
          for (const key of deleteKeys) delete visibleSettings[key];
          Object.assign(visibleSettings, patch);
        },
      }),
    ).rejects.toThrow("profile changed");

    expect(visibleSettings).toEqual({});
    expect(nativeState).toEqual({});
    expect(clearedScopes).toEqual(["local"]);
  });

  test("keeps profile credentials deleted when the profile changes during sandbox cleanup", async () => {
    const visibleSettings: Record<string, unknown> = {
      auth: "logged_in",
      "auth.username": "account-a-reader",
    };

    const cache = readyCache({}, []);
    cache.remove = () => undefined;

    await expect(
      completeMobileSourceLogout({
        cache,
        source: runtimeSource,
        schema: [{ key: "auth", type: "login", title: "Log in" }],
        setting: { key: "auth", type: "login", title: "Log in" },
        currentSettings: { ...visibleSettings },
        async clearSandbox(_sourceKey, executionScope) {
          expect(executionScope).toBe("local");
          await transitionMobileSourceProfile("profile:b");
        },
        async persistSettings(patch, deleteKeys) {
          for (const key of deleteKeys) delete visibleSettings[key];
          Object.assign(visibleSettings, patch);
        },
      }),
    ).rejects.toThrow("profile changed");

    expect(visibleSettings).toEqual({});
  });

  test("restores profile and native state when persisting a login fails partway", async () => {
    const visibleSettings: Record<string, unknown> = { theme: "dark" };
    const nativeState: Record<string, unknown> = {};

    await expect(
      completeMobileSourceLogin({
        cache: readyCache(
          {
            async handleBasicLogin() {
              nativeState.token = "native-token";
              return true;
            },
          },
          [],
        ),
        source: runtimeSource,
        schema: [{ key: "auth", type: "login", title: "Log in" }],
        setting: { key: "auth", type: "login", title: "Log in" },
        submission: {
          method: "basic",
          username: "reader",
          password: "secret",
        },
        currentSettings: { ...visibleSettings },
        async clearSandbox() {
          for (const key of Object.keys(nativeState)) delete nativeState[key];
        },
        async commitSandboxSettings(_sourceKey, patch) {
          Object.assign(nativeState, patch);
          throw new Error("write failed");
        },
        async persistSettings(patch, deleteKeys) {
          for (const key of deleteKeys) delete visibleSettings[key];
          Object.assign(visibleSettings, patch);
        },
      }),
    ).rejects.toThrow("write failed");

    expect(visibleSettings).toEqual({ theme: "dark" });
    expect(nativeState).toEqual({});
  });

  test("restores profile credentials when persisting logout fails partway", async () => {
    const originalSettings: Record<string, unknown> = {
      auth: "logged_in",
      "auth.username": "reader",
      "auth.password": "secret",
      theme: "dark",
    };
    const visibleSettings = { ...originalSettings };
    let persistenceCalls = 0;

    await expect(
      completeMobileSourceLogout({
        cache: readyCache({}, []),
        source: runtimeSource,
        schema: [{ key: "auth", type: "login", title: "Log in" }],
        setting: { key: "auth", type: "login", title: "Log in" },
        currentSettings: originalSettings,
        async clearSandbox() {},
        async persistSettings(patch, deleteKeys) {
          persistenceCalls += 1;
          for (const key of deleteKeys) delete visibleSettings[key];
          Object.assign(visibleSettings, patch);
          if (persistenceCalls === 1) throw new Error("write failed");
        },
      }),
    ).rejects.toThrow("write failed");

    expect(visibleSettings).toEqual(originalSettings);
  });

  test("reset invalidates the live session and clears native persistence", async () => {
    const effects: string[] = [];
    const persistedDefaults: Record<string, unknown> = {
      token: "native-token",
      just_logged_in: true,
    };
    const cache = {
      remove(sourceKey: string) {
        effects.push(`remove:${sourceKey}`);
      },
    } as MobileSourceSessionCache;

    await resetMobileSourceRuntimeSettings({
      cache,
      source: runtimeSource,
      async clearSandbox(sourceKey) {
        effects.push(`clear:${sourceKey}`);
        for (const key of Object.keys(persistedDefaults)) {
          delete persistedDefaults[key];
        }
      },
      async resetProfileSettings() {
        effects.push("reset-profile");
      },
    });

    expect(effects).toEqual([
      "remove:aidoku-community:en.example",
      "clear:aidoku-community:en.example",
      "reset-profile",
    ]);
    expect(persistedDefaults).toEqual({});
  });

  test("finishes the captured profile reset after a transition during native cleanup", async () => {
    const effects: string[] = [];

    await resetMobileSourceRuntimeSettings({
      cache: {
        remove(_sourceKey, executionScope) {
          effects.push(`remove:${executionScope}`);
        },
      } as MobileSourceSessionCache,
      source: runtimeSource,
      async clearSandbox(_sourceKey, executionScope) {
        effects.push(`clear:${executionScope}`);
        await transitionMobileSourceProfile("profile:b");
      },
      async resetProfileSettings() {
        effects.push("reset:local");
      },
    });

    expect(effects).toEqual([
      "remove:local",
      "clear:local",
      "reset:local",
    ]);
  });

  test("preserves blocked-session detail and blocks missing handlers", async () => {
    const blockedCache = {
      async withSession(_source, _options, fn) {
        return fn({
          status: "blocked",
          sourceKey: runtimeSource.id,
          reason: "bridge-load-failed",
          detail: "runtime unavailable",
        });
      },
    } as MobileSourceSessionCache;

    expect(
      await runMobileSourceSettingsOperation({
        cache: blockedCache,
        source: runtimeSource,
        settings: {},
        operation: { kind: "notification", notification: "refresh" },
      }),
    ).toEqual({ status: "blocked", detail: "runtime unavailable" });

    expect(
      await runMobileSourceSettingsOperation({
        cache: readyCache({}, []),
        source: runtimeSource,
        settings: {},
        operation: { kind: "notification", notification: "refresh" },
      }),
    ).toEqual({
      status: "blocked",
      detail: "This source runtime does not support notifications.",
    });
  });
});
