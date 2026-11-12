import { useEffect, useRef } from "react";
import { AppRegistry, AppState, Platform } from "react-native";
import { addNetworkStateListener, getNetworkStateAsync, NetworkStateType, type NetworkState } from "expo-network";
import { useMobileDataStore } from "@/data/mobileDataContext";
import { useMobileLanguageSettings } from "@/data/mobileHooks";
import { emitMobileDataChanged } from "@/data/mobileDataEvents";
import type { MobileDataStore } from "@/data/storeTypes";
import {
  MOBILE_DOWNLOADS_HEADLESS_TASK,
  mobileDownloadBackgroundHost,
  MobileDownloadBackgroundSession,
  MobileDownloadKeepAlive,
  mobileDownloadSessionRunning,
  type MobileDownloadBackgroundCopy,
} from "@/lib/downloads/mobileDownloadBackground";
import { mobileDownloads } from "@/lib/downloads/mobileDownloads";
import type { MobileDownloadSourceAccess } from "@/lib/downloads/mobileDownloadManager";
import { classifyMobileNetworkState } from "@/lib/mobileConnectivity";
import { formatMobileString, getMobileStrings } from "@/lib/mobileI18n";
import { downloadMobileReaderPageToTemporaryFile, resolveCachedMobileImageUri } from "@/lib/mobileImageCache";
import {
  getMobileInstalledSourceSettingsKeys,
  mobileInstalledSourceMatchesRoute,
} from "@/lib/mobileInstalledSourceKeys";
import { normalizeReaderProcessPageImages } from "@/lib/mobileReaderSettings";
import { getCachedMobileSourceDetail, makeMobileSourceDetailCacheKey } from "@/lib/mobileSourceDetailCache";
import { loadMobileSourceSettingsByKeys, mergeSourceSettingValues } from "@/lib/mobileSourceSettings";
import { applyMobileSourcePackageHydration } from "@/sources/mobileSourcePackageLoader";
import { refreshMobileReaderPages } from "@/sources/mobileSourcePages";
import {
  getActiveMobileSourceProfileScope,
  registerMobileSourceProfileTransitionHandler,
} from "@/sources/mobileSourceProfileScope";
import { makeMobileRuntimeSourceKey, normalizeInstalledSource } from "@/sources/mobileSourceRuntime";
import { NemuBackgroundDownloadsModule } from "../../modules/nemu-background-downloads";

/**
 * The page list a chapter download works from: the reader's own request
 * (same source settings, same image-processing choice), at background
 * priority so a chapter someone is reading always goes first.
 */
function createSourceAccess(store: MobileDataStore): MobileDownloadSourceAccess {
  return {
    async loadPages(job) {
      const installed = (await store.getInstalledSources()).find((source) =>
        mobileInstalledSourceMatchesRoute(source, job.registryId, job.sourceId),
      );
      if (!installed) throw new Error("The chapter's source is not installed.");
      const settings = await store.getSettings();
      const refreshed = await refreshMobileReaderPages(installed, job.mangaId, job.chapter, {
        processPageImages: normalizeReaderProcessPageImages(settings.readerProcessPageImages),
        priority: "background",
        getSourceSettings: async (_sourceKey, source) => {
          const saved = await loadMobileSourceSettingsByKeys(store, [
            makeMobileRuntimeSourceKey(normalizeInstalledSource(source)),
            ...getMobileInstalledSourceSettingsKeys(source),
          ]);
          return mergeSourceSettingValues(source.packageMetadata?.settings ?? [], saved?.values);
        },
        onSourcePackageHydrated: async (source, hydration) => {
          const hydrated = applyMobileSourcePackageHydration(source, hydration);
          if (hydrated === source) return;
          if (await store.saveInstalledSourceIfCurrent?.(hydrated, source.updatedAt)) {
            emitMobileDataChanged("sources");
          }
        },
      });
      if (refreshed.status === "blocked") throw new Error(refreshed.detail);
      const processor = refreshed.pageProcessor;
      // The title page's last fetch: saved with the chapter so the page
      // still has its details offline, after the cache is cleared.
      const cached = await getCachedMobileSourceDetail(
        makeMobileSourceDetailCacheKey(job.registryId, job.sourceId, job.mangaId),
      ).catch(() => null);
      return {
        pages: refreshed.pages,
        chapter: refreshed.chapter,
        chapters: refreshed.chapterIndexStatus === "ready" ? refreshed.chapters : null,
        metadata: cached && !cached.payload.partialMetadata ? cached.payload.metadata : null,
        resolvePage: async (index, signal) =>
          (await processor?.resolvePage?.(index, { signal, priority: "background" })) ?? null,
        dispose: () => processor?.dispose(),
      };
    },
    fetchImage: (request, signal) => downloadMobileReaderPageToTemporaryFile(request, signal),
    // The cover the title page and library already show: the cover cache's
    // file (fetched into it when missing), copied into the download.
    async fetchCover(uri, signal) {
      const fileUri = await resolveCachedMobileImageUri({ uri, cacheKind: "cover" }, undefined, undefined, { signal });
      if (!fileUri) throw new Error("The cover could not be cached.");
      return { fileUri };
    },
  };
}

// Android: keeps JS timers running while a session runs in the background.
const keepAlive = new MobileDownloadKeepAlive();
if (Platform.OS === "android") {
  AppRegistry.registerHeadlessTask(MOBILE_DOWNLOADS_HEADLESS_TASK, () => keepAlive.task);
}

function networkFor(state: NetworkState) {
  const status = classifyMobileNetworkState(state);
  return {
    connected: status === "unknown" ? null : status === "online",
    unmetered:
      state.type == null || state.type === NetworkStateType.UNKNOWN
        ? null
        : state.type === NetworkStateType.WIFI || state.type === NetworkStateType.ETHERNET,
  };
}

function backgroundCopy(appLanguage: unknown): MobileDownloadBackgroundCopy {
  const strings = getMobileStrings(appLanguage).downloads;
  return (done, total) => ({
    title: strings.backgroundTitle,
    subtitle: formatMobileString(total === 1 ? strings.backgroundProgressOne : strings.backgroundProgressOther, {
      done,
      total,
    }),
  });
}

/**
 * Runs the download queue for the signed-in profile: source access from the
 * data store, the network (and the Wi-Fi-only choice), and the state saved
 * when the app leaves the foreground. Mounted once at the app root; renders
 * nothing.
 */
export function MobileDownloadsBridge() {
  const store = useMobileDataStore();
  const { appLanguage } = useMobileLanguageSettings();
  const copy = useRef(backgroundCopy(appLanguage));

  useEffect(() => {
    copy.current = backgroundCopy(appLanguage);
    const strings = getMobileStrings(appLanguage).downloads;
    void NemuBackgroundDownloadsModule?.setLabels?.({ channel: strings.title, stop: strings.pauseAll }).catch(
      () => undefined,
    );
  }, [appLanguage]);

  useEffect(() => {
    void mobileDownloads.switchProfileScope(getActiveMobileSourceProfileScope());
    return registerMobileSourceProfileTransitionHandler("mobile-downloads", ({ toScope }) =>
      mobileDownloads.switchProfileScope(toScope),
    );
  }, []);

  useEffect(() => {
    mobileDownloads.setSourceAccess(createSourceAccess(store));
    return () => mobileDownloads.setSourceAccess(null);
  }, [store]);

  useEffect(() => {
    let mounted = true;
    void getNetworkStateAsync()
      .then((state) => {
        if (mounted) mobileDownloads.setNetwork(networkFor(state));
      })
      .catch(() => undefined);
    const subscription = addNetworkStateListener((state) => mobileDownloads.setNetwork(networkFor(state)));
    const appState = AppState.addEventListener("change", (next) => {
      if (next !== "active") {
        void mobileDownloads.flush();
        return;
      }
      mobileDownloads.wake();
      // A change while the app was in the background may never have arrived
      // (Android freezes cached apps), e.g. Wi-Fi back for a Wi-Fi-only queue.
      void getNetworkStateAsync()
        .then((state) => {
          if (mounted) mobileDownloads.setNetwork(networkFor(state));
        })
        .catch(() => undefined);
    });
    return () => {
      mounted = false;
      subscription.remove();
      appState.remove();
    };
  }, []);

  // The queue keeps running after the app leaves the foreground (iOS
  // background task, Android foreground service).
  useEffect(() => {
    const native = NemuBackgroundDownloadsModule;
    if (!native) return;
    const session = new MobileDownloadBackgroundSession(
      mobileDownloadBackgroundHost(native, { keepAlive, flush: () => mobileDownloads.flush() }),
      (done, total) => copy.current(done, total),
    );
    const sync = () =>
      session.sync(
        mobileDownloads.getState(),
        mobileDownloadSessionRunning(
          mobileDownloads.isRunning(),
          mobileDownloads.getNetworkRetryFailures(),
          Platform.OS === "android",
        ),
        mobileDownloads.getUserStarts(),
      );
    sync();
    const unsubscribe = mobileDownloads.subscribe(sync);
    const expiry = native.addListener("onExpire", ({ kind, at }) => {
      // Stopped from the system UI or the notification: the person paused their downloads.
      if (kind === "continued") {
        mobileDownloads.pause(null);
        void mobileDownloads.flush();
      } else {
        void mobileDownloads.suspend(at);
      }
    });
    return () => {
      unsubscribe();
      expiry.remove();
      session.close();
    };
  }, []);

  return null;
}
