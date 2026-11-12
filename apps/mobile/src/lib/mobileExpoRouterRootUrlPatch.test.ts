import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const repositoryRoot = path.resolve(import.meta.dir, "../../../..");

describe("expo-router root URL scheme patch", () => {
  test("seeds the root URL with the first configured scheme", () => {
    // app.json lists two schemes (`nemu`, `aidoku`). `createURL('/')` without
    // a scheme picks the first and warns about the rest on every launch (a
    // console breadcrumb on each Sentry event). Passing the first scheme
    // gives the same URL without the warning.
    const source = readFileSync(
      path.join(repositoryRoot, "node_modules/expo-router/build/link/linking.js"),
      "utf8",
    );
    const rootUrl = source.slice(source.indexOf("function getRootURL()"));
    expect(rootUrl).toMatch(/createURL\('\/', \{\s*scheme: firstConfiguredScheme\(\)\s*\}\)/);
    expect(source).toContain("return Array.isArray(scheme) ? scheme[0] : scheme;");
    const patch = readFileSync(
      path.join(repositoryRoot, "patches/expo-router@58.0.27.patch"),
      "utf8",
    );
    expect(patch).toContain("diff --git a/build/link/linking.js b/build/link/linking.js");
  });

  test("keeps the app's own scheme first, ahead of the Aidoku link scheme", () => {
    // The root URL and the OAuth callback are `nemu://`; `aidoku://` is only
    // the source-directory link the app handles for Aidoku.
    const appConfig = JSON.parse(
      readFileSync(path.join(repositoryRoot, "apps/mobile/app.json"), "utf8"),
    ) as { expo: { scheme: string | string[] } };
    const schemes = Array.isArray(appConfig.expo.scheme) ? appConfig.expo.scheme : [appConfig.expo.scheme];
    expect(schemes[0]).toBe("nemu");
    expect(schemes).toContain("aidoku");
  });
});
