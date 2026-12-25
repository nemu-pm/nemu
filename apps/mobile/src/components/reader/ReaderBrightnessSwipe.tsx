import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref, type RefObject } from "react";
import { StyleSheet, View } from "react-native";
import { Gesture, type LegacyPanGesture } from "react-native-gesture-handler";
import Animated, { FadeIn, FadeOut, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useNemuTheme } from "@/design-system";
import { READER_CHROME_GLASS_BORDER, READER_CHROME_GLASS_TINT } from "@/components/reader/readerChromeGlass";
import {
  mobileReaderSwipeBrightness,
  READER_BRIGHTNESS_ACTIVATE_DISTANCE,
  READER_BRIGHTNESS_EDGE_WIDTH,
  READER_BRIGHTNESS_FAIL_DISTANCE,
} from "@/lib/mobileReaderBrightnessSwipe";
import {
  getScreenBrightness,
  releaseScreenBrightness,
  screenBrightnessAvailable,
  setScreenBrightness,
} from "../../../modules/nemu-window-layout";

const TRACK_HEIGHT = 132;
const HIDE_AFTER_MS = 500;

export type ReaderBrightnessIndicatorHandle = { show: (level: number) => void; hide: () => void };

/**
 * The left edge's brightness swipe, or null while it is off (the stage then
 * has no pan of its own at all).
 */
export function useReaderBrightnessSwipe({
  enabled,
  leftInset,
  height,
  indicatorRef,
}: {
  enabled: boolean;
  leftInset: number;
  height: number;
  indicatorRef: RefObject<ReaderBrightnessIndicatorHandle | null>;
}): LegacyPanGesture | null {
  const active = enabled && screenBrightnessAvailable;
  const startRef = useRef<number | null>(null);
  useEffect(() => {
    if (!active) return;
    return () => releaseScreenBrightness();
  }, [active]);
  return useMemo(
    () =>
      active
        ? Gesture.Pan()
            .maxPointers(1)
            .hitSlop({ left: 0, width: leftInset + READER_BRIGHTNESS_EDGE_WIDTH })
            .activeOffsetY([-READER_BRIGHTNESS_ACTIVATE_DISTANCE, READER_BRIGHTNESS_ACTIVATE_DISTANCE])
            .failOffsetX([-READER_BRIGHTNESS_FAIL_DISTANCE, READER_BRIGHTNESS_FAIL_DISTANCE])
            .runOnJS(true)
            .onStart(() => {
              startRef.current = getScreenBrightness();
              if (startRef.current !== null) indicatorRef.current?.show(startRef.current);
            })
            .onUpdate(({ translationY }) => {
              if (startRef.current === null) return;
              const level = mobileReaderSwipeBrightness({ start: startRef.current, translationY, height });
              setScreenBrightness(level);
              indicatorRef.current?.show(level);
            })
            .onFinalize(() => {
              startRef.current = null;
              indicatorRef.current?.hide();
            })
        : null,
    [active, height, indicatorRef, leftInset],
  );
}

/** The level while the edge is swiped, dark like the reader's capsules. It keeps its own state: a swipe never renders the reader. */
export function ReaderBrightnessIndicator({
  ref,
  leftInset,
}: {
  ref: Ref<ReaderBrightnessIndicatorHandle>;
  leftInset: number;
}) {
  const { tokens, scheme } = useNemuTheme();
  const [visible, setVisible] = useState(false);
  const level = useSharedValue(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fill = useAnimatedStyle(() => ({ height: level.value * TRACK_HEIGHT }));

  useImperativeHandle(ref, () => {
    const cancelHide = () => {
      if (hideTimer.current !== null) clearTimeout(hideTimer.current);
      hideTimer.current = null;
    };
    return {
      show: (next) => {
        cancelHide();
        level.set(next);
        setVisible(true);
      },
      hide: () => {
        cancelHide();
        hideTimer.current = setTimeout(() => setVisible(false), HIDE_AFTER_MS);
      },
    };
  }, [level]);
  useEffect(
    () => () => {
      if (hideTimer.current !== null) clearTimeout(hideTimer.current);
    },
    [],
  );

  if (!visible) return null;
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      entering={FadeIn.duration(120)}
      exiting={FadeOut.duration(180)}
      pointerEvents="none"
      style={[styles.host, { left: leftInset + READER_BRIGHTNESS_EDGE_WIDTH + 12 }]}
      testID="ReaderBrightnessIndicator"
    >
      <View
        style={[
          styles.surface,
          { backgroundColor: READER_CHROME_GLASS_TINT[scheme], borderColor: READER_CHROME_GLASS_BORDER[scheme] },
        ]}
      >
        <View style={[styles.track, { backgroundColor: tokens.muted }]}>
          <Animated.View style={[styles.fill, { backgroundColor: tokens.foreground }, fill]} />
        </View>
        <Ionicons name="sunny" size={18} color={tokens.foreground} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: "absolute",
    top: 0,
    bottom: 0,
    justifyContent: "center",
    zIndex: 30,
    elevation: 30,
  },
  surface: {
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 11,
    paddingTop: 14,
    paddingBottom: 11,
    borderRadius: 20,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
  },
  track: {
    width: 6,
    height: TRACK_HEIGHT,
    borderRadius: 3,
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  fill: {
    width: 6,
    borderRadius: 3,
  },
});
