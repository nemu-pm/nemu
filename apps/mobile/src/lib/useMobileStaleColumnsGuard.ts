import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useIsFocused } from "expo-router";
import Animated, {
  Easing,
  measure,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { MOBILE_MOTION } from "@/lib/mobileMotion";
import { subscribeMobileSystemTransition } from "@/lib/mobileTransitionTiming";

/** The columns show again after this long whatever the measurement says (ms). */
const MAX_HIDDEN_MS = 800;

/**
 * A window resize (the Duo folding like a laptop, a rotation) re-lays the
 * native views out at the new size a few frames before JS learns of it, so a
 * layout whose columns have fixed widths shows them squeezed into the new
 * window first, and only then the layout chosen for it. While the columns are
 * shown, this compares the container's native width with the width they were
 * laid out for on every frame (UI thread) and hides them the moment the two
 * differ; they fade back in once the layout for the new size has committed.
 * A resize also reports passing sizes (unfolding the Duo commits the columns
 * for a 907 pt window, then 951 pt): the same frame check hides a passing
 * layout that does not match the window it is in. Columns whose new width
 * already matches their window stay shown: hiding every width change during
 * a pose change blinked columns that were right (Duo outer → inner: drawn,
 * then gone, then faded back in). And when the system
 * announces a size change (ahead of it, from the native transition report)
 * that these columns were not laid out for, they hide right away: the frame
 * check alone still let a frame or two of squeezed columns through.
 *
 * A view that cannot be measured (its screen is out of the window) pauses the
 * frame check until it lays out again, the screen regains focus or a size
 * change is announced: Reanimated logs a warning for every failed `measure()`,
 * and on every frame those warnings kept the JS thread busy and filled crash
 * reports' breadcrumbs (NEMU-MOBILE-3, Q, R on iPad).
 *
 * Attach `ref` and `onLayout` to a view filling the container; put `style` on
 * the columns.
 * `expectedWidth` is the container width the columns were laid out for, or
 * null when no columns are shown.
 */
export function useMobileStaleColumnsGuard(expectedWidth: number | null) {
  const ref = useAnimatedRef<Animated.View>();
  const expected = useSharedValue(expectedWidth ?? 0);
  const stale = useSharedValue(false);
  const measurable = useSharedValue(true);
  const opacity = useSharedValue(1);
  const focused = useIsFocused();
  const active = focused && expectedWidth !== null && expectedWidth > 0;
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const expectedRef = useRef(expectedWidth);
  const hideRef = useRef<((holdMs: number) => void) | null>(null);
  useLayoutEffect(() => {
    // Hidden until the frame check sees the columns laid out for their window
    // (a fallback timer shows them whatever it sees).
    const hide = (holdMs: number) => {
      stale.set(true);
      opacity.set(0);
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
      revealTimerRef.current = setTimeout(() => {
        revealTimerRef.current = null;
        if (!stale.get()) return;
        stale.set(false);
        opacity.set(withTiming(1, { duration: MOBILE_MOTION.fadeInMs, easing: Easing.out(Easing.cubic) }));
      }, holdMs + MAX_HIDDEN_MS);
    };
    hideRef.current = hide;
    expectedRef.current = expectedWidth;
  }, [expectedWidth, opacity, stale]);
  useEffect(
    () =>
      subscribeMobileSystemTransition((report) => {
        const width = expectedRef.current;
        measurable.set(true);
        if (width !== null && width > 0 && Math.abs(report.width - width) > 1) hideRef.current?.(report.durationMs);
      }),
    [measurable],
  );
  useEffect(
    () => () => {
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    },
    [],
  );

  useLayoutEffect(() => {
    expected.set(expectedWidth ?? 0);
    if (expectedWidth === null && stale.get()) {
      // The resize ended in a layout without columns: it fades in like a settle.
      stale.set(false);
      opacity.set(withTiming(1, { duration: MOBILE_MOTION.fadeInMs, easing: Easing.out(Easing.cubic) }));
    }
  }, [expected, expectedWidth, opacity, stale]);

  const frame = useFrameCallback(() => {
    "worklet";
    if (expected.get() <= 0 || !measurable.get()) return;
    const box = measure(ref);
    if (!box) {
      measurable.set(false);
      return;
    }
    if (!(box.width > 0)) return;
    const isStale = Math.abs(box.width - expected.get()) > 1;
    if (isStale && !stale.get()) {
      stale.set(true);
      opacity.set(0);
    } else if (!isStale && stale.get()) {
      stale.set(false);
      opacity.set(withTiming(1, { duration: MOBILE_MOTION.fadeInMs, easing: Easing.out(Easing.cubic) }));
    }
  }, false);

  useEffect(() => {
    if (active) measurable.set(true);
    frame.setActive(active);
  }, [active, frame, measurable]);

  const onLayout = useCallback(() => measurable.set(true), [measurable]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return { ref, onLayout, style };
}
