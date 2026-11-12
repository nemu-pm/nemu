import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { useRef } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { Window } from "happy-dom";
import { MOBILE_LAUNCH_REVEAL } from "./mobileLaunchRevealPlan";

// renderHook needs a DOM. Bun runs every test file in one process, so the
// globals go back afterwards for the tests that expect no `window`.
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
const windowInstance = new Window();
globalThis.window = windowInstance as unknown as typeof globalThis.window;
globalThis.document = windowInstance.document as unknown as typeof globalThis.document;
// The fade's veil wait ticks UI frames; under bun a frame is a macrotask.
globalThis.requestAnimationFrame = ((callback: () => void) =>
  setTimeout(callback, 0)) as unknown as typeof requestAnimationFrame;

const native = {
  pendingAtLoad: true,
  prepared: true,
  prepareCalls: [] as Array<{ mode: string; background: string }>,
  startCalls: 0,
};
mock.module("../../modules/nemu-window-layout", () => ({
  isLaunchRevealPending: () => native.pendingAtLoad,
  prepareLaunchReveal: async (mode: string, background: string) => {
    native.prepareCalls.push({ mode, background });
    return native.prepared;
  },
  startLaunchReveal: () => {
    native.startCalls += 1;
  },
  afterViewControllerTransitions: async () => undefined,
  nativeFoldableDevice: undefined,
}));

type SharedValue = { value: unknown };
const sharedValues: SharedValue[] = [];
mock.module("react-native-reanimated", () => ({
  Easing: { bezier: (...points: number[]) => ({ bezier: points }) },
  runOnJS: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  runOnUI: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  useAnimatedStyle: (build: () => unknown) => build(),
  useSharedValue: (initial: unknown) => {
    const ref = useRef<SharedValue | null>(null);
    if (!ref.current) {
      ref.current = { value: initial };
      sharedValues.push(ref.current);
    }
    return ref.current;
  },
  withDelay: (delay: number, animation: unknown) => ({ delay, animation }),
  withTiming: (to: number, config: unknown) => ({ to, config }),
}));

const {
  getMobileLaunchRevealPhaseForTests: phase,
  hideMobileLaunchScreenWithReveal,
  setMobileLaunchRevealPhaseForTests: setPhase,
  useMobileLaunchRevealGroup,
} = await import("./mobileLaunchReveal");

afterEach(() => cleanup());
afterAll(() => {
  globalThis.window = originalWindow;
  globalThis.document = originalDocument;
  globalThis.requestAnimationFrame = originalRequestAnimationFrame;
  void windowInstance.happyDOM.close();
});

beforeEach(() => {
  native.prepared = true;
  native.prepareCalls = [];
  native.startCalls = 0;
  sharedValues.length = 0;
  setPhase("pending");
});

function hideSplash() {
  const calls: Array<{ phaseAtHide: string }> = [];
  return {
    calls,
    resolving: async () => {
      calls.push({ phaseAtHide: phase() });
    },
    throwing: async () => {
      calls.push({ phaseAtHide: phase() });
      throw new Error("splash already hidden");
    },
  };
}

/** The reveal's phase rules (`mobileLaunchReveal.ts`, audit launch-splash-reveal.md B). */
describe("hideMobileLaunchScreenWithReveal", () => {
  test("the module starts pending on a cold launch", () => {
    expect(native.pendingAtLoad).toBe(true);
    expect(phase()).toBe("pending");
  });

  test("warm start (not pending): no reveal, the splash just hides", async () => {
    setPhase("done");
    const splash = hideSplash();
    await hideMobileLaunchScreenWithReveal({
      libraryRoute: true,
      reduceMotion: false,
      background: "#fff",
      hideSplash: splash.resolving,
    });
    expect(native.prepareCalls).toEqual([]);
    expect(native.startCalls).toBe(0);
    expect(splash.calls).toEqual([{ phaseAtHide: "done" }]);
    expect(phase()).toBe("done");
  });

  test("the native side refuses to prepare: done before the splash hides, no native reveal", async () => {
    native.prepared = false;
    const splash = hideSplash();
    await hideMobileLaunchScreenWithReveal({
      libraryRoute: true,
      reduceMotion: false,
      background: "#fff",
      hideSplash: splash.resolving,
    });
    expect(native.prepareCalls).toEqual([{ mode: "full", background: "#fff" }]);
    expect(splash.calls).toEqual([{ phaseAtHide: "done" }]);
    expect(native.startCalls).toBe(0);
    expect(phase()).toBe("done");
  });

  test("fade (another route, or Reduce Motion): done before the splash hides, native cross-fade after", async () => {
    const splash = hideSplash();
    await hideMobileLaunchScreenWithReveal({
      libraryRoute: false,
      reduceMotion: false,
      background: "#000",
      hideSplash: splash.resolving,
    });
    expect(native.prepareCalls).toEqual([{ mode: "fade", background: "#000" }]);
    expect(splash.calls).toEqual([{ phaseAtHide: "done" }]);
    expect(native.startCalls).toBe(1);
    expect(phase()).toBe("done");

    setPhase("pending");
    native.prepareCalls = [];
    await hideMobileLaunchScreenWithReveal({
      libraryRoute: true,
      reduceMotion: true,
      background: "#000",
      hideSplash: splash.resolving,
    });
    expect(native.prepareCalls).toEqual([{ mode: "fade", background: "#000" }]);
  });

  test("full (Library, motion): still pending while the splash hides, running once it has", async () => {
    const splash = hideSplash();
    await hideMobileLaunchScreenWithReveal({
      libraryRoute: true,
      reduceMotion: false,
      background: "#fff",
      hideSplash: splash.resolving,
    });
    expect(native.prepareCalls).toEqual([{ mode: "full", background: "#fff" }]);
    expect(splash.calls).toEqual([{ phaseAtHide: "pending" }]);
    expect(native.startCalls).toBe(1);
    expect(phase()).toBe("running");
  });

  test("full: the splash hide throws, the native reveal still starts and the error reaches the caller", async () => {
    const splash = hideSplash();
    await expect(
      hideMobileLaunchScreenWithReveal({
        libraryRoute: true,
        reduceMotion: false,
        background: "#fff",
        hideSplash: splash.throwing,
      }),
    ).rejects.toThrow("splash already hidden");
    expect(native.startCalls).toBe(1);
    expect(phase()).toBe("running");
  });

  test("fade: the splash hide throws, the phase is done and the cross-fade starts", async () => {
    const splash = hideSplash();
    await expect(
      hideMobileLaunchScreenWithReveal({
        libraryRoute: false,
        reduceMotion: false,
        background: "#fff",
        hideSplash: splash.throwing,
      }),
    ).rejects.toThrow("splash already hidden");
    expect(native.startCalls).toBe(1);
    expect(phase()).toBe("done");
  });

  test("not prepared and the splash hide throws: done, nothing started", async () => {
    native.prepared = false;
    const splash = hideSplash();
    await expect(
      hideMobileLaunchScreenWithReveal({
        libraryRoute: true,
        reduceMotion: false,
        background: "#fff",
        hideSplash: splash.throwing,
      }),
    ).rejects.toThrow("splash already hidden");
    expect(native.startCalls).toBe(0);
    expect(phase()).toBe("done");
  });
});

describe("useMobileLaunchRevealGroup", () => {
  test("mounted under the launch screen: hidden, then staggered in when the reveal runs", () => {
    const { result } = renderHook(() => useMobileLaunchRevealGroup("titles"));
    expect(result.current.initiallyHidden).toBe(true);
    expect(sharedValues).toHaveLength(1);
    expect(sharedValues[0]!.value).toBe(0);
    act(() => setPhase("running"));
    expect(sharedValues[0]!.value).toEqual({
      delay: MOBILE_LAUNCH_REVEAL.groupFirstDelayMs,
      animation: {
        to: 1,
        config: {
          duration: MOBILE_LAUNCH_REVEAL.groupDurationMs,
          easing: { bezier: [...MOBILE_LAUNCH_REVEAL.groupEasing] },
        },
      },
    });
  });

  test("mounted under the launch screen, the reveal turns out to be a fade: snaps into place", () => {
    renderHook(() => useMobileLaunchRevealGroup("titles"));
    act(() => setPhase("done"));
    expect(sharedValues[0]!.value).toBe(1);
  });

  test("mounted after the reveal started, or on a warm start: in place, never animated", () => {
    setPhase("running");
    const running = renderHook(() => useMobileLaunchRevealGroup("titles"));
    expect(running.result.current.initiallyHidden).toBe(false);
    expect(sharedValues[0]!.value).toBe(1);
    setPhase("done");
    const warm = renderHook(() => useMobileLaunchRevealGroup("titles"));
    expect(warm.result.current.initiallyHidden).toBe(false);
    expect(sharedValues[1]!.value).toBe(1);
  });
});
