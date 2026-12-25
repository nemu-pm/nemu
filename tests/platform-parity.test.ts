import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  findOneSidedChanges,
  PARITY_CONCERNS,
} from "../scripts/check-platform-parity";

const PROJECT_ROOT = path.join(import.meta.dir, "..");

describe("platform parity check", () => {
  test("flags a copy change that only touched web", () => {
    const flagged = findOneSidedChanges(["src/locales/en.json", "src/pages/library.tsx"]);
    expect(flagged.map(({ concern, touched }) => `${concern.name}:${touched}`)).toEqual([
      "user-facing copy:web",
    ]);
  });

  test("stays quiet when both platforms changed", () => {
    expect(
      findOneSidedChanges(["src/locales/zh.json", "apps/mobile/src/lib/mobileI18n.zh.ts"]),
    ).toEqual([]);
  });

  test("ignores tests, which have no counterpart to forget", () => {
    expect(findOneSidedChanges(["apps/mobile/src/lib/mobileCrashReportingOptions.test.ts"])).toEqual(
      [],
    );
  });

  test("every concern path still exists in the repo", () => {
    const missing = PARITY_CONCERNS.flatMap(({ web, mobile }) => [...web, ...mobile]).filter(
      (prefix) => {
        if (existsSync(path.join(PROJECT_ROOT, prefix))) return false;
        // A prefix may name the start of several files, e.g. "…/mobileCrashReporting".
        const dir = path.join(PROJECT_ROOT, path.dirname(prefix));
        const stem = path.basename(prefix);
        return !existsSync(dir) || !Bun.spawnSync(["ls", dir]).stdout.toString().split("\n").some((f) => f.startsWith(stem));
      },
    );
    expect(missing).toEqual([]);
  });
});
