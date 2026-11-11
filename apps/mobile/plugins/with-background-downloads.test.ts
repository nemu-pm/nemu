import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";

const require = createRequire(import.meta.url);
const plugin = require(path.join(import.meta.dir, "with-background-downloads.cjs")) as {
  applyBackgroundDownloads: (plist: Record<string, unknown>) => Record<string, unknown>;
};

describe("background downloads", () => {
  test("permits the downloads task identifiers next to expo-background-task's, once", () => {
    const plist = plugin.applyBackgroundDownloads({
      BGTaskSchedulerPermittedIdentifiers: ["com.expo.modules.backgroundtask.processing"],
    });
    plugin.applyBackgroundDownloads(plist);
    expect(plist.BGTaskSchedulerPermittedIdentifiers).toEqual([
      "com.expo.modules.backgroundtask.processing",
      "$(PRODUCT_BUNDLE_IDENTIFIER).downloads.*",
    ]);
  });

  test("the app config applies it", () => {
    const app = JSON.parse(readFileSync(path.join(import.meta.dir, "..", "app.json"), "utf8")) as {
      expo: { plugins: unknown[] };
    };
    expect(app.expo.plugins).toContain("./plugins/with-background-downloads");
  });
});
