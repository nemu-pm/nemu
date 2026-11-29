import { describe, expect, test } from "bun:test";
import { orderChaptersByNumber } from "./chapter-order";
import type { ContinueChapterCandidate } from "./continue";

const ch = (
  id: string,
  chapterNumber?: number,
  extra: Partial<ContinueChapterCandidate> = {},
): ContinueChapterCandidate => ({ id, chapterNumber, ...extra });

const ids = (chapters: readonly ContinueChapterCandidate[]) => chapters.map((chapter) => chapter.id);

describe("orderChaptersByNumber", () => {
  test("moves a late upload to its number in a newest-first list (#43)", () => {
    const chapters = [ch("1199", 1199), ch("1148", 1148), ch("1198", 1198), ch("1197", 1197), ch("1147", 1147)];
    expect(ids(orderChaptersByNumber(chapters))).toEqual(["1199", "1198", "1197", "1148", "1147"]);
  });

  test("keeps an oldest-first list oldest first", () => {
    const chapters = [ch("1", 1), ch("2", 2), ch("4", 4), ch("3", 3), ch("5", 5)];
    expect(ids(orderChaptersByNumber(chapters))).toEqual(["1", "2", "3", "4", "5"]);
  });

  test("unnumbered chapters keep their places", () => {
    const chapters = [ch("5", 5), ch("extra"), ch("3", 3), ch("4", 4), ch("-1", -1), ch("1", 1)];
    expect(ids(orderChaptersByNumber(chapters))).toEqual(["5", "extra", "4", "3", "-1", "1"]);
  });

  test("a list without numbers is unchanged", () => {
    const chapters = [ch("b"), ch("a"), ch("c", undefined, { volumeNumber: 2 }), ch("d", undefined, { volumeNumber: 1 })];
    expect(ids(orderChaptersByNumber(chapters))).toEqual(["b", "a", "c", "d"]);
  });

  test("copies of one number keep the source's order", () => {
    const chapters = [ch("12", 12), ch("10-en", 10), ch("11", 11), ch("10-es", 10), ch("9", 9)];
    expect(ids(orderChaptersByNumber(chapters))).toEqual(["12", "11", "10-en", "10-es", "9"]);
  });

  test("volume-less latest chapters join the volumes they follow", () => {
    const chapters = [
      ch("v2c4", 4, { volumeNumber: 2 }),
      ch("v2c3", 3, { volumeNumber: 2 }),
      ch("v1c2", 2, { volumeNumber: 1 }),
      ch("v1c1", 1, { volumeNumber: 1 }),
      ch("c6", 6),
      ch("c5", 5),
    ];
    expect(ids(orderChaptersByNumber(chapters))).toEqual(["c6", "c5", "v2c4", "v2c3", "v1c2", "v1c1"]);
  });

  test("numbering that starts over each volume keeps the source's order", () => {
    const chapters = [
      ch("v2c2", 2, { volumeNumber: 2 }),
      ch("v2c1", 1, { volumeNumber: 2 }),
      ch("v1c2", 2, { volumeNumber: 1 }),
      ch("v1c1", 1, { volumeNumber: 1 }),
    ];
    expect(ids(orderChaptersByNumber(chapters))).toEqual(["v2c2", "v2c1", "v1c2", "v1c1"]);
  });

  test("returns a copy", () => {
    const chapters = [ch("1", 1), ch("2", 2)];
    const ordered = orderChaptersByNumber(chapters);
    expect(ordered).not.toBe(chapters);
    expect(ids(chapters)).toEqual(["1", "2"]);
  });
});
