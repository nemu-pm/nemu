const LOCAL_MOBILE_SOURCE_PROFILE_SCOPE = "local";

export type MobileSourceProfileTransition = {
  fromScope: string;
  toScope: string;
};

export type MobileSourceProfileTransitionHandler = (
  transition: MobileSourceProfileTransition,
) => void | Promise<void>;

const transitionHandlers = new Map<
  string,
  MobileSourceProfileTransitionHandler
>();

let activeProfileScope = LOCAL_MOBILE_SOURCE_PROFILE_SCOPE;
let profileTransitionQueue: Promise<void> = Promise.resolve();
/** Every queued request, including same-scope ones; gates the boundary. */
let pendingProfileTransitionCount = 0;
/**
 * Queued or running requests that change the scope; fences operations. A
 * same-scope request (a boundary remount) is not one, so an operation under
 * the current scope keeps running across it.
 */
let pendingProfileScopeChangeCount = 0;
/** The scope the queue tail will publish, when every queued request succeeds. */
let queuedProfileScope = LOCAL_MOBILE_SOURCE_PROFILE_SCOPE;

function normalizeProfileScope(scope: string): string {
  const normalized = scope.trim();
  if (!normalized) {
    throw new Error("A non-empty mobile source profile scope is required.");
  }
  return normalized;
}

export function getActiveMobileSourceProfileScope(): string {
  return activeProfileScope;
}

export class MobileSourceProfileChangedError extends Error {
  readonly expectedScope: string;
  readonly activeScope: string;

  constructor(expectedScope: string, activeScope: string) {
    super("The mobile source profile changed during this operation.");
    this.name = "MobileSourceProfileChangedError";
    this.expectedScope = expectedScope;
    this.activeScope = activeScope;
  }
}

export function assertActiveMobileSourceProfileScope(
  expectedScope: string,
): void {
  const normalizedExpectedScope = normalizeProfileScope(expectedScope);
  if (
    pendingProfileScopeChangeCount > 0 ||
    activeProfileScope !== normalizedExpectedScope
  ) {
    throw new MobileSourceProfileChangedError(
      normalizedExpectedScope,
      activeProfileScope,
    );
  }
}

export function isMobileSourceProfileChangedError(
  error: unknown,
): error is MobileSourceProfileChangedError {
  return error instanceof MobileSourceProfileChangedError;
}

export function isMobileSourceProfileTransitionPending(): boolean {
  return pendingProfileTransitionCount > 0;
}

/**
 * Namespace every stateful source runtime and user-content cache. The
 * canonical source key remains unchanged in local settings/database rows;
 * only the execution identity crosses this boundary.
 */
export function makeMobileSourceExecutionKey(
  canonicalSourceKey: string,
  profileScope = activeProfileScope,
): string {
  const normalizedSourceKey = canonicalSourceKey.trim();
  if (!normalizedSourceKey) {
    throw new Error("A non-empty mobile source key is required.");
  }
  return `${normalizeProfileScope(profileScope)}::${normalizedSourceKey}`;
}

/**
 * Register process-memory/native cleanup that must complete before another
 * account may mount source-facing UI. Stable ids make Fast Refresh replace a
 * handler instead of accumulating duplicate callbacks.
 */
export function registerMobileSourceProfileTransitionHandler(
  id: string,
  handler: MobileSourceProfileTransitionHandler,
): () => void {
  const normalizedId = id.trim();
  if (!normalizedId) throw new Error("A transition handler id is required.");
  transitionHandlers.set(normalizedId, handler);
  return () => {
    if (transitionHandlers.get(normalizedId) === handler) {
      transitionHandlers.delete(normalizedId);
    }
  };
}

/**
 * Serialize A -> B -> C transitions and publish the new scope only after all
 * registered cleanup succeeds. Callers render a fail-closed boundary while
 * this promise is pending, so stale sessions cannot service the next account.
 */
export function transitionMobileSourceProfile(
  nextScope: string,
): Promise<void> {
  const normalizedNextScope = normalizeProfileScope(nextScope);
  pendingProfileTransitionCount += 1;
  // Counted as a scope change from the moment it is queued, so an operation
  // fenced to the current scope fails before the cleanup starts. A request
  // for the scope the queue already leads to is not a change; if a failed
  // predecessor leaves it one after all, it is counted when it runs.
  let countedScopeChange = queuedProfileScope !== normalizedNextScope;
  if (countedScopeChange) pendingProfileScopeChangeCount += 1;
  queuedProfileScope = normalizedNextScope;
  const task = profileTransitionQueue
    .catch(() => undefined)
    .then(async () => {
      if (activeProfileScope === normalizedNextScope) return;
      if (!countedScopeChange) {
        countedScopeChange = true;
        pendingProfileScopeChangeCount += 1;
      }
      const transition = {
        fromScope: activeProfileScope,
        toScope: normalizedNextScope,
      };
      const failures: unknown[] = [];
      for (const handler of [...transitionHandlers.values()]) {
        try {
          await handler(transition);
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length > 0) {
        const first = failures[0];
        throw first instanceof Error
          ? first
          : new Error("Failed to isolate the mobile source profile.");
      }
      activeProfileScope = normalizedNextScope;
    });
  const trackedTask = task.finally(() => {
    pendingProfileTransitionCount = Math.max(
      0,
      pendingProfileTransitionCount - 1,
    );
    if (countedScopeChange) {
      pendingProfileScopeChangeCount = Math.max(
        0,
        pendingProfileScopeChangeCount - 1,
      );
    }
    // With the queue drained, the next request is measured against what
    // was actually published, not what a failed request promised.
    if (pendingProfileTransitionCount === 0) {
      queuedProfileScope = activeProfileScope;
    }
  });
  profileTransitionQueue = trackedTask;
  return trackedTask;
}

export async function resetMobileSourceProfileScopeForTesting(): Promise<void> {
  await profileTransitionQueue.catch(() => undefined);
  activeProfileScope = LOCAL_MOBILE_SOURCE_PROFILE_SCOPE;
  queuedProfileScope = LOCAL_MOBILE_SOURCE_PROFILE_SCOPE;
  pendingProfileTransitionCount = 0;
  pendingProfileScopeChangeCount = 0;
  profileTransitionQueue = Promise.resolve();
}
