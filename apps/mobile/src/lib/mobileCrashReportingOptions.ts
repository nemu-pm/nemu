import type { ReactNativeOptions } from "@sentry/react-native";
import {
  scrubCrashReportBreadcrumb,
  scrubCrashReportEvent,
  scrubCrashReportSpan,
} from "@nemu/core/crash-reporting";
import { isMobileDatabaseRetiredError } from "@/data/mobileDatabaseLifetime";

/** Share of sessions that send a performance trace (errors are always sent). */
export const MOBILE_CRASH_REPORTS_TRACES_SAMPLE_RATE = 0.2;

/** The stored "Share crash reports" choice: on unless turned off. */
export function parseMobileCrashReportsChoice(text: string | null | undefined): boolean {
  return text?.trim() !== "off";
}

export function serializeMobileCrashReportsChoice(enabled: boolean): string {
  return enabled ? "on" : "off";
}

/**
 * Where the native Sentry SDK keeps its installation ID (a file named
 * INSTALLATION): sentry-cocoa in the caches directory (its default
 * `cacheDirectoryPath`), sentry-android in the files directory (expo-file-system's
 * document directory).
 */
export function sentryInstallationDirectory(os: string): "cache" | "document" {
  return os === "ios" ? "cache" : "document";
}

/**
 * Sentry options for the app, without integrations (those need the SDK
 * itself). Privacy first: no PII, no screenshots, view hierarchy, replay,
 * profiling or logs, no trace headers on any request, no native
 * network or UI breadcrumbs (they would carry source URLs and titles into
 * native crash reports), and every JS event, breadcrumb and span goes
 * through the shared scrubber. `isSending` turns delivery off at once when the
 * user opts out (sessions skip these callbacks; they stop when the SDK closes).
 *
 * `release` and `dist` are left to the native SDK, which reads them from the
 * app bundle: `pm.nemu@<version>+<build>` with dist `<build>` on iOS
 * (`versionName+versionCode` on Android), the same names the Xcode and Gradle
 * upload steps give the source maps and debug files.
 */
export function createMobileCrashReportingOptions({
  dsn,
  development,
  isSending,
}: {
  dsn: string;
  development: boolean;
  isSending: () => boolean;
}): ReactNativeOptions {
  return {
    dsn,
    environment: development ? "development" : "production",
    sendDefaultPii: false,
    tracesSampleRate: MOBILE_CRASH_REPORTS_TRACES_SAMPLE_RATE,
    tracePropagationTargets: [],
    enableLogs: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    reportAccessibilityIdentifier: false,
    enableCaptureFailedRequests: false,
    enableNetworkBreadcrumbs: false,
    // The native iOS SDK's own breadcrumbs include view controller titles
    // (a title on detail and reader screens) and go into native crash reports,
    // which never pass through the JS scrubber.
    enableAutoBreadcrumbTracking: false,
    // Release health, tracked by the native SDK: when a session starts and
    // whether it ended normally, abnormally or in a crash, with its release,
    // environment, error count and duration, and a random `did` that is new
    // each launch (mobileCrashReportsStorage removes the SDK's installation
    // file before it starts). No user or IP address.
    enableAutoSessionTracking: true,
    enableUserInteractionTracing: false,
    // Keep "Network request failed" as is; the default appends the host,
    // which can name a source or server.
    enhanceFetchErrorMessages: false,
    // Work left over from a profile whose database already closed ends as
    // retired (see mobileDatabaseLifetime.ts): stale, not a fault.
    beforeSend: (event, hint) =>
      isSending() && !isMobileDatabaseRetiredError(hint?.originalException)
        ? scrubCrashReportEvent(event)
        : null,
    beforeSendTransaction: (event) => (isSending() ? scrubCrashReportEvent(event) : null),
    beforeSendSpan: (span) => scrubCrashReportSpan(span),
    beforeBreadcrumb: (breadcrumb) =>
      isReanimatedConsoleBreadcrumb(breadcrumb) ? null : scrubCrashReportBreadcrumb(breadcrumb),
  };
}

/**
 * Reanimated's console warnings (a frame-by-frame `measure()` of a view off
 * screen logs one per frame) filled the breadcrumb buffer, so the hang reports
 * from 1.0.2 carried nothing else (NEMU-MOBILE-3, Q, R).
 */
export function isReanimatedConsoleBreadcrumb(breadcrumb: { category?: string; message?: string }): boolean {
  return breadcrumb.category === "console" && breadcrumb.message?.startsWith("[Reanimated]") === true;
}
