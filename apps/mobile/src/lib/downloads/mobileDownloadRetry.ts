/**
 * When a failed chapter download is tried again. A page the source answers
 * with 404 or 410 is gone: a few tries within the run, then the chapter fails
 * and stays failed until someone retries it.
 */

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
