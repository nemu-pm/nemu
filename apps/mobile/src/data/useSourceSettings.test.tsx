import { afterAll, afterEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { Window } from "happy-dom";
import { MobileDataContext } from "./mobileDataContext";
import { emitMobileDataChanged } from "./mobileDataEvents";
import type { LocalSourceSettings, SourcePackageSetting } from "./schema";
import type { MobileDataStore } from "./storeTypes";
import { useSourceSettings } from "./useSourceSettings";

// renderHook needs a DOM. Bun runs every test file in one process, so the
// globals go back afterwards for the tests that expect no `window`.
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const windowInstance = new Window();
globalThis.window = windowInstance as unknown as typeof globalThis.window;
globalThis.document =
  windowInstance.document as unknown as typeof globalThis.document;

afterEach(() => cleanup());

afterAll(() => {
  globalThis.window = originalWindow;
  globalThis.document = originalDocument;
  void windowInstance.happyDOM.close();
});

const SOURCE_KEY = "aidoku-community:multi.mangadex";
const TOKEN = JSON.stringify({ access_token: "a", refresh_token: "r" });
const SCHEMA = [
  { type: "switch", key: "dataSaver", title: "Data Saver", default: false },
  { type: "login", key: "login", title: "Log in with MangaDex", method: "oauth" },
] as unknown as SourcePackageSetting[];
const SOURCE_KEYS = [SOURCE_KEY];

function makeStore(values: Record<string, unknown>) {
  let stored: LocalSourceSettings = {
    sourceKey: SOURCE_KEY,
    values,
    updatedAt: 1,
  };
  const store = {
    getSourceSettings: async (key: string) =>
      key === SOURCE_KEY ? stored : null,
    saveSourceSettings: async (settings: LocalSourceSettings) => {
      stored = settings;
    },
  } as unknown as MobileDataStore;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MobileDataContext.Provider value={{ store }}>
      {children}
    </MobileDataContext.Provider>
  );
  return { wrapper, stored: () => stored };
}

describe("useSourceSettings", () => {
  test("a source known at mount shows its stored settings", async () => {
    // The quick settings sheet mounts with its source already set: reopening
    // it must show the stored login, not the schema defaults.
    const { wrapper } = makeStore({ login: TOKEN, dataSaver: true });
    const { result } = renderHook(
      () => useSourceSettings(SOURCE_KEY, SCHEMA, SOURCE_KEYS),
      { wrapper },
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data.login).toBe(TOKEN);
    expect(result.current.data.dataSaver).toBe(true);
  });

  test("a change after mount keeps the stored login", async () => {
    const { wrapper, stored } = makeStore({ login: TOKEN });
    const { result } = renderHook(
      () => useSourceSettings(SOURCE_KEY, SCHEMA, SOURCE_KEYS),
      { wrapper },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(() => result.current.setSetting("dataSaver", true));

    expect(stored().values).toEqual({ login: TOKEN, dataSaver: true });
  });

  test("the sheet shows the login the source keeps as logged in", async () => {
    // The login lives in the source's own settings: the sheet shows it, but
    // sessions and writes get the user's settings only.
    const { wrapper, stored } = makeStore({ dataSaver: true });
    let sourceStore: Record<string, unknown> = { login: TOKEN, other: "x" };
    const readSourceStore = async (key: string) => {
      expect(key).toBe(SOURCE_KEY);
      return sourceStore;
    };
    const { result } = renderHook(
      () =>
        useSourceSettings(SOURCE_KEY, SCHEMA, SOURCE_KEYS, {
          sourceStoreKey: SOURCE_KEY,
          readSourceStore,
        }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.displayData.login).toBe(TOKEN));
    expect(result.current.displayData.other).toBeUndefined();
    expect(result.current.data.login).toBeUndefined();

    await act(() => result.current.setSetting("dataSaver", false));
    expect(stored().values).toEqual({ dataSaver: false });
    expect(result.current.displayData.login).toBe(TOKEN);

    // Logged out: the source's settings are cleared and readers notified.
    sourceStore = {};
    act(() => emitMobileDataChanged("sourceSettings"));
    await waitFor(() =>
      expect(result.current.displayData.login).toBeUndefined(),
    );
  });
});
