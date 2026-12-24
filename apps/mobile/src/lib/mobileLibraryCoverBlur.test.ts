import { describe, expect, test } from "bun:test";
import type { InstalledSource, LibraryEntry, LocalSourceLink } from "@/data/schema";
import { getMobileLibraryCoverBlur } from "./mobileLibraryCoverBlur";

const installed = (sourceId: string, contentRating?: number): InstalledSource => ({
  id: `aidoku:${sourceId}`,
  registryId: "aidoku",
  sourceId,
  version: 1,
  ...(contentRating === undefined ? {} : { contentRating }),
});

const link = (sourceId: string): LocalSourceLink => ({
  id: `item|aidoku|${sourceId}`,
  libraryItemId: "item",
  registryId: "aidoku",
  sourceId,
  sourceMangaId: "m",
  createdAt: 0,
  updatedAt: 0,
});

const entry = (...sourceIds: string[]): LibraryEntry => ({
  item: {
    libraryItemId: "item",
    metadata: { title: "Title" },
    inLibrary: true,
    createdAt: 0,
    updatedAt: 0,
  },
  sources: sourceIds.map(link),
});

const sources = [installed("en.safe", 0), installed("en.mixed", 1), installed("en.explicit", 2)];

describe("getMobileLibraryCoverBlur", () => {
  test("a title on an explicit source is blurred with the setting on", () => {
    expect(
      getMobileLibraryCoverBlur(entry("en.safe", "en.explicit"), sources, { blurNsfwCovers: true, choices: {} }),
    ).toEqual({ blurred: true, blurredBySetting: true });
    expect(
      getMobileLibraryCoverBlur(entry("en.explicit"), sources, { blurNsfwCovers: false, choices: {} }),
    ).toEqual({ blurred: false, blurredBySetting: false });
  });

  test("suggestive and uninstalled sources do not blur", () => {
    expect(
      getMobileLibraryCoverBlur(entry("en.mixed", "en.gone"), sources, { blurNsfwCovers: true, choices: {} }),
    ).toEqual({ blurred: false, blurredBySetting: false });
  });

  test("the title's own choice wins", () => {
    expect(
      getMobileLibraryCoverBlur(entry("en.safe"), sources, { blurNsfwCovers: true, choices: { item: true } }),
    ).toEqual({ blurred: true, blurredBySetting: false });
    expect(
      getMobileLibraryCoverBlur(entry("en.explicit"), sources, { blurNsfwCovers: true, choices: { item: false } }),
    ).toEqual({ blurred: false, blurredBySetting: true });
  });

  test("with the setting off, a title chosen for blurring shows its cover", () => {
    expect(
      getMobileLibraryCoverBlur(entry("en.safe"), sources, { blurNsfwCovers: false, choices: { item: true } }),
    ).toEqual({ blurred: false, blurredBySetting: false });
  });
});
