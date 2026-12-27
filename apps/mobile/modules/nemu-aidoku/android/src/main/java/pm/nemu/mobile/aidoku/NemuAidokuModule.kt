package pm.nemu.mobile.aidoku

import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.CookieManager
import com.facebook.drawee.backends.pipeline.Fresco
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.types.OptimizedRecord
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import okhttp3.Call
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.ResponseBody
import okhttp3.MediaType.Companion.toMediaTypeOrNull

/** Matches the JS output-safety cap for `modify_image_request` results. */
private const val NEMU_SOURCE_IMAGE_MAX_HEADERS = 96
private const val NEMU_NATIVE_HTTP_VERSION = "built-in"
private const val NEMU_ASYNC_HTTP_MAX_TIMEOUT_MS = 30_000
private const val NEMU_SYNC_HTTP_MAX_TIMEOUT_MS = 12_000
private const val NEMU_NATIVE_HTTP_TEMP_MAX_AGE_MS = 60 * 60 * 1_000L
private const val NEMU_NATIVE_HTTP_TEMP_ACTIVE_GRACE_MS = 5 * 60 * 1_000L
private const val NEMU_NATIVE_HTTP_TEMP_MAX_FILES = 128
private const val NEMU_NATIVE_HTTP_TEMP_MAX_BYTES = 256L * 1024 * 1024
private val NEMU_NATIVE_HTTP_TEMP_FILE_PATTERN = Regex(
  "^nemu-http-(?:\\d+|stage-\\d+|output-\\d+|" +
    "stage-segment-\\d{2}-\\d+|output-segment-\\d{2}-\\d+)\\.part$"
)
/**
 * Platform-browser UA for native requests that name none and carry no source
 * cookie scope. Source-scoped requests get none from native; see
 * [NemuNativeHttpRequestHeaderPolicy.fallbackUserAgent].
 */
private const val MOBILE_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Mobile Safari/537.36"

/**
 * Options for the on-demand Cloudflare solver. Both fields are optional so
 * `solveCloudflare(url)` stays callable with a single argument.
 */
@OptimizedRecord
class NemuAidokuCloudflareSolveOptions : Record {
  /**
   * Which per-source cookie jars a solved clearance cookie is written into.
   * Absent means nothing is adopted, so the clearance only lives in the shared
   * WebView CookieManager.
   */
  @Field
  var cookieScope: String? = null

  /**
   * The User-Agent the follow-up source requests will send. A clearance cookie
   * is bound to it, so a mismatch makes the solve useless.
   */
  @Field
  var userAgent: String? = null
}

@OptimizedRecord
class NemuAidokuHttpRequest : Record {
  @Field
  var requestId: String? = null

  @Field
  var cookieScope: String? = null

  @Field
  var url: String = ""

  @Field
  var method: String = "GET"

  @Field
  var headers: Map<String, String> = emptyMap()

  @Field
  var body: String? = null

  @Field
  var timeoutMs: Int? = null

  @Field
  var responseMode: String = "auto"

  @Field
  var maxResponseBytes: Int? = null

  @Field
  var requireHttps: Boolean = false

  /** false: a 3xx response is returned instead of followed. */
  @Field
  var followRedirects: Boolean = true
}

@OptimizedRecord
class NemuAidokuHttpFileRequest : Record {
  @Field
  var requestId: String? = null

  @Field
  var cookieScope: String? = null

  @Field
  var url: String = ""

  @Field
  var headers: Map<String, String> = emptyMap()

  @Field
  var timeoutMs: Int? = null

  @Field
  var maxResponseBytes: Int = 0

  @Field
  var requireHttps: Boolean = false

  @Field
  var maxImageDimension: Int? = null

  @Field
  var maxImagePixels: Int? = null

  @Field
  var allowLongStripSegments: Boolean = false
}

private data class NativeHttpResult(
  val status: Int,
  val headers: Map<String, String> = emptyMap(),
  val bytes: ByteArray = ByteArray(0),
  val error: String? = null,
  /** The response's URL after redirects, for a completed response only. */
  val url: String? = null
)

private data class NativeHttpFileResult(
  val status: Int,
  val headers: Map<String, String> = emptyMap(),
  val kind: String = "file",
  val fileUri: String? = null,
  val byteLength: Long? = null,
  val manifestVersion: Int? = null,
  val imageWidth: Long? = null,
  val imageHeight: Long? = null,
  val imageSegments: List<NativeHttpImageSegmentResult> = emptyList(),
  val error: String? = null
)

private data class NativeHttpImageSegmentResult(
  val fileUri: String,
  val byteLength: Long,
  val width: Long,
  val height: Long,
  val mimeType: String
)

class NemuAidokuModule : Module() {
  private val nativeHttpCookieStore = NemuNativeHttpCookieStore()
  private val sandboxCookieStore = AidokuSandboxCookieStore()
  // Hosts that answered this source's own requests with a Cloudflare
  // mitigation. `solveCloudflare` renders a source-named url in a WebView, so
  // it may only be pointed at an origin the source actually reached.
  private val cloudflareChallengeHosts = NemuCloudflareChallengeHostRegistry()
  // Which UA each source's solved clearance is bound to; see the class KDoc.
  // Lives and dies with the two jars above.
  private val cloudflareUserAgentBindings = NemuCloudflareUserAgentBindings()
  private val sandboxManagerOwner = AidokuSandboxManagerOwner<AidokuSandboxManager>()
  // `newBuilder()` shares the dispatcher's connection pool and thread pool.
  // Creating a brand-new client per WASM request prevented keep-alive reuse and
  // made a source operation pay a fresh DNS/TLS setup for every page/API call.
  private val baseHttpClient = OkHttpClient.Builder()
    .cookieJar(CookieJar.NO_COOKIES)
    // Source packages are untrusted programs. Resolve only public destinations,
    // bypass process/system HTTP proxies that could relay private-network URLs,
    // and re-check the connected peer before every redirect hop sends bytes.
    // The pre-flight runs first because OkHttp resolves IP-literal hosts itself
    // and would otherwise reach the network interceptor only after connecting.
    .proxy(NEMU_NATIVE_HTTP_DIRECT_PROXY)
    .dns(NemuPublicAddressDns)
    .addInterceptor(NemuPublicAddressPreflightInterceptor())
    .addInterceptor(AidokuExplicitCookiePolicyInterceptor())
    .addNetworkInterceptor(NemuHttpsOnlyRedirectInterceptor())
    .addNetworkInterceptor(NemuPublicAddressNetworkInterceptor())
    .followRedirects(true)
    .followSslRedirects(true)
    .build()
  private val inFlightHttpCalls = ConcurrentHashMap.newKeySet<Call>()
  private val foregroundOnlyHttpCalls = ConcurrentHashMap.newKeySet<Call>()
  private val inFlightHttpCallsById = ConcurrentHashMap<String, Call>()
  private val preparedHttpRequestIds = ConcurrentHashMap.newKeySet<String>()
  private val cancelledHttpRequestIds = ConcurrentHashMap.newKeySet<String>()
  private val appIsActive = AtomicBoolean(true)
  /**
   * Latched in `OnDestroy` before anything is torn down. The solver's teardown
   * path posts its failure events to the main looper, so they land *after* the
   * module's app context has gone; `sendEvent` on a destroyed module is at best
   * a no-op and at worst a crash. iOS gets this for free by capturing the
   * module weakly (`[weak module]` in `solveCloudflareAsync`); Kotlin lambdas
   * capture strongly, so the guard has to be explicit.
   */
  private val isDestroyed = AtomicBoolean(false)
  private var imageMemoryCallbacks: ComponentCallbacks2? = null
  private var imageMemoryCallbacksContext: Context? = null
  // Explicit, never-inline Cloudflare verification. The solver owns its own
  // narrower boundary (`NemuCloudflareChallengePolicy`) because a WebView
  // cannot be routed through OkHttp's DNS + connected-peer gate.
  /**
   * The solver cannot run without document-start scripts (its socket guard is
   * one), so a WebView lacking them must not advertise it: the Nemu Agent
   * sheet would otherwise offer a Retry that fails with
   * `rule-list-unavailable` every time. Computed on first use, off the main
   * thread (`getHttpClientStatus` runs on the JS thread); see
   * [nemuCloudflareDocumentStartScriptSupported].
   */
  private val supportsCloudflareSolver by lazy {
    nemuCloudflareDocumentStartScriptSupported()
  }
  private val cloudflareSolver by lazy {
    NemuCloudflareSolver(
      activityProvider = { appContext.currentActivity },
      emit = { name, payload -> emitModuleEvent(name, payload) },
      adoptCookies = ::adoptSolvedCloudflareCookies,
      storedClearance = ::storedCloudflareClearance,
      allowsChallengeHost = cloudflareChallengeHosts::allows
    )
  }

  override fun definition() = ModuleDefinition {
    Name("NemuAidoku")

    // Emitted by the on-demand Cloudflare solver (`solveCloudflare`) so the JS
    // "Nemu Agent" sheet can render live progress without blocking the RN
    // thread. Synchronous WASM HTTP calls surface the challenge immediately;
    // these events are for the explicit, non-blocking verification + retry.
    Events(
      "nemuAidokuCfSolveStart",
      "nemuAidokuCfWaiting",
      "nemuAidokuCfCaptcha",
      "nemuAidokuCfSuccess",
      "nemuAidokuCfFailed",
      "nemuNetworkAccessChanged"
    )

    Function("isAvailable") {
      true
    }

    Function("getNetworkAccessState") {
      "notRestricted"
    }

    // Android's JavaScriptCore ships without ICU, so JS has no
    // `Intl.DisplayNames`; the platform's CLDR names stand in for it.
    Function("getLanguageDisplayNames") { codes: List<String>, displayLanguage: String ->
      NemuLanguageDisplayNames.displayNames(codes, displayLanguage)
    }

    Function("getHttpClientStatus") {
      mapOf(
        "available" to true,
        "abiVersion" to 7,
        "supportsRequestLifecycle" to true,
        "supportsCloudflareSolver" to supportsCloudflareSolver,
        "version" to NEMU_NATIVE_HTTP_VERSION,
        "platform" to "android",
        "detail" to "Built-in native source networking is available."
      )
    }

    Function("getAidokuSandboxStatus") {
      if (!androidx.javascriptengine.JavaScriptSandbox.isSupported()) {
        AidokuSandboxStatus(
          false,
          "Android System WebView does not provide the isolated JavaScript sandbox."
        ).toMap()
      } else {
        AidokuSandboxStatus(
          true,
          "Isolated Android WebAssembly runtime is available."
        ).toMap()
      }
    }

    Function("prepareHttpRequest") { requestId: String ->
      prepareHttpRequest(requestId)
    }

    Function("cancelHttpRequest") { requestId: String ->
      cancelHttpRequest(requestId)
    }

    Function("releaseHttpRequest") { requestId: String ->
      releaseHttpRequest(requestId)
    }

    OnCreate {
      registerImageMemoryCallbacks()
      appContext.backgroundCoroutineScope.launch {
        appContext.reactContext?.applicationContext?.cacheDir?.let(
          ::pruneNativeHttpTemporaryFiles
        )
      }
    }

    OnActivityEntersForeground {
      appIsActive.set(true)
    }

    OnActivityEntersBackground {
      appIsActive.set(false)
      // Foreground synchronous WASM work must stop when its UI disappears.
      // Async requests (headless refresh and the isolated Aidoku executor) are
      // allowed to finish so switching apps does not turn a valid background
      // fetch into an artificial network error.
      cancelForegroundOnlyWork()
      clearImageMemoryCache()
    }

    OnDestroy {
      appIsActive.set(false)
      // Before `cancelAll()` below: its failure events are posted to the main
      // looper and would otherwise be delivered through a module that no longer
      // has an app context.
      isDestroyed.set(true)
      unregisterImageMemoryCallbacks()
      // No solver WebView may outlive the app context that hosts it.
      cloudflareSolver.cancelAll()
      cancelInFlightWork()
      nativeHttpCookieStore.close()
      sandboxManagerOwner.destroy { it.close() }
      sandboxCookieStore.close()
    }

    // Scoped local-network allowance. Only the host app calls these, from the
    // server-URL setting the user typed; a source package has no way to reach
    // them (see NemuNativeLocalNetworkAllowance).
    Function("setLocalNetworkAllowance") { sourceKey: String, urls: List<String> ->
      NemuNativeLocalNetworkAllowance.setGrant(sourceKey, urls)
    }

    Function("clearAllLocalNetworkAllowances") {
      NemuNativeLocalNetworkAllowance.clearAllGrants()
    }

    AsyncFunction("clearImageMemoryCache") {
      clearImageMemoryCache()
    }

    AsyncFunction("resetMobileSourceProfileAuthState") { promise: Promise ->
      resetMobileSourceProfileAuthState(promise)
    }

    AsyncFunction("clearSourceCookies") { cookieScope: String, promise: Promise ->
      clearSourceCookies(cookieScope, promise)
    }

    AsyncFunction("cancelCloudflareSolve") { promise: Promise ->
      // The JS sheet was dismissed. Drop the queue, abort the in-flight solve
      // and dismiss its challenge dialog; each one reports `cancelled`.
      cloudflareSolver.cancelUserSolves()
      promise.resolve(null)
    }

    AsyncFunction("sendHttpRequest") { request: NemuAidokuHttpRequest, promise: Promise ->
      sendHttpRequestAsync(
        request,
        NEMU_ASYNC_HTTP_MAX_TIMEOUT_MS,
        allowBackground = true,
        promise = promise
      )
    }

    AsyncFunction("downloadHttpFile") { request: NemuAidokuHttpFileRequest, promise: Promise ->
      downloadHttpFileAsync(request, promise)
    }

    Function("sendHttpRequestSync") { request: NemuAidokuHttpRequest ->
      sendHttpRequest(
        request,
        NEMU_SYNC_HTTP_MAX_TIMEOUT_MS,
        allowBackground = false
      )
    }

    AsyncFunction("createAidokuSandboxSession") {
        sessionId: String,
        packageUri: String,
        sourceKey: String,
        expectedSourceId: String,
        expectedVersion: Int,
        settingsJson: String,
        promise: Promise ->
      settleSandboxPromise(
        getAidokuSandboxManager().createSession(
          sessionId,
          packageUri,
          sourceKey,
          expectedSourceId,
          expectedVersion,
          settingsJson
        ),
        promise,
        35_000
      )
    }

    // Cancels the sandbox operation that carries `cancelToken`, now if it is
    // running, or when it starts. Synchronous on purpose: the sandbox's serial
    // executor is exactly what is busy.
    Function("cancelAidokuSandboxOperation") { cancelToken: String ->
      getAidokuSandboxManager().cancelOperation(cancelToken)
    }

    AsyncFunction("executeAidokuSandboxOperation") {
        sessionId: String,
        operationJson: String,
        promise: Promise ->
      settleSandboxPromise(
        getAidokuSandboxManager().executeOperation(sessionId, operationJson),
        promise,
        25_000
      )
    }

    // A source with no image-request hook never runs `modify-image-request`,
    // so its covers and pages are decorated here instead — through the same
    // `decorateSourceImageRequest` the hooked path uses. Resolves the
    // decorated headers, or null when the url is not a public destination
    // (the caller keeps the source's own headers).
    AsyncFunction("decorateAidokuSourceImageRequest") {
        sourceKey: String,
        url: String,
        headers: Map<String, String>,
        promise: Promise ->
      decorateSourceImageRequestAsync(sourceKey, url, headers, promise)
    }

    AsyncFunction("processAidokuSandboxImage") {
        sessionId: String,
        operationJson: String,
        imageBytes: ByteArray,
        promise: Promise ->
      settleSandboxPromise(
        getAidokuSandboxManager().processImage(sessionId, operationJson, imageBytes),
        promise,
        25_000
      )
    }

    AsyncFunction("updateAidokuSandboxSettings") {
        sessionId: String,
        settingsJson: String,
        promise: Promise ->
      settleSandboxPromise(
        getAidokuSandboxManager().updateSettings(sessionId, settingsJson),
        promise,
        20_000
      )
    }

    AsyncFunction("readAidokuSandboxSettings") {
        sourceKey: String,
        promise: Promise ->
      settleSandboxPromise(
        getAidokuSandboxManager().readPersistedSettings(sourceKey),
        promise,
        20_000
      )
    }

    AsyncFunction("commitAidokuSandboxSettings") {
        sourceKey: String,
        patchJson: String,
        deleteKeys: List<String>,
        promise: Promise ->
      settleSandboxPromise(
        getAidokuSandboxManager().commitPersistedSettings(sourceKey, patchJson, deleteKeys),
        promise,
        20_000
      )
    }

    AsyncFunction("clearAidokuSandboxSettings") {
        key: String,
        matchPrefix: Boolean,
        promise: Promise ->
      settleSandboxPromise(
        getAidokuSandboxManager().clearPersistedSettings(key, matchPrefix),
        promise,
        20_000
      )
    }

    AsyncFunction("disposeAidokuSandboxSession") {
        sessionId: String,
        promise: Promise ->
      val manager = sandboxManagerOwner.current()
      if (manager == null) {
        promise.resolve("{\"status\":\"disposed\"}")
      } else {
        settleSandboxPromise(
          manager.disposeSession(sessionId),
          promise,
          25_000
        )
      }
    }

    // Explicit, never-inline Cloudflare verification. JS calls this only after
    // the runtime already classified a source failure as a challenge; the
    // synchronous WASM HTTP path is untouched. A WebView cannot route every
    // redirect/subresource/worker fetch through the protected OkHttp DNS +
    // connected-peer boundary, so the solver validates the url with the same
    // address policy and then confines the WebView to the exact validated
    // challenge host and Cloudflare's challenge platform, over https only
    // (WebSocket handshakes excepted; see `NemuCloudflareSolver.kt`).
    AsyncFunction("solveCloudflare") {
        url: String,
        options: NemuAidokuCloudflareSolveOptions?,
        promise: Promise ->
      solveCloudflareAsync(url, options, promise)
    }
  }

  private fun clearImageMemoryCache() {
    if (Fresco.hasBeenInitialized()) {
      // Drop decoded pixels only. Fresco's disk cache stays intact, so leaving
      // the reader cannot retain an entire chapter in native memory and a
      // return visit still avoids another network download.
      Fresco.getImagePipeline().clearMemoryCaches()
    }
  }

  private fun pruneNativeHttpTemporaryFiles(cacheDir: File) {
    val directory = File(cacheDir, "nemu-native-http-downloads")
    val now = System.currentTimeMillis()
    val candidates = directory.listFiles()
      ?.filter { it.isFile && NEMU_NATIVE_HTTP_TEMP_FILE_PATTERN.matches(it.name) }
      ?.sortedBy(File::lastModified)
      ?.toMutableList()
      ?: return

    candidates.removeAll { file ->
      val expired = now - file.lastModified() > NEMU_NATIVE_HTTP_TEMP_MAX_AGE_MS
      expired && file.delete()
    }
    var retainedBytes = candidates.sumOf { it.length().coerceAtLeast(0L) }
    while (
      candidates.size > NEMU_NATIVE_HTTP_TEMP_MAX_FILES ||
      retainedBytes > NEMU_NATIVE_HTTP_TEMP_MAX_BYTES
    ) {
      val oldest = candidates.firstOrNull() ?: break
      // A request currently streaming owns a freshly modified file. Leave that
      // active window alone even if another crash left the directory over cap.
      if (now - oldest.lastModified() <= NEMU_NATIVE_HTTP_TEMP_ACTIVE_GRACE_MS) break
      candidates.removeAt(0)
      val bytes = oldest.length().coerceAtLeast(0L)
      if (oldest.delete()) retainedBytes = (retainedBytes - bytes).coerceAtLeast(0L)
    }
  }

  private fun registerImageMemoryCallbacks() {
    if (imageMemoryCallbacks != null) return
    val context = appContext.reactContext?.applicationContext ?: return
    val callbacks = object : ComponentCallbacks2 {
      override fun onConfigurationChanged(newConfig: Configuration) = Unit

      override fun onLowMemory() {
        clearImageMemoryCache()
        sandboxManagerOwner.current()?.requestRuntimeRecycle()
      }

      @Suppress("DEPRECATION")
      override fun onTrimMemory(level: Int) {
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
          clearImageMemoryCache()
          sandboxManagerOwner.current()?.requestRuntimeRecycle()
        }
      }
    }
    context.registerComponentCallbacks(callbacks)
    imageMemoryCallbacks = callbacks
    imageMemoryCallbacksContext = context
  }

  private fun unregisterImageMemoryCallbacks() {
    val callbacks = imageMemoryCallbacks ?: return
    imageMemoryCallbacksContext?.unregisterComponentCallbacks(callbacks)
    imageMemoryCallbacks = null
    imageMemoryCallbacksContext = null
  }

  /**
   * Clears the cookies of exactly one source, for a `clear_cookies_on_log_out`
   * log out. Both jars are keyed by the same profile-scoped source key. The
   * global WebView [CookieManager] is deliberately left alone: it is shared by
   * every source's interactive solve, so one source logging out must not drop
   * another's clearance.
   */
  private fun clearSourceCookies(cookieScope: String, promise: Promise) {
    val scope = nemuValidatedCookieScope(cookieScope)
    if (scope == null) {
      promise.reject(
        "E_SOURCE_COOKIE_SCOPE",
        "An invalid source cookie scope cannot be cleared.",
        null
      )
      return
    }
    try {
      nativeHttpCookieStore.clearScope(scope)
      sandboxCookieStore.clearScope(scope)
      cloudflareChallengeHosts.clearScope(scope)
      cloudflareUserAgentBindings.clearScope(scope)
    } catch (error: Throwable) {
      promise.reject(
        "E_SOURCE_COOKIE_CLEAR",
        "Could not clear this source's Android cookies.",
        error
      )
      return
    }
    promise.resolve(null)
  }

  private fun resetMobileSourceProfileAuthState(promise: Promise) {
    // Cancel native source work before clearing every scoped and WebView cookie
    // store so a stale response cannot repopulate the next profile. The sandbox
    // jars are the ones `executeSandboxHttpRequest` and image decoration use,
    // so leaving them behind would carry a source login across the transition.
    // A solve in flight would otherwise write a clearance cookie into jars that
    // belong to the profile being left.
    cloudflareSolver.cancelAll()
    nativeHttpCookieStore.clear()
    sandboxCookieStore.clear()
    cloudflareChallengeHosts.clear()
    cloudflareUserAgentBindings.clear()
    cancelInFlightWork()

    val settled = AtomicBoolean(false)
    fun resolve() {
      if (settled.compareAndSet(false, true)) {
        promise.resolve(null)
      }
    }
    fun reject(error: Throwable) {
      if (settled.compareAndSet(false, true)) {
        promise.reject(
          "E_SOURCE_AUTH_RESET",
          "Could not clear Android source authentication state.",
          error
        )
      }
    }

    val clearWebViewCookies = {
      try {
        val manager = CookieManager.getInstance()
        manager.removeAllCookies {
          try {
            manager.flush()
            resolve()
          } catch (error: Throwable) {
            reject(error)
          }
        }
      } catch (error: Throwable) {
        reject(error)
      }
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      clearWebViewCookies()
    } else {
      Handler(Looper.getMainLooper()).post { clearWebViewCookies() }
    }
  }

  private fun getAidokuSandboxManager(): AidokuSandboxManager {
    return sandboxManagerOwner.getOrCreate {
      val context = appContext.reactContext
        ?: throw IllegalStateException("React Native context is unavailable.")
      AidokuSandboxManager(
        context,
        ::executeSandboxHttpRequest,
        ::decorateSandboxImageHeaders
      ) { requestId -> cancelHttpRequest(requestId) }
    }
  }

  private fun <T> settleSandboxPromise(
    future: Future<T>,
    promise: Promise,
    timeoutMs: Long
  ) {
    // Expo dispatches every default AsyncFunction on one shared HandlerThread.
    // Waiting there for a source/network operation would stall unrelated Expo
    // modules (filesystem, background task, image picker) for up to 35 seconds.
    // `runInterruptible` moves only the blocking Future wait to the lifecycle-
    // bound IO scope and cancels it promptly when the AppContext is destroyed.
    appContext.backgroundCoroutineScope.launch {
      try {
        promise.resolve(
          runInterruptible { future.get(timeoutMs, TimeUnit.MILLISECONDS) }
        )
      } catch (error: Throwable) {
        future.cancel(true)
        val cause = error.cause ?: error
        promise.reject(
          "E_AIDOKU_SANDBOX",
          cause.localizedMessage ?: "The isolated Aidoku runtime failed.",
          cause
        )
      }
    }
  }

  private fun sendHttpRequestAsync(
    request: NemuAidokuHttpRequest,
    maxTimeoutMs: Int,
    allowBackground: Boolean,
    promise: Promise
  ) {
    // Expo's default AsyncFunction dispatcher is shared by unrelated native
    // modules. Keep blocking OkHttp I/O on the lifecycle-bound IO dispatcher so
    // a slow source cannot starve SQLite, filesystem, or background-task calls.
    appContext.backgroundCoroutineScope.launch {
      try {
        promise.resolve(
          runInterruptible {
            sendHttpRequest(request, maxTimeoutMs, allowBackground)
          }
        )
      } catch (error: Throwable) {
        promise.reject(
          "E_NATIVE_HTTP",
          error.localizedMessage ?: "The native source request failed.",
          error
        )
      }
    }
  }

  private fun downloadHttpFileAsync(
    request: NemuAidokuHttpFileRequest,
    promise: Promise
  ) {
    appContext.backgroundCoroutineScope.launch {
      try {
        promise.resolve(runInterruptible { downloadHttpFile(request) })
      } catch (error: Throwable) {
        promise.reject(
          "E_NATIVE_HTTP_FILE",
          error.localizedMessage ?: "The native source file download failed.",
          error
        )
      }
    }
  }

  private fun decorateSourceImageRequestAsync(
    sourceKey: String,
    url: String,
    headers: Map<String, String>,
    promise: Promise
  ) {
    val scope = nemuValidatedCookieScope(sourceKey)
    if (scope == null) {
      promise.reject(
        "E_SOURCE_COOKIE_SCOPE",
        "An invalid source cookie scope cannot decorate an image request.",
        null
      )
      return
    }
    // The address policy performs a blocking DNS lookup.
    appContext.backgroundCoroutineScope.launch {
      try {
        promise.resolve(runInterruptible { decorateSourceImageRequest(scope, url, headers) })
      } catch (error: Throwable) {
        promise.reject(
          "E_SOURCE_IMAGE_REQUEST",
          error.localizedMessage ?: "The source image request could not be decorated.",
          error
        )
      }
    }
  }

  /** Hooked-path adapter for [AidokuSandboxManager]: fail closed to the source's headers. */
  private fun decorateSandboxImageHeaders(
    sourceKey: String,
    urlString: String,
    existingHeaders: Map<String, String>
  ): Map<String, String> =
    decorateSourceImageRequest(sourceKey, urlString, existingHeaders) ?: existingHeaders

  /**
   * The one native path every source-owned image request is decorated
   * through, whether the source rewrote it (`modify-image-request` in the
   * sandbox, via [decorateSandboxImageHeaders]) or not
   * (`decorateAidokuSourceImageRequest`, which the JS bridge calls for a
   * source with no image-request hook).
   *
   * Returns null — the caller keeps the source's headers untouched — unless
   * the url is an http(s) url to a public destination. Page images are
   * fetched by the JS image loader, not the address-pinned OkHttp client, so
   * this is where a source-controlled url is checked before the source's
   * cookies are put on it: attaching them to a private or reserved address
   * would hand them to an SSRF target. Mirrors iOS, which validates the same
   * way. Performs a blocking DNS lookup; never call it on the main thread.
   *
   * Cookie isolation: only [sourceKey]'s own jar is read, and only the cookies
   * it would send to this url (`loadForRequest` matches domain, path and
   * `Secure`), so one source's clearance never reaches another source's images
   * or an unrelated host.
   */
  private fun decorateSourceImageRequest(
    sourceKey: String,
    urlString: String,
    existingHeaders: Map<String, String>
  ): Map<String, String>? {
    if (existingHeaders.size > NEMU_SOURCE_IMAGE_MAX_HEADERS) return null
    val url = urlString.toHttpUrlOrNull() ?: return null
    val grant = NemuNativeLocalNetworkAllowance.grantFor(sourceKey)
    val publicDestination = runCatching {
      NemuNativeHttpAddressPolicy.requirePublicDestination(url.host, url.port, grant)
      NemuNativeHttpAddressPolicy.resolvePublicAddresses(url.host, grant) {
        java.net.InetAddress.getAllByName(it).toList()
      }
    }.isSuccess
    if (!publicDestination) return null
    val matchedCookies = sandboxCookieStore.get(sourceKey).loadForRequest(url)
    val merged = mergeAidokuSandboxCookieHeaders(
      existingHeaders,
      matchedCookies.map { it.name to it.value }
    )
    // When the jar contributed cookies (`cf_clearance` among them) the request
    // needs the User-Agent the clearance is bound to: the source's own, else
    // the runtime default the solver also presents. Otherwise the source's
    // headers stay as they were.
    val decorated = NemuNativeHttpRequestHeaderPolicy.sourceImageHeaders(
      merged,
      sourceCookie = existingHeaders.entries
        .firstOrNull { it.key.equals("Cookie", ignoreCase = true) }
        ?.value,
      sourceUserAgent = NEMU_AIDOKU_DEFAULT_USER_AGENT
    )
    // A clearance solved on Android is bound to the solver's Chrome UA.
    val boundUserAgent = cloudflareUserAgentBindings.userAgentFor(
      sourceKey,
      url.host,
      decorated.entries.firstOrNull { it.key.equals("Cookie", ignoreCase = true) }?.value
    ) ?: return decorated
    return nemuHeadersWithUserAgent(decorated, boundUserAgent)
  }

  private fun executeSandboxHttpRequest(
    request: AidokuSandboxHttpRequest
  ): AidokuSandboxHttpResponse {
    val timeout = request.timeoutMs.coerceIn(1_000, NEMU_ASYNC_HTTP_MAX_TIMEOUT_MS)
    val scopedCookieJar = sandboxCookieStore.get(request.sourceKey)
    val client = baseHttpClient.newBuilder()
      .withLocalNetworkScope(request.sourceKey)
      // BridgeInterceptor replaces an existing Cookie header whenever a client
      // CookieJar returns values. The network interceptor below performs an
      // explicit-source-wins merge and persists each redirect hop instead.
      .cookieJar(CookieJar.NO_COOKIES)
      .addNetworkInterceptor(AidokuSandboxCookieInterceptor(scopedCookieJar))
      // After the cookie interceptor: it needs the Cookie header of this hop.
      .addNetworkInterceptor(
        NemuCloudflareUserAgentInterceptor(request.sourceKey, cloudflareUserAgentBindings)
      )
      .connectTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
      .readTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
      .writeTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
      .callTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
      .build()
    val nativeRequest = NemuAidokuHttpRequest().apply {
      // Not a jar selector here (the client above already carries the scoped
      // jar); it marks the request as source traffic for the UA fallback.
      cookieScope = request.sourceKey
      url = request.url
      method = request.method
      headers = request.headers
      body = request.body
      timeoutMs = timeout
      responseMode = "bytes"
      maxResponseBytes = NEMU_AIDOKU_SANDBOX_MAX_HTTP_BYTES
      requestId = request.requestId
    }
    // A cancellable operation's request is prepared first, so a cancellation
    // that lands before OkHttp registers the call still stops it.
    request.requestId?.let(::prepareHttpRequest)
    val response = try {
      executeRequest(client, nativeRequest, allowBackground = true)
    } finally {
      request.requestId?.let(::releaseHttpRequest)
    }
    recordCloudflareChallengeHost(request.sourceKey, request.url, response)
    return AidokuSandboxHttpResponse(
      status = response.status,
      headers = response.headers,
      bytes = response.bytes,
      error = response.error,
      url = response.url
    )
  }

  private fun sendHttpRequest(
    request: NemuAidokuHttpRequest,
    maxTimeoutMs: Int,
    allowBackground: Boolean
  ): Map<String, Any?> {
    val requestId = request.requestId?.trim()?.takeIf { it.isNotEmpty() }
    if (requestId != null) {
      preparedHttpRequestIds.add(requestId)
    }
    try {
      if (request.url.isBlank()) {
        return response(status = 0, error = "Invalid URL.")
      }

      if (!allowBackground && !appIsActive.get()) {
        return response(status = 0, error = "App is not active.")
      }
      if (requestId != null && cancelledHttpRequestIds.contains(requestId)) {
        return response(status = 0, error = "Request cancelled.")
      }

      val timeout = (request.timeoutMs ?: maxTimeoutMs)
        .coerceIn(1000, maxTimeoutMs)
      val cookieScope = request.cookieScope
        ?.trim()
        ?.takeIf { it.isNotEmpty() }
      if (
        cookieScope != null &&
        (
          cookieScope.length > NEMU_COOKIE_SCOPE_MAX_CHARACTERS ||
          cookieScope.any { it.isISOControl() }
        )
      ) {
        return response(status = 0, error = "Invalid native HTTP cookie scope.")
      }
      val clientBuilder = baseHttpClient.newBuilder()
        .withLocalNetworkScope(cookieScope)
        // A missing scope is intentionally stateless. There is no process-wide
        // fallback jar that could carry authenticated source cookies across a
        // profile boundary.
        .cookieJar(CookieJar.NO_COOKIES)
        .connectTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
        .readTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
        .writeTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
        // connect/read/write are phase deadlines, not a total deadline. Without
        // callTimeout one synchronous host call can consume their sum while the
        // React Native JS thread is unable to process timers or navigation.
        .callTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
        .followingRedirects(request.followRedirects)
      val scopedCookieJar = cookieScope?.let(nativeHttpCookieStore::get)
      // Apply redirect policy even without a jar so a stateless request cannot
      // forward a caller-authored Cookie header to another origin.
      clientBuilder.addNetworkInterceptor(
        AidokuSandboxCookieInterceptor(scopedCookieJar)
      )
      clientBuilder.addNetworkInterceptor(
        NemuCloudflareUserAgentInterceptor(cookieScope, cloudflareUserAgentBindings)
      )
      val client = clientBuilder.build()

      // Never run the interactive Cloudflare solver inline here. Aidoku's WASM
      // host contract is synchronous, so waiting for a WebView would freeze the
      // RN JS thread for up to 45 seconds. The 403/429/503 response is surfaced
      // as CloudflareBlockedError by aidoku-runtime; the Nemu Agent sheet then
      // invokes the non-blocking `solveCloudflare` API and retries explicitly.
      val result = executeRequest(client, request, allowBackground)
      recordCloudflareChallengeHost(cookieScope, request.url, result)
      return response(
        result,
        responseMode = request.responseMode
      )
    } finally {
      if (requestId != null) {
        releaseHttpRequest(requestId)
      }
    }
  }

  private fun downloadHttpFile(
    request: NemuAidokuHttpFileRequest
  ): Map<String, Any?> {
    val requestId = request.requestId?.trim()?.takeIf { it.isNotEmpty() }
    if (requestId != null) preparedHttpRequestIds.add(requestId)
    try {
      if (request.url.isBlank()) {
        return fileResponse(status = 0, error = "Invalid URL.")
      }
      if (request.maxResponseBytes <= 0) {
        return fileResponse(status = 0, error = "Invalid native HTTP file byte limit.")
      }
      val imagePolicy = try {
        NemuImageMetadataPolicy.requestedPolicy(
          request.maxImageDimension,
          request.maxImagePixels
        )
      } catch (error: IOException) {
        return fileResponse(status = 0, error = error.localizedMessage)
      }
      if (request.allowLongStripSegments && imagePolicy == null) {
        return fileResponse(
          status = 0,
          error = "Segmented image output requires paired image safety limits."
        )
      }
      if (requestId != null && cancelledHttpRequestIds.contains(requestId)) {
        return fileResponse(status = 0, error = "Request cancelled.")
      }

      val timeout = (request.timeoutMs ?: NEMU_ASYNC_HTTP_MAX_TIMEOUT_MS)
        .coerceIn(1_000, NEMU_ASYNC_HTTP_MAX_TIMEOUT_MS)
      val cookieScope = request.cookieScope?.trim()?.takeIf { it.isNotEmpty() }
      if (
        cookieScope != null &&
        (
          cookieScope.length > NEMU_COOKIE_SCOPE_MAX_CHARACTERS ||
          cookieScope.any { it.isISOControl() }
        )
      ) {
        return fileResponse(status = 0, error = "Invalid native HTTP cookie scope.")
      }

      val clientBuilder = baseHttpClient.newBuilder()
        .withLocalNetworkScope(cookieScope)
        .cookieJar(CookieJar.NO_COOKIES)
        .connectTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
        .readTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
        .writeTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
        .callTimeout(timeout.toLong(), TimeUnit.MILLISECONDS)
      val scopedCookieJar = cookieScope?.let(nativeHttpCookieStore::get)
      clientBuilder.addNetworkInterceptor(
        AidokuSandboxCookieInterceptor(scopedCookieJar)
      )
      clientBuilder.addNetworkInterceptor(
        NemuCloudflareUserAgentInterceptor(cookieScope, cloudflareUserAgentBindings)
      )
      val context = appContext.reactContext?.applicationContext
        ?: return fileResponse(status = 0, error = "React Native context is unavailable.")
      pruneNativeHttpTemporaryFiles(context.cacheDir)
      val result = executeFileRequest(
        clientBuilder.build(),
        request,
        context.cacheDir,
        imagePolicy
      )
      recordCloudflareChallengeHost(cookieScope, request.url, result.status, result.headers)
      return fileResponse(result)
    } finally {
      if (requestId != null) releaseHttpRequest(requestId)
    }
  }

  private fun executeFileRequest(
    client: OkHttpClient,
    request: NemuAidokuHttpFileRequest,
    cacheDir: File,
    imagePolicy: NemuImageDimensionPolicy?
  ): NativeHttpFileResult {
    var temporaryFile: File? = null
    var retained = false
    return try {
      val parsedUrl = request.url.toHttpUrlOrNull()
      if (request.requireHttps && parsedUrl?.isHttps != true) {
        return NativeHttpFileResult(
          status = 0,
          error = "Native source networking requires HTTPS for this request."
        )
      }
      val requestBuilder = Request.Builder().url(request.url).get()
      if (request.requireHttps) {
        requestBuilder.tag(
          NemuHttpsOnlyRequestPolicy::class.java,
          NemuHttpsOnlyRequestPolicy
        )
      }
      if (!NemuNativeHttpRequestHeaderPolicy.hasUserAgent(request.headers)) {
        NemuNativeHttpRequestHeaderPolicy.fallbackUserAgent(
          cookieScope = request.cookieScope,
          platformDefault = MOBILE_USER_AGENT
        )?.let { requestBuilder.header("User-Agent", it) }
      }
      NemuNativeHttpRequestHeaderPolicy.normalize(request.headers).forEach { (key, value) ->
        requestBuilder.header(key, value)
      }

      val call = client.newCall(requestBuilder.build())
      val requestId = request.requestId?.trim()?.takeIf { it.isNotEmpty() }
      if (requestId != null && cancelledHttpRequestIds.contains(requestId)) {
        call.cancel()
        return NativeHttpFileResult(status = 0, error = "Request cancelled.")
      }
      inFlightHttpCalls.add(call)
      if (requestId != null) inFlightHttpCallsById[requestId] = call
      if (requestId != null && cancelledHttpRequestIds.contains(requestId)) {
        call.cancel()
      }
      try {
        call.execute().use { httpResponse ->
          val headers = responseHeaders(httpResponse)
          if (httpResponse.code !in 200..299) {
            return NativeHttpFileResult(
              status = httpResponse.code,
              headers = headers,
              error = "HTTP file download failed with status ${httpResponse.code}."
            )
          }
          val body = httpResponse.body
            ?: return NativeHttpFileResult(
              status = httpResponse.code,
              headers = headers,
              error = "HTTP file download returned an empty response body."
            )
          val declaredLength = body.contentLength()
          if (declaredLength > request.maxResponseBytes.toLong()) {
            return NativeHttpFileResult(
              status = httpResponse.code,
              headers = headers,
              error = "HTTP response exceeds the ${request.maxResponseBytes} byte safety limit."
            )
          }

          val nativeDownloadDir = File(cacheDir, "nemu-native-http-downloads")
          if (!nativeDownloadDir.exists() && !nativeDownloadDir.mkdirs()) {
            throw IOException("Could not create the native HTTP download directory.")
          }
          val outputFile = File.createTempFile("nemu-http-", ".part", nativeDownloadDir)
          temporaryFile = outputFile
          var total = 0L
          FileOutputStream(outputFile).use { output ->
            body.byteStream().use { input ->
              val buffer = ByteArray(16 * 1024)
              while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                if (count.toLong() > request.maxResponseBytes.toLong() - total) {
                  throw IOException(
                    "HTTP response exceeds the ${request.maxResponseBytes} byte safety limit."
                  )
                }
                output.write(buffer, 0, count)
                total += count.toLong()
              }
            }
          }
          if (total <= 0L || total != outputFile.length()) {
            throw IOException("HTTP file download produced an empty or incomplete file.")
          }
          var publishedFile = outputFile
          var publishedLength = total
          var publishedHeaders = headers
          if (imagePolicy != null) {
            try {
              NemuImageMetadataPolicy.validateFile(outputFile, imagePolicy)
            } catch (error: NemuImageDimensionLimitException) {
              val plan = NemuLongStripImagePolicy.inspectAndPlan(
                outputFile,
                imagePolicy,
                request.maxResponseBytes.toLong()
              )
              val isCancelled = {
                Thread.currentThread().isInterrupted ||
                  (requestId != null && cancelledHttpRequestIds.contains(requestId))
              }
              // The opt-in segmented attempt and any bounded single-image
              // fallback share one CPU deadline. A late aggregate-byte
              // failure must not restart a second 30-second work window.
              val transcodeDeadlineNanos =
                NemuLongStripImageTranscoder.newRequestDeadlineNanos()
              if (
                request.allowLongStripSegments &&
                request.maxResponseBytes.toLong() >
                  NemuLongStripImageTranscoder.SEGMENTED_MANIFEST_RESERVE_BYTES &&
                NemuLongStripImagePolicy.isSegmentCandidate(
                  plan.container.displayedDimensions
                )
              ) {
                try {
                  val transcoded = NemuLongStripImageTranscoder.transcodeSegments(
                    source = outputFile,
                    plan = plan,
                    outputPolicy = imagePolicy,
                    maximumOutputBytes =
                      request.maxResponseBytes.toLong() -
                        NemuLongStripImageTranscoder.SEGMENTED_MANIFEST_RESERVE_BYTES,
                    isCancelled = isCancelled,
                    deadlineNanos = transcodeDeadlineNanos
                  )
                  val segments = transcoded.segments.map { segment ->
                    NativeHttpImageSegmentResult(
                      fileUri = Uri.fromFile(segment.file).toString(),
                      byteLength = segment.byteLength,
                      width = segment.dimensions.width,
                      height = segment.dimensions.height,
                      mimeType = segment.mimeType
                    )
                  }
                  return NativeHttpFileResult(
                    status = httpResponse.code,
                    headers = NemuTranscodedImageResponseHeaders.rewrite(
                      headers,
                      segments.first().mimeType
                    ),
                    kind = "segmented-image",
                    byteLength = transcoded.byteLength,
                    manifestVersion = 1,
                    imageWidth = transcoded.dimensions.width,
                    imageHeight = transcoded.dimensions.height,
                    imageSegments = segments
                  )
                } catch (_: NemuLongStripSegmentOutputLimitException) {
                  // Segment output is an opt-in fidelity enhancement. If its
                  // aggregate encoder budget is exhausted, cleanly fall back
                  // to the already-bounded single-image transcode. Corruption,
                  // cancellation, timeout, decoder, and OOM failures remain
                  // fail-closed and are intentionally not caught here.
                }
              }
              val transcoded = NemuLongStripImageTranscoder.transcode(
                source = outputFile,
                plan = plan,
                outputPolicy = imagePolicy,
                maximumOutputBytes = request.maxResponseBytes.toLong(),
                isCancelled = isCancelled,
                deadlineNanos = transcodeDeadlineNanos
              )
              publishedFile = transcoded.file
              publishedLength = transcoded.byteLength
              publishedHeaders = NemuTranscodedImageResponseHeaders.rewrite(
                headers,
                transcoded.mimeType
              )
            }
          }
          // The normal download is returned directly. A transcoded download is
          // a separate, atomically published file, so the existing finally
          // cleanup retires only its oversized source temporary.
          retained = publishedFile == outputFile
          NativeHttpFileResult(
            status = httpResponse.code,
            headers = publishedHeaders,
            fileUri = Uri.fromFile(publishedFile).toString(),
            byteLength = publishedLength
          )
        }
      } finally {
        inFlightHttpCalls.remove(call)
        if (requestId != null) inFlightHttpCallsById.remove(requestId, call)
      }
    } catch (error: Exception) {
      NativeHttpFileResult(
        status = 0,
        error = error.localizedMessage ?: "Native HTTP file download failed."
      )
    } finally {
      if (!retained) temporaryFile?.delete()
    }
  }

  private fun executeRequest(
    client: OkHttpClient,
    request: NemuAidokuHttpRequest,
    allowBackground: Boolean = false
  ): NativeHttpResult {
    return try {
      val parsedUrl = request.url.toHttpUrlOrNull()
      if (request.requireHttps && parsedUrl?.isHttps != true) {
        return NativeHttpResult(
          status = 0,
          error = "Native source networking requires HTTPS for this request."
        )
      }
      val method = request.method.ifBlank { "GET" }.uppercase(Locale.US)
      val contentType = request.headers.entries.firstOrNull {
        it.key.equals("content-type", ignoreCase = true)
      }?.value?.toMediaTypeOrNull()
      val body = request.body
      val requestBody = when {
        method == "GET" || method == "HEAD" -> null
        body != null -> body.toByteArray(StandardCharsets.UTF_8).toRequestBody(contentType)
        method == "POST" || method == "PUT" || method == "PATCH" ->
          ByteArray(0).toRequestBody(contentType)
        else -> null
      }

      val requestBuilder = Request.Builder()
        .url(request.url)
        .method(method, requestBody)
      if (request.requireHttps) {
        requestBuilder.tag(
          NemuHttpsOnlyRequestPolicy::class.java,
          NemuHttpsOnlyRequestPolicy
        )
      }
      if (!NemuNativeHttpRequestHeaderPolicy.hasUserAgent(request.headers)) {
        NemuNativeHttpRequestHeaderPolicy.fallbackUserAgent(
          cookieScope = request.cookieScope,
          platformDefault = MOBILE_USER_AGENT
        )?.let { requestBuilder.header("User-Agent", it) }
      }
      NemuNativeHttpRequestHeaderPolicy.normalize(request.headers).forEach { (key, value) ->
        requestBuilder.header(key, value)
      }

      val call = client.newCall(requestBuilder.build())
      val requestId = request.requestId?.trim()?.takeIf { it.isNotEmpty() }
      if (requestId != null && cancelledHttpRequestIds.contains(requestId)) {
        call.cancel()
        return NativeHttpResult(status = 0, error = "Request cancelled.")
      }
      if (!allowBackground && !appIsActive.get()) {
        call.cancel()
        return NativeHttpResult(status = 0, error = "App is not active.")
      }
      inFlightHttpCalls.add(call)
      if (!allowBackground) {
        foregroundOnlyHttpCalls.add(call)
      }
      if (requestId != null) {
        inFlightHttpCallsById[requestId] = call
      }
      // Close the race where the activity backgrounds between the active check
      // and registration. The lifecycle callback will cancel a registered call;
      // this second check covers a callback that ran just before registration.
      if (
        (!allowBackground && !appIsActive.get()) ||
        (requestId != null && cancelledHttpRequestIds.contains(requestId))
      ) {
        call.cancel()
      }
      try {
        call.execute().use { httpResponse ->
          val bytes = readResponseBytes(
            httpResponse.body,
            request.maxResponseBytes?.takeIf { it >= 0 }
          )
          NativeHttpResult(
            status = httpResponse.code,
            headers = responseHeaders(httpResponse),
            bytes = bytes,
            error = null,
            // OkHttp follows redirects: the last hop's request is the final URL.
            url = httpResponse.request.url.toString()
          )
        }
      } finally {
        inFlightHttpCalls.remove(call)
        foregroundOnlyHttpCalls.remove(call)
        if (requestId != null) {
          inFlightHttpCallsById.remove(requestId, call)
        }
      }
    } catch (error: Exception) {
      NativeHttpResult(status = 0, error = error.localizedMessage ?: "Request failed.")
    }
  }

  private fun readResponseBytes(body: ResponseBody?, maxResponseBytes: Int?): ByteArray {
    if (body == null) return ByteArray(0)
    if (maxResponseBytes == null) return body.bytes()

    val declaredLength = body.contentLength()
    if (declaredLength > maxResponseBytes.toLong()) {
      throw IOException("HTTP response exceeds the $maxResponseBytes byte safety limit.")
    }

    val initialCapacity = if (declaredLength in 1..maxResponseBytes.toLong()) {
      declaredLength.toInt()
    } else {
      minOf(maxResponseBytes, 16 * 1024)
    }
    val output = ByteArrayOutputStream(initialCapacity)
    val chunk = ByteArray(16 * 1024)
    body.byteStream().use { input ->
      while (true) {
        val count = input.read(chunk)
        if (count < 0) break
        if (count > maxResponseBytes - output.size()) {
          throw IOException("HTTP response exceeds the $maxResponseBytes byte safety limit.")
        }
        output.write(chunk, 0, count)
      }
    }
    return output.toByteArray()
  }

  private fun cancelInFlightWork() {
    cancelledHttpRequestIds.addAll(preparedHttpRequestIds)
    inFlightHttpCalls.forEach { it.cancel() }
  }

  private fun cancelForegroundOnlyWork() {
    foregroundOnlyHttpCalls.forEach { it.cancel() }
  }

  private fun prepareHttpRequest(requestId: String): Boolean {
    val normalized = requestId.trim()
    if (normalized.isEmpty()) return false
    cancelledHttpRequestIds.remove(normalized)
    preparedHttpRequestIds.add(normalized)
    return appIsActive.get()
  }

  private fun cancelHttpRequest(requestId: String): Boolean {
    val normalized = requestId.trim()
    if (normalized.isEmpty()) return false
    val wasPrepared = preparedHttpRequestIds.contains(normalized)
    if (wasPrepared) {
      cancelledHttpRequestIds.add(normalized)
    }
    val call = inFlightHttpCallsById.remove(normalized)
    call?.cancel()
    return wasPrepared || call != null
  }

  private fun releaseHttpRequest(requestId: String) {
    val normalized = requestId.trim()
    if (normalized.isEmpty()) return
    inFlightHttpCallsById.remove(normalized)?.cancel()
    preparedHttpRequestIds.remove(normalized)
    cancelledHttpRequestIds.remove(normalized)
  }

  private fun responseHeaders(httpResponse: Response): Map<String, String> {
    return httpResponse.headers.names().associate { name ->
      name.lowercase(Locale.US) to httpResponse.headers.values(name).joinToString(", ")
    }
  }

  private fun solveCloudflareAsync(
    url: String,
    options: NemuAidokuCloudflareSolveOptions?,
    promise: Promise
  ) {
    val settled = AtomicBoolean(false)
    // The solver's SSRF pre-flight resolves the challenge host, and Expo runs
    // every default AsyncFunction on one shared HandlerThread. Do the blocking
    // lookup on the lifecycle-bound IO scope so a slow resolver cannot stall
    // unrelated Expo modules; the solver itself hops to the main thread.
    appContext.backgroundCoroutineScope.launch {
      cloudflareSolver.solve(
        urlString = url,
        cookieScope = options?.cookieScope,
        userAgent = options?.userAgent
      ) { solved ->
        // Expected failures resolve `false`; the JS sheet drives its copy from
        // the `nemuAidokuCfFailed` reason instead of a rejection.
        if (settled.compareAndSet(false, true)) promise.resolve(solved)
      }
    }
  }

  /**
   * Publishes a solved challenge's cookies into both jars a source reads from:
   * `sandboxCookieStore` for isolated-runtime HTTP and image header
   * decoration, and `nativeHttpCookieStore` for direct native HTTP. Both are
   * keyed by the profile-scoped execution key JS passes as `cookieScope`
   * (`<profileScope>::<registryId>:<sourceId>`) — the same key the source's
   * own requests use — so one scope value covers both and the clearance lands
   * in the jar the next request reads. Their count/byte caps still apply.
   */
  private fun recordCloudflareChallengeHost(
    cookieScope: String?,
    urlString: String,
    result: NativeHttpResult
  ) = recordCloudflareChallengeHost(cookieScope, urlString, result.status, result.headers)

  /**
   * Remembers a host that answered this source's request with a Cloudflare
   * mitigation, so a later `solveCloudflare` can tell an origin the source
   * really reached from one a hostile package simply named. The registry
   * decides what counts as a mitigation; everything else is dropped.
   */
  private fun recordCloudflareChallengeHost(
    cookieScope: String?,
    urlString: String,
    status: Int,
    headers: Map<String, String>
  ) {
    val host = urlString.toHttpUrlOrNull()?.host ?: return
    cloudflareChallengeHosts.record(cookieScope, host, status, headers)
  }

  /**
   * `sendEvent`, but never after `OnDestroy`. Solver callbacks are posted to
   * the main looper and can outlive the module by a tick; a dropped progress
   * event is correct at that point, and the solve's own completion still
   * resolves its promise.
   */
  private fun emitModuleEvent(name: String, payload: Map<String, Any?>) {
    if (isDestroyed.get()) return
    runCatching { sendEvent(name, payload) }
  }

  private fun adoptSolvedCloudflareCookies(
    cookieScope: String?,
    url: HttpUrl,
    cookieHeader: String,
    userAgent: String
  ) {
    val scope = cookieScope?.trim()?.takeIf { it.isNotEmpty() } ?: return
    if (cookieHeader.isBlank()) return
    runCatching { sandboxCookieStore.get(scope).adoptSolvedCookies(url, cookieHeader) }
    runCatching { nativeHttpCookieStore.get(scope).adoptSolvedCookies(url, cookieHeader) }
    // The clearance only works next to the UA that earned it.
    cloudflareUserAgentBindings.record(
      scope,
      nemuCloudflareBindingHost(url),
      NemuCloudflareUserAgentBindings.clearanceIn(cookieHeader),
      userAgent
    )
  }

  /**
   * The `cf_clearance` the source already holds, used as the baseline a solve
   * has to beat before it counts as solved.
   */
  private fun storedCloudflareClearance(cookieScope: String?, url: HttpUrl): String? {
    val scope = cookieScope?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    return runCatching {
      sandboxCookieStore.get(scope)
        .loadForRequest(url)
        .firstOrNull { it.name == NEMU_CLOUDFLARE_CLEARANCE_COOKIE }
        ?.value
    }.getOrNull()
  }

  private fun response(
    result: NativeHttpResult,
    responseMode: String = "both"
  ): Map<String, Any?> {
    return response(
      status = result.status,
      headers = result.headers,
      bytes = result.bytes,
      error = result.error,
      responseMode = responseMode
    )
  }

  private fun fileResponse(result: NativeHttpFileResult): Map<String, Any?> {
    return mapOf(
      "status" to result.status,
      "headers" to result.headers,
      "kind" to result.kind,
      "fileUri" to result.fileUri,
      "byteLength" to result.byteLength,
      "manifestVersion" to result.manifestVersion,
      "imageWidth" to result.imageWidth,
      "imageHeight" to result.imageHeight,
      "imageSegments" to result.imageSegments.map { segment ->
        mapOf(
          "fileUri" to segment.fileUri,
          "byteLength" to segment.byteLength,
          "width" to segment.width,
          "height" to segment.height,
          "mimeType" to segment.mimeType
        )
      },
      "error" to result.error
    )
  }

  private fun fileResponse(
    status: Int,
    headers: Map<String, String> = emptyMap(),
    fileUri: String? = null,
    byteLength: Long? = null,
    error: String?
  ): Map<String, Any?> {
    return mapOf(
      "status" to status,
      "headers" to headers,
      "kind" to "file",
      "fileUri" to fileUri,
      "byteLength" to byteLength,
      "error" to error
    )
  }

  private fun resolvedResponseMode(
    requestedMode: String,
    headers: Map<String, String>
  ): String {
    val normalized = requestedMode.lowercase(Locale.US)
    if (normalized == "text" || normalized == "bytes" || normalized == "both") {
      return normalized
    }
    val contentType = headers.entries.firstOrNull {
      it.key.equals("content-type", ignoreCase = true)
    }?.value?.lowercase(Locale.US)
    if (contentType.isNullOrBlank()) return "both"
    return if (
      contentType.startsWith("text/") ||
      contentType.contains("json") ||
      contentType.contains("xml") ||
      contentType.contains("javascript") ||
      contentType.contains("x-www-form-urlencoded") ||
      contentType.contains("graphql")
    ) "text" else "bytes"
  }

  private fun response(
    status: Int,
    headers: Map<String, String> = emptyMap(),
    bytes: ByteArray = ByteArray(0),
    error: String?,
    responseMode: String = "both"
  ): Map<String, Any?> {
    val mode = resolvedResponseMode(responseMode, headers)
    return mapOf(
      "status" to status,
      "headers" to headers,
      "body" to if (mode == "bytes") null else String(bytes, StandardCharsets.UTF_8),
      "bytesBase64" to if (mode == "text") null else Base64.encodeToString(bytes, Base64.NO_WRAP),
      "error" to error
    )
  }
}
