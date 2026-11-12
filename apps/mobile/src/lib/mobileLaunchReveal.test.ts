import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { useRef } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { Window } from "happy-dom";
import type { MobileIdleTaskEnvironment } from "./mobileIdleTask";
import {
  getMobileLaunchRevealDurationMs,
  MOBILE_LAUNCH_REVEAL,
} from "./mobileLaunchRevealPlan";
import {
  isMobileLaunchSourceWorkAllowed,
  resetMobileLaunchSourceWorkForTests,
  waitForMobileLaunchSourceWork,
} from "./mobileLaunchSourceWork";
import {
  claimMobileSplashHide,
  MOBILE_SPLASH_CONTENT_TIMEOUT_MS,
  registerMobileSplashForceHide,
  resetMobileLaunchContentReadyForTests,
  startMobileSplashSafetyCap,
} from "./mobileSplashScreen";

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
  skipMobileLaunchReveal,
  useMobileLaunchRevealGroup,
} = await import("./mobileLaunchReveal");
const { forceHideMobileLaunchScreen } = await import("./mobileLaunchSequence");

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

  test("full: done once the last group has had time to finish its stagger", async () => {
    // Audit launch-splash-reveal.md B / B13: `running` used to be the phase
    // for the rest of the process. Nothing listens for `done` after
    // `running` today, but the phase must tell the truth.
    const splash = hideSplash();
    await hideMobileLaunchScreenWithReveal({
      libraryRoute: true,
      reduceMotion: false,
      background: "#fff",
      hideSplash: splash.resolving,
    });
    expect(phase()).toBe("running");
    await new Promise((resolve) =>
      setTimeout(resolve, getMobileLaunchRevealDurationMs() + 60),
    );
    expect(phase()).toBe("done");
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

  test("a group that animated keeps its animation when the reveal completes", () => {
    // Audit launch-splash-reveal.md B / B13: `done` after `running` must not
    // snap a group that is mid-stagger (or has finished it) to 1 again.
    renderHook(() => useMobileLaunchRevealGroup("titles"));
    act(() => setPhase("running"));
    const animated = sharedValues[0]!.value;
    expect(animated).toMatchObject({ delay: MOBILE_LAUNCH_REVEAL.groupFirstDelayMs });
    act(() => setPhase("done"));
    expect(sharedValues[0]!.value).toBe(animated);
  });

  test("mounted under the launch screen, the reveal turns out to be a fade: snaps into place", () => {
    renderHook(() => useMobileLaunchRevealGroup("titles"));
    act(() => setPhase("done"));
    expect(sharedValues[0]!.value).toBe(1);
  });

  test("the reveal is skipped: a mounted group snaps into place, a later one is in place", () => {
    renderHook(() => useMobileLaunchRevealGroup("titles"));
    expect(sharedValues[0]!.value).toBe(0);
    act(() => skipMobileLaunchReveal());
    expect(phase()).toBe("done");
    expect(sharedValues[0]!.value).toBe(1);
    const later = renderHook(() => useMobileLaunchRevealGroup("titles"));
    expect(later.result.current.initiallyHidden).toBe(false);
    expect(sharedValues[1]!.value).toBe(1);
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

/**
 * The three launch modules through the safety cap (`mobileLaunchSequence.ts`,
 * audit launch-splash-reveal.md composite).
 */
describe("launch sequence: the safety cap expires before the root laid out", () => {
  function manualIdle() {
    const tasks: Array<() => void> = [];
    const environment: MobileIdleTaskEnvironment = {
      requestIdleCallback: (callback) => {
        tasks.push(callback);
        return tasks.length;
      },
      cancelIdleCallback: () => undefined,
      setTimeout: (callback, delay) => setTimeout(callback, delay),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    };
    return { environment, flush: () => tasks.splice(0).forEach((task) => task()) };
  }

  afterEach(() => {
    resetMobileLaunchContentReadyForTests();
    resetMobileLaunchSourceWorkForTests();
  });

  test("the launch screen lifts without a reveal, the groups are in place, the gate opens at idle", async () => {
    resetMobileLaunchContentReadyForTests();
    const idle = manualIdle();
    resetMobileLaunchSourceWorkForTests(idle.environment);
    const hides: string[] = [];
    registerMobileSplashForceHide(() => {
      void forceHideMobileLaunchScreen(async () => {
        hides.push(phase());
      });
    });
    let allowed = false;
    void waitForMobileLaunchSourceWork().then(() => {
      allowed = true;
    });
    // The Library mounted under the launch screen, its groups waiting.
    renderHook(() => useMobileLaunchRevealGroup("titles"));
    expect(sharedValues[0]!.value).toBe(0);

    startMobileSplashSafetyCap(Date.now() - MOBILE_SPLASH_CONTENT_TIMEOUT_MS);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    // Hidden with the reveal already skipped: no native reveal, the mounted
    // group in place, a group mounted later in place too.
    expect(hides).toEqual(["done"]);
    expect(native.prepareCalls).toEqual([]);
    expect(native.startCalls).toBe(0);
    expect(sharedValues[0]!.value).toBe(1);
    const later = renderHook(() => useMobileLaunchRevealGroup("titles"));
    expect(later.result.current.initiallyHidden).toBe(false);
    // The root, laying out afterwards, has nothing left to hide.
    expect(claimMobileSplashHide()).toBe(false);
    // Source work waits for the first idle period after the hide.
    expect(allowed).toBe(false);
    expect(isMobileLaunchSourceWorkAllowed()).toBe(false);
    idle.flush();
    await Promise.resolve();
    expect(allowed).toBe(true);
  });
});
