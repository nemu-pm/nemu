import { NativeModule, requireNativeModule } from "expo";
import type {
  NemuAidokuEventsMap,
  NemuAidokuHttpClientStatus,
  NemuAidokuHttpFileRequest,
  NemuAidokuHttpFileResponse,
  NemuAidokuHttpRequest,
  NemuAidokuHttpResponse,
  NemuAidokuCloudflareSolveOptions,
  NemuAidokuSandboxStatus,
  NemuNetworkAccessState,
} from "./NemuAidoku.types";

export type {
  NemuAidokuCfEventsMap,
  NemuAidokuCfFailureReason,
  NemuAidokuCfSolveEventPayload,
  NemuAidokuCloudflareSolveOptions,
} from "./NemuAidoku.types";

declare class NemuAidokuModule extends NativeModule<NemuAidokuEventsMap> {
  isAvailable(): boolean;
  getNetworkAccessState(): NemuNetworkAccessState;
  /**
   * Android only: `code -> localized language name` in `displayLanguage`,
   * standing in for `Intl.DisplayNames`, which Android's ICU-less JSC lacks.
   * Codes the platform cannot name are omitted. Optional so iOS (which keeps
   * `Intl.DisplayNames`) and older native builds simply do not provide it.
   */
  getLanguageDisplayNames?(
    codes: string[],
    displayLanguage: string,
  ): Record<string, string>;
  getHttpClientStatus(): NemuAidokuHttpClientStatus;
  getAidokuSandboxStatus(): NemuAidokuSandboxStatus;
  prepareHttpRequest(requestId: string): boolean;
  cancelHttpRequest(requestId: string): boolean;
  releaseHttpRequest(requestId: string): void;
  clearImageMemoryCache(): Promise<void>;
  /**
   * Replaces the local-network grant of one source scope (see
   * `NemuNativeLocalNetworkAllowance`). `urls` are the server URLs the user
   * typed into that source's settings; native keeps only the http(s) hosts it
   * can safely grant and returns them as `host:port`. Optional so an older
   * native build without the allowance simply keeps its public-only policy.
   */
  setLocalNetworkAllowance?(sourceKey: string, urls: string[]): string[];
  clearAllLocalNetworkAllowances?(): void;
  /**
   * iOS: keeps this decoded reader page (a file:// URL) in a small bounded
   * store (NemuReaderImageCacheLimits.m). Optional: other platforms and older
   * native builds keep nothing.
   */
  retainReaderDecodedImage?(uri: string): void;
  /**
   * iOS: marks a `file://` directory excluded from iCloud and device backups.
   * Optional: Android disables backup app-wide and older binaries lack it.
   */
  excludeFromBackup?(uri: string): boolean;
  resetMobileSourceProfileAuthState(): Promise<void>;
  /**
   * Clears the cookies of exactly one source, for a `clear_cookies_on_log_out`
   * log out. Pass the same scope the source's requests use as `cookieScope`.
   * Other sources' jars, and the shared WebView cookie store, are untouched.
   * Rejects with `E_SOURCE_COOKIE_SCOPE` for a blank, oversized, or control-
   * character scope.
   */
  clearSourceCookies(cookieScope: string): Promise<void>;
  downloadHttpFile(
    request: NemuAidokuHttpFileRequest,
  ): Promise<NemuAidokuHttpFileResponse>;
  sendHttpRequest(request: NemuAidokuHttpRequest): Promise<NemuAidokuHttpResponse>;
  sendHttpRequestSync(request: NemuAidokuHttpRequest): NemuAidokuHttpResponse;
  createAidokuSandboxSession(
    sessionId: string,
    packageUri: string,
    sourceKey: string,
    expectedSourceId: string,
    expectedVersion: number,
    settingsJson: string,
  ): Promise<string>;
  executeAidokuSandboxOperation(
    sessionId: string,
    operationJson: string,
  ): Promise<string>;
  /**
   * Cancels the sandbox operation whose JSON carried `cancelToken`: at once
   * if it is running (its in-flight HTTP request is cancelled), otherwise as
   * soon as it starts. The operation rejects with a `[nemu-preempted]`
   * message. Optional so an older native build simply cannot preempt.
   */
  cancelAidokuSandboxOperation?(cancelToken: string): boolean;
  processAidokuSandboxImage(
    sessionId: string,
    operationJson: string,
    imageBytes: Uint8Array,
  ): Promise<Uint8Array | null>;
  /**
   * Decorates a source-owned image request that did not go through
   * `modify-image-request` (a source with no image-request hook) the same way
   * that operation's result is decorated: `sourceKey`'s own cookies for this
   * url, plus the source User-Agent when the jar contributed any. Resolves
   * null when the url is not a public destination; rejects with
   * `E_SOURCE_COOKIE_SCOPE` for an invalid scope. Optional so an older native
   * build simply leaves such requests undecorated.
   */
  decorateAidokuSourceImageRequest?(
    sourceKey: string,
    url: string,
    headers: Record<string, string>,
  ): Promise<Record<string, string> | null>;
  updateAidokuSandboxSettings(
    sessionId: string,
    settingsJson: string,
  ): Promise<string>;
  /**
   * The settings a source's own operations persisted for `sourceKey`, as the
   * encoded JSON object the sandbox runtime decodes.
   */
  readAidokuSandboxSettings(sourceKey: string): Promise<string>;
  /**
   * Writes an encoded patch into that same store on the source's behalf (a
   * login's result) and removes `deleteKeys`; live sessions of `sourceKey`
   * pick it up before their next operation.
   */
  commitAidokuSandboxSettings(
    sourceKey: string,
    patchJson: string,
    deleteKeys: string[],
  ): Promise<string>;
  clearAidokuSandboxSettings(
    key: string,
    matchPrefix: boolean,
  ): Promise<string>;
  disposeAidokuSandboxSession(sessionId: string): Promise<string>;
  /**
   * Explicit, never-inline Cloudflare verification. Call this only after the
   * runtime has already classified a source failure as a challenge; progress
   * arrives through the `nemuAidokuCf*` events and the promise resolves
   * `true`/`false` rather than rejecting for expected failures.
   *
   * `options` is optional, so `solveCloudflare(url)` stays valid.
   */
  solveCloudflare(
    url: string,
    options?: NemuAidokuCloudflareSolveOptions | null,
  ): Promise<boolean>;
  /**
   * Cancels the in-flight solve and everything queued behind it, dismissing
   * any presented challenge UI. Each cancelled solve reports
   * `nemuAidokuCfFailed` with `reason: "cancelled"` and its `solveCloudflare`
   * promise resolves `false`. Safe to call when nothing is in flight.
   */
  cancelCloudflareSolve(): Promise<void>;
}

export default requireNativeModule<NemuAidokuModule>("NemuAidoku");
