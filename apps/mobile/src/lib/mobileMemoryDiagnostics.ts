/**
 * Memory headroom in crash reports. iOS reports an out-of-memory kill only at
 * the next launch, with no stack (Sentry's "WatchdogTermination"); the scope
 * the native SDK persisted before the kill is all that event carries. Keeping
 * a `memory` context there (what the app could still allocate, its
 * footprint, and their sum, the limit it was held to) tells a memory kill
 * from a hang and shows whether the increased memory limit applied.
 *
 * Numbers only, in whole MiB. Started and stopped with crash reporting, so an
 * opted-out launch never reads or sends anything.
 */

export type MobileMemoryReading = { available: number; footprint?: number };

export type MobileMemoryContext = {
  available_mb: number;
  footprint_mb?: number;
  limit_mb?: number;
};

/** How often the context is refreshed while the app is active. */
export const MOBILE_MEMORY_DIAGNOSTICS_INTERVAL_MS = 30_000;

const MIB = 1024 * 1024;

export function mobileMemoryContext(reading: MobileMemoryReading): MobileMemoryContext {
  const available = Math.max(0, Math.round(reading.available / MIB));
  if (reading.footprint === undefined) return { available_mb: available };
  const footprint = Math.max(0, Math.round(reading.footprint / MIB));
  return { available_mb: available, footprint_mb: footprint, limit_mb: available + footprint };
}

export type MobileMemoryDiagnosticsDeps = {
  read: () => MobileMemoryReading | null;
  setContext: (context: MobileMemoryContext) => void;
  addWarningBreadcrumb: (context: MobileMemoryContext) => void;
  /** Calls back with true when the app becomes active, false when it leaves. Returns an unsubscribe. */
  onActiveChange: (listener: (active: boolean) => void) => () => void;
  /** Calls back on each system memory warning. Returns an unsubscribe. */
  onMemoryWarning: (listener: () => void) => () => void;
  isActive: () => boolean;
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

/** Starts refreshing the context; returns the stop function. */
export function startMobileMemoryDiagnostics(deps: MobileMemoryDiagnosticsDeps): () => void {
  let last: string | null = null;
  let timer: unknown = null;

  const refresh = (): MobileMemoryContext | null => {
    const reading = deps.read();
    if (!reading) return null;
    const context = mobileMemoryContext(reading);
    const key = JSON.stringify(context);
    // Each change is written through to the native scope (and its file):
    // skip a reading that rounds to the last one.
    if (key !== last) {
      last = key;
      deps.setContext(context);
    }
    return context;
  };

  const startTimer = () => {
    if (timer === null) timer = deps.setInterval(refresh, MOBILE_MEMORY_DIAGNOSTICS_INTERVAL_MS);
  };
  const stopTimer = () => {
    if (timer !== null) deps.clearInterval(timer);
    timer = null;
  };

  if (!refresh()) return () => {};
  if (deps.isActive()) startTimer();

  const unsubscribeActive = deps.onActiveChange((active) => {
    // Leaving active refreshes too: a kill in the background (or while
    // suspended) then carries the last foreground reading.
    refresh();
    if (active) startTimer();
    else stopTimer();
  });
  const unsubscribeWarning = deps.onMemoryWarning(() => {
    const context = refresh();
    if (context) deps.addWarningBreadcrumb(context);
  });

  return () => {
    stopTimer();
    unsubscribeActive();
    unsubscribeWarning();
  };
}
