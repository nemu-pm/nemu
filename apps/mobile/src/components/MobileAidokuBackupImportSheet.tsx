import { StyleSheet, View } from "react-native";
import {
  MobileAidokuBackupImportNativeSheet,
  mobileAidokuBackupImportNativeSheetAvailable,
} from "@/components/MobileAidokuBackupImportNativeSheet";
import { MobileConfirmationSheet } from "@/components/MobileConfirmationSheet";
import { MobileSheetSelectionIndicator } from "@/components/MobileSheetSelectionIndicator";
import {
  formatAidokuBackupCount,
  type MobileAidokuBackupImportSheetController,
} from "@/components/useMobileAidokuBackupImport";
import {
  nemuColorWithAlpha,
  nemuFontWeight,
  NemuPressable,
  nemuSheetMetrics,
  NemuText,
  radius,
  useMobileNativeSheetTheme,
} from "@/design-system";
import { aidokuImportPlanHasChanges } from "@/lib/aidokuBackup/importPlan";
import { formatMobileList, formatMobileString, type MobileStrings } from "@/lib/mobileI18n";
import { formatMobileInteger } from "@/lib/mobileLocaleFormat";

function SummaryRow({ label, value, detail }: { label: string; value: number; detail?: string | null }) {
  const { tokens } = useMobileNativeSheetTheme();
  return (
    <View style={styles.summaryRow}>
      <View style={styles.summaryCopy}>
        <NemuText density="compact" style={[styles.summaryLabel, { color: tokens.foreground }]}>
          {label}
        </NemuText>
        {detail ? (
          <NemuText density="compact" style={[styles.summaryDetail, { color: tokens.mutedForeground }]}>
            {detail}
          </NemuText>
        ) : null}
      </View>
      <NemuText density="compact" style={[styles.summaryValue, { color: tokens.foreground }]}>
        {formatMobileInteger(value)}
      </NemuText>
    </View>
  );
}

/** What an Aidoku backup adds, confirmed before anything is written. */
export function MobileAidokuBackupImportSheet({
  strings,
  controller,
}: {
  strings: MobileStrings;
  controller: MobileAidokuBackupImportSheetController;
}) {
  const { tokens } = useMobileNativeSheetTheme();
  const { pending, plan, importing, addDirectories } = controller;
  if (!pending || !plan) return null;
  const s = strings.aidokuBackup;
  const notes = [
    plan.titlesNotInstalled > 0
      ? formatAidokuBackupCount(plan.titlesNotInstalled, s.notInstalledOne, s.notInstalledOther)
      : null,
    plan.missingSources.length > 0
      ? formatMobileString(s.missingSources, {
          sources: plan.missingSources.map((source) => source.sourceId).join(", "),
        })
      : null,
  ].filter((note): note is string => note !== null);

  if (mobileAidokuBackupImportNativeSheetAvailable) {
    return <MobileAidokuBackupImportNativeSheet strings={strings} controller={controller} notes={notes} />;
  }
  return (
    <MobileConfirmationSheet
      visible={controller.visible}
      title={s.title}
      description={s.confirmDescription}
      iconName="download-outline"
      cancelLabel={strings.common.cancel}
      confirmLabel={s.confirm}
      confirmAccessibilityLabel={s.title}
      loading={importing}
      confirmDisabled={!aidokuImportPlanHasChanges(plan)}
      onCancel={controller.onCancel}
      onDismiss={controller.onDismiss}
      onConfirm={controller.onConfirm}
    >
      <View style={[styles.summary, { backgroundColor: tokens.muted }]}>
        <SummaryRow
          label={s.titlesLabel}
          value={plan.library.length}
          detail={
            plan.libraryExisting > 0
              ? formatAidokuBackupCount(plan.libraryExisting, s.existingTitlesOne, s.existingTitlesOther)
              : null
          }
        />
        <SummaryRow
          label={s.collectionsLabel}
          value={plan.collectionsToCreate.length}
          detail={
            plan.collectionsMatched > 0
              ? formatAidokuBackupCount(plan.collectionsMatched, s.matchedCollectionsOne, s.matchedCollectionsOther)
              : null
          }
        />
        <SummaryRow label={s.chaptersLabel} value={plan.chapterProgress.length} />
      </View>
      {pending.directories.length > 0 ? (
        <NemuPressable
          accessibilityLabel={s.addDirectories}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: addDirectories, disabled: importing }}
          disabled={importing}
          hapticFeedback="selection"
          onPress={controller.onToggleDirectories}
          pressedScale={0.985}
          style={[
            styles.option,
            nemuSheetMetrics.twoLineRowLayout,
            {
              backgroundColor: addDirectories ? nemuColorWithAlpha(tokens.primary, 0.07) : tokens.muted,
              borderColor: addDirectories ? tokens.primary : tokens.border,
              opacity: importing ? 0.72 : 1,
            },
          ]}
        >
          <MobileSheetSelectionIndicator
            kind="checkbox"
            checked={addDirectories}
            color={tokens.primary}
            iosStyle={styles.optionCheck}
          />
          <View style={styles.optionCopy}>
            <NemuText
              density="compact"
              style={[styles.optionTitle, nemuSheetMetrics.twoLineRowTitle, { color: tokens.foreground }]}
            >
              {s.addDirectories}
            </NemuText>
            <NemuText
              density="compact"
              style={[styles.optionDescription, nemuSheetMetrics.twoLineRowSupporting, { color: tokens.mutedForeground }]}
            >
              {formatMobileList(pending.directories.map((directory) => directory.name), strings)}
            </NemuText>
          </View>
        </NemuPressable>
      ) : null}
      {notes.map((note) => (
        <NemuText key={note} variant="caption" style={[styles.note, { color: tokens.mutedForeground }]}>
          {note}
        </NemuText>
      ))}
    </MobileConfirmationSheet>
  );
}

const styles = StyleSheet.create({
  summary: {
    borderRadius: radius.lg,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  summaryRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 6,
  },
  summaryCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  summaryLabel: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: nemuFontWeight.medium,
  },
  summaryDetail: {
    fontSize: 12,
    lineHeight: 16,
  },
  summaryValue: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: nemuFontWeight.semibold,
    fontVariant: ["tabular-nums"],
  },
  option: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  optionCheck: {
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  optionCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  optionTitle: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: nemuFontWeight.semibold,
  },
  optionDescription: {
    fontSize: 12,
    lineHeight: 17,
  },
  note: {
    textAlign: "center",
  },
});
