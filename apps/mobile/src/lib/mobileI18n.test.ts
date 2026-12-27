import { describe, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  formatMobileSettingsCount,
  formatMobileString,
  getMobileStrings,
  getMobileStringsForAudit,
} from "./mobileI18n";

const INTENTIONAL_EMPTY_MOBILE_STRINGS = new Set([
  "en:settings.aboutNemuAfterBrand",
  "zh:settings.aboutNemuAfterBrand",
  "ja:settings.aboutNemuBeforeBrand",
]);

function flattenStringLeaves(value: unknown, prefix = ""): Map<string, string> {
  const output = new Map<string, string>();
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof child === "string") {
      output.set(path, child);
    } else if (child && typeof child === "object") {
      for (const [childPath, leaf] of flattenStringLeaves(child, path)) {
        output.set(childPath, leaf);
      }
    }
  }
  return output;
}

function interpolationKeys(value: string): string[] {
  return [...value.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]!).sort();
}

describe("mobile i18n helpers", () => {
  test("keeps every locale structurally and parametrically identical", () => {
    const catalogs = getMobileStringsForAudit();
    const english = flattenStringLeaves(catalogs.en);
    const englishPaths = [...english.keys()].sort();

    for (const language of ["zh", "ja"] as const) {
      const localized = flattenStringLeaves(catalogs[language]);
      expect([...localized.keys()].sort()).toEqual(englishPaths);
      for (const [path, englishValue] of english) {
        expect(interpolationKeys(localized.get(path)!)).toEqual(
          interpolationKeys(englishValue),
        );
      }
    }
  });

  test("rejects empty translations unless their paths are explicitly intentional", () => {
    const catalogs = getMobileStringsForAudit();
    for (const [language, catalog] of Object.entries(catalogs)) {
      for (const [path, value] of flattenStringLeaves(catalog)) {
        if (INTENTIONAL_EMPTY_MOBILE_STRINGS.has(`${language}:${path}`))
          continue;
        expect(`${language}:${path}:${value.trim()}`).not.toBe(
          `${language}:${path}:`,
        );
      }
    }
    for (const entry of INTENTIONAL_EMPTY_MOBILE_STRINGS) {
      const separator = entry.indexOf(":");
      const language = entry.slice(0, separator) as keyof typeof catalogs;
      const path = entry.slice(separator + 1);
      expect(flattenStringLeaves(catalogs[language]).get(path)).toBe("");
    }
  });

  test("uses Simplified Chinese product terminology", () => {
    const strings = getMobileStrings("zh");
    expect(strings.nav.library).toBe("书库");
    expect(strings.nav.settings).toBe("设置");
    expect(strings.browse.searchRegistries).toBe("搜索来源");
  });

  test("localizes reader plugin boolean values", () => {
    expect(getMobileStrings("en").reader).toMatchObject({
      pluginValueOff: "Off",
      pluginValueOn: "On",
    });
    expect(getMobileStrings("zh").reader).toMatchObject({
      pluginValueOff: "关闭",
      pluginValueOn: "开启",
    });
    expect(getMobileStrings("ja").reader).toMatchObject({
      pluginValueOff: "オフ",
      pluginValueOn: "オン",
    });
  });

  test("localizes every stable source OAuth failure code", () => {
    const settings = getMobileStrings("en").settings as unknown as {
      sourceOAuthErrors?: Record<string, string>;
    };
    expect(settings.sourceOAuthErrors).toEqual({
      "missing-login-url": "This source does not provide a login URL.",
      "invalid-login-url": "This source provided an unsafe login URL.",
      "browser-open-failed": "The login page could not be opened.",
      "unsupported-platform": "Source login is unavailable on this platform.",
      cancelled: "Login was cancelled.",
      "oversized-callback": "The source returned too much login data.",
      "state-mismatch": "The login response did not match this attempt.",
      "invalid-callback":
        "The login response did not contain a valid token or code.",
      "missing-token-endpoint":
        "This source does not provide a token endpoint.",
      "token-request-failed": "The token request could not be completed.",
      "token-exchange-failed": "The source rejected the token exchange.",
      "oversized-token": "The source returned too much token data.",
    });
  });

  test("no user-facing string names Cloudflare or speaks of solving or bypassing protection", () => {
    const banned = /cloudflare|challenge|bypass|solv|挑战|绕过|チャレンジ|回避/i;
    const walk = (value: unknown, path: string, out: string[]) => {
      if (typeof value === "string") {
        if (banned.test(value)) out.push(`${path}: ${value}`);
      } else if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`, out);
      }
    };
    for (const language of ["en", "zh", "ja"] as const) {
      const found: string[] = [];
      walk(getMobileStrings(language), language, found);
      expect(found).toEqual([]);
    }
  });

  test("localizes every site verification failure reason the sheet maps", () => {
    const sheet = readFileSync(
      path.join(import.meta.dir, "mobileNemuAgentSheetPresentation.ts"),
      "utf8",
    );
    // Every reason code the sheet branches on must reach a real string, and
    // the newest one (native refusing a host the source never hit) included.
    expect(sheet).toContain('case "unsolicited-host":');
    expect(sheet).toContain(
      "return strings.common.agentSheetFailedUnsolicitedHost;",
    );

    for (const language of ["ja", "zh", "en"] as const) {
      const common = getMobileStrings(language).common;
      for (const key of [
        "agentSheetFailed",
        "agentSheetFailedCancelled",
        "agentSheetFailedTimeout",
        "agentSheetFailedBlocked",
        "agentSheetFailedUnsolicitedHost",
        "agentSheetFailedNotChallenged",
      ] as const) {
        expect(common[key], `${language}.${key}`).toBeTruthy();
      }
      expect(
        common.agentSheetFailedUnsolicitedHost,
        language,
      ).not.toBe(common.agentSheetFailedBlocked);
    }

    expect(getMobileStrings("en").common.agentSheetFailedUnsolicitedHost).toBe(
      "This site was not requested by the source, so verification was refused.",
    );
  });

  test("falls back to English for unsupported app languages", () => {
    expect(getMobileStrings("fr").nav.settings).toBe("Settings");
  });

  test("welcome and About describe reading from the sources and servers you add", () => {
    for (const [language, phrase] of [
      ["en", "Read manga from the sources and servers you add."],
      ["zh", "阅读你自行添加的来源和服务器中的漫画。"],
      ["ja", "追加したソースやサーバーのマンガを読"],
    ] as const) {
      const strings = getMobileStrings(language);
      expect(strings.welcome.introLines.join(" ")).toContain(phrase);
      expect(strings.about.description).toContain(phrase);
    }
  });

  test("keeps mobile welcome copy free of web-based wording", () => {
    expect(getMobileStrings("en").welcome.introLines.join(" ")).toBe(
      "A cross-platform manga reader. Read manga from the sources and servers you add. Let's get you set up!",
    );
    expect(getMobileStrings("en").welcome.introLines.join(" ")).not.toContain(
      "web-based",
    );
    expect(getMobileStrings("zh").welcome.introLines.join("")).toBe(
      "跨平台漫画阅读器，阅读你自行添加的来源和服务器中的漫画。让我们来完成初始设置吧！",
    );
    expect(getMobileStrings("zh").welcome.introLines.join("")).not.toContain(
      "基于 Web",
    );
    expect(getMobileStrings("ja").welcome.introLines.join("")).toBe(
      "追加したソースやサーバーのマンガを読める、クロスプラットフォームのマンガリーダーです。セットアップを始めましょう！",
    );
    expect(getMobileStrings("ja").welcome.introLines.join("")).not.toContain(
      "ウェブベース",
    );
    expect(getMobileStrings("ja").welcome.doneDescription).toBe(
      "インストールしたソースからマンガを探索しましょう。",
    );
  });

  test("lets every locale place the brand token in its own welcome title", () => {
    // The wizard splits on `{{brand}}` and renders "nemu" as a styled span, so
    // each locale controls word order instead of getting an English prefix.
    expect(getMobileStrings("en").welcome.title).toBe("Welcome to {{brand}}");
    expect(getMobileStrings("zh").welcome.title).toBe("欢迎使用 {{brand}}");
    expect(getMobileStrings("ja").welcome.title).toBe("{{brand}}へようこそ");
    for (const language of ["ja", "zh", "en"] as const) {
      expect(getMobileStrings(language).welcome.title).toContain("{{brand}}");
      expect(getMobileStrings(language).welcome.introLines).toHaveLength(3);
    }
  });

  test("keeps every Simplified Chinese string free of Japanese kana", () => {
    // zh.about.tagline was once a byte-identical copy of the ja string; kana in
    // the zh catalog is always a copy/paste slip. The brand tagline is the one
    // intentional exception: it renders in Japanese across all locales.
    const kana = /[\u3040-\u309f\u30a0-\u30ff]/;
    const intentionalKanaPaths = new Set(["about.tagline"]);
    const offenders: string[] = [];
    for (const [path, value] of flattenStringLeaves(
      getMobileStringsForAudit().zh,
    )) {
      if (intentionalKanaPaths.has(path)) continue;
      // Japanese grammar terms (い形容词, な形容词…) name kana forms on purpose (web zh.json).
      if (path.startsWith("japaneseLearningGrammar.")) continue;
      if (kana.test(value)) offenders.push(`${path}: ${value}`);
    }
    expect(offenders).toEqual([]);
  });

  test("uses one name per locale for the dual-source reader plugin", () => {
    const zh = getMobileStrings("zh");
    const ja = getMobileStrings("ja");
    expect(zh.reader.pluginDualReadName).toBe("双源阅读");
    expect(ja.reader.pluginDualReadName).toBe("2ソース同時読み");
    // "Dual read" is two sources, not two languages.
    for (const catalog of [zh, ja]) {
      const rendered = JSON.stringify(catalog.reader);
      expect(rendered).not.toContain("双语阅读");
      expect(rendered).not.toContain("バイリンガル");
      expect(rendered).not.toContain("デュアル読み");
    }
  });

  test("returns localized nav and settings labels", () => {
    expect(getMobileStrings("zh").nav.library).toBe("书库");
    expect(getMobileStrings("zh").browse.searchRegistries).toBe("搜索来源");
    expect(getMobileStrings("zh").about.sourceCode).toBe("源代码");
    expect(getMobileStrings("zh").common.sourceCloudflareBlocked).toBe(
      "需要验证网站",
    );
    expect(getMobileStrings("zh").settings.cloudSync).toBe("云同步");
    expect(getMobileStrings("ja").settings.sourceSettingsResetLabel).toBe(
      "設定をリセット",
    );
    expect(getMobileStrings("ja").settings.sourceSettingsDefaultValue).toBe(
      "デフォルト",
    );
    expect(getMobileStrings("ja").settings.metadataLanguageAuto).toBe("自動");
    expect(getMobileStrings("en").settings.clearCloudData).toBe(
      "Also delete cloud data",
    );
    expect(getMobileStrings("en").settings.agent).toBe("Nemu Agent");
    expect(getMobileStrings("en").settings.agentBuiltInEnabled).toBe(
      "Site verification ready",
    );
    expect(getMobileStrings("en").settings.agentReady).toBe(
      "Native networking and site verification are available",
    );
    expect(getMobileStrings("en").settings.agentVerificationUnavailable).toBe(
      "Site verification is unavailable in this build",
    );
    expect(getMobileStrings("zh").settings.clearCloudData).toBe(
      "同时删除云端数据",
    );
    expect(getMobileStrings("zh").settings.agent).toBe("Nemu Agent");
    expect(getMobileStrings("zh").settings.agentReady).toBe(
      "原生网络和网站验证已可用",
    );
    expect(getMobileStrings("ja").settings.agent).toBe("Nemu Agent");
    expect(getMobileStrings("en").browse.installingSource).toBe(
      "Installing Source",
    );
    expect(getMobileStrings("en").browse.warningCloudflare).toContain(
      "built-in native networking",
    );
    expect(getMobileStrings("zh").browse.installingSourceDescription).toBe(
      "正在安装 {{name}}…",
    );
    expect(getMobileStrings("zh").browse.installedSource).toBe(
      "已安装 {{name}}",
    );
    expect(getMobileStrings("zh").browse.adultSourcesSwitch).toBe(
      "敏感内容来源",
    );
    expect(getMobileStrings("zh").browse.warningCloudflare).toContain(
      "内置原生网络",
    );
    expect(getMobileStrings("ja").browse.warningCloudflare).toContain(
      "内蔵ネイティブ通信",
    );
    expect(getMobileStrings("ja").welcome.startReading).toBe("読み始める");
    expect(getMobileStrings("en").welcome.continueWithoutInstalling).toBe(
      "Continue",
    );
    expect(getMobileStrings("zh").welcome.continueWithoutInstalling).toBe(
      "继续",
    );
    expect(getMobileStrings("ja").welcome.continueWithoutInstalling).toBe(
      "続ける",
    );
    expect(getMobileStrings("en").sourceBrowse.resetFilters).toBe("Reset");
    expect(getMobileStrings("zh").sourceBrowse.applyFilters).toBe("应用");
    expect(getMobileStrings("ja").sourceBrowse.applyFilters).toBe("適用");
    expect(getMobileStrings("en").sourceBrowse.selectFeaturedManga).toBe(
      "Show featured manga {{title}}",
    );
    expect(getMobileStrings("en").sourceBrowse.sourceFilterExcludeHint).toBe(
      "Long press to exclude this option.",
    );
    expect(getMobileStrings("en").sourceBrowse.sourceFilterCycleHint).toBe(
      "Press to cycle between include, exclude, and any.",
    );
    expect(getMobileStrings("zh").sourceBrowse.sourceFilterExcludeHint).toBe(
      "长按以排除此选项。",
    );
    expect(getMobileStrings("zh").sourceBrowse.sourceFilterCycleHint).toBe(
      "按下可在包含、排除和任意之间切换。",
    );
    expect(getMobileStrings("ja").sourceBrowse.sourceFilterExcludeHint).toBe(
      "長押しするとこの項目を除外します。",
    );
    expect(getMobileStrings("ja").sourceBrowse.sourceFilterCycleHint).toBe(
      "押すと、含める、除外、任意の順に切り替わります。",
    );
    expect(getMobileStrings("ja").common.sourceNetworkError).toBe(
      "ネットワークエラー",
    );
  });

  test("describes double press and long press source selection", () => {
    expect(getMobileStrings("en").search.sourceSelectionHint).toContain(
      "Double press or long press",
    );
    expect(getMobileStrings("zh").search.sourceSelectionHint).toContain(
      "双击或长按",
    );
    expect(getMobileStrings("ja").search.sourceSelectionHint).toContain(
      "ダブルタップまたは長押し",
    );
  });

  test("formats template values without dropping unknown placeholders", () => {
    expect(
      formatMobileString("Remove {{name}} {{missing}}", { name: "Source" }),
    ).toBe("Remove Source {{missing}}");
    expect(
      formatMobileString(getMobileStrings("ja").search.noSavedMatchesForQuery, {
        query: "Blue Lock",
      }),
    ).toBe("「Blue Lock」に一致する保存済みマンガはありません。");
    expect(
      formatMobileString(getMobileStrings("zh").sourceManager.position, {
        position: 2,
        total: 5,
      }),
    ).toBe("第 2 个，共 5 个");
    expect(
      formatMobileString(
        getMobileStrings("ja").collectionMembership.subtitleForTitle,
        {
          title: "Blue Lock",
        },
      ),
    ).toBe("Blue Lockのコレクションを選択");
    expect(
      formatMobileString(
        getMobileStrings("zh").collectionMembership.saveWithCount,
        {
          count: 3,
        },
      ),
    ).toBe("保存 3 项");
    expect(
      formatMobileString(getMobileStrings("en").sourceManager.selectSource, {
        name: "MangaDex",
        positionLabel: "Position 2 of 5",
      }),
    ).toBe("Select MangaDex, Position 2 of 5");
    expect(
      formatMobileString(getMobileStrings("en").browse.installSourceNamed, {
        name: "MangaDex",
      }),
    ).toBe("Install MangaDex");
    expect(
      formatMobileString(
        getMobileStrings("en").library.collectionChipAccessibility,
        {
          name: "Favorites",
          countLabel: "3 books",
        },
      ),
    ).toBe("Favorites, 3 books");
    expect(
      formatMobileString(
        getMobileStrings("zh").library.collectionMangaAccessibility,
        {
          title: "Blue Lock",
          sourceCountLabel: "2 个源",
        },
      ),
    ).toBe("Blue Lock，2 个源");
    expect(getMobileStrings("en").search.noSourcesSelectedDescription).toBe(
      "Select at least one source to search.",
    );
    expect(
      formatMobileString(getMobileStrings("en").sourceManga.removeDescription, {
        name: "Blue Lock",
      }),
    ).toBe('Are you sure you want to remove "Blue Lock" from your library?');
    expect(
      formatMobileString(getMobileStrings("ja").library.removeCollectionNamed, {
        name: "Favorites",
      }),
    ).toBe("Favoritesを削除");
    expect(
      formatMobileString(getMobileStrings("en").settings.selectSettingOption, {
        title: "Theme",
        option: "Dark",
      }),
    ).toBe("Theme: Dark");
    expect(
      formatMobileString(getMobileStrings("zh").settings.readerPluginSwitch, {
        name: "Dual Reader",
      }),
    ).toBe("启用 Dual Reader");
    expect(getMobileStrings("zh").reader.pluginDualReadName).toBe("双源阅读");
    expect(
      formatMobileString(
        getMobileStrings("en").settings.sourceSettingsSelectOption,
        {
          name: "Image quality",
          option: "High",
        },
      ),
    ).toBe("Set Image quality to High");
    expect(
      formatMobileString(
        getMobileStrings("zh").settings.sourceSettingsToggleOption,
        {
          name: "Languages",
          option: "Japanese",
        },
      ),
    ).toBe("切换 Languages 的 Japanese");
    expect(
      formatMobileString(
        getMobileStrings("ja").settings.editReaderPluginSettings,
        {
          name: "Dual Reader",
        },
      ),
    ).toBe("Dual Readerの設定を編集");
    expect(getMobileStrings("ja").browse.adultSourcesSwitch).toBe(
      "センシティブなコンテンツ",
    );
    expect(
      formatMobileString(getMobileStrings("zh").sourceManager.addSourceResult, {
        title: "Blue Lock",
        source: "MangaDex",
      }),
    ).toBe("从 MangaDex 添加 Blue Lock");
    expect(
      formatMobileString(getMobileStrings("ja").metadataEditor.applyMatch, {
        provider: "AniList",
      }),
    ).toBe("AniListのメタデータ一致を適用");
    expect(
      formatMobileString(
        getMobileStrings("en").metadataEditor.applyMatchField,
        {
          field: "Cover",
          provider: "MAL",
        },
      ),
    ).toBe("Apply Cover from MAL");
    expect(getMobileStrings("en").metadataEditor.chooseCoverImage).toBe(
      "Choose image",
    );
    expect(getMobileStrings("zh").metadataEditor.uploadingCover).toBe(
      "正在上传",
    );
    expect(
      formatMobileString(getMobileStrings("en").metadataEditor.selectStatus, {
        status: "Completed",
      }),
    ).toBe("Set status to Completed");
    expect(
      formatMobileString(
        getMobileStrings("en").metadataEditor.sourceFetchAccessibility,
        {
          source: "MangaDex",
        },
      ),
    ).toBe("Fetch metadata from MangaDex");
    expect(
      formatMobileString(getMobileStrings("ja").metadataEditor.resetField, {
        field: "タイトル",
      }),
    ).toBe("タイトルをリセット");
    expect(getMobileStrings("zh").metadataEditor.coverPreview).toBe("封面预览");
    expect(
      formatMobileString(getMobileStrings("zh").mangaDetail.continueChapter, {
        chapter: "第 12 话",
      }),
    ).toBe("继续阅读 第 12 话");
    expect(
      formatMobileString(getMobileStrings("en").mangaDetail.openChapter, {
        chapter: "Chapter 12",
      }),
    ).toBe("Open Chapter 12");
    expect(
      formatMobileString(getMobileStrings("zh").mangaDetail.selectSource, {
        source: "MangaDex",
      }),
    ).toBe("选择 MangaDex");
    expect(getMobileStrings("ja").sourceManga.removeFromLibrary).toBe(
      "ライブラリから削除",
    );
    expect(
      formatMobileString(getMobileStrings("ja").sourceManga.continueChapter, {
        chapter: "第12話",
      }),
    ).toBe("第12話から続きを読む");
    expect(
      formatMobileString(getMobileStrings("zh").settings.agentVersion, {
        version: "1.2.3",
      }),
    ).toBe("v1.2.3");
    expect(
      formatMobileString(
        getMobileStrings("ja").settings.cloudSyncContinueWith,
        {
          provider: "Apple",
        },
      ),
    ).toBe("Appleで続ける");
    expect(getMobileStrings("en").settings.cloudSyncKeepDataDescription).toBe(
      "You can sign back in anytime to sync again.",
    );
    expect(getMobileStrings("zh").settings.cloudSyncRemoveDataDescription).toBe(
      "你的云端数据将保持安全。",
    );
    expect(
      formatMobileString(getMobileStrings("en").settings.sourceUpdated, {
        name: "MangaDex",
      }),
    ).toBe("Updated source: MangaDex");
    expect(
      formatMobileString(getMobileStrings("zh").settings.sourcesUpdated, {
        count: 2,
        names: "A, B",
      }),
    ).toBe("已更新 2 个来源：A, B");
    expect(
      formatMobileString(getMobileStrings("ja").settings.sourceUpdated, {
        name: "MangaDex",
      }),
    ).toBe("ソースを更新しました: MangaDex");
    expect(
      formatMobileString(
        getMobileStrings("zh").settings.sourceSettingsDecrease,
        {
          name: "Page gap",
        },
      ),
    ).toBe("减少 Page gap");
    expect(
      formatMobileString(getMobileStrings("en").reader.pageValue, {
        page: 3,
        total: 12,
      }),
    ).toBe("Page 3 of 12");
    expect(
      formatMobileString(getMobileStrings("en").reader.stageAccessibility, {
        page: "Page 3 of 12",
        action: getMobileStrings("en").reader.showControls,
      }),
    ).toBe("Page 3 of 12. Show reader controls");
    expect(
      formatMobileString(getMobileStrings("ja").reader.openPlugin, {
        name: "Dual Read",
      }),
    ).toBe("Dual Readリーダープラグインを開く");
    expect(
      formatMobileString(getMobileStrings("zh").reader.chapterAccessibility, {
        direction: getMobileStrings("zh").reader.nextChapter,
        chapter: "第 12 章",
      }),
    ).toBe("下一章：第 12 章");
    expect(
      formatMobileString(
        getMobileStrings("en").sourceBrowse.activeFilterCountOther,
        { count: 3 },
      ),
    ).toBe("3 active filters");
    expect(
      formatMobileString(getMobileStrings("zh").sourceBrowse.openManga, {
        title: "Blue Lock",
      }),
    ).toBe("打开 Blue Lock");
    expect(
      formatMobileString(getMobileStrings("en").sourceBrowse.openListing, {
        title: "Popular",
      }),
    ).toBe("Open Popular listing");
    expect(
      formatMobileString(getMobileStrings("zh").sourceBrowse.openHomeFilter, {
        title: "Latest",
      }),
    ).toBe("应用 Latest 筛选");
    expect(
      formatMobileString(getMobileStrings("ja").sourceBrowse.openLink, {
        title: "Featured",
      }),
    ).toBe("Featuredを開く");
    expect(
      formatMobileString(
        getMobileStrings("en").sourceBrowse.sourceFilterOption,
        {
          filter: "Sort",
          option: `Popular, ${getMobileStrings("en").sourceBrowse.sortDescending}`,
        },
      ),
    ).toBe("Sort: Popular, Descending");
    expect(
      formatMobileString(
        getMobileStrings("zh").sourceBrowse.sourceFilterTextInput,
        {
          filter: "Author",
        },
      ),
    ).toBe("Author 文本筛选");
    expect(
      formatMobileString(getMobileStrings("ja").feedback.noMoreResultsTotal, {
        count: 4,
      }),
    ).toBe("これ以上ありません · 全4件");
  });

  test("formats setting counts for plural and non-plural languages", () => {
    expect(formatMobileSettingsCount(1, getMobileStrings("en"))).toBe(
      "1 setting",
    );
    expect(formatMobileSettingsCount(2, getMobileStrings("en"))).toBe(
      "2 settings",
    );
    expect(formatMobileSettingsCount(2, getMobileStrings("zh"))).toBe(
      "2 项设置",
    );
    expect(getMobileStrings("zh").metadataEditor.statusCompleted).toBe(
      "已完结",
    );
    expect(
      formatMobileString(
        getMobileStrings("en").mangaDetail.chapterCountLiveOther,
        {
          count: 2,
        },
      ),
    ).toBe("2 live chapters");
    expect(
      formatMobileString(
        getMobileStrings("zh").sourceManga.chapterLoadedOther,
        {
          count: 4,
        },
      ),
    ).toBe("已加载 4 个章节。");
    expect(getMobileStrings("ja").settings.agent).toBe("Nemu Agent");
    expect(
      formatMobileString(getMobileStrings("ja").library.mangaSourceCountOther, {
        count: 3,
      }),
    ).toBe("3ソース");
    expect(
      formatMobileString(getMobileStrings("ja").sourceManager.mergeWithTitle, {
        title: "Blue Lock",
      }),
    ).toBe("Blue Lockと統合");
    expect(
      formatMobileString(getMobileStrings("en").reader.pageLoadedOther, {
        count: 8,
      }),
    ).toBe("8 pages loaded.");
    expect(getMobileStrings("ja").sourceBrowse.sourceHome).toBe("ホーム");
    expect(getMobileStrings("en").library.collectionNotFoundTitle).toBe(
      "Collection not found",
    );
    expect(getMobileStrings("zh").library.collectionNotFoundDescription).toBe(
      "这个收藏夹可能已经被删除。",
    );
  });
});

describe("mobile i18n reading direction", () => {
  test("the Auto segment and its one-line footnote stay short", () => {
    const words = (language: "en" | "zh" | "ja") => getMobileStrings(language).reader;
    expect(words("en").automatic).toBe("Auto");
    expect(words("zh").automatic).toBe("自动");
    expect(words("ja").automatic).toBe("自動");
    expect(words("en").readingModeFooter).toBe("Auto follows each title's source.");
    expect(words("zh").readingModeFooter).toBe("自动：按来源的方向阅读。");
    expect(words("ja").readingModeFooter).toBe("自動：ソースに合わせた向きで読みます。");
  });
});

describe("mobile i18n sheet titles", () => {
  test("Add Directory and Filter stay short enough for the Duo's outer display", () => {
    const browse = (language: "en" | "zh" | "ja") => getMobileStrings(language).browse;
    expect(browse("en").addSourceDirectory).toBe("Add Directory");
    expect(browse("zh").addSourceDirectory).toBe("添加目录");
    expect(browse("ja").addSourceDirectory).toBe("ディレクトリを追加");
    expect(browse("en").languageFilter).toBe("Filter");
    expect(browse("zh").languageFilter).toBe("筛选");
    expect(browse("ja").languageFilter).toBe("フィルター");
  });
});

describe("mobile i18n module budget", () => {
  // The three locale catalogs live in `mobileI18n.{en,zh,ja}.ts` and are
  // `require`d lazily. This stem must stay types + helpers only: anything that
  // lands here is evaluated on cold start (and in every worklet runtime).
  const MOBILE_I18N_STEM_MAX_BYTES = 60 * 1024;

  test("keeps the eagerly evaluated stem free of locale catalogs", () => {
    const stem = path.join(import.meta.dir, "mobileI18n.ts");
    expect(statSync(stem).size).toBeLessThanOrEqual(
      MOBILE_I18N_STEM_MAX_BYTES,
    );
  });

  test("each locale catalog lives in its own module", () => {
    for (const locale of ["en", "zh", "ja"] as const) {
      const file = path.join(import.meta.dir, `mobileI18n.${locale}.ts`);
      expect(statSync(file).size).toBeGreaterThan(1024);
    }
  });

  test("the source reorder hint names the arrow buttons, not dragging", () => {
    // Source rows reorder with chevron buttons; there is no drag gesture.
    expect(getMobileStrings("en").sourceManager.reorderHint).toBe("Use the arrows to reorder");
    expect(getMobileStrings("ja").sourceManager.reorderHint).toBe("矢印で並べ替え");
    expect(getMobileStrings("zh").sourceManager.reorderHint).toBe("使用箭头调整顺序");
  });

  test("the standalone refresh-failure detail carries no leading separator", () => {
    for (const locale of ["en", "ja", "zh"] as const) {
      const feedback = getMobileStrings(locale).feedback;
      expect(feedback.libraryRefreshUnavailableDetail).not.toMatch(/^\s*·/);
    }
  });
});
