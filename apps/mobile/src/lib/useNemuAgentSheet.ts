import { useIsFocused } from "expo-router";
import NemuAidoku from "../../modules/nemu-aidoku/src/NemuAidokuModule";
import {
  createUseNemuAgentSheet,
  supportsNemuAgentSolver,
  type NemuAgentSheetController,
  type UseNemuAgentSheetOptions,
} from "@/lib/nemuAgentSheetHook";

export type {
  NemuAgentSheetController,
  UseNemuAgentSheetOptions,
} from "@/lib/nemuAgentSheetHook";

/**
 * The Nemu Agent sheet hook bound to the real native module. The hook itself
 * lives in `nemuAgentSheetHook.ts`, which imports nothing native so it can be
 * tested with a fake module.
 */
export function supportsMobileCloudflareSolver(): boolean {
  return supportsNemuAgentSolver(NemuAidoku);
}

const useSheet = createUseNemuAgentSheet(NemuAidoku);

/** For route screens: a screen the user has moved on from opens no sheet. */
export function useNemuAgentSheet(
  options: Omit<UseNemuAgentSheetOptions, "focused"> = {},
): NemuAgentSheetController {
  return useSheet({ ...options, focused: useIsFocused() });
}
