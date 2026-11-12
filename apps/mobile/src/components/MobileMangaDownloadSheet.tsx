import { useMemo } from "react";
import type { ChapterSummary } from "@/data/schema";
import { QuickActionSheet } from "@/components/QuickActionSheet";
import { formatChapterTitle } from "@/lib/formatChapter";
import { buildMobileDownloadSheetActions } from "@/lib/downloads/mobileDownloadSheetActions";
import { useMobileChapterDownloadStatus } from "@/lib/downloads/mobileDownloads";
import type { MobileMangaDownloads } from "@/lib/downloads/useMobileMangaDownloads";
import type { MobileStrings } from "@/lib/mobileI18n";

/** What the sheet is open for: a chapter, or the whole title (`chapter: null`). */
export type MobileMangaDownloadSheetTarget = { chapter: ChapterSummary | null };

/**
 * Android's download actions as a sheet, for a long-pressed chapter or for the
 * bar's Download button. iOS uses the row's and the bar's menus.
 */
export function MobileMangaDownloadSheet({
  target,
  downloads,
  strings,
  title,
  cover,
  onClose,
}: {
  target: MobileMangaDownloadSheetTarget | null;
  downloads: MobileMangaDownloads;
  strings: MobileStrings;
  title: string;
  cover: { uri?: string | null; headers?: Record<string, string> } | null | undefined;
  onClose: () => void;
}) {
  const chapter = target?.chapter ?? null;
  const chapterStatus = useMobileChapterDownloadStatus(downloads.manga, chapter?.id ?? "");
  const actions = useMemo(
    () =>
      buildMobileDownloadSheetActions({
        chapter,
        chapterStatus: chapterStatus.kind,
        downloads,
        strings,
        close: onClose,
      }),
    [chapter, chapterStatus.kind, downloads, onClose, strings],
  );
  return (
    <QuickActionSheet
      visible={target !== null}
      variant="cover"
      title={chapter ? formatChapterTitle(chapter, strings) : strings.downloads.title}
      subtitle={title}
      image={cover?.uri ?? undefined}
      imageHeaders={cover?.headers}
      actions={actions}
      testID="MangaDownloadSheet"
      onClose={onClose}
      onDismiss={onClose}
    />
  );
}
