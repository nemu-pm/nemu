import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";

const require = createRequire(import.meta.url);
const plugin = require(path.join(import.meta.dir, "with-android-release.cjs")) as {
  androidVersionCode: (buildNumber: string) => number;
  applyReleaseSigning: (contents: string) => string;
};

// The shape of Expo 58's android/app/build.gradle template around signing.
const TEMPLATE = `apply plugin: "com.android.application"

android {
    defaultConfig {
        versionCode 1
    }
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}
`;

describe("Android versionCode", () => {
  test("counts the iOS build number's minutes since 2026-01-01", () => {
    expect(plugin.androidVersionCode("202601010001")).toBe(1);
    expect(plugin.androidVersionCode("202611121530")).toBe(454530);
    expect(plugin.androidVersionCode("202701010000")).toBe(365 * 24 * 60);
  });

  test("rises with every later build number", () => {
    const numbers = ["202611121530", "202611121531", "202611130000", "202712312359", "203001010000"];
    const codes = numbers.map(plugin.androidVersionCode);
    expect([...codes].sort((a, b) => a - b)).toEqual(codes);
    expect(new Set(codes).size).toBe(codes.length);
  });

  test("stays inside Play's range and refuses anything that is not a build number", () => {
    expect(plugin.androidVersionCode("601810130800")).toBe(2_100_000_000);
    expect(() => plugin.androidVersionCode("601810130801")).toThrow("outside Play's versionCode range");
    expect(() => plugin.androidVersionCode("202601010000")).toThrow("outside Play's versionCode range");
    expect(() => plugin.androidVersionCode("20261112")).toThrow("yyyyMMddHHmm");
    expect(() => plugin.androidVersionCode("202602301200")).toThrow("not a real date");
    expect(() => plugin.androidVersionCode("202611122460")).toThrow("not a real date");
  });
});

describe("Android release signing", () => {
  test("signs release builds with the upload key when one is set, else the debug key", () => {
    const gradle = plugin.applyReleaseSigning(TEMPLATE);
    expect(gradle).toContain('System.getenv("NEMU_UPLOAD_KEY_PROPERTIES")');
    expect(gradle).toContain('rootProject.file("keystore.properties")');
    for (const variable of [
      "NEMU_UPLOAD_STORE_FILE",
      "NEMU_UPLOAD_STORE_PASSWORD",
      "NEMU_UPLOAD_KEY_ALIAS",
      "NEMU_UPLOAD_KEY_PASSWORD",
    ]) {
      expect(gradle).toContain(`"${variable}"`);
    }
    expect(gradle).toContain("signingConfig nemuHasUploadKey ? signingConfigs.release : signingConfigs.debug");
    // Debug builds keep the debug key.
    expect(gradle).toMatch(/debug \{\n {12}signingConfig signingConfigs\.debug\n/);
    expect(gradle.indexOf("def nemuHasUploadKey")).toBeLessThan(gradle.indexOf("android {"));
    expect(gradle.indexOf("        release {\n            if (nemuHasUploadKey)")).toBeLessThan(
      gradle.indexOf("buildTypes {"),
    );
  });

  test("the Play bundle never falls back to the debug key", () => {
    const gradle = plugin.applyReleaseSigning(TEMPLATE);
    expect(gradle).toContain('it.name == "bundleRelease"');
    expect(gradle).toContain("throw new GradleException(");
    expect(gradle.indexOf("gradle.taskGraph.whenReady")).toBeGreaterThan(gradle.lastIndexOf("}\n\n//"));
  });

  test("is applied once however often prebuild runs, and fails loudly on a new template", () => {
    const once = plugin.applyReleaseSigning(TEMPLATE);
    expect(plugin.applyReleaseSigning(once)).toBe(once);
    expect(() => plugin.applyReleaseSigning("android {\n}\n")).toThrow("signing blocks");
  });

  test("no keystore or key secrets are checked in", () => {
    const ignore = readFileSync(path.join(import.meta.dir, "../.gitignore"), "utf8");
    for (const pattern of ["*.jks", "*.keystore", "keystore.properties"]) expect(ignore).toContain(pattern);
    const appJson = JSON.parse(readFileSync(path.join(import.meta.dir, "../app.json"), "utf8")) as {
      expo: { plugins: Array<string | [string, Record<string, unknown>]> };
    };
    const names = appJson.expo.plugins.map((entry) => (Array.isArray(entry) ? entry[0] : entry));
    expect(names).toContain("./plugins/with-android-release");
  });
});
