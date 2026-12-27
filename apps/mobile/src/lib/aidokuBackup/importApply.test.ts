import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { api } from "../../../../../convex/_generated/api";
import { WebUserDataStore } from "@/data/webStore";
import { makeChapterProgressId, makeMangaProgressId, type InstalledSource } from "@/data/schema";
import type { MobileDataStore } from "@/data/storeTypes";
import { createMobileSyncDataStore } from "@/sync/mobileSyncDataStore";
import {
  mobileConvexRef,
  mobileIsAuthenticatedRef,
  mobileSessionUserIdRef,
  setActiveMobileSyncStore,
} from "@/sync/mobileSyncRuntime";
import { parseAidokuBackup } from "./backup";
import { applyAidokuBackupImport, loadAidokuImportState } from "./importApply";
import { aidokuImportPlanHasChanges, planAidokuBackupImport } from "./importPlan";

const backup = parseAidokuBackup(
  new Uint8Array(readFileSync(join(import.meta.dir, "fixtures", "aidoku-backup.aib"))),
);
const MANGADEX: InstalledSource = {
  id: "aidoku-community:en.mangadex",
  registryId: "aidoku-community",
  sourceId: "en.mangadex",
  name: "MangaDex",
  version: 1,
  updatedAt: 1,
};

class MemoryLocalStorage {
  private values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  clear() {
    this.values.clear();
  }
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

type MutationCall = { mutation: unknown; args: Record<string, unknown> };

async function createStore(calls: MutationCall[]): Promise<MobileDataStore> {
  const base = new WebUserDataStore();
  await base.applySyncGeneration(0);
  await base.saveInstalledSource(MANGADEX);
  const store = createMobileSyncDataStore(base);
  setActiveMobileSyncStore(store);
  mobileConvexRef.current = {
    mutation: async (mutation: unknown, args: Record<string, unknown>) => {
      calls.push({ mutation, args });
      return null;
    },
  } as unknown as ConvexReactClient;
  mobileIsAuthenticatedRef.current = true;
  mobileSessionUserIdRef.current = "account-a";
  return store;
}

async function importBackup(store: MobileDataStore, added: string[]) {
  let next = 0;
  const { state } = await loadAidokuImportState(store, backup, {
    loadCatalog: async () => [{ id: "zh.copymanga", registryId: "nemu-zh" }],
    previewDirectory: async (url) => {
      if (added.length > 0) throw new Error("duplicate");
      return {
        id: "lists-example",
        name: "Example Lists",
        sources: [{ id: "ja.rawkuma", registryId: "lists-example" }],
        preview: { url },
      };
    },
  });
  const plan = planAidokuBackupImport(backup, state, {
    addDirectories: true,
    now: Date.now(),
    newCollectionId: () => `collection-${(next += 1)}`,
  });
  const result = await applyAidokuBackupImport(store, plan, {
    addDirectory: async (id) => {
      added.push(id);
    },
  });
  return { plan, result };
}

const flushCloudQueue = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: new MemoryLocalStorage(),
  });
});

afterEach(() => {
  setActiveMobileSyncStore(null);
  mobileConvexRef.current = null;
  mobileIsAuthenticatedRef.current = false;
  mobileSessionUserIdRef.current = undefined;
});

describe("applyAidokuBackupImport", () => {
  test("writes through the synced store like the app's own actions", async () => {
    const calls: MutationCall[] = [];
    const store = await createStore(calls);
    const added: string[] = [];

    const { result } = await importBackup(store, added);
    await flushCloudQueue();

    expect(result).toEqual({ titles: 4, collections: 4, chapters: 3, directories: 1 });
    expect(added).toEqual(["lists-example"]);

    const entries = await store.getLibraryEntries();
    expect(entries.map((entry) => entry.item.metadata.title).sort()).toEqual([
      "Dungeon Meshi",
      "Frieren",
      "ダンジョン飯",
      "葬送的芙莉莲",
    ]);
    const collections = await store.getCollections();
    expect(collections.map((collection) => collection.name).sort()).toEqual([
      "Empty Shelf",
      "Favorites",
      "Reading",
      "中文",
    ]);
    expect((await store.getCollectionItems()).filter((item) => !item.removed)).toHaveLength(4);
    expect(await store.getAllChapterProgress()).toHaveLength(3);

    // Continue lands on the most recent Aidoku read.
    const md1 = await store.getMangaProgressById(
      makeMangaProgressId("aidoku-community", "en.mangadex", "md-1"),
    );
    expect(md1).toMatchObject({
      lastReadSourceChapterId: "c2",
      lastReadAt: Date.parse("2025-01-02T10:00:00Z"),
      lastReadChapterNumber: 2,
    });

    const pushed = (mutation: FunctionReference<"mutation">) =>
      calls.filter(
        (call) =>
          getFunctionName(call.mutation as FunctionReference<"mutation">) === getFunctionName(mutation),
      );
    expect(pushed(api.library.save).length).toBeGreaterThanOrEqual(4);
    expect(pushed(api.collections.save)).toHaveLength(4);
    expect(pushed(api.collections.addItems)).toHaveLength(3);
    expect(pushed(api.history.save)).toHaveLength(3);
  });

  test("importing the same backup again changes nothing", async () => {
    const calls: MutationCall[] = [];
    const store = await createStore(calls);
    const added: string[] = [];
    await importBackup(store, added);
    await flushCloudQueue();
    const before = {
      entries: await store.getLibraryEntries(),
      collections: await store.getCollections(),
      collectionItems: await store.getCollectionItems(),
      chapterProgress: await store.getAllChapterProgress(),
      mangaProgress: await store.getAllMangaProgress(),
    };
    calls.length = 0;

    const { plan, result } = await importBackup(store, added);
    await flushCloudQueue();

    expect(aidokuImportPlanHasChanges(plan)).toBe(false);
    expect(plan.libraryExisting).toBe(4);
    expect(plan.collectionsMatched).toBe(4);
    expect(plan.chapterProgressExisting).toBe(3);
    expect(result).toEqual({ titles: 0, collections: 0, chapters: 0, directories: 0 });
    expect(calls).toEqual([]);
    expect({
      entries: await store.getLibraryEntries(),
      collections: await store.getCollections(),
      collectionItems: await store.getCollectionItems(),
      chapterProgress: await store.getAllChapterProgress(),
      mangaProgress: await store.getAllMangaProgress(),
    }).toEqual(before);
  });

  test("keeps newer reading from nemu as the work's last read", async () => {
    const store = await createStore([]);
    const readInNemuAt = Date.parse("2025-05-01T00:00:00Z");
    await store.saveChapterProgress({
      id: makeChapterProgressId("aidoku-community", "en.mangadex", "md-1", "c3"),
      registryId: "aidoku-community",
      sourceId: "en.mangadex",
      sourceMangaId: "md-1",
      sourceChapterId: "c3",
      progress: 3,
      total: 9,
      completed: false,
      lastReadAt: readInNemuAt,
      updatedAt: readInNemuAt,
    });

    await importBackup(store, []);

    const md1 = await store.getMangaProgressById(
      makeMangaProgressId("aidoku-community", "en.mangadex", "md-1"),
    );
    expect(md1).toMatchObject({ lastReadSourceChapterId: "c3", lastReadAt: readInNemuAt });
  });
});
