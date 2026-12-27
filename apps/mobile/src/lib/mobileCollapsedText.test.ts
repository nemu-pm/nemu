import { describe, expect, test } from "bun:test";
import { clipMobileCollapsedText } from "./mobileCollapsedText";

describe("collapsed text", () => {
  test("keeps text that could fit in its lines", () => {
    const value = "a".repeat(1800);
    expect(clipMobileCollapsedText(value, 3)).toBe(value);
  });

  test("cuts a long text to a start that still overflows its lines", () => {
    const value = "word ".repeat(100_000);
    const clipped = clipMobileCollapsedText(value, 4);
    expect(clipped.length).toBe(2400);
    expect(value.startsWith(clipped)).toBe(true);
  });

  test("never splits a surrogate pair", () => {
    const value = "a".repeat(599) + "😀".repeat(1000);
    const clipped = clipMobileCollapsedText(value, 1);
    expect(clipped).toBe("a".repeat(599));
  });
});
