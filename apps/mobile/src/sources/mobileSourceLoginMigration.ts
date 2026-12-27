import type { InstalledSource, LocalSourceSettings } from "@/data/schema";
import { getMobileInstalledSourceSettingsKeys } from "@/lib/mobileInstalledSourceKeys";
import { sourceLoginStateKeys } from "@/lib/mobileSourceSettingActions";
import { loadMobileSourceSettingsByKeys } from "@/lib/mobileSourceSettings";
import {
  commitMobileAidokuSandboxSettings,
  readMobileAidokuSandboxSettings,
} from "./mobileAidokuSandboxData";
import {
  assertActiveMobileSourceProfileScope,
  getActiveMobileSourceProfileScope,
  isMobileSourceProfileChangedError,
} from "./mobileSourceProfileScope";
import {
  isMobileUnsupportedSourceKind,
  makeMobileRuntimeSourceKey,
  normalizeInstalledSource,
} from "./mobileSourceRuntime";

export type MobileSourceLoginMigrationStore = {
  getInstalledSources(): Promise<InstalledSource[]>;
  getSourceSettings(sourceKey: string): Promise<LocalSourceSettings | null>;
  saveSourceSettings(settings: LocalSourceSettings): Promise<void>;
};

/**
 * Written into the source's own settings in the same commit as a moved login.
 * A later run that finds it knows the move landed and only the user copy is
 * left to drop, so it never commits that copy over a token the source has
 * refreshed since. Sources read only the keys they declare; a logout clears
 * the store with everything in it.
 */
export const MOBILE_SOURCE_LOGIN_MOVED_KEY = "nemu.loginMoved";

/**
 * Logins used to be stored as user settings, which shadow the source's own
 * settings: a token the source refreshed was never read back. Move each one
 * into the source's own settings, unchanged (the value the source has been
 * reading), and drop the user copy. Returns how many sources moved.
 */
export async function migrateMobileSourceLogins({
  store,
  commitSandboxSettings = commitMobileAidokuSandboxSettings,
  readSandboxSettings = readMobileAidokuSandboxSettings,
  executionScope = getActiveMobileSourceProfileScope(),
}: {
  store: MobileSourceLoginMigrationStore;
  commitSandboxSettings?: (
    sourceKey: string,
    patch: Record<string, unknown>,
    deleteKeys: string[],
    executionScope: string,
  ) => Promise<void>;
  readSandboxSettings?: (
    sourceKey: string,
    executionScope: string,
  ) => Promise<Record<string, unknown>>;
  executionScope?: string;
}): Promise<number> {
  let moved = 0;
  for (const source of await store.getInstalledSources()) {
    if (source.removed) continue;
    const loginKeys = sourceLoginStateKeys(source.packageMetadata?.settings ?? []);
    if (loginKeys.length === 0) continue;
    const runtimeSource = normalizeInstalledSource(source);
    if (isMobileUnsupportedSourceKind(runtimeSource.sourceKind)) continue;
    const sourceKey = makeMobileRuntimeSourceKey(runtimeSource);
    try {
      const saved = await loadMobileSourceSettingsByKeys(store, [
        sourceKey,
        ...getMobileInstalledSourceSettingsKeys(source),
      ]);
      if (!saved) continue;
      const patch: Record<string, unknown> = {};
      const values: Record<string, unknown> = { ...saved.values };
      for (const key of loginKeys) {
        if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
        patch[key] = values[key];
        delete values[key];
      }
      if (Object.keys(patch).length === 0) continue;
      assertActiveMobileSourceProfileScope(executionScope);
      const landed =
        (await readSandboxSettings(sourceKey, executionScope))[
          MOBILE_SOURCE_LOGIN_MOVED_KEY
        ] === true;
      if (!landed) {
        await commitSandboxSettings(
          sourceKey,
          { ...patch, [MOBILE_SOURCE_LOGIN_MOVED_KEY]: true },
          [],
          executionScope,
        );
        assertActiveMobileSourceProfileScope(executionScope);
      }
      await store.saveSourceSettings({
        sourceKey: saved.sourceKey,
        values,
        updatedAt: Date.now(),
      });
      moved += 1;
    } catch (error) {
      if (isMobileSourceProfileChangedError(error)) throw error;
      // Left where it was, which still works as before; the next launch retries.
    }
  }
  return moved;
}
