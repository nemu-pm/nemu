import { createContext, use, useMemo, type ReactNode } from "react";
import { useMobileLanguageSettings } from "@/data/mobileHooks";
import { getMobileStrings } from "@/lib/mobileI18n";
import { MobileAidokuBackupImportSheet } from "./MobileAidokuBackupImportSheet";
import { useMobileAidokuBackupImport } from "./useMobileAidokuBackupImport";

type AidokuBackupImport = { busy: boolean; start: () => void };

const AidokuBackupImportContext = createContext<AidokuBackupImport | null>(null);

/**
 * Holds the import over the Settings stack. A Duo folding or unfolding swaps
 * the Data page for another instance of it (one column and split), so an
 * import kept on the page closed its sheet and lost the picked file.
 */
export function MobileAidokuBackupImportProvider({ children }: { children: ReactNode }) {
  const strings = getMobileStrings(useMobileLanguageSettings().appLanguage);
  const { busy, start, sheet } = useMobileAidokuBackupImport(strings);
  const value = useMemo(() => ({ busy, start }), [busy, start]);
  return (
    <AidokuBackupImportContext value={value}>
      {children}
      <MobileAidokuBackupImportSheet strings={strings} controller={sheet} />
    </AidokuBackupImportContext>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAidokuBackupImport(): AidokuBackupImport {
  const value = use(AidokuBackupImportContext);
  if (!value) throw new Error("useAidokuBackupImport needs MobileAidokuBackupImportProvider");
  return value;
}
