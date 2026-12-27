// Retry bookkeeping for a failed snapshot apply, one schedule per domain.
//
// A sync bridge applies each cloud snapshot domain in its own effect, and that
// effect only re-runs when the domain's cloud inputs change. An exception
// inside the apply (a store failure, a network failure inside a reconciliation
// mutation) would otherwise leave the domain unapplied until the cloud data
// changed again or the app restarted. The bridge therefore keeps a retry
// revision per domain in the effect dependencies and bumps it when a backoff
// timer fires.
//
// This reducer owns the rules; the bridge owns the timers and the revisions
// and runs the effects: `schedule` starts a timer for the given attempt,
// `cancel` clears it, `retry` bumps the domain's revision. The web and mobile
// bridges share the rules and differ only in their domains and delay curve.

export type SyncApplyRetryState<Domain extends string> = {
  /** Failed attempts since the domain last applied cleanly. */
  attempts: Readonly<Partial<Record<Domain, number>>>;
  /** Domains whose retry timer is running. */
  scheduled: readonly Domain[];
};

export type SyncApplyRetryEvent<Domain extends string> =
  | { type: "failed"; domain: Domain }
  | { type: "succeeded"; domain: Domain }
  | { type: "fired"; domain: Domain }
  | { type: "reset" };

export type SyncApplyRetryEffect<Domain extends string> =
  | { type: "schedule"; domain: Domain; attempt: number }
  | { type: "cancel"; domain: Domain }
  | { type: "retry"; domain: Domain };

export type SyncApplyRetryTransition<Domain extends string> = {
  state: SyncApplyRetryState<Domain>;
  effects: SyncApplyRetryEffect<Domain>[];
};

export const initialSyncApplyRetryState: SyncApplyRetryState<never> = {
  attempts: {},
  scheduled: [],
};

/**
 * Rules:
 * - A failure while the domain's timer runs is absorbed: one timer per domain.
 * - Attempts count up across fired timers and reset only on a clean apply, so
 *   a domain that keeps failing walks the backoff curve to its cap.
 * - A clean apply cancels the pending timer, if any.
 * - `reset` (account or store swap, unmount) cancels every timer and forgets
 *   every count, so the next account does not inherit a maxed-out delay.
 * - A `fired` event for a domain without a timer is ignored; cancel always
 *   wins over a timer that still fires.
 *
 * Returns the same state object when nothing changed.
 */
export function reduceSyncApplyRetry<Domain extends string>(
  state: SyncApplyRetryState<Domain>,
  event: SyncApplyRetryEvent<Domain>,
): SyncApplyRetryTransition<Domain> {
  switch (event.type) {
    case "failed": {
      if (state.scheduled.includes(event.domain)) return { state, effects: [] };
      const attempt = (state.attempts[event.domain] ?? 0) + 1;
      return {
        state: {
          attempts: { ...state.attempts, [event.domain]: attempt },
          scheduled: [...state.scheduled, event.domain],
        },
        effects: [{ type: "schedule", domain: event.domain, attempt }],
      };
    }
    case "fired": {
      if (!state.scheduled.includes(event.domain)) return { state, effects: [] };
      return {
        state: {
          attempts: state.attempts,
          scheduled: state.scheduled.filter((domain) => domain !== event.domain),
        },
        effects: [{ type: "retry", domain: event.domain }],
      };
    }
    case "succeeded": {
      const wasScheduled = state.scheduled.includes(event.domain);
      if (!wasScheduled && state.attempts[event.domain] === undefined) {
        return { state, effects: [] };
      }
      const attempts = { ...state.attempts };
      delete attempts[event.domain];
      return {
        state: {
          attempts,
          scheduled: wasScheduled
            ? state.scheduled.filter((domain) => domain !== event.domain)
            : state.scheduled,
        },
        effects: wasScheduled ? [{ type: "cancel", domain: event.domain }] : [],
      };
    }
    case "reset": {
      if (
        state.scheduled.length === 0 &&
        Object.keys(state.attempts).length === 0
      ) {
        return { state, effects: [] };
      }
      return {
        state: initialSyncApplyRetryState,
        effects: state.scheduled.map((domain) => ({ type: "cancel", domain })),
      };
    }
  }
}

/** Reduce in place on a mutable holder (a React ref) and return the effects. */
export function dispatchSyncApplyRetry<Domain extends string>(
  holder: { current: SyncApplyRetryState<Domain> },
  event: SyncApplyRetryEvent<Domain>,
): SyncApplyRetryEffect<Domain>[] {
  const next = reduceSyncApplyRetry(holder.current, event);
  holder.current = next.state;
  return next.effects;
}
