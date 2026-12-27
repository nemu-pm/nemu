import { describe, expect, it } from "bun:test";
import { isLibraryRefreshStale } from "@nemu/core/library";
import { createLibraryRefreshClock, LIBRARY_REFRESH_STORAGE_KEY } from "./library-refresh";

const NOW = 1_700_000_000_000;

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("library refresh clock", () => {
  it("reads the stored time and persists a refresh", () => {
    const storage = memoryStorage({ [LIBRARY_REFRESH_STORAGE_KEY]: String(NOW - 5) });
    const clock = createLibraryRefreshClock(() => storage);
    expect(clock.lastRefreshedAt()).toBe(NOW - 5);
    clock.markRefreshed(NOW);
    expect(clock.lastRefreshedAt()).toBe(NOW);
    expect(storage.data.get(LIBRARY_REFRESH_STORAGE_KEY)).toBe(String(NOW));
  });

  // B10: the timestamp write was a bare localStorage.setItem at the end of
  // the run; a storage that throws made every run reject after its work and
  // left the library stale for the next interval.
  it("keeps the session's refresh time when storage throws", () => {
    const clock = createLibraryRefreshClock(() => {
      throw new Error("SecurityError");
    });
    expect(clock.lastRefreshedAt()).toBeNull();
    expect(() => clock.markRefreshed(NOW)).not.toThrow();
    expect(clock.lastRefreshedAt()).toBe(NOW);
    expect(isLibraryRefreshStale(clock.lastRefreshedAt(), NOW + 1000)).toBe(false);
  });

  it("treats a corrupt stored value as never refreshed", () => {
    const storage = memoryStorage({ [LIBRARY_REFRESH_STORAGE_KEY]: "garbage" });
    const clock = createLibraryRefreshClock(() => storage);
    expect(clock.lastRefreshedAt()).toBeNull();
  });
});
