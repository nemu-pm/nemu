/**
 * Brightness Swipe (reader settings, More): a swipe up or down along the
 * left edge moves the screen's brightness. Off unless chosen (`undefined` in
 * storage is off).
 */
export const DEFAULT_READER_BRIGHTNESS_SWIPE = false;

/** The strip along the left edge a swipe must start in, beside the safe area. */
export const READER_BRIGHTNESS_EDGE_WIDTH = 32;
/**
 * Vertical travel that starts the swipe: less than a scroll view waits for,
 * so in the scroll reader the strip moves the brightness, not the page.
 */
export const READER_BRIGHTNESS_ACTIVATE_DISTANCE = 6;
/** Sideways travel that leaves the touch to a page turn or the back swipe. */
export const READER_BRIGHTNESS_FAIL_DISTANCE = 12;
/** The share of the reader's height that runs from darkest to brightest. */
const FULL_RANGE_HEIGHT_SHARE = 0.7;

export function normalizeReaderBrightnessSwipe(value: unknown): boolean {
  return typeof value === "boolean" ? value : DEFAULT_READER_BRIGHTNESS_SWIPE;
}

/** The level (0-1) after `translationY` points of a swipe begun at `start`; up is brighter. */
export function mobileReaderSwipeBrightness({
  start,
  translationY,
  height,
}: {
  start: number;
  translationY: number;
  height: number;
}): number {
  if (!(height > 0) || !Number.isFinite(translationY)) return start;
  return Math.min(1, Math.max(0, start - translationY / (height * FULL_RANGE_HEIGHT_SHARE)));
}
