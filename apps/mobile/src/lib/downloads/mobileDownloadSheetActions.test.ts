import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ChapterSummary } from "@/data/schema";
import { getMobileStrings } from "@/lib/mobileI18n";
import { buildMobileDownloadSheetActions } from "./mobileDownloadSheetActions";

const strings = getMobileStrings("en");
const chapter = { id: "c1", chapterNumber: 1 } as ChapterSummary;

function fakeDownloads(overrides: { hasQueued?: boolean; hasDownloaded?: boolean } = {}) {
  return {
    chapterAction: mock(() => {}),
    downloadScope: mock(() => {}),
    hasQueued: overrides.hasQueued ?? false,
    hasDownloaded: overrides.hasDownloaded ?? false,
    cancelAll: mock(() => {}),
    confirmRemoveAll: mock(() => {}),
    openManager: mock(() => {}),
  };
}

describe("Android download sheet actions", () => {
  test("the title's sheet offers the bulk downloads and the manager", () => {
    const downloads = fakeDownloads();
    const close = mock(() => {});
    const actions = buildMobileDownloadSheetActions({ chapter: null, chapterStatus: "none", downloads, strings, close });
    expect(actions.map((action) => action.id)).toEqual(["next", "unread", "all", "manage"]);
    actions[1].onPress();
    expect(close).toHaveBeenCalledTimes(1);
    expect(downloads.downloadScope).toHaveBeenCalledWith({ kind: "unread" });
  });

  test("the title's sheet adds cancel and remove when it has queued or downloaded chapters", () => {
    const actions = buildMobileDownloadSheetActions({
      chapter: null,
      chapterStatus: "none",
      downloads: fakeDownloads({ hasQueued: true, hasDownloaded: true }),
      strings,
      close: () => {},
    });
    expect(actions.map((action) => action.id)).toEqual(["next", "unread", "all", "cancel", "remove", "manage"]);
  });

  test.each([
    ["none", ["download"]],
    ["failed", ["download", "cancel"]],
    ["queued", ["cancel"]],
    ["downloading", ["cancel"]],
    ["paused", ["cancel"]],
    ["downloaded", ["remove"]],
  ] as const)("a %s chapter's sheet offers %p", (status, ids) => {
    const downloads = fakeDownloads();
    const actions = buildMobileDownloadSheetActions({ chapter, chapterStatus: status, downloads, strings, close: () => {} });
    expect(actions.map((action) => action.id)).toEqual([...ids]);
    actions[0].onPress();
    expect(downloads.chapterAction).toHaveBeenCalledWith(
      chapter,
      ids[0] === "download" ? "download" : ids[0] === "cancel" ? "cancelDownload" : "removeDownload",
    );
  });
});

// Source contract: a title opened from Browse (SourceMangaScreen) gives
// Android the same Download button and sheet as one opened from the Library
// (MangaDetailScreen). Android renders without the design-explore bar menus.
const read = (relative: string) => readFileSync(path.join(import.meta.dir, relative), "utf8");

describe("Android title pages have a Download button", () => {
  test.each(["../../screens/SourceMangaScreen.tsx", "../../screens/MangaDetailScreen.tsx"])(
    "%s renders the download sheet off the explore path",
    (screen) => {
      const source = read(screen);
      expect(source).toMatch(/\{!(?:mobileDesignExploreFlag|booksHero) \? \(\s*<MobileMangaDownloadSheet\b/);
    },
  );

  test("the Browse title page's Android bar opens the sheet for the whole title", () => {
    const source = read("../../screens/SourceMangaScreen.tsx");
    const androidBar = source.slice(
      source.indexOf("const nativeMenuToolbar = !mobileDesignExploreFlag ? ("),
      source.indexOf(") : selectedChapterIds ? ("),
    );
    expect(androidBar).toContain("downloads.manga ? (");
    expect(androidBar).toContain("label: strings.downloads.menu");
    expect(androidBar).toContain("onPress: () => setDownloadSheet({ chapter: null })");
  });
});

// A chapter cell without `onLongPress` lets the press fall through to
// `onPress` (the reader), so every Android chapter row needs the sheet.
describe("Android chapter rows open the download sheet on a long press", () => {
  test.each(["../../screens/SourceMangaScreen.tsx", "../../screens/MangaDetailScreen.tsx"])("%s", (screen) => {
    const source = read(screen);
    const row = source.slice(source.indexOf("const renderChapterRow = useCallback("));
    const props = row.slice(row.indexOf("<MobileMangaChapterRow"), row.indexOf("/>"));
    expect(props).toContain("downloadManga={downloads.manga}");
    expect(props).toContain("onLongPressChapter={downloads.manga ? openChapterDownloadSheet : undefined}");
  });
});
