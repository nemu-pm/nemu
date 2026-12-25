import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
// eslint-disable-next-line no-restricted-imports -- test needs the runtime token value; importing from @/design-system pulls the component barrel, which loads react-native's Flow-typed index.js and breaks bun's test runner.
import { spacing } from "@/design/tokens";
import {
  getMobileEmptyLibraryAdaptiveLayout,
  getMobileEmptyLibrarySecondaryActionPlacement,
  NEMU_EMPTY_LIBRARY_SECONDARY_ACTION_HEIGHT,
  NEMU_WEB_EMPTY_LIBRARY_VISUAL,
} from "./mobileEmptyLibraryLayout";
import { getMobilePageGutters } from "./mobilePageGutters";
import { mobileAdaptiveLayout, mobileFoldSplitForContainer } from "./mobileAdaptiveLayout";
import { MOBILE_IOS_FOLD_GUTTER, mobileVerticalFoldBand, mobileVerticalFoldGutterForContainer } from "./mobileRestingFold";
import type { MobileWindowLayout } from "./mobileWindowLayout";

describe("empty library web contract", () => {
  test("pins spacing and type to the production web empty state", () => {
    const webEmpty = readFileSync(
      path.join(import.meta.dir, "../../../../src/components/library-empty.tsx"),
      "utf8",
    );
    const pageScaffold = readFileSync(
      path.join(import.meta.dir, "../design-system/components/PageScaffold.tsx"),
      "utf8",
    );

    expect(webEmpty).toContain("min-h-[60vh]");
    expect(webEmpty).toContain("justify-center p-4");
    expect(webEmpty).toContain("relative mb-4 portrait-container");
    expect(webEmpty).toContain("gap-2 text-center");
    expect(webEmpty).toContain("text-lg font-medium tracking-tight");
    expect(webEmpty).toContain("text-sm text-muted-foreground leading-relaxed");
    expect(webEmpty).toContain('className="mt-6"');
    // The scaffold pads with the safe-area-aware page gutters, which are
    // exactly `spacing.pageX` on a portrait phone.
    expect(pageScaffold).toContain("paddingLeft: gutters.left");
    expect(pageScaffold).toContain("paddingRight: gutters.right");
    expect(getMobilePageGutters({ left: 0, right: 0 })).toMatchObject({
      left: spacing.pageX,
      right: spacing.pageX,
    });
    expect(NEMU_WEB_EMPTY_LIBRARY_VISUAL).toEqual({
      actionMarginTop: 24,
      copyGap: 8,
      descriptionLineHeight: 23,
      portraitMarginBottom: 16,
      rootMinHeightViewportRatio: 0.6,
      rootPadding: 16,
      titleLetterSpacing: -0.45,
      titleLineHeight: 28,
    });
  });
});

describe("getMobileEmptyLibraryAdaptiveLayout", () => {
  const ratioOfHeight = (layout: { portraitMaxWidth: number }, height: number) =>
    (layout.portraitMaxWidth * (456 / 390)) / height;

  test("a regular phone keeps its stacked proportion", () => {
    const phone = getMobileEmptyLibraryAdaptiveLayout({ width: 402, height: 668 });
    expect(phone.arrangement).toBe("stack");
    expect(phone.portraitMaxWidth).toBeGreaterThan(360);
  });

  test("Duo outer display (bars on the trailing edge) gets the phone proportion", () => {
    // 466×678 minus the 84pt trailing bar column and the top header only.
    const outer = getMobileEmptyLibraryAdaptiveLayout({ width: 382, height: 600 });
    expect(outer.arrangement).toBe("stack");
    // Outer display on its side, beside the bar: art beside the copy, not a sliver above it.
    const outerLandscape = getMobileEmptyLibraryAdaptiveLayout({ width: 590, height: 400 });
    expect(outerLandscape.arrangement).toBe("row");
    expect(outerLandscape.portraitMaxWidth).toBeGreaterThan(240);
    expect(ratioOfHeight(outer, 678)).toBeGreaterThan(0.5);
  });

  test("the new design's second link never takes room from the stacked art", () => {
    const place = (spaceBelowStack: number | null) =>
      getMobileEmptyLibrarySecondaryActionPlacement({ arrangement: "stack", spaceBelowStack });
    // Under the button where the box has room for it (a phone)...
    expect(place(NEMU_EMPTY_LIBRARY_SECONDARY_ACTION_HEIGHT + 20)).toBe("below");
    // ...left out where it would reach the home indicator (Duo outer) or before measuring.
    expect(place(28)).toBe("hidden");
    expect(place(null)).toBe("hidden");
    // The copy's own pane beside or below the art holds it.
    expect(getMobileEmptyLibrarySecondaryActionPlacement({ arrangement: "row", spaceBelowStack: 0 })).toBe("inline");
    expect(getMobileEmptyLibrarySecondaryActionPlacement({ arrangement: "column", spaceBelowStack: null })).toBe("inline");
  });

  test("an unfolded landscape foldable places art beside the copy at phone scale", () => {
    const fold = getMobileEmptyLibraryAdaptiveLayout({ width: 841, height: 509 });
    expect(fold.arrangement).toBe("row");
    expect(fold.portraitMaxWidth).toBeGreaterThan(340);
    expect(ratioOfHeight(fold, 701)).toBeGreaterThan(0.55);
  });

  test("book posture splits art and copy exactly at the fold", () => {
    const book = getMobileEmptyLibraryAdaptiveLayout({
      width: 867,
      height: 589,
      fold: { axis: "horizontal", gutter: { start: 405, end: 426 } },
    });
    expect(book).toMatchObject({ arrangement: "row", artPane: { x: 0, width: 405 }, copyPane: { x: 426, width: 441 } });
  });

  test("Duo inner landscape: art and copy split at the fold flat and half open, copy at the same x", () => {
    // The Library page box measured on the Duo (951×669 window): x 20 (layout
    // margin) to 867 (the 84pt trailing bar column), so its centre is not the fold.
    const container = { x: 20, width: 847 };
    const duo = (active: boolean): MobileWindowLayout => ({
      width: 951, height: 669, supported: true, occlusions: [],
      divisions: [{ id: "division-0", x: 455.5, y: 0, width: 40, height: 669, active }],
    });
    const hero = (active: boolean) => {
      const gutter = mobileVerticalFoldGutterForContainer(mobileVerticalFoldBand(duo(active), MOBILE_IOS_FOLD_GUTTER), container);
      return getMobileEmptyLibraryAdaptiveLayout({
        width: container.width,
        height: 560,
        fold: gutter ? { axis: "horizontal", gutter } : null,
      });
    };
    const flat = hero(false);
    const half = hero(true);
    expect(flat).toEqual(half);
    expect(half).toMatchObject({ arrangement: "row", artPane: { x: 0, width: 435.5 }, copyPane: { x: 475.5, width: 371.5 } });
    if (half.arrangement === "row") {
      // Copy centred between the fold and the bar column, in window points.
      expect(container.x + half.copyPane.x + half.copyPane.width / 2).toBe(681.25);
      // Art centred left of the fold.
      expect(container.x + half.artPane.width / 2).toBe(237.75);
    }
    // Without the fold the same box keeps the container-centre split (the old flat layout).
    expect(getMobileEmptyLibraryAdaptiveLayout({ width: 847, height: 560 })).toMatchObject({
      artPane: { x: 0, width: 412 },
      copyPane: { x: 436 },
    });
  });

  test("a zero-width Pixel Fold hinge splits art and copy with a real gutter", () => {
    const adaptive = mobileAdaptiveLayout({
      width: 841, height: 701, supported: true,
      divisions: [{ id: "fold-0", x: 420.5, y: 0, width: 0, height: 701, active: true }], occlusions: [],
    });
    const split = mobileFoldSplitForContainer(adaptive, { x: 0, y: 100, width: 841, height: 520 });
    const book = getMobileEmptyLibraryAdaptiveLayout({ width: 841, height: 520, fold: split });
    expect(book).toMatchObject({ arrangement: "row", artPane: { x: 0, width: 410.5 }, copyPane: { x: 430.5 } });
  });

  test("notebook posture puts art in the top pane and copy in the bottom pane", () => {
    const notebook = getMobileEmptyLibraryAdaptiveLayout({
      width: 669,
      height: 860,
      fold: { axis: "vertical", gutter: { start: 400, end: 421 } },
    });
    expect(notebook).toMatchObject({ arrangement: "column", artPane: { y: 0, height: 400 }, copyPane: { y: 421, height: 439 } });
    if (notebook.arrangement === "column") {
      expect(notebook.portraitMaxWidth * (456 / 390)).toBeLessThan(400);
    }
  });

  test("a tall inner display stays stacked and never exceeds the web md cap", () => {
    const portrait = getMobileEmptyLibraryAdaptiveLayout({ width: 669, height: 790 });
    expect(portrait.arrangement).toBe("stack");
    expect(portrait.portraitMaxWidth).toBeLessThanOrEqual(512);
  });
});

// Source contract: on Android the empty-state title fills the copy column
// rather than its own measured width. Shrink-wrapped, a title that fit that
// width to 0.1pt ("Your library is empty") lost its last word to a clipped
// second line once the TextView laid it out a fraction wider than React Native
// had measured (seen right after onboarding, after the first source request).
describe("empty library title on Android", () => {
  const emptyLibrary = readFileSync(path.join(import.meta.dir, "../components/EmptyLibrary.tsx"), "utf8");

  test("the title is stretched to the copy column on Android", () => {
    expect(emptyLibrary).toContain('Platform.OS === "android" && styles.titleColumnWide,');
    expect(emptyLibrary).toMatch(/titleColumnWide: \{\s*alignSelf: "stretch",\s*\}/);
  });

  test("the stretched title stays centred", () => {
    expect(emptyLibrary).toMatch(/title: \{[^}]*textAlign: "center",[^}]*\}/);
  });
});
