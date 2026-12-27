import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

describe("mobile diagnostic disclosure", () => {
  const source = readFileSync(
    path.join(import.meta.dir, "MobileDiagnosticDisclosure.tsx"),
    "utf8",
  );
  const callers = [
    "EmptyLibrary.tsx",
    "MobileInlineErrorBanner.tsx",
    "MobilePageEmpty.tsx",
    "reader/japaneseLearning/JapaneseLearningOcrResultSheet.tsx",
    "reader/japaneseLearning/JapaneseLearningTranscriptSheet.tsx",
  ].map((file) => [file, readFileSync(path.join(import.meta.dir, file), "utf8")] as const);

  test("starts collapsed and announces its expanded state", () => {
    expect(source).toContain("const [open, setOpen] = useState(false);");
    expect(source).toContain("accessibilityState={{ expanded: open }}");
    expect(source).toMatch(/\{open \? \(\s*<TextComponent[\s\S]*?selectable/);
  });

  test("keeps its open state while the diagnostic is absent", () => {
    // Hooks run before the empty-diagnostic return, so the caller keeps the
    // element mounted and a returning diagnostic opens as it was left.
    expect(source.indexOf("useState(false)")).toBeLessThan(
      source.indexOf("if (!diagnostic) return null;"),
    );
  });

  test("is the one disclosure every error surface renders", () => {
    for (const [file, callerSource] of callers) {
      expect(callerSource, file).toContain("<MobileDiagnosticDisclosure");
      expect(callerSource, file).not.toContain("diagnosticOpen");
      expect(callerSource, file).not.toContain('ios: "Menlo"');
    }
  });

  test("keeps the learning sheets' Inter-faced text", () => {
    for (const [file, callerSource] of callers) {
      if (!file.startsWith("reader/japaneseLearning/")) continue;
      expect(callerSource, file).toContain("TextComponent={Text}");
    }
  });
});
