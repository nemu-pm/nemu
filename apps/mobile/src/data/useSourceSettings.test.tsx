import { afterAll, afterEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { Window } from "happy-dom";
import { MobileDataContext } from "./mobileDataContext";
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
});
