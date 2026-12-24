import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  makeChapterProgressId,
  makeSourceLinkId,
  type InstalledSource,
  type LocalChapterProgress,
  type LocalLibraryItem,
  type LocalSourceLink,
} from "@/data/schema";
import { parseAidokuBackup } from "./backup";
import {
  aidokuImportPlanHasChanges,
  planAidokuBackupImport,
  type AidokuImportOptions,
  type AidokuImportState,
} from "./importPlan";

const backup = parseAidokuBackup(
  new Uint8Array(readFileSync(join(import.meta.dir, "fixtures", "aidoku-backup.aib"))),
);
const NOW = Date.parse("2025-06-01T00:00:00Z");
const MANGADEX: InstalledSource = {
  id: "aidoku-community:en.mangadex",
  registryId: "aidoku-community",
  sourceId: "en.mangadex",
  name: "MangaDex",
  version: 1,
};
const mdLink = (mangaId: string) => makeSourceLinkId("aidoku-community", "en.mangadex", mangaId);
const mdProgress = (mangaId: string, chapterId: string) =>
  makeChapterProgressId("aidoku-community", "en.mangadex", mangaId, chapterId);

function state(overrides: Partial<AidokuImportState> = {}): AidokuImportState {
  return {
    installedSources: [MANGADEX],
    catalog: [{ id: "zh.copymanga", registryId: "nemu-zh" }],
    newDirectories: [
      {
        id: "lists-example",
        name: "Example Lists",
        url: "https://lists.example.test/index.min.json",
        sources: [{ id: "ja.rawkuma", registryId: "lists-example" }],
      },
    ],
    libraryItems: [],
    sourceLinks: [],
    collections: [],
    collectionItems: [],
    chapterProgress: [],
    ...overrides,
  };
}

function options(overrides: Partial<AidokuImportOptions> = {}): AidokuImportOptions {
  let next = 0;
  return {
    addDirectories: true,
    now: NOW,
    newCollectionId: () => `collection-${(next += 1)}`,
    ...overrides,
  };
}

describe("planAidokuBackupImport", () => {
  test("maps the library, categories and history onto nemu rows", () => {
    const plan = planAidokuBackupImport(backup, state(), options());

    expect(plan.library.map(({ link }) => link.id)).toEqual([
      mdLink("md-1"),
      mdLink("md-2"),
      makeSourceLinkId("nemu-zh", "zh.copymanga", "cm-1"),
      makeSourceLinkId("lists-example", "ja.rawkuma", "rk-1"),
    ]);
    const [frieren] = plan.library;
    expect(frieren?.item).toEqual({
      libraryItemId: `source:${mdLink("md-1")}`,
      metadata: {
        title: "Frieren",
        cover: "https://example.test/md-1.jpg",
        authors: ["Kanehito Yamada", "Tsukasa Abe"],
        description: "After the journey.",
        tags: ["Fantasy", "Adventure"],
        status: 1,
        url: "https://mangadex.org/title/md-1",
      },
      inLibrary: true,
      sourceOrder: [mdLink("md-1")],
      createdAt: Date.parse("2024-06-01T00:00:00Z"),
      updatedAt: NOW,
    });
    // The newest chapter (Aidoku's top row) is already acknowledged.
    expect(frieren?.link).toMatchObject({
      libraryItemId: `source:${mdLink("md-1")}`,
      registryId: "aidoku-community",
      sourceId: "en.mangadex",
      sourceMangaId: "md-1",
      latestChapter: { id: "c3", title: "Extra", chapterNumber: 2.5, lang: "en" },
      latestChapterSortKey: "2.5",
      updateAckChapter: { id: "c3" },
      createdAt: Date.parse("2024-06-01T00:00:00Z"),
      updatedAt: NOW,
    });
    // Unknown status (0) is left out; one person as author and artist once.
    expect(plan.library[1]?.item.metadata).toEqual({ title: "Dungeon Meshi", authors: ["Ryoko Kui"], status: 2 });

    expect(plan.titlesNotInstalled).toBe(2);
    expect(plan.libraryExisting).toBe(0);
    expect(plan.skippedTitles).toBe(1);
    expect(plan.skippedChapters).toBe(1);
    expect(plan.missingSources).toEqual([{ sourceId: "en.gone", titles: 1, chapters: 1 }]);
    expect(plan.directoriesToAdd).toEqual(["lists-example"]);

    expect(plan.collectionsToCreate.map((collection) => collection.name)).toEqual([
      "Reading",
      "Favorites",
      "Empty Shelf",
      "中文",
    ]);
    expect(plan.collectionAdditions).toEqual([
      { collectionId: "collection-1", libraryItemIds: [`source:${mdLink("md-1")}`] },
      {
        collectionId: "collection-2",
        libraryItemIds: [`source:${mdLink("md-1")}`, `source:${mdLink("md-2")}`],
      },
      {
        collectionId: "collection-4",
        libraryItemIds: [`source:${makeSourceLinkId("nemu-zh", "zh.copymanga", "cm-1")}`],
      },
    ]);

    // Oldest read first; pages from 0; a finish sits on the last page.
    expect(plan.chapterProgress).toEqual([
      {
        id: mdProgress("md-3", "c9"),
        registryId: "aidoku-community",
        sourceId: "en.mangadex",
        sourceMangaId: "md-3",
        sourceChapterId: "c9",
        progress: 0,
        total: 0,
        completed: true,
        lastReadAt: Date.parse("2024-12-01T08:00:00Z"),
        updatedAt: Date.parse("2024-12-01T08:00:00Z") + 1,
      },
      {
        id: mdProgress("md-1", "c1"),
        registryId: "aidoku-community",
        sourceId: "en.mangadex",
        sourceMangaId: "md-1",
        sourceChapterId: "c1",
        libraryItemId: `source:${mdLink("md-1")}`,
        progress: 19,
        total: 20,
        completed: true,
        lastReadAt: Date.parse("2025-01-01T12:00:00Z"),
        chapterNumber: 1,
        volumeNumber: 1,
        chapterTitle: "Departure",
        updatedAt: Date.parse("2025-01-01T12:00:00Z") + 1,
      },
      {
        id: mdProgress("md-1", "c2"),
        registryId: "aidoku-community",
        sourceId: "en.mangadex",
        sourceMangaId: "md-1",
        sourceChapterId: "c2",
        libraryItemId: `source:${mdLink("md-1")}`,
        progress: 4,
        total: 18,
        completed: false,
        lastReadAt: Date.parse("2025-01-02T10:00:00Z"),
        chapterNumber: 2,
        updatedAt: Date.parse("2025-01-02T10:00:00Z") + 1,
      },
    ]);
    expect(aidokuImportPlanHasChanges(plan)).toBe(true);
  });

  test("without the backup's source lists, their titles are skipped", () => {
    const plan = planAidokuBackupImport(backup, state(), options({ addDirectories: false }));
    expect(plan.library).toHaveLength(3);
    expect(plan.directoriesToAdd).toEqual([]);
    expect(plan.missingSources).toEqual([
      { sourceId: "en.gone", titles: 1, chapters: 1 },
      { sourceId: "ja.rawkuma", titles: 1, chapters: 0 },
    ]);
  });

  test("links to an installed source under its registry id when the package id differs", () => {
    const aliased: InstalledSource = {
      id: "aidoku-community:mangadex",
      registryId: "aidoku-community",
      sourceId: "en.mangadex",
      version: 1,
    };
    const plan = planAidokuBackupImport(backup, state({ installedSources: [aliased] }), options());
    expect(plan.library[0]?.link).toMatchObject({ registryId: "aidoku-community", sourceId: "mangadex" });
    expect(plan.chapterProgress[0]?.id).toBe(
      makeChapterProgressId("aidoku-community", "mangadex", "md-3", "c9"),
    );
  });

  test("leaves titles, memberships and newer reading nemu already has", () => {
    const md2Link: LocalSourceLink = {
      id: mdLink("md-2"),
      libraryItemId: "item-md-2",
      registryId: "aidoku-community",
      sourceId: "en.mangadex",
      sourceMangaId: "md-2",
      createdAt: 1,
      updatedAt: 1,
    };
    const md2Item: LocalLibraryItem = {
      libraryItemId: "item-md-2",
      metadata: { title: "ダンジョン飯 (nemu)" },
      inLibrary: true,
      createdAt: 1,
      updatedAt: 1,
    };
    const progress = (chapterId: string, fields: Partial<LocalChapterProgress>): LocalChapterProgress => ({
      id: mdProgress("md-1", chapterId),
      registryId: "aidoku-community",
      sourceId: "en.mangadex",
      sourceMangaId: "md-1",
      sourceChapterId: chapterId,
      progress: 2,
      total: 18,
      completed: false,
      lastReadAt: 0,
      updatedAt: 0,
      ...fields,
    });
    const plan = planAidokuBackupImport(
      backup,
      state({
        libraryItems: [md2Item],
        sourceLinks: [md2Link],
        // Matched by name, whatever the case.
        collections: [{ collectionId: "mine", name: " favorites ", createdAt: 1, updatedAt: 1 }],
        collectionItems: [{ collectionId: "mine", libraryItemId: "item-md-2", addedAt: 1, updatedAt: 1 }],
        chapterProgress: [
          // Read in nemu after Aidoku's read.
          progress("c2", { lastReadAt: Date.parse("2025-03-01T00:00:00Z"), updatedAt: Date.parse("2025-03-01T00:00:00Z") }),
          // Marked unread in nemu after Aidoku's read.
          progress("c1", { progress: 0, resetAt: Date.parse("2025-02-01T00:00:00Z"), updatedAt: Date.parse("2025-02-01T00:00:00Z") }),
        ],
      }),
      options(),
    );

    expect(plan.library.map(({ link }) => link.sourceMangaId)).toEqual(["md-1", "cm-1", "rk-1"]);
    expect(plan.libraryExisting).toBe(1);
    expect(plan.collectionsMatched).toBe(1);
    expect(plan.collectionsToCreate.map((collection) => collection.name)).toEqual([
      "Reading",
      "Empty Shelf",
      "中文",
    ]);
    // md-2 is already in "favorites"; md-1 is added to it.
    expect(plan.collectionAdditions).toContainEqual({
      collectionId: "mine",
      libraryItemIds: [`source:${mdLink("md-1")}`],
    });
    expect(plan.chapterProgress.map((row) => row.sourceChapterId)).toEqual(["c9"]);
    expect(plan.chapterProgressExisting).toBe(2);
  });

  test("brings back a removed title under its old ids", () => {
    const link: LocalSourceLink = {
      id: mdLink("md-1"),
      libraryItemId: "old-item",
      registryId: "aidoku-community",
      sourceId: "en.mangadex",
      sourceMangaId: "md-1",
      createdAt: 5,
      updatedAt: 6,
      removed: true,
    };
    const item: LocalLibraryItem = {
      libraryItemId: "old-item",
      metadata: { title: "Frieren (edited)" },
      inLibrary: false,
      sourceOrder: [mdLink("md-1")],
      createdAt: 5,
      updatedAt: 6,
    };
    const plan = planAidokuBackupImport(
      backup,
      state({ libraryItems: [item], sourceLinks: [link] }),
      options(),
    );
    expect(plan.library[0]).toEqual({
      item: { ...item, inLibrary: true, updatedAt: NOW },
      link: { ...link, removed: undefined, updatedAt: NOW } as LocalSourceLink,
    });
    expect("removed" in plan.library[0]!.link).toBe(false);
    expect(plan.chapterProgress.find((row) => row.sourceMangaId === "md-1")?.libraryItemId).toBe("old-item");
  });

  test("keeps a title nemu links to a source it no longer has", () => {
    const link: LocalSourceLink = {
      id: makeSourceLinkId("old-registry", "en.gone", "g-1"),
      libraryItemId: "gone-item",
      registryId: "old-registry",
      sourceId: "en.gone",
      sourceMangaId: "g-1",
      createdAt: 1,
      updatedAt: 1,
    };
    const plan = planAidokuBackupImport(
      backup,
      state({
        libraryItems: [{ libraryItemId: "gone-item", metadata: { title: "Gone" }, inLibrary: true, createdAt: 1, updatedAt: 1 }],
        sourceLinks: [link],
      }),
      options(),
    );
    expect(plan.missingSources).toEqual([]);
    expect(plan.libraryExisting).toBe(1);
    expect(plan.chapterProgress.map((row) => row.id)).toContain(
      makeChapterProgressId("old-registry", "en.gone", "g-1", "g-c1"),
    );
  });

  test("collapses repeated history rows and ignores unreadable dates", () => {
    const plan = planAidokuBackupImport(
      {
        ...backup,
        library: [],
        categories: [],
        history: [
          { sourceId: "en.mangadex", mangaId: "m", chapterId: "c", dateRead: 2_000, progress: 9, total: 10, completed: false },
          { sourceId: "en.mangadex", mangaId: "m", chapterId: "c", dateRead: 3_000, progress: 2, total: 10, completed: false },
          // Aidoku's `Date.distantPast` for a history row with no date.
          { sourceId: "en.mangadex", mangaId: "m", chapterId: "d", dateRead: -62_135_769_600_000, progress: 3, completed: false },
          { sourceId: "en.mangadex", mangaId: "m", chapterId: "e", dateRead: NOW + 60_000, completed: false },
        ],
      },
      state(),
      options(),
    );
    expect(plan.chapterProgress.map(({ sourceChapterId, progress, total, lastReadAt, updatedAt }) => ({
      sourceChapterId,
      progress,
      total,
      lastReadAt,
      updatedAt,
    }))).toEqual([
      { sourceChapterId: "d", progress: 2, total: 0, lastReadAt: 0, updatedAt: 1 },
      { sourceChapterId: "c", progress: 8, total: 10, lastReadAt: 3_000, updatedAt: 3_001 },
    ]);
  });
});
