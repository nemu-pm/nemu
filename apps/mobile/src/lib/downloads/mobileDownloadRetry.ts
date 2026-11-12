import { isMobileNetworkSourceError } from "@/lib/mobileSourceErrors";

/**
 * When a failed chapter download is tried again. A request that never got an
 * answer (Wi-Fi with no internet, a dropped connection) is the network's
 * fault: the chapter goes back in line and the queue waits a growing while
 * before starting again. A page the source answers with 404 or 410 is gone: a
 * few tries within the run, then the chapter fails and stays failed until
 * someone retries it.
 */

/** First wait after a network failure; doubles per failure in a row. */
export const MOBILE_DOWNLOAD_NETWORK_RETRY_BASE_MS = 10_000;
export const MOBILE_DOWNLOAD_NETWORK_RETRY_MAX_MS = 5 * 60_000;

/** `failures`: network failures in a row, this one included. */
export function mobileDownloadNetworkRetryDelayMs(failures: number): number {
  return Math.min(
    MOBILE_DOWNLOAD_NETWORK_RETRY_BASE_MS * 2 ** Math.max(0, failures - 1),
    MOBILE_DOWNLOAD_NETWORK_RETRY_MAX_MS,
  );
}

/** Tries of a page the source says is gone, the first included. */
export const MOBILE_DOWNLOAD_MISSING_PAGE_ATTEMPTS = 3;
export const MOBILE_DOWNLOAD_MISSING_PAGE_RETRY_MS = 1_000;

/** The native file download's wording on both platforms: "…failed with status 404." */
const MISSING_STATUS_PATTERN = /\bstatus (404|410)\b/;

/** The source answered a page request with 404 or 410. */
export function isMobileDownloadMissingPageError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return MISSING_STATUS_PATTERN.test(message);
}

/** A failure the network caused, not the chapter (never a cancellation). */
export function isMobileDownloadNetworkError(error: unknown): boolean {
  return !isMobileDownloadMissingPageError(error) && isMobileNetworkSourceError(error);
}
