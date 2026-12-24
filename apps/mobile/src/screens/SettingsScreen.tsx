import { MOBILE_READER_PAGE_SPACING_OPTIONS } from "@/lib/mobileReaderPageSpacing";
import { MobileQuickActionMenu, mobileNativeQuickMenuAvailable } from "@/components/MobileQuickActionMenu";
import { isMobileReloadCancellation } from "@/data/mobileReloadHandover";
import { FlatList, type ViewInstance } from "react-native";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ExploreMenuPill } from "@/components/explore/ExploreMenuPill";
import { ExploreSettingsGroup } from "@/components/explore/ExploreSettingsGroup";
import { ExploreSettingsGlyph } from "@/components/explore/ExploreSettingsGlyph";
import { mobileDesignExploreFlag } from "@/lib/mobileDesignExplore";
import { MOBILE_SETTINGS_GLYPH } from "@/lib/mobileSettingsGlyph";
import { requestMobileAddSourceSheet } from "@/lib/mobileAddSourceSheetRequest";
import { formatMobileLanguageDisplayName } from "@/lib/mobileLanguageSettings";
import { MOBILE_EXPLORE_GROUP_SHAPE, MOBILE_SETTINGS_GROUP_INSET } from "@/lib/mobileExploreRadius";
import { isMobileSettingsHeadingRepeat } from "@/lib/mobileSettingsHeading";
import {
  AccessibilityInfo,
  ActivityIndicator,
  BackHandler,
  Linking,
  Alert,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import SegmentedControl from "@expo/ui/community/segmented-control";
import {
  Host as ComposeHost,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  Host as SwiftHost,
  Picker as SwiftPicker,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  accessibilityHidden as swiftAccessibilityHidden,
  disabled as swiftDisabled,
  pickerStyle,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { Stack, router, useFocusEffect, useLocalSearchParams, useNavigation, type Href } from "expo-router";
import { SELF_HOSTED_REGISTRY_ID } from "@/lib/selfHosted/policy";
import { selfHostedKindName } from "@/lib/selfHosted/messages";
import * as DocumentPicker from "expo-document-picker";
import { nextSyncTimestamp } from "@nemu/core";
import { MobileAboutSheet } from "@/components/MobileAboutSheet";
import { MobileAgentStatusCard } from "@/components/MobileAgentStatusCard";
import { MobileCloudSyncCard } from "@/components/MobileCloudSyncCard";
import { AccountScreen } from "./AccountScreen";
import { ExploreSettingsActionGroup } from "@/components/explore/ExploreSettingsActionGroup";
import { MobileConfirmationSheet } from "@/components/MobileConfirmationSheet";
import { useAidokuBackupImport } from "@/components/MobileAidokuBackupImportProvider";
import { MobileInlineErrorBanner } from "@/components/MobileInlineErrorBanner";
import { MobileSettingsSkeleton } from "@/components/MobileSettingsSkeleton";
import {
  MobileReaderPluginSettingsCard,
  MobileReaderPluginSettingsHeader,
} from "@/components/MobileReaderPluginSettingsContent";
import { ReaderPluginManagementRow } from "@/components/ReaderPluginManagementRow";
import { useMobileReaderPluginSignedInState } from "@/components/useMobileReaderPluginSignedInState";
import { MobileStorageBreakdown } from "@/components/MobileStorageBreakdown";
import { useMobileDownloadState } from "@/lib/downloads/mobileDownloads";
import { getMobileDownloadedBytes } from "@/lib/downloads/mobileDownloadQueue";
import { formatMobileDownloadBytes } from "@/lib/downloads/useMobileDownloadsPage";
import {
  QuickActionSheet,
  type QuickAction,
} from "@/components/QuickActionSheet";
import { useMobileDataStore } from "@/data/mobileDataContext";
import {
  emitMobileDataChanged,
  emitMobileSettingsDataChanged,
} from "@/data/mobileDataEvents";
import { useMobileToast } from "@/components/MobileToastContext";
import {
  isMobileRefreshSourcesCancellation,
  showMobileRefreshSourcesErrorToast,
} from "@/lib/mobileRefreshSourcesFeedback";
import { SOURCE_DIRECTORY_ERROR_KEYS } from "@/lib/mobileSourceDirectoryErrors";
import {
  MobileSourceDirectoryPrompt,
  mobileSourceDirectoryPromptAvailable,
} from "@/components/MobileSourceDirectoryPromptSheet";
import { MobileAddSourceDirectorySheet } from "@/components/MobileAddSourceDirectorySheet";
import {
  MobileSourceDirectoryError,
  type SourceDirectory,
} from "@/data/mobileSourceDirectories";
import { NEMU_RECOMMENDED_REGISTRY_ID } from "@nemu/core/sources";
import { useMobileSourceDirectories } from "@/data/useMobileSourceDirectories";
import {
  useAvailableSources,
  type MobileDataClearMode,
  useMobileDataManagement,
  useInstalledSourceDisabler,
  useInstalledSources,
  useMobileLanguageSettings,
  useMobileFeedbackSettings,
  useMobileLibraryCoverBlur,
  useMobileReaderPlugins,
  useReadingMode,
  useMobileReaderPageSpacing,
  useSourceSettings,
} from "@/data/mobileHooks";
import type {
  AppLanguage,
  InstalledSource,
  MetadataLanguagePreference,
  ReadingModeSetting,
  SourcePackageSetting,
  ThemePreference,
} from "@/data/schema";
import {
  createNemuBrandWordmarkStyle,
  MobileChip,
  MobileNativeSheetEndSpacer,
  MobileNativeSheetScaffold,
  NemuButton,
  nemuColorWithAlpha,
  nemuFontWeight,
  nemuMaxFontSizeMultiplier,
  NemuNativeSwitch,
  NemuPressable,
  nemuSheetMetrics,
  NemuSheetScrollEdge,
  NemuText,
  PageListScaffold,
  radius,
  renderNemuNativeToolbarButtons,
  useMobileNativeSheetTheme,
  useMobilePageGutters,
  useNemuRowHighlight,
  useNemuTheme,
} from "@/design-system";
import { MobileSheetSelectionIndicator } from "@/components/MobileSheetSelectionIndicator";
import {
  applyMobileSettingsCollapsePlan,
  completeMobileSettingsRestoredStack,
  getMobileSettingsPageChain,
  getMobileSettingsPrimaryPane,
  getMobileSettingsStackSections,
  isMobileSettingsRestoredPush,
  isMobileSettingsStackTop,
  MOBILE_SETTINGS_RESTORED_PARAM,
  planMobileSettingsSplitCollapse,
  type MobileSettingsStackState,
  getMobileSettingsSplitColumnTitles,
  getMobileSettingsSplitHighlightedRow,
  resolveMobileSettingsSplitSelection,
  type MobileSettingsSplitTitleAlignment,
} from "@/lib/mobileSettingsSplit";
import {
  getMobileSplitPanePadding,
  MOBILE_SETTINGS_SPLIT_INNER_GUTTER,
  MOBILE_SETTINGS_SPLIT_OPTIONS,
} from "@/lib/mobileSplitPaneLayout";
import { useMobileSplitPaneLayout } from "@/lib/useMobileSplitPaneLayout";
import { MOBILE_STACK_FULL_SCREEN_GESTURE_OPTIONS } from "@/lib/mobileReaderRouteOptions";
import { ScreenStack, ScreenStackItem } from "react-native-screens";
import { useMobileAdaptiveLayout } from "@/lib/MobileWindowLayoutContext";
import { getMobileReadableGutters } from "@/lib/mobileReadableWidth";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { useMobilePoseLayout, useMobilePoseTransition } from "@/lib/MobilePoseTransitionContext";
import {
  hapticConfirm,
  hapticError,
  hapticPress,
  hapticSelection,
} from "@/lib/haptics";
import { canRunMobileSwitchSelectionFeedback } from "@/lib/mobileAccessibility";
import {
  setMobileCrashReportsEnabled,
  useMobileCrashReportsEnabled,
} from "@/lib/mobileCrashReporting";
import {
  formatMobileString,
  getMobileStrings,
  type MobileStrings,
} from "@/lib/mobileI18n";
import {
  describeMobileErrorDetail,
  describeMobileSourceLoginFailure,
  describeMobileSourceLoginRejection,
  getMobileSourceErrorPresentation,
} from "@/lib/mobileSourceErrors";
import {
  getMobileInstalledSourceRegistryRef,
  getMobileInstalledSourceSettingsKeys,
} from "@/lib/mobileInstalledSourceKeys";
import type { MobileReaderPluginState } from "@/lib/mobileReaderPlugins";
import {
  buildMobileSourceQuickActions,
  getMobileSourceQuickActionHandoff,
  isMobileInstalledSourceDisabled,
  isMobileUnsupportedInstalledSource,
  mergeMobileInstalledSourceRegistryMetadata,
  resolveMobileSourceHomepageUrl,
  type MobileSourceQuickActionId,
} from "@/lib/mobileBrowseSources";
import {
  canRetryMobileSourceSettingsLoadError,
  countRenderableSourceSettings,
  countVisibleSourceSettings,
  getMobileSourceSettingsNavigationResetKey,
  makeMobileSourceKey,
  sourceSettingRequestsDataRefresh,
  EMPTY_SOURCE_SETTINGS,
} from "@/lib/mobileSourceSettings";
import { removeMobileSourceAfterSettingsCleanup } from "@/lib/mobileSourceUninstall";
import { clearMobileSourceDetailCacheForSource } from "@/lib/mobileSourceDetailCache";
import { normalizeMobileSourceExternalUrl } from "@/lib/mobileSourceExternalUrl";
import {
  resolveMobileSourceSettingAction,
  type MobileSourceLoginSubmission,
} from "@/lib/mobileSourceSettingActions";
import { getMobileSourceBrowseHref } from "@/lib/mobileSourceRoutes";
import {
  canRetryMobileSettingsLoadError,
  canRunMobileSettingsSelection,
  canStartMobileSettingsAction,
  getMobileSettingsMutationResultAction,
  isMobileSettingsActionBusy,
  shouldRenderMobileSettingsSkeletonForSection,
  shouldRenderMobileSourcesSectionLoading,
  type MobileSettingsActionState,
} from "@/lib/mobileSettingsActions";
import { getMobileSettingsSheetLayout } from "@/lib/mobileSettingsSheetLayout";
import {
  getMobileInstalledSourceName,
  getMobileExploreInstalledSourceSubtitle,
  getMobileInstalledSourceSubtitle,
} from "@/lib/mobileInstalledSourcePresentation";
import {
  buildMobileSourceIconIndex,
  resolveMobileInstalledSourceIconUri,
} from "@/lib/mobileSourceIconResolution";
import {
  MobileInstalledSourceSettingsSheet,
  MobileSourceIcon as SourceIcon,
} from "@/components/MobileInstalledSourceSettingsSheet";
import { useMobileSourceSettingsTransientSheets } from "@/components/useMobileSourceSettingsTransientSheets";
import {
  isMobileSourceSettingsConfirmation,
  resolveMobileFirstQueuedSheetHandoff,
  resolveMobileSourceSettingsPostDismissAction,
  shouldReopenMobileSourceSettingsAfterConfirmation,
} from "@/lib/mobileSettingsSheetHandoff";
import {
  makeMobileRuntimeSourceKey,
  normalizeInstalledSource,
  resolveMobileSourcePackageCacheKey,
} from "@/sources/mobileSourceRuntime";
import { defaultMobileSourceSessionCache } from "@/sources/mobileSourceExecutorCache";
import {
  completeMobileSourceLogin,
  completeMobileSourceLogout,
  getMobileSourceLoginCapabilities,
  isMobileSourceLoginCancellation,
  resetMobileSourceRuntimeSettings,
  runMobileSourceSettingsOperation,
  type MobileSourceLoginCapabilities,
  type MobileSourceSettingsOperation,
} from "@/sources/mobileSourceSettingsExecutor";
import {
  clearMobileAidokuSandboxDataForSource,
  commitMobileAidokuSandboxSettings,
} from "@/sources/mobileAidokuSandboxData";
import {
  cacheImportedAixSourcePackage,
  clearCachedSourcePackage,
} from "@/sources/sourcePackageCache";
import {
  MOBILE_CUSTOM_AIDOKU_REGISTRY,
  MOBILE_CUSTOM_AIDOKU_REGISTRY_ID,
  buildImportedAixInstalledSource,
} from "@/sources/mobileSourceImport";
import { clearMobileSourceImageRequestCache } from "@/sources/mobileSourceImages";
import { mobileAuthClient } from "@/sync/mobileAuthClient";
import { mobileSyncConfig } from "@/sync/mobileSyncConfig";

// Shared with the wordmark tracking so both follow the same rendered size.
const ABOUT_ROW_FONT_SIZE = 14;

type SettingsConfirmation =
  | { type: "uninstall-source"; source: InstalledSource; name: string }
  | { type: "clear-cache" }
  | { type: "clear-all-data" }
  | { type: "source-logout"; setting: SourcePackageSetting }
  | { type: "source-button"; setting: SourcePackageSetting };

type SourceSettingsConfirmation = Extract<
  SettingsConfirmation,
  { type: "source-logout" | "source-button" }
>;

/**
 * Only one native `@expo/ui` bottom sheet can be presented at a time, so a
 * quick-action row that lands on another sheet queues its destination here and
 * the quick actions' post-dismiss callback performs it. Same contract Browse
 * follows; see `getMobileSourceQuickActionHandoff`.
 */
type SourceQuickActionDismissAction =
  | { type: "open-settings"; sourceId: string }
  | { type: "confirm-uninstall"; source: InstalledSource };

const readingModes: Array<{
  mode: ReadingModeSetting;
  labelKey: "automatic" | "rtl" | "ltr" | "scroll";
}> = [
  { mode: "auto", labelKey: "automatic" },
  { mode: "rtl", labelKey: "rtl" },
  { mode: "ltr", labelKey: "ltr" },
  { mode: "scrolling", labelKey: "scroll" },
];

function sourceParts(source: InstalledSource): {
  registryId: string;
  sourceId: string;
} {
  return getMobileInstalledSourceRegistryRef(source);
}

function sourceName(source: InstalledSource): string {
  return getMobileInstalledSourceName(source);
}

function sourceSettingsKey(source: InstalledSource): string {
  const { registryId, sourceId } = sourceParts(source);
  return makeMobileSourceKey(registryId, sourceId);
}

function appLanguageModes(
  strings: MobileStrings,
): Array<{ value: AppLanguage; label: string }> {
  return [
    { value: "en", label: strings.settings.languageEnglish },
    { value: "zh", label: strings.settings.languageChinese },
    { value: "ja", label: strings.settings.languageJapanese },
  ];
}

function themeModes(
  strings: MobileStrings,
): Array<{ value: ThemePreference; label: string }> {
  return [
    { value: "system", label: strings.settings.themeSystem },
    { value: "light", label: strings.settings.themeLight },
    { value: "dark", label: strings.settings.themeDark },
  ];
}

function metadataLanguageModes(
  strings: MobileStrings,
): Array<{ value: MetadataLanguagePreference; label: string }> {
  return [
    { value: "auto", label: strings.settings.metadataLanguageAuto },
    ...appLanguageModes(strings),
  ];
}

function languageLabel(language: AppLanguage, strings: MobileStrings): string {
  return (
    appLanguageModes(strings).find((mode) => mode.value === language)?.label ??
    strings.settings.languageEnglish
  );
}

function sourceSubtitle(source: InstalledSource, strings: MobileStrings, appLanguage: AppLanguage): string {
  if (source.registryId === SELF_HOSTED_REGISTRY_ID && source.selfHosted) return selfHostedKindName(source.selfHosted.kind);
  // Design-explore: the language by name and the version, not codes and the registry id.
  if (mobileDesignExploreFlag) {
    return getMobileExploreInstalledSourceSubtitle(
      source,
      (code) => formatMobileLanguageDisplayName(code, appLanguage, { multi: strings.sourceBrowse.multiLanguage }),
      strings.sourceBrowse.multiLanguage,
    );
  }
  return getMobileInstalledSourceSubtitle(source, strings);
}

/**
 * Copy for an installed-source quick-action row, reusing the words Browse's
 * long-press sheet already shows. `update` returns null: naming a version is
 * the whole row, and Settings keeps no pending update to name — it refreshes
 * sources in the background — so that row is dropped rather than mislabelled.
 */
function sourceQuickActionLabel(
  id: MobileSourceQuickActionId,
  strings: MobileStrings,
): string | null {
  switch (id) {
    case "settings":
      return strings.settings.sourceSettingsDefaultTitle;
    case "openInBrowser":
      return strings.browse.openSourceHomepage;
    case "uninstall":
      return strings.common.uninstall;
    case "update":
      return null;
  }
}

function SourceManagementRow({
  source,
  iconUri,
  strings,
  removing,
  toggling,
  disabled,
  onBrowse,
  onQuickActions,
  contextActions,
  onToggleEnabled,
}: {
  source: InstalledSource;
  iconUri: string | null;
  strings: MobileStrings;
  removing: boolean;
  toggling: boolean;
  disabled: boolean;
  onBrowse: () => void;
  onQuickActions: () => void;
  contextActions: QuickAction[];
  onToggleEnabled: (enabled: boolean) => void;
}) {
  const { tokens } = useNemuTheme();
  const { appLanguage } = useMobileLanguageSettings();
  const name = sourceName(source);
  // Tachiyomi records can arrive through cloud sync; this build cannot run
  // them, so the row says so up front instead of failing on tap.
  const unsupported = isMobileUnsupportedInstalledSource(source);
  // The user switched this source off: it keeps its links and settings but is
  // not runnable, so browsing it is closed off here too. The switch and the
  // dimmed content carry that state now — no badge, no substituted subtitle.
  const sourceDisabled = isMobileInstalledSourceDisabled(source);
  const browseDisabled = disabled || unsupported || sourceDisabled;
  const toggleDisabled = disabled || removing || toggling;
  const quickActionsDisabled = disabled || removing;
  // The browse button is only the leading part of the row; the whole row
  // (to the card's edges, clipped by it) takes the selection highlight.
  const rowHighlight = useNemuRowHighlight();

  return (
    <MobileQuickActionMenu actions={contextActions}>
    <View style={[styles.sourceEmbeddedRow, { borderColor: tokens.border }]}>
      {rowHighlight.overlay()}
      <NemuPressable
        accessibilityLabel={
          unsupported
            ? `${name}. ${strings.common.sourceUnsupported}`
            : sourceDisabled
              ? `${name}. ${strings.settings.sourceDisabledBadge}`
              : formatMobileString(strings.settings.browseSource, { name })
        }
        accessibilityRole="button"
        // Never handed React Native's `disabled`: a source that cannot be
        // browsed still answers a long press with its quick actions, and a
        // disabled pressable swallows that gesture. Whether the row can be
        // browsed rides in the label, the dimmed content and the switch, and
        // the tap simply does nothing when it cannot. Haptics are fired here
        // rather than through `hapticFeedback` so the two gestures stay
        // distinguishable and a dead tap stays silent.
        hapticFeedback="none"
        onPressIn={rowHighlight.onPressIn}
        onPressOut={rowHighlight.onPressOut}
        onPress={() => {
          if (browseDisabled) return;
          rowHighlight.onPress();
          void hapticPress();
          onBrowse();
        }}
        onLongPress={mobileNativeQuickMenuAvailable ? undefined : () => {
          if (quickActionsDisabled) return;
          void hapticSelection();
          onQuickActions();
        }}
        pressedScale={1}
        containerStyle={styles.sourceMainContainer}
        style={[
          styles.sourceMain,
          browseDisabled && styles.disabledMain,
          sourceDisabled && styles.disabledSourceMain,
        ]}
      >
        <SourceIcon icon={iconUri} server={source.registryId === SELF_HOSTED_REGISTRY_ID} serverKind={source.selfHosted?.kind} />
        <View style={styles.sourceText}>
          <View style={styles.sourceTitleRow}>
            <NemuText
              numberOfLines={1}
              style={[
                styles.rowTitle,
                styles.sourceTitle,
                { color: tokens.foreground },
              ]}
            >
              {name}
            </NemuText>
            {mobileDesignExploreFlag ? null : (
              <MobileChip
                accessibilityLabel={`v${source.version}`}
                label={`v${source.version}`}
                size="sm"
                variant="static"
              />
            )}
            {unsupported ? (
              <MobileChip
                accessibilityLabel={strings.common.sourceUnsupportedBadge}
                label={strings.common.sourceUnsupportedBadge}
                size="sm"
                variant="static"
              />
            ) : null}
          </View>
          <NemuText
            numberOfLines={1}
            style={[styles.rowSubtitle, { color: tokens.mutedForeground }]}
          >
            {unsupported
              ? strings.common.sourceUnsupportedTachiyomiDescription
              : sourceSubtitle(source, strings, appLanguage)}
          </NemuText>
        </View>
      </NemuPressable>
      <View style={styles.sourceActions}>
        <NemuButton
          accessibilityLabel={formatMobileString(
            strings.settings.sourceActions,
            { name },
          )}
          disabled={quickActionsDisabled}
          hapticFeedback={quickActionsDisabled ? "none" : "press"}
          icon="ellipsis-horizontal"
          // The uninstall spinner used to live on the trash button; with that
          // button gone the overflow control carries the row's busy state.
          loading={removing}
          onPress={onQuickActions}
          size="icon-sm"
          // Design-explore: a bare glyph beside the switch, not a second boxed control.
          variant={mobileDesignExploreFlag ? "ghost" : "secondary"}
        />
        {unsupported ? null : (
          <NemuNativeSwitch
            accessibilityLabel={formatMobileString(
              strings.settings.toggleSourceEnabled,
              { name },
            )}
            disabled={toggleDisabled}
            value={!sourceDisabled}
            onValueChange={(nextValue) => {
              if (
                !canRunMobileSwitchSelectionFeedback({
                  checked: !sourceDisabled,
                  disabled: toggleDisabled,
                  nextChecked: nextValue,
                })
              ) {
                return;
              }
              void hapticSelection();
              onToggleEnabled(nextValue);
            }}
          />
        )}
      </View>
    </View>
    </MobileQuickActionMenu>
  );
}

function MobileReaderPluginSettingsSheet({
  plugin: storedPlugin,
  strings,
  visible,
  disabled,
  loading,
  error,
  retryDisabled,
  retrying,
  onClose,
  onRetry,
  onReset,
  onChange,
}: {
  plugin: MobileReaderPluginState;
  strings: MobileStrings;
  visible: boolean;
  disabled: boolean;
  loading: boolean;
  error: string | null;
  retryDisabled: boolean;
  retrying: boolean;
  onClose: () => void;
  onRetry: () => void;
  onReset: () => void;
  onChange: (
    key: string,
    value: unknown,
    setting: SourcePackageSetting,
  ) => void;
}) {
  const plugin = useMobileReaderPluginSignedInState(storedPlugin, strings);
  const { fontScale, height, width } = useWindowDimensions();
  const sheetLayout = getMobileSettingsSheetLayout({
    fontScale,
    height,
    rowCount:
      countVisibleSourceSettings(plugin.settings, plugin.values) +
      // The on-device dictionary line under Recognition Engine.
      (plugin.id === "japanese-learning" ? 1 : 0),
    width,
  });
  // Multi-select and string-list settings open their dedicated sheets through
  // the shared dismiss-then-present handoff (this sheet has no login rows).
  const transientSheets = useMobileSourceSettingsTransientSheets({
    visible,
    disabled,
    values: plugin.values,
    strings,
    onChange,
    onClose,
  });

  return (
    <>
      <MobileNativeSheetScaffold
        {...transientSheets.settingsSheetProps}
        scroll={sheetLayout.scroll}
        snapPoints={sheetLayout.snapPoint ? [sheetLayout.snapPoint] : undefined}
        testID={`ReaderPluginSettingsSheet:${plugin.id}`}
      >
        {/*
          The plugin mark belongs to the title, not to the sheet chrome: a
          leading header slot leaves the icon stranded in the top-left corner
          while the title stays optically centered. Compose both into one
          centered row and center the description under it. The same page
          (header + card) is the reader's Plugins sheet's plugin page.
        */}
        <MobileReaderPluginSettingsHeader plugin={plugin} />
        <MobileReaderPluginSettingsCard
          plugin={plugin}
          strings={strings}
          disabled={disabled}
          loading={loading}
          error={error}
          retryDisabled={retryDisabled}
          retrying={retrying}
          onRetry={onRetry}
          onReset={onReset}
          onChange={onChange}
          cardProps={transientSheets.cardProps}
        />
      </MobileNativeSheetScaffold>
      {transientSheets.renderTransientSheet()}
    </>
  );
}

function ClearCloudDataOption({
  checked,
  disabled,
  strings,
  onToggle,
}: {
  checked: boolean;
  disabled: boolean;
  strings: MobileStrings;
  onToggle: () => void;
}) {
  const { tokens } = useNemuTheme();
  const { data: cloudSession } = mobileAuthClient.useSession();
  if (!cloudSession?.user) return null;

  return (
    <NemuPressable
      accessibilityLabel={strings.settings.clearCloudData}
      accessibilityRole="checkbox"
      accessibilityState={{
        checked,
        disabled,
      }}
      disabled={disabled}
      hapticFeedback="selection"
      onPress={onToggle}
      pressedScale={0.985}
      style={[
        styles.cloudClearOption,
        nemuSheetMetrics.twoLineRowLayout,
        {
          backgroundColor: checked
            ? nemuColorWithAlpha(tokens.danger, 0.07)
            : tokens.muted,
          borderColor: checked ? tokens.danger : tokens.border,
          opacity: disabled ? 0.72 : 1,
        },
      ]}
    >
      <MobileSheetSelectionIndicator
        kind="checkbox"
        checked={checked}
        color={tokens.danger}
        iosStyle={styles.cloudClearCheck}
      />
      <View style={styles.cloudClearCopy}>
        <NemuText
          density="compact"
          style={[
            styles.cloudClearTitle,
            nemuSheetMetrics.twoLineRowTitle,
            { color: tokens.foreground },
          ]}
        >
          {strings.settings.clearCloudData}
        </NemuText>
        <NemuText
          density="compact"
          style={[
            styles.cloudClearDescription,
            nemuSheetMetrics.twoLineRowSupporting,
            { color: tokens.mutedForeground },
          ]}
        >
          {strings.settings.clearCloudDataDescription}
        </NemuText>
      </View>
    </NemuPressable>
  );
}

type SettingsSegmentedOption<Value extends string> = {
  value: Value;
  label: string;
};

function useScreenReaderEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((nextEnabled) => {
      if (mounted) setEnabled(nextEnabled);
    });
    const subscription = AccessibilityInfo.addEventListener(
      "screenReaderChanged",
      setEnabled,
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return enabled;
}

/**
 * `account`: the Account page (its own `settings/account` route), opened
 * from the Cloud sync card; a detail-column section in the split.
 */
export type SettingsSectionId = "reader" | "sources" | "directories" | "appearance" | "data" | "account";

function settingsSectionHref(
  section: SettingsSectionId,
  params: Record<string, string> = {},
): Href {
  if (section === "account") return { pathname: "/(tabs)/settings/account", params };
  return {
    pathname: "/(tabs)/settings/[section]",
    params: { ...params, section },
  };
}

/**
 * The heading inside a settings card: icon, title, one line of description.
 * Design-explore: a heading that only repeats the page's own title (the
 * "Reader" card on the Reader page) loses the title and icon and keeps its
 * description as a caption (its action stays beside it); other headings take
 * the Settings list's bare outline glyph. Without the flag, the original layout.
 */
function SettingsGroupHeader({
  icon,
  title,
  description,
  pageTitle,
  trailing,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  /** Omitted for a card whose rows explain themselves (Privacy, like the Agent card). */
  description?: string;
  pageTitle?: string;
  trailing?: ReactNode;
}) {
  const { tokens } = useNemuTheme();
  if (!mobileDesignExploreFlag) {
    return (
      <View style={styles.readerHeader}>
        <View style={styles.iconFrame}>
          <Ionicons name={icon} size={20} color={tokens.primary} />
        </View>
        <View style={styles.rowText}>
          <NemuText style={[styles.rowTitle, { color: tokens.foreground }]}>{title}</NemuText>
          {description ? (
            <NemuText style={[styles.rowSubtitle, { color: tokens.mutedForeground }]}>{description}</NemuText>
          ) : null}
        </View>
        {trailing}
      </View>
    );
  }
  if (isMobileSettingsHeadingRepeat(title, pageTitle)) {
    return (
      <View style={styles.readerHeader}>
        <NemuText style={[styles.rowText, styles.exploreCaption, { color: tokens.mutedForeground }]}>
          {description}
        </NemuText>
        {trailing}
      </View>
    );
  }
  return (
    <View style={styles.readerHeader}>
      <View style={styles.exploreHeaderGlyph}>
        <ExploreSettingsGlyph name={icon} />
      </View>
      <View style={styles.rowText}>
        <NemuText accessibilityRole="header" style={[styles.rowTitle, { color: tokens.foreground }]}>
          {title}
        </NemuText>
        {description ? (
          <NemuText style={[styles.rowSubtitle, { color: tokens.mutedForeground }]}>{description}</NemuText>
        ) : null}
      </View>
      {trailing}
    </View>
  );
}

function SettingsSurface({
  children,
  contentStyle,
  style,
}: {
  children: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
}) {
  const { tokens } = useNemuTheme();

  return (
    <View
      style={[
        styles.settingsSurface,
        { backgroundColor: tokens.card, borderColor: tokens.cardBorder },
        style,
        mobileDesignExploreFlag ? styles.exploreSurface : null,
      ]}
    >
      <View style={contentStyle}>{children}</View>
    </View>
  );
}

function PressableSettingsSurface({
  accessibilityLabel,
  accessibilityState,
  children,
  contentStyle,
  disabled,
  hapticFeedback = "press",
  onPress,
  pressedScale,
  style,
}: {
  accessibilityLabel: string;
  accessibilityState?: { selected?: boolean };
  children: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  disabled?: boolean;
  hapticFeedback?:
    | "press"
    | "selection"
    | "confirm"
    | "warning"
    | "error"
    | "none";
  onPress: () => void;
  pressedScale?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { tokens } = useNemuTheme();

  return (
    <NemuPressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ ...accessibilityState, disabled }}
      disabled={disabled}
      hapticFeedback={hapticFeedback}
      onPress={onPress}
      // Native row selection: a fill in the card's own rounded shape on
      // touch-down, faded out on release — not a shrinking card.
      pressHighlight
      pressedScale={pressedScale}
      style={[
        styles.settingsSurface,
        { backgroundColor: tokens.card, borderColor: tokens.cardBorder },
        style,
        mobileDesignExploreFlag ? styles.exploreSurface : null,
      ]}
    >
      <View style={contentStyle}>{children}</View>
    </NemuPressable>
  );
}

function SettingsSegmentedPicker<Value extends string>({
  accessibilityLabel,
  disabled,
  interactionLocked = false,
  options,
  value,
  onSelect,
}: {
  accessibilityLabel: string;
  disabled: boolean;
  interactionLocked?: boolean;
  options: Array<SettingsSegmentedOption<Value>>;
  value: Value;
  onSelect: (value: Value) => void;
}) {
  const { scheme, tokens } = useNemuTheme();
  const screenReaderEnabled = useScreenReaderEnabled();
  const interactionBlocked = disabled || interactionLocked;
  const [optimisticValue, setOptimisticValue] = useState<Value | null>(null);
  const displayedValue = optimisticValue ?? value;
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === displayedValue),
  );
  const selectValue = (nextValue: Value) => {
    if (interactionBlocked || nextValue === displayedValue) return;
    // Preserve the native control's new selection while the async settings
    // mutation catches up. Otherwise an intermediate render can briefly feed
    // the old controlled value back into SwiftUI and make the thumb flash.
    setOptimisticValue(nextValue);
    requestAnimationFrame(() => {
      setOptimisticValue((current) =>
        current === nextValue ? null : current,
      );
    });
    void hapticSelection();
    onSelect(nextValue);
  };

  if (Platform.OS === "ios") {
    return (
      <View style={styles.nativeSegmentedIOSContainer}>
        <SwiftHost
          colorScheme={scheme}
          matchContents={{ horizontal: false, vertical: true }}
          style={styles.nativeSegmentedHost}
        >
          <SwiftPicker
            label={accessibilityLabel}
            modifiers={[
              swiftAccessibilityHidden(),
              pickerStyle("segmented"),
              tint(tokens.primary),
              ...(disabled ? [swiftDisabled(true)] : []),
            ]}
            selection={displayedValue}
            onSelectionChange={(nextValue) => {
              const nextOption = options.find(
                (option) => option.value === nextValue,
              );
              if (!nextOption) return;
              selectValue(nextOption.value);
            }}
          >
            {options.map((option) => (
              <SwiftText key={option.value} modifiers={[tag(option.value)]}>
                {option.label}
              </SwiftText>
            ))}
          </SwiftPicker>
        </SwiftHost>
        <View
          // Let the SwiftUI picker own ordinary touches so UISegmentedControl
          // can run its native selection transition. VoiceOver still receives
          // the individually-labelled React Native tabs used by this overlay.
          // While the current value is being persisted, the overlay also
          // blocks repeat taps without visually disabling and redrawing the
          // native picker midway through its selection animation.
          pointerEvents={
            screenReaderEnabled || interactionLocked ? "auto" : "none"
          }
          style={styles.nativeSegmentedAccessibilityOverlay}
        >
          {options.map((option) => (
            <NemuPressable
              key={option.value}
              accessibilityLabel={option.label}
              accessibilityRole="tab"
              accessibilityState={{
                disabled: interactionBlocked,
                selected: option.value === displayedValue,
              }}
              containerStyle={styles.nativeSegmentedAccessibilityOption}
              disabled={interactionBlocked}
              hapticFeedback="none"
              hitSlop={0}
              pressedScale={1}
              style={styles.nativeSegmentedAccessibilityOption}
              onPress={() => selectValue(option.value)}
            >
              <View />
            </NemuPressable>
          ))}
        </View>
      </View>
    );
  }

  if (Platform.OS === "android") {
    return (
      <ComposeHost
        colorScheme={scheme}
        matchContents={{ vertical: true }}
        style={styles.nativeSegmented}
      >
        <SingleChoiceSegmentedButtonRow>
          {options.map((option) => (
            <SegmentedButton
              key={option.value}
              selected={option.value === displayedValue}
              enabled={!interactionBlocked}
              onClick={() => selectValue(option.value)}
              colors={{
                activeContainerColor: tokens.primary,
                activeContentColor: tokens.primaryForeground,
                inactiveContainerColor: tokens.card,
                inactiveContentColor: tokens.foreground,
              }}
            >
              <SegmentedButton.Label>
                <ComposeText>{option.label}</ComposeText>
              </SegmentedButton.Label>
            </SegmentedButton>
          ))}
        </SingleChoiceSegmentedButtonRow>
      </ComposeHost>
    );
  }

  return (
    <SegmentedControl
      appearance={scheme}
      enabled={!interactionBlocked}
      selectedIndex={selectedIndex}
      style={styles.nativeSegmented}
      testID={accessibilityLabel}
      tintColor={tokens.primary}
      values={options.map((option) => option.label)}
      onChange={({ nativeEvent }) => {
        const nextOption = options[nativeEvent.selectedSegmentIndex];
        if (!nextOption) return;
        selectValue(nextOption.value);
      }}
    />
  );
}

function SettingsMenuRow({
  icon,
  title,
  subtitle,
  disabled,
  selected = false,
  navigates = true,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  disabled?: boolean;
  /** Split view: this section is the one shown in the trailing pane. */
  selected?: boolean;
  /** Pushes a page (chevron); false in the split view's section list. */
  navigates?: boolean;
  onPress: () => void;
}) {
  const { tokens } = useNemuTheme();
  // Selected rows sit on the primary colour with primary-foreground content.
  const titleColor = selected ? tokens.primaryForeground : tokens.foreground;
  const detailColor = selected
    ? nemuColorWithAlpha(tokens.primaryForeground, 0.82)
    : tokens.mutedForeground;

  return (
    <PressableSettingsSurface
      accessibilityLabel={title}
      accessibilityState={navigates ? undefined : { selected }}
      disabled={disabled}
      hapticFeedback={navigates ? "press" : "selection"}
      onPress={onPress}
      style={[
        styles.menuRowShell,
        selected
          ? { backgroundColor: tokens.primary, borderColor: tokens.primary }
          : null,
      ]}
      contentStyle={styles.menuRowContent}
    >
      <View style={styles.menuRow}>
        <View style={styles.menuIcon}>
          <Ionicons
            name={icon}
            size={19}
            color={selected ? tokens.primaryForeground : tokens.primary}
          />
        </View>
        <View style={styles.menuText}>
          <NemuText
            maxFontSizeMultiplier={nemuMaxFontSizeMultiplier}
            style={[styles.menuTitle, { color: titleColor }]}
          >
            {title}
          </NemuText>
          <NemuText
            maxFontSizeMultiplier={nemuMaxFontSizeMultiplier}
            numberOfLines={2}
            style={[styles.menuSubtitle, { color: detailColor }]}
          >
            {subtitle}
          </NemuText>
        </View>
        {navigates ? (
          <Ionicons
            name="chevron-forward-outline"
            size={18}
            color={tokens.mutedForeground}
          />
        ) : null}
      </View>
    </PressableSettingsSurface>
  );
}

/**
 * Same geometry as `DataActionRow`: a bordered row with the copy on the left
 * and the trailing control on the right, no leading icon frame.
 */
function FeedbackSettingRow({
  title,
  subtitle,
  value,
  onToggle,
  first = false,
  last = false,
  underHeading = false,
}: {
  title: string;
  subtitle: string;
  first?: boolean;
  last?: boolean;
  /**
   * The row sits under a card heading with a glyph: it bleeds to the card's
   * trailing edge (`exploreSwitchRows`), and at the card's top and bottom the
   * card's own gap and padding space it, as the Agent card's status row.
   */
  underHeading?: boolean;
  value: boolean;
  onToggle: (nextValue: boolean) => void;
}) {
  const { tokens } = useNemuTheme();

  return (
    // The hairline needs the theme's colour: unset, React Native paints it
    // black (a hard black box on the light theme).
    <View
      style={[
        styles.dataAction,
        { borderColor: tokens.border },
        // Design-explore: rows of the card, not cards inside it.
        mobileDesignExploreFlag ? [
          styles.exploreInnerRow,
          underHeading ? styles.exploreSwitchRow : null,
          first ? styles.exploreInnerRowFirst : null,
          underHeading && first ? styles.exploreSwitchRowFirst : null,
          underHeading && last ? styles.exploreSwitchRowLast : null,
        ] : null,
      ]}
    >
      <View style={styles.dataActionText}>
        <NemuText style={[styles.settingTitle, { color: tokens.foreground }]}>
          {title}
        </NemuText>
        <NemuText
          style={[styles.settingSubtitle, { color: tokens.mutedForeground }]}
        >
          {subtitle}
        </NemuText>
      </View>
      <NemuNativeSwitch
        accessibilityLabel={title}
        value={value}
        onValueChange={(nextValue) => {
          void hapticSelection();
          onToggle(nextValue);
        }}
      />
    </View>
  );
}

function sourceDirectoryHost(directory: SourceDirectory): string {
  try {
    const url = new URL(directory.indexUrl);
    return `${url.host}${url.pathname.replace(/\/(index(\.min)?\.json)$/i, "").replace(/\/+$/, "")}`;
  } catch {
    return directory.indexUrl;
  }
}

function SourceDirectoryRow({
  directory,
  strings,
  disabled,
  first,
  onToggle,
  onRemove,
  onOpen,
  onEdit,
}: {
  directory: SourceDirectory;
  strings: MobileStrings;
  disabled: boolean;
  first: boolean;
  onToggle: (enabled: boolean) => void;
  onRemove: () => void;
  onOpen: () => void;
  onEdit: () => void;
}) {
  const { tokens } = useNemuTheme();
  const rowHighlight = useNemuRowHighlight();
  // The built-in directory's name comes from the strings, not the registry JSON.
  const displayName =
    directory.id === NEMU_RECOMMENDED_REGISTRY_ID
      ? strings.settings.nemuRecommendedDirectoryName
      : directory.name;
  const actions: QuickAction[] = directory.builtIn
    ? []
    : [
        {
          id: "edit-url",
          label: strings.settings.editSourceDirectoryUrl,
          icon: "pencil-outline",
          onPress: onEdit,
        },
        {
          id: "remove",
          label: strings.settings.removeSourceDirectory,
          icon: "trash-outline",
          destructive: true,
          onPress: onRemove,
        },
      ];
  return (
    <MobileQuickActionMenu actions={actions}>
      <View
        style={[
          styles.dataAction,
          styles.directoryRow,
          { borderColor: tokens.border },
          mobileDesignExploreFlag ? [styles.groupRowBleed, styles.exploreDirectoryRow] : null,
        ]}
      >
        {/* The whole row takes the highlight; the switch stays outside the
            pressable, so flipping it neither lights the row nor opens it. */}
        {rowHighlight.overlay()}
        {mobileDesignExploreFlag && !first ? (
          <View style={[styles.groupRowHairline, { backgroundColor: tokens.border }]} />
        ) : null}
        <NemuPressable
          accessibilityLabel={displayName}
          accessibilityHint={directory.builtIn ? strings.settings.sourceDirectoryBuiltIn : undefined}
          accessibilityRole="button"
          disabled={disabled}
          onPressIn={rowHighlight.onPressIn}
          onPressOut={rowHighlight.onPressOut}
          onPress={() => {
            rowHighlight.onPress();
            onOpen();
          }}
          hapticFeedback="none"
          pressedScale={1}
          // User-added directories expose Edit URL and Remove on long press.
          onLongPress={
            directory.builtIn || mobileNativeQuickMenuAvailable || disabled
              ? undefined
              : () => {
                  void hapticSelection();
                  Alert.alert(displayName, undefined, [
                    { text: strings.common.cancel, style: "cancel" },
                    { text: strings.settings.editSourceDirectoryUrl, onPress: onEdit },
                    { text: strings.settings.removeSourceDirectory, style: "destructive", onPress: onRemove },
                  ]);
                }
          }
          containerStyle={styles.directoryRowMainContainer}
          style={[
            styles.directoryRowMain,
            mobileDesignExploreFlag ? styles.exploreDirectoryRowMain : null,
          ]}
        >
          <NemuText style={[styles.settingTitle, { color: tokens.foreground }]}>
            {displayName}
          </NemuText>
          <NemuText numberOfLines={1} style={[styles.settingSubtitle, { color: tokens.mutedForeground }]}>
            {directory.builtIn ? strings.settings.sourceDirectoryBuiltIn : sourceDirectoryHost(directory)}
          </NemuText>
        </NemuPressable>
        <NemuNativeSwitch
          accessibilityLabel={formatMobileString(strings.settings.toggleSourceDirectoryEnabled, {
            name: displayName,
          })}
          disabled={disabled}
          value={directory.enabled}
          onValueChange={(next) => {
            void hapticSelection();
            onToggle(next);
          }}
        />
      </View>
    </MobileQuickActionMenu>
  );
}


/**
 * Settings > Source directories: one grouped card of directories (name,
 * where it lives, a switch), the toolbar + that pushes Add Source Directory,
 * and a footer saying what removing one keeps. Editing a user directory's URL
 * asks in a one-field prompt.
 */
function SourceDirectoriesSection({ strings, catalog, barItems }: {
  strings: MobileStrings;
  catalog: ReturnType<typeof useAvailableSources>;
  barItems: boolean;
}) {
  const { tokens } = useNemuTheme();
  const { tokens: sheetTokens } = useMobileNativeSheetTheme();
  const toast = useMobileToast();
  const manager = useMobileSourceDirectories();
  const [selectedDirectory, setSelectedDirectory] = useState<SourceDirectory | null>(null);
  const [directoryVisible, setDirectoryVisible] = useState(false);
  const [editingDirectory, setEditingDirectory] = useState<SourceDirectory | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  // Mounted while up and on its way down, so each opening starts empty.
  const [addSheet, setAddSheet] = useState<"open" | "closing" | null>(null);
  const [busy, setBusy] = useState(false);
  // A prompt left open must not outlive the page: close it on blur/unmount.
  useFocusEffect(
    useCallback(() => () => {
      setPromptOpen(false);
      setDirectoryVisible(false);
      setAddSheet((current) => (current ? "closing" : current));
    }, []),
  );

  const showError = (error: unknown) => {
    const key =
      error instanceof MobileSourceDirectoryError
        ? SOURCE_DIRECTORY_ERROR_KEYS[error.code]
        : "sourceDirectoryErrorUnreachable";
    toast.show({ id: "source-directory-error", tone: "danger", title: strings.settings[key] });
  };
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      await hapticConfirm();
    } catch (error) {
      showError(error);
      await hapticError();
    } finally {
      setBusy(false);
    }
  };
  const confirmRemove = (directory: SourceDirectory) => {
    Alert.alert(
      formatMobileString(strings.settings.removeSourceDirectoryTitle, { name: directory.name }),
      strings.settings.removeSourceDirectoryMessage,
      [
        { text: strings.common.cancel, style: "cancel" },
        {
          text: strings.settings.removeSourceDirectory,
          style: "destructive",
          onPress: () => void run(() => manager.removeDirectory(directory.id)),
        },
      ],
    );
  };

  return (
    <View style={styles.experimentalPage}>
      {mobileSourceDirectoryPromptAvailable && barItems ? (
        <Stack.Toolbar placement="right">
          {renderNemuNativeToolbarButtons([
            {
              icon: "plus",
              label: strings.settings.addSourceDirectory,
              disabled: busy,
              // Adding is its own sheet (where lists come from, paste, errors
              // kept on the sheet); editing a URL stays the one-field prompt.
              onPress: () => setAddSheet("open"),
            },
          ])}
        </Stack.Toolbar>
      ) : null}
      <SettingsSurface style={styles.rowShell} contentStyle={styles.directoryRows}>
        {manager.directories.map((directory, index) => (
          <SourceDirectoryRow
            key={directory.id}
            directory={directory}
            strings={strings}
            disabled={busy}
            first={index === 0}
            onToggle={(enabled) => void run(() => manager.setDirectoryEnabled(directory.id, enabled))}
            onRemove={() => confirmRemove(directory)}
            onEdit={() => { setEditingDirectory(directory); setPromptOpen(true); }}
            onOpen={() => {
              setSelectedDirectory(directory);
              setDirectoryVisible(true);
            }}
          />
        ))}
      </SettingsSurface>
      <NemuText style={[styles.experimentalFooter, { color: tokens.mutedForeground }]}>
        {strings.settings.sourceDirectoriesFooter}
      </NemuText>
      <MobileNativeSheetScaffold
        visible={directoryVisible}
        onClose={() => setDirectoryVisible(false)}
        onDismiss={() => setSelectedDirectory(null)}
        title={selectedDirectory?.id === NEMU_RECOMMENDED_REGISTRY_ID
          ? strings.settings.nemuRecommendedDirectoryName : selectedDirectory?.name}
        dismissLabel={strings.common.close}
        snapPoints={["70%"]}
        fillContent
        // The list runs to the sheet's bottom edge and ends with the end spacer.
        softBottomEdge
      >
        <NemuSheetScrollEdge>
          {(edge) => (
            <FlatList
              {...edge}
              data={selectedDirectory?.enabled ? catalog.data.filter((source) => source.registryId === selectedDirectory.id) : []}
              keyExtractor={(source) => source.id}
              ListHeaderComponent={
                <View style={styles.directoryHeading}>
                  <NemuText selectable style={[styles.settingSubtitle, { color: sheetTokens.mutedForeground }]}>
                    {selectedDirectory?.indexUrl}
                  </NemuText>
                  <NemuText style={[styles.settingSubtitle, { color: sheetTokens.mutedForeground }]}>
                    {strings.settings.sourceDirectoryContentsHint}
                  </NemuText>
                </View>
              }
              ListEmptyComponent={
                catalog.loading ? <ActivityIndicator color={sheetTokens.primary} /> : (
                  <NemuText style={{ color: sheetTokens.mutedForeground }}>
                    {selectedDirectory?.enabled
                      ? catalog.error ? strings.settings.sourceDirectoryErrorUnreachable : strings.browse.noSources
                      : strings.settings.sourceDirectoryDisabledHint}
                  </NemuText>
                )
              }
              ListFooterComponent={<MobileNativeSheetEndSpacer />}
              renderItem={({ item }) => (
                <View style={[styles.directorySource, { borderColor: sheetTokens.border }]}>
                  <NemuText style={[styles.directorySourceName, { color: sheetTokens.foreground }]}>{item.name}</NemuText>
                  <NemuText style={[styles.settingSubtitle, { color: sheetTokens.mutedForeground }]}>v{item.version}</NemuText>
                </View>
              )}
            />
          )}
        </NemuSheetScrollEdge>
      </MobileNativeSheetScaffold>
      {addSheet ? (
        <MobileAddSourceDirectorySheet
          visible={addSheet === "open"}
          onClose={() => setAddSheet("closing")}
          onDismiss={() => setAddSheet(null)}
        />
      ) : null}
      <MobileSourceDirectoryPrompt
        visible={promptOpen}
        initialUrl={editingDirectory?.indexUrl}
        strings={strings}
        onClose={() => setPromptOpen(false)}
        onSubmit={(url) => {
          setPromptOpen(false);
          if (!editingDirectory) return;
          void run(async () => {
            // The new address is checked over the network first (up to the
            // request timeout on a slow host); say so while it is.
            toast.show({
              id: "source-directory-edit",
              tone: "info",
              loading: true,
              duration: "sticky",
              title: strings.settings.checkingSourceDirectory,
            });
            try {
              await manager.updateDirectoryUrl(editingDirectory.id, url);
            } finally {
              toast.dismiss("source-directory-edit");
            }
          });
        }}
      />
    </View>
  );
}

/**
 * Sources page: where sources come from (directories) and whether installed
 * ones update themselves. Refreshing a directory never installs anything.
 */
/** Data: the row that opens Settings > Downloads, with what the downloads take up. */
function DownloadsSettingsRow({ strings, disabled }: { strings: MobileStrings; disabled: boolean }) {
  const downloads = useMobileDownloadState();
  const size = formatMobileDownloadBytes(getMobileDownloadedBytes(downloads), strings);
  const open = () => router.push("/(tabs)/settings/downloads");
  return mobileDesignExploreFlag ? (
    <ExploreSettingsGroup
      rows={[{
        key: "downloads",
        icon: "arrow-down-circle-outline",
        title: strings.downloads.title,
        accessibilityLabel: strings.downloads.title,
        accessibilityHint: strings.downloads.localOnlyFooter,
        detail: size,
        disabled,
        onPress: open,
      }]}
    />
  ) : (
    <SettingsMenuRow
      icon="arrow-down-circle-outline"
      title={strings.downloads.title}
      subtitle={size}
      disabled={disabled}
      onPress={open}
    />
  );
}

function SourceUpdatesGroup({
  strings,
  disabled,
  pendingCount,
  updating,
  onUpdateNow,
  onOpenDirectories,
}: {
  strings: MobileStrings;
  disabled: boolean;
  pendingCount: number;
  updating: boolean;
  onUpdateNow: () => void;
  onOpenDirectories: () => void;
}) {
  const { tokens } = useNemuTheme();
  const manager = useMobileSourceDirectories();
  return (
    <>
      {mobileDesignExploreFlag ? (
        // Design-explore: a navigation row like the section list's, its
        // description read by VoiceOver.
        <ExploreSettingsGroup
          rows={[{
            key: "directories",
            icon: "albums-outline",
            title: strings.settings.sourceDirectories,
            accessibilityLabel: strings.settings.sourceDirectories,
            accessibilityHint: strings.settings.sourceDirectoriesHint,
            disabled,
            onPress: onOpenDirectories,
          }]}
        />
      ) : (
        <SettingsMenuRow
          icon="albums-outline"
          title={strings.settings.sourceDirectories}
          subtitle={strings.settings.sourceDirectoriesHint}
          disabled={disabled}
          onPress={onOpenDirectories}
        />
      )}
      <SettingsSurface style={styles.rowShell} contentStyle={styles.directoryRows}>
        <FeedbackSettingRow
          first
          title={strings.settings.autoUpdateSources}
          subtitle={strings.settings.autoUpdateSourcesFooter}
          value={manager.autoUpdateSources}
          onToggle={(next) => void manager.setAutoUpdateSources(next)}
        />
        <NemuPressable
          accessibilityRole="button"
          accessibilityState={{ disabled: disabled || updating, busy: updating }}
          disabled={disabled || updating}
          onPress={onUpdateNow}
          pressHighlight
          containerStyle={styles.groupRowBleed}
          style={styles.settingsActionRow}
        >
          <View style={[styles.groupRowHairline, { backgroundColor: tokens.border }]} />
          <NemuText
            style={[
              styles.settingsActionLabel,
              // Design-explore: the type of the action rows above
              // (`ExploreSettingsActionGroup`).
              mobileDesignExploreFlag ? styles.exploreActionLabel : null,
              { color: tokens.primary },
            ]}
          >
            {pendingCount > 0 ? strings.settings.updateSourcesNow : strings.settings.checkSourceUpdates}
          </NemuText>
          {updating ? <ActivityIndicator color={tokens.mutedForeground} /> : pendingCount > 0 ? (
            <NemuText style={{ color: tokens.mutedForeground }}>
              {formatMobileString(strings.settings.updateSourcesCount, { count: pendingCount })}
            </NemuText>
          ) : null}
        </NemuPressable>
      </SettingsSurface>
    </>
  );
}

/**
 * Haptics and the chapter-completion cue used to float as two unparented rows
 * on the settings landing page. They now live inside the reader section under
 * a titled card so every landing row belongs to a group, and the rows reuse
 * the data-management row geometry so both sections read the same.
 */
function MobileFeedbackSettingsCard() {
  const strings = getMobileStrings(useMobileLanguageSettings().appLanguage);
  const { hapticsFeedbackEnabled, setHapticsFeedbackEnabled } = useMobileFeedbackSettings();

  return (
    <SettingsSurface
      style={styles.rowShell}
      contentStyle={styles.dataManagementCard}
    >
      <SettingsGroupHeader
        icon="sparkles-outline"
        title={strings.settings.feedbackSection}
        description={strings.settings.feedbackSectionDescription}
      />
      <View
        style={[styles.dataActions, mobileDesignExploreFlag ? [styles.exploreInnerRows, styles.exploreSwitchRows] : null]}
        testID="FeedbackSettingsCard"
      >
        <FeedbackSettingRow
          first
          last
          underHeading
          title={strings.feedback.hapticsFeedback}
          subtitle={strings.feedback.hapticsFeedbackHint}
          value={hapticsFeedbackEnabled}
          onToggle={(nextValue) => {
            void setHapticsFeedbackEnabled(nextValue);
          }}
        />
      </View>
    </SettingsSurface>
  );
}

/** Library display: blur covers from explicit sources (per-title choices live in the long-press menu). */
function MobileLibrarySettingsCard() {
  const strings = getMobileStrings(useMobileLanguageSettings().appLanguage);
  const { blurNsfwCovers, setBlurNsfwCovers } = useMobileLibraryCoverBlur();

  return (
    <SettingsSurface
      style={styles.rowShell}
      contentStyle={styles.dataManagementCard}
    >
      <SettingsGroupHeader
        icon="library-outline"
        title={strings.nav.library}
      />
      <View
        style={[styles.dataActions, mobileDesignExploreFlag ? [styles.exploreInnerRows, styles.exploreSwitchRows] : null]}
        testID="LibrarySettingsCard"
      >
        <FeedbackSettingRow
          first
          last
          underHeading
          title={strings.settings.blurExplicitCovers}
          subtitle={strings.settings.blurExplicitCoversHint}
          value={blurNsfwCovers}
          onToggle={(nextValue) => {
            void setBlurNsfwCovers(nextValue).catch(() => undefined);
          }}
        />
      </View>
    </SettingsSurface>
  );
}

/**
 * Privacy choices for this device: today only "Share crash reports" (Sentry,
 * on by default, scrubbed; see `mobileCrashReporting`). Device-local, not
 * synced, and kept by "Clear all data".
 */
function MobilePrivacySettingsCard() {
  const strings = getMobileStrings(useMobileLanguageSettings().appLanguage);
  const crashReportsEnabled = useMobileCrashReportsEnabled();

  return (
    <SettingsSurface
      style={styles.rowShell}
      contentStyle={styles.dataManagementCard}
    >
      <SettingsGroupHeader
        icon="hand-left-outline"
        title={strings.settings.privacySection}
      />
      <View
        style={[styles.dataActions, mobileDesignExploreFlag ? [styles.exploreInnerRows, styles.exploreSwitchRows] : null]}
        testID="PrivacySettingsCard"
      >
        <FeedbackSettingRow
          first
          last
          underHeading
          title={strings.settings.shareCrashReports}
          subtitle={strings.settings.shareCrashReportsHint}
          value={crashReportsEnabled}
          onToggle={setMobileCrashReportsEnabled}
        />
      </View>
    </SettingsSurface>
  );
}

function SegmentedSetting<Value extends string>({
  title,
  subtitle,
  options,
  value,
  onSelect,
  disabled = false,
  interactionLocked = false,
}: {
  title: string;
  subtitle: string;
  options: Array<{ value: Value; label: string }>;
  value: Value;
  onSelect: (value: Value) => void;
  disabled?: boolean;
  interactionLocked?: boolean;
}) {
  const { tokens } = useNemuTheme();

  return (
    <View style={styles.settingBlock}>
      <View style={styles.settingCopy}>
        <NemuText style={[styles.settingTitle, { color: tokens.foreground }]}>
          {title}
        </NemuText>
        <NemuText
          style={[styles.settingSubtitle, { color: tokens.mutedForeground }]}
        >
          {subtitle}
        </NemuText>
      </View>
      <View style={styles.nativeSegmentedShell}>
        <SettingsSegmentedPicker
          accessibilityLabel={title}
          disabled={disabled}
          interactionLocked={interactionLocked}
          options={options}
          value={value}
          onSelect={onSelect}
        />
      </View>
    </View>
  );
}

function DataActionRow({
  icon,
  title,
  subtitle,
  actionLabel,
  busy,
  disabled,
  destructive,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  actionLabel: string;
  busy: boolean;
  disabled: boolean;
  destructive?: boolean;
  onPress: () => void;
}) {
  const { tokens } = useNemuTheme();

  return (
    <View style={styles.dataResetAction}>
      <View style={styles.dataActionText}>
        <NemuText style={[styles.settingTitle, { color: tokens.foreground }]}>
          {title}
        </NemuText>
        <NemuText
          style={[styles.settingSubtitle, { color: tokens.mutedForeground }]}
        >
          {subtitle}
        </NemuText>
      </View>
      <NemuButton
        accessibilityLabel={title}
        accessibilityState={{ disabled, busy: busy || undefined }}
        containerStyle={styles.dataActionButton}
        disabled={disabled}
        icon={icon}
        label={actionLabel}
        loading={busy}
        onPress={onPress}
        size="sm"
        variant={destructive ? "destructive" : "outline"}
      />
    </View>
  );
}

function AboutSettingsRow({
  strings,
  onPress,
}: {
  strings: MobileStrings;
  onPress: () => void;
}) {
  const { tokens } = useNemuTheme();

  return (
    <PressableSettingsSurface
      accessibilityLabel={strings.settings.aboutNemuLabel}
      onPress={onPress}
      style={styles.aboutShell}
      contentStyle={styles.aboutContent}
    >
      <View style={styles.aboutRow}>
        <View style={styles.aboutIcon}>
          <Ionicons
            name="information-circle-outline"
            size={19}
            color={tokens.mutedForeground}
          />
        </View>
        <NemuText
          maxFontSizeMultiplier={nemuMaxFontSizeMultiplier}
          style={[styles.aboutTitle, { color: tokens.foreground }]}
        >
          {strings.settings.aboutNemuBeforeBrand}
          <NemuText
            style={[
              createNemuBrandWordmarkStyle(ABOUT_ROW_FONT_SIZE),
              { color: tokens.primary },
            ]}
          >
            nemu
          </NemuText>
          {strings.settings.aboutNemuAfterBrand}
        </NemuText>
        <Ionicons
          name="chevron-forward-outline"
          size={17}
          color={tokens.mutedForeground}
        />
      </View>
    </PressableSettingsSurface>
  );
}

type SettingsPresentation = "page" | "list-pane" | "detail-pane";

function settingsSectionTitle(strings: MobileStrings, section: SettingsSectionId | null): string {
  switch (section) {
    case "reader":
      return strings.reader.title;
    case "sources":
      return strings.settings.installedSources;
    case "directories":
      return strings.settings.sourceDirectories;
    case "appearance":
      return strings.settings.appearance;
    case "data":
      return strings.settings.dataManagement;
    case "account":
      return strings.account.title;
    default:
      return strings.nav.settings;
  }
}

/**
 * Stands in for the native bar's title while the split view draws one title
 * per column: invisible, it reports where the bar centres its title row so
 * the column titles sit exactly there on every device and posture.
 */
function SettingsBarTitleProbe({
  revision,
  onCenter,
}: {
  /** Changes when the bar may have moved (a resize, a posture change): measure again. */
  revision: string;
  onCenter: (y: number) => void;
}) {
  const ref = useRef<ViewInstance>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const measure = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    // The bar places its title view after React lays it out (until then it
    // measures at the origin) and may still be moving into place (a tab
    // switch, a rotation): keep measuring until two readings agree.
    let last: number | null = null;
    const attempt = (left: number) => {
      ref.current?.measureInWindow((x, y, _width, height) => {
        const placed = height > 0 && (x > 0 || y > 0);
        const center = y + height / 2;
        if (placed) onCenter(center);
        if (placed && last !== null && Math.abs(center - last) < 0.5) return;
        last = placed ? center : null;
        if (left > 0) timer.current = setTimeout(() => attempt(left - 1), 120);
      });
    };
    attempt(40);
  }, [onCenter]);
  useEffect(() => {
    measure();
    // A resize settles over a few frames: measure again once it has.
    const settle = setTimeout(measure, 400);
    return () => clearTimeout(settle);
  }, [measure, revision]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return (
    <View
      ref={ref}
      collapsable={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      onLayout={measure}
      style={styles.barTitleProbe}
    />
  );
}

/** One title per split column, in the native bar's title row (see `getMobileSettingsSplitColumnTitles`). */
function SettingsSplitColumnTitles({
  alignment,
  centerY,
  columns,
}: {
  alignment: MobileSettingsSplitTitleAlignment;
  centerY: number;
  columns: {
    key: string;
    title: string;
    x: number;
    width: number;
    paddingLeft: number;
    paddingRight: number;
    /** Bar buttons over this column's trailing edge. */
    trailingItems?: number;
  }[];
}) {
  const { tokens } = useNemuTheme();
  return (
    <>
      {columns.map((column) => {
        const trailingItems = column.trailingItems ?? 0;
        // Bar buttons leave no room to centre the title over the column: it
        // hugs the column's leading edge instead (as \`MobileExploreBarTitle\`
        // does beside the bar's buttons) and stops short of them.
        const leading = alignment === "leading" || trailingItems > 0;
        return (
        <View
          key={column.key}
          pointerEvents="none"
          style={[
            styles.columnTitle,
            {
              top: centerY - COLUMN_TITLE_LINE_HEIGHT / 2,
              left: column.x + (leading ? column.paddingLeft : 0),
              width:
                column.width -
                (leading ? column.paddingLeft + column.paddingRight : 0) -
                trailingItems * COLUMN_TITLE_BAR_ITEM_RESERVE,
            },
          ]}
        >
          <NemuText
            accessibilityRole="header"
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
            color={tokens.foreground}
            style={[
              styles.columnTitleText,
              leading ? null : styles.columnTitleCentered,
            ]}
          >
            {column.title}
          </NemuText>
        </View>
        );
      })}
    </>
  );
}

const NO_SETTINGS_ROWS: never[] = [];
/** The native bar title's line (17pt semibold, `createNemuNativeStackScreenOptions`). */
const COLUMN_TITLE_LINE_HEIGHT = 22;
/** A bar button and its spacing, kept clear of a column title. */
const COLUMN_TITLE_BAR_ITEM_RESERVE = 60;
const renderNoSettingsRow = () => null;

function SettingsScreenContent({
  section = null,
  presentation = "page",
  selectedSection = null,
  onSelectSection,
  paneContentStyle,
  columnTitled = false,
  onBarTitleCenter,
  barTitleRevision = "",
  barItems = true,
}: {
  section?: SettingsSectionId | null;
  /**
   * `page`: the compact push-navigation screen. `list-pane` / `detail-pane`:
   * the leading section list and trailing section content of the regular-width
   * split view (each scrolls on its own and pads its own edges).
   */
  presentation?: SettingsPresentation;
  selectedSection?: SettingsSectionId | null;
  onSelectSection?: (section: SettingsSectionId) => void;
  /** The pane's edges in the split; one column, the page's readable column. */
  paneContentStyle?: StyleProp<ViewStyle>;
  /** Split view: this pane's title is drawn over the column (`SettingsSplitColumnTitles`). */
  columnTitled?: boolean;
  /** Split list pane: the native title is replaced by a probe reporting its row. */
  onBarTitleCenter?: (y: number) => void;
  /** Changes whenever the bar may have moved (`SettingsBarTitleProbe`). */
  barTitleRevision?: string;
  /**
   * Split detail pane: false while a page pushed over this one in the detail
   * column (Source Directories over Installed Sources) owns the bar's items.
   */
  barItems?: boolean;
}) {
  const params = useLocalSearchParams<{
    focus?: string | string[];
    sourceId?: string | string[];
  }>();
  const { tokens, themePreference, setThemePreference } = useNemuTheme();
  const { mode, setMode } = useReadingMode();
  const { global: globalPageSpacing, setGlobalSpacing } = useMobileReaderPageSpacing();
  const {
    appLanguage,
    effectiveMetadataLanguage,
    metadataLanguagePreference,
    setAppLanguage,
    setMetadataLanguagePreference,
  } = useMobileLanguageSettings();
  const strings = getMobileStrings(appLanguage);
  const appLanguageOptions = useMemo(
    () => appLanguageModes(strings),
    [strings],
  );
  const themeOptions = useMemo(() => themeModes(strings), [strings]);
  const metadataLanguageOptions = useMemo(
    () => metadataLanguageModes(strings),
    [strings],
  );
  const dataManagement = useMobileDataManagement();
  const aidokuBackupImport = useAidokuBackupImport();
  const readerPlugins = useMobileReaderPlugins();
  const store = useMobileDataStore();
  const sources = useInstalledSources();
  const sourceDisabler = useInstalledSourceDisabler();
  const toast = useMobileToast();
  // Registry discovery only feeds the Sources section. Mounting it from the
  // settings root (or Reader/Appearance/Data) would start a catalog download
  // and a silent source auto-update pass no visible row can use.
  const availableSources = useAvailableSources({
    enabled: section === "sources" || section === "directories",
  });
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [selectedPluginId, setSelectedPluginId] = useState<string | null>(null);
  const [removingSourceId, setRemovingSourceId] = useState<string | null>(null);
  const removingSourceIdRef = useRef<string | null>(null);
  const [refreshingSources, setRefreshingSources] = useState(false);
  const [updatingSources, setUpdatingSources] = useState(false);
  const refreshGuardRef = useRef(false);
  const [pendingClearMode, setPendingClearMode] =
    useState<MobileDataClearMode | null>(null);
  const pendingClearModeRef = useRef<MobileDataClearMode | null>(null);
  const [settingsMutationKey, setSettingsMutationKey] = useState<string | null>(
    null,
  );
  const settingsMutationKeyRef = useRef<string | null>(null);
  const [confirmation, setConfirmation] = useState<SettingsConfirmation | null>(
    null,
  );
  const [confirmationVisible, setConfirmationVisible] = useState(false);
  const confirmationVisibleRef = useRef(false);
  const [sourceSettingsSheetVisible, setSourceSettingsSheetVisible] =
    useState(false);
  // Overflow / long-press quick actions for an installed source row.
  const [quickActionSourceId, setQuickActionSourceId] = useState<string | null>(
    null,
  );
  const [quickActionVisible, setQuickActionVisible] = useState(false);
  const quickActionDismissRef = useRef<SourceQuickActionDismissAction | null>(
    null,
  );
  const queuedSourceConfirmationRef =
    useRef<SourceSettingsConfirmation | null>(null);
  const reopenSourceSettingsAfterConfirmationRef = useRef(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  // A deep link asks for a screen: the About sheet must not stay over it (a
  // link to Settings itself changes no route, so nothing else closes it).
  useEffect(() => {
    const subscription = Linking.addEventListener("url", () => setAboutOpen(false));
    return () => subscription.remove();
  }, []);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [clearCloudData, setClearCloudData] = useState(false);
  const [agentCardY, setAgentCardY] = useState<number | null>(null);
  const settingsPaneListRef = useRef<FlatList<never> | null>(null);
  const agentFocusAppliedRef = useRef(false);
  const focusParam = Array.isArray(params.focus)
    ? params.focus[0]
    : params.focus;
  const sourceParam = Array.isArray(params.sourceId)
    ? params.sourceId[0]
    : params.sourceId;
  const activeSection = section;
  const [dismissedSourceUpdateNoticeId, setDismissedSourceUpdateNoticeId] =
    useState<number | null>(null);
  const [dismissedAvailableSourcesError, setDismissedAvailableSourcesError] =
    useState<string | null>(null);
  const displayedSources = useMemo(
    () =>
      mergeMobileInstalledSourceRegistryMetadata(
        sources.data,
        availableSources.data,
      ),
    [availableSources.data, sources.data],
  );
  // Same catalog join Browse uses, so a record whose stored icon is missing or
  // relative still paints the catalog artwork here.
  const sourceIconIndex = useMemo(
    () => buildMobileSourceIconIndex(availableSources.data),
    [availableSources.data],
  );

  const quickActionSource = useMemo(
    () =>
      quickActionSourceId
        ? (displayedSources.find(
            (source) => source.id === quickActionSourceId,
          ) ?? null)
        : null,
    [displayedSources, quickActionSourceId],
  );
  const quickActionHomepage = useMemo(
    () =>
      resolveMobileSourceHomepageUrl(quickActionSource?.packageMetadata?.urls),
    [quickActionSource],
  );
  const quickActionIconUri = quickActionSource
    ? resolveMobileInstalledSourceIconUri(quickActionSource, sourceIconIndex)
    : null;
  const openSourceQuickActions = useCallback((sourceId: string) => {
    quickActionDismissRef.current = null;
    setQuickActionSourceId(sourceId);
    setQuickActionVisible(true);
  }, []);
  // `MobileNativeSheetScaffold` fires `onClose` and *then* `onDismiss` from the
  // same native close, so this half must never clear the queued destination.
  const closeSourceQuickActions = useCallback(() => {
    setQuickActionVisible(false);
  }, []);
  const requestQuickActionDismissal = useCallback(
    (next: SourceQuickActionDismissAction) => {
      // Native dismissal is asynchronous; the first accepted row owns this
      // visibility cycle so a second tap cannot replace its destination.
      if (quickActionDismissRef.current) return;
      quickActionDismissRef.current = next;
      setQuickActionVisible(false);
    },
    [],
  );

  const selectedSource = useMemo(() => {
    if (!selectedSourceId) return null;
    return (
      displayedSources.find((source) => source.id === selectedSourceId) ?? null
    );
  }, [displayedSources, selectedSourceId]);

  const openSourceSettings = useCallback((sourceId: string) => {
    if (sourceId.startsWith(`${SELF_HOSTED_REGISTRY_ID}:`)) {
      // A built-in server source's settings are its setup form.
      router.push({
        pathname: "/(tabs)/settings/server",
        params: { sourceId: sourceId.slice(SELF_HOSTED_REGISTRY_ID.length + 1) },
      });
      return;
    }
    queuedSourceConfirmationRef.current = null;
    setOperationError(null);
    setSelectedSourceId(sourceId);
    setSourceSettingsSheetVisible(true);
  }, []);

  const presentSettingsConfirmation = useCallback((next: SettingsConfirmation) => {
    reopenSourceSettingsAfterConfirmationRef.current = false;
    confirmationVisibleRef.current = true;
    setConfirmation(next);
    setConfirmationVisible(true);
  }, []);

  const queueSourceSettingsConfirmation = useCallback(
    (next: SourceSettingsConfirmation) => {
      const queued = resolveMobileFirstQueuedSheetHandoff({
        current: queuedSourceConfirmationRef.current,
        next,
      });
      if (!queued.accepted) return false;
      queuedSourceConfirmationRef.current = queued.queued;
      setSourceSettingsSheetVisible(false);
      return true;
    },
    [],
  );

  const dismissSettingsConfirmation = useCallback((reopenSourceSettings = false) => {
    if (!confirmationVisibleRef.current) return;
    confirmationVisibleRef.current = false;
    reopenSourceSettingsAfterConfirmationRef.current =
      reopenSourceSettingsAfterConfirmationRef.current || reopenSourceSettings;
    setConfirmationVisible(false);
  }, []);

  const handleSourceSettingsDismiss = useCallback(() => {
    const queuedConfirmation = queuedSourceConfirmationRef.current;
    queuedSourceConfirmationRef.current = null;
    if (
      resolveMobileSourceSettingsPostDismissAction(
        queuedConfirmation !== null,
      ) === "present-confirmation" &&
      queuedConfirmation
    ) {
      presentSettingsConfirmation(queuedConfirmation);
      return;
    }
    setSelectedSourceId(null);
    setOperationError(null);
  }, [presentSettingsConfirmation]);

  const handleConfirmationDismiss = useCallback(() => {
    const dismissedConfirmation = confirmation;
    const reopenSourceSettings =
      reopenSourceSettingsAfterConfirmationRef.current &&
      shouldReopenMobileSourceSettingsAfterConfirmation({
        activeSection,
        confirmation: dismissedConfirmation,
        sourceAvailable: selectedSource !== null,
      });
    reopenSourceSettingsAfterConfirmationRef.current = false;
    confirmationVisibleRef.current = false;
    setConfirmation(null);
    if (reopenSourceSettings) {
      setSourceSettingsSheetVisible(true);
      return;
    }
    if (isMobileSourceSettingsConfirmation(dismissedConfirmation)) {
      setSelectedSourceId(null);
    }
  }, [activeSection, confirmation, selectedSource]);

  const selectedRuntimeSource = useMemo(
    () => (selectedSource ? normalizeInstalledSource(selectedSource) : null),
    [selectedSource],
  );

  useEffect(() => {
    if (activeSection !== "sources" || !sourceParam) return;
    const routedSource = displayedSources.find(
      (source) => source.id === sourceParam,
    );
    if (!routedSource) return;
    openSourceSettings(routedSource.id);
    router.setParams({ sourceId: undefined });
  }, [activeSection, displayedSources, openSourceSettings, sourceParam]);

  const selectedPlugin = useMemo(() => {
    if (!selectedPluginId) return null;
    const plugin = readerPlugins.data.find(
      (item) => item.id === selectedPluginId,
    );
    if (!plugin?.enabled) return null;
    if (countRenderableSourceSettings(plugin.settings) <= 0) return null;
    return plugin;
  }, [readerPlugins.data, selectedPluginId]);
  const selectedSourceSchema =
    selectedSource?.packageMetadata?.settings ?? EMPTY_SOURCE_SETTINGS;
  const selectedSourceKey = selectedSource
    ? sourceSettingsKey(selectedSource)
    : null;
  const selectedSourceSettingsKeys = useMemo(
    () =>
      selectedSource
        ? getMobileInstalledSourceSettingsKeys(selectedSource)
        : [],
    [selectedSource],
  );
  const selectedSourceSettings = useSourceSettings(
    selectedSourceKey,
    selectedSourceSchema,
    selectedSourceSettingsKeys,
    {
      sourceStoreKey: selectedRuntimeSource
        ? makeMobileRuntimeSourceKey(selectedRuntimeSource)
        : null,
    },
  );
  const [selectedSourceLoginCapabilities, setSelectedSourceLoginCapabilities] =
    useState<MobileSourceLoginCapabilities | null>(null);

  const probedLoginSourceRef = useRef(selectedRuntimeSource);
  useEffect(() => {
    let active = true;
    // Only a different source starts from an unknown login state. Re-probing
    // after a setting toggle keeps the current answer visible until the new
    // one arrives instead of blanking the login row on every write.
    if (probedLoginSourceRef.current !== selectedRuntimeSource) {
      probedLoginSourceRef.current = selectedRuntimeSource;
      setSelectedSourceLoginCapabilities(null);
    }
    if (!selectedRuntimeSource || selectedSourceSettings.loading) {
      return () => {
        active = false;
      };
    }

    void getMobileSourceLoginCapabilities({
      source: selectedRuntimeSource,
      settings: selectedSourceSettings.data,
    })
      .then((capabilities) => {
        if (active) setSelectedSourceLoginCapabilities(capabilities);
      })
      .catch(() => {
        if (active) {
          setSelectedSourceLoginCapabilities({ basic: false, web: false });
        }
      });
    return () => {
      active = false;
    };
  }, [
    selectedRuntimeSource,
    selectedSourceSettings.data,
    selectedSourceSettings.loading,
  ]);
  const confirmationDetails = useMemo(() => {
    if (!confirmation) return null;
    if (confirmation.type === "uninstall-source") {
      return {
        title: strings.settings.uninstallSource,
        description: formatMobileString(
          strings.settings.uninstallSourceConfirm,
          {
            name: confirmation.name,
          },
        ),
        subject: confirmation.name,
        iconName: "trash-outline" as const,
        confirmLabel: strings.common.uninstall,
        confirmAccessibilityLabel: formatMobileString(
          strings.settings.uninstallSourceNamed,
          { name: confirmation.name },
        ),
        destructive: true,
        loading: removingSourceId === confirmation.source.id,
      };
    }
    if (confirmation.type === "clear-cache") {
      return {
        title: strings.settings.clearCache,
        description: strings.settings.clearCacheConfirm,
        iconName: "refresh-outline" as const,
        confirmLabel: strings.common.clear,
        confirmAccessibilityLabel: strings.settings.clearCache,
        destructive: false,
        loading:
          pendingClearMode === "cache" ||
          dataManagement.clearingMode === "cache",
      };
    }
    if (confirmation.type === "source-logout") {
      return {
        title:
          confirmation.setting.logoutTitle ??
          strings.settings.sourceSettingsLogout,
        description: strings.settings.sourceSettingsLogoutConfirm,
        subject: confirmation.setting.title,
        iconName: "log-out-outline" as const,
        confirmLabel: strings.settings.sourceSettingsLogout,
        confirmAccessibilityLabel: strings.settings.sourceSettingsLogout,
        destructive: true,
        loading: settingsMutationKey !== null,
      };
    }
    if (confirmation.type === "source-button") {
      return {
        title: confirmation.setting.confirmTitle ?? confirmation.setting.title,
        description:
          confirmation.setting.confirmMessage ??
          strings.settings.sourceSettingsActionConfirm,
        subject: confirmation.setting.title,
        iconName: "flash-outline" as const,
        confirmLabel: strings.settings.sourceSettingsRunAction,
        confirmAccessibilityLabel: confirmation.setting.title,
        destructive: confirmation.setting.destructive === true,
        loading: settingsMutationKey !== null,
      };
    }
    return {
      title: strings.settings.clearAllData,
      description: strings.settings.clearAllDataConfirm,
      iconName: "trash-outline" as const,
      confirmLabel: strings.settings.clearAllLocalData,
      confirmAccessibilityLabel: strings.settings.clearAllData,
      destructive: true,
      loading:
        pendingClearMode === "all" || dataManagement.clearingMode === "all",
    };
  }, [
    confirmation,
    dataManagement.clearingMode,
    pendingClearMode,
    removingSourceId,
    settingsMutationKey,
    strings,
  ]);
  const metadataLanguageSubtitle =
    metadataLanguagePreference === "auto"
      ? formatMobileString(strings.settings.metadataAutoFollows, {
          language: languageLabel(effectiveMetadataLanguage, strings),
        })
      : strings.settings.metadataFixedDescription;
  const sourceUpdateNotice = availableSources.sourceUpdateNotice;
  const sourceUpdateMessage = useMemo(() => {
    if (!sourceUpdateNotice) return null;
    if (sourceUpdateNotice.names.length === 1) {
      return formatMobileString(strings.settings.sourceUpdated, {
        name: sourceUpdateNotice.names[0] ?? "",
      });
    }
    return formatMobileString(strings.settings.sourcesUpdated, {
      count: sourceUpdateNotice.names.length,
      names: sourceUpdateNotice.names.join(", "),
    });
  }, [sourceUpdateNotice, strings]);
  const showSourceUpdateNotice =
    Boolean(sourceUpdateNotice && sourceUpdateMessage) &&
    sourceUpdateNotice?.id !== dismissedSourceUpdateNoticeId;
  const settingsActionState: MobileSettingsActionState = {
    refreshingSources,
    removingSource: removingSourceId !== null,
    clearingData:
      pendingClearMode !== null || dataManagement.clearingMode !== null,
    changingSettings: settingsMutationKey !== null,
  };
  const settingsActionBusy = isMobileSettingsActionBusy(settingsActionState);
  const retryingReaderPlugins = settingsMutationKey === "reader-plugins:reload";
  const retryingInstalledSources =
    settingsMutationKey === "installed-sources:reload";
  const retryingAvailableSources =
    settingsMutationKey === "available-sources:reload";
  const retryingSelectedSourceSettings =
    settingsMutationKey === `source-settings-reload:${selectedSourceKey ?? ""}`;
  const importingSource = settingsMutationKey === "source-import";
  const canRetryReaderPluginsError = canRetryMobileSettingsLoadError({
    hasError: Boolean(readerPlugins.error),
    disabled: settingsActionBusy,
  });
  const canRetryInstalledSourcesError = canRetryMobileSettingsLoadError({
    hasError: Boolean(sources.error),
    disabled: settingsActionBusy,
  });
  const canRetryAvailableSourcesError = canRetryMobileSettingsLoadError({
    hasError: Boolean(availableSources.error),
    disabled: settingsActionBusy,
  });
  const canRetryReaderPluginSettingsError =
    canRetryMobileSourceSettingsLoadError({
      hasError: Boolean(readerPlugins.error),
      state: {
        loading: readerPlugins.loading,
        mutating: settingsActionBusy,
      },
    });
  const canRetrySelectedSourceSettingsError =
    canRetryMobileSourceSettingsLoadError({
      hasError: Boolean(selectedSourceSettings.error),
      state: {
        loading: selectedSourceSettings.loading,
        mutating: settingsActionBusy,
      },
    });
  const showAvailableSourcesError =
    Boolean(availableSources.error) &&
    availableSources.error !== dismissedAvailableSourcesError;
  const availableSourcesErrorPresentation = useMemo(
    () =>
      availableSources.error
        ? getMobileSourceErrorPresentation(availableSources.error, strings)
        : null,
    [availableSources.error, strings],
  );
  const settingsSkeletonState = {
    installedSourcesLoading: sources.loading,
    installedSourcesCount: sources.data.length,
    installedSourcesError: sources.error,
    availableSourcesLoading: availableSources.loading,
    availableSourcesCount: availableSources.data.length,
    availableSourcesError: availableSources.error,
    readerPluginsLoading: readerPlugins.loading,
    readerPluginsCount: readerPlugins.data.length,
    readerPluginsError: readerPlugins.error,
  };
  const showSettingsSkeleton = shouldRenderMobileSettingsSkeletonForSection(
    settingsSkeletonState,
    activeSection,
  );
  const sourcesSectionLoading =
    activeSection === "sources" &&
    shouldRenderMobileSourcesSectionLoading(settingsSkeletonState);
  const inSplit = presentation === "list-pane";
  const openSection = (next: SettingsSectionId) => {
    if (inSplit && onSelectSection) {
      onSelectSection(next);
      return;
    }
    router.push(settingsSectionHref(next));
  };
  const settingsTitle = settingsSectionTitle(strings, activeSection);
  // The title the page shows above its cards (the bar's, or the split
  // column's); a first card repeating it drops its heading.
  const shownPageTitle =
    presentation === "detail-pane" && !columnTitled ? undefined : settingsTitle;
  const showRefreshAction =
    activeSection === "sources" || activeSection === "directories";

  useEffect(() => {
    // The split view's section list never owns a focus deep link; the split
    // container already routed it to the Data pane.
    if (presentation === "list-pane") return;
    if (focusParam !== "agent") {
      agentFocusAppliedRef.current = false;
      return;
    }
    if (activeSection !== "data") {
      // In the split view the container opened this link on the Data pane;
      // once the reader picks another section the link must not pull it back.
      if (presentation === "detail-pane") return;
      router.replace(settingsSectionHref("data", { focus: "agent" }));
      return;
    }
    if (
      showSettingsSkeleton ||
      agentCardY === null ||
      agentFocusAppliedRef.current
    )
      return;

    agentFocusAppliedRef.current = true;
    requestAnimationFrame(() => {
      const offset = Math.max(agentCardY - 12, 0);
      settingsPaneListRef.current?.scrollToOffset({ offset, animated: true });
    });
  }, [
    activeSection,
    agentCardY,
    focusParam,
    presentation,
    showSettingsSkeleton,
  ]);

  const getGuardedSettingsActionState = (): MobileSettingsActionState => ({
    refreshingSources: refreshGuardRef.current || refreshingSources,
    removingSource:
      removingSourceIdRef.current !== null || removingSourceId !== null,
    clearingData:
      pendingClearModeRef.current !== null ||
      pendingClearMode !== null ||
      dataManagement.clearingMode !== null,
    changingSettings:
      settingsMutationKeyRef.current !== null || settingsMutationKey !== null,
  });
  const beginSettingsMutation = (key: string): boolean => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) {
      return false;
    }
    settingsMutationKeyRef.current = key;
    setSettingsMutationKey(key);
    return true;
  };
  const finishSettingsMutation = (key: string) => {
    if (settingsMutationKeyRef.current === key) {
      settingsMutationKeyRef.current = null;
    }
    setSettingsMutationKey((current) => (current === key ? null : current));
  };
  const runSettingsMutation = async (
    key: string,
    action: () => Promise<void>,
  ) => {
    if (!beginSettingsMutation(key)) return;
    setOperationError(null);
    try {
      await action();
    } finally {
      finishSettingsMutation(key);
    }
  };
  const reportSettingsError = async (error: unknown) => {
    await hapticError();
    setOperationError(
      describeMobileErrorDetail(
        error,
        strings.settings.settingsActionFailedDetail,
      ),
    );
  };

  const refreshSourcesRef = useRef<() => Promise<void>>(async () => {});
  const refreshSources = async () => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) return;

    refreshGuardRef.current = true;
    setRefreshingSources(true);
    setOperationError(null);
    try {
      await availableSources.reload();
      await sources.reload();
      await hapticConfirm();
    } catch (error) {
      if (isMobileReloadCancellation(error)) return;
      // A superseded/aborted refresh is not a failure; the run that replaced
      // it reports itself.
      if (isMobileRefreshSourcesCancellation(error)) return;
      if (__DEV__) console.warn("[settings] refresh sources failed:", error);
      await hapticError();
      // The page still shows its content: a toast, not the operation banner.
      showMobileRefreshSourcesErrorToast({
        toast,
        strings,
        error,
        onRetry: () => void refreshSourcesRef.current(),
      });
    } finally {
      refreshGuardRef.current = false;
      setRefreshingSources(false);
    }
  };
  refreshSourcesRef.current = refreshSources;

  const retryReaderPlugins = () => {
    if (!canRetryReaderPluginsError) return;
    void runSettingsMutation("reader-plugins:reload", async () => {
      try {
        await readerPlugins.reload();
        await hapticConfirm();
      } catch (error) {
        await reportSettingsError(error);
      }
    });
  };

  const retryInstalledSources = () => {
    if (!canRetryInstalledSourcesError) return;
    void runSettingsMutation("installed-sources:reload", async () => {
      try {
        await Promise.all([sources.reload(), availableSources.reload()]);
        await hapticConfirm();
      } catch (error) {
        await reportSettingsError(error);
      }
    });
  };

  const retryAvailableSources = () => {
    if (!canRetryAvailableSourcesError) return;
    void runSettingsMutation("available-sources:reload", async () => {
      try {
        await availableSources.reload();
        setDismissedAvailableSourcesError(null);
        await hapticConfirm();
      } catch (error) {
        await reportSettingsError(error);
      }
    });
  };

  const retrySelectedSourceSettings = () => {
    if (!selectedSourceKey || !canRetrySelectedSourceSettingsError) return;
    void runSettingsMutation(
      `source-settings-reload:${selectedSourceKey}`,
      async () => {
        try {
          await selectedSourceSettings.reload();
          await hapticConfirm();
        } catch (error) {
          await reportSettingsError(error);
        }
      },
    );
  };

  const reloadSelectedSourceSettingScopes = async (
    setting: SourcePackageSetting,
  ) => {
    const refreshes = new Set(setting.refreshes ?? []);
    const tasks: Promise<unknown>[] = [];
    if (refreshes.has("settings")) tasks.push(selectedSourceSettings.reload());
    if (
      refreshes.has("content") ||
      refreshes.has("listings") ||
      refreshes.has("filters")
    ) {
      tasks.push(sources.reload(), availableSources.reload());
    }
    await Promise.all(tasks);
  };

  // The source's own reason is untranslated, so it rides under the localized
  // copy as a secondary line rather than replacing it.
  const executeSelectedSourceSettingOperation = async (
    operation: MobileSourceSettingsOperation,
    settings: Record<string, unknown> = selectedSourceSettings.data,
  ): Promise<string | null> => {
    if (!selectedRuntimeSource) {
      return strings.settings.sourceSettingsRuntimeUnavailable;
    }
    try {
      const result = await runMobileSourceSettingsOperation({
        source: selectedRuntimeSource,
        settings,
        operation,
      });
      if (result.status === "complete") return null;
      if (result.status === "rejected") {
        return describeMobileSourceLoginRejection(
          result.detail,
          operation.kind === "basic-login" ? "basic" : undefined,
          strings,
        );
      }
      return strings.settings.sourceSettingsRuntimeUnavailable;
    } catch {
      return strings.settings.sourceSettingsActionFailed;
    }
  };

  const loginToSelectedSource = async (
    setting: SourcePackageSetting,
    submission: MobileSourceLoginSubmission,
    options: { signal?: AbortSignal } = {},
  ): Promise<string | null> => {
    if (!selectedSourceKey) {
      return strings.settings.sourceSettingsRuntimeUnavailable;
    }
    const mutationKey = `source-settings-login:${selectedSourceKey}:${setting.key}`;
    if (!beginSettingsMutation(mutationKey)) {
      return strings.settings.sourceSettingsRuntimeUnavailable;
    }
    setOperationError(null);
    try {
      if (!selectedRuntimeSource) {
        return strings.settings.sourceSettingsRuntimeUnavailable;
      }
      const result = await completeMobileSourceLogin({
        source: selectedRuntimeSource,
        schema: selectedSourceSchema,
        setting,
        submission,
        currentSettings: selectedSourceSettings.data,
        clearSandbox: clearMobileAidokuSandboxDataForSource,
        commitSandboxSettings: commitMobileAidokuSandboxSettings,
        persistSettings: selectedSourceSettings.setSettings,
        signal: options.signal,
      });
      if (result.status === "rejected") {
        return describeMobileSourceLoginRejection(
          result.detail,
          submission.method,
          strings,
        );
      }
      if (result.status === "blocked") {
        return strings.settings.sourceSettingsRuntimeUnavailable;
      }
      // Credential persistence is the commit point. Resolve immediately so
      // the owner closes the sheet as a success; keeping Cancel visible during
      // an ancillary refresh would falsely imply the committed login can still
      // be cancelled. Refresh failures surface through the Settings error path.
      void reloadSelectedSourceSettingScopes(setting).catch((error) =>
        reportSettingsError(error),
      );
      void hapticConfirm();
      return null;
    } catch (error) {
      if (isMobileSourceLoginCancellation(error)) throw error;
      await hapticError();
      return describeMobileSourceLoginFailure(error, strings);
    } finally {
      finishSettingsMutation(mutationKey);
    }
  };

  const runSelectedSourceButton = async (setting: SourcePackageSetting) => {
    if (!selectedSourceKey) return;
    const decision = resolveMobileSourceSettingAction(
      setting,
      selectedSourceSettings.data,
    );
    if (decision.kind !== "run-button") return;
    await runSettingsMutation(
      `source-settings-action:${selectedSourceKey}:${setting.key}`,
      async () => {
        const operationError = await executeSelectedSourceSettingOperation({
          kind: "notification",
          notification: decision.notification,
        });
        if (operationError) {
          await reportSettingsError(new Error(operationError));
          return;
        }
        await reloadSelectedSourceSettingScopes(setting);
        dismissSettingsConfirmation(true);
        await hapticConfirm();
      },
    );
  };

  const handleSelectedSourceAction = (setting: SourcePackageSetting) => {
    const decision = resolveMobileSourceSettingAction(
      setting,
      selectedSourceSettings.data,
    );
    if (decision.kind === "invalid-link") {
      void reportSettingsError(
        new Error(strings.settings.sourceSettingsInvalidLink),
      );
      return;
    }
    if (decision.kind === "open-link") {
      const url = normalizeMobileSourceExternalUrl(decision.url);
      if (!url) {
        void reportSettingsError(
          new Error(strings.settings.sourceSettingsInvalidLink),
        );
        return;
      }
      void Linking.openURL(url).catch(() =>
        reportSettingsError(
          new Error(strings.settings.sourceSettingsInvalidLink),
        ),
      );
      return;
    }
    if (decision.kind !== "run-button") return;
    if (decision.confirmation) {
      if (
        !queueSourceSettingsConfirmation({ type: "source-button", setting })
      ) {
        return;
      }
      setOperationError(null);
      return;
    }
    void runSelectedSourceButton(setting);
  };

  const logoutFromSelectedSource = async (setting: SourcePackageSetting) => {
    if (!selectedSourceKey) return;
    await runSettingsMutation(
      `source-settings-logout:${selectedSourceKey}:${setting.key}`,
      async () => {
        try {
          if (!selectedRuntimeSource) {
            throw new Error(strings.settings.sourceSettingsRuntimeUnavailable);
          }
          await completeMobileSourceLogout({
            source: selectedRuntimeSource,
            schema: selectedSourceSchema,
            setting,
            currentSettings: selectedSourceSettings.data,
            clearSandbox: clearMobileAidokuSandboxDataForSource,
            persistSettings: selectedSourceSettings.setSettings,
          });
          dismissSettingsConfirmation(true);
          await reloadSelectedSourceSettingScopes(setting);
          await hapticConfirm();
        } catch {
          await reportSettingsError(
            new Error(strings.settings.sourceSettingsActionFailed),
          );
        }
      },
    );
  };

  const selectReadingMode = async (nextMode: ReadingModeSetting) => {
    if (nextMode === mode) return;
    await runSettingsMutation("reading-mode", async () => {
      try {
        await setMode(nextMode);
      } catch (error) {
        await reportSettingsError(error);
      }
    });
  };

  const selectThemePreference = async (nextPreference: ThemePreference) => {
    if (nextPreference === themePreference) return;
    await runSettingsMutation("theme", async () => {
      try {
        await setThemePreference(nextPreference);
      } catch (error) {
        await reportSettingsError(error);
      }
    });
  };

  const selectAppLanguage = async (nextLanguage: AppLanguage) => {
    if (nextLanguage === appLanguage) return;
    await runSettingsMutation("app-language", async () => {
      try {
        await setAppLanguage(nextLanguage);
      } catch (error) {
        await reportSettingsError(error);
      }
    });
  };

  const selectMetadataLanguagePreference = async (
    nextPreference: MetadataLanguagePreference,
  ) => {
    if (nextPreference === metadataLanguagePreference) return;
    await runSettingsMutation("metadata-language", async () => {
      try {
        await setMetadataLanguagePreference(nextPreference);
      } catch (error) {
        await reportSettingsError(error);
      }
    });
  };

  const openSource = (source: InstalledSource) => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) return;
    const { registryId, sourceId } = sourceParts(source);
    router.push(getMobileSourceBrowseHref({ registryId, sourceId }));
  };

  const importSourcePackage = () => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) return;
    void runSettingsMutation("source-import", async () => {
      try {
        setOperationError(null);
        const result = await DocumentPicker.getDocumentAsync({
          copyToCacheDirectory: true,
          multiple: false,
          type: [
            "application/vnd.aidoku.aix",
            "application/octet-stream",
            "application/zip",
            "*/*",
          ],
        });
        if (result.canceled) return;

        const asset = result.assets?.[0];
        if (!asset?.uri) {
          throw new Error(strings.settings.settingsActionFailedDetail);
        }

        const packageResult = await cacheImportedAixSourcePackage({
          uri: asset.uri,
          registryId: MOBILE_CUSTOM_AIDOKU_REGISTRY_ID,
        });
        const importedSource = buildImportedAixInstalledSource({
          packageResult,
        });
        const existing = (await store.getSyncSettings()).installedSources.find(
          (source) => source.id === importedSource.id,
        );
        const installedSource = {
          ...importedSource,
          updatedAt: nextSyncTimestamp(existing?.updatedAt),
        };
        await store.saveRegistry(MOBILE_CUSTOM_AIDOKU_REGISTRY);
        await store.saveInstalledSource(installedSource);
        defaultMobileSourceSessionCache.remove(
          makeMobileRuntimeSourceKey(normalizeInstalledSource(installedSource)),
        );
        emitMobileDataChanged("registries");
        emitMobileSettingsDataChanged({
          sourceSettingsChanged: true,
          installedSourcesChanged: true,
        });
        await sources.reload();
        openSourceSettings(installedSource.id);
        await hapticConfirm();
      } catch (error) {
        await reportSettingsError(error);
      }
    });
  };

  // Disabling keeps the install, its library links, its per-source settings
  // and its cloud record; it only stops the source from being run.
  const toggleSourceEnabled = async (
    source: InstalledSource,
    nextEnabled: boolean,
  ) => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) return;
    setOperationError(null);
    try {
      await sourceDisabler.setSourceDisabled(source, !nextEnabled);
      if (!nextEnabled && selectedSourceId === source.id) {
        setSourceSettingsSheetVisible(false);
        setSelectedSourceId(null);
      }
      await sources.reload();
      toast.show({
        id: `source-disabled:${source.id}`,
        tone: nextEnabled ? "success" : "info",
        title: formatMobileString(
          nextEnabled
            ? strings.settings.sourceEnabledToast
            : strings.settings.sourceDisabledToast,
          { name: sourceName(source) },
        ),
      });
      await hapticConfirm();
    } catch (error) {
      await reportSettingsError(error);
    }
  };

  const removeSource = async (source: InstalledSource) => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) return;
    removingSourceIdRef.current = source.id;
    setRemovingSourceId(source.id);
    setOperationError(null);
    try {
      defaultMobileSourceSessionCache.remove(
        makeMobileRuntimeSourceKey(normalizeInstalledSource(source)),
      );
      await clearMobileAidokuSandboxDataForSource(
        makeMobileRuntimeSourceKey(normalizeInstalledSource(source)),
      );
      await clearCachedSourcePackage(
        resolveMobileSourcePackageCacheKey(normalizeInstalledSource(source)),
      );
      clearMobileSourceImageRequestCache();
      await removeMobileSourceAfterSettingsCleanup({
        settingsKeys: getMobileInstalledSourceSettingsKeys(source),
        resetSourceSettings: (key) => store.resetSourceSettings(key),
        clearSourceDetailCache: () =>
          clearMobileSourceDetailCacheForSource(
            makeMobileRuntimeSourceKey(normalizeInstalledSource(source)),
          ),
        removeInstalledSource: () =>
          store.removeInstalledSource(source.id, source.registryId),
      });
      emitMobileSettingsDataChanged({
          sourceSettingsChanged: true,
          installedSourcesChanged: true,
        });
      if (selectedSourceId === source.id) {
        setSourceSettingsSheetVisible(false);
        setSelectedSourceId(null);
      }
      await sources.reload();
      if (
        getMobileSettingsMutationResultAction({ succeeded: true }) ===
        "close-confirmation"
      ) {
        dismissSettingsConfirmation();
      }
      await hapticConfirm();
    } catch (error) {
      if (
        getMobileSettingsMutationResultAction({ succeeded: false }) ===
        "close-confirmation"
      ) {
        dismissSettingsConfirmation();
      }
      await reportSettingsError(error);
    } finally {
      if (removingSourceIdRef.current === source.id) {
        removingSourceIdRef.current = null;
      }
      setRemovingSourceId((current) =>
        current === source.id ? null : current,
      );
    }
  };

  const toggleReaderPlugin = async (
    plugin: MobileReaderPluginState,
    enabled: boolean,
  ) => {
    await runSettingsMutation(`reader-plugin:${plugin.id}`, async () => {
      void hapticPress();
      try {
        await readerPlugins.setPluginEnabled(plugin.id, enabled);
        setSelectedPluginId((current) =>
          enabled ? plugin.id : current === plugin.id ? null : current,
        );
      } catch (error) {
        await reportSettingsError(error);
      }
    });
  };

  const confirmRemoveSource = (source: InstalledSource) => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) return;
    setOperationError(null);
    presentSettingsConfirmation({
      type: "uninstall-source",
      source,
      name: sourceName(source),
    });
  };

  const handleSourceQuickActionsDismissed = () => {
    const next = quickActionDismissRef.current;
    quickActionDismissRef.current = null;
    // The queued destination carries everything it needs, so the sheet can
    // drop its source before the next one is presented.
    setQuickActionSourceId(null);
    if (next?.type === "open-settings") {
      openSourceSettings(next.sourceId);
      return;
    }
    if (next?.type === "confirm-uninstall") {
      confirmRemoveSource(next.source);
    }
  };

  const runSourceQuickAction = (action: MobileSourceQuickActionId) => {
    const source = quickActionSource;
    if (!source) return;
    switch (getMobileSourceQuickActionHandoff(action)) {
      case "dismiss-then-open-settings":
        // The row is already absent for a disabled source; re-checking here
        // keeps a stale sheet from reopening settings the toggle just closed.
        if (settingsActionBusy || isMobileInstalledSourceDisabled(source)) {
          return;
        }
        requestQuickActionDismissal({
          type: "open-settings",
          sourceId: source.id,
        });
        return;
      case "dismiss-then-confirm-uninstall":
        requestQuickActionDismissal({ type: "confirm-uninstall", source });
        return;
      case "open-url": {
        if (!quickActionHomepage) return;
        // Leaving the app is the one destination that does not need the sheet
        // gone first, so it opens and lets the sheet close behind it.
        const homepage = quickActionHomepage;
        closeSourceQuickActions();
        void Linking.openURL(homepage).catch(() => undefined);
        return;
      }
      case "dismiss-then-install-update":
        // Settings updates sources in the background and keeps no per-source
        // pending update, so it never offers this row.
        return;
    }
  };

  const sourceQuickActions: QuickAction<MobileSourceQuickActionId>[] =
    quickActionSource
      ? buildMobileSourceQuickActions({
          canOpenSettings: !isMobileInstalledSourceDisabled(quickActionSource),
          hasUpdate: false,
          hasHomepage: quickActionHomepage !== null,
        }).flatMap((descriptor) => {
          const label = sourceQuickActionLabel(descriptor.id, strings);
          if (!label) return [];
          return [
            {
              ...descriptor,
              label,
              onPress: () => runSourceQuickAction(descriptor.id),
            },
          ];
        })
      : [];

  const sourceContextActions = (source: InstalledSource): QuickAction[] => {
    if (settingsActionBusy || removingSourceId === source.id) return [];
    const homepage = resolveMobileSourceHomepageUrl(source.packageMetadata?.urls);
    return buildMobileSourceQuickActions({
      canOpenSettings: !isMobileInstalledSourceDisabled(source), hasUpdate: false, hasHomepage: Boolean(homepage),
    }).flatMap((descriptor) => {
      const label = sourceQuickActionLabel(descriptor.id, strings);
      if (!label) return [];
      return [{ ...descriptor, label, onPress: () => {
        if (descriptor.id === "settings") openSourceSettings(source.id);
        if (descriptor.id === "uninstall") confirmRemoveSource(source);
        if (descriptor.id === "openInBrowser" && homepage) void Linking.openURL(homepage).catch(() => undefined);
      }}];
    });
  };

  const clearCache = async () => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) return;
    pendingClearModeRef.current = "cache";
    setPendingClearMode("cache");
    setOperationError(null);
    try {
      await dataManagement.clearCache();
      await sources.reload();
      if (
        getMobileSettingsMutationResultAction({ succeeded: true }) ===
        "close-confirmation"
      ) {
        dismissSettingsConfirmation();
      }
      await hapticConfirm();
    } catch (error) {
      if (
        getMobileSettingsMutationResultAction({ succeeded: false }) ===
        "close-confirmation"
      ) {
        dismissSettingsConfirmation();
      }
      await reportSettingsError(error);
    } finally {
      if (pendingClearModeRef.current === "cache") {
        pendingClearModeRef.current = null;
      }
      setPendingClearMode((current) => (current === "cache" ? null : current));
    }
  };

  const clearAllData = async () => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) return;
    pendingClearModeRef.current = "all";
    setPendingClearMode("all");
    setOperationError(null);
    try {
      await dataManagement.clearAllData({
        clearCloud: clearCloudData,
      });
      setSourceSettingsSheetVisible(false);
      setSelectedSourceId(null);
      setSelectedPluginId(null);
      setClearCloudData(false);
      // The data provider may switch profiles as soon as the durable reset
      // completes. Revision subscribers will reload defaults from the newly
      // mounted store; writing defaults through this closing screen could
      // resurrect rows in the just-cleared profile.
      if (
        getMobileSettingsMutationResultAction({ succeeded: true }) ===
        "close-confirmation"
      ) {
        dismissSettingsConfirmation();
      }
      await hapticConfirm();
    } catch (error) {
      if (
        getMobileSettingsMutationResultAction({ succeeded: false }) ===
        "close-confirmation"
      ) {
        dismissSettingsConfirmation();
      }
      await reportSettingsError(error);
    } finally {
      if (pendingClearModeRef.current === "all") {
        pendingClearModeRef.current = null;
      }
      setPendingClearMode((current) => (current === "all" ? null : current));
    }
  };

  const confirmClearCache = () => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) return;
    setOperationError(null);
    presentSettingsConfirmation({ type: "clear-cache" });
  };

  const confirmClearAllData = () => {
    if (!canStartMobileSettingsAction(getGuardedSettingsActionState())) return;
    setOperationError(null);
    setClearCloudData(false);
    presentSettingsConfirmation({ type: "clear-all-data" });
  };

  const runConfirmedAction = () => {
    if (!confirmation) return;
    if (confirmation.type === "uninstall-source") {
      void removeSource(confirmation.source);
      return;
    }
    if (confirmation.type === "clear-cache") {
      void clearCache();
      return;
    }
    if (confirmation.type === "source-logout") {
      void logoutFromSelectedSource(confirmation.setting);
      return;
    }
    if (confirmation.type === "source-button") {
      void runSelectedSourceButton(confirmation.setting);
      return;
    }
    void clearAllData();
  };

  const onRefreshSettings = showRefreshAction
    ? () => {
        void refreshSources();
      }
    : undefined;
  const settingsBody = (
      <>
        {/* Every section opens with its own titled card, so the split view's
            content pane needs no extra heading (no duplicated labels); the
            navigation bar belongs to the whole split view. */}
        <View style={styles.list}>
          {showSettingsSkeleton ? (
            <MobileSettingsSkeleton
              accessibilityLabel={strings.settings.loading}
            />
          ) : (
            <>
              {operationError ? (
                <MobileInlineErrorBanner
                  title={strings.settings.settingsActionFailed}
                  detail={operationError}
                  dismissLabel={strings.common.clear}
                  onDismiss={() => setOperationError(null)}
                />
              ) : null}
              {showAvailableSourcesError &&
              availableSources.error &&
              availableSourcesErrorPresentation ? (
                <MobileInlineErrorBanner
                  title={availableSourcesErrorPresentation.title}
                  detail={availableSourcesErrorPresentation.detail}
                  actionLabel={strings.common.retry}
                  actionDisabled={!canRetryAvailableSourcesError}
                  actionLoading={retryingAvailableSources}
                  dismissLabel={strings.common.clear}
                  onActionPress={retryAvailableSources}
                  onDismiss={() =>
                    setDismissedAvailableSourcesError(availableSources.error)
                  }
                />
              ) : null}
              {showSourceUpdateNotice &&
              sourceUpdateNotice &&
              sourceUpdateMessage ? (
                <MobileInlineErrorBanner
                  title={strings.settings.sourcesUpdatedTitle}
                  detail={sourceUpdateMessage}
                  dismissLabel={strings.common.clear}
                  iconName="checkmark-circle-outline"
                  tone="success"
                  onDismiss={() =>
                    setDismissedSourceUpdateNoticeId(sourceUpdateNotice.id)
                  }
                />
              ) : null}

              {activeSection === null ? (
                <>
                  <MobileCloudSyncCard
                    accountSelected={inSplit ? selectedSection === "account" : null}
                    onOpenAccount={() => openSection("account")}
                  />
                  {mobileDesignExploreFlag ? (
                    <>
                      <ExploreSettingsGroup
                        rows={[
                          {
                            key: "reader",
                            icon: "book-outline",
                            title: strings.reader.title,
                            accessibilityLabel: strings.reader.title,
                            accessibilityHint: strings.settings.readerDescriptionWithFeedback,
                            disabled: settingsActionBusy,
                            selected: inSplit ? selectedSection === "reader" : undefined,
                            onPress: () => openSection("reader"),
                          },
                          {
                            key: "sources",
                            icon: "server-outline",
                            title: strings.settings.installedSources,
                            accessibilityLabel: strings.settings.installedSources,
                            accessibilityHint: strings.settings.installedSourcesDescription,
                            detail: sources.data.length ? String(sources.data.length) : undefined,
                            disabled: settingsActionBusy,
                            selected: inSplit ? selectedSection === "sources" : undefined,
                            onPress: () => openSection("sources"),
                          },
                          {
                            key: "appearance",
                            icon: "color-palette-outline",
                            title: strings.settings.appearance,
                            accessibilityLabel: strings.settings.appearance,
                            accessibilityHint: strings.settings.appearanceDescription,
                            disabled: settingsActionBusy,
                            selected: inSplit ? selectedSection === "appearance" : undefined,
                            onPress: () => openSection("appearance"),
                          },
                          {
                            key: "data",
                            icon: "folder-open-outline",
                            title: strings.settings.dataManagement,
                            accessibilityLabel: strings.settings.dataManagement,
                            accessibilityHint: strings.settings.dataManagementDescription,
                            disabled: settingsActionBusy,
                            selected: inSplit ? selectedSection === "data" : undefined,
                            onPress: () => openSection("data"),
                          },
                        ]}
                      />
                      <ExploreSettingsGroup
                        rows={[
                          {
                            key: "about",
                            icon: "information-circle-outline",
                            tint: tokens.mutedForeground,
                            title: `${strings.settings.aboutNemuBeforeBrand}nemu${strings.settings.aboutNemuAfterBrand}`,
                            accessibilityLabel: strings.settings.aboutNemuLabel,
                            onPress: () => setAboutOpen(true),
                          },
                        ]}
                      />
                    </>
                  ) : (
                    <>
                  <View style={styles.menuGroup}>
                    <SettingsMenuRow
                      icon="book-outline"
                      title={strings.reader.title}
                      subtitle={
                        strings.settings.readerDescriptionWithFeedback
                      }
                      disabled={settingsActionBusy}
                      navigates={!inSplit}
                      selected={inSplit && selectedSection === "reader"}
                      onPress={() => openSection("reader")}
                    />
                    <SettingsMenuRow
                      icon="server-outline"
                      title={strings.settings.installedSources}
                      subtitle={strings.settings.installedSourcesDescription}
                      disabled={settingsActionBusy}
                      navigates={!inSplit}
                      selected={inSplit && selectedSection === "sources"}
                      onPress={() => openSection("sources")}
                    />
                    <SettingsMenuRow
                      icon="color-palette-outline"
                      title={strings.settings.appearance}
                      subtitle={strings.settings.appearanceDescription}
                      disabled={settingsActionBusy}
                      navigates={!inSplit}
                      selected={inSplit && selectedSection === "appearance"}
                      onPress={() => openSection("appearance")}
                    />
                    <SettingsMenuRow
                      icon="folder-open-outline"
                      title={strings.settings.dataManagement}
                      subtitle={strings.settings.dataManagementDescription}
                      disabled={settingsActionBusy}
                      navigates={!inSplit}
                      selected={inSplit && selectedSection === "data"}
                      onPress={() => openSection("data")}
                    />
                  </View>
                  <AboutSettingsRow
                    strings={strings}
                    onPress={() => setAboutOpen(true)}
                  />
                    </>
                  )}
                </>
              ) : null}

              {activeSection === "reader" ? (
                <>
                  <View style={styles.experimentalPage}>
                    <SettingsSurface
                      style={styles.rowShell}
                      contentStyle={styles.readerRow}
                    >
                      <SettingsGroupHeader
                        icon="book-outline"
                        // The new design names the card after its control, so
                        // it keeps a heading like Plugins and Haptics & Cues
                        // below it instead of repeating the page's title.
                        title={
                          mobileDesignExploreFlag
                            ? strings.reader.readingDirection
                            : strings.reader.title
                        }
                        description={
                          mobileDesignExploreFlag
                            ? strings.reader.readingDirectionDescription
                            : strings.reader.description
                        }
                        pageTitle={shownPageTitle}
                      />
                      <View style={styles.nativeSegmentedShell}>
                        <SettingsSegmentedPicker
                          accessibilityLabel={strings.reader.title}
                          disabled={
                            settingsActionBusy &&
                            settingsMutationKey !== "reading-mode"
                          }
                          interactionLocked={
                            settingsMutationKey === "reading-mode"
                          }
                          options={readingModes.map((item) => ({
                            value: item.mode,
                            label: strings.reader[item.labelKey],
                          }))}
                          value={mode}
                          onSelect={(nextMode) => {
                            if (
                              !canRunMobileSettingsSelection({
                                selected: nextMode === mode,
                                disabled: settingsActionBusy,
                              })
                            ) {
                              return;
                            }
                            void selectReadingMode(nextMode);
                          }}
                        />
                      </View>
                      {/* In the card, under the picker it explains: Page Spacing
                          below has an Auto of its own. */}
                      <NemuText color={tokens.mutedForeground} variant="caption">
                        {strings.reader.readingModeFooter}
                      </NemuText>
                      <View style={[styles.pageSpacingRow, { borderTopColor: tokens.border }]}>
                        <NemuText style={[styles.pageSpacingTitle, { color: tokens.foreground }]}>
                          {strings.reader.defaultPageSpacing}
                        </NemuText>
                        <ExploreMenuPill
                          accent
                          label={strings.reader.pageSpacingOptions[globalPageSpacing]}
                          accessibilityLabel={`${strings.reader.defaultPageSpacing}, ${strings.reader.pageSpacingOptions[globalPageSpacing]}`}
                          actions={MOBILE_READER_PAGE_SPACING_OPTIONS.map((value) => ({
                            id: value,
                            title: strings.reader.pageSpacingOptions[value],
                            state: value === globalPageSpacing ? ("on" as const) : ("off" as const),
                          }))}
                          onPressAction={({ nativeEvent }) => {
                            const value = MOBILE_READER_PAGE_SPACING_OPTIONS.find(
                              (option) => option === nativeEvent.event,
                            );
                            if (!value || value === globalPageSpacing || settingsActionBusy) return;
                            void hapticSelection();
                            void runSettingsMutation("page-spacing", async () => {
                              try {
                                await setGlobalSpacing(value);
                              } catch (error) {
                                await reportSettingsError(error);
                              }
                            });
                          }}
                        />
                      </View>
                    </SettingsSurface>
                  </View>

                  <SettingsSurface
                    style={styles.pluginSectionShell}
                    contentStyle={styles.pluginSectionCard}
                  >
                    <SettingsGroupHeader
                      icon="options-outline"
                      title={strings.settings.plugins}
                      description={strings.settings.pluginsDescription}
                      pageTitle={shownPageTitle}
                    />
                    {readerPlugins.error ? (
                      <View style={styles.emptyRow}>
                        <Ionicons
                          name="alert-circle-outline"
                          size={22}
                          color={tokens.danger}
                        />
                        <NemuText
                          style={[
                            styles.emptyText,
                            { color: tokens.mutedForeground },
                          ]}
                        >
                          {describeMobileErrorDetail(
                            readerPlugins.error,
                            strings.settings.settingsActionFailedDetail,
                          )}
                        </NemuText>
                        <NemuButton
                          accessibilityLabel={strings.common.retry}
                          accessibilityState={{
                            disabled: !canRetryReaderPluginsError,
                            busy: retryingReaderPlugins || undefined,
                          }}
                          disabled={!canRetryReaderPluginsError}
                          hapticFeedback={
                            canRetryReaderPluginsError ? "press" : "none"
                          }
                          icon="refresh-outline"
                          loading={retryingReaderPlugins}
                          onPress={retryReaderPlugins}
                          size="icon-sm"
                          variant="secondary"
                        />
                      </View>
                    ) : readerPlugins.loading && !readerPlugins.data.length ? (
                      <View style={styles.emptyRow}>
                        <ActivityIndicator
                          size="small"
                          color={tokens.primary}
                        />
                        <NemuText
                          style={[
                            styles.emptyText,
                            { color: tokens.mutedForeground },
                          ]}
                        >
                          {strings.settings.loadingReaderPlugins}
                        </NemuText>
                      </View>
                    ) : (
                      <View style={styles.pluginEmbeddedList}>
                        {readerPlugins.data.map((plugin) => (
                          <ReaderPluginManagementRow
                            key={plugin.id}
                            plugin={plugin}
                            strings={strings}
                            selected={selectedPluginId === plugin.id}
                            disabled={
                              settingsMutationKey ===
                              `reader-plugin:${plugin.id}`
                            }
                            onSelect={() => {
                              if (settingsActionBusy) return;
                              setSelectedPluginId(plugin.id);
                            }}
                            onToggle={(enabled) => {
                              void toggleReaderPlugin(plugin, enabled);
                            }}
                          />
                        ))}
                      </View>
                    )}
                  </SettingsSurface>

                  <MobileFeedbackSettingsCard />
                </>
              ) : null}

              {activeSection === "appearance" ? (
                <>
                <SettingsSurface
                  style={styles.rowShell}
                  contentStyle={styles.appearanceRow}
                >
                  <SettingsGroupHeader
                    icon="color-palette-outline"
                    title={strings.settings.appearance}
                    description={strings.settings.appearanceDescription}
                    pageTitle={shownPageTitle}
                  />
                  <SegmentedSetting
                    title={strings.settings.language}
                    subtitle={strings.settings.languageDescription}
                    options={appLanguageOptions}
                    value={appLanguage}
                    disabled={
                      settingsActionBusy &&
                      settingsMutationKey !== "app-language"
                    }
                    interactionLocked={
                      settingsMutationKey === "app-language"
                    }
                    onSelect={(value) => {
                      void selectAppLanguage(value);
                    }}
                  />
                  <SegmentedSetting
                    title={strings.settings.theme}
                    subtitle={strings.settings.themeDescription}
                    options={themeOptions}
                    value={themePreference}
                    disabled={
                      settingsActionBusy && settingsMutationKey !== "theme"
                    }
                    interactionLocked={settingsMutationKey === "theme"}
                    onSelect={(value) => {
                      void selectThemePreference(value);
                    }}
                  />
                  <SegmentedSetting
                    title={strings.settings.metadataLanguage}
                    subtitle={metadataLanguageSubtitle}
                    options={metadataLanguageOptions}
                    value={metadataLanguagePreference}
                    disabled={
                      settingsActionBusy &&
                      settingsMutationKey !== "metadata-language"
                    }
                    interactionLocked={
                      settingsMutationKey === "metadata-language"
                    }
                    onSelect={(value) => {
                      void selectMetadataLanguagePreference(value);
                    }}
                  />
                </SettingsSurface>

                <MobileLibrarySettingsCard />
                </>
              ) : null}

              {activeSection === "sources" ? (
                <>
                  <SettingsSurface
                    style={styles.sourceSectionShell}
                    contentStyle={styles.sourceSectionCard}
                  >
                    <SettingsGroupHeader
                      icon="server-outline"
                      title={strings.settings.installedSources}
                      description={strings.settings.installedSourcesDescription}
                      pageTitle={shownPageTitle}
                    />
                    {sourcesSectionLoading ? (
                      <View style={styles.emptyRow}>
                        <ActivityIndicator
                          size="small"
                          color={tokens.primary}
                        />
                        <NemuText
                          style={[
                            styles.emptyText,
                            { color: tokens.mutedForeground },
                          ]}
                        >
                          {strings.settings.loading}
                        </NemuText>
                      </View>
                    ) : sources.error ? (
                      <View style={styles.emptyRow}>
                        <Ionicons
                          name="alert-circle-outline"
                          size={22}
                          color={tokens.danger}
                        />
                        <NemuText
                          style={[
                            styles.emptyText,
                            { color: tokens.mutedForeground },
                          ]}
                        >
                          {describeMobileErrorDetail(
                            sources.error,
                            strings.browse.sourcesUnavailable,
                          )}
                        </NemuText>
                        <NemuButton
                          accessibilityLabel={strings.common.retry}
                          accessibilityState={{
                            disabled: !canRetryInstalledSourcesError,
                            busy: retryingInstalledSources || undefined,
                          }}
                          disabled={!canRetryInstalledSourcesError}
                          hapticFeedback={
                            canRetryInstalledSourcesError ? "press" : "none"
                          }
                          icon="refresh-outline"
                          loading={retryingInstalledSources}
                          onPress={retryInstalledSources}
                          size="icon-sm"
                          variant="secondary"
                        />
                      </View>
                    ) : displayedSources.length ? (
                      <View style={styles.sourceList}>
                        {displayedSources.map((source) => (
                          <SourceManagementRow
                            key={source.id}
                            source={source}
                            contextActions={sourceContextActions(source)}
                            iconUri={resolveMobileInstalledSourceIconUri(
                              source,
                              sourceIconIndex,
                            )}
                            strings={strings}
                            removing={removingSourceId === source.id}
                            toggling={
                              sourceDisabler.togglingSourceId === source.id
                            }
                            disabled={settingsActionBusy}
                            onQuickActions={() =>
                              openSourceQuickActions(source.id)
                            }
                            onBrowse={() => openSource(source)}
                            onToggleEnabled={(nextEnabled) => {
                              void toggleSourceEnabled(source, nextEnabled);
                            }}
                          />
                        ))}
                      </View>
                    ) : (
                      <View style={styles.emptyRow}>
                        <Ionicons
                          name="server-outline"
                          size={22}
                          color={tokens.mutedForeground}
                        />
                        <NemuText
                          style={[
                            styles.emptyText,
                            { color: tokens.mutedForeground },
                          ]}
                        >
                          {strings.settings.noSourceManagement}
                        </NemuText>
                      </View>
                    )}
                  </SettingsSurface>
                  <ExploreSettingsActionGroup
                    actions={[{
                      key: "import-source",
                      label: strings.settings.importSourceCardTitle,
                      busy: importingSource,
                      disabled: settingsActionBusy,
                      onPress: importSourcePackage,
                    }]}
                    footer={strings.settings.importSourceCardDescription}
                  />
                  <SourceUpdatesGroup
                    strings={strings}
                    disabled={settingsActionBusy}
                    pendingCount={availableSources.sourceUpdates.length}
                    updating={updatingSources || refreshingSources}
                    onUpdateNow={() => {
                      if (availableSources.sourceUpdates.length === 0) {
                        void refreshSources();
                        return;
                      }
                      setUpdatingSources(true);
                      void availableSources
                        .updateInstalledSources()
                        .catch((error) => reportSettingsError(error))
                        .finally(() => setUpdatingSources(false));
                    }}
                    onOpenDirectories={() => {
                      // In the split Source Directories is pushed in the
                      // detail column alone (its own stack, `SettingsScreen`);
                      // a push onto the Settings stack would slide the whole
                      // split, sidebar included.
                      if (presentation === "detail-pane" && onSelectSection) {
                        onSelectSection("directories");
                        return;
                      }
                      router.push(settingsSectionHref("directories"));
                    }}
                  />
                </>
              ) : null}

              {activeSection === "directories" ? (
                <SourceDirectoriesSection
                  strings={strings}
                  catalog={availableSources}
                  barItems={barItems}
                />
              ) : null}

              {activeSection === "data" ? (
                <>
                  <DownloadsSettingsRow strings={strings} disabled={settingsActionBusy} />
                  <MobileStorageBreakdown
                    clearAllBusy={
                      pendingClearMode === "cache" ||
                      dataManagement.clearingMode === "cache"
                    }
                    strings={strings}
                    onClearAllCache={confirmClearCache}
                  />
                  {mobileDesignExploreFlag ? (
                    <ExploreSettingsActionGroup
                      actions={[
                        {
                          key: "import-aidoku-backup",
                          label: strings.aidokuBackup.action,
                          busy: aidokuBackupImport.busy,
                          disabled: settingsActionBusy || aidokuBackupImport.busy,
                          onPress: aidokuBackupImport.start,
                        },
                      ]}
                      footer={strings.aidokuBackup.footer}
                    />
                  ) : (
                    <SettingsSurface style={styles.rowShell}>
                      <DataActionRow
                        icon="download-outline"
                        title={strings.aidokuBackup.title}
                        subtitle={strings.aidokuBackup.footer}
                        actionLabel={strings.settings.importSourceChooseFile}
                        busy={aidokuBackupImport.busy}
                        disabled={settingsActionBusy || aidokuBackupImport.busy}
                        onPress={aidokuBackupImport.start}
                      />
                    </SettingsSurface>
                  )}

                  {/* The storage breakdown above owns every cache action;
                      this card is only the full local reset. */}
                  {mobileDesignExploreFlag ? (
                    // Design-explore: the reset is a destructive row with
                    // what it resets as its footer, like the clears above.
                    <ExploreSettingsActionGroup
                      actions={[
                        {
                          key: "clear-all-data",
                          label: strings.settings.clearAllData,
                          destructive: true,
                          busy:
                            pendingClearMode === "all" ||
                            dataManagement.clearingMode === "all",
                          disabled: settingsActionBusy,
                          onPress: confirmClearAllData,
                        },
                      ]}
                      footer={strings.settings.clearAllDataDescription}
                    />
                  ) : (
                    <SettingsSurface style={styles.rowShell}>
                      <DataActionRow
                        icon="trash-outline"
                        title={strings.settings.clearAllData}
                        subtitle={strings.settings.clearAllDataDescription}
                        actionLabel={strings.common.clear}
                        busy={
                          pendingClearMode === "all" ||
                          dataManagement.clearingMode === "all"
                        }
                        disabled={settingsActionBusy}
                        destructive
                        onPress={confirmClearAllData}
                      />
                    </SettingsSurface>
                  )}

                  <MobilePrivacySettingsCard />

                  <View
                    onLayout={(event) => {
                      setAgentCardY(event.nativeEvent.layout.y);
                    }}
                  >
                    <MobileAgentStatusCard />
                  </View>
                </>
              ) : null}
            </>
          )}
        </View>
        {confirmationDetails ? (
          <MobileConfirmationSheet
            visible={confirmationVisible}
            title={confirmationDetails.title}
            description={confirmationDetails.description}
            subject={confirmationDetails.subject}
            iconName={confirmationDetails.iconName}
            cancelLabel={strings.common.cancel}
            confirmLabel={confirmationDetails.confirmLabel}
            confirmAccessibilityLabel={
              confirmationDetails.confirmAccessibilityLabel
            }
            loading={confirmationDetails.loading}
            destructive={confirmationDetails.destructive}
            onCancel={() => {
              setClearCloudData(false);
              dismissSettingsConfirmation(
                shouldReopenMobileSourceSettingsAfterConfirmation({
                  activeSection,
                  confirmation,
                  sourceAvailable: selectedSource !== null,
                }),
              );
            }}
            onDismiss={handleConfirmationDismiss}
            onConfirm={runConfirmedAction}
          >
            {operationError ? (
              <MobileInlineErrorBanner
                title={strings.settings.settingsActionFailed}
                detail={operationError}
                dismissLabel={strings.common.clear}
                onDismiss={() => setOperationError(null)}
              />
            ) : null}
            {confirmation?.type === "clear-all-data" &&
            mobileSyncConfig.configured ? (
              <ClearCloudDataOption
                checked={clearCloudData}
                disabled={confirmationDetails.loading}
                strings={strings}
                onToggle={() => {
                  setClearCloudData((current) => !current);
                }}
              />
            ) : null}
          </MobileConfirmationSheet>
        ) : null}
        {quickActionSource ? (
          <QuickActionSheet
            visible={quickActionVisible}
            variant="icon"
            title={sourceName(quickActionSource)}
            image={quickActionIconUri}
            actions={sourceQuickActions}
            testID="SettingsSourceQuickActionSheet"
            onClose={closeSourceQuickActions}
            onDismiss={handleSourceQuickActionsDismissed}
          />
        ) : null}
        {selectedSource ? (
          <MobileInstalledSourceSettingsSheet
            source={selectedSource}
            iconUri={resolveMobileInstalledSourceIconUri(
              selectedSource,
              sourceIconIndex,
            )}
            strings={strings}
            visible={
              activeSection === "sources" && sourceSettingsSheetVisible
            }
            disabled={settingsActionBusy}
            settings={selectedSourceSchema}
            values={selectedSourceSettings.displayData}
            loading={selectedSourceSettings.loading}
            error={selectedSourceSettings.error ?? operationError}
            navigationResetKey={getMobileSourceSettingsNavigationResetKey(
              selectedSourceKey,
              selectedSourceSettingsKeys,
            )}
            loginCapabilities={selectedSourceLoginCapabilities}
            retryDisabled={!canRetrySelectedSourceSettingsError}
            retrying={retryingSelectedSourceSettings}
            onClose={() => setSourceSettingsSheetVisible(false)}
            onDismiss={handleSourceSettingsDismiss}
            onRetry={retrySelectedSourceSettings}
            onReset={() => {
              if (!selectedSourceKey || !selectedRuntimeSource) return;
              void runSettingsMutation(
                `source-settings-reset:${selectedSourceKey}`,
                async () => {
                  try {
                    await resetMobileSourceRuntimeSettings({
                      source: selectedRuntimeSource,
                      clearSandbox: clearMobileAidokuSandboxDataForSource,
                      resetProfileSettings:
                        selectedSourceSettings.resetSettings,
                    });
                    await hapticConfirm();
                  } catch (error) {
                    await reportSettingsError(error);
                  }
                },
              );
            }}
            onAction={handleSelectedSourceAction}
            onLogin={loginToSelectedSource}
            onLogout={(setting) => {
              if (
                !queueSourceSettingsConfirmation({
                  type: "source-logout",
                  setting,
                })
              ) {
                return;
              }
              setOperationError(null);
            }}
            onChange={(key, value, setting) => {
              if (!selectedSourceKey) return;
              void runSettingsMutation(
                `source-settings-value:${selectedSourceKey}:${key}`,
                async () => {
                  try {
                    await selectedSourceSettings.setSetting(key, value);
                    if (setting.notification) {
                      const operationError =
                        await executeSelectedSourceSettingOperation(
                          {
                            kind: "notification",
                            notification: setting.notification,
                          },
                          { ...selectedSourceSettings.data, [key]: value },
                        );
                      if (operationError) throw new Error(operationError);
                    }
                    if (!sourceSettingRequestsDataRefresh(setting)) return;
                    await reloadSelectedSourceSettingScopes(setting);
                  } catch {
                    await reportSettingsError(
                      new Error(strings.settings.sourceSettingsActionFailed),
                    );
                  }
                },
              );
            }}
          />
        ) : null}
        {selectedPlugin ? (
          <MobileReaderPluginSettingsSheet
            plugin={selectedPlugin}
            strings={strings}
            visible={activeSection === "reader"}
            disabled={settingsActionBusy}
            loading={readerPlugins.loading}
            error={readerPlugins.error}
            retryDisabled={!canRetryReaderPluginSettingsError}
            retrying={retryingReaderPlugins}
            onClose={() => setSelectedPluginId(null)}
            onRetry={retryReaderPlugins}
            onReset={() => {
              void runSettingsMutation(
                `reader-plugin-reset:${selectedPlugin.id}`,
                async () => {
                  try {
                    await readerPlugins.resetPluginValues(selectedPlugin.id);
                    await hapticConfirm();
                  } catch (error) {
                    await reportSettingsError(error);
                  }
                },
              );
            }}
            onChange={(key, value) => {
              void runSettingsMutation(
                `reader-plugin-value:${selectedPlugin.id}:${key}`,
                async () => {
                  try {
                    await readerPlugins.setPluginValue(
                      selectedPlugin.id,
                      key,
                      value,
                    );
                  } catch {
                    await hapticError();
                  }
                },
              );
            }}
          />
        ) : null}
        <MobileAboutSheet
          visible={aboutOpen}
          onClose={() => setAboutOpen(false)}
        />
      </>
  );

  return (
    <>
      {presentation === "detail-pane" ? null : (
        <Stack.Screen
          options={{
            title: presentation === "list-pane" ? strings.nav.settings : settingsTitle,
            // In the split a pushed `settings/[section]` route (a compact
            // push kept through a resize, or a deep link) is the selection,
            // not a page: the detail column's first page has no Back, and
            // neither the stack's Back nor its edge swipe may pop the route
            // out from under the split; the detail column's own stack pops
            // its pages (Source Directories). Always set, so leaving the
            // split restores them (`setOptions` merges).
            headerBackVisible: !inSplit,
            gestureEnabled: !inSplit,
            // Always set, so leaving the split (a Duo rotated back to
            // portrait) clears the probe: `setOptions` merges, and a probe
            // left over from the split hid the bar's own title.
            headerTitle: onBarTitleCenter
              ? () => (
                  <SettingsBarTitleProbe
                    revision={barTitleRevision}
                    onCenter={onBarTitleCenter}
                  />
                )
              : undefined,
          }}
        />
      )}
      {activeSection === "sources" && barItems ? (
        <Stack.Toolbar placement="right">
          {renderNemuNativeToolbarButtons([{
            icon: "plus",
            label: strings.settings.addSource,
            disabled: settingsActionBusy,
            // Browse's Add Sources sheet is local to that screen: file a
            // one-shot request it consumes once focused, then switch tabs.
            onPress: () => {
              requestMobileAddSourceSheet();
              router.push("/browse");
            },
          }])}
        </Stack.Toolbar>
      ) : null}
      <PageListScaffold
        // A newly selected section starts at UIKit's adjusted top. Resetting
        // to offset 0 scrolls past the transparent header's automatic inset.
        key={activeSection ?? "settings-root"}
        nativeHeader
        data={NO_SETTINGS_ROWS}
        renderItem={renderNoSettingsRow}
        listRef={settingsPaneListRef}
        onRefresh={onRefreshSettings}
        refreshDisabled={settingsActionBusy}
        refreshLabel={strings.settings.refreshSources}
        refreshing={refreshingSources}
        contentContainerStyle={[paneContentStyle, styles.settingsContent]}
        ListHeaderComponent={settingsBody}
      />
    </>
  );
}

type SettingsStackEvent = { data?: { state?: MobileSettingsStackState } };
/** The parts of the screen's (Settings stack) navigation the collapse uses. */
type SettingsStackNavigation = {
  getState: () => MobileSettingsStackState | undefined;
  dispatch: (action: { type: "RESET"; payload: MobileSettingsStackState }) => void;
  setParams: (params: Record<string, string | undefined>) => void;
  addListener: (event: "state" | "transitionEnd", callback: (event: SettingsStackEvent) => void) => () => void;
};

/**
 * The top route being re-pushed for in this commit, so two screen instances
 * that both read as the top (two routes of one section) push once. Cleared
 * after the commit's layout effects, so a later collapse on the same route
 * pushes again.
 */
let lastCollapsedTopKey: string | undefined;

/**
 * The split's page survives its collapse to one column (a Duo rotating or
 * folding to a narrow window), as UISplitViewController's secondary does:
 * the selection the split showed in its detail column becomes routes, so
 * Back and the edge swipe then go Source Directories → Installed Sources →
 * Settings. The routes are pushed without animation (the page is already on
 * screen: the collapsing screen renders the selection in place until the
 * push lands, `getMobileSettingsPrimaryPane`), and each clears its
 * `MOBILE_SETTINGS_RESTORED_PARAM` once in place so its own pop and swipe
 * animate again. Back to a split, the top route renders the split with its
 * section in the detail column and no stack Back (`headerBackVisible`).
 */
function useSettingsCollapseKeepsPage({
  section,
  selected,
  setSelected,
  split,
}: {
  section: SettingsSectionId | null;
  selected: SettingsSectionId | null;
  setSelected: (next: SettingsSectionId | null) => void;
  split: boolean;
}) {
  const navigation = useNavigation() as unknown as SettingsStackNavigation;
  const params = useLocalSearchParams();
  const restored = isMobileSettingsRestoredPush(params);
  const wasSplit = useRef(split);
  // This screen pushed its selection; it drops it once it is no longer the
  // top (the push has landed over it), so going back to it shows its own page.
  const handedOff = useRef(false);

  // Layout effect: the push goes out in the same frame as the collapse.
  useLayoutEffect(() => {
    const was = wasSplit.current;
    wasSplit.current = split;
    if (!was || split) return;
    const state = navigation.getState();
    if (!state) return;
    if (!isMobileSettingsStackTop(state, section)) {
      // Covered (another page over Settings): nothing on screen to keep;
      // come back to this route's own page.
      if (selected) setSelected(null);
      return;
    }
    const plan = planMobileSettingsSplitCollapse({
      routeSections: getMobileSettingsStackSections(state),
      shown: selected ?? section,
    });
    if (!plan) return;
    const topKey = state.routes[state.index]?.key;
    if (topKey !== undefined && topKey === lastCollapsedTopKey) return;
    lastCollapsedTopKey = topKey;
    void Promise.resolve().then(() => {
      lastCollapsedTopKey = undefined;
    });
    handedOff.current = true;
    navigation.dispatch({ type: "RESET", payload: applyMobileSettingsCollapsePlan(state, plan) });
  }, [navigation, section, selected, setSelected, split]);

  useEffect(
    () =>
      navigation.addListener("state", (event) => {
        const state = event.data?.state;
        if (!handedOff.current || !state || isMobileSettingsStackTop(state, section)) return;
        handedOff.current = false;
        setSelected(null);
      }),
    [navigation, section, setSelected],
  );

  // A route pushed by a collapse: unanimated only for that push. Once it is
  // in place, the pages of its chain go in beneath it (Installed Sources under
  // Source Directories) and its param is cleared, in one RESET.
  useEffect(() => {
    if (!restored) return;
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      const state = navigation.getState();
      const next = state && section ? completeMobileSettingsRestoredStack(state, section) : null;
      if (next) navigation.dispatch({ type: "RESET", payload: next });
      else navigation.setParams({ [MOBILE_SETTINGS_RESTORED_PARAM]: undefined });
    };
    const state = navigation.getState();
    // Not the top (covered since): it never animates in; its own pop comes later.
    if (state && !isMobileSettingsStackTop(state, section)) {
      settle();
      return;
    }
    // On top: once the (instant) push has finished. The timer only backs up a
    // transitionEnd that went out before this effect subscribed.
    const unsubscribe = navigation.addListener("transitionEnd", settle);
    const fallback = setTimeout(settle, 1000);
    return () => {
      unsubscribe();
      clearTimeout(fallback);
    };
  }, [navigation, restored, section]);
}

/**
 * Settings on any width: push navigation on compact widths, a section list
 * beside the selected section on regular ones.
 */
export function SettingsScreen({
  section = null,
}: {
  section?: SettingsSectionId | null;
}) {
  const { tokens } = useNemuTheme();
  const params = useLocalSearchParams<{ focus?: string | string[] }>();
  const focus = Array.isArray(params.focus) ? params.focus[0] : params.focus;
  const gutters = useMobilePageGutters();
  const [selected, setSelected] = useState<SettingsSectionId | null>(null);
  const { containerRef, onContainerLayout, layout } = useMobileSplitPaneLayout(
    MOBILE_SETTINGS_SPLIT_OPTIONS,
  );
  const split = layout.mode === "split" ? layout : null;
  const detailSection = resolveMobileSettingsSplitSelection({
    selected,
    routeSection: section,
    focus,
  });
  const primaryPane = getMobileSettingsPrimaryPane(section, split ? null : selected);
  useSettingsCollapseKeepsPage({ section, selected, setSelected, split: split !== null });
  const padding = getMobileSplitPanePadding({
    pageGutters: gutters,
    innerGutter: MOBILE_SETTINGS_SPLIT_INNER_GUTTER,
  });

  const strings = getMobileStrings(useMobileLanguageSettings().appLanguage);
  const { verticalBarSide, regularWidth, width: windowWidth } = useMobileAdaptiveLayout();
  const { fontScale } = useWindowDimensions();
  // One column on a regular-width window (a tablet in portrait): the page
  // keeps to a readable column rather than spanning the screen.
  const pagePadding = useMemo(
    () => getMobileReadableGutters({ containerWidth: windowWidth, gutters, regularWidth, fontScale }),
    [fontScale, gutters, regularWidth, windowWidth],
  );
  const columnTitles = getMobileSettingsSplitColumnTitles({
    split: split !== null,
    platform: Platform.OS,
    isPad: Platform.OS === "ios" && Platform.isPad,
    verticalBar: verticalBarSide !== null,
  });
  const [barTitleCenterY, setBarTitleCenterY] = useState<number | null>(null);
  const window = useWindowDimensions();
  // The bar moves when the window, its side, the safe area or its own height
  // changes (the last two settle late on a cold launch).
  const insets = useSafeAreaInsets();
  const headerHeight = useContext(HeaderHeightContext) ?? 0;
  const barTitleRevision = [
    `${window.width}x${window.height}`,
    verticalBarSide ?? "top",
    split?.alignment ?? "single",
    insets.top,
    headerHeight,
  ].join(":");

  // The detail column is a navigation stack of its own, as a split view's
  // secondary column: its pages are the selection's chain (Source Directories
  // pushed over Installed Sources), so pushing and popping one slides that
  // column alone. Its Back is a bar item (the column has no bar of its own:
  // the Settings bar spans both columns); its edge swipe is the column's.
  const columnPages = getMobileSettingsPageChain(detailSection);
  const columnPushed = split !== null && columnPages.length > 1;
  const columnParent = columnPages[columnPages.length - 2] ?? null;
  const popColumn = () => {
    if (columnParent) setSelected(columnParent);
  };
  useEffect(() => {
    if (Platform.OS !== "android" || !columnPushed || !columnParent) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setSelected(columnParent);
      return true;
    });
    return () => subscription.remove();
  }, [columnParent, columnPushed]);

  const detailShown = split ? detailSection : (selected ?? section);
  // Signed out or deleted from the Account page: the split's detail column
  // goes back to the default section and the account row is deselected (the
  // page itself dismisses an `account` route).
  const leaveAccountSelection = useCallback(() => {
    setSelected((current) => (current === "account" ? null : current));
  }, []);

  const renderDetailPage = (page: SettingsSectionId | null, top: boolean) =>
    page === "account" ? (
      // The Account page (its own screen): the detail column's section in
      // the split, the pushed page in one column, padded as the sections.
      <AccountScreen
        presentation={split ? "detail-pane" : "page"}
        paneContentStyle={split ? padding.trailing : pagePadding}
        onLeft={leaveAccountSelection}
      />
    ) : (
      <SettingsScreenContent
        section={page}
        presentation={split ? "detail-pane" : "page"}
        onSelectSection={setSelected}
        paneContentStyle={split ? padding.trailing : pagePadding}
        columnTitled={columnTitles !== null}
        barItems={top}
      />
    );

  const pose = useMobilePoseTransition();
  const poseLayout = useMobilePoseLayout();
  const listPane = split || primaryPane === "list" ? (
    <Animated.View
      key="list"
      layout={poseLayout}
      entering={pose.entering}
      exiting={pose.exiting}
      style={
        split
          ? [
              styles.pane,
              { width: split.leading.width },
              split.alignment === "flat"
                ? {
                    borderEndWidth: StyleSheet.hairlineWidth,
                    borderEndColor: tokens.border,
                  }
                : null,
            ]
          : styles.fill
      }
    >
      <SettingsScreenContent
        presentation={split ? "list-pane" : "page"}
        selectedSection={split ? getMobileSettingsSplitHighlightedRow(detailSection) : null}
        onSelectSection={setSelected}
        paneContentStyle={split ? padding.leading : pagePadding}
        onBarTitleCenter={columnTitles ? setBarTitleCenterY : undefined}
        barTitleRevision={barTitleRevision}
      />
    </Animated.View>
  ) : null;
  const detailPane = split || primaryPane === "detail" ? (
    <Animated.View
      key="detail"
      layout={poseLayout}
      entering={pose.entering}
      exiting={pose.exiting}
      style={split ? [styles.pane, { width: split.trailing.width }] : styles.fill}
    >
      {split ? (
        // Keyed by its root: picking another section (also while a page is
        // pushed) replaces the column's stack outright, with no pop sliding
        // the new section in; a page pushed over the same root slides.
        <ScreenStack key={columnPages[0]} style={styles.fill}>
          {columnPages.map((page, index) => {
            const top = index === columnPages.length - 1;
            return (
              <ScreenStackItem
                key={page}
                screenId={`settings-column-${page}`}
                headerConfig={{ hidden: true }}
                gestureEnabled={index > 0}
                fullScreenSwipeEnabled={MOBILE_STACK_FULL_SCREEN_GESTURE_OPTIONS.fullScreenGestureEnabled}
                // The column's Back, swipe or Android back took it off the
                // stack: the page under it is the selection again.
                onDismissed={index > 0 ? popColumn : undefined}
                style={StyleSheet.absoluteFill}
                contentStyle={{ backgroundColor: tokens.background }}
              >
                {renderDetailPage(page, top)}
              </ScreenStackItem>
            );
          })}
        </ScreenStack>
      ) : (
        renderDetailPage(detailShown, true)
      )}
    </Animated.View>
  ) : null;

  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      {columnPushed ? (
        // First in the bar's leading items (in a vertical bar too).
        <Stack.Toolbar placement="left">
          {renderNemuNativeToolbarButtons([
            {
              icon: "chevron.backward",
              label: formatMobileString(strings.common.backTo, {
                title: settingsSectionTitle(strings, columnParent),
              }),
              onPress: popColumn,
            },
          ])}
        </Stack.Toolbar>
      ) : null}
      <View
        ref={containerRef}
        onLayout={onContainerLayout}
        style={[
          styles.fill,
          { backgroundColor: tokens.background },
          split ? styles.splitRow : null,
        ]}
      >
        {listPane}
        {split && split.gutter > 0 ? (
          // The fold band: nothing is drawn or tappable on it.
          <View key="fold" style={{ width: split.gutter }} />
        ) : null}
        {detailPane}
        {split && columnTitles && barTitleCenterY !== null ? (
          <SettingsSplitColumnTitles
            alignment={columnTitles}
            centerY={barTitleCenterY}
            columns={[
              { key: "list", title: strings.nav.settings, ...split.leading, ...padding.leading },
              {
                key: "detail",
                title: settingsSectionTitle(strings, detailSection),
                ...split.trailing,
                ...padding.trailing,
                // Installed Sources and Source Directories put their Add
                // button in the bar.
                trailingItems:
                  detailSection === "sources" ||
                  (detailSection === "directories" && mobileSourceDirectoryPromptAvailable)
                    ? 1
                    : 0,
              },
            ]}
          />
        ) : null}
      </View>
    </LayoutAnimationConfig>
  );
}

const styles = StyleSheet.create({
  experimentalPage: {
    gap: 8,
  },
  experimentalFooter: {
    paddingHorizontal: 14,
    fontSize: 13,
    lineHeight: 18,
  },
  fill: {
    flex: 1,
  },
  splitRow: {
    flexDirection: "row",
  },
  barTitleProbe: {
    width: 1,
    height: COLUMN_TITLE_LINE_HEIGHT,
  },
  columnTitle: {
    position: "absolute",
  },
  columnTitleText: {
    fontSize: 17,
    lineHeight: COLUMN_TITLE_LINE_HEIGHT,
    fontWeight: nemuFontWeight.semibold,
  },
  columnTitleCentered: {
    textAlign: "center",
  },
  pane: {
    height: "100%",
  },
  settingsSurface: {
    overflow: "hidden",
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  list: {
    gap: 12,
  },
  menuGroup: {
    gap: 8,
  },
  menuRowShell: {
    minHeight: 68,
    borderRadius: radius.lg,
  },
  menuRowContent: {
    justifyContent: "center",
  },
  menuRow: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  menuIcon: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  menuText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  menuTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: nemuFontWeight.medium,
  },
  menuSubtitle: {
    fontSize: 13,
    lineHeight: 17,
  },
  settingsContent: { paddingTop: 8 },
  // A pressable row of a padded card reaches the card's edges, so its press
  // fill does too (clipped to the card's corners); its hairline stays on the
  // card's inset.
  groupRowBleed: {
    marginHorizontal: -MOBILE_SETTINGS_GROUP_INSET,
  },
  groupRowHairline: {
    position: "absolute",
    top: 0,
    left: MOBILE_SETTINGS_GROUP_INSET,
    right: MOBILE_SETTINGS_GROUP_INSET,
    height: StyleSheet.hairlineWidth,
  },
  settingsActionRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
    paddingVertical: 12,
  },
  settingsActionLabel: {
    flex: 1,
    fontSize: 15,
  },
  exploreActionLabel: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: nemuFontWeight.medium,
  },
  directoryHeading: {
    gap: 10,
    paddingBottom: 16,
  },
  directorySource: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
  },
  directorySourceName: {
    flex: 1,
    fontSize: 16,
  },
  directoryRows: {
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
  },
  rowShell: {
    minHeight: 68,
    borderRadius: radius.lg,
  },
  readerRow: {
    gap: 12,
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
    paddingVertical: 12,
  },
  pageSpacingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginHorizontal: -MOBILE_SETTINGS_GROUP_INSET,
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  pageSpacingTitle: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: nemuFontWeight.semibold,
  },
  appearanceRow: {
    gap: 14,
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
    paddingVertical: 12,
  },
  dataManagementCard: {
    gap: 12,
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
    paddingVertical: 12,
  },
  aboutShell: {
    minHeight: 50,
    borderRadius: radius.xl,
  },
  aboutContent: {
    justifyContent: "center",
  },
  aboutRow: {
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingHorizontal: 12,
  },
  aboutIcon: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  aboutTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: ABOUT_ROW_FONT_SIZE,
    lineHeight: 18,
    fontWeight: nemuFontWeight.medium,
  },
  // The radius scale's group corner (design-explore).
  exploreSurface: MOBILE_EXPLORE_GROUP_SHAPE,
  exploreInnerRows: {
    gap: 0,
  },
  exploreInnerRow: {
    borderWidth: 0,
    borderRadius: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 0,
  },
  // Design-explore: one inset down a card of switches. The rows bleed to the
  // card's trailing edge, so a row's hairline runs from its title to the
  // group's edge (as in the Settings list); the title starts on the card's
  // inset, where the heading's glyph is drawn, and the switch ends on it.
  exploreSwitchRows: {
    marginRight: -MOBILE_SETTINGS_GROUP_INSET,
  },
  exploreSwitchRow: {
    minHeight: 0,
    paddingLeft: 0,
    paddingRight: MOBILE_SETTINGS_GROUP_INSET,
  },
  // The heading's gap above and the card's padding below already space the
  // row; its own padding there doubled them.
  exploreSwitchRowFirst: {
    paddingTop: 0,
  },
  exploreSwitchRowLast: {
    paddingBottom: 0,
  },
  // The plugin list bleeds to the card edge: its icons start on the group's
  // inset and its chevron ends on it, as the switches of the cards around it.
  // The heading's glyph is drawn (not its box) on the group's inset; the
  // title keeps its column after the box.
  exploreHeaderGlyph: {
    marginLeft: -(MOBILE_SETTINGS_GLYPH.box - MOBILE_SETTINGS_GLYPH.size) / 2,
  },
  exploreInnerRowFirst: {
    borderTopWidth: 0,
  },
  // The pressable fills the row up to the switch, so its padding is the row's.
  directoryRow: {
    paddingVertical: 0,
  },
  directoryRowMainContainer: {
    flex: 1,
    minWidth: 0,
    alignSelf: "stretch",
  },
  directoryRowMain: {
    flex: 1,
    justifyContent: "center",
    paddingVertical: 10,
  },
  exploreDirectoryRow: {
    borderWidth: 0,
    borderRadius: 0,
    paddingLeft: 0,
    paddingRight: MOBILE_SETTINGS_GROUP_INSET,
  },
  exploreDirectoryRowMain: {
    paddingLeft: MOBILE_SETTINGS_GROUP_INSET,
  },
  exploreCaption: {
    fontSize: 13,
    lineHeight: 18,
  },
  readerHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  iconFrame: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: nemuFontWeight.semibold,
  },
  rowSubtitle: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 17,
  },
  settingBlock: {
    gap: 8,
  },
  settingCopy: {
    gap: 2,
  },
  settingTitle: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: nemuFontWeight.medium,
  },
  settingSubtitle: {
    fontSize: 12,
    lineHeight: 16,
  },
  dataActions: {
    gap: 8,
  },
  dataAction: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  // `DataActionRow` is its card's only content, so the card is its frame.
  dataResetAction: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
  },
  dataActionText: {
    flex: 1,
    minWidth: 0,
  },
  dataActionButton: {
    minWidth: 92,
  },
  nativeSegmentedShell: {
    minHeight: 34,
    justifyContent: "center",
  },
  nativeSegmentedIOSContainer: {
    minHeight: 34,
    position: "relative",
  },
  nativeSegmentedAccessibilityOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: "row",
  },
  nativeSegmentedAccessibilityOption: {
    flex: 1,
  },
  nativeSegmentedHost: {
    width: "100%" as const,
    minHeight: 34,
  },
  nativeSegmented: {
    width: "100%" as const,
    minHeight: 34,
  },
  sourceList: {
    marginHorizontal: -MOBILE_SETTINGS_GROUP_INSET,
    marginBottom: -8,
  },
  sourceSectionShell: {
    borderRadius: radius.lg,
  },
  sourceSectionCard: {
    gap: 10,
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
    paddingVertical: 12,
  },
  pluginSectionShell: {
    borderRadius: radius.lg,
  },
  pluginSectionCard: {
    gap: 10,
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
    paddingVertical: 12,
  },
  pluginEmbeddedList: {
    marginHorizontal: -MOBILE_SETTINGS_GROUP_INSET,
    marginBottom: -8,
  },
  sourceEmbeddedRow: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    // One inset on both edges, the card header's: the switch's trailing edge
    // lines up with the Add button above it.
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
    paddingVertical: 10,
  },
  sourceMainContainer: {
    flex: 1,
    minWidth: 0,
  },
  sourceMain: {
    width: "100%" as const,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  disabledMain: {
    opacity: 0.62,
  },
  // A source the user switched off reads as off through its own content: the
  // icon and both text lines dim, and the switch says why.
  disabledSourceMain: {
    opacity: 0.4,
  },
  sourceText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  sourceTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sourceTitle: {
    minWidth: 0,
    flexShrink: 1,
  },
  sourceActions: {
    minWidth: 74,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
  },
  emptyRow: {
    minHeight: 78,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: MOBILE_SETTINGS_GROUP_INSET,
    paddingVertical: 16,
  },
  emptyText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  cloudClearOption: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  cloudClearCheck: {
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cloudClearCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  cloudClearTitle: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: nemuFontWeight.semibold,
  },
  cloudClearDescription: {
    fontSize: 12,
    lineHeight: 17,
  },
});
