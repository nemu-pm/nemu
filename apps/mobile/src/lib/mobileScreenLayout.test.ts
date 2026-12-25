import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const appDir = path.join(import.meta.dir, "../../app");
const read = (file: string) => readFileSync(file, "utf8");

describe("stack screens measure their own safe area (#38)", () => {
  // Every stack whose pages pad with `useMobilePageGutters`: a page on the
  // left of Split View has its vertical bar on its left edge, which only a
  // view inside the screen sees.
  for (const layout of [
    "(tabs)/library/_layout.tsx",
    "(tabs)/browse/_layout.tsx",
    "(tabs)/search/_layout.tsx",
    "(tabs)/settings/_layout.tsx",
    "sources/_layout.tsx",
  ]) {
    test(layout, () => {
      expect(read(path.join(appDir, layout))).toContain("screenLayout={renderMobileScreenLayout}");
    });
  }

  test("the observer follows the page, so the header still finds its scroll view", () => {
    const source = read(path.join(import.meta.dir, "MobileWindowLayoutContext.tsx"));
    const provider = source.slice(source.indexOf("export function MobileScreenLayoutProvider("));
    const children = provider.indexOf("{children}");
    expect(children).toBeGreaterThan(0);
    expect(provider.indexOf("<WindowLayoutObserver")).toBeGreaterThan(children);
  });
});
