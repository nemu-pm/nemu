import { memo, useState, type ReactNode } from "react";
import { StyleSheet, Text, View, useWindowDimensions, type TextLayoutEvent } from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import Animated, {
  ZoomIn,
  useReducedMotion,
} from "react-native-reanimated";
import { useMobileLanguageSettings } from "@/data/mobileHooks";
import { nemuColorWithAlpha } from "@/design/colorAlpha";
import { createNemuShadowStyle } from "@/design/shadows";
import { radius } from "@/design/tokens";
import { nemuFontWeight, nemuMaxFontSizeMultiplier } from "@/design/typography";
import { useNemuTheme } from "@/design/useNemuTheme";
import { getMobileStrings } from "@/lib/mobileI18n";
import { formatMobileMangaCardAccessibilityLabel } from "@/lib/mobileMangaCard";
import { mobileMangaDetailHref } from "@/lib/mobileMangaDetailRoute";
import { MOBILE_LIBRARY_COVER_BLUR_RADIUS } from "@/lib/mobileLibraryCoverBlur";
import { markMobilePerformance } from "@/lib/mobilePerformance";
import { hasMobileMidWordLineBreak, nextMobileWordFitMultiplier } from "@/lib/mobileTextWordBreak";
import { NemuPressable } from "./NemuPressable";
import { MobileCachedImage } from "./MobileCachedImage";

export type MangaCardModel = {
  id: string;
  title: string;
  subtitle?: string;
  badge?: string;
  cover?: string;
  coverHeaders?: Record<string, string>;
  /** Library: the cover is drawn blurred (Blur explicit covers, or the title's own choice). */
  coverBlurred?: boolean;
};

// Grid cells are the hot path of every list screen. Both props are stable by
// contract (a memoized model object and a row-scoped callback), so the shallow
// compare lets an unrelated list re-render skip the whole card subtree.
export const MangaCard = memo(function MangaCard({
  item,
  onLongPress,
  onPress,
  wrapCover,
  placeholder,
}: {
  item: MangaCardModel;
  /** Drawn when there is no cover or it fails (design-explore: a cloth book). */
  placeholder?: ReactNode;
  onLongPress?: () => void;
  /** Replaces the default push to the title page (design-explore: a cover zoom). */
  onPress?: () => void;
  /**
   * Wraps the cover (design-explore: the native zoom source). A wrapped cover
   * does not fade in: inside a native container the fade can be lost and
   * leave a loaded cover invisible.
   */
  wrapCover?: (cover: ReactNode) => ReactNode;
}) {
  const { tokens } = useNemuTheme();
  const { appLanguage } = useMobileLanguageSettings();
  const strings = getMobileStrings(appLanguage);
  const reducedMotion = useReducedMotion();

  // The badge pops (spring scale-in) only on a zero→non-zero transition; a
  // count bump on an existing badge and a badge present at mount stay still.
  // Derived-state-during-render keeps the transition detect without effects.
  const [badgePresent, setBadgePresent] = useState(() => Boolean(item.badge));
  const [badgePopToken, setBadgePopToken] = useState(0);
  if (Boolean(item.badge) !== badgePresent) {
    const hasNow = Boolean(item.badge);
    setBadgePresent(hasNow);
    if (hasNow) setBadgePopToken((token) => token + 1);
  }

  const coverView = (
    <View
      style={[
        styles.cover,
        {
          backgroundColor: tokens.muted,
          borderColor: tokens.coverBorder,
          ...createNemuShadowStyle({
            color: tokens.shadow,
            offsetY: 3,
            radius: 14,
            elevation: 4,
          }),
        },
      ]}
    >
      {item.cover ? (
        <MobileCachedImage
          fallback={
            placeholder ?? (
              <LinearGradient
                colors={[nemuColorWithAlpha(tokens.primary, 0.33), tokens.muted]}
                style={styles.placeholder}
              />
            )
          }
          uriOwnership="source"
          fadeIn={wrapCover ? false : undefined}
          // A refreshed cover replaces the one on screen; a zoom back lands on it.
          holdPreviousWhileLoading
          holdIdentity={item.id}
          blurRadius={item.coverBlurred ? MOBILE_LIBRARY_COVER_BLUR_RADIUS : undefined}
          source={{ uri: item.cover, headers: item.coverHeaders }}
          style={styles.coverImage}
        />
      ) : (
        placeholder ?? (
          <LinearGradient
            colors={[nemuColorWithAlpha(tokens.primary, 0.33), tokens.muted]}
            style={styles.placeholder}
          />
        )
      )}
      <LinearGradient
        colors={["transparent", "rgba(0,0,0,0.2)"]}
        style={styles.coverShade}
      />
      {item.badge ? (
        <Animated.View
          key={badgePopToken}
          entering={
            badgePopToken > 0 && !reducedMotion
              ? ZoomIn.springify().damping(16).stiffness(220)
              : undefined
          }
          style={[styles.badge, { backgroundColor: tokens.primary }]}
        >
          <Text
            maxFontSizeMultiplier={nemuMaxFontSizeMultiplier}
            numberOfLines={1}
            style={[styles.badgeText, { color: tokens.primaryForeground }]}
          >
            {item.badge}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );

  return (
    <NemuPressable
      accessibilityRole="button"
      accessibilityLabel={formatMobileMangaCardAccessibilityLabel({
        openTemplate: strings.search.openItem,
        title: item.title,
        subtitle: item.subtitle,
        badge: item.badge,
      })}
      hapticFeedback="press"
      pressProfile="card"
      onPress={() => {
        markMobilePerformance("library.open-title", { id: item.id });
        if (onPress) {
          onPress();
          return;
        }
        router.push(mobileMangaDetailHref(item.id));
      }}
      onLongPress={
        onLongPress
          ? () => {
              onLongPress();
            }
          : undefined
      }
      style={styles.root}
    >
      {wrapCover ? wrapCover(coverView) : coverView}
      <View style={styles.textBlock}>
        <MangaCardTitle title={item.title} color={tokens.foreground} />
        {item.subtitle ? (
          <Text
            maxFontSizeMultiplier={nemuMaxFontSizeMultiplier}
            numberOfLines={1}
            style={[styles.subtitle, { color: tokens.mutedForeground }]}
          >
            {item.subtitle}
          </Text>
        ) : null}
      </View>
    </NemuPressable>
  );
});

/**
 * The title in two lines, broken between words: at the largest Dynamic Type
 * sizes a word wider than the card ("Pepper&Carrot") was split by character
 * across them. Such a title is set a step smaller, as often as it takes (never
 * below its own size), until it wraps between words.
 */
function MangaCardTitle({ title, color }: { title: string; color: string }) {
  const { fontScale } = useWindowDimensions();
  const fitKey = `${fontScale}|${title}`;
  const [fit, setFit] = useState<{ key: string; multiplier: number } | null>(null);
  const multiplier =
    fit?.key === fitKey ? fit.multiplier : Math.min(Math.max(fontScale, 1), nemuMaxFontSizeMultiplier);
  const handleTextLayout =
    multiplier > 1
      ? (event: TextLayoutEvent) => {
          if (!hasMobileMidWordLineBreak(event.nativeEvent.lines)) return;
          const next = nextMobileWordFitMultiplier(multiplier);
          if (next !== null) setFit({ key: fitKey, multiplier: next });
        }
      : undefined;
  return (
    <Text
      // At or below the default size nothing grows: the usual cap applies.
      maxFontSizeMultiplier={fontScale > 1 ? multiplier : nemuMaxFontSizeMultiplier}
      numberOfLines={2}
      onTextLayout={handleTextLayout}
      style={[styles.title, { color }]}
    >
      {title}
    </Text>
  );
}

/**
 * The cover's corner radius. A context menu around the card lifts its preview
 * with this radius too, so the cover keeps its corners while it is held.
 */
export const MANGA_CARD_COVER_RADIUS = radius.lg;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minWidth: 0,
  },
  cover: {
    aspectRatio: 2 / 3,
    overflow: "hidden",
    borderRadius: MANGA_CARD_COVER_RADIUS,
    borderWidth: StyleSheet.hairlineWidth,
  },
  coverImage: {
    width: "100%" as const,
    height: "100%" as const,
  },
  placeholder: {
    flex: 1,
  },
  coverShade: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: "42%" as const,
    pointerEvents: "none",
  },
  badge: {
    position: "absolute",
    right: 6,
    top: 6,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  badgeText: {
    fontSize: 10,
    lineHeight: 12,
    fontWeight: nemuFontWeight.semibold,
  },
  textBlock: {
    // A fixed height clips the title and subtitle at larger Dynamic Type
    // sizes; reserve the same space but let the block grow.
    minHeight: 60,
    marginTop: 8,
    paddingHorizontal: 2,
  },
  title: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: nemuFontWeight.medium,
    letterSpacing: 0,
  },
  subtitle: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 15,
  },
});
