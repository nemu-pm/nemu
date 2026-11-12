import { describe, expect, test } from "bun:test";
import {
  LOCALE_CODES,
  loadMobileCatalogs,
  loadWebCatalogs,
  walkStrings,
  type Catalogs,
  type LocaleCode,
} from "./helpers/locale-strings";

// Notes under settings and other explanatory copy state what a control does. They do not
// reassure the reader with what nemu never does ("Never what you read", "not synced") and
// they do not justify a toggle with what it does for us ("so we can"). The audit runs over
// web and mobile in en, zh and ja so a rewrite on one platform is not forgotten on the other.

type Rule = { pattern: RegExp; rule: string };

const RULES: Record<LocaleCode, Rule[]> = {
  en: [
    { pattern: /\bNever\b/, rule: "no 'Never …' disclaimer" },
    { pattern: /\bnever leaves?\b/i, rule: "no 'never leaves' disclaimer" },
    { pattern: /\bnot synced\b/i, rule: "no 'not synced' disclaimer" },
    { pattern: /\bso we can\b/i, rule: "no 'so we can …' justification" },
  ],
  zh: [
    { pattern: /不会/, rule: "no '不会…' disclaimer" },
    { pattern: /不含/, rule: "no '不含…' disclaimer" },
    { pattern: /帮助我们/, rule: "no '帮助我们…' justification" },
  ],
  ja: [
    { pattern: /役立て/, rule: "no '…役立て' justification" },
    { pattern: /同期されません/, rule: "no '同期されません' disclaimer" },
    { pattern: /送信されません/, rule: "no '送信されません' disclaimer" },
    { pattern: /含まれません/, rule: "no '含まれません' disclaimer" },
    { pattern: /保存されません/, rule: "no '保存されません' disclaimer" },
  ],
};

// Only explanatory copy is audited: a key whose last segment reads like a note.
const NOTE_KEY =
  /(hint|description|footer|footnote|note|subtitle|caption|body|helper|explainer|summary)/i;

// Existing copy that still breaks a rule. Rewrite one and delete its line; never add.
const KNOWN_VIOLATIONS = new Set([
  "web:en:settings.shareCrashReportsDescription",
  "web:zh:settings.shareCrashReportsDescription",
  "web:zh:clearData.clearCacheDescription",
  "mobile:zh:common.sourceDisabledDescription",
  "mobile:zh:reader.pluginJapaneseLearningRecognitionEngineDescription",
  "mobile:zh:settings.storageFootnote",
  "mobile:zh:settings.sourceDirectoriesFooter",
  "mobile:zh:settings.autoUpdateSourcesFooter",
  "mobile:zh:aiConsent.bodyBefore",
]);

type Violation = { id: string; rule: string; value: string };

function audit(platform: string, catalogs: Catalogs): Violation[] {
  const violations: Violation[] = [];
  for (const locale of LOCALE_CODES) {
    for (const { key, value } of walkStrings(catalogs[locale])) {
      if (!NOTE_KEY.test(key.split(".").pop()!)) continue;
      const broken = RULES[locale].find(({ pattern }) => pattern.test(value));
      if (broken) violations.push({ id: `${platform}:${locale}:${key}`, rule: broken.rule, value });
    }
  }
  return violations;
}

async function auditBothPlatforms(): Promise<Violation[]> {
  return [
    ...audit("web", await loadWebCatalogs()),
    ...audit("mobile", await loadMobileCatalogs()),
  ];
}

describe("settings note copy rules", () => {
  test("no new note reassures or justifies", async () => {
    const fresh = (await auditBothPlatforms()).filter(({ id }) => !KNOWN_VIOLATIONS.has(id));
    expect(fresh.map(({ id, rule, value }) => `${id} (${rule}): ${value}`)).toEqual([]);
  });

  test("the known list only names copy that still breaks a rule", async () => {
    const current = new Set((await auditBothPlatforms()).map(({ id }) => id));
    const stale = [...KNOWN_VIOLATIONS].filter((id) => !current.has(id));
    expect(stale, "rewritten now; remove from KNOWN_VIOLATIONS").toEqual([]);
  });
});
