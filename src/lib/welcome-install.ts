/**
 * The welcome wizard's install run (web)
 *
 * Installs the selected sources one after another. A source that fails does
 * not stop the rest; its key comes back so the wizard can show it and retry
 * only the ones still missing.
 */
import { parseSourceKey } from "@/data/keys";

export interface WelcomeInstallRun {
  selectedSourceKeys: Iterable<string>;
  isInstalled: (registryId: string, sourceId: string) => boolean;
  installSource: (registryId: string, sourceId: string) => Promise<unknown>;
}

/** Resolves to the keys that could not be installed. */
export async function runWelcomeInstalls(run: WelcomeInstallRun): Promise<string[]> {
  const failed: string[] = [];
  for (const key of run.selectedSourceKeys) {
    const { registryId, sourceId } = parseSourceKey(key);
    if (run.isInstalled(registryId, sourceId)) continue;
    try {
      await run.installSource(registryId, sourceId);
    } catch (e) {
      console.error(`Failed to install ${key}:`, e);
      failed.push(key);
    }
  }
  return failed;
}
