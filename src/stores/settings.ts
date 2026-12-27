import { create, type StoreApi, type UseBoundStore } from "zustand";
import { toast } from "sonner";
import i18n from "@/lib/i18n";
import type { MangaSource } from "@/lib/sources/types";
import type {
  RegistrySourceInfo,
  RegistryManager,
} from "@/lib/sources/registry";
import type { InstalledSource as InstalledSourceSchema } from "@/data/schema";
import { sourceInstallStore } from "./source-install";
import { nextSyncTimestamp } from "@nemu/core";
import { safeErrorCategory } from "@/lib/error-diagnostic";
import { extractAix } from "@nemu.pm/aidoku-runtime";
import {
  StoreGenerationGate,
  type StoreGenerationToken,
} from "./sync-generation-gate";

/** Minimal interface for settings store needs */
export interface SettingsStoreOps {
  getInstalledSources(): Promise<InstalledSourceSchema[]>;
  getInstalledSource(id: string): Promise<InstalledSourceSchema | null>;
  saveInstalledSource(
    source: InstalledSourceSchema,
    expectedGeneration?: number | null,
  ): Promise<void>;
  removeInstalledSource(
    id: string,
    registryId: string,
    expectedGeneration?: number | null,
  ): Promise<void>;
}
import type { CacheStore } from "@/data/cache";
import {
  Keys,
  CacheKeys,
  LOCAL_REGISTRY_ID,
  parseSourceKey,
} from "@/data/keys";
import type { InstalledSource } from "@/data/schema";
import type { ReadingMode } from "@/data/schema";

const READING_MODE_KEY = "nemu:reader:readingMode";

export interface SourceInfo extends RegistrySourceInfo {
  registryId: string;
  installed: boolean;
}

/**
 * A disabled source stays installed — its library links, its per-source
 * settings and its sync record all survive — but nothing may run it. Every
 * consumer that performs source work (browse tabs, global search, metadata
 * matching, the background auto-update pass) reads `enabledSources`; the
 * library and the source-management UI keep reading `installedSources` so a
 * disabled source stays visible and re-enablable.
 */
export function filterEnabledSources<T extends { disabled?: boolean }>(
  sources: T[],
): T[] {
  return sources.filter((source) => source.disabled !== true);
}

interface SettingsState {
  manager: RegistryManager;
  // All available sources from registries
  availableSources: SourceInfo[];
  // Currently installed sources (includes user-disabled installs)
  installedSources: InstalledSource[];
  // Installed sources the user has not disabled; the list every source
  // operation must iterate.
  enabledSources: InstalledSource[];
  // Reading preferences
  readingMode: ReadingMode;
  loading: boolean;
  error: string | null;
  syncGeneration: number | null;

  // Actions
  initialize: () => Promise<void>;
  /** Re-reads the directory list (after a sync or edit) and relists sources. */
  refreshDirectories: () => Promise<void>;
  prepareSyncGeneration: (
    generation: number,
    readiness?: Promise<unknown>,
  ) => void;
  replaceInstalledSourcesSnapshot: (
    sources: InstalledSource[],
    generation: number,
  ) => void;
  installSource: (registryId: string, sourceId: string) => Promise<void>;
  uninstallSource: (registryId: string, sourceId: string) => Promise<void>;
  setSourceDisabled: (
    registryId: string,
    sourceId: string,
    disabled: boolean,
  ) => Promise<void>;
  getSource: (
    registryId: string,
    sourceId: string,
  ) => Promise<MangaSource | null>;
  reloadSource: (
    registryId: string,
    sourceId: string,
  ) => Promise<MangaSource | null>;
  installFromAix: (file: File) => Promise<void>;
  setReadingMode: (mode: ReadingMode) => void;
}

export type SettingsStore = UseBoundStore<StoreApi<SettingsState>>;

export function createSettingsStore(
  ops: SettingsStoreOps,
  cacheStore: CacheStore,
  manager: RegistryManager,
): SettingsStore {
  // Latest-initialize-wins guard. Prevents stale inits (e.g. during profile switches)
  // from overwriting the current state or reporting spurious errors.
  let initSeq = 0;
  const generationGate = new StoreGenerationGate();

  return create<SettingsState>((set, get) => {
    const beginAction = async (): Promise<StoreGenerationToken> => {
      const token = generationGate.capture();
      if (!(await generationGate.wait(token))) {
        throw new Error(
          "Source action cancelled because synced account data was reset.",
        );
      }
      return token;
    };
    // Keeps `enabledSources` in lockstep with every `installedSources` write.
    const installedSourcesUpdate = (
      sources: InstalledSource[],
    ): Pick<SettingsState, "installedSources" | "enabledSources"> => ({
      installedSources: sources,
      enabledSources: filterEnabledSources(sources),
    });
    const setIfCurrent = (
      token: StoreGenerationToken,
      update:
        | Partial<SettingsState>
        | ((state: SettingsState) => Partial<SettingsState>),
    ) => {
      if (generationGate.isCurrent(token)) set(update);
    };

    return {
      manager,
      availableSources: [],
      installedSources: [],
      enabledSources: [],
      readingMode: "rtl",
      loading: true,
      error: null,
      syncGeneration: null,

      prepareSyncGeneration: (generation, readiness) => {
        if (!generationGate.prepare(generation, readiness)) return;
        initSeq += 1;
        try {
          manager.disposeLoadedSources();
        } catch {
          // The visible/account state still fails closed if source disposal fails.
        }
        set((state) => ({
          ...installedSourcesUpdate([]),
          availableSources: state.availableSources.map((source) => ({
            ...source,
            installed: false,
          })),
          loading: true,
          error: null,
          syncGeneration: generation,
        }));
      },

      replaceInstalledSourcesSnapshot: (sources, generation) => {
        if (generationGate.currentGeneration !== generation) return;
        const installedIds = new Set(sources.map((source) => source.id));
        set((state) => ({
          ...installedSourcesUpdate(sources),
          availableSources: state.availableSources.map((source) => ({
            ...source,
            installed: installedIds.has(`${source.registryId}:${source.id}`),
          })),
          loading: false,
          error: null,
          syncGeneration: generation,
        }));
      },

      initialize: async () => {
        const { manager } = get();
        const seq = ++initSeq;
        const token = generationGate.capture();
        try {
          if (!(await generationGate.wait(token))) return;
          setIfCurrent(token, { loading: true, error: null });
          await manager.initialize();
          if (seq !== initSeq || !generationGate.isCurrent(token)) return;

          // Load installed sources from storage
          const installedSources = await ops.getInstalledSources();
          if (seq !== initSeq || !generationGate.isCurrent(token)) return;

          // Load reading mode from localStorage
          let readingMode: ReadingMode = "rtl";
          try {
            const stored = localStorage.getItem(READING_MODE_KEY);
            if (
              stored === "rtl" ||
              stored === "ltr" ||
              stored === "scrolling"
            ) {
              readingMode = stored;
            }
          } catch {
            // Ignore localStorage errors
          }

          // Get all available sources from registries (cache-first; see
          // AidokuUrlRegistry.loadIndex — a cached index resolves without
          // waiting on the network).
          const allSources = await manager.listAllSources();
          if (seq !== initSeq || !generationGate.isCurrent(token)) return;

          // InstalledSource.id is the composite key (registryId:sourceId)
          const installedIds = new Set(installedSources.map((s) => s.id));

          const availableSources: SourceInfo[] = allSources.map((s) => ({
            ...s,
            installed: installedIds.has(Keys.source(s.registryId, s.id)),
          }));

          // Paint the source list immediately; auto-updates below run in the
          // background so slow networks can't hold the first render hostage.
          setIfCurrent(token, {
            availableSources,
            ...installedSourcesUpdate(installedSources),
            readingMode,
            loading: false,
          });

          // Auto-update outdated sources in parallel, best-effort. Runs after
          // the state is live; the refreshed install list lands when done.
          void (async () => {
            try {
              // Disabled sources are not run, so they are not auto-updated
              // either; a broken source stays pinned until re-enabled.
              const outdated = filterEnabledSources(
                installedSources,
              ).flatMap((installed) => {
                const { registryId, sourceId } = parseSourceKey(installed.id);
                const registrySource = allSources.find(
                  (s) => s.registryId === registryId && s.id === sourceId,
                );
                if (!registrySource || registrySource.version <= installed.version) {
                  return [];
                }
                return [{ registryId, sourceId, name: registrySource.name }];
              });
              if (outdated.length === 0) return;

              const updatedNames = await Promise.all(
                outdated.map(async ({ registryId, sourceId, name }) => {
                  if (!generationGate.isCurrent(token)) return null;
                  try {
                    const registry = manager.getRegistry(registryId);
                    if (!registry) return null;
                    await registry.installSource(sourceId, token.generation);
                    if (!generationGate.isCurrent(token)) return null;
                    return name;
                  } catch (e) {
                    console.error(
                      "[SettingsStore] Failed to update a source:",
                      safeErrorCategory(e),
                    );
                    return null;
                  }
                }),
              );
              if (seq !== initSeq || !generationGate.isCurrent(token)) return;

              const names = updatedNames.filter(
                (name): name is string => name !== null,
              );
              if (names.length === 0) return;

              toast.success(
                names.length === 1
                  ? i18n.t("settings.sourceUpdated", { name: names[0] })
                  : i18n.t("settings.sourcesUpdated", {
                      count: names.length,
                      names: names.join(", "),
                    }),
              );

              const finalInstalledSources = await ops.getInstalledSources();
              if (seq !== initSeq || !generationGate.isCurrent(token)) return;

              setIfCurrent(token, (state) => {
                const finalInstalledIds = new Set(
                  finalInstalledSources.map((s) => s.id),
                );
                return {
                  ...installedSourcesUpdate(finalInstalledSources),
                  availableSources: state.availableSources.map((s) => ({
                    ...s,
                    installed: finalInstalledIds.has(
                      Keys.source(s.registryId, s.id),
                    ),
                  })),
                };
              });
            } catch (e) {
              console.error(
                "[SettingsStore] Background source update failed:",
                safeErrorCategory(e),
              );
            }
          })();
        } catch (e) {
          if (seq !== initSeq || !generationGate.isCurrent(token)) return;
          console.error(
            "[SettingsStore] Initialize error:",
            safeErrorCategory(e),
          );
          setIfCurrent(token, {
            error: e instanceof Error ? e.message : String(e),
            loading: false,
          });
        }
      },

      refreshDirectories: async () => {
        const { manager } = get();
        const token = generationGate.capture();
        await manager.reloadDirectories();
        const allSources = await manager.listAllSources();
        setIfCurrent(token, (state) => {
          const installedIds = new Set(state.installedSources.map((s) => s.id));
          return {
            availableSources: allSources.map((s) => ({
              ...s,
              installed: installedIds.has(Keys.source(s.registryId, s.id)),
            })),
          };
        });
      },

      installSource: async (registryId: string, sourceId: string) => {
        const token = await beginAction();
        const { manager, availableSources } = get();

        const registry = manager.getRegistry(registryId);
        if (!registry) throw new Error(`Registry not found: ${registryId}`);

        // Find source info for dialog
        const sourceInfo = availableSources.find(
          (s) => s.registryId === registryId && s.id === sourceId,
        );
        const installKey = Keys.source(registryId, sourceId);
        sourceInstallStore.getState().beginInstall(installKey, {
          name: sourceInfo?.name ?? sourceId,
          icon: sourceInfo?.icon,
        });

        try {
          await registry.installSource(sourceId, token.generation);
          if (!generationGate.isCurrent(token)) return;

          // Reload installed sources
          const installedSources = await ops.getInstalledSources();
          const installedIds = new Set(installedSources.map((s) => s.id));

          setIfCurrent(token, (state) => ({
            ...installedSourcesUpdate(installedSources),
            availableSources: state.availableSources.map((s) => ({
              ...s,
              installed: installedIds.has(Keys.source(s.registryId, s.id)),
            })),
          }));
        } finally {
          sourceInstallStore.getState().endInstall(installKey);
        }
      },

      uninstallSource: async (registryId: string, sourceId: string) => {
        const token = await beginAction();
        const { manager } = get();
        const compositeId = Keys.source(registryId, sourceId);

        // Unload from registry (disposes and clears its cache)
        const registry = manager.getRegistry(registryId);
        if (registry) {
          registry.unloadSource(sourceId);
        }

        // Tombstone in storage (id is composite key)
        await ops.removeInstalledSource(
          compositeId,
          registryId,
          token.generation,
        );

        // Clear AIX cache
        await cacheStore.delete(CacheKeys.aix(registryId, sourceId));

        // Update state
        const installedSources = await ops.getInstalledSources();
        const installedIds = new Set(installedSources.map((s) => s.id));

        setIfCurrent(token, (state) => ({
          ...installedSourcesUpdate(installedSources),
          availableSources: state.availableSources.map((s) => ({
            ...s,
            installed: installedIds.has(Keys.source(s.registryId, s.id)),
          })),
        }));
      },

      setSourceDisabled: async (
        registryId: string,
        sourceId: string,
        disabled: boolean,
      ) => {
        const token = await beginAction();
        const compositeId = Keys.source(registryId, sourceId);
        const existing = await ops.getInstalledSource(compositeId);
        if (!existing) return;
        if ((existing.disabled === true) === disabled) return;

        // Disabling must stop the running instance too: leaving a loaded source
        // in the registry keeps it answering calls until something evicts it.
        if (disabled) {
          try {
            manager.getRegistry(registryId)?.unloadSource(sourceId);
          } catch {
            // A failed dispose must not block the persisted state change.
          }
        }

        // Same write-through path as install/uninstall: the local store bumps
        // updatedAt off the sync clock and the Convex mutation follows, so a
        // toggle wins last-writer-wins against a stale remote record.
        await ops.saveInstalledSource(
          { ...existing, disabled },
          token.generation,
        );

        const installedSources = await ops.getInstalledSources();
        setIfCurrent(token, installedSourcesUpdate(installedSources));
      },

      getSource: async (registryId: string, sourceId: string) => {
        const token = await beginAction();
        const { manager, availableSources, installedSources } = get();

        // A disabled source stays installed and its cached pages stay readable,
        // but any live fetch must fail loudly rather than silently returning
        // nothing. A warm hit answers the hot path immediately (getSource runs
        // for every reader page and source image); a warm miss is not proof the
        // source is absent, because `installedSources` is empty until the first
        // storage read lands, so a call that races hydration (a router loader,
        // an early image fetch) confirms against storage before running it.
        const compositeId = Keys.source(registryId, sourceId);
        const installed =
          installedSources.find((source) => source.id === compositeId) ??
          (await ops.getInstalledSource(compositeId));
        if (installed?.disabled === true) {
          throw new Error(
            i18n.t("settings.sourceDisabledError", {
              name: installed.name ?? sourceId,
            }),
          );
        }

        // Registry is the single source of truth for loaded sources
        const registry = manager.getRegistry(registryId);
        if (!registry) return null;

        // A live source instance is definitely installed; only fall back to
        // the storage check (which reads the whole .aix blob) when unloaded.
        const isInstalled =
          registry.isLoaded(sourceId) ||
          (await registry.isInstalled(sourceId));
        if (!generationGate.isCurrent(token)) return null;
        const installKey = Keys.source(registryId, sourceId);
        if (!isInstalled) {
          // Show install dialog for lazy installs
          const sourceInfo = availableSources.find(
            (s) => s.registryId === registryId && s.id === sourceId,
          );
          sourceInstallStore.getState().beginInstall(installKey, {
            name: sourceInfo?.name ?? sourceId,
            icon: sourceInfo?.icon,
          });
        }

        try {
          if (!isInstalled) {
            // Keep the lazy-install persistence write on the same generation
            // token as this user action. registry.getSource() otherwise installs
            // through an unscoped callback after a reset has completed.
            await registry.installSource(sourceId, token.generation);
            if (!generationGate.isCurrent(token)) return null;
          }
          const source = await registry.getSource(sourceId);
          if (!generationGate.isCurrent(token)) return null;

          // If lazy install happened, refresh installedSources state
          if (!isInstalled && source) {
            const installedSources = await ops.getInstalledSources();
            const installedIds = new Set(installedSources.map((s) => s.id));
            setIfCurrent(token, (state) => ({
              ...installedSourcesUpdate(installedSources),
              availableSources: state.availableSources.map((s) => ({
                ...s,
                installed: installedIds.has(Keys.source(s.registryId, s.id)),
              })),
            }));
          }

          return source;
        } finally {
          if (!isInstalled) {
            sourceInstallStore.getState().endInstall(installKey);
          }
        }
      },

      reloadSource: async (registryId: string, sourceId: string) => {
        const token = await beginAction();
        const { manager } = get();

        const registry = manager.getRegistry(registryId);
        if (!registry) return null;

        // Unload from registry (disposes and clears its cache)
        registry.unloadSource(sourceId);

        // Load fresh from registry
        const source = await registry.getSource(sourceId);
        return generationGate.isCurrent(token) ? source : null;
      },

      installFromAix: async (file: File) => {
        const token = await beginAction();
        const registryId = LOCAL_REGISTRY_ID;
        const arrayBuffer = await file.arrayBuffer();
        if (!generationGate.isCurrent(token)) {
          throw new Error(
            "Source install cancelled because synced account data was reset.",
          );
        }

        // Extract to validate and get sourceId
        const { manifest } = extractAix(arrayBuffer);
        const sourceId = manifest.info?.id;
        if (!sourceId) {
          throw new Error("Invalid manifest: missing info.id");
        }

        // Cache the whole AIX package
        await cacheStore.set(CacheKeys.aix(registryId, sourceId), arrayBuffer);

        // Save to installed sources (id is composite key)
        await ops.saveInstalledSource(
          {
            id: Keys.source(registryId, sourceId),
            registryId,
            version: manifest.info?.version ?? 1,
            updatedAt: nextSyncTimestamp(),
          },
          token.generation,
        );

        // Reload installed sources
        const installedSources = await ops.getInstalledSources();
        setIfCurrent(token, installedSourcesUpdate(installedSources));
      },

      setReadingMode: (mode: ReadingMode) => {
        set({ readingMode: mode });
        try {
          localStorage.setItem(READING_MODE_KEY, mode);
        } catch {
          // Ignore localStorage errors
        }
      },
    };
  });
}
