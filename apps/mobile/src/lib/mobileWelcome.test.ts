import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { InstalledSource } from "@/data/schema";
import { getMobileStrings } from "@/lib/mobileI18n";
import type { MobileRegistrySource } from "@/sources/aidokuRegistry";
import {
  canRunMobileWelcomePrimaryAction,
  canRunMobileWelcomeSkipAction,
  canSelectMobileWelcomeLanguageOption,
  createMobileWelcomeCompletionWriteCoordinator,
  getMobileWelcomeAvailableSources,
  getMobileWelcomeDefaultSelection,
  getMobileWelcomeInstallErrorCopy,
  getMobileWelcomePendingSourceInstallCount,
  getMobileWelcomeUnderlyingContentState,
  shouldScrollMobileWelcomeContent,
  shouldBlockMobileWelcomeUnderlyingContent,
  shouldStackMobileWelcomeActions,
  resolveMobileWelcomeNativeSheetPresentation,
  resolveMobileWelcomeSheetContentTopPadding,
  MOBILE_WELCOME_IOS_SHEET_TOP_PADDING,
  MOBILE_WELCOME_ICON_SIZE,
  MOBILE_WELCOME_SOURCE_ORDER,
} from "./mobileWelcome";
import { buildMobileInstalledSourceKeySet } from "./mobileInstalledSourceKeys";
import { resolveMobileNativeSheetBodyTopPadding } from "./mobileNativeSheet";

function source(
  registryId: string,
  id: string,
  name = id,
): MobileRegistrySource {
  return {
    id,
    registryId,
    registryName: registryId,
    name,
    version: 1,
    // Entries the onboarding offers carry the content licence the directory vouches for.
    ...(registryId === "nemu-recommended" ? { contentLicense: "CC-BY-4.0" } : {}),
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

describe("mobile welcome helpers", () => {
  test("matches the production web icon size and narrow action breakpoint", () => {
    expect(MOBILE_WELCOME_ICON_SIZE).toBe(80);
    expect(shouldStackMobileWelcomeActions(390)).toBe(true);
    expect(shouldStackMobileWelcomeActions(767)).toBe(true);
    expect(shouldStackMobileWelcomeActions(768)).toBe(false);
  });

  test("a form-sheet body keeps the stack on a wide window; a wide body does not", () => {
    expect(shouldStackMobileWelcomeActions(1032, 492)).toBe(true);
    expect(shouldStackMobileWelcomeActions(1032, 984)).toBe(false);
    expect(shouldStackMobileWelcomeActions(874, 702)).toBe(false);
  });

  test("coalesces successful completion writes and only retries failures", async () => {
    const coordinator = createMobileWelcomeCompletionWriteCoordinator();
    let writeCount = 0;
    let resolveFirstWrite: (() => void) | undefined;
    const firstWriteResult = new Promise<void>((resolve) => {
      resolveFirstWrite = resolve;
    });

    const first = coordinator.run(() => {
      writeCount += 1;
      return firstWriteResult;
    });
    const concurrent = coordinator.run(async () => {
      writeCount += 1;
    });

    expect(concurrent).toBe(first);
    expect(writeCount).toBe(1);
    resolveFirstWrite?.();
    await first;

    const afterSuccess = coordinator.run(async () => {
      writeCount += 1;
    });
    expect(afterSuccess).toBe(first);
    await afterSuccess;
    expect(writeCount).toBe(1);

    const retryCoordinator = createMobileWelcomeCompletionWriteCoordinator();
    await expect(
      retryCoordinator.run(async () => {
        writeCount += 1;
        throw new Error("write failed");
      }),
    ).rejects.toThrow("write failed");
    await retryCoordinator.run(async () => {
      writeCount += 1;
    });
    expect(writeCount).toBe(3);
  });

  test("reads install timeouts as retryable network errors, not device failures", () => {
    const strings = getMobileStrings("en");

    // Our own install watchdog and a raw CFNetwork timeout both classify as
    // network errors — the package download simply failed to finish.
    for (const error of [
      new Error("Source installation timed out."),
      new Error("The request timed out."),
      new Error("Network request failed"),
    ]) {
      const copy = getMobileWelcomeInstallErrorCopy(error, strings);
      expect(copy.title).toBe(strings.common.sourceNetworkError);
      expect(copy.detail).toBe(strings.common.sourceNetworkErrorDescription);
    }

    // Unclassified package failures keep the install-specific copy, with the
    // sanitized diagnostic appended as the secondary line.
    const copy = getMobileWelcomeInstallErrorCopy(
      new Error("package identity mismatch"),
      strings,
    );
    expect(copy.title).toBe(strings.welcome.sourceInstallFailed);
    expect(copy.detail).toBe(
      `${strings.welcome.sourceInstallFailedDetail}\npackage identity mismatch`,
    );
  });

  test("keeps every native onboarding step reachable at large text sizes", () => {
    for (const step of ["welcome", "language", "sources", "done"] as const) {
      expect(
        shouldScrollMobileWelcomeContent({ platform: "android", step }),
      ).toBe(true);
      expect(shouldScrollMobileWelcomeContent({ platform: "ios", step })).toBe(
        true,
      );
    }
    expect(
      shouldScrollMobileWelcomeContent({ platform: "web", step: "welcome" }),
    ).toBe(false);
    expect(
      shouldScrollMobileWelcomeContent({ platform: "web", step: "sources" }),
    ).toBe(true);
  });

  test("presents every iOS step with one stable content-sized sheet", () => {
    // Regression: the original mixed model (content-sized short steps plus a
    // fixed-detent sources step) made the expo iOS BottomSheet flip its
    // fitToContents/matchContents hosting mode between steps; the RNHostView
    // rebuild could orphan its RCTSurfaceTouchHandler and the step then
    // ignored every tap. Every step must therefore share ONE presentation —
    // uniformly content-sized (snapPoints absent) and uniformly scrollable —
    // so the hosting mode never flips.
    for (const step of ["welcome", "language", "sources", "done"] as const) {
      const presentation = resolveMobileWelcomeNativeSheetPresentation({
        platform: "ios",
      });
      expect(presentation.snapPoints).toBeUndefined();
      expect(presentation.scroll).toBe(true);
      expect(presentation.boundSourceList).toBe(false);
      expect(presentation.enablePanDownToClose).toBe(false);
      expect(step).toBeDefined();
    }

    const android = resolveMobileWelcomeNativeSheetPresentation({
      platform: "android",
    });
    expect(android.snapPoints).toBeUndefined();
  });

  test("sits onboarding content as close under the grabber as the Nemu Agent sheet on Android", () => {
    // iOS is approved as is.
    expect(resolveMobileWelcomeSheetContentTopPadding("ios")).toBe(
      MOBILE_WELCOME_IOS_SHEET_TOP_PADDING,
    );
    expect(MOBILE_WELCOME_IOS_SHEET_TOP_PADDING).toBe(18);
    // Android: the Material drag handle's own padding is the whole gap, the
    // same value every chrome-less native sheet (the Nemu Agent sheet) uses.
    expect(resolveMobileWelcomeSheetContentTopPadding("android")).toBe(
      resolveMobileNativeSheetBodyTopPadding({ platform: "android", hasChrome: false }),
    );
    expect(resolveMobileWelcomeSheetContentTopPadding("android")).toBe(0);
  });

  test("keeps one stable guarded Material sheet presentation across Android steps", () => {
    const welcome = resolveMobileWelcomeNativeSheetPresentation({
      platform: "android",
    });
    const sources = resolveMobileWelcomeNativeSheetPresentation({
      platform: "android",
    });

    // Content-sized on every step: a `["50%", "100%"]` pair became Material's
    // half-height partial state, which a gesture-less onboarding sheet could
    // never expand, so everything below the 50% line (the primary button and
    // its bottom inset) was cut off by the screen edge.
    expect(welcome.snapPoints).toBeUndefined();
    expect(sources.snapPoints).toBeUndefined();
    expect(welcome.scroll).toBe(true);
    expect(sources.scroll).toBe(true);
    expect(welcome.boundSourceList).toBe(false);
    expect(sources.boundSourceList).toBe(false);
    expect(welcome.enablePanDownToClose).toBe(false);
  });

  test("forbids hand-built Android sheet chrome in onboarding", () => {
    const source = readFileSync(
      path.join(import.meta.dir, "../components/MobileWelcomeWizard.tsx"),
      "utf8",
    );

    expect(source).toContain("<MobileNativeSheetScaffold");
    expect(source).not.toContain("<Modal");
    expect(source).not.toMatch(/android(?:Overlay|Backdrop|Sheet|Handle)/);
    expect(source).toContain(
      "afterSheetDismissRef.current = afterComplete ?? null;",
    );
    expect(source).toContain("onClose={handleWelcomeSheetClosed}");
    expect(source).toMatch(
      /const handleWelcomeSheetClosed[\s\S]*?onCompleted\(\);[\s\S]*?afterDismiss\?\.\(\);/,
    );
    expect(source).not.toContain(
      "setSheetVisible(false);\n      afterComplete?.();",
    );
    expect(source).toContain("accessibilityLabel={strings.about.appIconLabel}");
    expect(source).not.toContain('accessibilityLabel="nemu"');
  });

  test("keeps the primary onboarding action on the empty-state CTA treatment", () => {
    const welcomeSource = readFileSync(
      path.join(import.meta.dir, "../components/MobileWelcomeWizard.tsx"),
      "utf8",
    );
    const emptyLibrarySource = readFileSync(
      path.join(import.meta.dir, "../components/EmptyLibrary.tsx"),
      "utf8",
    );

    const pageEmptySource = readFileSync(
      path.join(import.meta.dir, "../components/MobilePageEmpty.tsx"),
      "utf8",
    );

    expect(welcomeSource).toContain("size={NEMU_PROMINENT_CTA_SIZE}");
    expect(emptyLibrarySource).toContain("size={NEMU_PROMINENT_CTA_SIZE}");
    // The library and page empty states must never diverge into two CTA sizes.
    expect(pageEmptySource).toContain("size={NEMU_PROMINENT_CTA_SIZE}");
  });

  test("keeps every onboarding action on a depth button surface", () => {
    const welcomeSource = readFileSync(
      path.join(import.meta.dir, "../components/MobileWelcomeWizard.tsx"),
      "utf8",
    );

    // The language picker is a row of depth buttons, not hand-painted chips.
    expect(welcomeSource).toContain(
      'variant={selected ? "default" : "secondary"}',
    );
    expect(welcomeSource).not.toContain("segmentText");
    // Selection on a source card must read as a deliberate ring, one full
    // point so it stays visible without reading as a heavy outline.
    expect(welcomeSource).toMatch(/selectedSourceOption: \{\s*borderWidth: 1,/);
    // Only the recommended source list scrolls.
    // The source list renders in-place; the content-sized sheet scrolls as
    // a whole when a long catalog overflows.
    expect(welcomeSource).toContain(
      "<View style={styles.sourceList}>{sourceListBody}</View>",
    );
    expect(welcomeSource).not.toContain("boundSourceList");
  });

  test("hides the underlying navigation tree only while onboarding is visible", () => {
    expect(
      shouldBlockMobileWelcomeUnderlyingContent({
        checking: true,
        visible: false,
      }),
    ).toBe(false);
    expect(
      shouldBlockMobileWelcomeUnderlyingContent({
        checking: false,
        visible: true,
      }),
    ).toBe(true);
    expect(
      shouldBlockMobileWelcomeUnderlyingContent({
        checking: false,
        visible: false,
      }),
    ).toBe(false);
  });

  test("makes the underlying navigation tree inert while onboarding owns focus", () => {
    expect(getMobileWelcomeUnderlyingContentState(true)).toEqual({
      accessibilityElementsHidden: true,
      ariaHidden: true,
      importantForAccessibility: "no-hide-descendants",
      pointerEvents: "none",
    });
    expect(getMobileWelcomeUnderlyingContentState(false)).toEqual({
      accessibilityElementsHidden: false,
      ariaHidden: false,
      importantForAccessibility: "auto",
      pointerEvents: "auto",
    });
  });

  test("offers only the nemu recommended directory's sources", () => {
    const available = [
      source("aidoku-community", "multi.mangadex", "MangaDex"),
      source("aidoku-zh", "zh.manhuaren", "Manhuaren"),
      source("nemu-recommended", "multi.peppercarrot", "Pepper&Carrot"),
      source("dir-0123456789ab", "en.user", "User added"),
    ];

    expect(
      getMobileWelcomeAvailableSources("en", available).map(
        (item) => item.name,
      ),
    ).toEqual(["Pepper&Carrot"]);
    expect(getMobileWelcomeAvailableSources("en", [])).toEqual([]);
  });

  test("ranks sources covering the app language first and hides sensitive ones", () => {
    const withLanguages = (
      id: string,
      languages: string[],
      contentRating?: number,
    ): MobileRegistrySource => ({
      ...source("nemu-recommended", id),
      languages,
      ...(contentRating == null ? {} : { contentRating }),
    });
    const catalog = [
      withLanguages("en.only", ["en"]),
      withLanguages("ja.only", ["ja"]),
      withLanguages("multi.all", ["multi"]),
      withLanguages("ja.adult", ["ja"], 2),
    ];

    expect(
      getMobileWelcomeAvailableSources("ja", catalog).map((item) => item.id),
    ).toEqual(["ja.only", "multi.all", "en.only"]);
    expect(
      getMobileWelcomeAvailableSources("zh", catalog).map((item) => item.id),
    ).toEqual(["multi.all", "en.only", "ja.only"]);
  });

  test("offers the built-in sources in the pinned order, whatever the language or the index order", () => {
    const catalog = [
      source("nemu-recommended", "en.littlenemo"),
      source("nemu-recommended", "ja.ndlpublicdomain"),
      source("nemu-recommended", "multi.minifantasytheater"),
      source("nemu-recommended", "multi.peppercarrot"),
    ];
    const pinned = [
      "ja.ndlpublicdomain",
      "multi.peppercarrot",
      "multi.minifantasytheater",
      "en.littlenemo",
    ];
    expect(MOBILE_WELCOME_SOURCE_ORDER).toEqual(pinned);
    for (const language of ["en", "ja", "zh"] as const) {
      expect(
        getMobileWelcomeAvailableSources(language, catalog).map((item) => item.id),
      ).toEqual(pinned);
      expect(
        getMobileWelcomeAvailableSources(language, [...catalog].reverse()).map((item) => item.id),
      ).toEqual(pinned);
    }
  });

  test("a directory entry that is not pinned follows the pinned ones, unselected", () => {
    const catalog = [
      { ...source("nemu-recommended", "ja.future"), languages: ["ja"] },
      source("nemu-recommended", "en.littlenemo"),
      source("nemu-recommended", "ja.ndlpublicdomain"),
    ];
    expect(
      getMobileWelcomeAvailableSources("ja", catalog).map((item) => item.id),
    ).toEqual(["ja.ndlpublicdomain", "en.littlenemo", "ja.future"]);
    expect(getMobileWelcomeDefaultSelection("ja", catalog)).toEqual([
      "nemu-recommended:ja.ndlpublicdomain",
    ]);
  });

  test("selects only the Japanese public-domain source, and nothing before it loads", () => {
    const catalog = [
      source("nemu-recommended", "multi.peppercarrot"),
      source("nemu-recommended", "multi.minifantasytheater"),
      source("nemu-recommended", "en.littlenemo"),
      source("nemu-recommended", "ja.ndlpublicdomain"),
      source("aidoku-community", "multi.mangadex"),
    ];
    for (const language of ["en", "ja", "zh"] as const) {
      expect(getMobileWelcomeDefaultSelection(language, catalog)).toEqual([
        "nemu-recommended:ja.ndlpublicdomain",
      ]);
    }

    // A catalog cached before the source was published selects nothing.
    expect(
      getMobileWelcomeDefaultSelection("en", [source("nemu-recommended", "multi.peppercarrot")]),
    ).toEqual([]);
    expect(getMobileWelcomeDefaultSelection("en", [])).toEqual([]);
  });

  test("counts only selected sources that still need installation", () => {
    const available = [
      source("aidoku-community", "multi.mangadex"),
      source("aidoku-community", "multi.mangaplus"),
    ];
    expect(
      getMobileWelcomePendingSourceInstallCount(
        available,
        new Set([
          "aidoku-community:multi.mangadex",
          "aidoku-community:multi.mangaplus",
        ]),
        new Set(["aidoku-community:multi.mangadex"]),
      ),
    ).toBe(1);
    expect(
      getMobileWelcomePendingSourceInstallCount(
        available,
        new Set(),
        new Set(),
      ),
    ).toBe(0);
  });

  test("marks recommended sources installed across stored source aliases", () => {
    const keys = buildMobileInstalledSourceKeySet([
      installedSource("en.legacy", { sourceId: "manifest.id" }),
      installedSource("aidoku-community:registry-id", {
        sourceId: "runtime.id",
      }),
    ]);

    expect(keys.has("aidoku-community:en.legacy")).toBe(true);
    expect(keys.has("aidoku-community:registry-id")).toBe(true);
    expect(keys.has("aidoku-community:runtime.id")).toBe(true);
  });

  test("gates welcome actions while native work is running", () => {
    expect(
      canRunMobileWelcomePrimaryAction({
        step: "welcome",
        installing: false,
        completing: false,
        changingLanguage: false,
        sourcesLoading: false,
        startupBlocked: true,
      }),
    ).toBe(false);
    expect(
      canRunMobileWelcomeSkipAction({
        installing: false,
        completing: false,
        changingLanguage: false,
        startupBlocked: true,
      }),
    ).toBe(false);
    expect(
      canRunMobileWelcomePrimaryAction({
        step: "welcome",
        installing: false,
        completing: false,
        changingLanguage: false,
        sourcesLoading: false,
      }),
    ).toBe(true);
    expect(
      canRunMobileWelcomePrimaryAction({
        step: "sources",
        installing: false,
        completing: false,
        changingLanguage: false,
        sourcesLoading: true,
      }),
    ).toBe(false);
    expect(
      canRunMobileWelcomePrimaryAction({
        step: "sources",
        installing: true,
        completing: false,
        changingLanguage: false,
        sourcesLoading: false,
      }),
    ).toBe(false);
    expect(
      canRunMobileWelcomePrimaryAction({
        step: "done",
        installing: true,
        completing: false,
        changingLanguage: false,
        sourcesLoading: false,
      }),
    ).toBe(false);
    expect(
      canRunMobileWelcomePrimaryAction({
        step: "done",
        installing: false,
        completing: true,
        changingLanguage: false,
        sourcesLoading: false,
      }),
    ).toBe(false);
    expect(
      canRunMobileWelcomePrimaryAction({
        step: "language",
        installing: false,
        completing: false,
        changingLanguage: true,
        sourcesLoading: false,
      }),
    ).toBe(false);
    expect(
      canRunMobileWelcomeSkipAction({
        installing: false,
        completing: false,
        changingLanguage: false,
      }),
    ).toBe(true);
    expect(
      canRunMobileWelcomeSkipAction({
        installing: true,
        completing: false,
        changingLanguage: false,
      }),
    ).toBe(false);
    expect(
      canRunMobileWelcomeSkipAction({
        installing: false,
        completing: true,
        changingLanguage: false,
      }),
    ).toBe(false);
    expect(
      canRunMobileWelcomeSkipAction({
        installing: false,
        completing: false,
        changingLanguage: true,
      }),
    ).toBe(false);
  });

  test("gates selected welcome language options as no-op selections", () => {
    expect(
      canSelectMobileWelcomeLanguageOption({
        selected: false,
        disabled: false,
      }),
    ).toBe(true);
    expect(
      canSelectMobileWelcomeLanguageOption({
        selected: true,
        disabled: false,
      }),
    ).toBe(false);
    expect(
      canSelectMobileWelcomeLanguageOption({
        selected: false,
        disabled: true,
      }),
    ).toBe(false);
  });
});
