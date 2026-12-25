import { describe, expect, test } from "bun:test";
import {
  dispatchSyncApplyRetry,
  initialSyncApplyRetryState,
  reduceSyncApplyRetry,
  type SyncApplyRetryEffect,
  type SyncApplyRetryEvent,
  type SyncApplyRetryState,
} from "./sync-apply-retry";

type Domain = "library" | "progress";

function run(events: SyncApplyRetryEvent<Domain>[]) {
  const holder: { current: SyncApplyRetryState<Domain> } = {
    current: initialSyncApplyRetryState,
  };
  const effects: SyncApplyRetryEffect<Domain>[] = [];
  for (const event of events) {
    effects.push(...dispatchSyncApplyRetry(holder, event));
  }
  return { state: holder.current, effects };
}

describe("reduceSyncApplyRetry", () => {
  test("the first failure schedules attempt 1; a failure while the timer runs is absorbed", () => {
    const first = reduceSyncApplyRetry<Domain>(initialSyncApplyRetryState, {
      type: "failed",
      domain: "library",
    });
    expect(first.effects).toEqual([
      { type: "schedule", domain: "library", attempt: 1 },
    ]);

    const second = reduceSyncApplyRetry(first.state, {
      type: "failed",
      domain: "library",
    });
    expect(second.state).toBe(first.state);
    expect(second.effects).toEqual([]);
  });

  test("attempts count up across fired timers until the domain applies cleanly", () => {
    const { state, effects } = run([
      { type: "failed", domain: "library" },
      { type: "fired", domain: "library" },
      { type: "failed", domain: "library" },
      { type: "fired", domain: "library" },
      { type: "failed", domain: "library" },
    ]);
    expect(effects).toEqual([
      { type: "schedule", domain: "library", attempt: 1 },
      { type: "retry", domain: "library" },
      { type: "schedule", domain: "library", attempt: 2 },
      { type: "retry", domain: "library" },
      { type: "schedule", domain: "library", attempt: 3 },
    ]);
    expect(state.scheduled).toEqual(["library"]);

    const clean = run([
      { type: "failed", domain: "library" },
      { type: "fired", domain: "library" },
      { type: "succeeded", domain: "library" },
      { type: "failed", domain: "library" },
    ]);
    expect(clean.effects.at(-1)).toEqual({
      type: "schedule",
      domain: "library",
      attempt: 1,
    });
  });

  test("a clean apply cancels the pending timer; a clean apply with nothing pending changes nothing", () => {
    const pending = run([{ type: "failed", domain: "library" }]);
    const settled = reduceSyncApplyRetry(pending.state, {
      type: "succeeded",
      domain: "library",
    });
    expect(settled.effects).toEqual([{ type: "cancel", domain: "library" }]);
    expect(settled.state).toEqual(initialSyncApplyRetryState);

    const idle = reduceSyncApplyRetry<Domain>(initialSyncApplyRetryState, {
      type: "succeeded",
      domain: "progress",
    });
    expect(idle.state).toBe(initialSyncApplyRetryState);
    expect(idle.effects).toEqual([]);
  });

  test("domains schedule independently", () => {
    const { state, effects } = run([
      { type: "failed", domain: "library" },
      { type: "failed", domain: "progress" },
      { type: "fired", domain: "progress" },
      { type: "succeeded", domain: "progress" },
    ]);
    expect(effects).toEqual([
      { type: "schedule", domain: "library", attempt: 1 },
      { type: "schedule", domain: "progress", attempt: 1 },
      { type: "retry", domain: "progress" },
    ]);
    expect(state).toEqual({ attempts: { library: 1 }, scheduled: ["library"] });
  });

  test("reset cancels every timer and forgets every count; reset while idle changes nothing", () => {
    const busy = run([
      { type: "failed", domain: "library" },
      { type: "failed", domain: "progress" },
      { type: "fired", domain: "progress" },
    ]);
    const reset = reduceSyncApplyRetry(busy.state, { type: "reset" });
    expect(reset.effects).toEqual([{ type: "cancel", domain: "library" }]);
    expect(reset.state).toBe(initialSyncApplyRetryState);

    const idle = reduceSyncApplyRetry<Domain>(initialSyncApplyRetryState, {
      type: "reset",
    });
    expect(idle.state).toBe(initialSyncApplyRetryState);
    expect(idle.effects).toEqual([]);
  });

  test("a timer that fires after its cancel is ignored", () => {
    const { state, effects } = run([
      { type: "failed", domain: "library" },
      { type: "succeeded", domain: "library" },
      { type: "fired", domain: "library" },
    ]);
    expect(effects).toEqual([
      { type: "schedule", domain: "library", attempt: 1 },
      { type: "cancel", domain: "library" },
    ]);
    expect(state).toEqual(initialSyncApplyRetryState);
  });
});
