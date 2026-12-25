import type { MobileStrings } from "@/lib/mobileI18n";

/**
 * A chapter that is not downloaded, opened with no network. Whatever the
 * source answered (a refusal, a failed request), it is the network that is
 * missing: an `error` state, which the reader retries once it is back online,
 * never the source's "blocked" state with its reinstall hint.
 */
export function getMobileReaderOfflineChapterState(strings: Pick<MobileStrings, "downloads">): {
  status: "error";
  title: string;
  detail: string;
} {
  return {
    status: "error",
    title: strings.downloads.notDownloadedOfflineTitle,
    detail: strings.downloads.notDownloadedOfflineDetail,
  };
}
