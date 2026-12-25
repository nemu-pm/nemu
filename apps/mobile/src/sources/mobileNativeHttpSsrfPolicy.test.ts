import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const moduleRoot = fileURLToPath(
  new URL("../../modules/nemu-aidoku/", import.meta.url),
);

function read(relativePath: string): string {
  return readFileSync(path.join(moduleRoot, relativePath), "utf8");
}

/**
 * Swift source with `//` and (nested) `/* *\/` comments removed, so a guard on
 * what the code calls is not tripped by prose explaining why it does not.
 * String literals, including `"""` blocks, are kept verbatim and never scanned
 * for comment markers. Newlines inside block comments are kept so line
 * structure survives.
 */
function stripSwiftComments(source: string): string {
  let output = "";
  let index = 0;
  while (index < source.length) {
    if (source.startsWith('"""', index)) {
      const end = source.indexOf('"""', index + 3);
      const stop = end === -1 ? source.length : end + 3;
      output += source.slice(index, stop);
      index = stop;
    } else if (source[index] === '"') {
      let cursor = index + 1;
      while (cursor < source.length && source[cursor] !== '"' && source[cursor] !== "\n") {
        cursor += source[cursor] === "\\" ? 2 : 1;
      }
      const stop = Math.min(cursor + 1, source.length);
      output += source.slice(index, stop);
      index = stop;
    } else if (source.startsWith("//", index)) {
      const end = source.indexOf("\n", index);
      index = end === -1 ? source.length : end;
    } else if (source.startsWith("/*", index)) {
      let depth = 1;
      let cursor = index + 2;
      while (cursor < source.length && depth > 0) {
        if (source.startsWith("/*", cursor)) {
          depth += 1;
          cursor += 2;
        } else if (source.startsWith("*/", cursor)) {
          depth -= 1;
          cursor += 2;
        } else {
          if (source[cursor] === "\n") output += "\n";
          cursor += 1;
        }
      }
      index = cursor;
    } else {
      output += source[index];
      index += 1;
    }
  }
  return output;
}

function swiftEnvironment(moduleCache: string): NodeJS.ProcessEnv {
  const xcodeDeveloperDir = "/Applications/Xcode.app/Contents/Developer";
  return {
    ...process.env,
    CLANG_MODULE_CACHE_PATH: moduleCache,
    ...(existsSync(xcodeDeveloperDir)
      ? { DEVELOPER_DIR: xcodeDeveloperDir }
      : {}),
  };
}

function runCommand(
  command: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv } = {},
) {
  // node:child_process instead of Bun.spawnSync: the latter intermittently
  // fails with EBADF under `bun test` depending on the working directory.
  const result = spawnSync(command, args, {
    ...options,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    status: result.status ?? 1,
    stderr: result.stderr.toString(),
    stdout: result.stdout.toString(),
  };
}

describe("native HTTP SSRF policy", () => {
  test("Android validates DNS and the connected peer on every direct hop", () => {
    const module = read(
      "android/src/main/java/pm/nemu/mobile/aidoku/NemuAidokuModule.kt",
    );
    const policy = read("runtime/kotlin/NemuNativeHttpAddressPolicy.kt");

    expect(module).toContain(".proxy(NEMU_NATIVE_HTTP_DIRECT_PROXY)");
    expect(module).toContain(".dns(NemuPublicAddressDns)");
    expect(module).toContain(
      ".addNetworkInterceptor(NemuPublicAddressNetworkInterceptor())",
    );
    expect(policy).toContain("Dns.SYSTEM.lookup(it)");
    expect(policy).toContain("val validatedAddresses = addresses.filter {");
    expect(policy).toContain("isPublicAddress(it.address) ||");
    expect(policy).toContain("isProxySyntheticAddress(it.address)");
    expect(policy).toContain("route()?.socketAddress?.address");
    expect(policy).toContain("first == 100 && second in 64..127");
    expect(policy).toContain("2000::/3");

    // The Cloudflare solver is a WebView, so it cannot inherit the OkHttp DNS
    // + connected-peer boundary above. Pin the narrower boundary it gets: the
    // address policy validates the url, then every request is checked against
    // the challenge host tree and Cloudflare's challenge platform.
    // Advertised only when the WebView can run the document-start socket
    // guard; otherwise every solve fails closed with `rule-list-unavailable`.
    expect(module).toContain(
      '"supportsCloudflareSolver" to supportsCloudflareSolver',
    );
    expect(module).toContain("nemuCloudflareDocumentStartScriptSupported()");
    expect(module).toContain("cloudflareSolver.solve(");
    expect(module).toContain("promise.resolve(solved)");
    expect(module).toContain("sandboxCookieStore.get(scope).adoptSolvedCookies(");
    expect(module).toContain(
      "nativeHttpCookieStore.get(scope).adoptSolvedCookies(",
    );

    const solver = read("runtime/kotlin/NemuCloudflareSolver.kt");
    const challengePolicy = read(
      "runtime/kotlin/NemuCloudflareChallengePolicy.kt",
    );
    expect(solver).toContain(
      "NemuNativeHttpAddressPolicy.requirePublicDestination(challengeHost)",
    );
    expect(solver).toContain(
      "NemuNativeHttpAddressPolicy.resolvePublicAddresses(challengeHost)",
    );
    expect(solver).toContain("override fun shouldInterceptRequest(");
    expect(solver).toContain("override fun shouldOverrideUrlLoading(");
    expect(solver).toContain('"Blocked",');
    expect(solver).toContain("allowFileAccess = false");
    expect(solver).toContain("allowContentAccess = false");
    expect(solver).toContain("allowFileAccessFromFileURLs = false");
    expect(solver).toContain("allowUniversalAccessFromFileURLs = false");
    expect(solver).toContain("javaScriptEnabled = true");
    expect(solver).toContain(
      "mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW",
    );
    // WebSockets, WebTransport and WebRTC never reach shouldInterceptRequest;
    // a document-start guard built from the same allow-list closes them in
    // every frame, and a WebView that cannot run one fails the solve closed.
    expect(solver).toContain("WebViewCompat.addDocumentStartJavaScript(");
    expect(solver).toContain("NemuCloudflareSocketGuard.ALLOWED_ORIGIN_RULES");
    expect(solver).toContain(
      "WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)",
    );
    expect(
      solver.match(
        /fail\(NemuCloudflareSolveFailure\.RULE_LIST_UNAVAILABLE\)/g,
      )?.length,
    ).toBe(2);
    expect(read("runtime/kotlin/NemuCloudflareSocketGuard.kt")).toContain(
      "NemuCloudflareChallengePolicy.allowedHosts(challengeHost)",
    );
    expect(challengePolicy).toContain(
      "return allowedHosts(challengeHost)?.contains(allowable) == true",
    );

    expect(challengePolicy).toContain(
      'CHALLENGE_PLATFORM_HOST = "challenges.cloudflare.com"',
    );
    expect(challengePolicy).toContain(
      'CHALLENGE_PLATFORM_PATH_PREFIX = "/cdn-cgi/challenge-platform/"',
    );
    expect(challengePolicy).toContain('!"https".equals(scheme, ignoreCase = true)');
    expect(challengePolicy).toContain(
      "NemuNativeHttpAddressPolicy.isNumericHostname(normalized)",
    );
    expect(challengePolicy).toContain(
      "NemuNativeHttpAddressPolicy.isForbiddenHostname(normalized)",
    );
    expect(challengePolicy).toContain("cookieDomainCoversChallengeHost");
  });

  test("iOS pins validated IPs behind an authenticated no-failover loopback proxy", () => {
    const module = read("ios/NemuAidokuModule.swift");
    const policy = read("ios/NemuNativeHttpAddressPolicy.swift");
    const proxy = read("ios/NemuNativeHttpLoopbackProxy.swift");

    // iOS keeps local-network IP literals out of the proxy configuration, so
    // the peer gate also accepts a direct connection, but only to the exact
    // literal and port of this session's own grant.
    expect(module).toMatch(
      /NemuNativeLocalNetworkAllowance\.isGrantedDirectConnection\(\s*requestHost: url\?\.host,[\s\S]*grant: grant\s*\)/,
    );
    expect(module).toContain(
      "let grant = NemuNativeLocalNetworkAllowance.grant(forScope: scope)",
    );

    // Redirects are re-validated against the *session's own* grant, so a
    // granted local server cannot bounce a source to another private host.
    expect(module).toMatch(
      /try NemuNativeHttpAddressPolicy\.validate\(\s*url: redirectURL,\s*grant: NemuNativeLocalNetworkAllowance\.grant\(forScope: scope\)\s*\)/,
    );
    expect(module).toMatch(
      /NemuNativeHttpAddressPolicy\.validatedURL\(\s*value,\s*grant: NemuNativeLocalNetworkAllowance\.grant\(forScope: cookieScope\)\s*\)/,
    );
    expect(module).toContain(
      "didFinishCollecting metrics: URLSessionTaskMetrics",
    );
    expect(module).toContain("remoteAddress: transaction.remoteAddress");
    expect(module).toContain("remotePort: transaction.remotePort");
    expect(module).toContain("afterPeerValidation(task: completedTask)");
    expect(module).toContain(
      "completionHandler(nil, nil, Self.peerValidationError())",
    );
    // The stateless session stays public-only; a scoped session authenticates
    // with its own proxy credential so the proxy can apply that source's grant.
    expect(
      module.match(
        /NemuNativeHttpLoopbackProxy\.shared\.harden\(configuration\)/g,
      ),
    ).toHaveLength(1);
    expect(
      module.match(
        /NemuNativeHttpLoopbackProxy\.shared\.harden\(\s*configuration,\s*scope: normalizedScope\s*\)/g,
      ),
    ).toHaveLength(1);
    // Only host-app code can grant: the allowance setter is a module Function,
    // never reachable from a sandboxed package's HTTP bridge.
    expect(module).toContain('Function("setLocalNetworkAllowance")');
    expect(module.match(/NemuNativeLocalNetworkAllowance\.setGrant\(/g)).toHaveLength(1);
    // The Cloudflare solver is a WebView, so it cannot inherit this loopback
    // proxy boundary. Pin the narrower boundary it gets instead: the address
    // policy validates the url, a compiled allow-list plus `decidePolicyFor`
    // confine every request to the challenge host tree and Cloudflare's
    // challenge platform, and the WebView never carries app cookies.
    expect(module).toContain('"supportsCloudflareSolver": true');
    const solveStart = module.indexOf(
      "private static func solveCloudflareAsync(",
    );
    const solveEnd = module.indexOf(
      "private static func downloadHttpFileAsync(",
    );
    const solve = module.slice(solveStart, solveEnd);
    expect(solve).toContain("NemuAidokuCloudflareSolver.shared.solve(");
    expect(solve).toContain("promise.resolve(solved)");
    expect(solve).not.toContain("promise.reject(");

    const solver = read("ios/NemuAidokuCloudflareSolver.swift");
    const challengePolicy = read("ios/NemuCloudflareChallengePolicy.swift");
    expect(solver).toContain(
      "NemuNativeHttpAddressPolicy.validatedURL(urlString)",
    );
    expect(solver).toContain(
      "NemuCloudflareChallengePolicy.challengeHost(for: url)",
    );
    expect(solver).toContain("WKWebsiteDataStore.nonPersistent()");
    expect(solver).toContain(
      "NemuCloudflareChallengePolicy.contentRuleListJSON(challengeHost: challengeHost)",
    );
    expect(solver).toContain("store.compileContentRuleList(");
    expect(solver).toContain("configuration.userContentController.add(ruleList)");
    // Fail closed: no load at all without the compiled allow-list.
    expect(solver).toContain("self.fail(.ruleListUnavailable)");
    // Both WebKit policy phases (navigation action and navigation response)
    // route through the single `allowsRequest` decision, so a subframe cannot
    // be admitted by one phase and judged by a different rule in the other.
    expect(
      solver.match(/NemuCloudflareChallengePolicy\.allowsRequest\(/g)?.length,
    ).toBe(2);
    expect(solver).not.toContain(
      "NemuCloudflareChallengePolicy.allowsMainFrameNavigation(",
    );
    expect(solver).not.toContain(
      "NemuCloudflareChallengePolicy.allowsSubresource(",
    );
    expect(solver).toContain("decisionHandler(allowed ? .allow : .cancel");
    expect(solver).toContain("createWebViewWith");
    expect(solver).not.toContain("allowsContentJavaScript = false");

    expect(challengePolicy).toContain('challengePlatformHost = "challenges.cloudflare.com"');
    expect(challengePolicy).toContain(
      'challengePlatformPathPrefix = "/cdn-cgi/challenge-platform/"',
    );
    expect(challengePolicy).toContain('url.scheme?.lowercased() == "https"');
    expect(challengePolicy).toContain(
      "NemuNativeHttpAddressPolicy.isNumericHostname(host)",
    );
    expect(challengePolicy).toContain(
      "NemuNativeHttpAddressPolicy.isForbiddenHostname(host)",
    );
    expect(challengePolicy).toContain('"url-filter": ".*"');
    expect(challengePolicy).toContain('"type": "block"');
    expect(challengePolicy).toContain('"type": "ignore-previous-rules"');
    expect(challengePolicy).toContain("cookieDomainCoversChallengeHost");
    expect(policy).toContain("isPublicAddress(address) ||");
    expect(policy).toContain(
      "allowProxySyntheticAddresses && isProxySyntheticAddress(address)",
    );
    expect(policy).toContain("validateLoopbackProxy(");
    expect(policy).toContain("isProxyConnection: Bool");
    expect(policy).toContain("getaddrinfo(pointer, nil, &hints, &head)");
    expect(policy).toContain("2000::/3");

    expect(proxy).toContain("parameters.requiredLocalEndpoint = .hostPort(");
    expect(proxy).toContain("host: .ipv4(.loopback)");
    expect(proxy).toContain("Proxy-Authorization");
    expect(proxy).toContain("Proxy-Authenticate: Basic");
    expect(proxy).toContain("NemuNativeHttpAddressPolicy.validatedAddresses");
    expect(proxy).toContain("IPv4Address(data)");
    expect(proxy).toContain("IPv6Address(data)");
    expect(proxy).toContain("proxy.allowFailover = false");
    expect(proxy).toMatch(
      /proxy\.applyCredential\(\s*username: credential\.username,\s*password: credential\.password\s*\)/,
    );
    // A scoped credential is an unguessable per-source user; the shared one
    // never carries a grant, and a missing resolver cannot authenticate it.
    expect(proxy).toContain('"nemu-" + UUID().uuidString');
    expect(proxy).toContain("scopeForToken?(presentedToken)");
    expect(proxy).toContain(
      "NemuNativeLocalNetworkAllowance.grant(forScope: request.scope)",
    );
    expect(proxy).toContain('"ProxyAutoConfigEnable": false');
    expect(proxy).toContain("nemuNativeProxyHeaderLimit = 64 * 1024");
    expect(proxy).not.toContain("allowFailover = true");
  });

  test("iOS 17 answers the loopback proxy's challenge itself (#46)", () => {
    const proxy = read("ios/NemuNativeHttpLoopbackProxy.swift");
    // ProxyConfiguration on early iOS 17 drops the applied credential and the
    // system asks the user for it: harden and the plain-HTTP header must both
    // start at iOS 18, or one of the two paths runs without a credential.
    expect(proxy.match(/#available\(iOS 18\.0, tvOS 18\.0, macOS 15\.0, \*\)/g)).toHaveLength(2);
    expect(proxy).not.toContain("#available(iOS 17");
  });

  test("the iOS Cloudflare solver never evaluates script in the challenge page", () => {
    // Every public WKWebView script-evaluation API runs with a forced user
    // gesture, which hands the page sticky user activation before anyone
    // touched it. Cloudflare then issues a clearance its own edge refuses and
    // reloads into a fresh challenge: an endless Turnstile loop. The probe is
    // a gesture-free user script that pushes its state instead.
    const solver = stripSwiftComments(read("ios/NemuAidokuCloudflareSolver.swift"));
    expect(solver).not.toContain("evaluateJavaScript(");
    expect(solver).not.toContain("callAsyncJavaScript(");
    expect(solver).not.toMatch(/\.evaluateJavaScript\b/);
    expect(solver).not.toMatch(/\.callAsyncJavaScript\b/);

    // The probe stays main-frame only and in its own content world, and its
    // handler is registered only in that world.
    expect(solver).toContain("injectionTime: .atDocumentEnd");
    expect(solver).toContain("forMainFrameOnly: true");
    expect(solver).toContain("in: nemuCloudflareProbeWorld");
    expect(solver).toContain("contentWorld: nemuCloudflareProbeWorld");
    expect(solver).toContain("message.frameInfo.isMainFrame");
  });

  test("the comment stripper keeps code and string literals intact", () => {
    expect(
      stripSwiftComments(
        [
          "let a = 1 // webView.evaluateJavaScript(x)",
          "/* callAsyncJavaScript( /* nested */ still comment */",
          'let url = "https://example.test/*not-a-comment*/"',
          'let body = """',
          "  // inside a multi-line string",
          '  """',
          "webView.evaluateJavaScript(probe)",
        ].join("\n"),
      ),
    ).toBe(
      [
        "let a = 1 ",
        "",
        'let url = "https://example.test/*not-a-comment*/"',
        'let body = """',
        "  // inside a multi-line string",
        '  """',
        "webView.evaluateJavaScript(probe)",
      ].join("\n"),
    );
  });

  test("credential-bearing requests opt into HTTPS-only redirect handling", () => {
    const android = read(
      "android/src/main/java/pm/nemu/mobile/aidoku/NemuAidokuModule.kt",
    );
    const androidPolicy = read(
      "runtime/kotlin/NemuNativeHttpRedirectPolicy.kt",
    );
    const ios = read("ios/NemuAidokuModule.swift");
    const iosPolicy = read("ios/NemuNativeHttpRedirectPolicy.swift");
    const types = read("src/NemuAidoku.types.ts");
    const oauth = read("../../src/lib/mobileSourceOAuth.native.ts");
    const sourcePackageCache = read(
      "../../src/sources/sourcePackageCache.native.ts",
    );
    const registry = read("../../src/sources/aidokuRegistry.ts");

    expect(types).toContain("requireHttps?: boolean | null");
    expect(oauth).toContain("requireHttps: true");
    expect(sourcePackageCache).toContain("requireHttps: true");
    expect(registry).toContain("requireHttps: true");
    expect(android).toContain("var requireHttps: Boolean = false");
    expect(android).toContain(
      ".addNetworkInterceptor(NemuHttpsOnlyRedirectInterceptor())",
    );
    expect(android).toContain("NemuHttpsOnlyRequestPolicy::class.java");
    expect(androidPolicy).toContain(
      "!NemuHttpsOnlyRequestPolicy.allows(request.url)",
    );
    expect(ios).toContain("NemuNativeHttpRedirectPolicy.allows(");
    expect(ios).toContain("requireHttps: policy?.requireHttps == true");
    expect(ios).toContain("var requireHttps: Bool = false");
    expect(ios).toContain("requireHttps: request.requireHttps");
    expect(iosPolicy).toContain('url?.scheme?.lowercased() == "https"');
  });

  test("not following redirects is opt-in, and only the self-hosted login opts in", () => {
    const android = read(
      "android/src/main/java/pm/nemu/mobile/aidoku/NemuAidokuModule.kt",
    );
    const ios = read("ios/NemuAidokuModule.swift");

    expect(android).toContain("var followRedirects: Boolean = true");
    expect(android).toContain(".followingRedirects(request.followRedirects)");
    expect(ios).toContain("var followRedirects: Bool = true");
    expect(ios).toMatch(
      /if !request\.followRedirects \{\s*NemuNativeHttpRedirectPolicy\.markNotFollowingRedirects/,
    );
    // Checked before any other redirect handling.
    expect(ios).toMatch(
      /willPerformHTTPRedirection[\s\S]{0,400}?guard NemuNativeHttpRedirectPolicy\.followsRedirects\(task\.originalRequest\) else \{\s*completionHandler\(nil\)/,
    );

    const appRoot = path.join(moduleRoot, "../../src");
    const optedIn = (readdirSync(appRoot, { recursive: true }) as string[])
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .filter((file) =>
        /followRedirects(: false|\?: false)/.test(readFileSync(path.join(appRoot, file), "utf8")),
      )
      .sort();
    // The Suwayomi login, the self-hosted transport and native fetch forwarding it.
    expect(optedIn).toEqual([
      "lib/selfHosted/http.ts",
      "lib/selfHosted/suwayomi.ts",
      "sources/mobileNativeHttp.native.ts",
    ]);
  });

  test("runs the Swift native policy executables when testing on macOS", () => {
    if (process.platform !== "darwin") return;

    // Some environments (observed when `bun test` runs with certain working
    // directories on macOS) intermittently refuse spawns with EBADF. Detect
    // that up front so the environment limitation is not misread as a
    // policy failure.
    const probe = spawnSync("xcrun", ["--version"], { encoding: "utf8" });
    if (probe.error || probe.status !== 0) {
      console.warn(
        "skipping Swift policy executables: spawning xcrun is unavailable in this environment",
      );
      return;
    }

    const directory = mkdtempSync(path.join(tmpdir(), "nemu-native-policy-"));
    const moduleCache = path.join(directory, "clang-module-cache");
    const addressExecutable = path.join(directory, "address-policy-tests");
    const imageExecutable = path.join(directory, "image-policy-tests");
    const longStripExecutable = path.join(directory, "long-strip-tests");
    const redirectExecutable = path.join(directory, "redirect-policy-tests");
    const requestHeaderExecutable = path.join(
      directory,
      "request-header-policy-tests",
    );
    const cloudflarePolicyExecutable = path.join(
      directory,
      "cloudflare-challenge-policy-tests",
    );
    try {
      const compileAddress = runCommand(
        "xcrun",
        [
          "swiftc",
          path.join(moduleRoot, "ios/NemuNativeHttpAddressPolicy.swift"),
          path.join(moduleRoot, "ios/NemuNativeLocalNetworkAllowance.swift"),
          path.join(moduleRoot, "ios/NemuNativeHttpLoopbackProxy.swift"),
          path.join(
            moduleRoot,
            "runtime/iosTest/NemuNativeHttpAddressPolicyTests.swift",
          ),
          "-framework",
          "Network",
          "-o",
          addressExecutable,
        ],
        { env: swiftEnvironment(moduleCache) },
      );
      if (compileAddress.status !== 0) {
        throw new Error(
          compileAddress.stderr || compileAddress.stdout || "swiftc failed",
        );
      }
      const runAddress = runCommand(addressExecutable, []);
      if (runAddress.status !== 0) {
        throw new Error(
          runAddress.stderr || runAddress.stdout || "Swift policy test failed",
        );
      }

      const localNetworkExecutable = path.join(directory, "local-network-tests");
      const compileLocalNetwork = runCommand(
        "xcrun",
        [
          "swiftc",
          path.join(moduleRoot, "ios/NemuNativeHttpAddressPolicy.swift"),
          path.join(moduleRoot, "ios/NemuNativeLocalNetworkAllowance.swift"),
          path.join(moduleRoot, "ios/NemuNativeHttpLoopbackProxy.swift"),
          path.join(
            moduleRoot,
            "runtime/iosTest/NemuNativeLocalNetworkAllowanceTests.swift",
          ),
          "-framework", "Network", "-o", localNetworkExecutable,
        ],
        { env: swiftEnvironment(moduleCache) },
      );
      if (compileLocalNetwork.status !== 0) {
        throw new Error(compileLocalNetwork.stderr || compileLocalNetwork.stdout);
      }
      const runLocalNetwork = runCommand(localNetworkExecutable, []);
      if (runLocalNetwork.status !== 0) {
        throw new Error(runLocalNetwork.stderr || runLocalNetwork.stdout);
      }

      const connectionBudgetExecutable = path.join(directory, "connection-budget-tests");
      const compileConnectionBudget = runCommand(
        "xcrun",
        [
          "swiftc",
          path.join(moduleRoot, "ios/NemuNativeHttpAddressPolicy.swift"),
          path.join(moduleRoot, "ios/NemuNativeLocalNetworkAllowance.swift"),
          path.join(moduleRoot, "ios/NemuNativeHttpLoopbackProxy.swift"),
          path.join(moduleRoot, "runtime/iosTest/NemuNativeHttpProxyConnectionBudgetTests.swift"),
          "-framework", "Network", "-o", connectionBudgetExecutable,
        ],
        { env: swiftEnvironment(moduleCache) },
      );
      if (compileConnectionBudget.status !== 0) {
        throw new Error(compileConnectionBudget.stderr || compileConnectionBudget.stdout);
      }
      const runConnectionBudget = runCommand(connectionBudgetExecutable, []);
      if (runConnectionBudget.status !== 0) {
        throw new Error(runConnectionBudget.stderr || runConnectionBudget.stdout);
      }

      const compileImage = runCommand(
        "xcrun",
        [
          "swiftc",
          path.join(moduleRoot, "ios/NemuImageMetadataPolicy.swift"),
          path.join(
            moduleRoot,
            "runtime/iosTest/NemuImageMetadataPolicyTests.swift",
          ),
          "-framework",
          "ImageIO",
          "-o",
          imageExecutable,
        ],
        { env: swiftEnvironment(moduleCache) },
      );
      if (compileImage.status !== 0) {
        throw new Error(
          compileImage.stderr || compileImage.stdout || "swiftc failed",
        );
      }
      const runImage = runCommand(imageExecutable, []);
      if (runImage.status !== 0) {
        throw new Error(
          runImage.stderr || runImage.stdout || "Swift policy test failed",
        );
      }

      const compileLongStrip = runCommand(
        "xcrun",
        [
          "swiftc",
          path.join(moduleRoot, "ios/NemuImageMetadataPolicy.swift"),
          path.join(moduleRoot, "ios/NemuLongStripImageTranscoder.swift"),
          path.join(
            moduleRoot,
            "runtime/iosTest/NemuLongStripImageTranscoderTests.swift",
          ),
          "-framework",
          "CoreImage",
          "-framework",
          "ImageIO",
          "-o",
          longStripExecutable,
        ],
        { env: swiftEnvironment(moduleCache) },
      );
      if (compileLongStrip.status !== 0) {
        throw new Error(
          compileLongStrip.stderr ||
            compileLongStrip.stdout ||
            "swiftc failed",
        );
      }
      const runLongStrip = runCommand(longStripExecutable, []);
      if (runLongStrip.status !== 0) {
        throw new Error(
          runLongStrip.stderr ||
            runLongStrip.stdout ||
            "Swift long-strip test failed",
        );
      }

      const compileRedirect = runCommand(
        "xcrun",
        [
          "swiftc",
          path.join(moduleRoot, "ios/NemuNativeHttpRedirectPolicy.swift"),
          path.join(
            moduleRoot,
            "runtime/iosTest/NemuNativeHttpRedirectPolicyTests.swift",
          ),
          "-o",
          redirectExecutable,
        ],
        { env: swiftEnvironment(moduleCache) },
      );
      if (compileRedirect.status !== 0) {
        throw new Error(
          compileRedirect.stderr || compileRedirect.stdout || "swiftc failed",
        );
      }
      const runRedirect = runCommand(redirectExecutable, []);
      if (runRedirect.status !== 0) {
        throw new Error(
          runRedirect.stderr ||
            runRedirect.stdout ||
            "Swift policy test failed",
        );
      }

      const compileRequestHeader = runCommand(
        "xcrun",
        [
          "swiftc",
          path.join(moduleRoot, "ios/NemuNativeHttpRequestHeaderPolicy.swift"),
          path.join(
            moduleRoot,
            "runtime/iosTest/NemuNativeHttpRequestHeaderPolicyTests.swift",
          ),
          "-o",
          requestHeaderExecutable,
        ],
        { env: swiftEnvironment(moduleCache) },
      );
      if (compileRequestHeader.status !== 0) {
        throw new Error(
          compileRequestHeader.stderr ||
            compileRequestHeader.stdout ||
            "swiftc failed",
        );
      }
      const runRequestHeader = runCommand(requestHeaderExecutable, []);
      if (runRequestHeader.status !== 0) {
        throw new Error(
          runRequestHeader.stderr ||
            runRequestHeader.stdout ||
            "Swift policy test failed",
        );
      }

      const compileCloudflare = runCommand(
        "xcrun",
        [
          "swiftc",
          path.join(moduleRoot, "ios/NemuCloudflareChallengePolicy.swift"),
          path.join(moduleRoot, "ios/NemuNativeHttpAddressPolicy.swift"),
          path.join(moduleRoot, "ios/NemuNativeLocalNetworkAllowance.swift"),
          path.join(moduleRoot, "ios/NemuNativeHttpLoopbackProxy.swift"),
          path.join(
            moduleRoot,
            "runtime/iosTest/NemuCloudflareChallengePolicyTests.swift",
          ),
          "-framework",
          "Network",
          "-o",
          cloudflarePolicyExecutable,
        ],
        { env: swiftEnvironment(moduleCache) },
      );
      if (compileCloudflare.status !== 0) {
        throw new Error(
          compileCloudflare.stderr ||
            compileCloudflare.stdout ||
            "swiftc failed",
        );
      }
      const runCloudflare = runCommand(cloudflarePolicyExecutable, []);
      if (runCloudflare.status !== 0) {
        throw new Error(
          runCloudflare.stderr ||
            runCloudflare.stdout ||
            "Swift policy test failed",
        );
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 180_000);
});
