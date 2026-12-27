import { describe, expect, test } from "bun:test";
import {
  initialMobileConvexAuthRearmState,
  isMobileConvexAuthStalled,
  MOBILE_CONVEX_AUTH_REARM_MAX_INTERVAL_MS,
  MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS,
  mobileConvexAuthRearmDelayMs,
  reduceMobileConvexAuthRearm,
  shouldRearmMobileConvexAuth,
  type MobileConvexAuthRearmEvent,
  type MobileConvexAuthRearmState,
} from "./mobileConvexAuthState";

const healthy = {
  sessionPresent: true,
  sessionPending: false,
  convexAuthLoading: false,
  convexAuthenticated: true,
};

const stalled = {
  sessionPresent: true,
  sessionPending: false,
  convexAuthLoading: false,
  convexAuthenticated: false,
};

describe("isMobileConvexAuthStalled", () => {
  test("a settled session that Convex reports signed out is stalled", () => {
    expect(isMobileConvexAuthStalled(stalled)).toBe(true);
  });

  test("healthy Convex auth is not stalled", () => {
    expect(isMobileConvexAuthStalled(healthy)).toBe(false);
  });

  test("unsettled states are not stalls", () => {
    expect(
      isMobileConvexAuthStalled({ ...stalled, convexAuthLoading: true }),
    ).toBe(false);
    expect(
      isMobileConvexAuthStalled({ ...stalled, sessionPending: true }),
    ).toBe(false);
    expect(
      isMobileConvexAuthStalled({ ...stalled, sessionPresent: false }),
    ).toBe(false);
  });
});

describe("mobileConvexAuthRearmDelayMs", () => {
  test("the first re-arm of a stall waits the minimum interval", () => {
    expect(mobileConvexAuthRearmDelayMs(0)).toBe(
      MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS,
    );
  });

  test("doubles per consecutive re-arm", () => {
    expect(mobileConvexAuthRearmDelayMs(1)).toBe(
      MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS * 2,
    );
    expect(mobileConvexAuthRearmDelayMs(2)).toBe(
      MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS * 4,
    );
  });

  test("caps so a permanent failure never stops retrying entirely", () => {
    expect(mobileConvexAuthRearmDelayMs(50)).toBe(
      MOBILE_CONVEX_AUTH_REARM_MAX_INTERVAL_MS,
    );
    expect(mobileConvexAuthRearmDelayMs(-3)).toBe(
      MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS,
    );
  });
});

describe("shouldRearmMobileConvexAuth", () => {
  test("never re-arms a non-stalled client", () => {
    expect(
      shouldRearmMobileConvexAuth(healthy, { lastAttemptAt: 0, now: 60_000 }),
    ).toBe(false);
    expect(
      shouldRearmMobileConvexAuth(
        { ...stalled, convexAuthLoading: true },
        { lastAttemptAt: 0, now: 60_000 },
      ),
    ).toBe(false);
  });

  test("re-arms a stall once the minimum interval has elapsed", () => {
    expect(
      shouldRearmMobileConvexAuth(stalled, {
        lastAttemptAt: 0,
        now: MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS,
      }),
    ).toBe(true);
  });

  test("throttles retries inside the minimum interval", () => {
    expect(
      shouldRearmMobileConvexAuth(stalled, {
        lastAttemptAt: 50_000,
        now: 50_000 + MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS - 1,
      }),
    ).toBe(false);
  });

  test("backs off as re-arms for one stall accumulate", () => {
    // A stall that never clears (revoked signing key, misconfigured
    // deployment) must not restart the websocket every 10s forever.
    const stillTooSoon = shouldRearmMobileConvexAuth(stalled, {
      lastAttemptAt: 0,
      consecutiveAttempts: 3,
      now: MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS,
    });
    expect(stillTooSoon).toBe(false);
    expect(
      shouldRearmMobileConvexAuth(stalled, {
        lastAttemptAt: 0,
        consecutiveAttempts: 3,
        now: mobileConvexAuthRearmDelayMs(3),
      }),
    ).toBe(true);
  });
});

describe("reduceMobileConvexAuthRearm", () => {
  // Wall-clock values: the first attempt of a stall is owed from
  // `lastAttemptAt = 0`, so any realistic `now` makes it due at once.
  const T0 = 1_700_000_000_000;
  const observe = (
    observation: typeof stalled,
    now: number,
  ): MobileConvexAuthRearmEvent => ({ type: "observe", observation, now });

  /** Runs the events in order; returns the final state and every effect in order. */
  function run(start: MobileConvexAuthRearmState, events: MobileConvexAuthRearmEvent[]) {
    const effects: string[] = [];
    let state = start;
    for (const event of events) {
      const next = reduceMobileConvexAuthRearm(state, event);
      state = next.state;
      effects.push(...next.effects);
    }
    return { state, effects };
  }

  const ok = initialMobileConvexAuthRearmState;
  const firstStall = run(ok, [observe(stalled, T0)]);

  test("a stall is re-armed as soon as it is observed, once", () => {
    expect(firstStall.effects).toEqual(["rearm"]);
    expect(firstStall.state).toEqual({ phase: "stalled", attempts: 1, lastAttemptAt: T0 });
    const again = reduceMobileConvexAuthRearm(firstStall.state, observe(stalled, T0 + 1));
    expect(again.state).toBe(firstStall.state);
    expect(again.effects).toEqual([]);
  });

  test("the poll and the foreground return obey the same backoff", () => {
    const tooSoon = run(firstStall.state, [
      { type: "tick", now: T0 + MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS * 2 - 1 },
      { type: "app-active", now: T0 + MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS * 2 - 1 },
    ]);
    expect(tooSoon.effects).toEqual([]);
    expect(tooSoon.state).toBe(firstStall.state);
    const second = reduceMobileConvexAuthRearm(firstStall.state, {
      type: "app-active",
      now: T0 + MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS * 2,
    });
    expect(second.effects).toEqual(["rearm"]);
    expect(second.state.attempts).toBe(2);
    // The third attempt waits twice as long again.
    const third = run(second.state, [
      { type: "tick", now: second.state.lastAttemptAt + MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS * 4 - 1 },
      { type: "tick", now: second.state.lastAttemptAt + MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS * 4 },
    ]);
    expect(third.effects).toEqual(["rearm"]);
    expect(third.state.attempts).toBe(3);
  });

  test("the backoff caps at the maximum interval", () => {
    let state = firstStall.state;
    for (let attempt = 1; attempt < 12; attempt += 1) {
      const next = reduceMobileConvexAuthRearm(state, {
        type: "tick",
        now: state.lastAttemptAt + MOBILE_CONVEX_AUTH_REARM_MAX_INTERVAL_MS,
      });
      expect(next.effects).toEqual(["rearm"]);
      state = next.state;
    }
    const tooSoon = reduceMobileConvexAuthRearm(state, {
      type: "tick",
      now: state.lastAttemptAt + MOBILE_CONVEX_AUTH_REARM_MAX_INTERVAL_MS - 1,
    });
    expect(tooSoon.effects).toEqual([]);
  });

  test("a recovered or signed-out client ends the stall; the next one starts from the shortest step", () => {
    const deep = run(firstStall.state, [
      { type: "tick", now: T0 + MOBILE_CONVEX_AUTH_REARM_MIN_INTERVAL_MS * 2 },
    ]).state;
    for (const observation of [healthy, { ...stalled, sessionPresent: false }]) {
      const ended = reduceMobileConvexAuthRearm(deep, observe(observation, T0 + 60_000));
      expect(ended.effects).toEqual([]);
      expect(ended.state).toEqual(ok);
      const next = reduceMobileConvexAuthRearm(ended.state, observe(stalled, T0 + 61_000));
      expect(next.effects).toEqual(["rearm"]);
      expect(next.state.attempts).toBe(1);
    }
  });

  test("an unsettled observation is neither a stall nor a recovery", () => {
    // Convex re-resolving after a re-arm reports `loading` for a moment; the
    // backoff must survive that, or every re-arm would reset it.
    const loading = reduceMobileConvexAuthRearm(
      firstStall.state,
      observe({ ...stalled, convexAuthLoading: true }, T0 + 1),
    );
    expect(loading.state).toBe(firstStall.state);
    expect(loading.effects).toEqual([]);
    const pending = reduceMobileConvexAuthRearm(ok, observe({ ...stalled, sessionPending: true }, T0));
    expect(pending.state).toBe(ok);
  });

  test("ticks and foreground returns while healthy do nothing", () => {
    for (const event of [{ type: "tick", now: T0 }, { type: "app-active", now: T0 }] as const) {
      const next = reduceMobileConvexAuthRearm(ok, event);
      expect(next.state).toBe(ok);
      expect(next.effects).toEqual([]);
    }
  });
});
