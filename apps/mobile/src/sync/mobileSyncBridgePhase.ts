// The foreground snapshot bridge's phase, derived from its render inputs.
//
// `ConfiguredMobileSyncBridge` (MobileSyncProvider.tsx) subscribes to seven
// paginated cloud queries, pages them under a shared budget, and applies the
// complete snapshot in three domain effects. Which of those may run was spread
// over five guard chains; this module is the one place that answers "why is
// nothing syncing". The bridge still owns the runtime fences that are read at
// effect time (`isMobileSyncSuspended`, `makeMobileSyncRunGuard`).
//
// Two stages, because the pagination plan depends on the subscription:
// `resolveMobileSyncSnapshotSubscription` decides the paginated-query
// arguments from the auth state, the durable budget gate and the cloud
// generation; `resolveMobileSyncBridgePhase` adds the plan and the assembled
// snapshot on top.

import {
  areSyncAccountIdentitiesAligned,
  type SyncSnapshotPaginationPlan,
  type SyncSnapshotResourceKey,
} from "@nemu/core";

/** The persisted budget gate, read for one profile store and account. */
export type MobileSyncSnapshotGate<TStore> = {
  store: TStore;
  accountId: string;
  blockedGeneration: number | null;
};

export type MobileSyncSnapshotSubscriptionInput<TStore> = {
  isAuthenticated: boolean;
  sessionUserId: string | undefined;
  /** The websocket's user; `undefined` while `api.auth.getCurrentUserId` loads. */
  convexUserId: string | undefined;
  store: TStore;
  snapshotGate: MobileSyncSnapshotGate<TStore> | null;
  cloudGeneration: { generation: number } | undefined;
};

export type MobileSyncBridgePhaseInput<TStore> =
  MobileSyncSnapshotSubscriptionInput<TStore> & {
    plan: SyncSnapshotPaginationPlan;
    /** `consistentSyncGeneration` over the seven snapshots; `null` until all are in. */
    snapshotGeneration: number | null;
  };

export type MobileSyncBridgePhase =
  /** Not authenticated, or the session and websocket users disagree. */
  | { phase: "skipped" }
  /** The durable budget gate for this store and account is not in yet. */
  | { phase: "gate-reading"; accountId: string }
  /** The cloud generation query has not answered. */
  | { phase: "generation-loading"; accountId: string }
  /** A persisted budget gate for this generation or a newer one. */
  | {
      phase: "blocked";
      accountId: string;
      generation: number;
      blockedGeneration: number;
    }
  /** Subscribed; pages are loading under the shared budget. */
  | { phase: "paging"; accountId: string; generation: number }
  /** The pass hit the budget; the bridge records it and parks the toast. */
  | {
      phase: "budget-exceeded";
      accountId: string;
      generation: number;
      key: SyncSnapshotResourceKey | "total";
      totalRows: number;
      totalEstimatedBytes: number;
    }
  /** Every snapshot is complete and consistent; the apply effects run. */
  | { phase: "applying"; accountId: string; generation: number };

export type MobileSyncSnapshotSubscriptionPhase = Extract<
  MobileSyncBridgePhase,
  {
    phase: "skipped" | "gate-reading" | "generation-loading" | "blocked" | "paging";
  }
>;

/**
 * Stage one, before any cloud query: not authenticated, or the session and
 * websocket users disagree. The two are independent transports; during an
 * account switch they can briefly report different users, and a websocket
 * user's snapshot must never merge into the session user's profile database.
 */
export function isMobileSyncBridgeSkipped({
  isAuthenticated,
  sessionUserId,
  convexUserId,
}: Pick<
  MobileSyncSnapshotSubscriptionInput<unknown>,
  "isAuthenticated" | "sessionUserId" | "convexUserId"
>): boolean {
  return (
    !isAuthenticated ||
    !areSyncAccountIdentitiesAligned(sessionUserId, convexUserId)
  );
}

export function resolveMobileSyncSnapshotSubscription<TStore>({
  isAuthenticated,
  sessionUserId,
  convexUserId,
  store,
  snapshotGate,
  cloudGeneration,
}: MobileSyncSnapshotSubscriptionInput<TStore>): MobileSyncSnapshotSubscriptionPhase {
  if (
    !sessionUserId ||
    isMobileSyncBridgeSkipped({ isAuthenticated, sessionUserId, convexUserId })
  ) {
    return { phase: "skipped" };
  }
  const accountId = sessionUserId;
  if (snapshotGate?.store !== store || snapshotGate.accountId !== accountId) {
    return { phase: "gate-reading", accountId };
  }
  if (cloudGeneration === undefined) {
    return { phase: "generation-loading", accountId };
  }
  const { generation } = cloudGeneration;
  if (
    snapshotGate.blockedGeneration !== null &&
    snapshotGate.blockedGeneration >= generation
  ) {
    return {
      phase: "blocked",
      accountId,
      generation,
      blockedGeneration: snapshotGate.blockedGeneration,
    };
  }
  return { phase: "paging", accountId, generation };
}

/** Arguments for the seven paginated snapshot queries. */
export function mobileSyncSnapshotQueryArgs(
  subscription: MobileSyncSnapshotSubscriptionPhase,
): "skip" | { generation: number } {
  return subscription.phase === "paging"
    ? { generation: subscription.generation }
    : "skip";
}

/**
 * The plan and the assembled snapshot outrank the subscription stages: the
 * record and apply effects act on what the pass has in hand, and the gate only
 * decides whether a new pass subscribes. (In practice the queries reset to
 * empty as soon as their arguments become `"skip"`, so the plan is `load-more`
 * and the snapshot `null` whenever the subscription is off.)
 */
export function resolveMobileSyncBridgePhase<TStore>(
  input: MobileSyncBridgePhaseInput<TStore>,
): MobileSyncBridgePhase {
  const subscription = resolveMobileSyncSnapshotSubscription(input);
  if (subscription.phase === "skipped") return subscription;
  const { accountId } = subscription;
  const { plan, snapshotGeneration, cloudGeneration } = input;
  if (plan.status === "budget-exceeded" && cloudGeneration !== undefined) {
    return {
      phase: "budget-exceeded",
      accountId,
      generation: cloudGeneration.generation,
      key: plan.key,
      totalRows: plan.totalRows,
      totalEstimatedBytes: plan.totalEstimatedBytes,
    };
  }
  // A consistent generation means every resource is exhausted at that
  // generation, which is also what makes the plan `complete`.
  if (snapshotGeneration !== null) {
    return { phase: "applying", accountId, generation: snapshotGeneration };
  }
  return subscription;
}

/**
 * Value equality, so the bridge can hand its effects one phase object that
 * only changes identity when the phase itself changes.
 */
export function isSameMobileSyncBridgePhase(
  a: MobileSyncBridgePhase,
  b: MobileSyncBridgePhase,
): boolean {
  if (a === b) return true;
  if (a.phase !== b.phase) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}
