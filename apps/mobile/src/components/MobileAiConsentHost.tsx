import { Linking, Text } from "react-native";
import { NemuPressable, useMobileNativeSheetTheme } from "@/design-system";
import { MobileConfirmationSheet } from "./MobileConfirmationSheet";
import { useMobileLanguageSettings } from "@/data/mobileHooks";
import { getMobileStrings } from "@/lib/mobileI18n";
import { MOBILE_PRIVACY_POLICY_URL } from "@/lib/mobileAiConsent";
import { useMobileAiConsentPresenter } from "@/lib/useMobileAiConsentPresenter";

/** Android / web host for the one-time third-party AI notice. */
export function MobileAiConsentHost() {
  const strings = getMobileStrings(useMobileLanguageSettings().appLanguage);
  const copy = strings.aiConsent;
  const { tokens } = useMobileNativeSheetTheme();
  const { visible, settle } = useMobileAiConsentPresenter();

  return (
    <MobileConfirmationSheet
      visible={visible}
      title={copy.title}
      description={copy.bodyBefore + copy.privacyPolicy + copy.bodyAfter}
      iconName="sparkles-outline"
      cancelLabel={copy.decline}
      confirmLabel={copy.accept}
      onCancel={() => settle(false)}
      onConfirm={() => settle(true)}
    >
      <NemuPressable
        accessibilityRole="link"
        onPress={() => void Linking.openURL(MOBILE_PRIVACY_POLICY_URL).catch(() => undefined)}
      >
        <Text style={{ color: tokens.primary, textDecorationLine: "underline" }}>
          {copy.privacyPolicy}
        </Text>
      </NemuPressable>
    </MobileConfirmationSheet>
  );
}
