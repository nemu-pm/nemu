import type { ChapterSummary, LocalChapterProgress, LocalMangaProgress } from "@/data/schema";
import { makeMangaProgressId } from "@/data/schema";
import type { LibraryEntry } from "@/data/view";
import type { Chapter } from "@/lib/sources";

/** Find the chapter with the highest chapter number */
export function findLatestChapter(chapters: Chapter[]): ChapterSummary | null {
  if (chapters.length === 0) return null;
  const latest = chapters.reduce((best, ch) => {
    const bestNum = best.chapterNumber ?? -Infinity;
    const chNum = ch.chapterNumber ?? -Infinity;
    return chNum > bestNum ? ch : best;
  }, chapters[0]);
  return {
    id: latest.id,
    title: latest.title,
    chapterNumber: latest.chapterNumber,
    volumeNumber: latest.volumeNumber,
    lang: latest.lang,
  };
}


/** Build progress map from manga progress index */
export function buildProgressMap(
  entry: LibraryEntry,
  progressIndex: Map<string, LocalMangaProgress>
): Map<string, LocalMangaProgress> {
  const progress = new Map<string, LocalMangaProgress>();
  for (const source of entry.sources) {
    const key = makeMangaProgressId(source.registryId, source.sourceId, source.sourceMangaId);
    const p = progressIndex.get(key);
    if (p) {
      progress.set(source.id, p);
    }
  }
  return progress;
}


/** Convert LocalChapterProgress map to ChapterGrid-compatible format */
export function chapterProgressToGridFormat(
  chapterProgress: Record<string, LocalChapterProgress>,
  registryId: string,
  sourceId: string,
  mangaId: string
): Record<string, { progress: number; total: number; completed: boolean; dateRead: number; id: string; registryId: string; sourceId: string; mangaId: string; chapterId: string }> {
  const result: Record<string, { progress: number; total: number; completed: boolean; dateRead: number; id: string; registryId: string; sourceId: string; mangaId: string; chapterId: string }> = {};
  for (const [chapterId, cp] of Object.entries(chapterProgress)) {
    result[chapterId] = {
      progress: cp.progress,
      total: cp.total,
      completed: cp.completed,
      dateRead: cp.lastReadAt,
      id: cp.id,
      registryId,
      sourceId,
      mangaId,
      chapterId,
    };
  }
  return result;
}
