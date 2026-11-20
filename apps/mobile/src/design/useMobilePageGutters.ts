import { useMemo } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMobileScreenLayout, useMobileWindowLayout } from "@/lib/MobileWindowLayoutContext";
import {
  getMobilePageBleedStyles,
  getMobilePageGutters,
  mobilePageGutterGeometry,
  type MobilePageBleedStyles,
  type MobilePageGutters,
} from "@/lib/mobilePageGutters";

/**
 * Safe-area-aware horizontal page gutters (see `getMobilePageGutters`). Every
 * page scaffold pads its content with these, and anything that sizes itself
 * from the window width (adaptive grids, edge-bleeding chip rows, carousels)
 * must subtract the same values so it lines up with the scaffold.
 */
export function useMobilePageGutters(): MobilePageGutters {
  const insets = useSafeAreaInsets();
  // The page's own stack screen, else the window (`MobileScreenLayoutProvider`).
  const { minimumLayoutMargins, safeAreaInsets: nativeInsets } = mobilePageGutterGeometry(
    useMobileScreenLayout(),
    useMobileWindowLayout(),
  );
  const left = nativeInsets?.left ?? insets.left;
  const right = nativeInsets?.right ?? insets.right;
  // Use one native geometry snapshot. Taking the maximum of two providers
  // combines old/new rail sides during a fold or Split View change and
  // briefly reserves both edges. The safe-area-context provider is the
  // fallback only.
  return useMemo(
    () => getMobilePageGutters({ left, right }, undefined, minimumLayoutMargins),
    [left, right, minimumLayoutMargins],
  );
}

/** Edge-bleed styles for a horizontal row inside a page scaffold. */
export function useMobilePageBleedStyles(overscan = 0): MobilePageBleedStyles {
  const { left, right } = useMobilePageGutters();
  return useMemo(() => getMobilePageBleedStyles({ left, right }, overscan), [left, overscan, right]);
}
