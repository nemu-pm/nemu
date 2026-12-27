// eslint-disable-next-line no-restricted-imports -- pure helper imported by `@/design/useMobilePageGutters` (and so by the design-system barrel); importing the barrel here would be a cycle and would break bun tests.
import { spacing } from "@/design/tokens";

export type MobilePageGutters = {
  /** Leading content inset: the page gutter, or the safe-area inset when wider. */
  left: number;
  /** Trailing content inset: the page gutter, or the safe-area inset when wider. */
  right: number;
  /** `left + right`, the width a page's content loses to its gutters. */
  horizontal: number;
};

function finiteInset(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, value)
    : 0;
}

/**
 * Horizontal content insets for a page, at least the native navigation
 * title's system minimum margin when available. Without native margins or
 * horizontal safe areas, use `spacing.pageX`; a landscape
 * iPhone reports ~60pt on both sides for the Dynamic Island / sensor housing
 * and rounded corners, and page content must start past it rather than 16pt
 * from the glass edge. The gutter is not added on top of the inset: the
 * safe-area inset already includes breathing room past the cutout.
 */
export function getMobilePageGutters(
  insets: { left?: number; right?: number },
  gutter: number = spacing.pageX,
  minimumLayoutMargins?: { left: number; right: number },
): MobilePageGutters {
  const safeGutter = finiteInset(gutter);
  const left = Math.max(safeGutter, finiteInset(insets.left), finiteInset(minimumLayoutMargins?.left));
  const right = Math.max(safeGutter, finiteInset(insets.right), finiteInset(minimumLayoutMargins?.right));
  return { left, right, horizontal: left + right };
}

type MobilePageInsetGeometry = {
  safeAreaInsets?: { left: number; right: number };
  minimumLayoutMargins?: { left: number; right: number };
};

/**
 * The native geometry a page's gutters come from: the page's own stack screen
 * once it has reported (its safe area includes the vertical bar on whichever
 * side the bar is), else the window. One snapshot, never a mix of the two.
 */
export function mobilePageGutterGeometry<Geometry extends MobilePageInsetGeometry>(
  screen: Geometry | null | undefined,
  window: Geometry,
): Geometry {
  return screen?.safeAreaInsets ? screen : window;
}

export type MobilePageBleedStyles = {
  /** Pulls a row out past the page gutters to the screen edges. */
  frame: { marginLeft: number; marginRight: number };
  /** Pays the gutters back inside the row so its first item aligns with the page. */
  content: { paddingLeft: number; paddingRight: number };
};

/**
 * Styles for a horizontally scrolling row that bleeds to the screen edges
 * (chip rails, shelves) while its resting content lines up with the page
 * gutters. Every side safe area counts: a landscape iPhone's sensor housing and
 * the system's vertical bar column (iPhone Duo outer display / inner landscape)
 * alike. As on the system's own pages, the row scrolls on under them to the
 * window's edge while vertical content stays inside. `overscan` extends the
 * bleed a few points past the edge on rows that were tuned that way, without
 * moving their content.
 */
export function getMobilePageBleedStyles(
  gutters: Pick<MobilePageGutters, "left" | "right">,
  overscan = 0,
): MobilePageBleedStyles {
  const left = gutters.left + overscan;
  const right = gutters.right + overscan;
  return {
    frame: { marginLeft: -left, marginRight: -right },
    content: { paddingLeft: left, paddingRight: right },
  };
}
