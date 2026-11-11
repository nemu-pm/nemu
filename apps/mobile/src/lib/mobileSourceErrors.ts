import type { MobileSourceLoginErrorKey, MobileStrings } from "@/lib/mobileI18n";
import {
  extractCfUrlFromMessage,
  isCloudflareErrorMessage,
  isNetworkSourceError,
  readErrorUrl,
  sanitizeSourceErrorDiagnostic,
} from "@nemu/core/sources";

/**
 * Mobile error-copy contract
 * --------------------------
 * An exception message is almost always untranslated English produced by a
 * source package, the runtime, or a platform API. It must never be the first
 * thing a zh/ja user reads. Every catch site in the app therefore follows one
 * pattern:
 *
 *   1. the localized string is the primary copy, and
 *   2. a bounded, sanitized diagnostic is appended by
 *      `describeMobileErrorDetail` as a secondary line, only where the surface
 *      has room for it (`MobileSourceErrorNotice` / `MobileInlineErrorBanner`
 *      both do).
 *
 * Use `describeMobileErrorDetail(error, strings.x.somethingFailedDetail)`
 * instead of `error instanceof Error ? error.message : strings.x...`.
 */
export type MobileSourceErrorKind =
  | "cloudflare"
  | "disabled"
  | "network"
  | "runtime"
  | "unsupported"
  | "source";

/**
 * Stamped onto runtime details that describe a source this build cannot run at
 * all. The presentation layer swaps in localized copy and keeps the technical
 * sentence as the secondary detail line.
 */
export const MOBILE_TACHIYOMI_UNSUPPORTED_MARKER = "[tachiyomi-unsupported]";

/**
 * Stamped onto the runtime detail for a source the user switched off. Same
 * contract as the unsupported marker: it is the machine-readable classifier,
 * so the English sentence behind it is a log line and never the copy a zh/ja
 * user reads.
 */
export const MOBILE_SOURCE_DISABLED_MARKER = "[source-disabled]";

export type MobileSourceErrorPresentation = {
  kind: MobileSourceErrorKind;
  title: string;
  detail: string;
  displayUrl?: string;
};

export type MobileSourceErrorRecoveryAction = {
  type: "open-settings";
  label: string;
  /** Which settings surface actually fixes this failure. */
  focus: "agent" | "sources";
};

function errorMessage(error: unknown): string {
  try {
    return error instanceof Error ? error.message : String(error);
  } catch {
    return "";
  }
}

/**
 * Expo native modules format a thrown Swift/Kotlin exception as
 * `NemuAidokuSandboxException: Request timed out. (at NemuAidoku/NemuAidokuModule.swift:42)`.
 * The class name and the native source location are implementation detail —
 * the location is where the exception type is *declared*, not where anything
 * failed — so the diagnostic keeps only the message itself.
 */
export function stripMobileNativeExceptionNoise(message: string): string {
  return message
    .replace(/\s*\(at [^()\n]*\.(?:swift|kt|java|mm?|cpp|h):\d+\)/g, "")
    // JSC appends the expression that threw: `(evaluating 'new WebAssembly.Instance(module, importObject)')`.
    .replace(/\s*\(evaluating '[^\n]*'\)/g, "")
    .replace(/^(?:[a-z][\w]*\.)*[A-Z]\w*Exception:\s*/, "")
    .trim();
}

/**
 * Produces a bounded secondary diagnostic suitable for a user-visible error
 * banner. Stable localized copy must still be supplied separately.
 *
 * The rules themselves are platform-neutral and live in
 * `@nemu/core/sources`; mobile only contributes the marker it stamps onto
 * unsupported-source details.
 */
export function sanitizeMobileErrorDiagnostic(error: unknown): string | null {
  const message = stripMobileNativeExceptionNoise(errorMessage(error));
  return sanitizeSourceErrorDiagnostic(message, {
    stripMarkers: [
      MOBILE_TACHIYOMI_UNSUPPORTED_MARKER,
      MOBILE_SOURCE_DISABLED_MARKER,
    ],
  });
}

/**
 * The single join used by the error-copy contract above: localized copy first,
 * sanitized diagnostic second. Returns the localized string untouched when
 * there is no extra information to show.
 */
export function describeMobileErrorDetail(
  error: unknown,
  localizedDetail: string,
): string {
  const diagnostic = sanitizeMobileErrorDiagnostic(error);
  if (!diagnostic || diagnostic === localizedDetail) return localizedDetail;
  return `${localizedDetail}\n${diagnostic}`;
}

/**
 * Splits a banner `detail` produced by `describeMobileErrorDetail` into the
 * localized description (first line) and the trailing raw diagnostic, so
 * compact surfaces can collapse the diagnostic behind a "technical details"
 * disclosure instead of always rendering it as a third line.
 */
export function splitMobileInlineErrorDetail(detail: string): {
  description: string;
  diagnostic: string | null;
} {
  const separatorIndex = detail.indexOf("\n");
  if (separatorIndex === -1) {
    return { description: detail.trim(), diagnostic: null };
  }
  const description = detail.slice(0, separatorIndex).trim();
  const diagnostic = detail.slice(separatorIndex + 1).trim();
  if (!description) return { description: diagnostic, diagnostic: null };
  return { description, diagnostic: diagnostic || null };
}

/**
 * What VoiceOver reads for a banner: the title, then the description unless it
 * only repeats the title, without doubling the title's own full stop.
 */
export function formatMobileInlineErrorAnnouncement(title: string, detail: string): string {
  const { description, diagnostic } = splitMobileInlineErrorDetail(detail);
  const parts = description === title ? [title] : [title, description];
  if (diagnostic) parts.push(diagnostic);
  return parts
    .map((part, index) => (index < parts.length - 1 && !/[.。!！?？:：]$/.test(part) ? `${part}.` : part))
    .join(" ");
}

export function isMobileTachiyomiUnsupportedError(error: unknown): boolean {
  return errorMessage(error).includes(MOBILE_TACHIYOMI_UNSUPPORTED_MARKER);
}

export function isMobileSourceDisabledError(error: unknown): boolean {
  return errorMessage(error).includes(MOBILE_SOURCE_DISABLED_MARKER);
}

export function isMobileCloudflareError(error: unknown): boolean {
  // Mobile keeps a lenient wrapper: the shared message primitive + the
  // `CloudflareBlockedError` name check (instanceof-gated), but the message is
  // derived via `errorMessage()` so a plain string CAN be classified as
  // Cloudflare (matching prior mobile behavior).
  if (error instanceof Error && error.name === "CloudflareBlockedError") {
    return true;
  }
  return isCloudflareErrorMessage(errorMessage(error));
}

/**
 * Every URL a Cloudflare-classified error can be said to be about, operational
 * or not: the structured field first, then whatever the message text spells
 * out. Display-only — see `extractMobileCloudflareSolveUrl` for why the
 * message form must never reach the solver.
 */
function mobileCloudflareUrlCandidate(error: unknown): string | undefined {
  return readErrorUrl(error) ?? extractCfUrlFromMessage(errorMessage(error));
}

function parseMobileCloudflareHttpsUrl(
  value: string,
): { candidate: string; url: URL } | null {
  const candidate = value.trim();
  const hasUnsafeCharacter = Array.from(candidate).some((character) => {
    const code = character.charCodeAt(0);
    return code <= 0x20 || code === 0x7f || character === "\\";
  });
  if (!candidate || hasUnsafeCharacter) return null;
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" && Boolean(url.hostname)
      ? { candidate, url }
      : null;
  } catch {
    return null;
  }
}

export function validateMobileCloudflareOperationalUrl(
  value: string,
): string | undefined {
  const parsed = parseMobileCloudflareHttpsUrl(value);
  if (!parsed || parsed.url.username || parsed.url.password) return undefined;
  return parsed.candidate;
}

/**
 * The operational challenge URL for native verification, or `undefined`.
 *
 * Only a *structured* url is operational: `CloudflareBlockedError.url`, or a
 * sandbox envelope's `errorUrl` that survived
 * `consistentSandboxErrorOrigin`'s url/host agreement check. A URL scraped out
 * of the message text is attacker-controlled prose — a source that simply
 * throws `new Error("Cloudflare blocked: https://attacker.example/x")` would
 * otherwise get a WebView solve started against that host, scoped to its own
 * cookie jar, with no user interaction at all.
 *
 * Query and fragment data are preserved because challenge flows can require
 * them, while non-HTTPS URLs and embedded credentials are rejected before
 * native code sees them. Native networking still performs its own DNS/peer
 * SSRF checks.
 */
export function extractMobileCloudflareSolveUrl(
  error: unknown,
): string | undefined {
  const candidate = readErrorUrl(error);
  return candidate
    ? validateMobileCloudflareOperationalUrl(candidate)
    : undefined;
}

/** Redacts an already-extracted challenge URL for user-visible copy. */
export function redactMobileCloudflareUrlForDisplay(
  value: string,
): string | undefined {
  const parsed = parseMobileCloudflareHttpsUrl(value);
  if (!parsed) return undefined;
  const { url } = parsed;
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return url.href;
}

/**
 * The challenge URL to *show*. Unlike the solve url this may come from the
 * message text, because naming a host in a banner starts nothing; the value is
 * redacted (credentials, query and fragment stripped) before it is rendered.
 */
export function extractMobileCloudflareDisplayUrl(
  error: unknown,
): string | undefined {
  const candidate = mobileCloudflareUrlCandidate(error);
  return candidate
    ? redactMobileCloudflareUrlForDisplay(candidate)
    : undefined;
}

/**
 * How the platform words a request that never got an answer: iOS URLError
 * (localized to the app's language), Android OkHttp / java.net, and fetch.
 * Checked in order; the first match names the cause.
 */
const MOBILE_NETWORK_CAUSES: readonly [MobileSourceLoginErrorKey, RegExp][] = [
  ["offline", /\boffline\b|not connected to the internet|与互联网的连接|インターネット接続/i],
  ["timeout", /timed? ?out|超时|逾時|タイムアウト/i],
  ["hostNotFound", /hostname could not be found|unable to resolve host|\benotfound\b|\bdns\b|主机名|ホスト名/i],
  ["connectionLost", /connection was lost|connection reset|\beconnreset\b|unexpected end of stream|连接已中断|接続が切れ/i],
  ["secureConnection", /\bssl\b|\btls\b|secure connection|certificate|安全连接|証明書|セキュリティ保護/i],
  ["cannotConnect", /could not connect|failed to connect|connection refused|\beconnrefused\b|未能连接|无法连接|接続できません/i],
];

/** The network cause `MOBILE_NETWORK_CAUSES` names in `error`'s message. */
function mobileNetworkCause(error: unknown): MobileSourceLoginErrorKey | undefined {
  const message = stripMobileNativeExceptionNoise(errorMessage(error));
  return MOBILE_NETWORK_CAUSES.find(([, pattern]) => pattern.test(message))?.[0];
}

/**
 * A request that never got an answer, in whatever language the platform
 * worded it (a zh/ja iPhone localizes URLError), or a replayed request the
 * sandbox reports failed in transport. A cancellation is never one.
 */
export function isMobileNetworkSourceError(error: unknown): boolean {
  if (isNetworkSourceError(error)) return true;
  if (error instanceof Error) {
    if (error.name === "AbortError") return false;
    if (error.name === "AidokuReplayTransportError") return true;
  }
  return mobileNetworkCause(error) !== undefined;
}

/**
 * Phrases only the host produces when this build cannot run any source: the
 * engine has no WebAssembly global, or the native bridge or isolated runtime
 * is missing. A source package's own `WebAssembly.RuntimeError` (a trap or a
 * Rust panic), `LinkError` or `CompileError` also names WebAssembly, but that
 * is one source failing, not the runtime, so a bare "webassembly" substring
 * must never classify an error as runtime-unavailable.
 */
const MOBILE_RUNTIME_UNAVAILABLE_PATTERNS: readonly RegExp[] = [
  /\breact native javascript engine\b/i,
  /\breact native source bridge\b/i,
  /\bnemuaidoku native module is not linked\b/i,
  /\bdoes not include the isolated aidoku runtime\b/i,
  /\bisolated aidoku runtime is (?:unavailable|only available on)\b/i,
  /\bisolated aidoku runtime is missing required standards apis\b/i,
  // The engine's own ReferenceError for the missing global (JSC, Hermes, V8).
  /\bcan't find variable: webassembly\b/i,
  /\bproperty '?webassembly'? doesn't exist\b/i,
  /\bwebassembly is not defined\b/i,
];

/**
 * A package that imports a host function this runtime does not provide fails
 * at instantiation, before it runs. JSC words it
 * `import function net:get_url must be callable` (a missing function) or
 * `import net:init must be an object` (a missing module); V8 words it
 * `Import #3 "net" "get_url": function import requires a callable`.
 */
const MOBILE_SOURCE_IMPORT_MISMATCH_PATTERNS: readonly RegExp[] = [
  /\bimport function [^\s:]+:\S+ must be callable\b/i,
  /\bimport [^\s:]+:\S+ must be an object\b/i,
  /\bimport #\d+ "[^"]*" "[^"]*": (?:function|module) import requires\b/i,
];

export function isMobileRuntimeUnavailableError(error: unknown): boolean {
  const message = errorMessage(error);
  return MOBILE_RUNTIME_UNAVAILABLE_PATTERNS.some((pattern) =>
    pattern.test(message),
  );
}

/** The source package needs a runtime capability this build does not have. */
export function isMobileSourceIncompatibleError(error: unknown): boolean {
  const message = errorMessage(error);
  return MOBILE_SOURCE_IMPORT_MISMATCH_PATTERNS.some((pattern) =>
    pattern.test(message),
  );
}

export function getMobileRuntimeUnavailableDetail(
  candidates: ReadonlyArray<string | null | undefined>,
): string | null {
  for (const candidate of candidates) {
    if (candidate && isMobileRuntimeUnavailableError(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function getMobileSourceErrorPresentation(
  error: unknown,
  strings: Pick<MobileStrings, "common">,
): MobileSourceErrorPresentation {
  if (isMobileCloudflareError(error)) {
    return {
      kind: "cloudflare",
      title: strings.common.sourceCloudflareBlocked,
      detail: strings.common.sourceCloudflareBlockedDescription,
      displayUrl: extractMobileCloudflareDisplayUrl(error),
    };
  }

  if (isMobileSourceDisabledError(error)) {
    // No secondary diagnostic here: unlike a thrown exception, this is a known
    // app state whose localized copy already says everything there is to say,
    // so the English marker sentence would only be noise.
    return {
      kind: "disabled",
      title: strings.common.sourceDisabled,
      detail: strings.common.sourceDisabledDescription,
    };
  }

  if (isMobileTachiyomiUnsupportedError(error)) {
    return {
      kind: "unsupported",
      title: strings.common.sourceUnsupported,
      detail: describeMobileErrorDetail(
        error,
        strings.common.sourceUnsupportedTachiyomiDescription,
      ),
    };
  }

  if (isMobileSourceIncompatibleError(error)) {
    return {
      kind: "unsupported",
      title: strings.common.sourceIncompatible,
      detail: describeMobileErrorDetail(
        error,
        strings.common.sourceIncompatibleDescription,
      ),
    };
  }

  if (isMobileRuntimeUnavailableError(error)) {
    return {
      kind: "runtime",
      title: strings.common.sourceRuntimeUnavailable,
      detail: strings.common.sourceRuntimeUnavailableDescription,
    };
  }

  if (isMobileNetworkSourceError(error)) {
    return {
      kind: "network",
      title: strings.common.sourceNetworkError,
      detail: strings.common.sourceNetworkErrorDescription,
    };
  }

  return {
    kind: "source",
    title: strings.common.sourceError,
    detail: describeMobileErrorDetail(
      error,
      strings.common.sourceErrorDescription,
    ),
  };
}

/**
 * Localized title and detail for a failure of a known class (an incompatible
 * package, a disabled source, Cloudflare, the network, an unavailable
 * runtime), or null for an unclassified source failure, whose surface keeps
 * its own wording.
 */
export function getMobileClassifiedSourceErrorCopy(
  error: unknown,
  strings: Pick<MobileStrings, "common">,
): { title: string; detail: string } | null {
  const presentation = getMobileSourceErrorPresentation(error, strings);
  return presentation.kind === "source"
    ? null
    : { title: presentation.title, detail: presentation.detail };
}

/**
 * Localized copy for a failed source operation (search, listing, home,
 * filters) shown in an inline error surface: a known failure class (network /
 * timeout, Cloudflare, disabled, unsupported, runtime) gets its own localized
 * title and description; anything else keeps the operation's own failure
 * title and appends the sanitized diagnostic as the collapsible second line.
 * Never the raw native exception as the headline.
 */
export function getMobileSourceOperationErrorCopy(
  error: unknown,
  operationFailedTitle: string,
  strings: Pick<MobileStrings, "common">,
): { title: string; detail: string } {
  const presentation = getMobileSourceErrorPresentation(error, strings);
  return {
    title:
      presentation.kind === "source" ? operationFailedTitle : presentation.title,
    detail: presentation.detail,
  };
}

/**
 * aidoku-rs result codes for a reply the source could not read: HTML,
 * UTF-8, JSON and postcard decoding. Usually a block page or a changed API.
 */
const MOBILE_UNREADABLE_REPLY_RESULT_CODES = new Set([-4, -7, -8, -9]);

/**
 * The login sheet's message for a login that failed rather than was refused,
 * as one plain sentence about what happened. Only a cause nemu cannot name
 * keeps the sanitized platform message as a second line, since a login runs
 * once, on the user's network, and that line is the only evidence left.
 */
export function describeMobileSourceLoginFailure(
  error: unknown,
  strings: Pick<MobileStrings, "common" | "settings">,
): string {
  const copy = strings.settings.sourceLoginErrors;
  if (isMobileNetworkSourceError(error)) {
    const cause = mobileNetworkCause(error);
    return cause ? copy[cause] : describeMobileErrorDetail(error, copy.network);
  }
  if (
    error instanceof Error &&
    error.name === "AidokuResultError" &&
    MOBILE_UNREADABLE_REPLY_RESULT_CODES.has((error as { code?: unknown }).code as number)
  ) {
    return copy.unreadableReply;
  }
  if (isMobileCloudflareError(error)) {
    return `${strings.common.sourceCloudflareBlocked}\n${strings.common.sourceCloudflareBlockedDescription}`;
  }
  const classified = getMobileClassifiedSourceErrorCopy(error, strings);
  return describeMobileErrorDetail(error, classified?.title ?? copy.failed);
}

/**
 * The login sheet's message for a login the source turned down. A source that
 * says why keeps its own words (untranslated, sanitized) under the plain
 * refusal; a bare refusal of a username and password means they were wrong.
 */
export function describeMobileSourceLoginRejection(
  detail: string | undefined,
  method: "basic" | "web" | "oauth" | undefined,
  strings: Pick<MobileStrings, "settings">,
): string {
  const copy = strings.settings.sourceLoginErrors;
  if (detail) return `${copy.refused}\n${detail}`;
  return method === "basic" ? copy.wrongCredentials : copy.refused;
}

export function getMobileSourceErrorSummary(
  error: unknown,
  strings: Pick<MobileStrings, "common">,
): string {
  // Compact rows only have room for one line, so they always get the localized
  // title. A sanitized diagnostic stays reachable through the full detail.
  return getMobileSourceErrorPresentation(error, strings).title;
}

export function getMobileSourceErrorRecoveryAction(
  presentation: MobileSourceErrorPresentation,
  strings: Pick<MobileStrings, "common">,
): MobileSourceErrorRecoveryAction | null {
  if (presentation.kind === "disabled") {
    return {
      type: "open-settings",
      label: strings.common.sourceDisabledAction,
      focus: "sources",
    };
  }
  if (presentation.kind !== "cloudflare") return null;
  return {
    type: "open-settings",
    label: strings.common.openSettings,
    focus: "agent",
  };
}

/**
 * Route for a recovery action's settings surface. Lives next to the action so
 * every notice that renders one sends the user to the control that fixes the
 * failure, rather than to the Nemu Agent card by default.
 */
export function getMobileSourceErrorRecoveryHref(
  action: MobileSourceErrorRecoveryAction,
): "/settings/sources" | "/settings?focus=agent" {
  return action.focus === "sources"
    ? "/settings/sources"
    : "/settings?focus=agent";
}
