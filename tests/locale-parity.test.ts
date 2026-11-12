import { describe, expect, test } from "bun:test";
import { createInstance } from "i18next";
import {
  flattenStrings,
  interpolationKeys,
  loadWebCatalogs,
  type LocaleCode,
} from "./helpers/locale-strings";

// The web catalogs are plain JSON, so nothing stops a key from landing in en.json alone.
// This mirrors the mobile catalog audit (apps/mobile/src/lib/mobileI18n.test.ts): every
// locale carries the same keys with the same {{placeholders}}.

// The privacy policy is published in English only.
const ENGLISH_ONLY_PREFIXES = ["privacy."];

// Keys still waiting for a zh/ja translation. Translate one and delete its line; never add.
const UNTRANSLATED_KEYS = new Set<string>([]);

const TRANSLATED_LOCALES: readonly LocaleCode[] = ["zh", "ja"];

function isEnglishOnly(key: string): boolean {
  return (
    UNTRANSLATED_KEYS.has(key) ||
    ENGLISH_ONLY_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

describe("web locale parity", () => {
  test("zh and ja define every English key", async () => {
    const catalogs = await loadWebCatalogs();
    const english = flattenStrings(catalogs.en);
    for (const locale of TRANSLATED_LOCALES) {
      const localized = flattenStrings(catalogs[locale]);
      const missing = [...english.keys()].filter(
        (key) => !localized.has(key) && !isEnglishOnly(key),
      );
      expect(missing, `${locale}.json is missing keys`).toEqual([]);
    }
  });

  test("zh and ja have no keys that English lacks", async () => {
    const catalogs = await loadWebCatalogs();
    const english = flattenStrings(catalogs.en);
    for (const locale of TRANSLATED_LOCALES) {
      const extra = [...flattenStrings(catalogs[locale]).keys()].filter(
        (key) => !english.has(key),
      );
      expect(extra, `${locale}.json has keys en.json lacks`).toEqual([]);
    }
  });

  test("every translation keeps the English placeholders", async () => {
    const catalogs = await loadWebCatalogs();
    const english = flattenStrings(catalogs.en);
    for (const locale of TRANSLATED_LOCALES) {
      const localized = flattenStrings(catalogs[locale]);
      const mismatched = [...english]
        .filter(([key, value]) => {
          const translation = localized.get(key);
          return (
            translation !== undefined &&
            interpolationKeys(translation).join(",") !== interpolationKeys(value).join(",")
          );
        })
        .map(([key]) => key);
      expect(mismatched, `${locale}.json placeholders differ from en.json`).toEqual([]);
    }
  });

  test("the untranslated list only names English keys that are still untranslated", async () => {
    const catalogs = await loadWebCatalogs();
    const english = flattenStrings(catalogs.en);
    const localized = TRANSLATED_LOCALES.map((locale) => flattenStrings(catalogs[locale]));
    const stale = [...UNTRANSLATED_KEYS].filter(
      (key) => !english.has(key) || localized.every((catalog) => catalog.has(key)),
    );
    expect(stale, "translated or deleted now; remove from UNTRANSLATED_KEYS").toEqual([]);
  });

  test("plural keys use the _one/_other suffixes, not the i18next v3 _plural", async () => {
    // i18next 21+ resolves plurals through Intl.PluralRules (`key_one`, `key_other`). A
    // `key_plural` is never read, so "2 sources" falls back to the singular "2 source".
    const catalogs = await loadWebCatalogs();
    for (const locale of ["en", ...TRANSLATED_LOCALES] as const) {
      const legacy = [...flattenStrings(catalogs[locale]).keys()].filter((key) =>
        key.endsWith("_plural"),
      );
      expect(legacy, `${locale}.json has v3 plural keys`).toEqual([]);
    }
  });

  test("a count renders the plural form", async () => {
    const catalogs = await loadWebCatalogs();
    const i18n = createInstance();
    await i18n.init({
      resources: {
        en: { translation: catalogs.en },
        zh: { translation: catalogs.zh },
        ja: { translation: catalogs.ja },
      },
      lng: "en",
      fallbackLng: "en",
      interpolation: { escapeValue: false },
    });
    expect(i18n.t("sources.merge.sourcesCount", { count: 1 })).toBe("1 source");
    expect(i18n.t("sources.merge.sourcesCount", { count: 2 })).toBe("2 sources");
    expect(i18n.t("sources.merge.sourcesCount", { count: 2, lng: "zh" })).toBe("2 个来源");
    expect(i18n.t("sources.merge.sourcesCount", { count: 2, lng: "ja" })).toBe("2ソース");
  });
});
