/**
 * Global store for tracking source installation state.
 * Used to show a non-dismissible dialog when a source is being installed.
 *
 * Installs are tracked by key (`src/lib/sources/source-install.ts`): two
 * overlapping installs keep the dialog open until both end.
 */
import { create } from "zustand";
import {
  INITIAL_SOURCE_INSTALL_STATE,
  reduceSourceInstall,
  selectInstallingSource,
  type SourceInstallEntry,
  type SourceInstallState,
} from "@/lib/sources/source-install";

export type { SourceInstallEntry } from "@/lib/sources/source-install";
export { selectInstallingSource } from "@/lib/sources/source-install";

export interface InstallingSource {
  name: string;
  icon?: string;
}

interface SourceInstallStore extends SourceInstallState {
  /** An install run for `key` started; pair with `endInstall`. */
  beginInstall: (key: string, source: InstallingSource) => void;
  /** The run for `key` ended, whatever its outcome. */
  endInstall: (key: string) => void;
}

export const useSourceInstallStore = create<SourceInstallStore>((set) => ({
  ...INITIAL_SOURCE_INSTALL_STATE,
  beginInstall: (key, source) =>
    set((state) =>
      reduceSourceInstall(state, { type: "begin", key, name: source.name, icon: source.icon }),
    ),
  endInstall: (key) => set((state) => reduceSourceInstall(state, { type: "end", key })),
}));

/** Helper for non-React contexts */
export const sourceInstallStore = useSourceInstallStore;

/** The install the dialog shows, for non-React reads. */
export function currentInstallingSource(): SourceInstallEntry | null {
  return selectInstallingSource(useSourceInstallStore.getState());
}
