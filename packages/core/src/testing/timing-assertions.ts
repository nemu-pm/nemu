import { expect } from 'bun:test';

/**
 * Wall-clock budgets in tests (slice <= 50 ms, p99 <= 12 ms, ...) measure the host as much as
 * the code: on a busy laptop or a shared CI runner they fail with nothing wrong. They are
 * enforced only when NEMU_TIMING_ASSERTIONS=1 (`bun run test:timing`); otherwise a miss is
 * logged with a `[timing]` marker and the test continues to its correctness assertions.
 */
export const TIMING_ASSERTIONS_ENFORCED = process.env.NEMU_TIMING_ASSERTIONS === '1';

export function expectWithinBudget(label: string, actualMs: number, maxMs: number): void {
  if (TIMING_ASSERTIONS_ENFORCED) {
    expect(actualMs, `${label}: ${actualMs.toFixed(2)} ms must stay under ${maxMs} ms`).toBeLessThan(maxMs);
    return;
  }
  if (!(actualMs < maxMs)) {
    console.warn(
      `[timing] ${label}: ${actualMs.toFixed(2)} ms exceeds the ${maxMs} ms budget ` +
        '(not enforced; set NEMU_TIMING_ASSERTIONS=1 to fail on it)'
    );
  }
}
