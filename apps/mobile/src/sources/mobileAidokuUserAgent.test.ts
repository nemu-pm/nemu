import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  hasMobileUserAgentHeader,
  MOBILE_AIDOKU_DEFAULT_USER_AGENT,
  readMobileCloudflareUserAgent,
} from "./mobileAidokuUserAgent";

const moduleRoot = fileURLToPath(
  new URL("../../modules/nemu-aidoku/", import.meta.url),
);

function read(relativePath: string): string {
  return readFileSync(path.join(moduleRoot, relativePath), "utf8");
}

/**
 * Strips Swift/Kotlin string concatenation and line breaks so a multi-line
 * literal can be compared to the single JS string.
 */
function collapseNativeLiteral(source: string, marker: string): string {
  const start = source.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  const tail = source.slice(start, start + 500);
  return tail
    .split("\n")
    .slice(0, 4)
    .join(" ")
    .replace(/\s*\+\s*/g, "")
    .replace(/"/g, "");
}

describe("mobile Aidoku default user agent", () => {
  test("matches the literal both native Cloudflare solvers pin", () => {
    // A clearance cookie is bound to the User-Agent that solved the challenge.
    // If JS, Swift, and Kotlin drift apart, a solve silently stops helping.
    const swift = collapseNativeLiteral(
      read("ios/NemuAidokuCloudflareSolver.swift"),
      "let nemuAidokuDefaultUserAgent =",
    );
    const kotlin = collapseNativeLiteral(
      read("runtime/kotlin/NemuCloudflareSolver.kt"),
      "internal const val NEMU_AIDOKU_DEFAULT_USER_AGENT =",
    );

    expect(swift).toContain(MOBILE_AIDOKU_DEFAULT_USER_AGENT);
    expect(kotlin).toContain(MOBILE_AIDOKU_DEFAULT_USER_AGENT);
  });

  test("is the browser User-Agent the Aidoku runtime sends", () => {
    // The clearance cookie has to match the requests the source will make
    // after the solve: the runtime sends its browser UA to a host that
    // challenged a request without a source UA, and on image requests.
    const runtime = readFileSync(
      fileURLToPath(
        new URL(
          "../../../../node_modules/@nemu.pm/aidoku-runtime/dist/imports/net.js",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    expect(runtime).toContain(
      `export const BROWSER_USER_AGENT = "${MOBILE_AIDOKU_DEFAULT_USER_AGENT}"`,
    );
  });

  test("reads a runtime-supplied user agent without asserting a shape", () => {
    const withUserAgent = Object.assign(new Error("Cloudflare"), {
      userAgent: "  Mozilla/5.0 (custom)  ",
    });
    expect(readMobileCloudflareUserAgent(withUserAgent)).toBe(
      "Mozilla/5.0 (custom)",
    );

    // Today's `CloudflareBlockedError` carries only `url` and `status`.
    const plain = Object.assign(new Error("Cloudflare"), {
      url: "https://example.test/read",
      status: 403,
    });
    expect(readMobileCloudflareUserAgent(plain)).toBeUndefined();

    expect(readMobileCloudflareUserAgent(undefined)).toBeUndefined();
    expect(readMobileCloudflareUserAgent("Cloudflare")).toBeUndefined();
    expect(
      readMobileCloudflareUserAgent(
        Object.assign(new Error("x"), { userAgent: "   " }),
      ),
    ).toBeUndefined();
    expect(
      readMobileCloudflareUserAgent(
        Object.assign(new Error("x"), { userAgent: 42 }),
      ),
    ).toBeUndefined();
    expect(
      readMobileCloudflareUserAgent(
        Object.assign(new Error("x"), { userAgent: "a".repeat(513) }),
      ),
    ).toBeUndefined();
  });

  test("detects a User-Agent header in any casing", () => {
    expect(hasMobileUserAgentHeader({ "USER-AGENT": "x" })).toBe(true);
    expect(hasMobileUserAgentHeader({ Referer: "x" })).toBe(false);
    expect(hasMobileUserAgentHeader(null)).toBe(false);
  });

  test("every source image-request path goes through native's one decoration", () => {
    const mobileRoot = fileURLToPath(new URL("../../", import.meta.url));
    const bridge = readFileSync(
      path.join(mobileRoot, "src/sources/mobileAidokuSandboxExecutorBridge.native.ts"),
      "utf8",
    );
    const modify = bridge.slice(
      bridge.indexOf("modifyImageRequest(url) {"),
      bridge.indexOf("async hasImageProcessor()"),
    );
    // A hook-less source goes to native for its cookies instead of stamping a
    // UA in JS (which only changed cache keys); a hooked one is decorated
    // inside the `modify-image-request` operation.
    expect(modify).toContain("return decorateImageRequest({ url, headers: {} });");
    expect(modify).toContain('"modify-image-request"');
    expect(bridge).toContain("NemuAidokuModule.decorateAidokuSourceImageRequest?.(key, url, headers)");
    expect(bridge).toContain("sourceKey: input.sourceKey,");
    expect(bridge).not.toContain("withMobileAidokuUserAgent");
    // Both paths record the request for the session's own local-network grant
    // (a LANraragi page on the user's server); `imageScopes` checks the endpoint.
    expect(modify).toContain(").then(scopeImageRequest);");
    expect(bridge).toMatch(/decorate:[\s\S]*?\}\)\.then\(scopeImageRequest\);/);
    expect(bridge).toContain("registerLocalNetworkImageUrl(request.url, sourceKey)");

    const pages = readFileSync(
      path.join(mobileRoot, "src/sources/mobileSourcePages.ts"),
      "utf8",
    );
    expect(pages).toContain("await decoratePageImageRequest(session.source, {");
    expect(pages).not.toContain("withMobileAidokuUserAgent");

    // Both native twins route the hooked result and the hook-less request
    // through one function, which validates the destination first and adds
    // the source UA only alongside the jar's cookies.
    const iosModule = read("ios/NemuAidokuModule.swift");
    expect(iosModule).toContain('AsyncFunction("decorateAidokuSourceImageRequest")');
    expect(iosModule).toMatch(
      /NemuNativeHttpAddressPolicy\.validatedURL\(\s*urlString,\s*grant: NemuNativeLocalNetworkAllowance\.grant\(forScope: sourceKey\)\s*\)/,
    );
    expect(iosModule).toMatch(
      /sourceImageHeaders\(\s*output,\s*sourceCookie: explicitCookie,\s*sourceUserAgent: nemuAidokuDefaultUserAgent\s*\)/,
    );
    // Native adds no User-Agent of its own to a source's (scoped) request.
    expect(iosModule).not.toContain("sourceDefault:");
    expect(iosModule).toMatch(
      /fallbackUserAgent\(\s*cookieScope: request\.cookieScope,\s*platformDefault: nemuMobileUserAgent\s*\)/,
    );
    const iosSandbox = read("ios/NemuAidokuIOSandboxManager.swift");
    expect(iosSandbox).toContain("NemuAidokuModule.decorateSourceImageRequest(");
    const androidModule = read(
      "android/src/main/java/pm/nemu/mobile/aidoku/NemuAidokuModule.kt",
    );
    expect(androidModule).toContain('AsyncFunction("decorateAidokuSourceImageRequest")');
    expect(androidModule).toContain(
      "decorateSourceImageRequest(sourceKey, urlString, existingHeaders) ?: existingHeaders",
    );
    expect(androidModule).toContain("NemuNativeHttpAddressPolicy.resolvePublicAddresses(url.host, grant)");
    expect(androidModule).toContain("sourceUserAgent = NEMU_AIDOKU_DEFAULT_USER_AGENT");
    expect(androidModule).not.toContain("sourceDefault =");
    expect(
      androidModule.match(
        /fallbackUserAgent\(\s*cookieScope = request\.cookieScope,\s*platformDefault = MOBILE_USER_AGENT\s*\)\?\.let/g,
      ),
    ).toHaveLength(2);
  });
});
