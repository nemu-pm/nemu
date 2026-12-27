export type NemuAidokuHttpResponseMode = "auto" | "text" | "bytes" | "both";

export type NemuAidokuHttpRequest = {
  requestId?: string | null;
  /**
   * Optional profile/source cookie namespace. A nonblank value gets an
   * isolated persistent jar; absent or blank requests are always stateless.
   */
  cookieScope?: string | null;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string | null;
  timeoutMs?: number | null;
  responseMode?: NemuAidokuHttpResponseMode | null;
  maxResponseBytes?: number | null;
  /**
   * Require the initial request and every followed redirect to remain HTTPS.
   * Use for requests whose body contains one-time credentials (for example an
   * OAuth authorization code and PKCE verifier). Ordinary source traffic keeps
   * its existing HTTP compatibility when this is absent.
   */
  requireHttps?: boolean | null;
  /**
   * false: a redirect is not followed; its 3xx response is returned, and its
   * cookies are kept in the request's scope like any response's. Default true.
   */
  followRedirects?: boolean | null;
};

export type NemuAidokuHttpResponse = {
  status: number;
  headers: Record<string, string>;
  body?: string | null;
  bytesBase64?: string | null;
  error?: string | null;
};

/**
 * A bounded GET whose body stays in native code and is published only as an
 * owned temporary file after every redirect/peer policy check succeeds.
 */
export type NemuAidokuHttpFileRequest = {
  requestId?: string | null;
  cookieScope?: string | null;
  url: string;
  headers: Record<string, string>;
  timeoutMs?: number | null;
  maxResponseBytes: number;
  /** Require the initial URL and every redirect to remain HTTPS. */
  requireHttps?: boolean | null;
  /** Optional, paired decoded-image limits. Omit both for non-image files. */
  maxImageDimension?: number | null;
  maxImagePixels?: number | null;
  /** Native opt-in for a bounded manifest of static portrait-strip tiles. */
  allowLongStripSegments?: boolean | null;
};

export type NemuAidokuHttpImageSegment = {
  fileUri: string;
  byteLength: number;
  width: number;
  height: number;
  mimeType: "image/jpeg" | "image/png";
};

export type NemuAidokuHttpFileResponse = {
  status: number;
  headers: Record<string, string>;
  kind?: "file" | "segmented-image" | null;
  fileUri?: string | null;
  byteLength?: number | null;
  manifestVersion?: number | null;
  imageWidth?: number | null;
  imageHeight?: number | null;
  imageSegments?: NemuAidokuHttpImageSegment[] | null;
  error?: string | null;
};

export type NemuAidokuHttpClientStatus = {
  available: boolean;
  abiVersion?: number | null;
  supportsRequestLifecycle?: boolean | null;
  supportsCloudflareSolver?: boolean | null;
  version?: string | null;
  platform?: string | null;
  detail?: string | null;
};

export type NemuAidokuSandboxStatus = {
  available: boolean;
  platform?: string | null;
  detail?: string | null;
};

export type NemuNetworkAccessState =
  | "unknown"
  | "restricted"
  | "notRestricted";

export type NemuNetworkAccessEventPayload = {
  state: NemuNetworkAccessState;
};

/**
 * Options for the on-demand Cloudflare solver. Both fields are optional, so
 * `solveCloudflare(url)` stays a valid single-argument call.
 */
export type NemuAidokuCloudflareSolveOptions = {
  /**
   * Which per-source cookie jar a solved clearance cookie is written into,
   * and which source's recorded challenge hosts the url is checked against.
   *
   * Must be the exact scope the source's own requests use — the profile-scoped
   * execution key (`<profileScope>::<registryId>:<sourceId>`). Native matches
   * it verbatim, so any other spelling addresses a different jar and fails
   * with `unsolicited-host`. Required: a solve without a scope is refused.
   */
  cookieScope?: string | null;
  /**
   * The User-Agent the follow-up source requests will send. A clearance cookie
   * is bound to it, so a mismatch makes the solve useless. Omit to use the
   * Aidoku runtime's default (`MOBILE_AIDOKU_DEFAULT_USER_AGENT`).
   */
  userAgent?: string | null;
};

/**
 * Stable, machine-readable `nemuAidokuCfFailed` reasons. The Nemu Agent sheet
 * maps these onto localized copy; anything else falls back to generic failure
 * copy, so native may add codes without a JS change.
 */
export type NemuAidokuCfFailureReason =
  | "unsupported-url"
  | "blocked-destination"
  /**
   * The native network boundary could not be installed, so nothing loaded:
   * iOS could not compile its content rule list, or the Android WebView lacks
   * document-start script support for the socket guard.
   */
  | "rule-list-unavailable"
  | "no-presenter"
  | "navigation-failed"
  | "timeout"
  | "cancelled"
  | "queue-overflow"
  | "interrupted"
  /**
   * The url named a host this source never reached, or named it without a
   * cookie scope. Only hosts that answered one of this source's own requests
   * with a Cloudflare mitigation can be solved.
   */
  | "unsolicited-host"
  /**
   * The challenge host served the solver its real page without ever
   * presenting a challenge, so there was nothing to solve. Android only
   * today; iOS ends the same solve with `timeout`. The shared set and this
   * divergence are pinned by `runtime/fixtures/cloudflare-solve-policy.json`
   * (see `CLOUDFLARE_SOLVE_POLICY.md`).
   */
  | "not-challenged";

/**
 * Cloudflare solver lifecycle events emitted by `solveCloudflare`. Each event
 * carries the url being solved; `nemuAidokuCfFailed` adds a `reason` when one
 * is known. These drive the live "Nemu Agent" sheet (see `useNemuAgentSheet`).
 */
export type NemuAidokuCfSolveEventPayload = {
  url: string;
  reason?: NemuAidokuCfFailureReason | string;
};

export type NemuAidokuCfEventsMap = {
  nemuAidokuCfSolveStart: (payload: NemuAidokuCfSolveEventPayload) => void;
  nemuAidokuCfWaiting: (payload: NemuAidokuCfSolveEventPayload) => void;
  nemuAidokuCfCaptcha: (payload: NemuAidokuCfSolveEventPayload) => void;
  nemuAidokuCfSuccess: (payload: NemuAidokuCfSolveEventPayload) => void;
  nemuAidokuCfFailed: (payload: NemuAidokuCfSolveEventPayload) => void;
};

export type NemuAidokuEventsMap = NemuAidokuCfEventsMap & {
  nemuNetworkAccessChanged: (payload: NemuNetworkAccessEventPayload) => void;
};
