package pm.nemu.mobile.aidoku

import android.net.Uri
import java.util.Locale
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * Pure network boundary for the on-demand Cloudflare solver's WebView.
 *
 * Direct source HTTP is pinned behind [NemuNativeHttpAddressPolicy] plus
 * OkHttp's DNS and connected-peer interceptors, and an Android WebView cannot
 * be routed through that gate for every subresource, redirect, or worker
 * fetch. The solver therefore gets its own, strictly narrower boundary,
 * enforced in three places: `shouldInterceptRequest` answers a blank 403 for
 * anything off the allow-list, `shouldOverrideUrlLoading` refuses navigations
 * that leave it, and a process-global `ServiceWorkerClient` applies the same
 * decision to fetches a service worker makes (those never reach the
 * `WebViewClient`). Exactly two hosts are ever reachable, always over https
 * and never with credentials in the url:
 *
 * 1. the challenge host itself — the *exact* host the address policy already
 *    resolved and validated, never a sibling or a subdomain of it, and
 * 2. Cloudflare's challenge platform ([CHALLENGE_PLATFORM_HOST], the only host
 *    Cloudflare's own CSP guidance names for Turnstile; the
 *    [CHALLENGE_PLATFORM_PATH_PREFIX] paths are served by the challenge host
 *    itself and so are already inside rule 1).
 *
 * The subtree spelling this used to carry (`*.challengeHost`) was a hole: only
 * the initial url is address-validated, so a source-controlled challenge page
 * could name `gw.<challengeHost>`, have it resolve to 192.168.0.1 or
 * 169.254.169.254, and probe the LAN from inside the WebView. Matching the one
 * validated host exactly is what closes that, and it costs nothing real: a
 * Cloudflare interstitial is served by the origin it protects and pulls its
 * widget from `challenges.cloudflare.com`.
 *
 * Address literals, private/forbidden hostnames, non-ASCII (non-punycode)
 * hosts, credentials in the url, and every non-https scheme fail closed.
 *
 * **WebSockets, WebTransport and WebRTC bypass all three on Android.** The
 * solver closes them with a document-start page script instead
 * ([NemuCloudflareSocketGuard], built from [allowedHosts]), which is
 * best-effort against a page that sets out to evade it — workers and a new
 * iframe's initial empty document stay reachable; see the header of
 * `NemuCloudflareSolver.kt`. iOS is stronger here: a compiled
 * `WKContentRuleList` covers WebSocket handshakes and service-worker loads too.
 *
 * Mirrors `ios/NemuCloudflareChallengePolicy.swift`.
 */
internal object NemuCloudflareChallengePolicy {
  /**
   * Cloudflare serves interstitial and Turnstile widget assets from here, and
   * only from here: Cloudflare's own CSP guidance for Turnstile asks for
   * `script-src`/`frame-src https://challenges.cloudflare.com` and names no
   * other origin, so no subdomain of it is allow-listed either.
   */
  const val CHALLENGE_PLATFORM_HOST = "challenges.cloudflare.com"

  /**
   * The orchestration path the challenge host itself serves. Already inside the
   * challenge host's own allow-list entry; kept explicit so the allow-list
   * documents both halves of the challenge platform.
   */
  const val CHALLENGE_PLATFORM_PATH_PREFIX = "/cdn-cgi/challenge-platform/"

  /** Every `Path=` variant [cookieExpiryPaths] will enumerate for one url. */
  const val MAX_COOKIE_EXPIRY_PATH_SEGMENTS = 8

  private const val ASCII_HOST_CHARACTERS = "abcdefghijklmnopqrstuvwxyz0123456789-."

  /**
   * A deliberately small, hand-maintained set of multi-label public suffixes.
   *
   * It exists for one job: stop [cookieDomainCoversChallengeHost] from treating
   * a registry suffix as a "parent domain" and letting a cookie set for `co.uk`
   * follow `reader.co.uk` home. It is **not** a public-suffix list; it carries
   * the suffixes the sources this app talks to actually live under plus the
   * common hosting suffixes, and anything missing from it degrades to the old
   * (permissive) behaviour for that one suffix rather than failing closed.
   * Nothing else in this file depends on it, and no security decision other
   * than cookie adoption is gated on it.
   */
  internal val KNOWN_MULTI_LABEL_PUBLIC_SUFFIXES: Set<String> = setOf(
    "ac.jp", "ac.uk", "co.id", "co.il", "co.in", "co.jp", "co.kr", "co.nz",
    "co.th", "co.uk", "co.za", "com.ar", "com.au", "com.br", "com.cn",
    "com.hk", "com.mx", "com.my", "com.ph", "com.pl", "com.sg", "com.tr",
    "com.tw", "com.ua", "com.vn", "edu.au", "go.jp", "gov.au", "gov.uk",
    "me.uk", "ne.jp", "net.au", "net.cn", "net.in", "net.uk", "or.jp",
    "or.kr", "org.au", "org.cn", "org.in", "org.uk", "sch.uk",
    "blogspot.com", "firebaseapp.com", "github.io", "gitlab.io", "glitch.me",
    "herokuapp.com", "netlify.app", "onrender.com", "pages.dev", "r2.dev",
    "vercel.app", "web.app", "workers.dev"
  )

  /**
   * Lowercases, drops a fully-qualified trailing dot, and rejects anything the
   * allow-list could not compare literally. An IDN host has to already be
   * punycode to be allow-listable at all.
   */
  internal fun normalizedHost(host: String?): String? {
    var value = host?.lowercase(Locale.US) ?: return null
    while (value.endsWith(".")) value = value.dropLast(1)
    if (value.isEmpty() || value.length > 253) return null
    if (value.any { it !in ASCII_HOST_CHARACTERS }) return null
    if (value.startsWith(".") || value.contains("..")) return null
    if (value.startsWith("-") || value.endsWith("-")) return null
    return value
  }

  /**
   * True for a bare registry suffix nobody can own a cookie for: a single label
   * ("com"), or one of [KNOWN_MULTI_LABEL_PUBLIC_SUFFIXES].
   */
  internal fun isPublicSuffix(host: String): Boolean {
    val normalized = normalizedHost(host) ?: return true
    if (!normalized.contains(".")) return true
    return normalized in KNOWN_MULTI_LABEL_PUBLIC_SUFFIXES
  }

  /**
   * The host a solve is pinned to, or null when this url can never be solved
   * safely. A bare registry label ("com") is refused so a malformed challenge
   * url cannot widen the allow-list to an entire suffix.
   */
  internal fun challengeHost(url: HttpUrl): String? {
    if (url.scheme != "https") return null
    if (url.username.isNotEmpty() || url.password.isNotEmpty()) return null
    val host = normalizedHost(url.host) ?: return null
    if (!host.contains(".")) return null
    if (NemuNativeHttpAddressPolicy.isNumericHostname(host)) return null
    if (NemuNativeHttpAddressPolicy.isForbiddenHostname(host)) return null
    return host
  }

  /**
   * [host] is [tree] itself or a subdomain of it. Only cookie-domain coverage
   * uses this now; the request allow-list is exact-host.
   */
  internal fun isWithin(host: String, tree: String): Boolean =
    host == tree || host.endsWith(".$tree")

  /**
   * Every request the web content is allowed to make: the one validated
   * challenge host, or Cloudflare's challenge platform. Exact hosts only.
   *
   * Split from the [Uri] overload so the rules stay testable in a plain JVM
   * unit test — `Uri` is a throwing stub outside an instrumented environment.
   */
  internal fun allowsSubresource(
    scheme: String?,
    host: String?,
    hasUserInfo: Boolean,
    challengeHost: String
  ): Boolean {
    val allowable = allowableHost(scheme, host, hasUserInfo) ?: return false
    return allowedHosts(challengeHost)?.contains(allowable) == true
  }

  /**
   * The exact hosts a solve pinned to [challengeHost] may reach: the challenge
   * host itself, then [CHALLENGE_PLATFORM_HOST]. The single source of truth for
   * both the request callbacks above and the socket guard the solver injects
   * into every frame ([NemuCloudflareSocketGuard]), so the two can never
   * disagree about what is reachable.
   *
   * Null when [challengeHost] is not already in the normalized form
   * [challengeHost] (the url overload) produces, or names an address literal
   * or a forbidden host — nothing is reachable then, not even the platform
   * host.
   */
  internal fun allowedHosts(challengeHost: String): List<String>? {
    if (normalizedHost(challengeHost) != challengeHost) return null
    if (!challengeHost.contains(".")) return null
    if (NemuNativeHttpAddressPolicy.isNumericHostname(challengeHost)) return null
    if (NemuNativeHttpAddressPolicy.isForbiddenHostname(challengeHost)) return null
    return listOf(challengeHost, CHALLENGE_PLATFORM_HOST).distinct()
  }

  internal fun allowsSubresource(uri: Uri?, challengeHost: String): Boolean {
    if (uri == null) return false
    return allowsSubresource(uri.scheme, uri.host, uri.userInfo != null, challengeHost)
  }

  /**
   * The single decision every request callback asks for.
   *
   * `shouldInterceptRequest` and `shouldOverrideUrlLoading` are called for
   * subframe loads as well as the main frame, and the Turnstile widget is a
   * subframe on [CHALLENGE_PLATFORM_HOST] — so applying the main-frame rule to
   * every navigation blocks the widget and every interactive challenge times
   * out. Only a main-frame load is held to the challenge host itself. The
   * solver's `ServiceWorkerClient` routes through here too, always as a
   * non-main-frame request.
   */
  internal fun allowsRequest(
    isForMainFrame: Boolean,
    scheme: String?,
    host: String?,
    hasUserInfo: Boolean,
    challengeHost: String,
    schemeSpecificPart: String? = null
  ): Boolean =
    if (isForMainFrame) {
      allowsMainFrameNavigation(scheme, host, hasUserInfo, challengeHost)
    } else {
      isInertFrameUri(scheme, schemeSpecificPart) ||
        isInertResourceScheme(scheme) ||
        allowsSubresource(scheme, host, hasUserInfo, challengeHost)
    }

  internal fun allowsRequest(
    isForMainFrame: Boolean,
    uri: Uri?,
    challengeHost: String
  ): Boolean {
    if (uri == null) return false
    return allowsRequest(
      isForMainFrame,
      uri.scheme,
      uri.host,
      uri.userInfo != null,
      challengeHost,
      uri.schemeSpecificPart
    )
  }

  /**
   * `blob:` and `data:` loads never leave the page: a blob is same-origin memory
   * the document created itself and a data url is inline. The challenge widget
   * runs its proof-of-work in a `blob:` worker, so refusing them stalls it.
   * Never honoured for the main frame.
   */
  internal fun isInertResourceScheme(scheme: String?): Boolean =
    "blob".equals(scheme, ignoreCase = true) || "data".equals(scheme, ignoreCase = true)

  /**
   * Inert helper frames the challenge widget creates for itself (`about:blank`,
   * `about:srcdoc`). They have no origin and load nothing on their own; every
   * subresource they request still passes through [allowsRequest]. Refusing
   * them stalls the widget at "Verifying…". Only ever honoured for subframes,
   * and only for those two exact spellings: `about:blank#…` carries
   * attacker-chosen text into the frame's url and fails closed.
   */
  internal fun isInertFrameUri(scheme: String?, schemeSpecificPart: String?): Boolean {
    if (!"about".equals(scheme, ignoreCase = true)) return false
    val rest = schemeSpecificPart?.lowercase(Locale.US) ?: return false
    return rest == "blank" || rest == "srcdoc"
  }

  /**
   * Main-frame navigation is narrower still: it must stay on the challenge
   * host. Cloudflare's platform host only ever loads as a subframe or a
   * subresource, so a top-level hop onto it — or anywhere else — is a redirect
   * away from the challenge and must not be followed.
   */
  internal fun allowsMainFrameNavigation(
    scheme: String?,
    host: String?,
    hasUserInfo: Boolean,
    challengeHost: String
  ): Boolean {
    val allowable = allowableHost(scheme, host, hasUserInfo) ?: return false
    return allowable == challengeHost
  }

  internal fun allowsMainFrameNavigation(uri: Uri?, challengeHost: String): Boolean {
    if (uri == null) return false
    return allowsMainFrameNavigation(uri.scheme, uri.host, uri.userInfo != null, challengeHost)
  }

  private fun allowableHost(scheme: String?, host: String?, hasUserInfo: Boolean): String? {
    if (!"https".equals(scheme, ignoreCase = true)) return null
    if (hasUserInfo) return null
    val normalized = normalizedHost(host) ?: return null
    if (NemuNativeHttpAddressPolicy.isNumericHostname(normalized)) return null
    if (NemuNativeHttpAddressPolicy.isForbiddenHostname(normalized)) return null
    return normalized
  }

  internal fun isChallengePlatformPath(path: String?): Boolean =
    path?.startsWith(CHALLENGE_PLATFORM_PATH_PREFIX) == true

  /**
   * A cookie may only be adopted when its domain covers the challenge host,
   * i.e. the host itself or one of its parents. Third-party cookies (including
   * the Cloudflare platform host's own) never reach the source's jar, and a
   * registry suffix is not a parent: `co.uk` does not cover `reader.co.uk`.
   * The suffix check is best-effort — see [KNOWN_MULTI_LABEL_PUBLIC_SUFFIXES].
   */
  internal fun cookieDomainCoversChallengeHost(domain: String, challengeHost: String): Boolean {
    var value = domain.lowercase(Locale.US)
    while (value.startsWith(".")) value = value.drop(1)
    val normalized = normalizedHost(value) ?: return false
    if (isPublicSuffix(normalized)) return false
    return isWithin(challengeHost, normalized)
  }

  // MARK: - Solve completion

  /**
   * True when a main-frame response is the origin actually answering the
   * solver's WebView: the challenge host itself, any non-redirect status
   * (2xx, 4xx or 5xx), and no `cf-mitigated` marker at all. This is the
   * solver's only *positive* evidence that the edge honoured the clearance the
   * WebView now holds.
   *
   * The `cf-mitigated` header is the discriminator, not the status: a
   * Cloudflare interstitial is always a *mitigated* 403/503, so the document
   * the challenge runs in can never pass, while anything unmarked is the edge
   * having let the request through to the origin. That is why every unmarked
   * status counts. The solve replays the source's failed request as a plain
   * GET, and an API or POST endpoint answers that with 404/405; an origin that
   * is struggling answers it with a 500/502/503 of its own (or Cloudflare's
   * unmarked 52x origin-error pages). Holding out for a 2xx/4xx there meant a
   * solve that already held a working clearance never settled: the hidden
   * phase timed out and discarded the cookie, and a visible dialog sat open
   * until the user cancelled it.
   *
   * A redirect status is not a document and stays out. So does every other
   * host: a redirect that leaves the challenge host after the solve is refused
   * by the main-frame allow-list ([allowsMainFrameNavigation]) before it ever
   * produces a document, so a clearance on a host whose origin always
   * redirects off-host cannot be proven here — deliberately.
   *
   * Android cannot hand this the real status and headers of every main-frame
   * response; see [NemuCloudflareMainFrameDocumentTracker] for what it feeds in.
   * Mirrors `isClearedDocumentResponse` in
   * `ios/NemuCloudflareChallengePolicy.swift`.
   */
  internal fun isClearedDocumentResponse(
    url: String?,
    status: Int,
    headers: Map<String, String>,
    challengeHost: String
  ): Boolean {
    val host = normalizedHost(url?.toHttpUrlOrNull()?.host) ?: return false
    if (host != challengeHost) return false
    if (status !in 200..599 || status in 300..399) return false
    // Any `cf-mitigated` value at all ("challenge", "block", …) means
    // Cloudflare, not the origin, produced this document.
    return headers.keys.none { it.equals("cf-mitigated", ignoreCase = true) }
  }

  /**
   * When a solve may settle and hand its cookies to the source.
   *
   * All four are required:
   * - a `cf_clearance` for the challenge host exists,
   * - it differs from the one the source already held (a stale cookie left
   *   over from the failed request is not a solve),
   * - the main-frame document on screen came from a cleared response
   *   ([isClearedDocumentResponse]), and
   * - that document's own probe does not report a challenge.
   *
   * The third condition is the one that matters. Turnstile writes a
   * `cf_clearance` from its verification request while the interstitial is
   * still on screen ("Verification successful. Waiting for … to respond"), and
   * the interstitial localizes its title, so on a non-English device the DOM
   * probe alone read that moment as "not a challenge". Settling there tore the
   * WebView down before the orchestrator's own follow-up navigation, adopted a
   * clearance the edge had not yet honoured for a real request, and the
   * retried source request was challenged again — a second checkbox. Only a
   * non-mitigated document from the challenge host proves the clearance works.
   * Mirrors `isSolveComplete` in `ios/NemuCloudflareChallengePolicy.swift`.
   */
  internal fun isSolveComplete(
    clearance: String?,
    baselineClearance: String?,
    committedDocumentCleared: Boolean,
    probeReportsChallenge: Boolean
  ): Boolean {
    if (clearance.isNullOrEmpty()) return false
    if (clearance == baselineClearance) return false
    return committedDocumentCleared && !probeReportsChallenge
  }

  /**
   * Whether the main-frame document on screen is (still) a challenge, as far
   * as completion is concerned.
   *
   * [documentChallenged] is native's own reading of the document's response
   * ([NemuCloudflareMainFrameDocumentTracker.documentChallenged]);
   * [probeInterstitial] is the page probe's `_cf_chl_opt` read, `null` when
   * that read failed. An unreadable probe counts as a challenge so a
   * mid-navigation hiccup can never let a solve settle early.
   */
  internal fun challengeOnScreen(documentChallenged: Boolean, probeInterstitial: Boolean?): Boolean =
    documentChallenged || probeInterstitial != false

  // MARK: - Solve timings and bounds
  //
  // Every value here is pinned to the Swift twin by
  // `runtime/fixtures/cloudflare-solve-policy.json` (read by the Kotlin unit
  // test, the Swift executable test and the Bun test); the table in
  // `CLOUDFLARE_SOLVE_POLICY.md` says which rules the platforms share.

  /** Hidden phase only. Once the dialog is up the user owns the pace. */
  internal const val HIDDEN_TIMEOUT_MS = 12_000L

  /**
   * First moment a challenge that is still on screen escalates from the hidden
   * WebView to the visible sheet. The solver keeps probing afterwards, so a
   * challenge that clears itself (a non-interactive managed challenge) inside
   * this window never shows anything.
   */
  internal const val FIRST_INTERACTION_MS = 3_000L

  /** How often the hidden document is probed for the `_cf_chl_opt` marker. */
  internal const val PROBE_INTERVAL_MS = 700L

  /**
   * Distinct (challenge host, cookie scope) solves that may wait at once; the
   * next one fails with [NemuCloudflareSolveFailure.QUEUE_OVERFLOW].
   */
  internal const val MAX_QUEUED_SOLVES = 8

  /**
   * The first moment an unchallenged, cleared challenge-host document ends the
   * solve with [NemuCloudflareSolveFailure.NOT_CHALLENGED]; see
   * [isUnchallengedLoad]. Android only: iOS has no such rule yet and ends the
   * same solve with `timeout` (see `CLOUDFLARE_SOLVE_POLICY.md`).
   */
  internal const val NOT_CHALLENGED_GRACE_MS = 4_000L

  /**
   * When the hidden solve hands the challenge to the user.
   *
   * The Android probe can no longer see the Turnstile widget itself (looking
   * it up from the page's main world is what broke Turnstile; see
   * `NEMU_CLOUDFLARE_PROBE_SCRIPT`), so "needs the user" is "a challenge is
   * positively on screen — a mitigated response or the `_cf_chl_opt` marker,
   * never merely an unreadable probe — and has not cleared itself within
   * [FIRST_INTERACTION_MS]". Only once, and never while the sheet is up.
   */
  internal fun shouldPresentChallenge(
    documentChallenged: Boolean,
    probeInterstitial: Boolean?,
    elapsedMs: Long,
    sheetVisible: Boolean
  ): Boolean {
    if (sheetVisible || elapsedMs < FIRST_INTERACTION_MS) return false
    return documentChallenged || probeInterstitial == true
  }

  /**
   * True while the solve is looking at the challenge host's real page without
   * Cloudflare ever having challenged this WebView: a cleared document is up,
   * no document in this solve was a mitigation response or carried the
   * `_cf_chl_opt` marker, and nothing on screen reads as a challenge.
   *
   * The source's own request *was* challenged (that is what started the
   * solve), so Cloudflare is telling the two clients apart — on Android, e.g.,
   * a rule on the `Sec-CH-UA` client hints Chromium sends and the source's
   * HTTP client does not — and there is no challenge here for the user to
   * solve. The solver ends such a solve after a short grace
   * (`NOT_CHALLENGED`) instead of waiting out its deadline and reporting a
   * misleading timeout. Never while the sheet is up: then a challenge was on
   * screen and the user is driving.
   */
  internal fun isUnchallengedLoad(
    committedDocumentCleared: Boolean,
    challengeObserved: Boolean,
    challengeOnScreen: Boolean,
    sheetVisible: Boolean
  ): Boolean =
    committedDocumentCleared && !challengeObserved && !challengeOnScreen && !sheetVisible

  /**
   * True when the response that produced a main-frame document was
   * Cloudflare's challenge interstitial: the challenge host's own url, a
   * 403/503/429, and a `cf-mitigated: challenge` header. Stricter than
   * [isNemuCloudflareMitigatedResponse] (which also admits a bare
   * `server: cloudflare` 403) because this one decides whether to show the
   * user a sheet, and a plain block page has nothing to solve.
   */
  internal fun isChallengeDocumentResponse(
    url: String?,
    status: Int?,
    headers: Map<String, String>,
    challengeHost: String
  ): Boolean {
    val host = normalizedHost(url?.toHttpUrlOrNull()?.host) ?: return false
    if (host != challengeHost) return false
    if (status != 403 && status != 503 && status != 429) return false
    return headers.any { (name, value) ->
      name.equals("cf-mitigated", ignoreCase = true) &&
        value.trim().equals("challenge", ignoreCase = true)
    }
  }

  /** How long the hidden phase keeps waiting once a cleared document is up. */
  internal const val CLEARED_DOCUMENT_GRACE_MS = 15_000L

  /**
   * The fresh hidden-phase deadline (ms from now) to arm when a main-frame
   * document from the challenge host shows up cleared, or null to leave the
   * current one alone.
   *
   * A cleared document is the solve's positive proof, but the solve only
   * settles once that document has finished loading and its probe has read
   * it. On a slow origin the fixed hidden-phase deadline could fire in between
   * and fail the solve with `timeout`, discarding a working `cf_clearance`. So
   * the first cleared document in the hidden phase re-arms the deadline once;
   * a visible dialog has no deadline to extend, and a second extension is
   * refused so a page that keeps navigating cannot hold the hidden WebView
   * open indefinitely. Mirrors `hiddenDeadlineExtension` in
   * `ios/NemuCloudflareChallengePolicy.swift`.
   */
  internal fun hiddenDeadlineExtensionMs(
    clearedDocumentCommitted: Boolean,
    alreadyExtended: Boolean,
    sheetVisible: Boolean
  ): Long? {
    if (!clearedDocumentCommitted || alreadyExtended || sheetVisible) return null
    return CLEARED_DOCUMENT_GRACE_MS
  }

  // MARK: - Cookie-jar diffing

  /**
   * Ordered `name=value` pairs of a `Cookie:`-style header. The first spelling
   * of a name wins, which is what a server reads off the wire. Pairs without a
   * `=`, or with an empty name, are dropped.
   */
  internal fun cookiePairs(header: String): List<Pair<String, String>> {
    val seen = HashSet<String>()
    val pairs = ArrayList<Pair<String, String>>()
    for (piece in header.split(";")) {
      val trimmed = piece.trim()
      val separator = trimmed.indexOf('=')
      if (separator <= 0) continue
      val name = trimmed.substring(0, separator).trim()
      if (name.isEmpty() || !seen.add(name)) continue
      pairs.add(name to trimmed.substring(separator + 1).trim())
    }
    return pairs
  }

  /**
   * The pairs in [after] that [before] did not already carry with the same
   * value, rendered back as a `Cookie:` header.
   *
   * The solver needs this because Android's [android.webkit.CookieManager] is
   * process-wide: whatever the pre-solve expiry sweep failed to remove (a
   * `Domain=.parent` or `Path=/x` cookie some *other* scope's earlier solve
   * left behind) is still readable when this solve finishes, and adopting it
   * would move one source's session into another's jar. Diffing against the
   * header as it stood at the start of this solve means only what this solve
   * actually produced is adopted.
   */
  internal fun newOrChangedCookieHeader(before: String, after: String): String {
    val baseline = cookiePairs(before).toMap()
    return cookiePairs(after)
      .filter { (name, value) -> baseline[name] != value }
      .joinToString("; ") { (name, value) -> "$name=$value" }
  }

  /**
   * Every `Domain=` spelling a cookie readable by [host] could have been set
   * with, narrowest first: the host itself (a host-only cookie, written with no
   * `Domain` attribute at all — represented by `null`), then `.host` and each
   * parent up to, but never including, a registry suffix.
   *
   * A cookie's identity is (name, domain, path), so expiring `name=` at
   * `https://host/` alone leaves every `Domain=.parent` sibling in place.
   */
  internal fun cookieExpiryDomains(host: String): List<String?> {
    val normalized = normalizedHost(host)
    if (normalized == null || !normalized.contains(".")) return listOf(null)
    val domains = ArrayList<String?>()
    domains.add(null)
    val labels = normalized.split(".")
    for (index in labels.indices) {
      val candidate = labels.subList(index, labels.size).joinToString(".")
      if (!candidate.contains(".") || isPublicSuffix(candidate)) break
      domains.add(".$candidate")
    }
    return domains
  }

  /**
   * Every `Path=` a cookie set during this solve could plausibly be scoped to,
   * from `/` down to the url's own path. Bounded: a path deeper than
   * [MAX_COOKIE_EXPIRY_PATH_SEGMENTS] is truncated rather than enumerated.
   */
  internal fun cookieExpiryPaths(path: String): List<String> {
    val paths = ArrayList<String>()
    paths.add("/")
    var current = StringBuilder()
    for (segment in path.split("/").filter { it.isNotEmpty() }.take(MAX_COOKIE_EXPIRY_PATH_SEGMENTS)) {
      current.append("/").append(segment)
      paths.add(current.toString())
    }
    return paths
  }

  /**
   * The `Set-Cookie` lines that expire [name] for one (domain, path) identity,
   * written against the challenge origin.
   *
   * Two lines, because a partitioned (CHIPS) cookie is a different identity
   * from its unpartitioned twin. Cloudflare sets `cf_clearance` with
   * `Partitioned`, and WebView's `CookieManager.getCookie(url)` *does* return
   * cookies partitioned under the url's own top-level site
   * (`CookiePartitionKey::FromWire(SchemefulSite(url), kSameSite)` in
   * `android_webview/browser/cookie_manager.cc`), which is exactly the
   * partition a solve's top-level challenge page writes into. `setCookie`,
   * though, only partitions a line that says `Partitioned`
   * (`CanonicalCookie::Create` drops the key otherwise), so a plain expiry
   * line never reached a partitioned clearance: an earlier solve's cookie
   * survived the sweep, rode along on the next challenge load, and could let
   * that load through without issuing anything new — the solve then waited
   * out its timeout for a clearance that never changed. The second line
   * carries `Partitioned`, and so lands in the same partition `getCookie`
   * reads. `Secure` is set on both: the origin is https, `__Secure-`/`__Host-`
   * names require it, and a partitioned cookie is invalid without it.
   */
  internal fun cookieExpiryLines(name: String, domain: String?, path: String): List<String> {
    val base = buildString {
      append(name).append("=; Max-Age=0; Path=").append(path)
      if (domain != null) append("; Domain=").append(domain)
      append("; Secure")
    }
    return listOf(base, "$base; Partitioned")
  }
}

/**
 * Stable, machine-readable `nemuAidokuCfFailed` reasons. The JS Nemu Agent
 * sheet maps these onto localized copy; anything unknown falls back to the
 * generic failure string. Mirrors `NemuCloudflareSolveFailure` on iOS, plus
 * [NOT_CHALLENGED], which only Android raises today; the shared set is pinned
 * by `runtime/fixtures/cloudflare-solve-policy.json`.
 */
internal enum class NemuCloudflareSolveFailure(val reason: String) {
  UNSUPPORTED_URL("unsupported-url"),
  BLOCKED_DESTINATION("blocked-destination"),

  /**
   * The network boundary could not be installed, so nothing was loaded. iOS:
   * the `WKContentRuleList` failed to compile. Android: this WebView has no
   * `DOCUMENT_START_SCRIPT` support, or the socket guard would not register.
   */
  RULE_LIST_UNAVAILABLE("rule-list-unavailable"),
  NO_PRESENTER("no-presenter"),
  NAVIGATION_FAILED("navigation-failed"),
  TIMEOUT("timeout"),
  CANCELLED("cancelled"),
  QUEUE_OVERFLOW("queue-overflow"),
  INTERRUPTED("interrupted"),

  /**
   * The url names a host this source never reached, or names it without a
   * cookie scope at all. Only hosts that answered one of this source's own
   * requests with a Cloudflare mitigation can be solved.
   */
  UNSOLICITED_HOST("unsolicited-host"),

  /**
   * The challenge host served the WebView its real page without ever
   * presenting a challenge, and no new clearance appeared. Cloudflare is
   * treating the WebView and the source's own requests differently (e.g. a
   * rule keyed on request headers only a browser sends), so there is nothing
   * the user could solve here; retrying the solve cannot change that.
   */
  NOT_CHALLENGED("not-challenged")
}

/**
 * Whether the main-frame document the solver's WebView shows came from a
 * cleared response — Android's stand-in for the iOS solver's
 * `decidePolicyFor navigationResponse:` + `didCommit` pair.
 *
 * **What Android can observe.** A [android.webkit.WebViewClient] never sees
 * the status or headers of a main-frame response WebView fetched itself
 * (`shouldInterceptRequest` only sees the request, and answering it ourselves
 * would mean re-issuing the challenge's navigations outside WebView's network
 * stack, cookies and all). What it does get:
 *
 * - `shouldInterceptRequest` for every main-frame request, before it is sent
 *   ([mainFrameRequestStarted]);
 * - `onReceivedHttpError` for every response with status >= 400, main frame
 *   included, with that response's status and headers
 *   ([mainFrameHttpError]) — which is exactly how a Cloudflare interstitial
 *   (a mitigated 403/503) arrives;
 * - `onReceivedError` when the main-frame load fails outright
 *   ([mainFrameLoadFailed]);
 * - `onPageStarted` / `onPageFinished` for the document itself
 *   ([mainFrameStarted] / [mainFrameFinished]).
 *
 * So a main-frame load that finished without an HTTP error is taken as the
 * 2xx it must have been (a 3xx never becomes a document), and its host is read
 * from the url that finished, after redirects. **The tradeoff:** a 2xx
 * response carrying `cf-mitigated` is indistinguishable from a clean one here.
 * Cloudflare serves its interstitials as 403/503, so that is not a shape seen
 * in practice, and the probe's language-independent `_cf_chl_opt` marker still
 * reports any interstitial document as a challenge regardless of status.
 *
 * **Why it resolves on finish, not start.** Chromium posts `onPageStarted` at
 * commit in current WebView builds but has not always done so, and it also
 * fires for some same-document navigations. Resolving only once the load has
 * finished guarantees the response (and any `onReceivedHttpError`) came first
 * whatever that ordering is; `onPageStarted` only ever *withdraws* the verdict,
 * so between a new document's start and its finish the solver waits rather
 * than trusting the previous document's.
 *
 * A start or finish with no main-frame request since the last one (a
 * same-document `history.replaceState`, which the orchestrator uses to strip
 * its `__cf_chl_*` params) leaves the verdict as it is: the document did not
 * change.
 *
 * Thread-safe. `shouldInterceptRequest` runs on a WebView background thread
 * and reports synchronously, before it returns and the request is sent, so a
 * request is always recorded ahead of its own response's callbacks. Hopping it
 * to the main thread first would let Chromium's UI-thread callbacks for that
 * response race the hop.
 */
internal class NemuCloudflareMainFrameDocumentTracker(private val challengeHost: String) {
  private var requestPending = false
  private var pendingAllowed = false
  private var pendingErrorStatus: Int? = null
  private var pendingErrorHeaders: Map<String, String> = emptyMap()
  private var pendingLoadFailed = false
  /**
   * Set by this request's own `onPageStarted`. A late `onPageFinished` for the
   * previous document can arrive after the next request has already begun;
   * without this it would be scored with the new request's (still clean)
   * state and swallow the new document's start and finish.
   */
  private var pendingStarted = false

  /** Starts false: the document a solve opens on is the challenge itself. */
  @get:Synchronized
  var committedDocumentCleared = false
    private set

  /**
   * The main-frame document on screen (from its start) came from Cloudflare's
   * challenge interstitial ([NemuCloudflareChallengePolicy.isChallengeDocumentResponse]).
   * Unlike [committedDocumentCleared] this is set as soon as the document
   * starts: `onReceivedHttpError` for the main frame lands before
   * `onPageStarted` on current WebView builds (observed on 133), and a late
   * error only ever makes it true on the finish.
   */
  @get:Synchronized
  var documentChallenged = false
    private set

  /** Some main-frame document in this solve was a challenge interstitial. */
  @get:Synchronized
  var challengeObserved = false
    private set

  /**
   * Bumped whenever the document the verdict speaks for changes, so a probe
   * dispatched against the previous document is not read against the new one.
   */
  @get:Synchronized
  var documentGeneration = 0
    private set

  /** [allowed] is the solver's own request decision for this navigation. */
  @Synchronized
  fun mainFrameRequestStarted(allowed: Boolean) {
    requestPending = true
    pendingAllowed = allowed
    pendingErrorStatus = null
    pendingErrorHeaders = emptyMap()
    pendingLoadFailed = false
    pendingStarted = false
    committedDocumentCleared = false
    documentChallenged = false
  }

  private fun pendingChallenged(url: String?): Boolean =
    pendingAllowed &&
      NemuCloudflareChallengePolicy.isChallengeDocumentResponse(
        url = url,
        status = pendingErrorStatus,
        headers = pendingErrorHeaders,
        challengeHost = challengeHost
      )

  @Synchronized
  fun mainFrameHttpError(status: Int, headers: Map<String, String>) {
    if (!requestPending) return
    pendingErrorStatus = status
    pendingErrorHeaders = headers
  }

  @Synchronized
  fun mainFrameLoadFailed() {
    if (!requestPending) return
    pendingLoadFailed = true
  }

  /**
   * Returns whether the document that just started *looks* cleared from what
   * its response has reported so far — [url] on the challenge host, allowed,
   * not failed, and no mitigated `onReceivedHttpError`. That is never a
   * verdict (it only ever withdraws [committedDocumentCleared]; see the class
   * KDoc for why resolution waits for the finish); the solver uses it only to
   * extend the hidden-phase deadline while a slow origin page loads.
   */
  @Synchronized
  fun mainFrameStarted(url: String? = null): Boolean {
    if (!requestPending) return false
    pendingStarted = true
    documentGeneration += 1
    committedDocumentCleared = false
    documentChallenged = pendingChallenged(url)
    if (documentChallenged) challengeObserved = true
    return pendingAllowed &&
      !pendingLoadFailed &&
      NemuCloudflareChallengePolicy.isClearedDocumentResponse(
        url = url,
        status = pendingErrorStatus ?: 200,
        headers = pendingErrorHeaders,
        challengeHost = challengeHost
      )
  }

  @Synchronized
  fun mainFrameFinished(url: String?) {
    if (!requestPending || !pendingStarted) return
    requestPending = false
    documentGeneration += 1
    documentChallenged = pendingChallenged(url)
    if (documentChallenged) challengeObserved = true
    committedDocumentCleared = pendingAllowed &&
      !pendingLoadFailed &&
      NemuCloudflareChallengePolicy.isClearedDocumentResponse(
        url = url,
        // No `onReceivedHttpError` for this load: it was not a >= 400.
        status = pendingErrorStatus ?: 200,
        headers = pendingErrorHeaders,
        challengeHost = challengeHost
      )
  }
}

/** How long a recorded challenge host stays solvable. */
internal const val NEMU_CLOUDFLARE_CHALLENGE_HOST_TTL_MS = 10 * 60 * 1_000L
internal const val NEMU_CLOUDFLARE_MAX_CHALLENGE_HOSTS_PER_SCOPE = 32
internal const val NEMU_CLOUDFLARE_MAX_CHALLENGE_HOST_SCOPES = 128

private val NEMU_CLOUDFLARE_SERVER_HEADER_VALUES = setOf("cloudflare", "cloudflare-nginx")

/**
 * True when this response *looks like* Cloudflare turning the source's request
 * away rather than the origin answering it: a 403/503 plus either Cloudflare's
 * own `server` banner or the `cf-mitigated` marker.
 *
 * Both signals are remote-controlled strings, so this is a relevance filter,
 * not proof of anything — it keeps ordinary 404s, 200s and non-Cloudflare 403s
 * from filling the registry, and nothing more. Treat a `true` here as "this
 * host is worth offering the user a solve for", never as "this host is safe to
 * load".
 */
internal fun isNemuCloudflareMitigatedResponse(
  status: Int,
  headers: Map<String, String>
): Boolean {
  if (status != 403 && status != 503) return false
  for ((name, value) in headers) {
    if (name.equals("cf-mitigated", ignoreCase = true) && value.isNotBlank()) return true
    if (
      name.equals("server", ignoreCase = true) &&
      value.trim().lowercase(Locale.US) in NEMU_CLOUDFLARE_SERVER_HEADER_VALUES
    ) {
      return true
    }
  }
  return false
}

/**
 * Hosts that answered one source's own requests with a Cloudflare mitigation.
 *
 * **What this gate is for.** `solveCloudflare` renders a source-named url in an
 * in-app WebView with scripting on, so the url cannot be taken on the isolate's
 * word alone. The registry narrows the set of urls a source can aim that WebView
 * at from "any public https origin" down to "an origin this same source reached
 * in the last ten minutes, which answered with something that looks like a
 * Cloudflare mitigation".
 *
 * **What it does not do.** It is a rate-and-relevance gate, not an authorization
 * check. A source chooses its own request targets, so it can put a host in here
 * on purpose simply by requesting it — a source that wants `cdn.partner.example`
 * solved need only fetch it first and have it answer 403 behind Cloudflare. The
 * header test above is a heuristic on attacker-adjacent input (`server:` and
 * `cf-mitigated:` are just strings the remote sent), so any origin willing to
 * send `server: cloudflare` with a 403 qualifies. What the registry actually
 * guarantees is narrower and still worth having: no source can have a host
 * solved that *it* never talked to, no source inherits another source's hosts, a
 * recorded host expires, and the jar a solve publishes into is the same jar the
 * recording request used. The thing that keeps a solved WebView from being
 * useful as a probe is the address policy plus the exact-host allow-list above,
 * not this registry.
 *
 * Keyed by the exact cookie scope the source's own requests are made under
 * (`<profileScope>::<registryId>:<sourceId>`), which is the same key
 * `sandboxCookieStore` and `nativeHttpCookieStore` use — so a recorded host
 * and the jar a solve publishes into always belong to the same execution
 * identity. No other spelling of the scope matches.
 *
 * Bounded on both axes and monotonically timed, so it never grows and a system
 * clock change cannot extend an entry's life. Mirrors
 * `NemuCloudflareChallengeHostRegistry` in
 * `ios/NemuCloudflareChallengePolicy.swift`.
 */
internal class NemuCloudflareChallengeHostRegistry(
  private val maxHostsPerScope: Int = NEMU_CLOUDFLARE_MAX_CHALLENGE_HOSTS_PER_SCOPE,
  private val maxScopes: Int = NEMU_CLOUDFLARE_MAX_CHALLENGE_HOST_SCOPES,
  private val ttlMs: Long = NEMU_CLOUDFLARE_CHALLENGE_HOST_TTL_MS,
  private val nowMs: () -> Long = { System.nanoTime() / 1_000_000L }
) {
  private val scopes = object : LinkedHashMap<String, LinkedHashMap<String, Long>>(16, 0.75f, true) {}

  /** Records [host] when [status]/[headers] say Cloudflare turned it away. */
  @Synchronized
  fun record(
    cookieScope: String?,
    host: String?,
    status: Int,
    headers: Map<String, String>
  ) {
    if (!isNemuCloudflareMitigatedResponse(status, headers)) return
    val scopeKey = nemuValidatedCookieScope(cookieScope) ?: return
    val normalizedHost = NemuCloudflareChallengePolicy.normalizedHost(host) ?: return
    if (!normalizedHost.contains(".")) return
    val hosts = scopes.getOrPut(scopeKey) {
      object : LinkedHashMap<String, Long>(16, 0.75f, true) {}
    }
    hosts[normalizedHost] = nowMs()
    prune(hosts)
    while (hosts.size > maxHostsPerScope) {
      val eldest = hosts.entries.iterator()
      if (!eldest.hasNext()) break
      eldest.next()
      eldest.remove()
    }
    while (scopes.size > maxScopes) {
      val eldest = scopes.entries.iterator()
      if (!eldest.hasNext()) break
      eldest.next()
      eldest.remove()
    }
  }

  /** True when this scope reached [host] and the record has not expired. */
  @Synchronized
  fun allows(cookieScope: String?, host: String?): Boolean {
    val scopeKey = nemuValidatedCookieScope(cookieScope) ?: return false
    val normalizedHost = NemuCloudflareChallengePolicy.normalizedHost(host) ?: return false
    val hosts = scopes[scopeKey] ?: return false
    prune(hosts)
    if (hosts.isEmpty()) {
      scopes.remove(scopeKey)
      return false
    }
    return hosts.containsKey(normalizedHost)
  }

  @Synchronized
  fun clear() {
    scopes.clear()
  }

  @Synchronized
  fun clearScope(cookieScope: String?) {
    val scopeKey = nemuValidatedCookieScope(cookieScope) ?: return
    scopes.remove(scopeKey)
  }

  @Synchronized
  internal fun sizeForTesting(cookieScope: String?): Int {
    val scopeKey = nemuValidatedCookieScope(cookieScope) ?: return 0
    val hosts = scopes[scopeKey] ?: return 0
    prune(hosts)
    return hosts.size
  }

  @Synchronized
  internal fun scopeCountForTesting(): Int = scopes.size

  private fun prune(hosts: LinkedHashMap<String, Long>) {
    val now = nowMs()
    hosts.entries.removeAll { now - it.value >= ttlMs }
  }
}
