import Ionicons from "@expo/vector-icons/Ionicons";
import { useState, type ComponentType } from "react";
import {
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { NemuPressable, nemuText, useNemuTheme } from "@/design-system";

export const MOBILE_MONOSPACE_FONT_FAMILY = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

/**
 * A raw diagnostic (e.g. describeMobileErrorDetail output) collapsed behind a
 * "technical details" toggle; open, it is selectable monospace. Without a
 * diagnostic it renders nothing but keeps its open state for when one returns.
 */
export function MobileDiagnosticDisclosure({
  diagnostic,
  label,
  style = styles.container,
  bodyStyle,
  numberOfLines,
  TextComponent = Text,
}: {
  diagnostic: string | null | undefined;
  label: string;
  style?: StyleProp<ViewStyle>;
  bodyStyle?: StyleProp<TextStyle>;
  numberOfLines?: number;
  /** The learning sheets pass their Inter-faced text. */
  TextComponent?: ComponentType<
    Pick<TextProps, "children" | "numberOfLines" | "selectable" | "style">
  >;
}) {
  const { tokens } = useNemuTheme();
  const [open, setOpen] = useState(false);
  if (!diagnostic) return null;
  return (
    <View style={style}>
      <NemuPressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={label}
        hapticFeedback="selection"
        pressProfile="row"
        onPress={() => setOpen((value) => !value)}
        style={styles.toggle}
      >
        <Ionicons
          name={open ? "chevron-down-outline" : "chevron-forward-outline"}
          size={12}
          color={tokens.mutedForeground}
        />
        <TextComponent style={[nemuText.caption, { color: tokens.mutedForeground }]}>
          {label}
        </TextComponent>
      </NemuPressable>
      {open ? (
        <TextComponent
          numberOfLines={numberOfLines}
          selectable
          style={[
            styles.body,
            bodyStyle,
            { backgroundColor: tokens.secondary, color: tokens.mutedForeground },
          ]}
        >
          {diagnostic}
        </TextComponent>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: "stretch",
    alignItems: "center",
    gap: 4,
  },
  toggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  body: {
    alignSelf: "stretch",
    padding: 10,
    borderRadius: 8,
    fontFamily: MOBILE_MONOSPACE_FONT_FAMILY,
    fontSize: 11,
    lineHeight: 15,
  },
});
