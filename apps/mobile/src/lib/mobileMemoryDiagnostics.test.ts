import { describe, expect, test } from "bun:test";
import {
  MOBILE_MEMORY_DIAGNOSTICS_INTERVAL_MS,
  mobileMemoryContext,
  startMobileMemoryDiagnostics,
  type MobileMemoryContext,
  type MobileMemoryDiagnosticsDeps,
  type MobileMemoryReading,
} from "./mobileMemoryDiagnostics";

const MIB = 1024 * 1024;

function harness(readings: (MobileMemoryReading | null)[], active = true) {
  const contexts: MobileMemoryContext[] = [];
  const breadcrumbs: MobileMemoryContext[] = [];
  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  let activeListener: ((active: boolean) => void) | null = null;
  let warningListener: (() => void) | null = null;
  let index = 0;
  const deps: MobileMemoryDiagnosticsDeps = {
    read: () => readings[Math.min(index++, readings.length - 1)] ?? null,
    setContext: (context) => contexts.push(context),
    addWarningBreadcrumb: (context) => breadcrumbs.push(context),
    onActiveChange: (listener) => {
      activeListener = listener;
      return () => {
        activeListener = null;
      };
    },
    onMemoryWarning: (listener) => {
      warningListener = listener;
      return () => {
        warningListener = null;
      };
    },
    isActive: () => active,
    setInterval: (callback, ms) => {
      expect(ms).toBe(MOBILE_MEMORY_DIAGNOSTICS_INTERVAL_MS);
      const id = nextTimer++;
      timers.set(id, callback);
      return id;
    },
    clearInterval: (handle) => timers.delete(handle as number),
  };
  return {
    deps,
    contexts,
    breadcrumbs,
    timers,
    tick: () => [...timers.values()].forEach((callback) => callback()),
    setActive: (next: boolean) => activeListener?.(next),
    warn: () => warningListener?.(),
    subscribed: () => activeListener !== null || warningListener !== null,
  };
}

describe("mobileMemoryContext", () => {
  test("whole MiB, with the limit as available plus footprint", () => {
    expect(mobileMemoryContext({ available: 2900.4 * MIB, footprint: 1100.6 * MIB })).toEqual({
      available_mb: 2900,
      footprint_mb: 1101,
      limit_mb: 4001,
    });
  });

  test("no footprint, no limit", () => {
    expect(mobileMemoryContext({ available: 0 })).toEqual({ available_mb: 0 });
  });
});

describe("startMobileMemoryDiagnostics", () => {
  test("sets the context at start and refreshes it on a timer while active", () => {
    const h = harness([
      { available: 3000 * MIB, footprint: 500 * MIB },
      { available: 2000 * MIB, footprint: 1500 * MIB },
    ]);
    startMobileMemoryDiagnostics(h.deps);
    expect(h.contexts).toEqual([{ available_mb: 3000, footprint_mb: 500, limit_mb: 3500 }]);
    expect(h.timers.size).toBe(1);
    h.tick();
    expect(h.contexts.at(-1)).toEqual({ available_mb: 2000, footprint_mb: 1500, limit_mb: 3500 });
  });

  test("an unchanged reading is not written again", () => {
    const h = harness([{ available: 3000 * MIB, footprint: 500 * MIB }]);
    startMobileMemoryDiagnostics(h.deps);
    h.tick();
    h.tick();
    expect(h.contexts).toHaveLength(1);
  });

  test("a memory warning refreshes and leaves a breadcrumb with the reading", () => {
    const h = harness([
      { available: 3000 * MIB, footprint: 500 * MIB },
      { available: 120 * MIB, footprint: 3380 * MIB },
    ]);
    startMobileMemoryDiagnostics(h.deps);
    h.warn();
    expect(h.breadcrumbs).toEqual([{ available_mb: 120, footprint_mb: 3380, limit_mb: 3500 }]);
    expect(h.contexts.at(-1)).toEqual(h.breadcrumbs[0]!);
  });

  test("the timer runs only while active; leaving active still records a reading", () => {
    const h = harness(
      [
        { available: 3000 * MIB, footprint: 500 * MIB },
        { available: 2900 * MIB, footprint: 600 * MIB },
      ],
      false,
    );
    startMobileMemoryDiagnostics(h.deps);
    expect(h.timers.size).toBe(0);
    h.setActive(true);
    expect(h.timers.size).toBe(1);
    h.setActive(false);
    expect(h.timers.size).toBe(0);
    expect(h.contexts.at(-1)).toEqual({ available_mb: 2900, footprint_mb: 600, limit_mb: 3500 });
  });

  test("stop clears the timer and both subscriptions", () => {
    const h = harness([{ available: 3000 * MIB, footprint: 500 * MIB }]);
    const stop = startMobileMemoryDiagnostics(h.deps);
    stop();
    expect(h.timers.size).toBe(0);
    expect(h.subscribed()).toBe(false);
  });

  test("nothing to read (Android, web, an older binary): no context, no subscriptions", () => {
    const h = harness([null]);
    startMobileMemoryDiagnostics(h.deps);
    expect(h.contexts).toEqual([]);
    expect(h.timers.size).toBe(0);
    expect(h.subscribed()).toBe(false);
  });
});
