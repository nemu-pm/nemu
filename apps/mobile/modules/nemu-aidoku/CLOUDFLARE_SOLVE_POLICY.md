# Cloudflare solve policy: one table for both platforms

The on-demand Cloudflare solver exists twice, `ios/NemuAidokuCloudflareSolver.swift`
and `runtime/kotlin/NemuCloudflareSolver.kt`. The WebView sessions cannot share
code, but the rules they follow can: every timing, bound and failure reason lives
in the pure policy file on each side (`ios/NemuCloudflareChallengePolicy.swift`,
`runtime/kotlin/NemuCloudflareChallengePolicy.kt`), and one fixture pins them to
each other:

`runtime/fixtures/cloudflare-solve-policy.json`

| Read by | Runs where |
|---|---|
| `runtime/iosTest/NemuCloudflareChallengePolicyTests.swift` | locally through `mobileNativeHttpSsrfPolicy.test.ts` (needs Xcode) and the iOS CI job |
| `runtime/kotlinTest/NemuCloudflareSolvePolicyTest.kt` | the Android CI job (`:nemu-aidoku:testDebugUnitTest`); there is no JVM in the usual local setup |
| `apps/mobile/src/lib/mobileCloudflareSolvePolicy.test.ts` | every `bun test`; also pins both policy files' literals as text, so a Kotlin drift fails locally too |

Change a value in the fixture and in both policy files in the same commit.

## The shared rules

| Rule | iOS | Android | Fixture key | Tested by |
|---|---|---|---|---|
| Hidden phase deadline | `hiddenTimeoutSeconds` 12 | `HIDDEN_TIMEOUT_MS` 12 000 | `hiddenTimeoutMs` | Swift, Kotlin, Bun (text) |
| Earliest escalation to the visible sheet | `firstInteractionSeconds` 3 | `FIRST_INTERACTION_MS` 3 000 | `firstInteractionMs` | Swift, Kotlin, Bun (text) |
| Probe interval | `probeIntervalSeconds` 0.7 | `PROBE_INTERVAL_MS` 700 | `probeIntervalMs` | Swift, Kotlin, Bun (text) |
| Hidden deadline re-arm after a cleared document (once, never with the sheet up) | `hiddenDeadlineExtension` 15 | `hiddenDeadlineExtensionMs` 15 000 | `clearedDocumentGraceMs`, `hiddenDeadlineExtension` rows | Swift, Kotlin |
| Solve completion (fresh `cf_clearance`, cleared committed document, probe not a challenge) | `isSolveComplete` | `isSolveComplete` | `solveComplete` rows | Swift, Kotlin |
| Queue bound, then `queue-overflow` | `maxQueuedSolves` 8 | `MAX_QUEUED_SOLVES` 8 | `maxQueuedSolves` | Swift, Kotlin, Bun (text) |
| Queue merge key | (challenge host, cookie scope) | (challenge host, cookie scope) | `mergeKey` | documented only; both queues are session code |
| Failure reasons the sheet maps to copy | `NemuCloudflareSolveFailure` (10) | `NemuCloudflareSolveFailure` (11) | `failureReasons`, `androidOnlyFailureReasons` | Swift, Kotlin, Bun (union + copy in en/zh/ja) |
| Present rule timing: not before `firstInteractionMs`, never while the sheet is up | `shouldPresentChallenge` | `shouldPresentChallenge` | `presentRule` rows | Swift, Kotlin |
| Challenge-host registry: 10 min TTL, 32 hosts per scope, 128 scopes | `NemuCloudflareChallengeHostRegistry` | `NemuCloudflareChallengeHostRegistry` | not in the fixture | each platform's existing registry tests |

Once the sheet is on screen neither platform has a timeout: the user owns the pace.

## Where the platforms differ, and why

**Present-rule evidence.** The timing is shared; what counts as "the user has to
act" is not. iOS reads the document in the page's own world and the probe reports
`needsInteraction` (a Turnstile widget or an error panel in the DOM), so a managed
challenge that clears by itself never shows a sheet. Android lost that read (looking
the widget up from the main world broke Turnstile) and presents on "a challenge
document is on screen": a mitigated main-frame response or the `_cf_chl_opt` marker.
The fixture's `challengeNeedsUser` column maps to `needsInteraction` on iOS and to
`documentChallenged = probeInterstitial = true` on Android.

**User-Agent of a solved source's requests.** A clearance only works next to the UA that
solved it. The iOS solver presents the source's own UA or the Aidoku default, so native adds
the default to any scoped request that carries `cf_clearance` and names no UA
(`NemuNativeHttpRequestHeaderPolicy.clearanceUserAgent`). Android solves with a Chrome UA and
binds it to the clearance value (`NemuCloudflareUserAgentBindings`). Neither relies on the
runtime's own list of challenged hosts: the sandbox reloads the source for every operation,
so that list is empty on the retry.

**`not-challenged` (Android only).** Android ends a solve early, after
`NOT_CHALLENGED_GRACE_MS` (4 s), when the challenge host served the WebView its
real page without ever challenging it (`isUnchallengedLoad`; rows under
`androidOnly.unchallengedLoad`). That happens when Cloudflare tells the WebView
and the source's HTTP client apart, for example by a rule on the `Sec-CH-UA`
client hints Chromium sends. iOS has no such rule and ends the same solve with
`timeout` after 12 s. The JS union names `not-challenged` and the sheet has copy for
it in en, zh and ja, so an iOS port is a native-only change.

Decision (2026-11-13): keep the divergence. The iOS WebView runs with the same
User-Agent the source's requests use, so Cloudflare has less to tell apart and the
case is rarer there; the port touches the live WKWebView session
(`challengeObserved` from `isChallengeDocumentResponse` on main-frame navigation
responses, plus the 4 s grace in the probe tick) and can only be exercised against
a live challenged host, which a simulator with public-domain sources cannot provide.
When it is ported: move `not-challenged` from `androidOnlyFailureReasons` to
`failureReasons`, move the `unchallengedLoad` rows up a level, add the Swift case and
`isUnchallengedLoad`, and the three tests will enforce the rest.

**Rule-list enforcement scope.** iOS compiles a `WKContentRuleList` that WebKit
applies to WebSocket handshakes and service-worker loads as well as page
subresources. Android enforces in `shouldInterceptRequest`, `shouldOverrideUrlLoading`
and a process-global `ServiceWorkerClient`, and can only guard WebSockets from a
document-start page script. Same allow-list on both (exact challenge host plus
`challenges.cloudflare.com`), different strength; see the headers of both policy files.

**Main-frame response visibility.** iOS sees every main-frame response's status and
headers in `decidePolicyFor navigationResponse`. Android only sees responses of
status 400 and above (`onReceivedHttpError`), so a 2xx carrying `cf-mitigated` is
indistinguishable from a clean document there; `NemuCloudflareMainFrameDocumentTracker`
explains the tradeoff. `isClearedDocumentResponse` is the same function on both.

**Rule-list unavailable.** Same reason code, different cause: iOS could not compile
or store the rule list; Android has no `DOCUMENT_START_SCRIPT` support or the socket
guard would not register. Both fail closed before anything loads.
