import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";
import { Window } from "happy-dom";
import {
  createUseNemuAgentSheet,
  NEMU_AGENT_SOLVED_WINDOW_MS,
  type NemuAgentSolverModule,
} from "./nemuAgentSheetHook";
import type {
  NemuAidokuCfEventsMap,
  NemuAidokuCloudflareSolveOptions,
} from "../../modules/nemu-aidoku/src/NemuAidoku.types";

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

const URL_A = "https://protected.test/list";
const URL_B = "https://other.test/list";

function cloudflareError(url: string): unknown {
  const error = new Error(`Cloudflare blocked: challenge for ${url}`);
  error.name = "CloudflareBlockedError";
  return Object.assign(error, { url });
}

type Listener = (payload: { url?: string; reason?: string }) => void;

/**
 * A fake native module: records the solves it is asked for, never settles
 * them itself (the `nemuAidokuCf*` events do that, as on device), and lets
 * the test emit those events.
 */
function makeModule(options: { supportsSolver?: boolean; solve?: () => Promise<boolean> } = {}) {
  const listeners = new Map<string, Set<Listener>>();
  const solves: Array<{ url: string; options: NemuAidokuCloudflareSolveOptions | null | undefined }> = [];
  let cancels = 0;
  const module: NemuAgentSolverModule = {
    getHttpClientStatus: () => ({ supportsCloudflareSolver: options.supportsSolver ?? true }),
    solveCloudflare: (url, solveOptions) => {
      solves.push({ url, options: solveOptions });
      return options.solve ? options.solve() : new Promise<boolean>(() => {});
    },
    cancelCloudflareSolve: async () => {
      cancels += 1;
    },
    addListener: (eventName, listener) => {
      const set = listeners.get(eventName) ?? new Set();
      set.add(listener as Listener);
      listeners.set(eventName, set);
      return { remove: () => set.delete(listener as Listener) };
    },
  };
  const emit = (eventName: keyof NemuAidokuCfEventsMap, payload: { url?: string; reason?: string }) =>
    act(() => {
      for (const listener of listeners.get(eventName) ?? []) listener(payload);
    });
  return { module, solves, cancels: () => cancels, emit };
}

/** Drain the solve promise chain (a rejection settles over several ticks). */
async function flush(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

describe("useNemuAgentSheet", () => {
  test("a Cloudflare report opens the sheet and starts one scoped solve", () => {
    const fake = makeModule();
    const useSheet = createUseNemuAgentSheet(fake.module);
    const { result } = renderHook(() => useSheet());

    let handled = false;
    act(() => {
      handled = result.current.reportError(cloudflareError(URL_A), {
        sourceKey: "aidoku-community:multi.example",
        userAgent: "ua/1",
      });
    });

    expect(handled).toBe(true);
    expect(result.current.visible).toBe(true);
    expect(result.current.status).toBe("opening");
    expect(fake.solves).toHaveLength(1);
    expect(fake.solves[0]?.url).toBe(URL_A);
    expect(fake.solves[0]?.options?.cookieScope).toContain("aidoku-community:multi.example");
    expect(fake.solves[0]?.options?.userAgent).toBe("ua/1");
  });

  test("two reports in the same tick start one solve", () => {
    // Several screens catch the same challenge near-simultaneously, before
    // React re-renders. The second report has to see the first's `start`.
    const fake = makeModule();
    const useSheet = createUseNemuAgentSheet(fake.module);
    const { result } = renderHook(() => useSheet());

    act(() => {
      result.current.reportError(cloudflareError(URL_A));
      result.current.reportError(cloudflareError(URL_B));
    });

    expect(fake.solves).toHaveLength(1);
    expect(result.current.status).toBe("opening");
    expect(result.current.url).toBe(URL_A);
  });

  test("a report during the success hold starts no solve", () => {
    const fake = makeModule();
    const useSheet = createUseNemuAgentSheet(fake.module);
    const { result } = renderHook(() => useSheet({ successHoldMs: 10_000 }));

    act(() => {
      result.current.reportError(cloudflareError(URL_A));
    });
    fake.emit("nemuAidokuCfSolveStart", { url: URL_A });
    fake.emit("nemuAidokuCfSuccess", { url: URL_A });
    expect(result.current.status).toBe("success");

    act(() => {
      result.current.reportError(cloudflareError(URL_A));
    });

    expect(fake.solves).toHaveLength(1);
    expect(result.current.status).toBe("success");
  });

  test("dismiss during the success hold retries exactly once and cancels nothing", async () => {
    const fake = makeModule();
    const useSheet = createUseNemuAgentSheet(fake.module);
    let retries = 0;
    const { result } = renderHook(() =>
      useSheet({ successHoldMs: 20, onSuccess: () => (retries += 1) }),
    );

    act(() => {
      result.current.reportError(cloudflareError(URL_A));
    });
    fake.emit("nemuAidokuCfSuccess", { url: URL_A });
    act(() => result.current.dismiss());

    expect(result.current.visible).toBe(false);
    expect(retries).toBe(1);
    await flush();
    // The clearance is adopted: closing is not a cancel.
    expect(fake.cancels()).toBe(0);

    await wait(50);
    expect(retries).toBe(1);
  });

  test("the hold timer retries once and dismisses", async () => {
    const fake = makeModule();
    const useSheet = createUseNemuAgentSheet(fake.module);
    let retries = 0;
    const { result } = renderHook(() =>
      useSheet({ successHoldMs: 10, onSuccess: () => (retries += 1) }),
    );

    act(() => {
      result.current.reportError(cloudflareError(URL_A));
    });
    fake.emit("nemuAidokuCfSuccess", { url: URL_A });
    await wait(40);

    expect(result.current.visible).toBe(false);
    expect(retries).toBe(1);
  });

  test("dismiss mid-solve cancels the native solve", async () => {
    const fake = makeModule();
    const useSheet = createUseNemuAgentSheet(fake.module);
    const { result } = renderHook(() => useSheet());

    act(() => {
      result.current.reportError(cloudflareError(URL_A));
    });
    fake.emit("nemuAidokuCfWaiting", { url: URL_A });
    act(() => result.current.dismiss());
    await flush();

    expect(fake.cancels()).toBe(1);
    expect(result.current.visible).toBe(false);
    // Nothing is in flight any more, so a new report may start again.
    act(() => {
      result.current.reportError(cloudflareError(URL_A));
    });
    expect(fake.solves).toHaveLength(2);
  });

  test("a native Failed for a solve this sheet never started lands in failed", () => {
    // Without a solver the sheet only explains the block; a failure another
    // scope's solve reports still settles it, with no step to blame.
    const fake = makeModule({ supportsSolver: false });
    const useSheet = createUseNemuAgentSheet(fake.module);
    const { result } = renderHook(() => useSheet());

    act(() => {
      result.current.reportError(cloudflareError(URL_A));
    });
    expect(result.current.status).toBe("needs-verification");
    expect(fake.solves).toHaveLength(0);

    fake.emit("nemuAidokuCfFailed", { url: URL_A, reason: "cancelled" });

    expect(result.current.status).toBe("failed");
    expect(result.current.failureReason).toBe("cancelled");
    expect(result.current.failedAt).toBeUndefined();
  });

  test("a solve call that throws synchronously lands in failed", async () => {
    const fake = makeModule({
      solve: () => {
        throw new Error("solveCloudflare is not a function");
      },
    });
    const useSheet = createUseNemuAgentSheet(fake.module);
    const { result } = renderHook(() => useSheet());

    expect(() =>
      act(() => {
        result.current.reportError(cloudflareError(URL_A));
      }),
    ).not.toThrow();
    await flush();

    expect(result.current.status).toBe("failed");
    expect(result.current.failedAt).toBe("opening");
  });

  test("a rejected solve call lands in failed and frees the sheet", async () => {
    const fake = makeModule({ solve: () => Promise.reject(new Error("no native module")) });
    const useSheet = createUseNemuAgentSheet(fake.module);
    const { result } = renderHook(() => useSheet());

    act(() => {
      result.current.reportError(cloudflareError(URL_A));
    });
    await flush();

    expect(result.current.status).toBe("failed");
    act(() => result.current.retry());
    expect(fake.solves).toHaveLength(2);
    await flush();
    expect(result.current.status).toBe("failed");
  });

  test("a site that refuses its own clearance does not reopen the sheet", async () => {
    // The endless popup: solve, retry, challenged again, solve…
    const fake = makeModule();
    let clock = 1_000;
    const useSheet = createUseNemuAgentSheet(fake.module, () => clock);
    const context = { sourceKey: "aidoku-community:multi.example" };
    let retries = 0;
    let sheet: ReturnType<typeof useSheet> | null = null;
    const { result } = renderHook(() => {
      sheet = useSheet({
        successHoldMs: 5,
        onSuccess: () => {
          retries += 1;
          sheet?.reportError(cloudflareError(URL_A), context);
        },
      });
      return sheet;
    });

    act(() => {
      result.current.reportError(cloudflareError(URL_A), context);
    });
    fake.emit("nemuAidokuCfSuccess", { url: URL_A });
    await wait(40);

    expect(retries).toBe(1);
    expect(fake.solves).toHaveLength(1);
    expect(result.current.visible).toBe(false);

    // Another source's challenge on the same host is its own check.
    act(() => {
      result.current.reportError(cloudflareError(URL_A), { sourceKey: "aidoku-community:multi.other" });
    });
    expect(fake.solves).toHaveLength(2);
    act(() => result.current.dismiss());

    // Later the clearance may simply have expired: ask again.
    clock += NEMU_AGENT_SOLVED_WINDOW_MS;
    act(() => {
      result.current.reportError(cloudflareError(URL_A), context);
    });
    expect(fake.solves).toHaveLength(3);
  });

  test("the solved window is shared between screens", () => {
    const fake = makeModule();
    const useSheet = createUseNemuAgentSheet(fake.module);
    const search = renderHook(() => useSheet({ successHoldMs: 10_000 }));
    const detail = renderHook(() => useSheet());

    act(() => {
      search.result.current.reportError(cloudflareError(URL_A));
    });
    fake.emit("nemuAidokuCfSuccess", { url: URL_A });
    act(() => {
      detail.result.current.reportError(cloudflareError(URL_A));
    });

    expect(detail.result.current.visible).toBe(false);
    expect(fake.solves).toHaveLength(1);
  });

  test("a cancelled solve can be asked for again at once", () => {
    const fake = makeModule();
    const useSheet = createUseNemuAgentSheet(fake.module);
    const { result } = renderHook(() => useSheet());

    act(() => {
      result.current.reportError(cloudflareError(URL_A));
    });
    act(() => result.current.dismiss());
    act(() => {
      result.current.reportError(cloudflareError(URL_A));
    });

    expect(fake.solves).toHaveLength(2);
    expect(result.current.visible).toBe(true);
  });

  test("a screen the user has left opens no sheet", () => {
    const fake = makeModule();
    const useSheet = createUseNemuAgentSheet(fake.module);
    const { result, rerender } = renderHook(({ focused }) => useSheet({ focused }), {
      initialProps: { focused: false },
    });

    act(() => {
      expect(result.current.reportError(cloudflareError(URL_A))).toBe(false);
    });
    expect(result.current.visible).toBe(false);
    expect(fake.solves).toHaveLength(0);

    rerender({ focused: true });
    act(() => {
      expect(result.current.reportError(cloudflareError(URL_A))).toBe(true);
    });
    expect(fake.solves).toHaveLength(1);
  });
});
