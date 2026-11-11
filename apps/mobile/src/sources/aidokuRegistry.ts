import type { SourcePackageMetadata } from "@/data/schema";
import { mobileNativeFetch } from "./mobileNativeHttp";
import type { AidokuRegistryDefinition } from "@nemu/core/sources";
import { sha256Bytes } from "@nemu/core";
import { throwIfMobileNativeHttpAborted } from "./mobileNativeHttpAbort";
import { isReservedSourceId } from "@/lib/selfHosted/policy";
import { assertAidokuSourcePackageIdentity } from "./sourcePackageCacheTypes";

// Re-export the shared type so existing `import { type AidokuRegistryDefinition
// } from "./aidokuRegistry"` call sites (incl. the test fixture) keep working.
export type { AidokuRegistryDefinition };

export type MobileRegistrySource = {
  id: string;
  registryId: string;
  registryName: string;
  sourceKind?: "aidoku" | "tachiyomi";
  name: string;
  version: number;
  icon?: string;
  downloadUrl?: string;
  languages?: string[];
  contentRating?: number;
  hasAuthentication?: boolean;
  hasCloudflare?: boolean;
  /** SPDX-style licence of the content, e.g. "CC-BY-4.0" (nemu recommended directory). */
  contentLicense?: string;
  packageMetadata?: SourcePackageMetadata | null;
};

type RegistryIndexSource = Record<string, unknown>;

export const MOBILE_AIDOKU_REGISTRY_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
export const MOBILE_AIDOKU_REGISTRY_MAX_SOURCES = 2_048;
const MOBILE_AIDOKU_REGISTRY_MAX_ID_LENGTH = 256;
const MOBILE_AIDOKU_REGISTRY_MAX_NAME_LENGTH = 512;
const MOBILE_AIDOKU_REGISTRY_MAX_URL_LENGTH = 8_192;
const MOBILE_AIDOKU_REGISTRY_MAX_LANGUAGES = 64;
const MOBILE_AIDOKU_REGISTRY_MAX_LICENSE_LENGTH = 64;
const MOBILE_AIDOKU_REGISTRY_MAX_LANGUAGE_LENGTH = 64;

export function makeSourceKey(registryId: string, sourceId: string): string {
  return `${registryId}:${sourceId}`;
}

export function makeAixCacheKey(registryId: string, sourceId: string): string {
  return `aix:${encodeURIComponent(registryId)}:${encodeURIComponent(sourceId)}`;
}

function sha256Hex(value: string): string {
  return Array.from(sha256Bytes(new TextEncoder().encode(value)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * Executable packages use immutable artifact keys. Keeping version and the
 * canonical download/content identity in the digest prevents a late download
 * for v1 from overwriting the file referenced by an already-installed v2.
 */
export function makeAixArtifactCacheKey({
  artifactIdentity,
  registryId,
  sourceId,
  version,
}: {
  artifactIdentity: string;
  registryId: string;
  sourceId: string;
  version: number;
}): string {
  return `aix:${sha256Hex(
    JSON.stringify([registryId, sourceId, version, artifactIdentity]),
  )}`;
}

/** True only for immutable, content-identity-bound AIX cache keys. */
export function isAixArtifactCacheKey(value: string): boolean {
  return /^aix:[0-9a-f]{64}$/.test(value);
}

/**
 * A cached Aidoku package carries validated metadata naming the registry
 * entry's source and version, under an immutable artifact key. Tachiyomi
 * extensions carry neither.
 */
export function assertCachedAidokuSourcePackage(
  source: Pick<MobileRegistrySource, "id" | "version" | "sourceKind">,
  packageCacheKey: string,
  metadata: SourcePackageMetadata | null,
): void {
  if (source.sourceKind === "tachiyomi") return;
  if (!metadata) {
    throw new Error("The cached AIX package is missing validated metadata.");
  }
  assertAidokuSourcePackageIdentity(source, metadata);
  if (!isAixArtifactCacheKey(packageCacheKey)) {
    throw new Error("The cached AIX package does not use an immutable artifact key.");
  }
}

function decodeSourceKeyPart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function parseSourceKey(key: string): {
  registryId: string;
  sourceId: string;
} {
  const index = key.indexOf(":");
  if (index < 0)
    return { registryId: "unknown", sourceId: decodeSourceKeyPart(key) };
  return {
    registryId: decodeSourceKeyPart(key.slice(0, index)),
    sourceId: decodeSourceKeyPart(key.slice(index + 1)),
  };
}

function baseUrlFor(indexUrl: string): string {
  return indexUrl.replace(/\/[^/]+$/, "");
}

function absoluteUrl(baseUrl: string, path: unknown): string | undefined {
  if (
    typeof path !== "string" ||
    path.length === 0 ||
    path.length > MOBILE_AIDOKU_REGISTRY_MAX_URL_LENGTH
  ) {
    return undefined;
  }
  try {
    const url = new URL(path, `${baseUrl}/`);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      url.toString().length > MOBILE_AIDOKU_REGISTRY_MAX_URL_LENGTH
    ) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

function absoluteExecutableUrl(
  baseUrl: string,
  path: unknown,
): string | undefined {
  const url = absoluteUrl(baseUrl, path);
  return url && new URL(url).protocol === "https:" ? url : undefined;
}

function normalizeLanguages(source: RegistryIndexSource): string[] | undefined {
  const rawLanguages = Array.isArray(source.languages)
    ? source.languages
    : typeof source.lang === "string"
      ? [source.lang]
      : [];
  const normalized = rawLanguages
    .slice(0, MOBILE_AIDOKU_REGISTRY_MAX_LANGUAGES)
    .filter(
      (lang): lang is string =>
        typeof lang === "string" &&
        lang.length > 0 &&
        lang.length <= MOBILE_AIDOKU_REGISTRY_MAX_LANGUAGE_LENGTH,
    )
    .map((lang) => lang.toLowerCase().replace("_", "-"));

  return normalized.length > 0 ? normalized : undefined;
}

/**
 * The Aidoku app version the bundled runtime (`@nemu.pm/aidoku-runtime`,
 * which went through the Aidoku 0.9 compatibility program from 0.11 on)
 * implements. aidoku-js declares no version of its own, so this is that
 * program's target. Entries that declare a newer `minAppVersion`, or an older
 * `maxAppVersion`, are left out of the catalog the way Aidoku leaves them out;
 * bump it together with the runtime when it adopts a newer Aidoku.
 */
export const MOBILE_AIDOKU_COMPATIBLE_APP_VERSION = "0.9.0";

function versionParts(value: string): number[] {
  return value
    .trim()
    .replace(/^v/i, "")
    .split(".")
    .map((part) => {
      const parsed = Number.parseInt(part, 10);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    });
}

export function compareAidokuAppVersions(a: string, b: string): number {
  const left = versionParts(a);
  const right = versionParts(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

function isCompatibleWithAppVersion(
  source: RegistryIndexSource,
  appVersion: string,
): boolean {
  const { minAppVersion, maxAppVersion } = source;
  if (
    typeof minAppVersion === "string" &&
    minAppVersion.length <= 32 &&
    compareAidokuAppVersions(appVersion, minAppVersion) < 0
  ) {
    return false;
  }
  if (
    typeof maxAppVersion === "string" &&
    maxAppVersion.length <= 32 &&
    compareAidokuAppVersions(appVersion, maxAppVersion) > 0
  ) {
    return false;
  }
  return true;
}

function readBoolean(
  source: RegistryIndexSource,
  keys: string[],
): boolean | undefined {
  for (const key of keys) {
    if (source[key] === true) return true;
    if (source[key] === false) return false;
  }
  return undefined;
}

function readSources(data: unknown): RegistryIndexSource[] {
  let sources: unknown[];
  if (Array.isArray(data)) {
    sources = data;
  } else if (
    data &&
    typeof data === "object" &&
    Array.isArray((data as { sources?: unknown }).sources)
  ) {
    sources = (data as { sources: unknown[] }).sources;
  } else {
    return [];
  }
  if (sources.length > MOBILE_AIDOKU_REGISTRY_MAX_SOURCES) {
    throw new Error(
      `Registry exceeds the ${MOBILE_AIDOKU_REGISTRY_MAX_SOURCES} source safety limit.`,
    );
  }
  return sources.filter(
    (item): item is RegistryIndexSource =>
      !!item && typeof item === "object" && !Array.isArray(item),
  );
}

export type AidokuRegistryIndex = {
  /** Optional display name the index publishes for itself. */
  name?: string;
  sources: MobileRegistrySource[];
  /**
   * Entries left out because they need a newer (or older) app than the
   * bundled runtime implements; set when any were.
   */
  incompatibleCount?: number;
};

export async function fetchAidokuRegistryIndex(
  registry: AidokuRegistryDefinition,
  options: { signal?: AbortSignal } = {},
): Promise<AidokuRegistryIndex> {
  const response = await mobileNativeFetch(registry.indexUrl, {
    responseMode: "text",
    maxResponseBytes: MOBILE_AIDOKU_REGISTRY_MAX_RESPONSE_BYTES,
    requireHttps: true,
    signal: options.signal,
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${registry.name}: ${response.status}`);
  }

  return parseAidokuRegistryIndex(registry, await response.json());
}

export async function fetchAidokuRegistrySources(
  registry: AidokuRegistryDefinition,
  options: { signal?: AbortSignal } = {},
): Promise<MobileRegistrySource[]> {
  return (await fetchAidokuRegistryIndex(registry, options)).sources;
}

/** Pure half of the fetch: also used for the bundled fallback snapshot. */
export function parseAidokuRegistryIndex(
  registry: AidokuRegistryDefinition,
  data: unknown,
  options: { appVersion?: string } = {},
): AidokuRegistryIndex {
  const baseUrl = baseUrlFor(registry.indexUrl);
  const appVersion = options.appVersion ?? MOBILE_AIDOKU_COMPATIBLE_APP_VERSION;

  const rawName = (data as { name?: unknown } | null)?.name;
  const indexName =
    typeof rawName === "string" &&
    rawName.trim().length > 0 &&
    rawName.length <= MOBILE_AIDOKU_REGISTRY_MAX_NAME_LENGTH
      ? rawName.trim()
      : undefined;
  let incompatibleCount = 0;
  const sources = readSources(data)
    .map((source): MobileRegistrySource | null => {
      const id =
        typeof source.id === "string" &&
        source.id.length > 0 &&
        source.id.length <= MOBILE_AIDOKU_REGISTRY_MAX_ID_LENGTH
          ? source.id
          : null;
      const name =
        typeof source.name === "string" &&
        source.name.length > 0 &&
        source.name.length <= MOBILE_AIDOKU_REGISTRY_MAX_NAME_LENGTH
          ? source.name
          : id;
      const version =
        typeof source.version === "number" &&
        Number.isSafeInteger(source.version) &&
        source.version >= 0
          ? source.version
          : 1;
      if (!id || !name) return null;
      // Ids of the app's built-in sources are never listable by a directory.
      if (isReservedSourceId(id)) return null;
      if (!isCompatibleWithAppVersion(source, appVersion)) {
        incompatibleCount += 1;
        return null;
      }

      const iconPath =
        source.iconURL ??
        (typeof source.icon === "string" ? `icons/${source.icon}` : undefined);
      const downloadPath =
        source.downloadURL ??
        (typeof source.file === "string"
          ? `sources/${source.file}`
          : undefined);
      const rating =
        typeof source.contentRating === "number"
          ? source.contentRating
          : source.nsfw === true
            ? 2
            : source.nsfw === false
              ? 0
              : undefined;
      const hasAuthentication = readBoolean(source, [
        "hasAuthentication",
        "requiresAuthentication",
        "hasWebView",
      ]);
      const hasCloudflare = readBoolean(source, [
        "hasCloudflare",
        "cloudflare",
      ]);

      const contentLicense =
        typeof source.contentLicense === "string" &&
        /^[A-Za-z0-9.+-]{1,64}$/.test(source.contentLicense) &&
        source.contentLicense.length <= MOBILE_AIDOKU_REGISTRY_MAX_LICENSE_LENGTH
          ? source.contentLicense
          : undefined;

      return {
        id,
        registryId: registry.id,
        registryName: registry.name,
        name,
        version,
        icon: absoluteUrl(baseUrl, iconPath),
        downloadUrl: absoluteExecutableUrl(baseUrl, downloadPath),
        languages: normalizeLanguages(source),
        contentRating: rating,
        ...(hasAuthentication == null ? {} : { hasAuthentication }),
        ...(hasCloudflare == null ? {} : { hasCloudflare }),
        ...(contentLicense ? { contentLicense } : {}),
      };
    })
    .filter((source): source is MobileRegistrySource => source !== null);
  return {
    ...(indexName ? { name: indexName } : {}),
    sources,
    ...(incompatibleCount > 0 ? { incompatibleCount } : {}),
  };
}

export type AidokuRegistryFetchResult = {
  registryId: string;
  ok: boolean;
  sourceCount: number;
  error?: string;
  /** The display name the index publishes for itself, when it has one. */
  indexName?: string;
};

export async function fetchAllAidokuRegistrySources(
  registries: readonly AidokuRegistryDefinition[],
  options: {
    signal?: AbortSignal;
    /** One entry per directory, in input order — failures included. */
    onResults?: (results: AidokuRegistryFetchResult[]) => void;
  } = {},
): Promise<MobileRegistrySource[]> {
  throwIfMobileNativeHttpAborted(options.signal);
  const results = await Promise.allSettled(
    registries.map((registry) =>
      fetchAidokuRegistryIndex(registry, options),
    ),
  );
  throwIfMobileNativeHttpAborted(options.signal);
  const sources: MobileRegistrySource[] = [];
  const errors = new Set<string>();
  const report: AidokuRegistryFetchResult[] = [];

  results.forEach((result, index) => {
    const registryId = registries[index]!.id;
    if (result.status === "fulfilled") {
      sources.push(...result.value.sources);
      report.push({
        registryId,
        ok: true,
        sourceCount: result.value.sources.length,
        ...(result.value.name ? { indexName: result.value.name } : {}),
      });
    } else {
      const message =
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
      errors.add(message);
      report.push({ registryId, ok: false, sourceCount: 0, error: message });
    }
  });
  options.onResults?.(report);

  if (sources.length === 0 && errors.size > 0) {
    throw new Error([...errors].join("\n"));
  }

  return sources.sort((a, b) => {
    const aPrimary = a.languages?.[0] ?? "zz";
    const bPrimary = b.languages?.[0] ?? "zz";
    if (aPrimary !== bPrimary) return aPrimary.localeCompare(bPrimary);
    return a.name.localeCompare(b.name);
  });
}
