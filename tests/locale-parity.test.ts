import { describe, expect, test } from "bun:test";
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
const UNTRANSLATED_KEYS = new Set([
  "library.mangaNotFound",
  "library.noActiveSource",
  "library.sources",
  "library.active",
  "library.setActive",
  "import.title",
  "import.description",
  "import.confirm",
  "import.skip",
]);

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

  test("the untranslated list only names keys that are still untranslated", async () => {
    const catalogs = await loadWebCatalogs();
    const localized = TRANSLATED_LOCALES.map((locale) => flattenStrings(catalogs[locale]));
    const stale = [...UNTRANSLATED_KEYS].filter((key) =>
      localized.every((catalog) => catalog.has(key)),
    );
    expect(stale, "translated now; remove from UNTRANSLATED_KEYS").toEqual([]);
  });
});
