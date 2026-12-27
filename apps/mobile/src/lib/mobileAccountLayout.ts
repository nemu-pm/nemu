import type { StyleProp, ViewStyle } from "react-native";

/** Where the Account page shows: a pushed page, or the Settings split's detail column. */
export type MobileAccountPresentation = "page" | "detail-pane";

export type MobileAccountScreenProps = {
  presentation?: MobileAccountPresentation;
  /** The Settings pane's side padding (the split's detail column, or the readable column). */
  paneContentStyle?: StyleProp<ViewStyle>;
  /** After a sign-out / deletion left the page (see `useMobileAccountPage`). */
  onLeft?: () => void;
};
