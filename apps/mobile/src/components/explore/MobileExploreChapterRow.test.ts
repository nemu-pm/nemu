import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

describe("chapter row status glyph and new badge", () => {
  const source = readFileSync(path.join(import.meta.dir, "MobileExploreChapterRow.tsx"), "utf8");
  const readerSource = readFileSync(
    path.join(import.meta.dir, "../reader/ReaderChapterListBody.tsx"),
    "utf8",
  );

  test("a locked chapter shows the lock before read or progress", () => {
    const glyph = source.slice(source.indexOf("export function MobileChapterStatusGlyph"));
    const lock = glyph.indexOf("presentation.isLocked");
    const read = glyph.indexOf("presentation.isRead");
    const progress = glyph.indexOf("<MobileChapterProgressGlyph");
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(read);
    expect(read).toBeLessThan(progress);
  });

  test("the Explore and reader chapter lists share them", () => {
    for (const rowSource of [source, readerSource]) {
      expect(rowSource).toContain("<MobileChapterStatusGlyph presentation={presentation} ratio={ratio} color={glyphColor} />");
      expect(rowSource).toContain("<MobileChapterNewBadge label={strings.common.new}");
    }
    expect(readerSource).not.toContain("styles.newBadge");
  });
});
