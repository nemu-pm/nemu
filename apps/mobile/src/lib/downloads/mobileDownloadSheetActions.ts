import type { ChapterSummary } from "@/data/schema";
import type { QuickAction } from "@/components/QuickActionSheet";
import { formatMobileString, type MobileStrings } from "@/lib/mobileI18n";
import { MOBILE_DOWNLOAD_NEXT_COUNT } from "./mobileDownloadSelection";
import type { MobileChapterDownloadStatus } from "./mobileDownloadTypes";
import type { MobileMangaDownloads } from "./useMobileMangaDownloads";

/**
 * Android's download sheet: a long-pressed chapter's actions, or with no
 * chapter the title's (the bar's Download button). iOS has the row's and the
 * bar's menus instead. Each action closes the sheet before it runs.
 */
export function buildMobileDownloadSheetActions({
  chapter,
  chapterStatus,
  downloads,
  strings,
  close,
}: {
  chapter: ChapterSummary | null;
  chapterStatus: MobileChapterDownloadStatus["kind"];
  downloads: Pick<
    MobileMangaDownloads,
    "chapterAction" | "downloadScope" | "hasQueued" | "hasDownloaded" | "cancelAll" | "confirmRemoveAll" | "openManager"
  >;
  strings: MobileStrings;
  close: () => void;
}): QuickAction[] {
  const run = (action: () => void) => () => {
    close();
    action();
  };
  if (chapter) {
    const status = chapterStatus;
    return [
      ...(status === "none" || status === "failed"
        ? [{
            id: "download",
            label: status === "failed" ? strings.downloads.retryDownload : strings.downloads.downloadChapter,
            icon: "download-outline" as const,
            onPress: run(() => downloads.chapterAction(chapter, "download")),
          }]
        : []),
      ...(status === "queued" || status === "downloading" || status === "paused" || status === "failed"
        ? [{
            id: "cancel",
            label: strings.downloads.cancelDownload,
            icon: "close-circle-outline" as const,
            onPress: run(() => downloads.chapterAction(chapter, "cancelDownload")),
          }]
        : []),
      ...(status === "downloaded"
        ? [{
            id: "remove",
            label: strings.downloads.removeDownload,
            icon: "trash-outline" as const,
            destructive: true,
            onPress: run(() => downloads.chapterAction(chapter, "removeDownload")),
          }]
        : []),
    ];
  }
  return [
    {
      id: "next",
      label: formatMobileString(strings.downloads.downloadNext, { count: MOBILE_DOWNLOAD_NEXT_COUNT }),
      icon: "download-outline" as const,
      onPress: run(() => downloads.downloadScope({ kind: "next", count: MOBILE_DOWNLOAD_NEXT_COUNT })),
    },
    {
      id: "unread",
      label: strings.downloads.downloadUnread,
      icon: "download-outline" as const,
      onPress: run(() => downloads.downloadScope({ kind: "unread" })),
    },
    {
      id: "all",
      label: strings.downloads.downloadAll,
      icon: "download-outline" as const,
      onPress: run(() => downloads.downloadScope({ kind: "all" })),
    },
    ...(downloads.hasQueued
      ? [{ id: "cancel", label: strings.downloads.cancelDownloads, icon: "close-circle-outline" as const, onPress: run(downloads.cancelAll) }]
      : []),
    ...(downloads.hasDownloaded
      ? [{
          id: "remove",
          label: strings.downloads.removeDownloads,
          icon: "trash-outline" as const,
          destructive: true,
          onPress: run(downloads.confirmRemoveAll),
        }]
      : []),
    { id: "manage", label: strings.downloads.manageDownloads, icon: "settings-outline" as const, onPress: run(downloads.openManager) },
  ];
}
