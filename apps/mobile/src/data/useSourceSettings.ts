import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sanitizeMobileErrorDiagnostic } from "@/lib/mobileSourceErrors";
import {
  applyMobileSourceSettingsPatch,
  loadMobileSourceSettingsByKeys,
  mergeSourceSettingValues,
  normalizeMobileSourceSettingsKeys,
} from "@/lib/mobileSourceSettings";
import { keepReferenceIfUnchanged } from "@/lib/mobileStableData";
import { useMobileDataStore } from "./mobileDataContext";
import { emitMobileDataChanged, useMobileDataRevision } from "./mobileDataEvents";
import {
  isMobileSourceSettingsLoadPending,
  makeMobileSourceSettingsLoadSignature,
} from "./mobileSourceSettingsLoad";
import type { SourcePackageSetting } from "./schema";

const EMPTY_SOURCE_SETTINGS_KEYS: Array<string | null | undefined> = [];

type LoadState<T> = {
  data: T;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
};

// The same normalization as the other data hooks: errors render as optional
// diagnostics, so a store exception must not leak credentials through them.
function errorMessage(error: unknown): string {
  return sanitizeMobileErrorDiagnostic(error) ?? "Error";
}

function ignoreReloadError(reload: () => Promise<void>) {
  void reload().catch(() => undefined);
}

export function useSourceSettings(
  sourceKey: string | null | undefined,
  schema: SourcePackageSetting[],
  sourceKeys: Iterable<string | null | undefined> = EMPTY_SOURCE_SETTINGS_KEYS,
): LoadState<Record<string, unknown>> & {
  setSetting: (key: string, value: unknown) => Promise<void>;
  setSettings: (
    patch: Record<string, unknown>,
    deleteKeys?: string[],
  ) => Promise<void>;
  resetSettings: () => Promise<void>;
} {
  const store = useMobileDataStore();
  const revision = useMobileDataRevision(["sourceSettings"]);
  // One object for shown and saved: a load applies only while they are the
  // same (nothing unsaved on screen). Two default objects made the first load
  // of a source known at mount (the quick settings sheet) never apply, so it
  // showed defaults and its next write dropped the stored login.
  const [initialData] = useState<Record<string, unknown>>(() =>
    mergeSourceSettingValues(schema, null),
  );
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mutationRun = useRef(0);
  const dataRef = useRef(initialData);
  const savedData = useRef(initialData);
  const userDataRef = useRef<Record<string, unknown>>({});
  const savedUserData = useRef<Record<string, unknown>>({});
  const mutationQueue = useRef(Promise.resolve());
  const activeSourceKey = useRef<string | null>(sourceKey ?? null);
  const loadRun = useRef(0);
  const sourceSettingsKeys = useMemo(
    () => normalizeMobileSourceSettingsKeys(sourceKey, sourceKeys),
    [sourceKey, sourceKeys],
  );
  const sourceSettingsLoadSignature = useMemo(
    () =>
      makeMobileSourceSettingsLoadSignature({
        sourceKey,
        sourceKeys: sourceSettingsKeys,
        schema,
      }),
    [schema, sourceKey, sourceSettingsKeys],
  );
  const loadedSourceSettingsSignature = useRef<string | null>(null);

  const reload = useCallback(async () => {
    const currentSourceKey = sourceKey ?? null;
    const run = loadRun.current + 1;
    const sourceChanged = activeSourceKey.current !== currentSourceKey;
    loadRun.current = run;
    activeSourceKey.current = currentSourceKey;
    if (sourceChanged) {
      mutationRun.current += 1;
      const defaults = mergeSourceSettingValues(schema, null);
      dataRef.current = defaults;
      savedData.current = defaults;
      userDataRef.current = {};
      savedUserData.current = {};
      setData(defaults);
    }
    // Only a new source (or schema) starts from a loading state. A revision
    // reload for the same source refreshes in the background, so consumers
    // keyed on `loading` (browse search/filter effects, the login probe) do
    // not reset on every settings write.
    if (
      sourceChanged ||
      loadedSourceSettingsSignature.current !== sourceSettingsLoadSignature
    ) {
      setLoading(true);
    }
    try {
      setError(null);
      if (!currentSourceKey) {
        const defaults = mergeSourceSettingValues(schema, null);
        if (
          activeSourceKey.current === currentSourceKey &&
          loadRun.current === run
        ) {
          dataRef.current = defaults;
          savedData.current = defaults;
          userDataRef.current = {};
          savedUserData.current = {};
          setData(defaults);
        }
        return;
      }
      const settings = await loadMobileSourceSettingsByKeys(
        store,
        sourceSettingsKeys,
      );
      const userValues = settings?.values ?? {};
      const values = mergeSourceSettingValues(schema, userValues);
      if (
        activeSourceKey.current === currentSourceKey &&
        loadRun.current === run &&
        dataRef.current === savedData.current
      ) {
        dataRef.current = values;
        savedData.current = values;
        userDataRef.current = userValues;
        savedUserData.current = userValues;
        setData((current) => keepReferenceIfUnchanged(current, values));
      }
    } catch (nextError) {
      if (
        activeSourceKey.current === currentSourceKey &&
        loadRun.current === run
      ) {
        setError(errorMessage(nextError));
        throw nextError;
      }
    } finally {
      if (
        activeSourceKey.current === currentSourceKey &&
        loadRun.current === run
      ) {
        loadedSourceSettingsSignature.current = sourceSettingsLoadSignature;
        setLoading(false);
      }
    }
  }, [
    schema,
    sourceKey,
    sourceSettingsKeys,
    sourceSettingsLoadSignature,
    store,
  ]);

  useEffect(() => {
    ignoreReloadError(reload);
  }, [reload, revision]);

  const setSettings = useCallback(
    async (patch: Record<string, unknown>, deleteKeys: string[] = []) => {
      if (!sourceKey) return;
      const operationSourceKey = sourceKey;
      const { values, userValues } = applyMobileSourceSettingsPatch(
        schema,
        userDataRef.current,
        patch,
        deleteKeys,
      );
      const run = mutationRun.current + 1;
      mutationRun.current = run;
      setError(null);
      dataRef.current = values;
      userDataRef.current = userValues;
      setData(values);
      const operation = mutationQueue.current
        .catch(() => undefined)
        .then(async () => {
          await store.saveSourceSettings({
            sourceKey: operationSourceKey,
            values: userValues,
            updatedAt: Date.now(),
          });
          if (activeSourceKey.current === operationSourceKey) {
            savedData.current = values;
            savedUserData.current = userValues;
          }
          emitMobileDataChanged("sourceSettings");
        });
      mutationQueue.current = operation.catch(() => undefined);
      try {
        await operation;
        if (mutationRun.current === run) {
          setError(null);
        }
      } catch (nextError) {
        if (
          activeSourceKey.current === operationSourceKey &&
          mutationRun.current === run
        ) {
          dataRef.current = savedData.current;
          userDataRef.current = savedUserData.current;
          setData(savedData.current);
          setError(errorMessage(nextError));
        }
        throw nextError;
      }
    },
    [schema, sourceKey, store],
  );

  const setSetting = useCallback(
    (key: string, value: unknown) => setSettings({ [key]: value }),
    [setSettings],
  );

  const resetSettings = useCallback(async () => {
    if (!sourceKey) return;
    const operationSourceKey = sourceKey;
    const operationSourceKeys = sourceSettingsKeys;
    const run = mutationRun.current + 1;
    mutationRun.current = run;
    const values = mergeSourceSettingValues(schema, null);
    setError(null);
    dataRef.current = values;
    userDataRef.current = {};
    setData(values);
    const operation = mutationQueue.current
      .catch(() => undefined)
      .then(async () => {
        await Promise.all(
          operationSourceKeys.map((key) => store.resetSourceSettings(key)),
        );
        if (activeSourceKey.current === operationSourceKey) {
          savedData.current = values;
          savedUserData.current = {};
        }
        emitMobileDataChanged("sourceSettings");
      });
    mutationQueue.current = operation.catch(() => undefined);
    try {
      await operation;
      if (mutationRun.current === run) {
        setError(null);
      }
    } catch (nextError) {
      if (
        activeSourceKey.current === operationSourceKey &&
        mutationRun.current === run
      ) {
        dataRef.current = savedData.current;
        userDataRef.current = savedUserData.current;
        setData(savedData.current);
        setError(errorMessage(nextError));
      }
      throw nextError;
    }
  }, [schema, sourceKey, sourceSettingsKeys, store]);

  return {
    data,
    loading: isMobileSourceSettingsLoadPending({
      loading,
      loadedSignature: loadedSourceSettingsSignature.current,
      currentSignature: sourceSettingsLoadSignature,
    }),
    error,
    reload,
    setSetting,
    setSettings,
    resetSettings,
  };
}
