/**
 * Library refresh clock (web)
 *
 * Remembers when the library was last refreshed. Memory is the source of
 * truth for the session; localStorage only carries it across reloads, and a
 * storage that throws (private mode, quota, sandboxed frame) is treated as
 * empty instead of failing the refresh.
 */
import { parseLibraryRefreshTimestamp } from "@nemu/core/library";

export const LIBRARY_REFRESH_STORAGE_KEY = "library_last_refresh";

type StringStorage = Pick<Storage, "getItem" | "setItem">;

export interface LibraryRefreshClock {
  lastRefreshedAt: () => number | null;
  markRefreshed: (now: number) => void;
}

export function createLibraryRefreshClock(
  storage: () => StringStorage,
  key = LIBRARY_REFRESH_STORAGE_KEY,
): LibraryRefreshClock {
  let remembered: number | null = null;
  return {
    lastRefreshedAt: () => {
      if (remembered != null) return remembered;
      try {
        remembered = parseLibraryRefreshTimestamp(storage().getItem(key));
      } catch {
        remembered = null;
      }
      return remembered;
    },
    markRefreshed: (now) => {
      remembered = now;
      try {
        storage().setItem(key, String(now));
      } catch {
        // Kept in memory for this session only.
      }
    },
  };
}
