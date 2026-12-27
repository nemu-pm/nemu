import { inferChapterListOrder, orderChaptersByNumber } from "@nemu/core/library";
import type { ChapterSummary } from "@/data/schema";

type OrderableChapter = Pick<
  ChapterSummary,
  "id" | "chapterNumber" | "volumeNumber" | "locked"
>;

/**
 * A source's chapter list, newest first.
 *
 * Sources list chapters in upload order, so a late upload (Ch. 1148 after
 * Ch. 1198) sat among the newest. Numbered chapters are put in number order
 * among the places numbered chapters hold (`orderChaptersByNumber`); the
 * numbers are optional and unreliable — 漫画人 returns none, 拷贝漫画 numbers
 * only volumes and interleaves unnumbered extras — so unnumbered chapters keep
 * their places, copies of one number keep the source's order, and a list whose
 * numbers start over each volume stays as sent. An oldest-first source is
 * reversed so the first element is always the latest chapter (library
 * updates, reader navigation and the "Descending" list all rely on that).
 */
export function orderMobileChaptersNewestFirst<T extends OrderableChapter>(
  chapters: readonly T[],
): T[] {
  const ordered = orderChaptersByNumber(chapters);
  return inferChapterListOrder(chapters) === "ascending" ? ordered.reverse() : ordered;
}

/** Sources use -1 (or omit the field) for "no number". */
function orderingNumber(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : Number.NEGATIVE_INFINITY;
}

/**
 * Chapters with no source list to take an order from (progress rows, a
 * link's latest/acknowledged chapter), newest first by chapter then volume
 * number. Ties keep their input order — never an id comparison, which is
 * lexicographic ("99254" > "1837412") rather than chronological.
 */
export function sortMobileChaptersByNumber<T extends OrderableChapter>(
  chapters: readonly T[],
): T[] {
  return chapters
    .map((chapter, index) => ({
      chapter,
      index,
      chapterNumber: orderingNumber(chapter.chapterNumber),
      volumeNumber: orderingNumber(chapter.volumeNumber),
    }))
    .sort((left, right) => {
      if (left.chapterNumber !== right.chapterNumber) {
        return left.chapterNumber < right.chapterNumber ? 1 : -1;
      }
      if (left.volumeNumber !== right.volumeNumber) {
        return left.volumeNumber < right.volumeNumber ? 1 : -1;
      }
      return left.index - right.index;
    })
    .map(({ chapter }) => chapter);
}

/**
 * A library entry's chapters: the source's list in its (newest-first) order,
 * followed by chapters only known locally that the list does not contain —
 * the whole result when no list has loaded yet.
 */
export function orderMobileKnownChapters<T extends OrderableChapter>(
  chapters: readonly T[],
  sourceListIds: ReadonlySet<string>,
): T[] {
  const listed: T[] = [];
  const unlisted: T[] = [];
  for (const chapter of chapters) {
    (sourceListIds.has(chapter.id) ? listed : unlisted).push(chapter);
  }
  return [...listed, ...sortMobileChaptersByNumber(unlisted)];
}

function withoutUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as Partial<T>;
}

/**
 * Two records for one chapter id: `primary` (the source list's) keeps every
 * field it has; `secondary` (a progress row or a link's latest chapter) only
 * fills the gaps, so a read chapter keeps its language, scanlator and lock.
 */
export function mergeMobileChapterRecord<T extends { id: string }>(primary: T, secondary: T): T {
  return { ...withoutUndefined(secondary), ...withoutUndefined(primary) } as T;
}
