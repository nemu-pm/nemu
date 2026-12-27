import { inferChapterListOrder, type ContinueChapterCandidate } from "./continue";

/** Sources use -1 (or omit the field) for "no number". */
function validNumber(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

/**
 * Chapter numbers start over in each volume (Vol. 1 Ch. 1–10, Vol. 2
 * Ch. 1–10): one number filed under two different volumes. Scanlation
 * groups that leave the volume out of a copy do not count.
 */
function chapterNumbersRestartPerVolume(
  chapters: readonly ContinueChapterCandidate[],
): boolean {
  const volumeByNumber = new Map<number, number>();
  for (const chapter of chapters) {
    const number = validNumber(chapter.chapterNumber);
    const volume = validNumber(chapter.volumeNumber);
    if (number === undefined || volume === undefined) continue;
    const seen = volumeByNumber.get(number);
    if (seen === undefined) volumeByNumber.set(number, volume);
    else if (seen !== volume) return true;
  }
  return false;
}

/**
 * A source's chapter list with its numbered chapters put in number order,
 * keeping the list's direction (newest first stays newest first).
 *
 * Sources list chapters in upload order, so a chapter uploaded late (a
 * re-upload of Ch. 1148 after Ch. 1198) sits among the newest ones. The
 * numbered chapters are sorted among the places numbered chapters already
 * hold: an unnumbered extra (漫画人 has no numbers at all, 拷贝漫画 numbers only
 * volumes) keeps its place, and copies with the same number (scanlators,
 * languages) keep their source order. Lists whose numbers start over in every
 * volume are left as the source sent them.
 */
export function orderChaptersByNumber<T extends ContinueChapterCandidate>(
  chapters: readonly T[],
): T[] {
  const result = [...chapters];
  const slots: number[] = [];
  for (const [index, chapter] of chapters.entries()) {
    if (validNumber(chapter.chapterNumber) !== undefined) slots.push(index);
  }
  if (slots.length < 2 || chapterNumbersRestartPerVolume(chapters)) {
    return result;
  }
  const sign = inferChapterListOrder(chapters) === "ascending" ? 1 : -1;
  const numbered = slots
    .map((index, order) => ({
      chapter: chapters[index],
      order,
      number: chapters[index].chapterNumber as number,
    }))
    .sort((left, right) =>
      left.number !== right.number
        ? sign * (left.number - right.number)
        : left.order - right.order,
    );
  for (const [position, index] of slots.entries()) {
    result[index] = numbered[position].chapter;
  }
  return result;
}
