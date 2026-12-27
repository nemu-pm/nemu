/**
 * Source settings store lifecycle
 *
 * The pure part of `source-settings.ts`: which phase the store is in, and how
 * values edited before the persisted read finished fold into that read.
 *
 * Phases:
 * - `idle`: nothing read yet.
 * - `loading`: one read in flight (single-flight).
 * - `ready`: in-memory values mirror the persisted ones; edits persist.
 * - `failed`: the read threw. Edits stay in memory and persist only after a
 *   later `initialize` succeeds, so a partial in-memory record can never
 *   overwrite the persisted one that was never read.
 * - `retired`: the profile lifetime ended in another tab; absorbing.
 */

export type SourceSettingsPhase =
  | "idle"
  | "loading"
  | "ready"
  | "failed"
  | "retired";

export interface SourceSettingsLifecycle {
  phase: SourceSettingsPhase;
  // Safe error category of the last failed read; null outside `failed`.
  error: string | null;
}

export type SourceSettingsLifecycleEvent =
  | { type: "load-start" }
  | { type: "load-ok" }
  | { type: "load-failed"; error: string }
  // The persisted store was wiped; empty memory is the truth again.
  | { type: "cleared" }
  // A clear rolled back. The generation bump already dropped any read that
  // was in flight, so a `loading` store has nothing to wait for.
  | { type: "clear-failed" }
  | { type: "retired" };

export const INITIAL_SOURCE_SETTINGS_LIFECYCLE: SourceSettingsLifecycle = {
  phase: "idle",
  error: null,
};

export function reduceSourceSettingsLifecycle(
  state: SourceSettingsLifecycle,
  event: SourceSettingsLifecycleEvent,
): SourceSettingsLifecycle {
  if (state.phase === "retired") return state;
  switch (event.type) {
    case "load-start":
      return state.phase === "idle" || state.phase === "failed"
        ? { phase: "loading", error: null }
        : state;
    case "load-ok":
      return state.phase === "loading" ? { phase: "ready", error: null } : state;
    case "load-failed":
      return state.phase === "loading"
        ? { phase: "failed", error: event.error }
        : state;
    case "cleared":
      return { phase: "ready", error: null };
    case "clear-failed":
      return state.phase === "loading" ? { phase: "idle", error: null } : state;
    case "retired":
      return { phase: "retired", error: null };
  }
}

// Edits made to one source while the store was not `ready`. The persisted
// record is still unknown at that point, so the store remembers what the edit
// meant rather than the resulting partial record.
export interface SourceSettingsLocalEdit {
  // `resetSettings` ran: the persisted record is dropped before merging.
  reset: boolean;
  // Keys removed with `deleteSetting`; dropped from the persisted record.
  deletedKeys: Set<string>;
}

export type SourceSettingsWrite =
  | { kind: "save"; sourceKey: string; values: Record<string, unknown> }
  | { kind: "delete"; sourceKey: string };

/**
 * Fold the persisted read into the live in-memory values. Live values win
 * over persisted ones; a reset drops the persisted record; deleted keys are
 * removed from it. Returns the merged map and the writes that bring the
 * persisted store up to date for every source edited before the read.
 */
export function mergeLoadedSourceSettings(
  persisted: Map<string, Record<string, unknown>>,
  live: Map<string, Record<string, unknown>>,
  edits: Map<string, SourceSettingsLocalEdit>,
): {
  values: Map<string, Record<string, unknown>>;
  writes: SourceSettingsWrite[];
} {
  const values = new Map<string, Record<string, unknown>>();
  for (const [sourceKey, record] of persisted) {
    const edit = edits.get(sourceKey);
    if (edit?.reset) continue;
    const kept = { ...record };
    for (const key of edit?.deletedKeys ?? []) delete kept[key];
    if (Object.keys(kept).length > 0) values.set(sourceKey, kept);
  }
  for (const [sourceKey, record] of live) {
    values.set(sourceKey, { ...(values.get(sourceKey) ?? {}), ...record });
  }
  const writes: SourceSettingsWrite[] = [];
  for (const sourceKey of edits.keys()) {
    const merged = values.get(sourceKey);
    writes.push(
      merged
        ? { kind: "save", sourceKey, values: merged }
        : { kind: "delete", sourceKey },
    );
  }
  return { values, writes };
}
