import NemuAidokuModule from "../../modules/nemu-aidoku/src/NemuAidokuModule";
import {
  decodeSandboxPersistedSettings,
  encodeSandboxSettingsPatch,
} from "../../modules/nemu-aidoku/runtime/aidokuSandboxSettings";
import { emitMobileDataChanged } from "@/data/mobileDataEvents";
import {
  getActiveMobileSourceProfileScope,
  makeMobileSourceExecutionKey,
} from "./mobileSourceProfileScope";

function profilePrefix(profileScope: string): string {
  const normalized = profileScope.trim();
  if (!normalized) throw new Error("A mobile source profile scope is required.");
  return `${normalized}::`;
}

export async function clearMobileAidokuSandboxDataForProfile(
  profileScope = getActiveMobileSourceProfileScope(),
): Promise<void> {
  await NemuAidokuModule.clearAidokuSandboxSettings(
    profilePrefix(profileScope),
    true,
  );
}

export async function clearMobileAidokuSandboxDataForSource(
  canonicalSourceKey: string,
  profileScope = getActiveMobileSourceProfileScope(),
): Promise<void> {
  await NemuAidokuModule.clearAidokuSandboxSettings(
    makeMobileSourceExecutionKey(canonicalSourceKey, profileScope),
    false,
  );
  // A login lives here too: settings sheets re-read it.
  emitMobileDataChanged("sourceSettings");
}

/** The settings the source itself keeps (its own writes, its login). */
export async function readMobileAidokuSandboxSettings(
  canonicalSourceKey: string,
  profileScope = getActiveMobileSourceProfileScope(),
): Promise<Record<string, unknown>> {
  const json = await NemuAidokuModule.readAidokuSandboxSettings(
    makeMobileSourceExecutionKey(canonicalSourceKey, profileScope),
  );
  return decodeSandboxPersistedSettings(JSON.parse(json));
}

/**
 * Writes into the settings the source itself keeps, where its own writes go:
 * a login's result, which the source then reads and refreshes in place.
 */
export async function commitMobileAidokuSandboxSettings(
  canonicalSourceKey: string,
  patch: Record<string, unknown>,
  deleteKeys: string[],
  profileScope = getActiveMobileSourceProfileScope(),
): Promise<void> {
  await NemuAidokuModule.commitAidokuSandboxSettings(
    makeMobileSourceExecutionKey(canonicalSourceKey, profileScope),
    JSON.stringify(encodeSandboxSettingsPatch(patch)),
    deleteKeys,
  );
  emitMobileDataChanged("sourceSettings");
}
