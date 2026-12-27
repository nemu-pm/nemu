import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const appRoot = path.resolve(import.meta.dir, "../..");
const modules = path.resolve(appRoot, "../../node_modules");

// The patched JSC runtime, built against the system JavaScriptCore.
test.skipIf(process.platform !== "darwin")(
  "a jsi::WeakObject lets its object go, and releasing one never waits for JS",
  () => {
    const out = mkdtempSync(path.join(tmpdir(), "nemu-jsc-"));
    try {
      const common = path.join(modules, "@react-native-community/javascriptcore/common");
      const jsi = path.join(modules, "react-native/ReactCommon/jsi");
      const binary = path.join(out, "lifetime");
      const build = Bun.spawnSync([
        "xcrun", "clang++", "-std=c++20", "-O1",
        `-I${common}`, `-I${jsi}`, `-I${path.join(modules, "react-native/ReactCommon")}`,
        path.join(appRoot, "nativeTests/jscRuntimeLifetime.cpp"),
        path.join(common, "JSCRuntime.cpp"),
        path.join(jsi, "jsi/jsi.cpp"),
        "-framework", "JavaScriptCore", "-framework", "CoreFoundation",
        "-o", binary,
      ]);
      expect(build.stderr.toString()).not.toContain("error:");
      const output = Bun.spawnSync([binary]).stdout.toString();
      // A conservative stack scan may keep the odd object.
      const [, freed, resolves] = /weak freed=(\d+) alive=\d+ resolves=(\d)/.exec(output) ?? [];
      expect(Number(freed)).toBeGreaterThan(4900);
      expect(resolves).toBe("1");
      const [, waited, released] = /release waited=(\d+) freed=(\d+)/.exec(output) ?? [];
      expect(Number(waited)).toBeLessThan(400);
      expect(Number(released)).toBeGreaterThan(4900);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  120_000,
);
