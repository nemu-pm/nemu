import { describe, expect, test } from "bun:test";
import type { InstalledSource } from "@/data/schema";
import type { MobileRegistrySource } from "@/sources/aidokuRegistry";
import {
  hasMobileExplicitSources,
  buildMobileSourceQuickActions,
  canStartMobileSourceInstall,
  filterEnabledMobileInstalledSources,
  filterMobileAvailableSources,
  findMobileInstalledSourceForRegistrySource,
  getMobileAvailableSourceLanguageOptions,
  getMobileInstalledSourceRegistryDisplayName,
  getMobileSourceInstallHandoff,
  getMobileSourceQuickActionHandoff,
  getMobileSourceInstallResultAction,
  getMobileSourceWarningAccessibilityLabel,
  getMobileSourceWarningMessages,
  resolveMobileSourceHomepageUrl,
  groupMobileSourcesByLanguage,
  isMobileUnsupportedInstalledSource,
  mergeMobileInstalledSourceRegistryMetadata,
  shouldRenderMobileBrowseSkeleton,
  shouldReopenMobileAddSourceSheetAfterInstall,
  type MobileBrowseLanguageSource,
  type MobileBrowseSource,
} from "./mobileBrowseSources";
import { buildMobileInstalledSourceKeySet } from "./mobileInstalledSourceKeys";

function source(
  id: string,
  overrides: Partial<MobileBrowseSource> = {},
): MobileBrowseSource {
  return {
    id,
    name: id,
    registryName: "Community",
    languages: ["en"],
    ...overrides,
  };
}

function installedSource(
  id: string,
  overrides: Partial<InstalledSource> = {},
): InstalledSource {
  return {
    id,
    registryId: "aidoku-community",
    version: 1,
    ...overrides,
  };
}

function registrySource(
  id: string,
  overrides: Partial<MobileRegistrySource> = {},
): MobileRegistrySource {
  return {
    id,
    registryId: "aidoku-community",
    registryName: "Community",
    name: id,
    version: 1,
    ...overrides,
  };
}

const warningCopy = {
  warningAuthentication: "Requires login.",
  warningCloudflare: "Uses Cloudflare.",
  warningTitle: "Notice",
};

describe("mobile browse source filtering", () => {
  test("filters search text against source metadata", () => {
    const sources = [
      source("one", { name: "Blue Reader", languages: ["en"] }),
      source("two", { name: "Red Reader", registryName: "Blue Registry" }),
      source("three", { name: "Green Reader", languages: ["ja"] }),
    ];

    expect(
      filterMobileAvailableSources(sources, {
        query: "blue",
        showAdult: true,
        appLanguage: "en",
      }).map((item) => item.id),
    ).toEqual(["one", "two"]);
    expect(
      filterMobileAvailableSources(sources, {
        query: "ja",
        showAdult: true,
        appLanguage: "en",
      }).map((item) => item.id),
    ).toEqual(["three"]);
  });

  test("keeps adult sources hidden until explicitly shown", () => {
    const sources = [
      source("safe", { contentRating: 1 }),
      source("adult", { contentRating: 2 }),
    ];

    expect(
      filterMobileAvailableSources(sources, {
        query: "",
        showAdult: false,
        appLanguage: "en",
      }).map((item) => item.id),
    ).toEqual(["safe"]);
    expect(
      filterMobileAvailableSources(sources, {
        query: "",
        showAdult: true,
        appLanguage: "en",
      }).map((item) => item.id),
    ).toEqual(["safe", "adult"]);
  });

  test("sorts by language priority without capping large registries", () => {
    const sources = Array.from({ length: 100 }, (_, index) =>
      source(`source-${index + 1}`, {
        languages: index === 99 ? ["ja"] : ["fr"],
      }),
    );

    const filtered = filterMobileAvailableSources(sources, {
      query: "",
      showAdult: true,
      appLanguage: "en",
    });

    expect(filtered).toHaveLength(100);
    expect(filtered[0]?.id).toBe("source-100");
    expect(filtered.at(-1)?.id).toBe("source-99");
  });

  test("filters by selected raw source languages", () => {
    const sources = [
      source("english", { languages: ["en"] }),
      source("japanese", { languages: ["ja"] }),
      source("mixed", { languages: ["en", "ja"] }),
      source("unknown", { languages: [] }),
    ];

    expect(
      filterMobileAvailableSources(sources, {
        query: "",
        selectedLanguages: new Set(["ja"]),
        showAdult: true,
        appLanguage: "en",
      }).map((item) => item.id),
    ).toEqual(["japanese", "mixed"]);
    expect(
      filterMobileAvailableSources(sources, {
        query: "",
        selectedLanguages: new Set(["other"]),
        showAdult: true,
        appLanguage: "en",
      }).map((item) => item.id),
    ).toEqual(["unknown"]);
  });

  test("builds language filter options from registry sources", () => {
    const sources = [
      source("french", { languages: ["fr"] }),
      source("unknown", { languages: [] }),
      source("japanese", { languages: ["ja"] }),
      source("english", { languages: ["en"] }),
    ];

    expect(getMobileAvailableSourceLanguageOptions(sources, "zh")).toEqual([
      "ja",
      "en",
      "fr",
      "other",
    ]);
  });

  test("lists chinese variants directly under chinese, not after the tail", () => {
    const sources = [
      source("vietnamese", { languages: ["vi"] }),
      source("traditional", { languages: ["zh-Hant"] }),
      source("brazilian", { languages: ["pt-BR"] }),
      source("simplified", { languages: ["zh-hans"] }),
      source("portuguese", { languages: ["pt"] }),
      source("taiwanese", { languages: ["zh-TW"] }),
      source("chinese", { languages: ["zh"] }),
      source("latam", { languages: ["es-419"] }),
      source("spanish", { languages: ["es"] }),
      source("japanese", { languages: ["ja"] }),
    ];

    expect(getMobileAvailableSourceLanguageOptions(sources, "zh")).toEqual([
      "ja",
      "zh",
      "zh-hans",
      "zh-hant",
      "zh-tw",
      "es",
      "es-419",
      "pt",
      "pt-br",
      "vi",
    ]);
  });

  test("collapses the registry All bucket onto multi in the option list", () => {
    const sources = [
      source("everything", { languages: ["All"] }),
      source("japanese", { languages: ["ja"] }),
      source("chinese", { languages: ["zh"] }),
    ];

    expect(getMobileAvailableSourceLanguageOptions(sources, "en")).toEqual([
      "ja",
      "zh",
      "multi",
    ]);
  });

  test("matches an All source when the multi option is selected", () => {
    const sources = [
      source("everything", { languages: ["All"] }),
      source("japanese", { languages: ["ja"] }),
    ];

    expect(
      filterMobileAvailableSources(sources, {
        query: "",
        selectedLanguages: ["multi"],
        showAdult: true,
        appLanguage: "en",
      }).map((entry) => entry.id),
    ).toEqual(["everything"]);
  });

  test("groups filtered sources by language priority and source name", () => {
    const sources = [
      source("french-z", { name: "Zed", languages: ["fr"] }),
      source("japanese-b", { name: "Bento", languages: ["ja"] }),
      source("english", { name: "Atlas", languages: ["en"] }),
      source("japanese-a", { name: "Akari", languages: ["ja"] }),
      source("mixed", { name: "Mix", languages: ["en", "ja"] }),
      source("unknown", { name: "Other", languages: [] }),
    ];

    const sections = groupMobileSourcesByLanguage(sources, "zh", {
      sortSourcesByName: true,
    });

    expect(sections.map((section) => section.label)).toEqual([
      "ja",
      "en",
      "multi",
      "fr",
      "other",
    ]);
    expect(sections[0]?.sources.map((item) => item.id)).toEqual([
      "japanese-a",
      "japanese-b",
    ]);
  });

  test("groups installed source card models without registry metadata", () => {
    const sources: MobileBrowseLanguageSource[] = [
      { id: "en-b", name: "Beta", languages: ["en"] },
      { id: "ja", name: "Akari", languages: ["ja"] },
      { id: "en-a", name: "Atlas", languages: ["en"] },
    ];

    const sections = groupMobileSourcesByLanguage(sources, "en");

    expect(sections.map((section) => section.label)).toEqual(["ja", "en"]);
    expect(sections[1]?.sources.map((item) => item.id)).toEqual(["en-b", "en-a"]);
  });

  test("builds installed keys for current and older bare source records", () => {
    const keys = buildMobileInstalledSourceKeySet([
      installedSource("aidoku-community:en.current", { sourceId: "en.current" }),
      installedSource("en.legacy", { sourceId: "en.legacy" }),
      installedSource("aidoku-community:registry-id", { sourceId: "manifest.id" }),
    ]);

    expect(keys.has("aidoku-community:en.current")).toBe(true);
    expect(keys.has("en.legacy")).toBe(true);
    expect(keys.has("aidoku-community:en.legacy")).toBe(true);
    expect(keys.has("aidoku-community:registry-id")).toBe(true);
    expect(keys.has("aidoku-community:manifest.id")).toBe(true);
  });

  test("finds installed source records by registry aliases", () => {
    const current = installedSource("aidoku-community:en.current", {
      sourceId: "en.current",
    });
    const bare = installedSource("en.legacy", {
      sourceId: "manifest.id",
    });
    const registryAlias = installedSource("aidoku-community:registry-id", {
      sourceId: "manifest.id",
    });
    const sources = [current, bare, registryAlias];

    expect(
      findMobileInstalledSourceForRegistrySource(
        sources,
        registrySource("en.current"),
      ),
    ).toBe(current);
    expect(
      findMobileInstalledSourceForRegistrySource(
        sources,
        registrySource("en.legacy"),
      ),
    ).toBe(bare);
    expect(
      findMobileInstalledSourceForRegistrySource(
        sources,
        registrySource("registry-id"),
      ),
    ).toBe(registryAlias);
    expect(
      findMobileInstalledSourceForRegistrySource(
        sources,
        registrySource("missing"),
      ),
    ).toBeNull();
  });

  test("resolves installed display names by registry aliases", () => {
    const bare = installedSource("en.legacy", {
      name: "Installed Legacy",
      sourceId: "manifest.id",
    });
    const registryAlias = installedSource("aidoku-community:registry-id", {
      name: "Installed Registry Alias",
      sourceId: "manifest.id",
    });
    const sources = [bare, registryAlias];

    expect(
      getMobileInstalledSourceRegistryDisplayName(
        sources,
        registrySource("en.legacy", { name: "Registry Legacy" }),
      ),
    ).toBe("Installed Legacy");
    expect(
      getMobileInstalledSourceRegistryDisplayName(
        sources,
        registrySource("registry-id", { name: "Registry Alias" }),
      ),
    ).toBe("Installed Registry Alias");
    expect(
      getMobileInstalledSourceRegistryDisplayName(
        sources,
        registrySource("missing", { name: "Registry Missing" }),
      ),
    ).toBe("Registry Missing");
  });

  test("enriches installed source presentation from registry metadata", () => {
    const installed = installedSource("en.legacy", {
      name: "Old name",
      icon: "old.png",
      languages: ["en"],
      packageMetadata: {
        sourceId: "en.legacy",
        name: "Old package",
        version: 4,
        languages: ["en"],
        listings: [],
        filters: [],
        settings: [],
        hasWasm: true,
      },
      version: 4,
    });

    const [merged] = mergeMobileInstalledSourceRegistryMetadata(
      [installed],
      [
        registrySource("en.legacy", {
          name: "Fresh Registry Name",
          icon: "fresh.png",
          languages: ["ja"],
          contentRating: 1,
          contentLicense: "CC-BY-4.0",
          hasCloudflare: true,
          downloadUrl: "https://example.test/fresh.aix",
          version: 9,
        }),
      ],
    );

    expect(merged).toMatchObject({
      id: "en.legacy",
      contentLicense: "CC-BY-4.0",
      registryId: "aidoku-community",
      sourceId: "en.legacy",
      name: "Fresh Registry Name",
      icon: "fresh.png",
      languages: ["ja"],
      contentRating: 1,
      hasCloudflare: true,
      downloadUrl: "https://example.test/fresh.aix",
      version: 4,
      packageMetadata: installed.packageMetadata,
    });
  });

  test("matches registry metadata by installed id when package source id differs", () => {
    const installed = installedSource("aidoku-community:registry-id", {
      sourceId: "manifest.id",
      name: "Manifest name",
      version: 4,
    });

    const [merged] = mergeMobileInstalledSourceRegistryMetadata(
      [installed],
      [
        registrySource("registry-id", {
          name: "Registry Name",
          icon: "registry.png",
          languages: ["ja"],
          downloadUrl: "https://example.test/registry.aix",
        }),
      ],
    );

    expect(merged).toMatchObject({
      id: "aidoku-community:registry-id",
      registryId: "aidoku-community",
      sourceId: "manifest.id",
      name: "Registry Name",
      icon: "registry.png",
      languages: ["ja"],
      downloadUrl: "https://example.test/registry.aix",
    });
  });

  test("preserves registry source kind during metadata refresh", () => {
    const installed = installedSource("tachiyomi-community:en.example", {
      registryId: "tachiyomi-community",
      sourceId: "en.example",
      name: "Old name",
      version: 1,
    });

    const [merged] = mergeMobileInstalledSourceRegistryMetadata(
      [installed],
      [
        registrySource("en.example", {
          registryId: "tachiyomi-community",
          sourceKind: "tachiyomi",
          name: "Fresh name",
        }),
      ],
    );

    expect(merged).toMatchObject({
      id: "tachiyomi-community:en.example",
      registryId: "tachiyomi-community",
      sourceKind: "tachiyomi",
      sourceId: "en.example",
      name: "Fresh name",
    });
  });

  test("fills missing installed package metadata from registry metadata", () => {
    const installed = installedSource("tachiyomi-local:example-extension", {
      registryId: "tachiyomi-local",
      sourceKind: "tachiyomi",
      sourceId: "example-extension",
      name: "Old name",
      version: 1,
    });
    const packageMetadata = {
      sourceId: "example-extension",
      name: "Example Extension",
      version: 1,
      listings: [{ id: "popular", name: "Popular" }],
      filters: [],
      settings: [
        {
          key: "__selected_source_id__",
          title: "Source",
          type: "select",
          values: ["en.example", "ja.example"],
          titles: ["Example (en)", "Example JA (ja)"],
          default: "en.example",
          refreshes: ["content", "listings", "filters"],
        },
      ],
      hasWasm: false,
    } satisfies NonNullable<MobileRegistrySource["packageMetadata"]>;

    const [merged] = mergeMobileInstalledSourceRegistryMetadata(
      [installed],
      [
        registrySource("example-extension", {
          registryId: "tachiyomi-local",
          sourceKind: "tachiyomi",
          name: "Fresh name",
          packageMetadata,
        }),
      ],
    );

    expect(merged).toMatchObject({
      id: "tachiyomi-local:example-extension",
      name: "Fresh name",
      packageMetadata,
    });
  });

  test("keeps installed source records unchanged without registry metadata", () => {
    const installed = installedSource("aidoku-community:missing", {
      sourceId: "missing",
      name: "Local only",
    });

    const [merged] = mergeMobileInstalledSourceRegistryMetadata(
      [installed],
      [registrySource("other")],
    );

    expect(merged).toBe(installed);
  });

  test("blocks source install starts while another install is active", () => {
    expect(canStartMobileSourceInstall("aidoku-community:en.first", null)).toBe(
      true,
    );
    expect(canStartMobileSourceInstall("aidoku-community:en.first", "")).toBe(
      true,
    );
    expect(
      canStartMobileSourceInstall(
        "aidoku-community:en.first",
        "aidoku-community:en.first",
      ),
    ).toBe(false);
    expect(
      canStartMobileSourceInstall(
        "aidoku-community:en.second",
        "aidoku-community:en.first",
      ),
    ).toBe(false);
    expect(canStartMobileSourceInstall("", null)).toBe(false);
  });

  test("keeps failed warning installs retryable from the confirmation sheet", () => {
    expect(getMobileSourceInstallResultAction({ succeeded: true })).toBe(
      "close-confirmation",
    );
    expect(getMobileSourceInstallResultAction({ succeeded: false })).toBe(
      "keep-confirmation-open",
    );
  });

  test("dismisses the add source sheet before every install", () => {
    // The toast host lives under the native sheet: an install started while
    // the sheet is up hides its own progress toast.
    expect(getMobileSourceInstallHandoff({ warningCount: 0 })).toBe(
      "install-after-dismiss",
    );
    expect(getMobileSourceInstallHandoff({ warningCount: 2 })).toBe(
      "confirm-after-dismiss",
    );
  });

  test("never re-presents the add source sheet after an install starts", () => {
    expect(shouldReopenMobileAddSourceSheetAfterInstall()).toBe(false);
  });

  test("dismisses the quick actions before every sheet-bound destination", () => {
    // Two native `@expo/ui` bottom sheets cannot be presented at once: a
    // confirmation raised while the quick actions are still up never appears,
    // which is exactly how long-press Uninstall silently did nothing.
    expect(getMobileSourceQuickActionHandoff("uninstall")).toBe(
      "dismiss-then-confirm-uninstall",
    );
    expect(getMobileSourceQuickActionHandoff("settings")).toBe(
      "dismiss-then-open-settings",
    );
  });

  test("dismisses the quick actions before starting a source update", () => {
    // The install's sticky progress toast renders under the native sheet.
    expect(getMobileSourceQuickActionHandoff("update")).toBe(
      "dismiss-then-install-update",
    );
  });

  test("opens a source homepage without waiting for the quick actions", () => {
    // Leaving the app needs no sheet handoff, so this row stays immediate.
    expect(getMobileSourceQuickActionHandoff("openInBrowser")).toBe("open-url");
  });

  test("offers the same quick action rows, in order, on every surface", () => {
    expect(
      buildMobileSourceQuickActions({
        canOpenSettings: true,
        hasUpdate: true,
        hasHomepage: true,
      }).map((action) => action.id),
    ).toEqual(["settings", "update", "openInBrowser", "uninstall"]);
  });

  test("drops the update row where there is no update to name", () => {
    // Settings refreshes sources in the background and holds no per-source
    // pending update, so it builds the sheet with `hasUpdate: false`.
    expect(
      buildMobileSourceQuickActions({
        canOpenSettings: true,
        hasUpdate: false,
        hasHomepage: true,
      }).map((action) => action.id),
    ).toEqual(["settings", "openInBrowser", "uninstall"]);
  });

  test("drops the homepage row for a source without a usable link", () => {
    expect(
      buildMobileSourceQuickActions({
        canOpenSettings: true,
        hasUpdate: false,
        hasHomepage: false,
      }).map((action) => action.id),
    ).toEqual(["settings", "uninstall"]);
  });

  test("drops the settings row for a source the user switched off", () => {
    // A disabled source is not runnable: its settings form would look live
    // while every apply path that reaches the source is refused, and Settings
    // force-closes that sheet the moment a source is disabled.
    expect(
      buildMobileSourceQuickActions({
        canOpenSettings: false,
        hasUpdate: false,
        hasHomepage: true,
      }).map((action) => action.id),
    ).toEqual(["openInBrowser", "uninstall"]);
    expect(
      buildMobileSourceQuickActions({
        canOpenSettings: false,
        hasUpdate: false,
        hasHomepage: false,
      }).map((action) => action.id),
    ).toEqual(["uninstall"]);
  });

  test("marks only uninstall as destructive", () => {
    expect(
      buildMobileSourceQuickActions({
        canOpenSettings: true,
        hasUpdate: true,
        hasHomepage: true,
      })
        .filter((action) => action.destructive)
        .map((action) => action.id),
    ).toEqual(["uninstall"]);
  });

  test("resolves the first package url that is safe to open", () => {
    // Package metadata is untrusted source output: custom schemes never reach
    // `Linking`, and a source with no web link gets no homepage row at all.
    expect(
      resolveMobileSourceHomepageUrl([
        "nemu://settings",
        "javascript:alert(1)",
        "https://example.test/source",
      ]),
    ).toBe("https://example.test/source");
    expect(resolveMobileSourceHomepageUrl(["nemu://settings"])).toBeNull();
    expect(resolveMobileSourceHomepageUrl(undefined)).toBeNull();
  });

  test("routes every quick action row to exactly one handoff", () => {
    const handoffs = (
      ["settings", "update", "openInBrowser", "uninstall"] as const
    ).map(getMobileSourceQuickActionHandoff);
    expect(new Set(handoffs).size).toBe(handoffs.length);
  });

  test("matches web warning metadata for source install rows", () => {
    expect(
      getMobileSourceWarningMessages(
        registrySource("plain"),
        warningCopy,
      ),
    ).toEqual([]);
    expect(
      getMobileSourceWarningMessages(
        registrySource("login", { hasAuthentication: true }),
        warningCopy,
      ),
    ).toEqual(["Requires login."]);
    expect(
      getMobileSourceWarningMessages(
        registrySource("guarded", {
          hasAuthentication: true,
          hasCloudflare: true,
        }),
        warningCopy,
      ),
    ).toEqual(["Requires login.", "Uses Cloudflare."]);
  });

  test("builds native accessibility text for warning source badges", () => {
    expect(
      getMobileSourceWarningAccessibilityLabel(
        registrySource("plain", { name: "Plain Reader" }),
        warningCopy,
      ),
    ).toBeNull();
    expect(
      getMobileSourceWarningAccessibilityLabel(
        registrySource("guarded", {
          name: "Guarded Reader",
          hasAuthentication: true,
          hasCloudflare: true,
        }),
        warningCopy,
      ),
    ).toBe("Guarded Reader. Notice. Requires login. Uses Cloudflare.");
  });

  test("matches web by showing a full browse skeleton only during unresolved initial load", () => {
    expect(
      shouldRenderMobileBrowseSkeleton({
        loading: true,
        installedCount: 0,
        availableCount: 0,
        hasError: false,
      }),
    ).toBe(true);
    expect(
      shouldRenderMobileBrowseSkeleton({
        loading: true,
        installedCount: 1,
        availableCount: 0,
        hasError: false,
      }),
    ).toBe(false);
    expect(
      shouldRenderMobileBrowseSkeleton({
        loading: true,
        installedCount: 0,
        availableCount: 1,
        hasError: false,
      }),
    ).toBe(false);
    expect(
      shouldRenderMobileBrowseSkeleton({
        loading: true,
        installedCount: 0,
        availableCount: 0,
        hasError: true,
      }),
    ).toBe(false);
  });

  test("flags installed sources whose runtime this build cannot execute", () => {
    // Tachiyomi records reach mobile through cloud sync; browse and settings
    // rows have to mark them instead of failing only once the user taps.
    expect(
      isMobileUnsupportedInstalledSource({
        id: "tachiyomi-local:en.example",
        registryId: "tachiyomi-local",
        sourceKind: "tachiyomi",
      }),
    ).toBe(true);
    expect(
      isMobileUnsupportedInstalledSource({
        id: "tachiyomi-local:en.example",
        registryId: "",
        sourceKind: undefined,
      }),
    ).toBe(true);
    expect(
      isMobileUnsupportedInstalledSource({
        id: "aidoku-community:en.example",
        registryId: "aidoku-community",
        sourceKind: "aidoku",
      }),
    ).toBe(false);
  });

  test("drops disabled installs from the browse card list", () => {
    // Browse joins catalog metadata onto the installed records first; the
    // disable toggle has to survive that join so the card list can filter on it.
    const merged = mergeMobileInstalledSourceRegistryMetadata(
      [
        installedSource("aidoku-community:en.alpha", { sourceId: "en.alpha" }),
        installedSource("aidoku-community:en.beta", {
          sourceId: "en.beta",
          disabled: true,
        }),
      ],
      [registrySource("en.alpha"), registrySource("en.beta")],
    );

    expect(merged.map((item) => item.disabled)).toEqual([undefined, true]);
    expect(
      filterEnabledMobileInstalledSources(merged).map((item) => item.id),
    ).toEqual(["aidoku-community:en.alpha"]);
  });

  test("still counts a disabled install as installed for the add-source catalog", () => {
    // Disabling is not uninstalling: the catalog must not offer a fresh install.
    expect(
      buildMobileInstalledSourceKeySet([
        installedSource("aidoku-community:en.beta", {
          sourceId: "en.beta",
          disabled: true,
        }),
      ]).has("aidoku-community:en.beta"),
    ).toBe(true);
  });
});

describe("source origin label", () => {
  const base = { registryName: "My dir", registryId: "dir-aaaaaaaaaaaa" };
  test("built-in sources show their licence or nothing, everything else the directory name", async () => {
    const { getMobileSourceOriginLabel, formatMobileContentLicense } = await import("./mobileBrowseSources");
    expect(
      getMobileSourceOriginLabel({ ...base, registryId: "nemu-recommended", registryName: "nemu recommended", contentLicense: "CC-BY-4.0" }),
    ).toBe("CC BY 4.0");
    expect(getMobileSourceOriginLabel({ ...base, registryId: "nemu-recommended", registryName: "nemu recommended" })).toBeUndefined();
    expect(getMobileSourceOriginLabel({ ...base, contentLicense: "CC-BY-4.0" })).toBe("My dir");
    expect(formatMobileContentLicense("CC-BY-SA-4.0")).toBe("CC BY-SA 4.0");
    expect(formatMobileContentLicense("MIT")).toBe("MIT");
  });
  test("every licence in the built-in directory reads as its name on a source row", async () => {
    const { getMobileSourceOriginLabel, formatMobileContentLicense } = await import("./mobileBrowseSources");
    const { getNemuRecommendedDirectoryFallbackSources } = await import("@/sources/nemuRecommendedDirectory");
    expect(formatMobileContentLicense("CC-BY-4.0")).toBe("CC BY 4.0");
    expect(formatMobileContentLicense("CC-BY-SA-4.0")).toBe("CC BY-SA 4.0");
    expect(formatMobileContentLicense("Public-Domain")).toBe("Public Domain");
    const labels = Object.fromEntries(
      getNemuRecommendedDirectoryFallbackSources().map((source) => [source.id, getMobileSourceOriginLabel(source)]),
    );
    expect(labels).toEqual({
      "en.littlenemo": "Public Domain",
      "ja.ndlpublicdomain": "Public Domain",
      "multi.lanraragi": undefined,
      "multi.minifantasytheater": "CC BY-SA 4.0",
      "multi.peppercarrot": "CC BY 4.0",
    });
  });
});

describe("source language summary", () => {
  test("lists the first three and counts the rest", async () => {
    const { formatMobileSourceLanguages } = await import("./mobileBrowseSources");
    expect(formatMobileSourceLanguages(["en", "ja"])).toBe("EN, JA");
    expect(formatMobileSourceLanguages(["en", "ja", "zh", "fr", "de"])).toBe("EN, JA, ZH +2");
    expect(formatMobileSourceLanguages([])).toBeUndefined();
  });

  test("the multi code reads as the localized multi-language label, not MULTI", async () => {
    const { formatMobileSourceLanguages } = await import("./mobileBrowseSources");
    // LANraragi in Add Sources: ["multi"] showed "MULTI" under a 多语言 header.
    expect(formatMobileSourceLanguages(["multi"], "多语言")).toBe("多语言");
    expect(formatMobileSourceLanguages(["MULTI", "en"], "Multi-Language")).toBe(
      "Multi-Language, EN",
    );
    // Without a label the code is kept as before.
    expect(formatMobileSourceLanguages(["multi"])).toBe("MULTI");
  });
});

describe("origin labels", () => {
  const strings = { settings: { nemuRecommendedDirectoryName: "示例来源", sourceFileOrigin: "来源文件" } };
  test("the built-in directory and imported files use localised names", async () => {
    const { getMobileSourceOriginLabel, getMobileRegistryDisplayName } = await import("./mobileBrowseSources");
    // A built-in source row never names its directory; the directory list does, translated.
    expect(getMobileSourceOriginLabel({ registryId: "nemu-recommended", registryName: "nemu recommended" }, strings)).toBeUndefined();
    expect(getMobileRegistryDisplayName("nemu-recommended", "nemu recommended", strings)).toBe("示例来源");
    expect(getMobileSourceOriginLabel({ registryId: "nemu-recommended", registryName: "x", contentLicense: "MIT" }, strings)).toBe("MIT");
    expect(getMobileRegistryDisplayName("custom-aidoku", "custom-aidoku", strings)).toBe("来源文件");
    expect(getMobileRegistryDisplayName("d-abc", "Other list", strings)).toBe("Other list");
    expect(getMobileRegistryDisplayName("nemu-recommended", "nemu-recommended")).toBe("nemu-recommended");
  });
});

describe("explicit source filter", () => {
  test("is offered only when an added directory lists an explicit source", () => {
    expect(hasMobileExplicitSources([])).toBe(false);
    expect(hasMobileExplicitSources([{}, { contentRating: 0 }, { contentRating: 1 }])).toBe(false);
    expect(hasMobileExplicitSources([{ contentRating: 0 }, { contentRating: 2 }])).toBe(true);
  });
});
