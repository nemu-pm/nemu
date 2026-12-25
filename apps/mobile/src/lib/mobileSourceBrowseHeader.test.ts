import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  getCompactSourceBrowseHeaderBarHeight,
  shouldUseCompactSourceBrowseHeader as compact,
} from "./mobileSourceBrowseHeader";

describe("source browse compact header", () => {
  test("iOS keeps native navigation in every window (the system places Duo's bars)", () => {
    expect(compact("ios")).toBe(false);
  });
  test("Android measures its own title and search rows", () => {
    expect(compact("android")).toBe(true);
    expect(getCompactSourceBrowseHeaderBarHeight(false)).toBe(44);
    expect(getCompactSourceBrowseHeaderBarHeight(true)).toBe(92);
  });
  test("does not change the existing web layout", () => {
    expect(compact("web")).toBe(false);
  });
  test("raises the keyboard only after the user taps search, as the iOS header field does", () => {
    const header = readFileSync(join(import.meta.dir, "../components/SourceBrowseCompactHeader.tsx"), "utf8");
    const screen = readFileSync(join(import.meta.dir, "../screens/SourceBrowseScreen.tsx"), "utf8");
    expect(header).toContain("autoFocus={focusOnMount}");
    expect(header).not.toMatch(/<TextInput\s+autoFocus\s/);
    expect(screen).toContain("focusOnMount={sourceSearchFieldFocusOnMount}");
  });
  test("returning to the page does not focus the search field again", () => {
    const screen = readFileSync(join(import.meta.dir, "../screens/SourceBrowseScreen.tsx"), "utf8");
    const focusEffect = screen.slice(screen.indexOf("useFocusEffect("));
    const cleanup = focusEffect.slice(0, focusEffect.indexOf("[sourceSearchIdleTasks]"));
    expect(cleanup).toContain("setSourceSearchFieldFocusOnMount(false)");
    expect(screen.match(/setSourceSearchFieldFocusOnMount\(true\)/g)).toHaveLength(1);
    expect(screen).toMatch(/enterSourceSearch = useCallback\(\(\) => \{[^}]*setSourceSearchFieldFocusOnMount\(true\)/);
  });
});
