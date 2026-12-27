import type { MobileStrings } from "@/lib/mobileI18n";
import type { MobileAidokuBackupImportSheetController } from "./useMobileAidokuBackupImport";

export type MobileAidokuBackupImportNativeSheetProps = {
  strings: MobileStrings;
  controller: MobileAidokuBackupImportSheetController;
  /** What the import leaves out or needs, one line each. */
  notes: string[];
};
