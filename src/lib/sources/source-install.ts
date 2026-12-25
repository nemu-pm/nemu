/**
 * Source install indicator: which installs are in flight, by source key.
 *
 * Pure part of `src/stores/source-install.ts`. The dialog shows the oldest
 * install and stays open until every install has ended; the same key begun
 * twice (an explicit install racing a lazy one) ends when both runs end.
 */

export interface SourceInstallEntry {
  /** Composite source key (see `Keys.source`). */
  key: string;
  name: string;
  icon?: string;
  /** Runs in flight for this key. */
  count: number;
}

export interface SourceInstallState {
  installs: readonly SourceInstallEntry[];
}

export type SourceInstallEvent =
  | { type: "begin"; key: string; name: string; icon?: string }
  | { type: "end"; key: string };

export const INITIAL_SOURCE_INSTALL_STATE: SourceInstallState = { installs: [] };

export function reduceSourceInstall(
  state: SourceInstallState,
  event: SourceInstallEvent,
): SourceInstallState {
  switch (event.type) {
    case "begin": {
      const existing = state.installs.find((entry) => entry.key === event.key);
      if (existing) {
        return {
          installs: state.installs.map((entry) =>
            entry === existing ? { ...entry, count: entry.count + 1 } : entry,
          ),
        };
      }
      return {
        installs: [
          ...state.installs,
          { key: event.key, name: event.name, icon: event.icon, count: 1 },
        ],
      };
    }
    case "end": {
      const existing = state.installs.find((entry) => entry.key === event.key);
      if (!existing) return state;
      if (existing.count > 1) {
        return {
          installs: state.installs.map((entry) =>
            entry === existing ? { ...entry, count: entry.count - 1 } : entry,
          ),
        };
      }
      return { installs: state.installs.filter((entry) => entry !== existing) };
    }
  }
}

/** The install the dialog shows: the oldest still in flight, or null. */
export function selectInstallingSource(
  state: SourceInstallState,
): SourceInstallEntry | null {
  return state.installs[0] ?? null;
}
