import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { nemuFontWeight, NemuText, useNemuTheme } from "@/design-system";
import { MOBILE_EXPLORE_GROUP_SHAPE, MOBILE_SETTINGS_GROUP_INSET } from "@/lib/mobileExploreRadius";
import { MOBILE_SETTINGS_GLYPH } from "@/lib/mobileSettingsGlyph";
import { ExploreSettingsGlyph } from "./ExploreSettingsGlyph";

type IoniconName = keyof typeof Ionicons.glyphMap;

/**
 * A card of the Data Management page (Settings pages pushed below it:
 * Downloads, Account); a heading (glyph and title, like the Nemu Agent card)
 * above its rows when given.
 */
export function ExploreSettingsCard({ header, children }: { header?: ReactNode; children: ReactNode }) {
  const { tokens } = useNemuTheme();
  return (
    <View
      style={[
        styles.group,
        header ? styles.headedGroup : null,
        { backgroundColor: tokens.card, borderColor: tokens.cardBorder },
      ]}
    >
      {header ? (
        <>
          {header}
          <View style={styles.headedRows}>{children}</View>
        </>
      ) : (
        children
      )}
    </View>
  );
}

export function ExploreSettingsCardHeader({ icon, title }: { icon: IoniconName; title: string }) {
  const { tokens } = useNemuTheme();
  return (
    <View style={styles.header}>
      <View style={styles.headerGlyph}>
        <ExploreSettingsGlyph name={icon} />
      </View>
      <NemuText accessibilityRole="header" style={[styles.headerTitle, { color: tokens.foreground }]}>
        {title}
      </NemuText>
    </View>
  );
}

/** A row of the card: content between the card's insets, a hairline above all but the first. */
export function ExploreSettingsCardRow({ first = false, children }: { first?: boolean; children: ReactNode }) {
  return (
    <View>
      {first ? null : <ExploreSettingsCardSeparator />}
      <View style={styles.row}>{children}</View>
    </View>
  );
}

/** A hairline on the card's inset, above a row. */
export function ExploreSettingsCardSeparator() {
  const { tokens } = useNemuTheme();
  return <View style={[styles.separator, { backgroundColor: tokens.border }]} />;
}

const styles = StyleSheet.create({
  group: {
    ...MOBILE_EXPLORE_GROUP_SHAPE,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  headedGroup: { paddingTop: 12 },
  headedRows: { marginTop: 4 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
  },
  // The glyph itself, not its box, sits on the group's inset, as the Settings card headings do.
  headerGlyph: { marginLeft: -(MOBILE_SETTINGS_GLYPH.box - MOBILE_SETTINGS_GLYPH.size) / 2 },
  headerTitle: { flex: 1, fontSize: 15, lineHeight: 20, fontWeight: nemuFontWeight.semibold },
  row: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
    paddingVertical: 8,
  },
  separator: {
    position: "absolute",
    top: 0,
    left: MOBILE_SETTINGS_GROUP_INSET,
    right: 0,
    height: StyleSheet.hairlineWidth,
  },
});
