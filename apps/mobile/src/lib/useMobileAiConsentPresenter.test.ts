import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (file: string) => readFileSync(path.join(import.meta.dir, file), "utf8");

describe("AI consent presenter hook", () => {
  const source = read("useMobileAiConsentPresenter.ts");

  test("registers on mount and unregisters through the effect cleanup", () => {
    expect(source).toMatch(/useEffect\(\s*\(\) =>\s*registerMobileAiConsentPresenter\(/);
  });

  test("settling answers the pending request once and hides the sheet", () => {
    expect(source).toMatch(
      /resolveRef\.current\?\.\(accepted\);\s*resolveRef\.current = null;\s*setVisible\(false\);/,
    );
  });

  test("both platform hosts present through it", () => {
    for (const host of ["MobileAiConsentHost.tsx", "MobileAiConsentHost.ios.tsx"]) {
      const hostSource = read(`../components/${host}`);
      expect(hostSource).toContain("useMobileAiConsentPresenter()");
      expect(hostSource).not.toContain("registerMobileAiConsentPresenter");
    }
  });
});
