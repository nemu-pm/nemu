import { Alert, StyleSheet, View } from "react-native";
import { Stack } from "expo-router";
import { NemuText, PageScaffold, nemuFontWeight, useNemuTheme } from "@/design-system";
import { ExploreSettingsActionGroup } from "@/components/explore/ExploreSettingsActionGroup";
import { ExploreSettingsCard, ExploreSettingsCardRow } from "@/components/explore/ExploreSettingsCard";
import type { MobileAccountScreenProps } from "@/lib/mobileAccountLayout";
import { useMobileAccountPage } from "./useMobileAccountPage";

/**
 * Account, pushed from Settings > Cloud sync, in the Data Management page's
 * cards: the account's details; Sign Out (accent, not destructive); and
 * Delete Account (red), always last.
 */
export function AccountScreen({ presentation = "page", paneContentStyle, onLeft }: MobileAccountScreenProps = {}) {
  const { tokens } = useNemuTheme();
  const page = useMobileAccountPage({ onLeft });
  const { strings } = page;
  const rows: Array<[string, string]> = [
    [strings.account.name, page.displayName],
    [strings.account.email, page.email],
    [strings.account.signInMethod, page.providerLabel],
  ];

  const confirmDelete = () =>
    Alert.alert(strings.account.deleteAlertTitle, strings.account.deleteAlertMessage, [
      { text: strings.common.cancel, style: "cancel" },
      { text: strings.account.deleteConfirm, style: "destructive", onPress: () => void page.deleteAccount() },
    ]);

  return (
    <>
      {presentation === "page" ? (
        // Always set: on a route the split showed (then collapsed) the list
        // pane had hidden Back and the edge swipe (`setOptions` merges).
        <Stack.Screen
          options={{
            title: strings.account.title,
            headerBackVisible: true,
            gestureEnabled: true,
            headerTitle: undefined,
          }}
        />
      ) : null}
      <PageScaffold nativeHeader contentContainerStyle={[paneContentStyle, styles.content]}>
        <View style={styles.list}>
          <ExploreSettingsCard>
            {rows.map(([label, value], index) => (
              <ExploreSettingsCardRow key={label} first={index === 0}>
                <NemuText style={[styles.title, { color: tokens.foreground }]}>{label}</NemuText>
                <NemuText numberOfLines={1} style={[styles.value, { color: tokens.mutedForeground }]}>
                  {value}
                </NemuText>
              </ExploreSettingsCardRow>
            ))}
          </ExploreSettingsCard>
          <ExploreSettingsActionGroup
            actions={[{
              key: "sign-out",
              label: strings.settings.cloudSyncSignOut,
              busy: page.signingOut,
              disabled: page.deleting,
              onPress: page.requestSignOut,
            }]}
            footer={strings.account.signOutFooter}
          />
          <ExploreSettingsActionGroup
            actions={[{
              key: "delete-account",
              label: page.deleting ? strings.account.deleting : strings.account.deleteAccount,
              destructive: true,
              busy: page.deleting,
              disabled: page.signingOut,
              onPress: confirmDelete,
            }]}
            footer={strings.account.deleteFooter}
          />
        </View>
      </PageScaffold>
      {page.signOutSheet}
    </>
  );
}

const styles = StyleSheet.create({
  // The Settings sections' top (`settingsContent`), not the page's.
  content: { paddingTop: 8 },
  list: { gap: 16 },
  title: { fontSize: 16, lineHeight: 21, fontWeight: nemuFontWeight.medium },
  value: { flexShrink: 1, fontSize: 15, lineHeight: 20, textAlign: "right" },
});
