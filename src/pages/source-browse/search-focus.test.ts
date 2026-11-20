import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("source browse search field focus", () => {
  for (const page of ["aidoku-browse.tsx", "tachiyomi-browse.tsx"]) {
    test(`${page} focuses only after the search button, not when a search remounts`, () => {
      const source = readFileSync(join(import.meta.dir, page), "utf8");
      expect(source).toContain("autoFocus={focusSearchOnMount}");
      expect(source).toContain("useState(false)");
      expect(source.match(/setFocusSearchOnMount\(true\)/g)).toHaveLength(1);
      expect(source).toMatch(/handleEnterSearch = useCallback\(\(\) => \{\s*setFocusSearchOnMount\(true\)/);
    });
  }
});
