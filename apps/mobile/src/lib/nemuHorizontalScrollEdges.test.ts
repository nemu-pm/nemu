import { describe, expect, it } from "bun:test";
import { supportsNemuHorizontalScrollEdges } from "./nemuHorizontalScrollEdges";

describe("supportsNemuHorizontalScrollEdges", () => {
  it("is the system's edge effect from iOS 27", () => {
    expect(supportsNemuHorizontalScrollEdges("ios", "27.0")).toBe(true);
    expect(supportsNemuHorizontalScrollEdges("ios", "27.2")).toBe(true);
    expect(supportsNemuHorizontalScrollEdges("ios", "28.0")).toBe(true);
  });

  it("keeps the row's own fade on iOS 26 and earlier", () => {
    expect(supportsNemuHorizontalScrollEdges("ios", "26.0")).toBe(false);
    expect(supportsNemuHorizontalScrollEdges("ios", "26.6")).toBe(false);
    expect(supportsNemuHorizontalScrollEdges("ios", "18.7")).toBe(false);
  });

  it("is never the system's on other platforms or unusable versions", () => {
    expect(supportsNemuHorizontalScrollEdges("android", 36)).toBe(false);
    expect(supportsNemuHorizontalScrollEdges("web", "27.0")).toBe(false);
    expect(supportsNemuHorizontalScrollEdges("ios", null)).toBe(false);
    expect(supportsNemuHorizontalScrollEdges("ios", "")).toBe(false);
  });
});
