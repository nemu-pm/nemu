// Keep this import first: it installs the standards polyfills (base64, text
// encoding, URL) that `@nemu.pm/aidoku-runtime`'s dependencies read while
// their modules initialise. ESM evaluates imports in source order.
import { probeAidokuSandboxGlobals } from "./aidokuSandboxGlobals";
import {
  CloudflareBlockedError,
  createLoadSource,
  extractAix,
  type AidokuSource,
  type Chapter,
  type FilterValue,
  type HomeLayout,
  type HttpBridge,
  type HttpRequest,
  type HttpResponse,
  type Listing,
  type Manga,
  type SourceManifest,
  type SourceComponents,
} from "@nemu.pm/aidoku-runtime";
import {
  MAX_ABSOLUTE_CORE_SETTING_NUMBER,
  MAX_CORE_SETTING_DEPTH,
  MAX_CORE_SETTING_KEY_LENGTH,
  MAX_CORE_SETTING_LIST_ITEMS,
  MAX_CORE_SETTING_NODES,
  MAX_CORE_SETTING_SCHEMA_STRING_CHARS,
  MAX_CORE_SETTING_STRING_LENGTH,
  MAX_CORE_SETTING_URL_LENGTH,
  isUnsafeSettingTextCodePoint,
  sanitizeSourceSettingValues,
} from "@nemu/core";
import {
  createAidokuSandboxCanvasModule,
  decodeAidokuSandboxCanvasPlan,
  SANDBOX_IMAGE_MAX_COMPRESSED_BYTES,
} from "./aidokuSandboxCanvas";
import {
  appendSandboxJsResult,
  createSandboxJsEvaluator,
  createSandboxJsReplayState,
  SandboxJsControlError,
  type SandboxJsReplayState,
} from "./aidokuSandboxJs";
import { prepareMobileAidokuWasm } from "./aidokuWasmSafety";
import {
  decodeSandboxPersistedSettings,
  SandboxSettingsTransaction,
  type SandboxJsonRecord,
} from "./aidokuSandboxSettings";

declare const android:
  | {
      consumeNamedDataAsArrayBuffer(name: string): Promise<ArrayBuffer>;
      getNamedPort(name: string): Promise<{
        postMessage(value: ArrayBuffer): void;
        close(): void;
      }>;
    }
  | undefined;

// The JS session cache retains six entries, but it must construct a replacement
// before it can evict the previous LRU entry. Background metadata refresh can
// also pin several evicted entries until their current operation finishes.
// Keep enough descriptors for that bounded overlap; the aggregate extracted
// package budget below remains the controlling memory ceiling.
const MAX_SESSIONS = 32;
const MAX_OPERATIONS = 1;
const MAX_SOURCE_KEY_LENGTH = 512;
const MAX_SETTINGS_JSON_LENGTH = 256 * 1024;
const MAX_OPERATION_JSON_LENGTH = 2 * 1024 * 1024;
const MAX_REQUEST_URL_LENGTH = 16 * 1024;
const MAX_REQUEST_HEADERS = 96;
const MAX_REQUEST_HEADER_BYTES = 64 * 1024;
const MAX_REQUEST_BODY_LENGTH = 2 * 1024 * 1024;
const MAX_AIX_PACKAGE_BYTES = 32 * 1024 * 1024;
const MAX_SESSION_BYTES_TOTAL = 32 * 1024 * 1024;
const MAX_REPLAY_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_REPLAY_BYTES_TOTAL = 32 * 1024 * 1024;

type JsonRecord = Record<string, unknown>;

type SandboxSession = {
  id: string;
  sourceKey: string;
  components: SourceComponents;
  compiledModule: WebAssembly.Module;
  memoryByteLength: number;
  persistedSettings: SandboxJsonRecord;
  userSettings: JsonRecord;
  imageProcessorTransportAvailable: boolean;
  // The native host answers `js-eval` suspensions in an isolated engine (iOS).
  // Without one the runtime's built-in evaluator runs in this isolate.
  hostJsEvaluatorAvailable: boolean;
};

type NormalizedRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
};

/**
 * One recorded answer to a source request: the server's response, or the
 * transport failure (timeout, reset, unreachable host) the native host hit.
 * A failure is thrown from the bridge, which the runtime's `net.send` turns
 * into a `RequestError` the source handles itself — as Aidoku does — so a
 * source can fall through to its next domain instead of the whole operation
 * aborting.
 */
type ReplayResponse =
  | { request: NormalizedRequest; response: HttpResponse; failure?: never }
  | { request: NormalizedRequest; failure: string; response?: never };

const MAX_REPLAY_FAILURE_LENGTH = 512;

export class AidokuReplayTransportError extends Error {
  constructor(detail: string) {
    super(detail || "Aidoku HTTP request failed.");
    this.name = "AidokuReplayTransportError";
  }
}

type SandboxOperation = SandboxJsReplayState & {
  id: string;
  sessionId: string;
  input: JsonRecord;
  startedAt: number;
  replay: ReplayResponse[];
  replayByteLength: number;
  pendingRequest: { cursor: number; request: NormalizedRequest } | null;
  imageBytes: Uint8Array | null;
};

type SandboxCapabilities = {
  id: string;
  staticListings: Listing[];
  hasListingProvider: boolean;
  hasHomeProvider: boolean;
  hasListings: boolean;
  isOnlySearch: boolean;
  handlesBasicLogin: boolean;
  handlesWebLogin: boolean;
  hasImageRequestProvider: boolean;
  hasImageProcessor: boolean;
  hasCoverImageProcessor: boolean;
};

const sessions = new Map<string, SandboxSession>();
const operations = new Map<string, SandboxOperation>();

class ReplayControlError extends CloudflareBlockedError {
  constructor(
    readonly control: "request-needed" | "replay-mismatch",
    readonly cursor: number,
    readonly request: NormalizedRequest,
    message?: string,
  ) {
    super(request.url, 0);
    this.name = "AidokuReplayControlError";
    if (message) this.message = message;
  }
}

function boundedErrorMessage(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  return detail.slice(0, 2_048) || "The isolated Aidoku runtime failed.";
}

/**
 * Errors whose identity has to survive the flattening to a JSON envelope.
 *
 * `AidokuResultError` is how the runtime now reports "the source itself
 * failed", and `CloudflareBlockedError` is how it reports a challenge, so the
 * React Native side has to be able to tell them apart from a decode bug. The
 * set is closed on purpose: a hostile source must not be able to make the host
 * reconstruct an arbitrary error class.
 */
const PROPAGATED_ERROR_NAMES = new Set([
  "AidokuResultError",
  "CloudflareBlockedError",
]);

const PROPAGATED_ERROR_URL_FIELDS = {
  url: "errorUrl",
  host: "errorHost",
  userAgent: "errorUserAgent",
} as const;

function boundedErrorIdentity(error: unknown): JsonRecord {
  if (!(error instanceof Error) || !PROPAGATED_ERROR_NAMES.has(error.name)) {
    return {};
  }
  const identity: JsonRecord = { errorName: error.name };
  const code = (error as { code?: unknown }).code;
  if (typeof code === "number" && Number.isSafeInteger(code)) {
    identity.errorCode = code;
  }
  for (const [field, key] of Object.entries(PROPAGATED_ERROR_URL_FIELDS)) {
    const value = (error as unknown as Record<string, unknown>)[field];
    if (typeof value === "string" && value.length > 0) {
      identity[key] = value.slice(0, MAX_REQUEST_URL_LENGTH);
    }
  }
  return identity;
}

/**
 * Image-processing rounds, which arrive over the image transport.
 *
 * The native sandbox managers forward the caller's `kind` when it is one of
 * these two and otherwise stamp `process-page-image`, so anything reaching
 * this isolate over that transport is already one of the two image rounds.
 */
function isImageProcessingOperation(input: JsonRecord): boolean {
  return (
    input.kind === "process-page-image" || input.kind === "process-cover-image"
  );
}

function result(value: JsonRecord): string {
  return JSON.stringify(value);
}

function success(
  value: unknown,
  settingsPatch: Record<string, unknown> = {},
): string {
  // Convex/React Native bridge values cannot carry `undefined`, functions, or
  // object prototypes. Aidoku results are data-only; JSON normalization also
  // prevents a hostile source from returning an exotic host object.
  const normalized = JSON.parse(JSON.stringify(value ?? null)) as unknown;
  return result({ status: "complete", value: normalized, settingsPatch });
}

function assertPlainRecord(value: unknown, label: string): JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value as JsonRecord;
}

function assertString(
  value: unknown,
  label: string,
  maxLength = 4_096,
): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maxLength
  ) {
    throw new Error(`${label} is invalid.`);
  }
  return value;
}

function normalizeStringMap(
  value: unknown,
  label: string,
  maxEntries: number,
  maxBytes: number,
): Record<string, string> {
  const entries = Object.entries(assertPlainRecord(value, label));
  if (entries.length > maxEntries) {
    throw new Error(`${label} has too many entries.`);
  }
  const normalized: Record<string, string> = {};
  let totalBytes = 0;
  for (const [rawKey, rawValue] of entries) {
    if (typeof rawValue !== "string") {
      throw new Error(`${label} contains an invalid value.`);
    }
    const key = rawKey.trim();
    if (!key || /[\r\n]/.test(key) || /[\r\n]/.test(rawValue)) {
      throw new Error(`${label} contains an invalid entry.`);
    }
    totalBytes +=
      new TextEncoder().encode(key).byteLength +
      new TextEncoder().encode(rawValue).byteLength;
    if (totalBytes > maxBytes) {
      throw new Error(`${label} exceeds the safety limit.`);
    }
    normalized[key] = rawValue;
  }
  return normalized;
}

function assertManga(value: unknown): Manga {
  const manga = assertPlainRecord(value, "Manga");
  assertString(manga.key, "Manga key", MAX_REQUEST_URL_LENGTH);
  return manga as unknown as Manga;
}

function assertChapter(value: unknown): Chapter {
  const chapter = assertPlainRecord(value, "Chapter");
  assertString(chapter.key, "Chapter key", MAX_REQUEST_URL_LENGTH);
  return chapter as unknown as Chapter;
}

function assertListing(value: unknown): Listing {
  const listing = assertPlainRecord(value, "Listing");
  assertString(listing.id, "Listing ID", 4_096);
  assertString(listing.name, "Listing name", 4_096);
  return listing as unknown as Listing;
}

function normalizeHeaders(value: unknown): Record<string, string> {
  const input = assertPlainRecord(value, "HTTP headers");
  const entries = Object.entries(input);
  if (entries.length > MAX_REQUEST_HEADERS) {
    throw new Error("Aidoku HTTP request has too many headers.");
  }

  const normalized: Record<string, string> = {};
  let totalBytes = 0;
  for (const [rawKey, rawValue] of entries) {
    if (typeof rawValue !== "string") {
      throw new Error("Aidoku HTTP request contains an invalid header value.");
    }
    const key = rawKey.trim().toLowerCase();
    if (!key || /[\r\n]/.test(key) || /[\r\n]/.test(rawValue)) {
      throw new Error("Aidoku HTTP request contains an invalid header.");
    }
    totalBytes += key.length + rawValue.length;
    if (totalBytes > MAX_REQUEST_HEADER_BYTES) {
      throw new Error("Aidoku HTTP request headers exceed the safety limit.");
    }
    normalized[key] = rawValue;
  }

  return Object.fromEntries(
    Object.entries(normalized).sort(([left], [right]) =>
      left.localeCompare(right),
    ),
  );
}

function normalizeRequest(
  request: HttpRequest | JsonRecord,
): NormalizedRequest {
  const input = assertPlainRecord(request, "Aidoku HTTP request");
  const url = assertString(
    input.url,
    "Aidoku HTTP URL",
    MAX_REQUEST_URL_LENGTH,
  );
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Aidoku HTTP requests must use http or https.");
  }
  const rawMethod = typeof input.method === "string" ? input.method : "GET";
  const method = rawMethod.trim().toUpperCase();
  if (!/^[A-Z]{1,16}$/.test(method)) {
    throw new Error("Aidoku HTTP request method is invalid.");
  }
  const body = input.body == null ? null : String(input.body);
  if (body !== null && body.length > MAX_REQUEST_BODY_LENGTH) {
    throw new Error("Aidoku HTTP request body exceeds the safety limit.");
  }
  return {
    url: parsed.toString(),
    method,
    headers: normalizeHeaders(input.headers ?? {}),
    body,
  };
}

/**
 * The final URL the native host reports for a replayed response (after
 * redirects), as the runtime's `HttpResponse.url`. Anything that is not a
 * bounded http(s) URL is dropped, and the runtime then falls back to the
 * request URL, as it does for a host that does not report one.
 */
export function normalizeReplayResponseUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > MAX_REQUEST_URL_LENGTH) {
    return undefined;
  }
  return isRemoteHttpUrl(value) ? new URL(value).toString() : undefined;
}

function isRemoteHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function sameRequest(
  left: NormalizedRequest,
  right: NormalizedRequest,
): boolean {
  return (
    left.url === right.url &&
    left.method === right.method &&
    left.body === right.body &&
    JSON.stringify(left.headers) === JSON.stringify(right.headers)
  );
}

function ownDataValue(value: object, key: PropertyKey): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && "value" in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

function firstOwnDataValue(value: object, keys: readonly string[]): unknown {
  for (const key of keys) {
    const candidate = ownDataValue(value, key);
    if (candidate !== undefined) return candidate;
  }
  return undefined;
}

function asOwnArray(value: unknown): readonly unknown[] | null {
  try {
    return Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function ownArrayLength(value: readonly unknown[]): number {
  const length = ownDataValue(value, "length");
  return Number.isSafeInteger(length) && (length as number) >= 0
    ? (length as number)
    : 0;
}

function ownArrayValue(value: readonly unknown[], index: number): unknown {
  return ownDataValue(value, String(index));
}

function asPlainDataRecord(value: unknown): JsonRecord | null {
  if (!value || typeof value !== "object" || asOwnArray(value)) return null;
  try {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null
      ? (value as JsonRecord)
      : null;
  } catch {
    return null;
  }
}

function safeSettingDefaultKey(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_CORE_SETTING_KEY_LENGTH ||
    value.trim().length === 0
  ) {
    return null;
  }
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (
      codePoint < 0x20 ||
      codePoint === 0x7f ||
      codePoint === 0x200c ||
      codePoint === 0x200d ||
      isUnsafeSettingTextCodePoint(codePoint)
    ) {
      return null;
    }
  }
  return value;
}

function finiteSettingDefaultNumber(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    Math.abs(value) <= MAX_ABSOLUTE_CORE_SETTING_NUMBER
    ? value
    : null;
}

type SanitizedSettingDefault = { value: unknown };
type SettingDefaultBudget = { remainingStringChars: number };

function sanitizeStringDefault(
  value: unknown,
  budget: SettingDefaultBudget,
): SanitizedSettingDefault | null {
  if (
    typeof value !== "string" ||
    value.length > MAX_CORE_SETTING_STRING_LENGTH ||
    value.length > budget.remainingStringChars
  ) {
    return null;
  }
  budget.remainingStringChars -= value.length;
  return { value };
}

function sanitizeStringArrayDefault(
  value: unknown,
  budget: SettingDefaultBudget,
): SanitizedSettingDefault | null {
  const input = asOwnArray(value);
  if (!input) return null;
  const length = ownArrayLength(input);
  if (length > MAX_CORE_SETTING_LIST_ITEMS) return null;
  const output: string[] = [];
  for (let index = 0; index < length; index += 1) {
    const item = ownArrayValue(input, index);
    if (
      typeof item !== "string" ||
      item.length > MAX_CORE_SETTING_STRING_LENGTH ||
      item.length > budget.remainingStringChars
    ) {
      return null;
    }
    output.push(item);
    budget.remainingStringChars -= item.length;
  }
  return { value: output };
}

function ownStringOptions(
  record: JsonRecord,
  budget: SettingDefaultBudget,
): string[] | null {
  let raw: readonly unknown[] | null = null;
  for (const key of [
    "values",
    "entryValues",
    "options",
    "titles",
    "entries",
    "labels",
  ]) {
    raw = asOwnArray(ownDataValue(record, key));
    if (raw) break;
  }
  if (!raw) return null;
  const length = ownArrayLength(raw);
  if (length > MAX_CORE_SETTING_LIST_ITEMS) return null;
  const output: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < length; index += 1) {
    const item = ownArrayValue(raw, index);
    if (
      typeof item !== "string" ||
      item.length > MAX_CORE_SETTING_STRING_LENGTH
    ) {
      continue;
    }
    if (item.length > budget.remainingStringChars) return null;
    budget.remainingStringChars -= item.length;
    if (seen.has(item)) continue;
    seen.add(item);
    output.push(item);
  }
  return output;
}

function normalizedSettingDefaultType(value: unknown): string | null {
  switch (value) {
    case "ListPreference":
      return "select";
    case "MultiSelectListPreference":
      return "multi-select";
    case "SwitchPreference":
    case "SwitchPreferenceCompat":
    case "CheckBoxPreference":
      return "switch";
    case "EditTextPreference":
      return "text";
    case "SeekBarPreference":
      return "slider";
    case "select":
    case "multi-select":
    case "multi-single-select":
    case "switch":
    case "slider":
    case "stepper":
    case "segment":
    case "text":
    case "editable-list":
      return value;
    default:
      return null;
  }
}

function isSettingContainerType(value: unknown): boolean {
  return (
    value === "group" ||
    value === "category" ||
    value === "PreferenceCategory" ||
    value === "page" ||
    value === "PreferenceScreen"
  );
}

function sanitizeSettingDefault(
  type: string,
  value: unknown,
  record: JsonRecord,
  budget: SettingDefaultBudget,
): SanitizedSettingDefault | null {
  if (type === "text") {
    return sanitizeStringDefault(value, budget);
  }
  if (type === "select") {
    const result = sanitizeStringDefault(value, budget);
    const options = ownStringOptions(record, budget);
    return result && options?.includes(result.value as string) ? result : null;
  }
  if (type === "editable-list") {
    return sanitizeStringArrayDefault(value, budget);
  }
  if (type === "multi-select" || type === "multi-single-select") {
    const result = sanitizeStringArrayDefault(value, budget);
    const options = ownStringOptions(record, budget);
    if (!result || !options) return null;
    const optionSet = new Set(options);
    const supported = (result.value as string[]).filter((item) =>
      optionSet.has(item),
    );
    if (supported.length !== (result.value as string[]).length) return null;
    if (type === "multi-single-select" && supported.length > 1) {
      return {
        value: supported.slice(0, 1),
      };
    }
    return result;
  }
  if (type === "switch") {
    return typeof value === "boolean" ? { value } : null;
  }
  if (type === "segment") {
    const options = ownStringOptions(record, budget);
    if (!options) return null;
    if (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 0 &&
      value < options.length
    ) {
      return { value };
    }
    if (typeof value === "string") {
      const index = options.indexOf(value);
      return index >= 0 ? { value: index } : null;
    }
    return null;
  }
  if (type === "slider" || type === "stepper") {
    const number = finiteSettingDefaultNumber(value);
    if (number === null) return null;
    const rawMinimum =
      finiteSettingDefaultNumber(
        firstOwnDataValue(record, ["min", "minimum", "minimumValue"]),
      ) ?? 0;
    const rawMaximum =
      finiteSettingDefaultNumber(
        firstOwnDataValue(record, ["max", "maximum", "maximumValue"]),
      ) ?? 100;
    const minimum = Math.min(rawMinimum, rawMaximum);
    const maximum = Math.max(rawMinimum, rawMaximum);
    return {
      value: Math.min(maximum, Math.max(minimum, number)),
    };
  }
  return null;
}

/** Extract bounded, type-compatible settings defaults before source
 * initialization. The null-prototype result makes prototype-looking keys data. */
export function extractMobileAidokuSettingsDefaults(
  settingsJson: unknown,
): JsonRecord {
  const defaults = Object.create(null) as JsonRecord;
  const root = asOwnArray(settingsJson);
  if (!root) return defaults;

  const seenRecords = new WeakSet<object>();
  const seenArrays = new WeakSet<object>();
  seenArrays.add(root);
  const claimedKeys = new Set<string>();
  const stack: Array<{
    input: readonly unknown[];
    length: number;
    index: number;
    depth: number;
  }> = [{ input: root, length: ownArrayLength(root), index: 0, depth: 0 }];
  let inspectedNodes = 0;
  const budget: SettingDefaultBudget = {
    remainingStringChars: MAX_CORE_SETTING_SCHEMA_STRING_CHARS,
  };

  while (
    stack.length > 0 &&
    inspectedNodes < MAX_CORE_SETTING_NODES &&
    budget.remainingStringChars > 0
  ) {
    const frame = stack[stack.length - 1]!;
    if (frame.index >= frame.length) {
      stack.pop();
      continue;
    }
    const rawNode = ownArrayValue(frame.input, frame.index++);
    inspectedNodes += 1;
    const record = asPlainDataRecord(rawNode);
    if (!record || seenRecords.has(record)) continue;
    seenRecords.add(record);

    const rawType = ownDataValue(record, "type");
    if (isSettingContainerType(rawType)) {
      const children = asOwnArray(
        firstOwnDataValue(record, ["items", "preferences", "children"]),
      );
      if (
        children &&
        frame.depth < MAX_CORE_SETTING_DEPTH &&
        !seenArrays.has(children)
      ) {
        seenArrays.add(children);
        stack.push({
          input: children,
          length: ownArrayLength(children),
          index: 0,
          depth: frame.depth + 1,
        });
      }
      continue;
    }
    const type = normalizedSettingDefaultType(rawType);
    if (!type) continue;
    const key = safeSettingDefaultKey(firstOwnDataValue(record, ["key", "id"]));
    if (
      !key ||
      claimedKeys.has(key) ||
      key.length > budget.remainingStringChars
    ) {
      continue;
    }
    const rawDefault = firstOwnDataValue(record, ["defaultValue", "default"]);
    if (rawDefault === undefined) continue;
    budget.remainingStringChars -= key.length;
    const sanitized = sanitizeSettingDefault(type, rawDefault, record, budget);
    if (!sanitized) continue;
    Object.defineProperty(defaults, key, {
      value: sanitized.value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    claimedKeys.add(key);
  }
  return defaults;
}

function safeManifestUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_CORE_SETTING_URL_LENGTH) {
    return null;
  }
  const trimmed = value.trim();
  try {
    const parsed = new URL(trimmed);
    // Validate through URL, but hand the source its manifest string verbatim
    // (as Aidoku iOS and @nemu.pm/aidoku-runtime do). `URL#toString()` appends
    // a "/" to a bare origin, and sources build requests as
    // `format!("{base_url}/path")`, so the normalised form produced
    // `https://host//path` — a 404 on zh.copymanga and friends.
    return (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname &&
      !parsed.username &&
      !parsed.password
      ? trimmed
      : null;
  } catch {
    return null;
  }
}

function safeManifestStrings(
  value: unknown,
  normalize: (item: unknown) => string | null,
): string[] {
  const input = asOwnArray(value);
  if (!input) return [];
  const length = Math.min(ownArrayLength(input), MAX_CORE_SETTING_LIST_ITEMS);
  const output: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < length; index += 1) {
    const item = normalize(ownArrayValue(input, index));
    if (!item || seen.has(item)) continue;
    seen.add(item);
    output.push(item);
  }
  return output;
}

export function applyMobileAidokuManifestDefaults(
  settings: JsonRecord,
  manifest: SourceManifest,
): void {
  const info = asPlainDataRecord(manifest.info);
  const config = asPlainDataRecord(manifest.config);
  const urls = safeManifestStrings(
    info ? ownDataValue(info, "urls") : undefined,
    safeManifestUrl,
  );
  const languages = safeManifestStrings(
    info ? ownDataValue(info, "languages") : undefined,
    (value) => safeSettingDefaultKey(value),
  );
  if (
    config &&
    ownDataValue(config, "allowsBaseUrlSelect") === true &&
    urls.length > 0 &&
    settings.url === undefined
  ) {
    settings.url = urls[0];
  }
  if (languages.length > 0 && settings.languages === undefined) {
    settings.languages =
      config && ownDataValue(config, "languageSelectType") === "multi"
        ? languages
        : [languages[0]];
  }
}

function resolveDefaultSettings(session: SandboxSession): JsonRecord {
  const resolved = extractMobileAidokuSettingsDefaults(
    session.components.settingsJson,
  );
  applyMobileAidokuManifestDefaults(resolved, session.components.manifest);
  return resolved;
}

/**
 * The app reads `viewer` by the aidoku-rs enum (1 left-to-right, 2 right-to-left).
 * Legacy-ABI sources number those two the other way round, so they are converted
 * here, where the ABI is known, as Aidoku iOS's `MangaViewer.toNew()` does.
 */
export function normalizeAidokuSandboxMangaViewer(
  mode: AidokuSource["mode"],
  manga: Manga,
): Manga {
  if (mode !== "legacy" || (manga.viewer !== 1 && manga.viewer !== 2)) return manga;
  return { ...manga, viewer: manga.viewer === 1 ? 2 : 1 };
}

function sourceCapabilities(
  source: AidokuSource,
  session: SandboxSession,
): SandboxCapabilities {
  const staticListings = source.manifest.listings ?? [];
  const hasListings = source.hasDynamicListings || staticListings.length > 0;
  return {
    id: source.id,
    staticListings,
    hasListingProvider: source.hasListingProvider,
    hasHomeProvider: source.hasHome,
    hasListings,
    isOnlySearch: !source.hasHome && !hasListings,
    handlesBasicLogin: source.handlesBasicLogin,
    handlesWebLogin: source.handlesWebLogin,
    hasImageRequestProvider: source.hasImageRequestProvider,
    hasImageProcessor:
      source.hasImageProcessor && session.imageProcessorTransportAvailable,
    hasCoverImageProcessor:
      source.hasCoverImageProcessor && session.imageProcessorTransportAvailable,
  };
}

async function executeSourceOperation(
  source: AidokuSource,
  session: SandboxSession,
  operation: JsonRecord,
  imageBytes: Uint8Array | null,
): Promise<unknown> {
  switch (operation.kind) {
    case "capabilities":
      return sourceCapabilities(source, session);
    case "search":
      return source.getSearchMangaList(
        operation.query == null ? null : String(operation.query),
        Number(operation.page),
        (Array.isArray(operation.filters)
          ? operation.filters
          : []) as FilterValue[],
      );
    case "details":
      return normalizeAidokuSandboxMangaViewer(
        source.mode,
        source.getMangaDetails(assertManga(operation.manga)),
      );
    case "chapters":
      return source.getChapterList(assertManga(operation.manga));
    case "pages":
      return source.getPageList(
        assertManga(operation.manga),
        assertChapter(operation.chapter),
      );
    case "filters":
      return source.getFilters();
    case "listings":
      return source.hasDynamicListings
        ? [...(source.manifest.listings ?? []), ...source.getListings()]
        : (source.manifest.listings ?? []);
    case "listing-page":
      return source.getMangaListForListing(
        assertListing(operation.listing),
        Number(operation.page),
      );
    case "home": {
      const partials: HomeLayout[] = [];
      const layout = source.getHomeWithPartials((partial) =>
        partials.push(partial),
      );
      return { layout, partials };
    }
    case "handle-basic-login":
      return source.handleBasicLogin(
        assertString(operation.key, "Login key", 256),
        assertString(operation.username, "Username", 16_384),
        assertString(operation.password, "Password", 65_536),
      );
    case "handle-web-login":
      return source.handleWebLogin(
        assertString(operation.key, "Login key", 256),
        normalizeStringMap(operation.cookies, "Cookies", 128, 65_536),
      );
    case "handle-notification":
      source.handleNotification(
        assertString(operation.notification, "Notification", 256),
      );
      return null;
    case "modify-image-request": {
      const url = assertString(
        operation.url,
        "Image URL",
        MAX_REQUEST_URL_LENGTH,
      );
      if (!source.hasImageRequestProvider || !isRemoteHttpUrl(url)) {
        return {
          url,
          headers: {},
        };
      }
      return source.modifyImageRequest(
        url,
        operation.context == null
          ? null
          : (assertPlainRecord(operation.context, "Image context") as Record<
              string,
              string
            >),
      );
    }
    case "process-cover-image":
    case "process-page-image": {
      const cover = operation.kind === "process-cover-image";
      if (
        !(cover ? source.hasCoverImageProcessor : source.hasImageProcessor) ||
        !session.imageProcessorTransportAvailable
      ) {
        return null;
      }
      if (!imageBytes) throw new Error("Aidoku image input is unavailable.");
      const requestUrl = assertString(
        operation.requestUrl,
        "Image request URL",
        MAX_REQUEST_URL_LENGTH,
      );
      const requestHeaders = normalizeHeaders(operation.requestHeaders ?? {});
      const responseCode = Number(operation.responseCode);
      const responseHeaders = normalizeHeaders(operation.responseHeaders ?? {});
      // Covers take no page context; everything else matches the page round.
      if (cover) {
        return source.processCoverImage(
          imageBytes,
          requestUrl,
          requestHeaders,
          responseCode,
          responseHeaders,
        );
      }
      return source.processPageImage(
        imageBytes,
        operation.context == null
          ? null
          : (assertPlainRecord(operation.context, "Image context") as Record<
              string,
              string
            >),
        requestUrl,
        requestHeaders,
        responseCode,
        responseHeaders,
      );
    }
    default:
      throw new Error("Unsupported isolated Aidoku operation.");
  }
}

function createReplayBridge(state: SandboxOperation): {
  bridge: HttpBridge;
  consumedResponses: () => number;
  lastTransportFailure: () => string | null;
} {
  let cursor = 0;
  return {
    bridge: {
      request(rawRequest) {
        const request = normalizeRequest(rawRequest);
        const replay = state.replay[cursor];
        if (!replay) {
          state.pendingRequest = { cursor, request };
          throw new ReplayControlError("request-needed", cursor, request);
        }
        if (!sameRequest(replay.request, request)) {
          throw new ReplayControlError(
            "replay-mismatch",
            cursor,
            request,
            "Aidoku source produced a non-deterministic HTTP replay request.",
          );
        }
        cursor += 1;
        if (replay.failure !== undefined) {
          throw new AidokuReplayTransportError(replay.failure);
        }
        return replay.response;
      },
    },
    consumedResponses: () => cursor,
    lastTransportFailure: () => state.replay[cursor - 1]?.failure ?? null,
  };
}

/**
 * A login that ends right after its last request failed in transport never
 * reached the server, whether the source declines it or gives up with its own
 * message (JM: "目前所有網域都暫時無法使用"): report the network failure, not
 * rejected credentials.
 */
function loginTransportFailure(
  state: SandboxOperation,
  transportFailure: string | null,
): string | null {
  if (
    transportFailure === null ||
    (state.input.kind !== "handle-basic-login" &&
      state.input.kind !== "handle-web-login")
  ) {
    return null;
  }
  return result({
    status: "error",
    code: "runtime-failed",
    detail: transportFailure || "Aidoku HTTP request failed.",
    // Lets the login copy name the network failure whatever language the
    // platform worded it in.
    errorName: "AidokuReplayTransportError",
  });
}

async function runOperation(state: SandboxOperation): Promise<string> {
  const session = sessions.get(state.sessionId);
  if (!session) {
    return result({
      status: "error",
      code: "session-missing",
      detail: "Aidoku session expired.",
    });
  }

  const originalDateNow = Date.now;
  let replayClockStartedAt = 0;
  let source: AidokuSource | null = null;
  let lastTransportFailure: () => string | null = () => null;
  state.pendingRequest = null;
  try {
    if (isImageProcessingOperation(state.input) && state.imageBytes == null) {
      const imageDataName = assertString(
        state.input.imageDataName,
        "Image named-data ID",
        256,
      );
      state.imageBytes = await consumeNamedBytes(imageDataName);
      if (
        state.imageBytes.byteLength === 0 ||
        state.imageBytes.byteLength > SANDBOX_IMAGE_MAX_COMPRESSED_BYTES
      ) {
        throw new Error("Aidoku image input exceeds the safety limit.");
      }
    }

    const canvasModule = createAidokuSandboxCanvasModule({
      inputWidth: Number(state.input.imageWidth ?? 0),
      inputHeight: Number(state.input.imageHeight ?? 0),
    });
    const loadSource = createLoadSource(canvasModule);
    const replayBridge = createReplayBridge(state);
    lastTransportFailure = replayBridge.lastTransportFailure;
    state.pendingJs = null;
    const jsBridge = session.hostJsEvaluatorAvailable
      ? createSandboxJsEvaluator(state)
      : null;
    const settingsTransaction = new SandboxSettingsTransaction(
      resolveDefaultSettings(session),
      session.persistedSettings,
      session.userSettings,
    );
    // The AIX bytes are immutable for a session. Pass the module compiled
    // during registration explicitly so each replay receives fresh Wasm state
    // without mutating the isolate-wide WebAssembly API.
    source = await loadSource(session.components, session.sourceKey, {
      httpBridge: replayBridge.bridge,
      settingsGetter: (key) => settingsTransaction.get(key),
      settingsSetter: (key, value) => settingsTransaction.set(key, value),
      canvasModule,
      compiledModule: session.compiledModule,
      // Spread so the option type-checks against runtimes that predate
      // `jsEvaluator`; those ignore it and keep their built-in evaluator.
      ...(jsBridge ? { jsEvaluator: jsBridge.evaluator } : {}),
    });
    // A fixed Date.now would deadlock sources that legitimately call env.sleep.
    // Anchor time to the operation start while still advancing with real
    // elapsed time. Replays therefore get stable request timestamps without
    // turning timeout/sleep loops into infinite CPU spins.
    replayClockStartedAt = originalDateNow();
    Date.now = () =>
      state.startedAt + (originalDateNow() - replayClockStartedAt);
    source.initialize();
    const value = await executeSourceOperation(
      source,
      session,
      state.input,
      state.imageBytes,
    );
    if (
      replayBridge.consumedResponses() !== state.replay.length ||
      (jsBridge && jsBridge.consumedEvaluations() !== state.jsReplay.length)
    ) {
      return result({
        status: "error",
        code: "non-deterministic-replay",
        detail:
          "Aidoku source did not consume every recorded replay response.",
      });
    }
    if (value === false) {
      const failure = loginTransportFailure(state, lastTransportFailure());
      if (failure) return failure;
    }
    const settingsPatch = settingsTransaction.encodedPatch();
    if (isImageProcessingOperation(state.input)) {
      if (value == null) return success(null, settingsPatch);
      if (!(value instanceof Uint8Array)) {
        throw new Error("Aidoku image processor returned invalid data.");
      }
      const plan = decodeAidokuSandboxCanvasPlan(value);
      if (plan) {
        return success({ kind: "canvas-plan", plan }, settingsPatch);
      }
      if (value.byteLength > SANDBOX_IMAGE_MAX_COMPRESSED_BYTES) {
        throw new Error("Aidoku processed image exceeds the safety limit.");
      }
      const portName = assertString(
        state.input.outputPortName,
        "Image output port",
        256,
      );
      await postImageBytes(portName, value);
      return success(
        { kind: "binary", byteLength: value.byteLength },
        settingsPatch,
      );
    }
    return success(value, settingsPatch);
  } catch (error) {
    if (error instanceof SandboxJsControlError) {
      if (error.control === "js-eval-needed" && error.request) {
        return result({
          status: "js-eval",
          cursor: error.cursor,
          request: error.request,
        });
      }
      return result({
        status: "error",
        code:
          error.control === "js-limit"
            ? "js-limit"
            : "non-deterministic-replay",
        detail: boundedErrorMessage(error),
      });
    }
    if (error instanceof ReplayControlError) {
      if (error.control === "request-needed") {
        return result({
          status: "http-request",
          cursor: error.cursor,
          request: error.request,
        });
      }
      return result({
        status: "error",
        code: "non-deterministic-replay",
        detail: boundedErrorMessage(error),
      });
    }
    const failure = loginTransportFailure(state, lastTransportFailure());
    if (failure) return failure;
    return result({
      status: "error",
      code: "runtime-failed",
      detail: boundedErrorMessage(error),
      // Keep a typed source failure (or a Cloudflare challenge) recognizable
      // once the envelope has flattened it to JSON.
      ...boundedErrorIdentity(error),
    });
  } finally {
    Date.now = originalDateNow;
    try {
      source?.dispose();
    } catch {
      // The isolate is still bounded and can be terminated by the native host.
    }
  }
}

async function consumeNamedBytes(name: string): Promise<Uint8Array> {
  if (typeof android === "undefined") {
    throw new Error("Android named-data bridge is unavailable.");
  }
  const buffer = await android.consumeNamedDataAsArrayBuffer(name);
  return new Uint8Array(buffer);
}

async function postImageBytes(name: string, bytes: Uint8Array): Promise<void> {
  if (
    typeof android === "undefined" ||
    typeof android.getNamedPort !== "function"
  ) {
    throw new Error("Android image message-port bridge is unavailable.");
  }
  const owned = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  owned.set(bytes);
  const port = await android.getNamedPort(name);
  try {
    port.postMessage(owned.buffer);
  } finally {
    port.close();
  }
}

export const NemuAidokuSandbox = {
  async registerSession(
    sessionId: string,
    sourceKey: string,
    expectedSourceId: string,
    expectedVersion: number,
    dataName: string,
    userSettings: unknown,
    persistedSettings: unknown,
    imageProcessorTransportAvailable: boolean,
    hostJsEvaluatorAvailable?: unknown,
  ): Promise<string> {
    try {
      assertString(sessionId, "Session ID", 256);
      assertString(sourceKey, "Source key", MAX_SOURCE_KEY_LENGTH);
      assertString(expectedSourceId, "Expected source ID", 256);
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
        throw new Error("Expected Aidoku source version is invalid.");
      }
      assertString(dataName, "Named data ID", 256);
      if (!asPlainDataRecord(userSettings)) {
        throw new Error("Source settings must be a plain object.");
      }
      const nextUserSettings = sanitizeSourceSettingValues(userSettings);
      if (JSON.stringify(nextUserSettings).length > MAX_SETTINGS_JSON_LENGTH) {
        throw new Error("Aidoku settings exceed the safety limit.");
      }
      const nextPersistedSettings =
        decodeSandboxPersistedSettings(persistedSettings);
      if (typeof imageProcessorTransportAvailable !== "boolean") {
        throw new Error("Aidoku image-processor capability is invalid.");
      }
      const bytes = await consumeNamedBytes(dataName);
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_AIX_PACKAGE_BYTES) {
        throw new Error(
          "AIX package exceeds the isolated runtime safety limit.",
        );
      }
      if (!sessions.has(sessionId) && sessions.size >= MAX_SESSIONS) {
        throw new Error("Too many isolated Aidoku sessions are active.");
      }
      const extracted = extractAix(bytes);
      if (
        extracted.manifest.info.id !== expectedSourceId ||
        extracted.manifest.info.version !== expectedVersion
      ) {
        throw new Error(
          "The AIX package identity or version does not match the installed source.",
        );
      }
      const preparedWasm = prepareMobileAidokuWasm(extracted.wasmBytes);
      const metadataByteLength = new TextEncoder().encode(
        JSON.stringify({
          manifest: extracted.manifest,
          settingsJson: extracted.settingsJson,
          filtersJson: extracted.filtersJson,
        }),
      ).byteLength;
      const memoryByteLength =
        preparedWasm.bytes.byteLength + metadataByteLength;
      if (memoryByteLength > MAX_SESSION_BYTES_TOTAL) {
        throw new Error(
          "AIX package expands beyond the isolated runtime memory limit.",
        );
      }
      const previousByteLength = sessions.get(sessionId)?.memoryByteLength ?? 0;
      const nextTotalByteLength =
        [...sessions.values()].reduce(
          (total, session) => total + session.memoryByteLength,
          0,
        ) -
        previousByteLength +
        memoryByteLength;
      if (nextTotalByteLength > MAX_SESSION_BYTES_TOTAL) {
        throw new Error(
          "Active AIX packages exceed the isolated runtime memory limit.",
        );
      }
      const compiledModule = await WebAssembly.compile(preparedWasm.bytes);
      sessions.set(sessionId, {
        id: sessionId,
        sourceKey,
        components: {
          wasmBytes: preparedWasm.bytes,
          manifest: extracted.manifest,
          settingsJson: extracted.settingsJson,
          filtersJson: extracted.filtersJson,
        },
        compiledModule,
        memoryByteLength,
        persistedSettings: nextPersistedSettings,
        userSettings: { ...nextUserSettings },
        imageProcessorTransportAvailable,
        // Optional so an older native host (Android) keeps registering.
        hostJsEvaluatorAvailable: hostJsEvaluatorAvailable === true,
      });
      return result({ status: "registered" });
    } catch (error) {
      return result({
        status: "error",
        code: "registration-failed",
        detail: boundedErrorMessage(error),
      });
    }
  },

  beginOperation(
    operationId: string,
    sessionId: string,
    input: unknown,
    startedAt: number,
  ): string {
    try {
      assertString(operationId, "Operation ID", 256);
      assertString(sessionId, "Session ID", 256);
      if (!sessions.has(sessionId)) throw new Error("Aidoku session expired.");
      if (operations.size >= MAX_OPERATIONS && !operations.has(operationId)) {
        throw new Error("Another isolated Aidoku operation is still running.");
      }
      const operation = assertPlainRecord(input, "Aidoku operation");
      if (JSON.stringify(operation).length > MAX_OPERATION_JSON_LENGTH) {
        throw new Error("Aidoku operation exceeds the safety limit.");
      }
      if (!Number.isFinite(startedAt) || startedAt <= 0) {
        throw new Error("Aidoku operation timestamp is invalid.");
      }
      operations.set(operationId, {
        id: operationId,
        sessionId,
        input: operation,
        startedAt,
        replay: [],
        replayByteLength: 0,
        pendingRequest: null,
        imageBytes: null,
        ...createSandboxJsReplayState(),
      });
      return result({ status: "started" });
    } catch (error) {
      return result({
        status: "error",
        code: "operation-rejected",
        detail: boundedErrorMessage(error),
      });
    }
  },

  async executeOperation(operationId: string): Promise<string> {
    const state = operations.get(operationId);
    if (!state) {
      return result({
        status: "error",
        code: "operation-missing",
        detail: "Aidoku operation expired.",
      });
    }
    return runOperation(state);
  },

  async appendReplayResponse(
    operationId: string,
    cursor: number,
    rawRequest: unknown,
    status: number,
    headers: unknown,
    dataName: string,
    finalUrl?: unknown,
  ): Promise<string> {
    try {
      const state = operations.get(operationId);
      if (!state) throw new Error("Aidoku operation expired.");
      if (!Number.isSafeInteger(cursor) || cursor !== state.replay.length) {
        throw new Error("Aidoku replay cursor is invalid.");
      }
      const request = normalizeRequest(
        assertPlainRecord(rawRequest, "Aidoku HTTP request"),
      );
      if (
        !state.pendingRequest ||
        state.pendingRequest.cursor !== cursor ||
        !sameRequest(state.pendingRequest.request, request)
      ) {
        throw new Error(
          "Aidoku replay response does not match the pending request.",
        );
      }
      if (!Number.isSafeInteger(status) || status < 0 || status > 999) {
        throw new Error("Aidoku HTTP response status is invalid.");
      }
      const responseHeaders = normalizeHeaders(headers);
      const bytes = await consumeNamedBytes(
        assertString(dataName, "Named data ID", 256),
      );
      if (bytes.byteLength > MAX_REPLAY_RESPONSE_BYTES) {
        throw new Error("Aidoku HTTP response exceeds the safety limit.");
      }
      if (state.replayByteLength + bytes.byteLength > MAX_REPLAY_BYTES_TOTAL) {
        throw new Error(
          "Aidoku HTTP replay data exceeds the memory safety limit.",
        );
      }
      state.replay.push({
        request,
        response: {
          status,
          headers: responseHeaders,
          body: "",
          bytes,
          // `net.get_url`: a source that follows a redirecting domain (Raw
          // FREE) reads where the request landed.
          url: normalizeReplayResponseUrl(finalUrl),
        },
      });
      state.replayByteLength += bytes.byteLength;
      state.pendingRequest = null;
      return result({ status: "appended" });
    } catch (error) {
      return result({
        status: "error",
        code: "replay-rejected",
        detail: boundedErrorMessage(error),
      });
    }
  },

  /**
   * Records that the pending request failed in transport (no HTTP response),
   * so the next replay hands the source a request error to handle.
   */
  appendReplayFailure(
    operationId: string,
    cursor: number,
    rawRequest: unknown,
    detail: unknown,
  ): string {
    try {
      const state = operations.get(operationId);
      if (!state) throw new Error("Aidoku operation expired.");
      if (!Number.isSafeInteger(cursor) || cursor !== state.replay.length) {
        throw new Error("Aidoku replay cursor is invalid.");
      }
      const request = normalizeRequest(
        assertPlainRecord(rawRequest, "Aidoku HTTP request"),
      );
      if (
        !state.pendingRequest ||
        state.pendingRequest.cursor !== cursor ||
        !sameRequest(state.pendingRequest.request, request)
      ) {
        throw new Error(
          "Aidoku replay failure does not match the pending request.",
        );
      }
      state.replay.push({
        request,
        failure:
          typeof detail === "string"
            ? detail.slice(0, MAX_REPLAY_FAILURE_LENGTH)
            : "",
      });
      state.pendingRequest = null;
      return result({ status: "appended" });
    } catch (error) {
      return result({
        status: "error",
        code: "replay-rejected",
        detail: boundedErrorMessage(error),
      });
    }
  },

  appendJsEvalResult(
    operationId: string,
    cursor: number,
    rawRequest: unknown,
    value: unknown,
  ): string {
    try {
      const state = operations.get(operationId);
      if (!state) throw new Error("Aidoku operation expired.");
      appendSandboxJsResult(state, cursor, rawRequest, value);
      return result({ status: "appended" });
    } catch (error) {
      return result({
        status: "error",
        code: "replay-rejected",
        detail: boundedErrorMessage(error),
      });
    }
  },

  updateSessionSettings(sessionId: string, settings: unknown): string {
    try {
      const session = sessions.get(sessionId);
      if (!session) throw new Error("Aidoku session expired.");
      if (!asPlainDataRecord(settings)) {
        throw new Error("Source settings must be a plain object.");
      }
      const nextSettings = sanitizeSourceSettingValues(settings);
      if (JSON.stringify(nextSettings).length > MAX_SETTINGS_JSON_LENGTH) {
        throw new Error("Aidoku settings exceed the safety limit.");
      }
      session.userSettings = { ...nextSettings };
      return result({ status: "updated" });
    } catch (error) {
      return result({
        status: "error",
        code: "settings-rejected",
        detail: boundedErrorMessage(error),
      });
    }
  },

  applyPersistedSettings(sourceKey: string, settings: unknown): string {
    try {
      assertString(sourceKey, "Source key", MAX_SOURCE_KEY_LENGTH);
      const decoded = decodeSandboxPersistedSettings(settings);
      for (const session of sessions.values()) {
        if (session.sourceKey === sourceKey) {
          session.persistedSettings = { ...decoded };
        }
      }
      return result({ status: "persisted" });
    } catch (error) {
      return result({
        status: "error",
        code: "settings-persistence-rejected",
        detail: boundedErrorMessage(error),
      });
    }
  },

  async probeRuntime(): Promise<string> {
    try {
      await probeAidokuSandboxGlobals();
      return result({ status: "ready" });
    } catch (error) {
      return result({
        status: "error",
        code: "runtime-probe-failed",
        detail: boundedErrorMessage(error),
      });
    }
  },

  finishOperation(operationId: string): string {
    operations.delete(operationId);
    return result({ status: "finished" });
  },

  disposeSession(sessionId: string): string {
    sessions.delete(sessionId);
    for (const [operationId, operation] of operations) {
      if (operation.sessionId === sessionId) operations.delete(operationId);
    }
    return result({ status: "disposed" });
  },
};

Object.defineProperty(globalThis, "NemuAidokuSandbox", {
  value: NemuAidokuSandbox,
  configurable: false,
  enumerable: false,
  writable: false,
});
