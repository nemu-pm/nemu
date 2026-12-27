import { describe, expect, test } from "bun:test";
import {
  createMobileHttpForegroundGate,
  MOBILE_HTTP_FOREGROUND_WAIT_MAX_MS,
} from "./mobileHttpForegroundGate";

type State = "active" | "background" | "inactive";

function fakeAppState(initial: State | null) {
  const listeners: Array<(state: State) => void> = [];
  return {
    appState: {
      currentState: initial,
      addEventListener(_type: "change", next: (state: State) => void) {
        listeners.push(next);
        return { remove() {} };
      },
    },
    emit(state: State) {
      for (const listener of listeners) listener(state);
    },
  };
}

async function settled(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

/**
 * The gate's rules (`mobileHttpForegroundGate.ts`): only "background" bumps
 * the epoch, only "active" releases waiters, "inactive" does neither.
 */
describe("mobileHttpForegroundGate", () => {
  test("starts active when AppState has no current state yet", () => {
    const fake = fakeAppState(null);
    const gate = createMobileHttpForegroundGate(fake.appState as never);
    expect(gate.isActive()).toBe(true);
    expect(gate.backgroundEpoch()).toBe(0);
  });

  test("active → inactive → active (Control Centre): no epoch, nothing to wake", async () => {
    const fake = fakeAppState("active");
    const gate = createMobileHttpForegroundGate(fake.appState as never);
    fake.emit("inactive");
    expect(gate.isActive()).toBe(false);
    expect(gate.backgroundEpoch()).toBe(0);
    // A request started while inactive waits: inactive is not the foreground.
    let released = false;
    void gate.waitForActive().then(() => {
      released = true;
    });
    await settled();
    expect(released).toBe(false);
    fake.emit("active");
    await settled();
    expect(released).toBe(true);
    expect(gate.backgroundEpoch()).toBe(0);
  });

  test("active → inactive → background → active: one epoch, waiters released once", async () => {
    const fake = fakeAppState("active");
    const gate = createMobileHttpForegroundGate(fake.appState as never);
    fake.emit("inactive");
    fake.emit("background");
    expect(gate.backgroundEpoch()).toBe(1);
    let releases = 0;
    void gate.waitForActive().then(() => {
      releases += 1;
    });
    void gate.waitForActive().then(() => {
      releases += 1;
    });
    await settled();
    expect(releases).toBe(0);
    fake.emit("active");
    await settled();
    expect(releases).toBe(2);
    expect(gate.isActive()).toBe(true);
    // The waiters are gone: a second activation wakes nobody twice.
    fake.emit("background");
    fake.emit("active");
    await settled();
    expect(releases).toBe(2);
    expect(gate.backgroundEpoch()).toBe(2);
  });

  test("background → background (repeated event) bumps the epoch once", () => {
    const fake = fakeAppState("active");
    const gate = createMobileHttpForegroundGate(fake.appState as never);
    fake.emit("background");
    fake.emit("background");
    expect(gate.backgroundEpoch()).toBe(1);
    fake.emit("inactive");
    fake.emit("background");
    // inactive → background without an active in between is a new background.
    expect(gate.backgroundEpoch()).toBe(2);
  });

  test("a waiter already in the foreground resolves at once", async () => {
    const fake = fakeAppState("active");
    const gate = createMobileHttpForegroundGate(fake.appState as never);
    let released = false;
    void gate.waitForActive().then(() => {
      released = true;
    });
    await Promise.resolve();
    expect(released).toBe(true);
  });

  test("the cap is ten minutes and releases a waiter without changing the state", async () => {
    expect(MOBILE_HTTP_FOREGROUND_WAIT_MAX_MS).toBe(10 * 60_000);
    const fake = fakeAppState("background");
    const gate = createMobileHttpForegroundGate(fake.appState as never, { maxWaitMs: 5 });
    const startedAt = Date.now();
    await gate.waitForActive();
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(4);
    expect(gate.isActive()).toBe(false);
    expect(gate.backgroundEpoch()).toBe(0);
  });

  test("an abort releases its own waiter only and clears its timer", async () => {
    const fake = fakeAppState("background");
    const gate = createMobileHttpForegroundGate(fake.appState as never, { maxWaitMs: 60_000 });
    const controller = new AbortController();
    let aborted = false;
    let other = false;
    void gate.waitForActive(controller.signal).then(() => {
      aborted = true;
    });
    void gate.waitForActive().then(() => {
      other = true;
    });
    controller.abort();
    await settled();
    expect(aborted).toBe(true);
    expect(other).toBe(false);
    fake.emit("active");
    await settled();
    expect(other).toBe(true);
  });

  test("a signal already aborted still resolves (the caller reports the abort)", async () => {
    const fake = fakeAppState("background");
    const gate = createMobileHttpForegroundGate(fake.appState as never, { maxWaitMs: 60_000 });
    const controller = new AbortController();
    controller.abort();
    let released = false;
    void gate.waitForActive(controller.signal).then(() => {
      released = true;
    });
    await settled();
    // An already-aborted signal fires no "abort" event: the waiter waits for
    // the foreground or the cap, as today. Pinned so a change is deliberate.
    expect(released).toBe(false);
    fake.emit("active");
    await settled();
    expect(released).toBe(true);
  });
});
