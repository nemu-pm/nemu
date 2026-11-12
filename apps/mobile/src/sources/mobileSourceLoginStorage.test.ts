import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  SandboxSettingsTransaction,
  decodeSandboxPersistedSettings,
  encodeSandboxSettingsPatch,
} from "../../modules/nemu-aidoku/runtime/aidokuSandboxSettings";
import type {
  InstalledSource,
  LocalSourceSettings,
  SourcePackageSetting,
} from "@/data/schema";
import type { MobileSourceSessionCache } from "./mobileSourceExecutorCache";
import type { MobileRuntimeSource } from "./mobileSourceRuntime";
import { migrateMobileSourceLogins } from "./mobileSourceLoginMigration";
import { resetMobileSourceProfileScopeForTesting } from "./mobileSourceProfileScope";
import {
  completeMobileSourceLogin,
  completeMobileSourceLogout,
} from "./mobileSourceSettingsExecutor";

const SOURCE_KEY = "aidoku-community:multi.mangadex";
const LOGIN = {
  type: "login",
  key: "login",
  title: "Log in with MangaDex",
  method: "oauth",
} as unknown as SourcePackageSetting;
const SCHEMA = [
  { type: "switch", key: "dataSaver", title: "Data Saver", default: false },
  LOGIN,
] as unknown as SourcePackageSetting[];
const runtimeSource = {
  id: SOURCE_KEY,
  registryId: "aidoku-community",
  sourceId: "multi.mangadex",
  sourceKind: "aidoku",
  name: "MangaDex",
  version: 15,
  packageMetadata: { settings: SCHEMA },
} as unknown as MobileRuntimeSource;
const installedSource = {
  id: SOURCE_KEY,
  registryId: "aidoku-community",
  sourceId: "multi.mangadex",
  sourceKind: "aidoku",
  name: "MangaDex",
  version: 15,
  packageMetadata: { settings: SCHEMA },
} as unknown as InstalledSource;

const token = (access: string, refresh: string) =>
  JSON.stringify({ access_token: access, refresh_token: refresh });

/**
 * The device: the user's settings (the profile store) and the source's own
 * settings (the native sandbox store, encoded on disk as natively). A request
 * runs like a sandbox operation: settings resolve through the runtime's
 * transaction and the source's writes are committed afterwards.
 */
function makeDevice() {
  let userValues: Record<string, unknown> = {};
  let sourceStoreDisk: Record<string, unknown> = {};
  const sent: string[] = [];
  const accessTokens = new Set<string>();
  let refreshes = 0;

  const sourceStore = () => decodeSandboxPersistedSettings(sourceStoreDisk);
  const commitSandboxSettings = async (
    sourceKey: string,
    patch: Record<string, unknown>,
    deleteKeys: string[],
  ) => {
    expect(sourceKey).toBe(SOURCE_KEY);
    const next = { ...sourceStoreDisk };
    for (const key of deleteKeys) delete next[key];
    sourceStoreDisk = { ...next, ...encodeSandboxSettingsPatch(patch) };
  };
  const clearSandbox = async () => {
    sourceStoreDisk = {};
  };
  const persistSettings = async (
    patch: Record<string, unknown>,
    deleteKeys: string[],
  ) => {
    const next = { ...userValues };
    for (const key of deleteKeys) delete next[key];
    userValues = { ...next, ...patch };
  };

  /** MangaDex's `authed_send`: on a 401 it refreshes and stores the result. */
  const request = async () => {
    const transaction = new SandboxSettingsTransaction(
      {},
      sourceStore(),
      // What every screen passes a session: the user's stored settings.
      { ...userValues },
    );
    const stored = transaction.get("login");
    if (typeof stored !== "string") throw new Error("Missing access token");
    let access = JSON.parse(stored).access_token as string;
    sent.push(access);
    if (!accessTokens.has(access)) {
      refreshes += 1;
      access = `access-${refreshes + 1}`;
      accessTokens.add(access);
      transaction.set("login", token(access, `refresh-${refreshes + 1}`));
      sent.push(access);
    }
    return commitSandboxSettings(SOURCE_KEY, transaction.rawPatch(), []);
  };

  return {
    request,
    sent,
    accessTokens,
    refreshes: () => refreshes,
    userValues: () => userValues,
    setUserValues: (values: Record<string, unknown>) => {
      userValues = values;
    },
    sourceStore,
    commitSandboxSettings,
    clearSandbox,
    persistSettings,
    /** An app relaunch: both stores come back from disk, nothing else. */
    relaunch: () => {
      userValues = JSON.parse(JSON.stringify(userValues));
      sourceStoreDisk = JSON.parse(JSON.stringify(sourceStoreDisk));
    },
    store: {
      async getInstalledSources() {
        return [installedSource];
      },
      async getSourceSettings(key: string): Promise<LocalSourceSettings | null> {
        return key === SOURCE_KEY
          ? { sourceKey: SOURCE_KEY, values: userValues, updatedAt: 1 }
          : null;
      },
      async saveSourceSettings(settings: LocalSourceSettings) {
        expect(settings.sourceKey).toBe(SOURCE_KEY);
        userValues = settings.values;
      },
    },
  };
}

const unusedCache = {
  async withSession() {
    throw new Error("an OAuth login runs no source operation");
  },
  remove() {},
} as unknown as MobileSourceSessionCache;

async function logIn(device: ReturnType<typeof makeDevice>, value: string) {
  return completeMobileSourceLogin({
    cache: unusedCache,
    source: runtimeSource,
    schema: SCHEMA,
    setting: LOGIN,
    submission: { method: "oauth", token: value },
    currentSettings: device.userValues(),
    clearSandbox: device.clearSandbox,
    commitSandboxSettings: device.commitSandboxSettings,
    persistSettings: device.persistSettings,
  });
}

describe("a source's login is its own state", () => {
  beforeEach(resetMobileSourceProfileScopeForTesting);
  afterEach(resetMobileSourceProfileScopeForTesting);

  test("a token the source refreshes is the one its next request sends", async () => {
    const device = makeDevice();
    expect(await logIn(device, token("access-1", "refresh-1"))).toEqual({
      status: "complete",
    });
    expect(device.userValues()).toEqual({});

    // The access token expired: 401, refresh, retry with the new token.
    await device.request();
    expect(device.sent).toEqual(["access-1", "access-2"]);

    await device.request();
    expect(device.sent.slice(2)).toEqual(["access-2"]);
    expect(device.refreshes()).toBe(1);
  });

  test("a relaunch keeps the refreshed token", async () => {
    const device = makeDevice();
    await logIn(device, token("access-1", "refresh-1"));
    await device.request();

    device.relaunch();
    await device.request();
    // No 401 -> refresh again after the relaunch.
    expect(device.sent).toEqual(["access-1", "access-2", "access-2"]);
    expect(device.refreshes()).toBe(1);
    expect(JSON.parse(device.sourceStore().login as string)).toEqual({
      access_token: "access-2",
      refresh_token: "refresh-2",
    });
  });

  test("a login stored by an older build moves into the source's own settings", async () => {
    const device = makeDevice();
    // Before: the login among the user settings, and a token the source
    // refreshed sitting unused underneath it.
    device.setUserValues({ dataSaver: true, login: token("access-1", "refresh-1") });
    await device.request();
    expect(device.sent).toEqual(["access-1", "access-2"]);

    expect(
      await migrateMobileSourceLogins({
        store: device.store,
        commitSandboxSettings: device.commitSandboxSettings,
      }),
    ).toBe(1);
    // Still logged in, with the value the source was reading; the user's other
    // settings stay.
    expect(device.userValues()).toEqual({ dataSaver: true });
    expect(device.sourceStore().login).toBe(token("access-1", "refresh-1"));
    expect(
      await migrateMobileSourceLogins({
        store: device.store,
        commitSandboxSettings: device.commitSandboxSettings,
      }),
    ).toBe(0);

    await device.request();
    await device.request();
    expect(device.sent.slice(2)).toEqual(["access-1", "access-3", "access-3"]);
  });

  test("logging out clears the login from the source's own settings", async () => {
    const device = makeDevice();
    await logIn(device, token("access-1", "refresh-1"));
    await device.request();

    expect(
      await completeMobileSourceLogout({
        cache: unusedCache,
        source: runtimeSource,
        schema: SCHEMA,
        setting: LOGIN,
        currentSettings: device.userValues(),
        clearSandbox: device.clearSandbox,
        persistSettings: device.persistSettings,
      }),
    ).toEqual({ status: "complete" });

    expect(device.sourceStore()).toEqual({});
    expect(device.userValues()).toEqual({});
    await expect(device.request()).rejects.toThrow("Missing access token");
  });

  test("a new login replaces the previous one's leftovers", async () => {
    const device = makeDevice();
    device.setUserValues({ login: token("old", "old") });
    await logIn(device, token("access-1", "refresh-1"));
    expect(device.userValues()).toEqual({});
    expect(device.sourceStore().login).toBe(token("access-1", "refresh-1"));
  });

  test("a move whose user-copy deletion failed finishes without undoing a refresh", async () => {
    const device = makeDevice();
    device.setUserValues({ dataSaver: true, login: token("access-1", "refresh-1") });
    let failSave = true;
    const store = {
      ...device.store,
      async saveSourceSettings(settings: LocalSourceSettings) {
        if (failSave) {
          failSave = false;
          throw new Error("disk full");
        }
        return device.store.saveSourceSettings(settings);
      },
    };
    const migrate = () =>
      migrateMobileSourceLogins({
        store,
        commitSandboxSettings: device.commitSandboxSettings,
        readSandboxSettings: async (sourceKey) => {
          expect(sourceKey).toBe(SOURCE_KEY);
          return device.sourceStore();
        },
      });

    // The source got its copy; the user copy stayed and keeps shadowing it.
    expect(await migrate()).toBe(0);
    expect(device.userValues().login).toBe(token("access-1", "refresh-1"));
    expect(device.sourceStore().login).toBe(token("access-1", "refresh-1"));
    // Meanwhile the source refreshed: the sandbox holds the newest token.
    await device.request();
    expect(device.sourceStore().login).toBe(token("access-2", "refresh-2"));

    device.relaunch();
    expect(await migrate()).toBe(1);
    expect(device.userValues()).toEqual({ dataSaver: true });
    // The refreshed token survived; the next request needs no refresh.
    expect(device.sourceStore().login).toBe(token("access-2", "refresh-2"));
    await device.request();
    expect(device.sent).toEqual(["access-1", "access-2", "access-2"]);
    expect(device.refreshes()).toBe(1);
    expect(await migrate()).toBe(0);
  });
});
