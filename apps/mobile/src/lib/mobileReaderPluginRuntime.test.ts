import { describe, expect, test } from "bun:test";
import type { InstalledSource, LocalSourceLink } from "@/data/schema";
import {
  getMobileDualReadCandidateSources,
  getMobileDualReadSourcePresentation,
  pickDefaultMobileDualReadSecondary,
} from "./mobileReaderPluginRuntime";

function source(overrides: Partial<LocalSourceLink>): LocalSourceLink {
  return {
    id: overrides.id ?? "source-a",
    libraryItemId: "item-1",
    registryId: overrides.registryId ?? "registry",
    sourceId: overrides.sourceId ?? "source",
    sourceMangaId: overrides.sourceMangaId ?? "manga",
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function installedSource(overrides: Partial<InstalledSource> = {}): InstalledSource {
  return {
    id: "aidoku-community:registry-id",
    registryId: "aidoku-community",
    sourceId: "manifest.id",
    version: 1,
    ...overrides,
  };
}

describe("mobile reader plugin runtime", () => {
  test("filters same-source duplicate links from dual-read candidates", () => {
    const selected = source({
      id: "a",
      registryId: "aidoku",
      sourceId: "alpha",
      sourceMangaId: "primary",
    });
    const sameSource = source({
      id: "a-duplicate",
      registryId: "aidoku",
      sourceId: "alpha",
      sourceMangaId: "alternate-title",
    });
    const alternate = source({
      id: "b",
      registryId: "aidoku",
      sourceId: "beta",
      sourceMangaId: "secondary",
    });

    expect(
      getMobileDualReadCandidateSources(
        [selected, sameSource, alternate],
        selected,
      ).map((item) => item.id),
    ).toEqual(["b"]);
  });


  test("filters registry and runtime aliases from dual-read candidates", () => {
    const selected = source({
      id: "selected",
      registryId: "aidoku-community",
      sourceId: "manifest.id",
      sourceMangaId: "primary",
    });
    const sameRuntime = source({
      id: "same-runtime",
      registryId: "aidoku-community",
      sourceId: "registry-id",
      sourceMangaId: "alternate-title",
    });
    const alternate = source({
      id: "alternate",
      registryId: "aidoku-community",
      sourceId: "other-source",
      sourceMangaId: "secondary",
    });

    expect(
      getMobileDualReadCandidateSources(
        [selected, sameRuntime, alternate],
        selected,
        [installedSource()],
      ).map((item) => item.id),
    ).toEqual(["alternate"]);
  });


  test("drops a disabled install from the dual-read candidate picker", () => {
    const selected = source({
      id: "selected",
      registryId: "aidoku-community",
      sourceId: "alpha",
      sourceMangaId: "primary",
    });
    const off = source({
      id: "off",
      registryId: "aidoku-community",
      sourceId: "beta",
      sourceMangaId: "secondary",
    });
    const alternate = source({
      id: "alternate",
      registryId: "aidoku-community",
      sourceId: "gamma",
      sourceMangaId: "tertiary",
    });
    const installed = [
      installedSource({
        id: "aidoku-community:beta",
        sourceId: "beta",
        disabled: true,
      }),
      installedSource({ id: "aidoku-community:gamma", sourceId: "gamma" }),
    ];

    expect(
      getMobileDualReadCandidateSources(
        [selected, off, alternate],
        selected,
        installed,
      ).map((item) => item.id),
    ).toEqual(["alternate"]);

    // With no install list the caller cannot tell, so links stay in place.
    expect(
      getMobileDualReadCandidateSources([selected, off, alternate], selected).map(
        (item) => item.id,
      ),
    ).toEqual(["off", "alternate"]);
  });

  test("getMobileDualReadSourcePresentation derives name/icon/language from the matching installed source", () => {
    const link = source({ id: "a", registryId: "aidoku-community", sourceId: "src-a" });
    const installed = installedSource({
      id: "aidoku-community:src-a",
      registryId: "aidoku-community",
      sourceId: "src-a",
      name: "Source A",
      icon: "data:image/png;base64,AAA",
      languages: ["ja"],
    });

    expect(getMobileDualReadSourcePresentation(link, [installed])).toEqual({
      name: "Source A",
      icon: "data:image/png;base64,AAA",
      language: "ja",
    });
  });

  test("getMobileDualReadSourcePresentation returns sparse presentation when no installed source matches", () => {
    const link = source({ id: "a" });
    expect(getMobileDualReadSourcePresentation(link, [])).toEqual({});
  });

  test("pickDefaultMobileDualReadSecondary prefers a candidate whose language differs from the primary", () => {
    const primary = source({ id: "primary", registryId: "aidoku-community", sourceId: "src-p" });
    const sameLang = source({ id: "same-lang", registryId: "aidoku-community", sourceId: "src-s" });
    const diffLang = source({ id: "diff-lang", registryId: "aidoku-community", sourceId: "src-d" });
    const installed: InstalledSource[] = [
      installedSource({ id: "aidoku-community:src-p", sourceId: "src-p", languages: ["ja"] }),
      installedSource({ id: "aidoku-community:src-s", sourceId: "src-s", languages: ["ja"] }),
      installedSource({ id: "aidoku-community:src-d", sourceId: "src-d", languages: ["en"] }),
    ];

    const picked = pickDefaultMobileDualReadSecondary(primary, [sameLang, diffLang], installed);
    expect(picked?.id).toBe("diff-lang");
  });

  test("pickDefaultMobileDualReadSecondary falls back to the first candidate when all share the primary language", () => {
    const primary = source({ id: "primary", registryId: "aidoku-community", sourceId: "src-p" });
    const candidateA = source({ id: "a", registryId: "aidoku-community", sourceId: "src-a" });
    const candidateB = source({ id: "b", registryId: "aidoku-community", sourceId: "src-b" });
    const installed: InstalledSource[] = [
      installedSource({ id: "aidoku-community:src-p", sourceId: "src-p", languages: ["ja"] }),
      installedSource({ id: "aidoku-community:src-a", sourceId: "src-a", languages: ["ja"] }),
      installedSource({ id: "aidoku-community:src-b", sourceId: "src-b", languages: ["ja"] }),
    ];

    const picked = pickDefaultMobileDualReadSecondary(primary, [candidateA, candidateB], installed);
    expect(picked?.id).toBe("a");
  });

  test("pickDefaultMobileDualReadSecondary returns null without a primary or candidates", () => {
    expect(pickDefaultMobileDualReadSecondary(null, [source({ id: "a" })], [])).toBeNull();
    expect(
      pickDefaultMobileDualReadSecondary(source({ id: "primary" }), [], []),
    ).toBeNull();
  });
});
