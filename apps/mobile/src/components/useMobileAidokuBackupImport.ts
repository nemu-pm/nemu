import { useCallback, useMemo, useRef, useState } from "react";
import * as DocumentPicker from "expo-document-picker";
import { File as FsFile } from "expo-file-system";
import { nextSyncTimestamp } from "@nemu/core";
import { useMobileToast } from "@/components/MobileToastContext";
import { useMobileDataStore } from "@/data/mobileDataContext";
import { emitMobileDataChanged, emitMobileLibraryDataChanged } from "@/data/mobileDataEvents";
import {
  addMobileSourceDirectory,
  previewMobileSourceDirectory,
  type MobileSourceDirectoryPreview,
} from "@/data/mobileSourceDirectories";
import type { MobileDataStore } from "@/data/storeTypes";
import { AidokuBackupError, parseAidokuBackup, type AidokuBackup } from "@/lib/aidokuBackup/backup";
import {
  applyAidokuBackupImport,
  loadAidokuImportState,
  type AidokuImportDirectoryPreview,
  type AidokuImportResult,
} from "@/lib/aidokuBackup/importApply";
import {
  aidokuImportPlanHasChanges,
  planAidokuBackupImport,
  type AidokuImportPlan,
  type AidokuImportState,
} from "@/lib/aidokuBackup/importPlan";
import { hapticConfirm, hapticError } from "@/lib/haptics";
import {
  formatMobileList,
  formatMobileString,
  type MobileStrings,
} from "@/lib/mobileI18n";
import { formatMobileInteger } from "@/lib/mobileLocaleFormat";
import { sanitizeMobileErrorDiagnostic } from "@/lib/mobileSourceErrors";
import { getNemuRecommendedDirectoryFallbackSources } from "@/sources/nemuRecommendedDirectory";
import { loadCachedRegistryIndex } from "@/sources/mobileRegistryIndexCache";

const TOAST_ID = "aidoku-backup-import";

type Directory = AidokuImportDirectoryPreview<MobileSourceDirectoryPreview>;

export type PendingAidokuBackupImport = {
  backup: AidokuBackup;
  state: AidokuImportState;
  directories: Directory[];
};

function makeCollectionId(): string {
  // Same shape as `useCollections().createCollection`.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

async function loadCatalog() {
  return (await loadCachedRegistryIndex().catch(() => null)) ?? getNemuRecommendedDirectoryFallbackSources();
}

function planFor(pending: PendingAidokuBackupImport, addDirectories: boolean, now: number): AidokuImportPlan {
  return planAidokuBackupImport(pending.backup, pending.state, {
    addDirectories,
    now,
    newCollectionId: makeCollectionId,
  });
}

export function formatAidokuBackupCount(count: number, one: string, other: string): string {
  return formatMobileString(count === 1 ? one : other, { count: formatMobileInteger(count) });
}

function resultDetail(result: AidokuImportResult, strings: MobileStrings): string | undefined {
  const s = strings.aidokuBackup;
  const parts = [
    result.titles > 0 ? formatAidokuBackupCount(result.titles, s.titleCountOne, s.titleCountOther) : null,
    result.collections > 0 ? formatAidokuBackupCount(result.collections, s.collectionCountOne, s.collectionCountOther) : null,
    result.chapters > 0 ? formatAidokuBackupCount(result.chapters, s.chapterCountOne, s.chapterCountOther) : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? formatMobileList(parts, strings) : undefined;
}

export type MobileAidokuBackupImportSheetController = {
  visible: boolean;
  pending: PendingAidokuBackupImport | null;
  plan: AidokuImportPlan | null;
  addDirectories: boolean;
  importing: boolean;
  onToggleDirectories: () => void;
  onCancel: () => void;
  onDismiss: () => void;
  onConfirm: () => void;
};

/**
 * Settings > Data > Import Aidoku Backup: pick an `.aib`, show what it adds,
 * then write it through the synced store (`lib/aidokuBackup`).
 */
export function useMobileAidokuBackupImport(strings: MobileStrings): {
  busy: boolean;
  start: () => void;
  sheet: MobileAidokuBackupImportSheetController;
} {
  const store = useMobileDataStore();
  const toast = useMobileToast();
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pending, setPending] = useState<PendingAidokuBackupImport | null>(null);
  const [visible, setVisible] = useState(false);
  const [addDirectories, setAddDirectories] = useState(true);
  const busyRef = useRef(false);

  const plan = useMemo(
    () => (pending ? planFor(pending, addDirectories, Date.now()) : null),
    [addDirectories, pending],
  );

  const start = useCallback(() => {
    if (busyRef.current) return;
    busyRef.current = true;
    void (async () => {
      let uri: string | undefined;
      try {
        const picked = await DocumentPicker.getDocumentAsync({
          copyToCacheDirectory: true,
          multiple: false,
          // `.aib` has no registered type.
          type: ["*/*"],
        });
        if (picked.canceled) return;
        uri = picked.assets?.[0]?.uri;
        if (!uri) return;
        setReading(true);
        const backup = parseAidokuBackup(await new FsFile(uri).bytes());
        toast.show({ id: TOAST_ID, tone: "info", loading: true, duration: "sticky", title: strings.aidokuBackup.reading });
        const { state, directories } = await loadAidokuImportState(store, backup, {
          loadCatalog,
          previewDirectory: async (url) => {
            const preview = await previewMobileSourceDirectory(store, { url });
            return { id: preview.id, name: preview.name, sources: preview.index.sources, preview };
          },
        });
        const next: PendingAidokuBackupImport = { backup, state, directories };
        if (!aidokuImportPlanHasChanges(planFor(next, true, Date.now()))) {
          toast.show({ id: TOAST_ID, tone: "info", title: strings.aidokuBackup.nothingNew });
          return;
        }
        toast.dismiss(TOAST_ID);
        setAddDirectories(true);
        setPending(next);
        setVisible(true);
      } catch (error) {
        toast.show({
          id: TOAST_ID,
          tone: "danger",
          title: error instanceof AidokuBackupError ? strings.aidokuBackup.notBackup : strings.aidokuBackup.importFailed,
          detail: error instanceof AidokuBackupError ? undefined : (sanitizeMobileErrorDiagnostic(error) ?? undefined),
        });
        await hapticError();
      } finally {
        if (uri) {
          try {
            new FsFile(uri).delete();
          } catch {
            // already gone
          }
        }
        setReading(false);
        busyRef.current = false;
      }
    })();
  }, [store, strings, toast]);

  const confirm = useCallback(() => {
    if (!pending || importing) return;
    setImporting(true);
    void (async () => {
      try {
        const result = await importBackup(store, pending, addDirectories);
        emitMobileLibraryDataChanged({ collectionsChanged: true });
        emitMobileDataChanged("progress");
        if (result.directories > 0) emitMobileDataChanged("registries");
        setVisible(false);
        toast.show({
          id: TOAST_ID,
          tone: "success",
          title: strings.aidokuBackup.doneTitle,
          detail: resultDetail(result, strings),
        });
        await hapticConfirm();
      } catch (error) {
        // Whatever was written stays; importing again picks up the rest.
        emitMobileLibraryDataChanged({ collectionsChanged: true });
        emitMobileDataChanged("progress");
        setVisible(false);
        toast.show({
          id: TOAST_ID,
          tone: "danger",
          title: strings.aidokuBackup.importFailed,
          detail: sanitizeMobileErrorDiagnostic(error) ?? undefined,
        });
        await hapticError();
      } finally {
        setImporting(false);
      }
    })();
  }, [addDirectories, importing, pending, store, strings, toast]);

  return {
    busy: reading || importing,
    start,
    sheet: {
      visible,
      pending,
      plan,
      addDirectories,
      importing,
      onToggleDirectories: () => setAddDirectories((current) => !current),
      onCancel: () => setVisible(false),
      onDismiss: () => {
        setVisible(false);
        setPending(null);
      },
      onConfirm: confirm,
    },
  };
}

/** Re-reads nemu's data so the write is decided against what is there now. */
async function importBackup(
  store: MobileDataStore,
  pending: PendingAidokuBackupImport,
  addDirectories: boolean,
): Promise<AidokuImportResult> {
  const directoriesByUrl = new Map(pending.directories.map((directory) => [directory.url, directory]));
  const { state } = await loadAidokuImportState(store, pending.backup, {
    loadCatalog,
    previewDirectory: async (url) => {
      const directory = directoriesByUrl.get(url);
      if (!directory) throw new Error("Not previewed");
      return directory;
    },
  });
  const plan = planFor({ ...pending, state }, addDirectories, nextSyncTimestamp());
  return applyAidokuBackupImport(store, plan, {
    addDirectory: async (id) => {
      const directory = pending.directories.find((candidate) => candidate.id === id);
      if (!directory) return;
      await addMobileSourceDirectory(store, { url: directory.url }, { preview: directory.preview });
    },
  });
}
