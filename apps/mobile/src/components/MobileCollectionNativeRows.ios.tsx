import type { ReactNode } from "react";
import {
  Button as SwiftButton,
  ContextMenu as SwiftContextMenu,
  SwipeActions as SwiftSwipeActions,
} from "@expo/ui/swift-ui";
import { tint } from "@expo/ui/swift-ui/modifiers";
import { useNemuTheme } from "@/design-system";
import type { MobileStrings } from "@/lib/mobileI18n";

/** One collection's row (`children`) with Rename and Remove as its swipe actions and context menu. */
export function NativeCollectionActionsRow({
  strings,
  onRename,
  onRemove,
  children,
}: {
  strings: MobileStrings;
  onRename: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const { tokens } = useNemuTheme();
  return (
    <SwiftSwipeActions>
      <SwiftContextMenu>
        <SwiftContextMenu.Trigger>{children}</SwiftContextMenu.Trigger>
        <SwiftContextMenu.Items>
          <SwiftButton
            label={strings.collectionMembership.renameAction}
            systemImage="pencil"
            onPress={onRename}
          />
          <SwiftButton
            label={strings.library.removeCollection}
            systemImage="trash"
            role="destructive"
            onPress={onRemove}
            modifiers={[tint(tokens.danger)]}
          />
        </SwiftContextMenu.Items>
      </SwiftContextMenu>
      {/*
        No destructive role here: SwiftUI animates a destructive swipe
        action's row away at once, before the confirmation, and the
        Form's row count then disagrees with its data (a
        UICollectionView batch-update crash). The red tint marks it.
      */}
      <SwiftSwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
        <SwiftButton
          label={strings.common.remove}
          systemImage="trash"
          onPress={onRemove}
          modifiers={[tint(tokens.danger)]}
        />
        <SwiftButton
          label={strings.collectionMembership.renameAction}
          systemImage="pencil"
          onPress={onRename}
          modifiers={[tint(tokens.primary)]}
        />
      </SwiftSwipeActions.Actions>
    </SwiftSwipeActions>
  );
}
