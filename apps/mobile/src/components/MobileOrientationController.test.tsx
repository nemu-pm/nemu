import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, render } from "@testing-library/react";
import { Window } from "happy-dom";

// render needs a DOM. Bun runs every test file in one process, so the
// globals go back afterwards for the tests that expect no `window`.
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const windowInstance = new Window();
globalThis.window = windowInstance as unknown as typeof globalThis.window;
globalThis.document = windowInstance.document as unknown as typeof globalThis.document;

mock.module("react-native", () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
  Platform: { OS: "ios", isPad: false },
}));

const orientation = { calls: [] as string[] };
mock.module("expo-screen-orientation", () => ({
  OrientationLock: { PORTRAIT_UP: "PORTRAIT_UP" },
  lockAsync: async (lock: string) => {
    orientation.calls.push(`lock:${lock}`);
  },
  unlockAsync: async () => {
    orientation.calls.push("unlock");
  },
}));

/** The view-controller transitions the controller waits on, released by the test. */
const transitions: Array<() => void> = [];
mock.module("../../modules/nemu-window-layout", () => ({
  afterViewControllerTransitions: () =>
    new Promise<void>((resolve) => {
      transitions.push(resolve);
    }),
  nativeFoldableDevice: undefined,
  isLaunchRevealPending: () => false,
  prepareLaunchReveal: async () => false,
  startLaunchReveal: () => undefined,
}));
mock.module("@/lib/MobileWindowLayoutContext", () => ({
  useMobileObservedWindowLayout: () => null,
}));

const { MobileOrientationController } = await import("./MobileOrientationController");
const { setMobileDeviceFormFactor, setMobileReaderPortraitRequest } = await import(
  "@/lib/mobileOrientationStore"
);

async function settled(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function releaseTransitions(): void {
  for (const resolve of transitions.splice(0)) resolve();
}

afterEach(() => cleanup());
afterAll(() => {
  globalThis.window = originalWindow;
  globalThis.document = originalDocument;
  void windowInstance.happyDOM.close();
});

beforeEach(() => {
  orientation.calls = [];
  transitions.length = 0;
  setMobileReaderPortraitRequest(false);
});

/** The lock effect's rules (`MobileOrientationController.tsx:52–71`, audit connectivity-orientation.md B). */
describe("MobileOrientationController", () => {
  test("an ordinary iPhone is held portrait from the first render", async () => {
    setMobileDeviceFormFactor("phone");
    render(<MobileOrientationController />);
    await settled();
    expect(orientation.calls).toEqual(["lock:PORTRAIT_UP"]);
    // The reader's request changes nothing on a phone.
    act(() => setMobileReaderPortraitRequest(true));
    act(() => setMobileReaderPortraitRequest(false));
    await settled();
    expect(orientation.calls).toEqual(["lock:PORTRAIT_UP"]);
  });

  test("a foldable rotates until the reader asks for portrait; the release waits for the pop", async () => {
    setMobileDeviceFormFactor("foldable");
    render(<MobileOrientationController />);
    await settled();
    expect(orientation.calls).toEqual([]);
    act(() => setMobileReaderPortraitRequest(true));
    await settled();
    // Taking portrait applies at once.
    expect(orientation.calls).toEqual(["lock:PORTRAIT_UP"]);
    expect(transitions).toHaveLength(0);
    act(() => setMobileReaderPortraitRequest(false));
    await settled();
    // Releasing waits for the running screen transition.
    expect(orientation.calls).toEqual(["lock:PORTRAIT_UP"]);
    expect(transitions).toHaveLength(1);
    releaseTransitions();
    await settled();
    expect(orientation.calls).toEqual(["lock:PORTRAIT_UP", "unlock"]);
  });

  test("a request that changes while the release waits wins: the awaited unlock never runs", async () => {
    // Orientation lock on, the reader closed and reopened before the pop
    // finished (the audit's open question).
    setMobileDeviceFormFactor("foldable");
    render(<MobileOrientationController />);
    act(() => setMobileReaderPortraitRequest(true));
    await settled();
    act(() => setMobileReaderPortraitRequest(false));
    await settled();
    expect(transitions).toHaveLength(1);
    act(() => setMobileReaderPortraitRequest(true));
    await settled();
    // The new reader took portrait at once.
    expect(orientation.calls).toEqual(["lock:PORTRAIT_UP", "lock:PORTRAIT_UP"]);
    releaseTransitions();
    await settled();
    // The stale release was cancelled by the effect cleanup.
    expect(orientation.calls).toEqual(["lock:PORTRAIT_UP", "lock:PORTRAIT_UP"]);
    // A later release still unlocks after its own transition.
    act(() => setMobileReaderPortraitRequest(false));
    await settled();
    expect(transitions).toHaveLength(1);
    releaseTransitions();
    await settled();
    expect(orientation.calls).toEqual(["lock:PORTRAIT_UP", "lock:PORTRAIT_UP", "unlock"]);
  });

  test("unmounting while the release waits leaves the orientation alone", async () => {
    setMobileDeviceFormFactor("foldable");
    const view = render(<MobileOrientationController />);
    act(() => setMobileReaderPortraitRequest(true));
    await settled();
    act(() => setMobileReaderPortraitRequest(false));
    await settled();
    view.unmount();
    releaseTransitions();
    await settled();
    expect(orientation.calls).toEqual(["lock:PORTRAIT_UP"]);
  });
});
