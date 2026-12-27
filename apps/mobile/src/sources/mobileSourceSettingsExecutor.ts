import {
  defaultMobileSourceSessionCache,
  type MobileSourceSessionCache,
} from "./mobileSourceExecutorCache";
import {
  makeMobileRuntimeSourceKey,
  type MobileRuntimeSource,
} from "./mobileSourceRuntime";
import type { SourcePackageSetting } from "@/data/schema";
import {
  sourceLoginLogoutKeys,
  sourceLoginStoragePatch,
  type MobileSourceLoginSubmission,
} from "@/lib/mobileSourceSettingActions";
import { applyMobileSourceSettingsPatch } from "@/lib/mobileSourceSettings";
import { sanitizeMobileErrorDiagnostic } from "@/lib/mobileSourceErrors";
import {
  assertActiveMobileSourceProfileScope,
  getActiveMobileSourceProfileScope,
  isMobileSourceProfileChangedError,
  makeMobileSourceExecutionKey,
} from "./mobileSourceProfileScope";
import { clearMobileSourceNativeCookies } from "./mobileSourceProfileNative";

export type MobileSourceSettingsOperation =
  | {
      kind: "basic-login";
      key: string;
      username: string;
      password: string;
    }
  | {
      kind: "web-login";
      key: string;
      cookies: Record<string, string>;
    }
  | { kind: "notification"; notification: string };

export type MobileSourceSettingsOperationResult =
  | { status: "complete" }
  | {
      status: "rejected";
      reason: "credentials-rejected";
      /**
       * The source's own explanation, when it gave one. Untranslated source
       * text, already bounded and sanitized: show it only as the secondary
       * diagnostic line under the localized "credentials rejected" copy.
       */
      detail?: string;
    }
  | { status: "blocked"; detail: string };

export type MobileSourceLoginCapabilities = {
  basic: boolean;
  web: boolean;
};

type ClearMobileSourceSandbox = (
  sourceKey: string,
  executionScope: string,
) => Promise<void>;

/** Writes into the source's own settings, where its own writes go. */
type CommitMobileSourceSandboxSettings = (
  sourceKey: string,
  patch: Record<string, unknown>,
  deleteKeys: string[],
  executionScope: string,
) => Promise<void>;

/**
 * `AidokuResultErrorCode.Message` in `@nemu.pm/aidoku-runtime`: the source
 * failed with its own message (aidoku-rs `bail!`). Kept local so the React
 * Native bundle does not pull in the runtime; a contract test pins the value.
 */
export const AIDOKU_RESULT_ERROR_MESSAGE_CODE = -1;

/**
 * Whether a login handler's throw is the source refusing the credentials.
 *
 * Since aidoku-runtime 0.10 a source that rejects a login throws an
 * `AidokuResultError` carrying its message instead of returning `false`. The
 * error reaches this module in two shapes: the real class from the in-process
 * web runtime, and a plain `Error` rebuilt from the native sandbox envelope
 * with only `name` and `code` restored (see
 * `reconstructMobileAidokuSandboxError`). So match those fields, not
 * `instanceof`. Every other code (a failed request, a parse or decode error)
 * is an operation failure the caller should surface as retryable, exactly as
 * before 0.10.
 */
export function isMobileSourceLoginRejection(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== "AidokuResultError") {
    return false;
  }
  return (
    (error as { code?: unknown }).code === AIDOKU_RESULT_ERROR_MESSAGE_CODE
  );
}

async function settleMobileSourceLogin(
  submission: Promise<boolean>,
): Promise<MobileSourceSettingsOperationResult> {
  let accepted: boolean;
  try {
    accepted = await submission;
  } catch (error) {
    if (!isMobileSourceLoginRejection(error)) throw error;
    const detail = sanitizeMobileErrorDiagnostic(error);
    return detail
      ? { status: "rejected", reason: "credentials-rejected", detail }
      : { status: "rejected", reason: "credentials-rejected" };
  }
  return accepted
    ? { status: "complete" }
    : { status: "rejected", reason: "credentials-rejected" };
}

function hasOwnSetting(
  settings: Record<string, unknown>,
  key: string,
): boolean {
  // The pinned Android JavaScriptCore does not expose Object.hasOwn. The
  // prototype call is safe for null-prototype objects and shadowed keys too.
  return Object.prototype.hasOwnProperty.call(settings, key);
}

function getSettingsRollback(
  currentSettings: Record<string, unknown>,
  affectedKeys: Iterable<string>,
): { patch: Record<string, unknown>; deleteKeys: string[] } {
  const patch: Record<string, unknown> = {};
  const deleteKeys: string[] = [];
  for (const key of affectedKeys) {
    if (hasOwnSetting(currentSettings, key)) patch[key] = currentSettings[key];
    else deleteKeys.push(key);
  }
  return { patch, deleteKeys };
}

async function clearNativeSourceState(
  cache: MobileSourceSessionCache,
  source: MobileRuntimeSource,
  clearSandbox: ClearMobileSourceSandbox,
  executionScope: string,
): Promise<void> {
  const sourceKey = makeMobileRuntimeSourceKey(source);
  let cacheError: unknown;
  try {
    cache.remove(sourceKey, executionScope);
  } catch (error) {
    cacheError = error;
  }
  await clearSandbox(sourceKey, executionScope);
  if (cacheError) throw cacheError;
}

async function restoreSettings(
  persistSettings: (
    patch: Record<string, unknown>,
    deleteKeys: string[],
  ) => Promise<void>,
  rollback: { patch: Record<string, unknown>; deleteKeys: string[] },
): Promise<void> {
  await persistSettings(rollback.patch, rollback.deleteKeys);
}

async function compensateFailedLogin(
  cache: MobileSourceSessionCache,
  source: MobileRuntimeSource,
  clearSandbox: ClearMobileSourceSandbox,
  persistSettings: (
    patch: Record<string, unknown>,
    deleteKeys: string[],
  ) => Promise<void>,
  rollback: { patch: Record<string, unknown>; deleteKeys: string[] },
  executionScope: string,
): Promise<void> {
  let nativeError: unknown;
  try {
    await clearNativeSourceState(
      cache,
      source,
      clearSandbox,
      executionScope,
    );
  } catch (error) {
    nativeError = error;
  }
  await restoreSettings(persistSettings, rollback);
  if (nativeError) throw nativeError;
}

export async function getMobileSourceLoginCapabilities({
  cache = defaultMobileSourceSessionCache,
  source,
  settings,
}: {
  cache?: MobileSourceSessionCache;
  source: MobileRuntimeSource;
  settings: Record<string, unknown>;
}): Promise<MobileSourceLoginCapabilities> {
  return cache.withSession(source, { settings }, async (session) => {
    if (session.status === "blocked") {
      return { basic: false, web: false };
    }

    const [basic, web] = await Promise.all([
      session.source.handlesBasicLogin(),
      session.source.handlesWebLogin(),
    ]);
    return { basic, web };
  });
}

export async function runMobileSourceSettingsOperation({
  cache = defaultMobileSourceSessionCache,
  source,
  settings,
  operation,
  executionScope,
}: {
  cache?: MobileSourceSessionCache;
  source: MobileRuntimeSource;
  settings: Record<string, unknown>;
  operation: MobileSourceSettingsOperation;
  executionScope?: string;
}): Promise<MobileSourceSettingsOperationResult> {
  return cache.withSession(
    source,
    { settings, executionScope },
    async (session) => {
      if (session.status === "blocked") {
        return { status: "blocked", detail: session.detail };
      }

      if (operation.kind === "basic-login") {
        if (
          !session.source.handleBasicLogin ||
          !(await session.source.handlesBasicLogin())
        ) {
          return {
            status: "blocked",
            detail: "This source runtime does not support basic login.",
          };
        }
        return settleMobileSourceLogin(
          session.source.handleBasicLogin(
            operation.key,
            operation.username,
            operation.password,
          ),
        );
      }

      if (operation.kind === "web-login") {
        if (
          !session.source.handleWebLogin ||
          !(await session.source.handlesWebLogin())
        ) {
          return {
            status: "blocked",
            detail: "This source runtime does not support web login.",
          };
        }
        return settleMobileSourceLogin(
          session.source.handleWebLogin(operation.key, operation.cookies),
        );
      }

      if (!session.source.handleNotification) {
        return {
          status: "blocked",
          detail: "This source runtime does not support notifications.",
        };
      }
      await session.source.handleNotification(operation.notification);
      return { status: "complete" };
    },
  );
}

export async function completeMobileSourceLogin({
  cache = defaultMobileSourceSessionCache,
  source,
  schema,
  setting,
  submission,
  currentSettings,
  clearSandbox,
  commitSandboxSettings,
  persistSettings,
  signal,
}: {
  cache?: MobileSourceSessionCache;
  source: MobileRuntimeSource;
  schema: SourcePackageSetting[];
  setting: SourcePackageSetting;
  submission: MobileSourceLoginSubmission;
  /** The user's settings (never the source's own). */
  currentSettings: Record<string, unknown>;
  clearSandbox: ClearMobileSourceSandbox;
  commitSandboxSettings: CommitMobileSourceSandboxSettings;
  persistSettings: (
    patch: Record<string, unknown>,
    deleteKeys: string[],
  ) => Promise<void>;
  signal?: AbortSignal;
}): Promise<MobileSourceSettingsOperationResult> {
  const executionScope = getActiveMobileSourceProfileScope();
  assertActiveMobileSourceProfileScope(executionScope);
  try {
    throwIfMobileSourceLoginAborted(signal);
    let loginResult: MobileSourceSettingsOperationResult = {
      status: "complete",
    };
    if (submission.method === "basic") {
      loginResult = await runMobileSourceSettingsOperation({
        cache,
        source,
        settings: currentSettings,
        operation: {
          kind: "basic-login",
          key: setting.key,
          username: submission.username,
          password: submission.password,
        },
        executionScope,
      });
    } else if (
      submission.method === "web" &&
      Object.keys(submission.cookies).length > 0
    ) {
      loginResult = await runMobileSourceSettingsOperation({
        cache,
        source,
        settings: currentSettings,
        operation: {
          kind: "web-login",
          key: setting.key,
          cookies: submission.cookies,
        },
        executionScope,
      });
    }
    throwIfMobileSourceLoginAborted(signal);
    assertActiveMobileSourceProfileScope(executionScope);
    if (loginResult.status !== "complete") {
      await clearNativeSourceState(
        cache,
        source,
        clearSandbox,
        executionScope,
      );
      return loginResult;
    }
  } catch (error) {
    try {
      await clearNativeSourceState(
        cache,
        source,
        clearSandbox,
        executionScope,
      );
    } catch {
      // Preserve the handler error while still attempting fail-closed cleanup.
    }
    throw error;
  }

  let patch: Record<string, unknown>;
  try {
    patch = sourceLoginStoragePatch(setting, submission);
  } catch (error) {
    try {
      await clearNativeSourceState(
        cache,
        source,
        clearSandbox,
        executionScope,
      );
    } catch {
      // Preserve the validation error while still attempting cleanup.
    }
    throw error;
  }
  // The login's result is the source's own state, as in Aidoku: it goes where
  // the source's own writes go, so a token the source refreshes replaces it
  // and is what the source reads next. A copy among the user settings (a login
  // stored before) would shadow it, so it goes.
  const loginKeys = sourceLoginLogoutKeys(setting);
  const deleteKeys = loginKeys.filter((key) => !hasOwnSetting(patch, key));
  const userLoginKeys = loginKeys.filter((key) =>
    hasOwnSetting(currentSettings, key),
  );
  const nextSettings = applyMobileSourceSettingsPatch(
    schema,
    currentSettings,
    {},
    userLoginKeys,
  ).values;
  const rollback = getSettingsRollback(currentSettings, userLoginKeys);
  const notification = setting.notification?.trim();
  let result: MobileSourceSettingsOperationResult = { status: "complete" };
  try {
    throwIfMobileSourceLoginAborted(signal);
    assertActiveMobileSourceProfileScope(executionScope);
    await commitSandboxSettings(
      makeMobileRuntimeSourceKey(source),
      patch,
      deleteKeys,
      executionScope,
    );
    throwIfMobileSourceLoginAborted(signal);
    assertActiveMobileSourceProfileScope(executionScope);
    if (userLoginKeys.length > 0) {
      await persistSettings({}, userLoginKeys);
      throwIfMobileSourceLoginAborted(signal);
      assertActiveMobileSourceProfileScope(executionScope);
    }
    if (notification) {
      result = await runMobileSourceSettingsOperation({
        cache,
        source,
        settings: nextSettings,
        operation: { kind: "notification", notification },
        executionScope,
      });
      throwIfMobileSourceLoginAborted(signal);
      assertActiveMobileSourceProfileScope(executionScope);
    }
  } catch (error) {
    try {
      await compensateFailedLogin(
        cache,
        source,
        clearSandbox,
        persistSettings,
        rollback,
        executionScope,
      );
    } catch {
      // Preserve the operation error; callers already surface a retryable
      // failure and the compensation attempted both native and profile state.
    }
    throw error;
  }
  if (result.status !== "complete") {
    await compensateFailedLogin(
      cache,
      source,
      clearSandbox,
      persistSettings,
      rollback,
      executionScope,
    );
  }
  return result;
}

export function isMobileSourceLoginCancellation(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function throwIfMobileSourceLoginAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const error = new Error("Source login was cancelled.");
  error.name = "AbortError";
  throw error;
}

export async function completeMobileSourceLogout({
  cache = defaultMobileSourceSessionCache,
  source,
  schema,
  setting,
  currentSettings,
  clearSandbox,
  persistSettings,
  clearNativeCookies = clearMobileSourceNativeCookies,
}: {
  cache?: MobileSourceSessionCache;
  source: MobileRuntimeSource;
  schema: SourcePackageSetting[];
  setting: SourcePackageSetting;
  currentSettings: Record<string, unknown>;
  clearSandbox: ClearMobileSourceSandbox;
  persistSettings: (
    patch: Record<string, unknown>,
    deleteKeys: string[],
  ) => Promise<void>;
  /**
   * Drops the native cookie jars of one source, keyed by the same scope its
   * requests use. Every other source keeps its transport session.
   */
  clearNativeCookies?: (cookieScope: string) => Promise<void>;
}): Promise<MobileSourceSettingsOperationResult> {
  const executionScope = getActiveMobileSourceProfileScope();
  assertActiveMobileSourceProfileScope(executionScope);
  const deleteKeys = sourceLoginLogoutKeys(setting);
  const nextSettings = applyMobileSourceSettingsPatch(
    schema,
    currentSettings,
    {},
    deleteKeys,
  ).values;
  const rollback = getSettingsRollback(currentSettings, deleteKeys);
  try {
    assertActiveMobileSourceProfileScope(executionScope);
    await persistSettings({}, deleteKeys);
    assertActiveMobileSourceProfileScope(executionScope);
  } catch (error) {
    await restoreSettings(persistSettings, rollback);
    throw error;
  }

  // Deleting the stored credentials leaves the session cookies in the native
  // jars, so a `clear_cookies_on_log_out` source stays logged in at the
  // transport. Run this after the source's own logout notification, which may
  // still need its session to reach the server.
  //
  // Best-effort by construction: by the time this runs the credentials are
  // already deleted and the sandbox already cleared, so the user IS logged
  // out. A jar that refuses to drop must never reach the rollback below and
  // write those credentials back — the worst case here is a stale session
  // cookie that the next login replaces. The profile assertions stay outside
  // the swallow: a profile transition mid-logout is not a cookie failure, and
  // its own handling (keep the captured profile logged out, never restore)
  // must still run.
  const clearCookiesIfRequested = async (): Promise<void> => {
    if (setting.clearCookiesOnLogOut !== true) return;
    assertActiveMobileSourceProfileScope(executionScope);
    try {
      await clearNativeCookies(
        makeMobileSourceExecutionKey(
          makeMobileRuntimeSourceKey(source),
          executionScope,
        ),
      );
    } catch {
      // Logout has already succeeded; a transport-level cleanup failure is not
      // worth undoing it.
    }
    assertActiveMobileSourceProfileScope(executionScope);
  };

  const notification = setting.notification?.trim();
  if (notification) {
    try {
      assertActiveMobileSourceProfileScope(executionScope);
      await runMobileSourceSettingsOperation({
        cache,
        source,
        settings: nextSettings,
        operation: { kind: "notification", notification },
        executionScope,
      });
      assertActiveMobileSourceProfileScope(executionScope);
    } catch (error) {
      if (isMobileSourceProfileChangedError(error)) {
        try {
          await clearNativeSourceState(
            cache,
            source,
            clearSandbox,
            executionScope,
          );
        } catch {
          // Native logout has already started. Keep the profile logged out and
          // preserve the profile-transition failure after best-effort cleanup.
        }
        throw error;
      }
      // A failed notification still logs out: the sandbox is cleared below.
    }
  }

  // Whatever the notification did, the source's sandbox goes: the login lives
  // there (ours and whatever the source's own login persisted, such as Pika's
  // username, password and token).
  try {
    await clearNativeSourceState(
      cache,
      source,
      clearSandbox,
      executionScope,
    );
    assertActiveMobileSourceProfileScope(executionScope);
    await clearCookiesIfRequested();
    return { status: "complete" };
  } catch (error) {
    // A profile transition intentionally keeps the captured profile logged out:
    // restoring through a stale UI owner could write credentials into the new
    // account. Ordinary native cleanup failures are retryable, so restore the
    // visible login keys and keep the Logout control available.
    if (isMobileSourceProfileChangedError(error)) throw error;
    assertActiveMobileSourceProfileScope(executionScope);
    await restoreSettings(persistSettings, rollback);
    throw error;
  }
}

export async function resetMobileSourceRuntimeSettings({
  cache = defaultMobileSourceSessionCache,
  source,
  clearSandbox,
  resetProfileSettings,
}: {
  cache?: MobileSourceSessionCache;
  source: MobileRuntimeSource;
  clearSandbox: ClearMobileSourceSandbox;
  resetProfileSettings: () => Promise<void>;
}): Promise<void> {
  const executionScope = getActiveMobileSourceProfileScope();
  assertActiveMobileSourceProfileScope(executionScope);
  const sourceKey = makeMobileRuntimeSourceKey(source);
  cache.remove(sourceKey, executionScope);
  await clearSandbox(sourceKey, executionScope);
  await resetProfileSettings();
}
