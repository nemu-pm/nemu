import { describe, expect, test } from "bun:test";
import {
  isLibraryRefreshStale,
  LIBRARY_REFRESH_INTERVAL_MS,
  parseLibraryRefreshTimestamp,
} from "./refresh";

const NOW = 1_700_000_000_000;

describe("isLibraryRefreshStale", () => {
  test("never refreshed is stale", () => {
    expect(isLibraryRefreshStale(null, NOW)).toBe(true);
    expect(isLibraryRefreshStale(undefined, NOW)).toBe(true);
  });

  test("stale only once the interval has passed", () => {
    expect(isLibraryRefreshStale(NOW - LIBRARY_REFRESH_INTERVAL_MS, NOW)).toBe(false);
    expect(isLibraryRefreshStale(NOW - LIBRARY_REFRESH_INTERVAL_MS - 1, NOW)).toBe(true);
    expect(isLibraryRefreshStale(NOW - 10, NOW, 5)).toBe(true);
  });
});

describe("parseLibraryRefreshTimestamp", () => {
  test("reads a stored number", () => {
    expect(parseLibraryRefreshTimestamp(String(NOW))).toBe(NOW);
  });

  // The web page did `Number(raw)` and compared; a corrupt value became NaN,
  // the comparison was false, and the library never auto-refreshed again.
  test("a corrupt or empty value counts as never refreshed", () => {
    expect(parseLibraryRefreshTimestamp("abc")).toBeNull();
    expect(parseLibraryRefreshTimestamp("")).toBeNull();
    expect(parseLibraryRefreshTimestamp(null)).toBeNull();
    expect(isLibraryRefreshStale(parseLibraryRefreshTimestamp("abc"), NOW)).toBe(true);
  });
});
