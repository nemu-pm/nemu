import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// Early iOS 27.0 betas (24A5370h) pass `@available(iOS 27.0, *)` without the
// iOS 27 bar APIs: `-[UINavigationItem setNavigationBarMinimization:]` was an
// unrecognized selector on the first header (App Store Connect, 1.0.0).
describe("react-native-screens checks iOS 27 bar APIs by selector (patch)", () => {
  const patch = readFileSync(
    new URL("../../../../patches/react-native-screens@4.30.0.patch", import.meta.url),
    "utf8",
  );

  test("header bar minimization needs both the class and the setter", () => {
    expect(patch).toContain('+    if (NSClassFromString(@"UIBarMinimization") != nil &&');
    expect(patch).toContain("+        [navitem respondsToSelector:@selector(setNavigationBarMinimization:)]) {");
  });

  test("bar item visibility priority, prominent tab and sidebar placement", () => {
    expect(patch).toContain("+        [self respondsToSelector:@selector(setVisibilityPriority:)] ? dict[@\"visibilityPriority\"] : nil;");
    expect(patch).toContain(
      "+    if (_barButtonItem != nil && [_barButtonItem respondsToSelector:@selector(setVisibilityPriority:)]) {",
    );
    expect(patch).toContain("+    if (![self respondsToSelector:@selector(setProminentTabIdentifier:animated:)]) {");
    expect(patch).toContain("+      if ([_controller.sidebar respondsToSelector:@selector(setPreferredPlacement:)]) {");
  });

  test("the vertical bar edge trait (iOS 27.1)", () => {
    expect(patch).toContain("+    if (hit != nil && [self.traitCollection respondsToSelector:@selector(verticalBarEdge)] &&");
  });
});
