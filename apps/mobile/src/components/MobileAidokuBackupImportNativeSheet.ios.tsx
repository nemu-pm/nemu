import {
  HStack as SwiftHStack,
  Section as SwiftSection,
  Spacer as SwiftSpacer,
  Text as SwiftText,
  Toggle as SwiftToggle,
  VStack as SwiftVStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  disabled as swiftDisabled,
  font,
  foregroundStyle,
  listRowBackground,
  monospacedDigit,
} from "@expo/ui/swift-ui/modifiers";
import { aidokuImportPlanHasChanges } from "@/lib/aidokuBackup/importPlan";
import { hapticPress, hapticSelection } from "@/lib/haptics";
import { formatMobileList } from "@/lib/mobileI18n";
import { formatMobileInteger } from "@/lib/mobileLocaleFormat";
import type { MobileAidokuBackupImportNativeSheetProps } from "./MobileAidokuBackupImportNativeSheet.types";
import { MobileNativeFormSheet } from "./MobileNativeFormSheet";
import { nativeGroupedRowColors } from "./MobileNativeFormSheetColors";
import { formatAidokuBackupCount } from "./useMobileAidokuBackupImport";

export const mobileAidokuBackupImportNativeSheetAvailable = true;

function CountRow({ label, value, detail }: { label: string; value: number; detail?: string | null }) {
  return (
    <SwiftHStack
      spacing={12}
      modifiers={[listRowBackground(nativeGroupedRowColors.rowBackground), accessibilityElement("combine")]}
    >
      <SwiftVStack alignment="leading" spacing={2}>
        <SwiftText modifiers={[foregroundStyle(nativeGroupedRowColors.text)]}>{label}</SwiftText>
        {detail ? (
          <SwiftText
            modifiers={[font({ textStyle: "subheadline" }), foregroundStyle(nativeGroupedRowColors.detail)]}
          >
            {detail}
          </SwiftText>
        ) : null}
      </SwiftVStack>
      <SwiftSpacer />
      <SwiftText modifiers={[foregroundStyle(nativeGroupedRowColors.detail), monospacedDigit()]}>
        {formatMobileInteger(value)}
      </SwiftText>
    </SwiftHStack>
  );
}

/** What an Aidoku backup adds, as a native form sheet: ✕ and ✓ in the bar. */
export function MobileAidokuBackupImportNativeSheet({
  strings,
  controller,
  notes,
}: MobileAidokuBackupImportNativeSheetProps) {
  const { pending, plan, importing, addDirectories } = controller;
  if (!pending || !plan) return null;
  const s = strings.aidokuBackup;
  return (
    <MobileNativeFormSheet
      visible={controller.visible}
      onClose={() => {
        if (!importing) controller.onCancel();
      }}
      onDismiss={controller.onDismiss}
      title={s.title}
      detents={["medium", "large"]}
      background="grouped"
      padSizing="form"
      interactiveDismissDisabled={importing}
      cancel={{
        label: strings.common.cancel,
        systemImage: "xmark",
        disabled: importing,
        onPress: controller.onCancel,
      }}
      confirm={{
        label: s.confirm,
        accessibilityLabel: s.title,
        systemImage: "checkmark",
        busy: importing,
        disabled: !aidokuImportPlanHasChanges(plan),
        onPress: () => {
          void hapticPress();
          controller.onConfirm();
        },
      }}
      testID="MobileAidokuBackupImportSheet"
    >
      <SwiftSection footer={<SwiftText>{[s.confirmDescription, ...notes].join("\n\n")}</SwiftText>}>
        <CountRow
          label={s.titlesLabel}
          value={plan.library.length}
          detail={
            plan.libraryExisting > 0
              ? formatAidokuBackupCount(plan.libraryExisting, s.existingTitlesOne, s.existingTitlesOther)
              : null
          }
        />
        <CountRow
          label={s.collectionsLabel}
          value={plan.collectionsToCreate.length}
          detail={
            plan.collectionsMatched > 0
              ? formatAidokuBackupCount(plan.collectionsMatched, s.matchedCollectionsOne, s.matchedCollectionsOther)
              : null
          }
        />
        <CountRow label={s.chaptersLabel} value={plan.chapterProgress.length} />
      </SwiftSection>
      {pending.directories.length > 0 ? (
        <SwiftSection
          footer={
            <SwiftText>
              {formatMobileList(pending.directories.map((directory) => directory.name), strings)}
            </SwiftText>
          }
        >
          <SwiftToggle
            label={s.addDirectories}
            isOn={addDirectories}
            onIsOnChange={() => {
              void hapticSelection();
              controller.onToggleDirectories();
            }}
            modifiers={[
              listRowBackground(nativeGroupedRowColors.rowBackground),
              ...(importing ? [swiftDisabled(true)] : []),
            ]}
          />
        </SwiftSection>
      ) : null}
    </MobileNativeFormSheet>
  );
}
