import NemuAidoku from "../../modules/nemu-aidoku/src/NemuAidokuModule";
import {
  createUseNemuAgentSheet,
  supportsNemuAgentSolver,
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

export const useNemuAgentSheet = createUseNemuAgentSheet(NemuAidoku);
