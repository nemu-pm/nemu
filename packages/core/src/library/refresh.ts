/**
 * Library refresh staleness.
 *
 * Web keeps one timestamp for the whole library; mobile keeps one per source
 * link (`latestFetchedAt`). Both decide "stale" with this rule.
 */

export const LIBRARY_REFRESH_INTERVAL_MS = 30 * 60 * 1000;

/** A timestamp as persisted in a string store; anything unreadable is "never". */
export function parseLibraryRefreshTimestamp(raw: string | null | undefined): number | null {
  if (raw == null || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function isLibraryRefreshStale(
  lastRefreshedAt: number | null | undefined,
  now: number,
  intervalMs = LIBRARY_REFRESH_INTERVAL_MS,
): boolean {
  return lastRefreshedAt == null || now - lastRefreshedAt > intervalMs;
}
