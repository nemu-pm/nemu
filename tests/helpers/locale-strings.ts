import path from "node:path";

// Shared helpers for the copy audits in tests/: they read the web JSON catalogs and the
// mobile TypeScript catalogs so one test can look at both platforms at once.

export type LocaleCode = "en" | "zh" | "ja";
export const LOCALE_CODES: readonly LocaleCode[] = ["en", "zh", "ja"];

export type Catalog = Record<string, unknown>;
export type Catalogs = Record<LocaleCode, Catalog>;

export const PROJECT_ROOT = path.join(import.meta.dir, "..", "..");

export function* walkStrings(
  node: unknown,
  prefix = "",
): Generator<{ key: string; value: string }> {
  if (typeof node === "string") {
    yield { key: prefix, value: node };
    return;
  }
  if (!node || typeof node !== "object") return;
  for (const [segment, child] of Object.entries(node)) {
    yield* walkStrings(child, prefix ? `${prefix}.${segment}` : segment);
  }
}

export function flattenStrings(node: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const { key, value } of walkStrings(node)) out.set(key, value);
  return out;
}

export function interpolationKeys(value: string): string[] {
  return [...value.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]!).sort();
}

export async function loadWebCatalogs(): Promise<Catalogs> {
  const load = (locale: LocaleCode) =>
    Bun.file(path.join(PROJECT_ROOT, "src/locales", `${locale}.json`)).json() as Promise<Catalog>;
  return { en: await load("en"), zh: await load("zh"), ja: await load("ja") };
}

// The mobile catalogs are TypeScript modules in the mobile package. They are imported by
// path at runtime so the root tsconfig (which only covers src/) does not have to resolve them.
export async function loadMobileCatalogs(): Promise<Catalogs> {
  const load = async (locale: LocaleCode, exportName: string) => {
    const file = path.join(PROJECT_ROOT, "apps/mobile/src/lib", `mobileI18n.${locale}.ts`);
    const module = (await import(file)) as Record<string, Catalog>;
    const catalog = module[exportName];
    if (!catalog) throw new Error(`${file} does not export ${exportName}`);
    return catalog;
  };
  return {
    en: await load("en", "mobileStringsEn"),
    zh: await load("zh", "mobileStringsZh"),
    ja: await load("ja", "mobileStringsJa"),
  };
}
