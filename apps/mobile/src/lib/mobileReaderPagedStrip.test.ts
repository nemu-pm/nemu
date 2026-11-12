import { describe, expect, test } from "bun:test";
import {
  buildMobileReaderPagedStrip,
  mobileReaderPagedStripCrossing,
  mobileReaderPagedStripFrameBase,
  mobileReaderPagedStripLocate,
  mobileReaderPagedStripLocatePage,
  sameMobileReaderPagedStripFrames,
  shouldWarmMobileReaderPagedStripPrevious,
  type MobileReaderPagedStripSegment,
} from "./mobileReaderPagedStrip";

const chapter = (
  chapterId: string,
  pageCount: number,
  spreads?: number[][],
): MobileReaderPagedStripSegment => ({ chapterId, kind: "chapter", pageCount, spreads });
const placeholder = (chapterId: string): MobileReaderPagedStripSegment => ({
  chapterId,
  kind: "placeholder",
  pageCount: 1,
});

describe("mobile reader paged strip", () => {
  test("single pages: chapters back to back, no divider frame", () => {
    const strip = buildMobileReaderPagedStrip({
      segments: [chapter("c1", 3), chapter("c2", 4), chapter("c3", 2)],
      currentIndex: 1,
      twoPage: false,
    });
    expect(strip.frameCount).toBe(9);
    expect(strip.pageCount).toBe(9);
    expect(mobileReaderPagedStripFrameBase(strip)).toBe(3);
    expect(mobileReaderPagedStripLocate(strip, 2)).toMatchObject({ chapterId: "c1", localFrame: 2, localPages: [2] });
    expect(mobileReaderPagedStripLocate(strip, 7)).toMatchObject({ chapterId: "c3", localFrame: 0, localPages: [0] });
    expect(mobileReaderPagedStripLocatePage(strip, 6)).toEqual({ segmentIndex: 1, localPage: 3 });
  });

  test("two pages: each chapter pairs its own pages, no spread mixes two chapters", () => {
    const strip = buildMobileReaderPagedStrip({
      segments: [chapter("c1", 3, [[0], [1, 2]]), chapter("c2", 5, [[0], [1, 2], [3, 4]])],
      currentIndex: 1,
      twoPage: true,
    });
    expect(strip.spreads).toEqual([[0], [1, 2], [3], [4, 5], [6, 7]]);
    expect(mobileReaderPagedStripFrameBase(strip)).toBe(2);
    for (const spread of strip.spreads) {
      const owners = new Set(spread.map((page) => mobileReaderPagedStripLocatePage(strip, page)!.segmentIndex));
      expect(owners.size).toBe(1);
    }
    // A table that does not cover the chapter (stale) falls back to single pages.
    const stale = buildMobileReaderPagedStrip({
      segments: [chapter("c1", 3, [[0], [1, 2], [3]])],
      currentIndex: 0,
      twoPage: true,
    });
    expect(stale.spreads).toEqual([[0], [1], [2]]);
  });

  test("a settled frame in another chapter is a crossing; the open chapter's frames are not", () => {
    const strip = buildMobileReaderPagedStrip({
      segments: [chapter("c1", 3), chapter("c2", 4), placeholder("c3")],
      currentIndex: 1,
      twoPage: false,
    });
    expect(mobileReaderPagedStripCrossing(strip, 4)).toBeNull();
    expect(mobileReaderPagedStripCrossing(strip, 2)).toMatchObject({
      chapterId: "c1",
      direction: "backward",
      localFrame: 2,
      placeholder: false,
    });
    expect(mobileReaderPagedStripCrossing(strip, 7)).toMatchObject({
      chapterId: "c3",
      direction: "forward",
      placeholder: true,
    });
  });

  test("a backward crossing from p1 lands on the previous chapter's last page or spread", () => {
    const strip = buildMobileReaderPagedStrip({
      segments: [chapter("c1", 5, [[0], [1, 2], [3, 4]]), chapter("c2", 4, [[0], [1, 2], [3]])],
      currentIndex: 1,
      twoPage: true,
    });
    // p1 of c2 is frame 3; one turn back is frame 2: c1's last spread.
    const back = mobileReaderPagedStripCrossing(strip, mobileReaderPagedStripFrameBase(strip) - 1);
    expect(back).toMatchObject({ chapterId: "c1", localFrame: 2, localPages: [3, 4] });
  });


  test("a crossing re-bases the list without changing its frames", () => {
    const segments = [chapter("c1", 3), chapter("c2", 4), chapter("c3", 2)];
    const before = buildMobileReaderPagedStrip({ segments, currentIndex: 1, twoPage: false });
    const after = buildMobileReaderPagedStrip({ segments, currentIndex: 2, twoPage: false });
    expect(sameMobileReaderPagedStripFrames(before, after)).toBe(true);
    // The chapter two behind is dropped: everything moves back by its frames.
    const pruned = buildMobileReaderPagedStrip({ segments: segments.slice(1), currentIndex: 1, twoPage: false });
    expect(sameMobileReaderPagedStripFrames(after, pruned)).toBe(false);
  });

  test("the previous chapter warms while the reader is in the first two pages", () => {
    expect(shouldWarmMobileReaderPagedStripPrevious(0)).toBe(true);
    expect(shouldWarmMobileReaderPagedStripPrevious(1)).toBe(true);
    expect(shouldWarmMobileReaderPagedStripPrevious(2)).toBe(false);
  });
});
