import { describe, expect, test } from "bun:test";
import {
  MOBILE_DOWNLOAD_NETWORK_RETRY_MAX_MS,
  isMobileDownloadMissingPageError,
  isMobileDownloadNetworkError,
  mobileDownloadNetworkRetryDelayMs,
} from "./mobileDownloadRetry";
import { MobileDownloadPageError } from "./mobileDownloadRunner";

describe("download retry policy", () => {
  test("waits longer per network failure in a row, up to five minutes", () => {
    expect([1, 2, 3, 4].map(mobileDownloadNetworkRetryDelayMs)).toEqual([10_000, 20_000, 40_000, 80_000]);
    expect(mobileDownloadNetworkRetryDelayMs(20)).toBe(MOBILE_DOWNLOAD_NETWORK_RETRY_MAX_MS);
  });

  test("a request that got no answer is the network's; 404, 410 and source failures are not", () => {
    expect(isMobileDownloadNetworkError(new Error("The request timed out."))).toBe(true);
    expect(isMobileDownloadNetworkError(new Error("The Internet connection appears to be offline."))).toBe(true);
    expect(isMobileDownloadNetworkError(new Error("A server with the specified hostname could not be found."))).toBe(true);
    expect(isMobileDownloadNetworkError(new Error("HTTP file download failed with status 404."))).toBe(false);
    expect(isMobileDownloadNetworkError(new MobileDownloadPageError("The source returned something other than an image."))).toBe(false);
    expect(isMobileDownloadNetworkError(new DOMException("Download stopped (pause).", "AbortError"))).toBe(false);
  });

  test("only 404 and 410 say a page is gone", () => {
    expect(isMobileDownloadMissingPageError(new Error("HTTP file download failed with status 404."))).toBe(true);
    expect(isMobileDownloadMissingPageError(new Error("HTTP file download failed with status 410."))).toBe(true);
    expect(isMobileDownloadMissingPageError(new Error("HTTP file download failed with status 503."))).toBe(false);
    expect(isMobileDownloadMissingPageError(new Error("HTTP file download failed with status 4040."))).toBe(false);
  });
});
