import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { scheduleMobileIdleTask } from "@/lib/mobileIdleTask";
import * as SplashScreen from "expo-splash-screen";
import { SQLiteProvider, useSQLiteContext } from "expo-sqlite";
import { MobileDataContext } from "./mobileDataContext";
import {
  MOBILE_DATABASE_NAME,
  isDeferredNativeDatabaseVacuumPending,
  runDeferredNativeDatabaseVacuum,
} from "./nativeDatabase";
import { migrateMobileDatabaseOnInit } from "./mobileDataBoot";
import { createMobileDatabaseLifetime } from "./mobileDatabaseLifetime";
import { flushNativeBinaryCacheAccessIndexes } from "./nativeCache";
import { NativeUserDataStore } from "./nativeStore";
import { createMobileSyncDataStore, pushLocalArchiveVolume } from "@/sync/mobileSyncDataStore";
import { deviceArchiveFs } from "@/lib/localArchives/fileSystem";
import { createLocalArchiveProvider } from "@/lib/localArchives/provider";
import { registerLocalArchiveProvider } from "@/lib/localArchives/registry";
import { mobileAuthClient } from "@/sync/mobileAuthClient";
import { mobileSyncConfig } from "@/sync/mobileSyncConfig";
import {
  cancelPreparedMobileDataProfileCleanup,
  confirmMobileDataProfileCleanupSignOut,
  getMobileDataProfileCleanupStartupAction,
  getMobileDataProfileRuntimeScope,
  getMobileDataProfileSnapshot,
  loadMobileDataProfile,
  makeMobileProfileId,
  resolveMobileDataProfileSelection,
  retainMobileDataProfile,
  subscribeMobileDataProfile,
} from "./mobileDataProfile";
import { completePendingMobileDataProfileCleanup } from "./mobileDataProfileCleanup";
import { createMobileDataProfileGuardedStore } from "./mobileDataProfileStoreGuard";
import type { MobileDataStore } from "./storeTypes";
import {
  getActiveMobileSourceProfileScope,
  isMobileSourceProfileTransitionPending,
  transitionMobileSourceProfile,
} from "@/sources/mobileSourceProfileScope";
import { clearMobileAidokuSandboxDataForProfile } from "@/sources/mobileAidokuSandboxData";
import { MobilePendingDataCleanupScreen } from "@/components/MobilePendingDataCleanupScreen";
import { emitMobileDataChanged } from "./mobileDataEvents";
import { clearAllMobileDeviceData } from "./mobileDeviceDataClear";
import { sanitizeMobileErrorDiagnostic } from "@/lib/mobileSourceErrors";
import {
  clearMobileSecureStorageUnavailable,
  markMobileSecureStorageUnavailable,
  mobileSecureStorageFailure,
  resolveMobileLocalOnlySelection,
} from "./mobileSecureStorageFallback";
import { mobileDatabaseFileExists } from "./mobileDatabaseFiles";
import { MOBILE_ANONYMOUS_DATABASE_NAME } from "./nativeDatabase";
import {
  MOBILE_PERFORMANCE_MARKS,
  markMobilePerformance,
} from "@/lib/mobilePerformance";
// Registers the native Cookie/WebView auth-state reset before the first
// account-scoped provider transition. The base twin is a no-op in Bun/web.
import "@/sources/mobileSourceProfileNative";

function MobileSourceProfileBoundary({
  children,
  profileId,
}: {
  children: ReactNode;
  profileId: string | null;
}) {
  const desiredScope = getMobileDataProfileRuntimeScope(profileId);
  const [transitionState, setTransitionState] = useState<{
    readyScope: string | null;
    failedScope: string | null;
    error: Error | null;
  }>(() => ({
    readyScope:
      getActiveMobileSourceProfileScope() === desiredScope
        ? desiredScope
        : null,
    failedScope: null,
    error: null,
  }));

  useEffect(() => {
    let cancelled = false;
    if (
      getActiveMobileSourceProfileScope() === desiredScope &&
      !isMobileSourceProfileTransitionPending()
    ) {
      void Promise.resolve().then(() => {
        if (!cancelled) {
          setTransitionState({
            readyScope: desiredScope,
            failedScope: null,
            error: null,
          });
        }
      });
      return () => {
        cancelled = true;
      };
    }

    // Unmount the previous profile immediately; cleanup/native cookie reset
    // must finish before SQLite or any source-facing child mounts again.
    void Promise.resolve().then(() => {
      if (!cancelled) {
        setTransitionState({ readyScope: null, failedScope: null, error: null });
      }
    });
    // Even when the current value already equals desiredScope, enqueue this
    // request behind an older pending transition. This closes rapid A -> B -> A
    // where B would otherwise publish after A had remounted.
    void transitionMobileSourceProfile(desiredScope)
      .then(() => {
        if (!cancelled) {
          setTransitionState({
            readyScope: desiredScope,
            failedScope: null,
            error: null,
          });
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setTransitionState({
            readyScope: null,
            failedScope: desiredScope,
            error:
              error instanceof Error
                ? error
                : new Error("Failed to isolate the mobile source profile."),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [desiredScope]);

  if (
    transitionState.failedScope === desiredScope &&
    transitionState.error
  ) {
    throw transitionState.error;
  }
  if (
    transitionState.readyScope !== desiredScope ||
    getActiveMobileSourceProfileScope() !== desiredScope ||
    isMobileSourceProfileTransitionPending()
  ) {
    return null;
  }
  return children;
}

function MobilePendingDataCleanupBoundary({
  authSettled,
  authenticatedProfileId,
  children,
  profileId,
  store,
}: {
  authSettled: boolean;
  authenticatedProfileId: string | null;
  children: ReactNode;
  profileId: string | null;
  store: MobileDataStore;
}) {
  const profileState = useSyncExternalStore(
    subscribeMobileDataProfile,
    getMobileDataProfileSnapshot,
    getMobileDataProfileSnapshot,
  );
  const pendingProfileId = profileState.pendingCleanupProfileId ?? null;
  const startupAction = getMobileDataProfileCleanupStartupAction(profileState, {
    settled: authSettled,
    authenticatedProfileId,
  });
  const [attempt, setAttempt] = useState(0);
  const [cleanupState, setCleanupState] = useState<{
    profileId: string | null;
    running: boolean;
  }>({ profileId: null, running: false });

  useEffect(() => {
    if (!pendingProfileId) return;
    let cancelled = false;
    // This boundary replaces every route while removal is pending, so the old
    // account's library never flashes after the auth session disappears.
    void SplashScreen.hideAsync().catch(() => undefined);
    if (
      profileState.retainedProfileId === pendingProfileId &&
      profileId !== pendingProfileId
    ) {
      void Promise.resolve().then(() => {
        if (!cancelled) {
          setCleanupState({ profileId: pendingProfileId, running: false });
        }
      });
      return () => {
        cancelled = true;
      };
    }
    if (startupAction === "wait") {
      return () => {
        cancelled = true;
      };
    }
    const recover = async () => {
      if (startupAction === "cancel") {
        await cancelPreparedMobileDataProfileCleanup(pendingProfileId);
        return;
      }
      if (startupAction === "confirm") {
        await confirmMobileDataProfileCleanupSignOut(pendingProfileId);
      }
      await completePendingMobileDataProfileCleanup({
        profileId: pendingProfileId,
        clearSandboxData: clearMobileAidokuSandboxDataForProfile,
        clearAccountData: () => store.clearAccountData(),
        clearAllData: () => clearAllMobileDeviceData(store),
      });
    };
    void recover()
      .then(() => {
        if (!cancelled) emitMobileDataChanged("all");
      })
      .catch(() => {
        if (!cancelled) {
          setCleanupState({ profileId: pendingProfileId, running: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    attempt,
    pendingProfileId,
    profileId,
    profileState.retainedProfileId,
    startupAction,
    store,
  ]);

  if (!pendingProfileId) return children;
  return (
    <MobilePendingDataCleanupScreen
      running={
        cleanupState.profileId !== pendingProfileId || cleanupState.running
      }
      onRetry={() => {
        setCleanupState({ profileId: pendingProfileId, running: true });
        setAttempt((current) => current + 1);
      }}
    />
  );
}

function MobileDataStoreProvider({
  authSettled,
  authenticatedProfileId,
  children,
  profileId,
}: {
  authSettled: boolean;
  authenticatedProfileId: string | null;
  children: ReactNode;
  profileId: string | null;
}) {
  const db = useSQLiteContext();
  // The provider closes `db` when it unmounts; anything still running against
  // this store afterwards fails as retired (see mobileDatabaseLifetime.ts).
  const lifetime = useMemo(() => createMobileDatabaseLifetime(db), [db]);
  useEffect(() => lifetime.hold(), [lifetime]);
  const baseStore = useMemo(
    () => new NativeUserDataStore(lifetime.db),
    [lifetime],
  );
  const store = useMemo(
    () =>
      createMobileDataProfileGuardedStore(
        createMobileSyncDataStore(baseStore),
      ),
    [baseStore],
  );
  const databaseMarkedRef = useRef(false);

  // Imported CBZ/ZIP books: the provider the reader, detail screens and the
  // store view use for the `local-archive` source. Volume changes (deletes)
  // reach the cloud through the sync store.
  useEffect(() => {
    registerLocalArchiveProvider(
      createLocalArchiveProvider(deviceArchiveFs, (volume) => {
        void pushLocalArchiveVolume(store, volume);
      }),
    );
    return () => registerLocalArchiveProvider(null);
  }, [store]);

  useEffect(() => {
    if (databaseMarkedRef.current) return;
    databaseMarkedRef.current = true;
    markMobilePerformance(MOBILE_PERFORMANCE_MARKS.bootDatabaseReady);
  }, []);

  // The v6 migration owes a VACUUM. Running it inside `onInit` held the whole
  // tree (and the splash screen) on a full database rewrite, so it runs here
  // instead: after the provider has mounted and the first interactions settle.
  useEffect(() => {
    if (!isDeferredNativeDatabaseVacuumPending()) return;
    const task = scheduleMobileIdleTask(() => {
      void runDeferredNativeDatabaseVacuum(db);
    });
    return () => task.cancel();
  }, [db]);

  // Cache read recency lives in memory and otherwise reaches disk only during
  // an eviction pass, so an app kill loses it and daily-opened covers get
  // evicted by age. Backgrounding is the last reliable moment to persist it.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") return;
      void flushNativeBinaryCacheAccessIndexes();
    });
    return () => subscription.remove();
  }, []);

  return (
    <MobileDataContext.Provider value={{ store }}>
      <MobilePendingDataCleanupBoundary
        authSettled={authSettled}
        authenticatedProfileId={authenticatedProfileId}
        profileId={profileId}
        store={store}
      >
        {children}
      </MobilePendingDataCleanupBoundary>
    </MobileDataContext.Provider>
  );
}

function MobileSQLiteDataProvider({
  authSettled,
  authenticatedProfileId,
  children,
  databaseName,
  profileId,
}: {
  authSettled: boolean;
  authenticatedProfileId: string | null;
  children: ReactNode;
  databaseName: string;
  profileId: string | null;
}) {
  return (
    <SQLiteProvider
      key={databaseName}
      databaseName={databaseName}
      onInit={migrateMobileDatabaseOnInit}
    >
      <MobileDataStoreProvider
        authSettled={authSettled}
        authenticatedProfileId={authenticatedProfileId}
        profileId={profileId}
      >
        {children}
      </MobileDataStoreProvider>
    </SQLiteProvider>
  );
}

function ProfiledMobileDataProvider({ children }: { children: ReactNode }) {
  const { data: session, isPending: sessionPending } =
    mobileAuthClient.useSession();
  const profileState = useSyncExternalStore(
    subscribeMobileDataProfile,
    getMobileDataProfileSnapshot,
    getMobileDataProfileSnapshot,
  );
  const sessionProfileId = makeMobileProfileId(session?.user?.id);
  const pendingCleanupProfileId =
    profileState.pendingCleanupProfileId ?? null;
  const [profilePersistenceError, setProfilePersistenceError] = useState<{
    profileId: string;
    error: Error;
  } | null>(null);
  const [profileLoadError, setProfileLoadError] = useState<Error | null>(null);
  const [profileRequestProfileId, setProfileRequestProfileId] = useState(
    sessionProfileId,
  );
  const lastMarkedProfileRef = useRef<string | null | undefined>(undefined);
  // Secure storage that failed is tried again when the app returns to the
  // foreground; success leaves local-only for the normal profile.
  const [storageAttempt, setStorageAttempt] = useState(0);
  const storageFailedRef = useRef(false);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active" && storageFailedRef.current) {
        setStorageAttempt((value) => value + 1);
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadMobileDataProfile()
      .then(() => {
        if (!cancelled) setProfileLoadError(null);
      })
      .catch((error) => {
        console.error(
          "[MobileData] Failed to load the active data profile:",
          sanitizeMobileErrorDiagnostic(error) ?? "Unknown storage error.",
        );
        if (!cancelled) {
          setProfileLoadError(
            error instanceof Error
              ? error
              : new Error("Failed to load the active mobile data profile."),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [storageAttempt]);

  useEffect(() => {
    let cancelled = false;
    // Defer the reset so React never observes an old error as belonging to a
    // newly-started attempt for the same profile after an A -> B -> A switch.
    void Promise.resolve().then(() => {
      if (!cancelled) {
        setProfilePersistenceError(null);
        setProfileRequestProfileId(sessionProfileId);
      }
    });
    if (!sessionProfileId || pendingCleanupProfileId) return () => {
      cancelled = true;
    };

    void retainMobileDataProfile(sessionProfileId)
      .then(() => {
        if (!cancelled) {
          setProfileLoadError(null);
          setProfilePersistenceError(null);
        }
      })
      .catch((error) => {
        console.error(
          "[MobileData] Failed to retain the active data profile:",
          sanitizeMobileErrorDiagnostic(error) ?? "Unknown storage error.",
        );
        if (!cancelled) {
          setProfilePersistenceError({
            profileId: sessionProfileId,
            error:
              error instanceof Error
                ? error
                : new Error("Failed to persist the active mobile data profile."),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pendingCleanupProfileId, sessionProfileId, storageAttempt]);

  // Secure storage unavailable: run local-only (no account, no sync) rather
  // than failing the whole app; Settings says why.
  const storageFailure = mobileSecureStorageFailure({
    loadError: profileLoadError,
    persistError: profilePersistenceError?.error ?? null,
    persistErrorCurrent:
      profilePersistenceError?.profileId === sessionProfileId &&
      profileRequestProfileId === sessionProfileId,
    pendingCleanup: pendingCleanupProfileId != null,
  });
  const storageFailureError = storageFailure === "profile-load"
    ? profileLoadError
    : profilePersistenceError?.error ?? null;
  storageFailedRef.current = storageFailure !== null;
  useEffect(() => {
    if (storageFailure) markMobileSecureStorageUnavailable(storageFailureError);
    else if (profileState.loaded) clearMobileSecureStorageUnavailable();
  }, [profileState.loaded, storageFailure, storageFailureError]);

  const selection = resolveMobileDataProfileSelection(
    profileState,
    sessionProfileId,
  );
  const selectedProfileId = selection?.profileId;
  const hasSelection = selection != null;

  useEffect(() => {
    if (
      !profileState.loaded ||
      !hasSelection ||
      lastMarkedProfileRef.current === selectedProfileId
    ) {
      return;
    }
    lastMarkedProfileRef.current = selectedProfileId;
    markMobilePerformance(MOBILE_PERFORMANCE_MARKS.bootProfileReady, {
      profile: selectedProfileId ? "authenticated" : "anonymous",
    });
  }, [hasSelection, profileState.loaded, selectedProfileId]);

  if (storageFailure) {
    const localOnly = resolveMobileLocalOnlySelection({
      failure: storageFailure,
      state: profileState,
      anonymousDatabaseExists: mobileDatabaseFileExists(MOBILE_ANONYMOUS_DATABASE_NAME),
    });
    return (
      <MobileSourceProfileBoundary profileId={null}>
        <MobileSQLiteDataProvider
          authSettled={true}
          authenticatedProfileId={null}
          databaseName={localOnly.databaseName}
          profileId={null}
        >
          {children}
        </MobileSQLiteDataProvider>
      </MobileSourceProfileBoundary>
    );
  }
  if (!profileState.loaded) return null;
  // This opens durable local state without waiting for a network session, but
  // still returns null when auth resolves to an account that has not yet been
  // durably retained.
  if (!selection) return null;
  return (
    <MobileSourceProfileBoundary profileId={selection.profileId}>
      <MobileSQLiteDataProvider
        authSettled={!sessionPending}
        authenticatedProfileId={sessionProfileId}
        databaseName={selection.databaseName}
        profileId={selection.profileId}
      >
        {children}
      </MobileSQLiteDataProvider>
    </MobileSourceProfileBoundary>
  );
}

export function MobileDataProvider({ children }: { children: ReactNode }) {
  if (!mobileSyncConfig.configured) {
    return (
      <MobileSourceProfileBoundary profileId={null}>
        <MobileSQLiteDataProvider
          authSettled={true}
          authenticatedProfileId={null}
          databaseName={MOBILE_DATABASE_NAME}
          profileId={null}
        >
          {children}
        </MobileSQLiteDataProvider>
      </MobileSourceProfileBoundary>
    );
  }
  return <ProfiledMobileDataProvider>{children}</ProfiledMobileDataProvider>;
}
