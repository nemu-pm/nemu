// What `ProfiledMobileDataProvider` (mobileData.tsx) renders, from the profile
// record, the auth session and the two secure-storage errors it keeps.
//
// Four render states, in the order the provider decided them before this
// function existed: local-only outranks everything (secure storage failed, the
// device library opens with no account); then the record is still loading;
// then the session names an account the device has not durably retained
// (fail closed, nothing renders); else the selected database opens. A pending
// account removal is not a state here: `MobilePendingDataCleanupBoundary`
// replaces the routes from inside the opened database, because the cleanup
// needs that connection.
//
// The provider keeps the effects (record load, retain, foreground retry) and
// the auth-settled props; this function only decides what to render.

import {
  resolveMobileDataProfileSelection,
  type MobileDataProfileSnapshot,
} from "./mobileDataProfile";
import {
  mobileSecureStorageFailure,
  resolveMobileLocalOnlySelection,
  type MobileSecureStorageFailure,
} from "./mobileSecureStorageFallback";

export type MobileDataRenderInput = {
  state: MobileDataProfileSnapshot;
  /** `user:<id>` for the auth session, null while signed out. */
  sessionProfileId: string | null;
  /** The last record read failure; cleared by a successful read. */
  loadError: Error | null;
  /** The last retain failure and the account it was for. */
  persistError: { profileId: string; error: Error } | null;
  /** The account the retain effect is on; an error for another one is stale. */
  requestProfileId: string | null;
  /** Checked only when the record is out of reach (a file-system read). */
  anonymousDatabaseExists: () => boolean;
};

export type MobileDataRenderState =
  /** Secure storage failed: the device library opens with no account. */
  | {
      kind: "local-only";
      failure: MobileSecureStorageFailure;
      error: Error;
      databaseName: string;
    }
  /** The profile record has not been read yet. */
  | { kind: "not-loaded" }
  /** Signed in as an account the device has not retained yet (retain in flight or failed). */
  | {
      kind: "no-selection";
      sessionProfileId: string | null;
      retainedProfileId: string | null;
    }
  /** The selected database opens; `profileId` null is the anonymous library. */
  | { kind: "ready"; profileId: string | null; databaseName: string };

export function resolveMobileDataRenderState({
  state,
  sessionProfileId,
  loadError,
  persistError,
  requestProfileId,
  anonymousDatabaseExists,
}: MobileDataRenderInput): MobileDataRenderState {
  const failure = mobileSecureStorageFailure({
    loadError,
    persistError: persistError?.error ?? null,
    persistErrorCurrent:
      persistError?.profileId === sessionProfileId &&
      requestProfileId === sessionProfileId,
    pendingCleanup: state.pendingCleanupProfileId != null,
  });
  // Each failure kind is reported only when its error is set.
  const error =
    failure === "profile-load"
      ? loadError
      : failure === "profile-persist"
        ? (persistError?.error ?? null)
        : null;
  if (failure && error) {
    const { databaseName } = resolveMobileLocalOnlySelection({
      failure,
      state,
      anonymousDatabaseExists: anonymousDatabaseExists(),
    });
    return { kind: "local-only", failure, error, databaseName };
  }
  if (!state.loaded) return { kind: "not-loaded" };
  // Durable local state opens without waiting for a network session, but an
  // account that has not been durably retained renders nothing.
  const selection = resolveMobileDataProfileSelection(state, sessionProfileId);
  if (!selection) {
    return {
      kind: "no-selection",
      sessionProfileId,
      retainedProfileId: state.retainedProfileId,
    };
  }
  return {
    kind: "ready",
    profileId: selection.profileId,
    databaseName: selection.databaseName,
  };
}
