import { describe, expect, test } from "bun:test";
import { mobileReaderSwipeBrightness, normalizeReaderBrightnessSwipe } from "./mobileReaderBrightnessSwipe";

describe("reader brightness swipe", () => {
  test("is off until chosen", () => {
    expect(normalizeReaderBrightnessSwipe(undefined)).toBe(false);
    expect(normalizeReaderBrightnessSwipe("true")).toBe(false);
    expect(normalizeReaderBrightnessSwipe(true)).toBe(true);
  });

  test("up is brighter, down is darker, and 70% of the height is the full range", () => {
    expect(mobileReaderSwipeBrightness({ start: 0.5, translationY: -140, height: 800 })).toBeCloseTo(0.75);
    expect(mobileReaderSwipeBrightness({ start: 0.5, translationY: 140, height: 800 })).toBeCloseTo(0.25);
    expect(mobileReaderSwipeBrightness({ start: 0, translationY: -560, height: 800 })).toBeCloseTo(1);
  });

  test("stops at both ends and ignores a stage without a height", () => {
    expect(mobileReaderSwipeBrightness({ start: 0.9, translationY: -500, height: 800 })).toBe(1);
    expect(mobileReaderSwipeBrightness({ start: 0.1, translationY: 500, height: 800 })).toBe(0);
    expect(mobileReaderSwipeBrightness({ start: 0.4, translationY: 100, height: 0 })).toBe(0.4);
  });
});
