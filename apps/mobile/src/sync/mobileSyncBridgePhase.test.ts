import { describe, expect, test } from "bun:test";
import type { SyncSnapshotPaginationPlan } from "@nemu/core";
import {
  isSameMobileSyncBridgePhase,
  mobileSyncSnapshotQueryArgs,
  resolveMobileSyncBridgePhase,
  resolveMobileSyncSnapshotSubscription,
  type MobileSyncBridgePhaseInput,
} from "./mobileSyncBridgePhase";

type Store = { name: string };

const store: Store = { name: "profile-a" };
const otherStore: Store = { name: "profile-b" };

const loadMore: SyncSnapshotPaginationPlan = {
  status: "load-more",
  key: "libraryItems",
  numItems: 128,
  totalRows: 10,
  totalEstimatedBytes: 1_000,
};
const complete: SyncSnapshotPaginationPlan = {
  status: "complete",
  totalRows: 10,
  totalEstimatedBytes: 1_000,
};
const budgetExceeded: SyncSnapshotPaginationPlan = {
  status: "budget-exceeded",
  key: "chapterProgress",
  totalRows: 200_000,
  totalEstimatedBytes: 9_000_000,
};

/** An aligned, gated, subscribed pass at generation 7 with pages loading. */
const paging: MobileSyncBridgePhaseInput<Store> = {
  isAuthenticated: true,
  sessionUserId: "account-a",
  convexUserId: "account-a",
  store,
  snapshotGate: { store, accountId: "account-a", blockedGeneration: null },
  cloudGeneration: { generation: 7 },
  plan: loadMore,
  snapshotGeneration: null,
};

describe("resolveMobileSyncBridgePhase", () => {
  test.each<[string, Partial<MobileSyncBridgePhaseInput<Store>>]>([
    ["not authenticated", { isAuthenticated: false }],
    ["no session user", { sessionUserId: undefined }],
    ["websocket user still loading", { convexUserId: undefined }],
    ["session and websocket users differ", { convexUserId: "account-b" }],
  ])("skipped: %s", (_name, overrides) => {
    expect(
      resolveMobileSyncBridgePhase({ ...paging, ...overrides }),
    ).toEqual({ phase: "skipped" });
  });

  test.each<[string, Partial<MobileSyncBridgePhaseInput<Store>>]>([
    ["no gate read yet", { snapshotGate: null }],
    [
      "gate from another store",
      {
        snapshotGate: {
          store: otherStore,
          accountId: "account-a",
          blockedGeneration: null,
        },
      },
    ],
    [
      "gate from another account",
      {
        snapshotGate: { store, accountId: "account-b", blockedGeneration: null },
      },
    ],
  ])("gate-reading: %s", (_name, overrides) => {
    expect(
      resolveMobileSyncBridgePhase({ ...paging, ...overrides }),
    ).toEqual({ phase: "gate-reading", accountId: "account-a" });
  });

  test("generation-loading until the cloud generation query answers", () => {
    expect(
      resolveMobileSyncBridgePhase({ ...paging, cloudGeneration: undefined }),
    ).toEqual({ phase: "generation-loading", accountId: "account-a" });
  });

  test("a persisted budget gate blocks this generation and newer ones only", () => {
    const gate = (blockedGeneration: number) => ({
      store,
      accountId: "account-a",
      blockedGeneration,
    });
    expect(
      resolveMobileSyncBridgePhase({ ...paging, snapshotGate: gate(7) }),
    ).toEqual({
      phase: "blocked",
      accountId: "account-a",
      generation: 7,
      blockedGeneration: 7,
    });
    expect(
      resolveMobileSyncBridgePhase({ ...paging, snapshotGate: gate(8) }).phase,
    ).toBe("blocked");
    expect(
      resolveMobileSyncBridgePhase({ ...paging, snapshotGate: gate(6) }),
    ).toEqual({ phase: "paging", accountId: "account-a", generation: 7 });
  });

  test("paging while pages load, and while the plan is complete but the snapshot is not consistent yet", () => {
    expect(resolveMobileSyncBridgePhase(paging)).toEqual({
      phase: "paging",
      accountId: "account-a",
      generation: 7,
    });
    // `complete` only means nothing is left to request; a resource may still
    // be loading its page, or a page may belong to an older generation.
    expect(
      resolveMobileSyncBridgePhase({ ...paging, plan: complete }).phase,
    ).toBe("paging");
  });

  test("the pass hitting the budget carries what the record needs", () => {
    expect(
      resolveMobileSyncBridgePhase({ ...paging, plan: budgetExceeded }),
    ).toEqual({
      phase: "budget-exceeded",
      accountId: "account-a",
      generation: 7,
      key: "chapterProgress",
      totalRows: 200_000,
      totalEstimatedBytes: 9_000_000,
    });
  });

  test("a complete, consistent snapshot applies", () => {
    expect(
      resolveMobileSyncBridgePhase({
        ...paging,
        plan: complete,
        snapshotGeneration: 7,
      }),
    ).toEqual({ phase: "applying", accountId: "account-a", generation: 7 });
  });

  test("the snapshot in hand outranks the gate; the auth check outranks everything", () => {
    const inHand = { ...paging, plan: complete, snapshotGeneration: 7 };
    expect(
      resolveMobileSyncBridgePhase({ ...inHand, snapshotGate: null }).phase,
    ).toBe("applying");
    expect(
      resolveMobileSyncBridgePhase({
        ...paging,
        plan: budgetExceeded,
        snapshotGate: null,
      }).phase,
    ).toBe("budget-exceeded");
    // Without a cloud generation there is nothing to record the budget against.
    expect(
      resolveMobileSyncBridgePhase({
        ...paging,
        plan: budgetExceeded,
        cloudGeneration: undefined,
      }).phase,
    ).toBe("generation-loading");
    expect(
      resolveMobileSyncBridgePhase({ ...inHand, convexUserId: "account-b" }),
    ).toEqual({ phase: "skipped" });
  });
});

describe("mobileSyncSnapshotQueryArgs", () => {
  test("subscribes only while paging", () => {
    expect(
      mobileSyncSnapshotQueryArgs(resolveMobileSyncSnapshotSubscription(paging)),
    ).toEqual({ generation: 7 });
    for (const overrides of [
      { isAuthenticated: false },
      { snapshotGate: null },
      { cloudGeneration: undefined },
      {
        snapshotGate: { store, accountId: "account-a", blockedGeneration: 7 },
      },
    ]) {
      expect(
        mobileSyncSnapshotQueryArgs(
          resolveMobileSyncSnapshotSubscription({ ...paging, ...overrides }),
        ),
      ).toBe("skip");
    }
  });
});

describe("isSameMobileSyncBridgePhase", () => {
  test("compares by value, across every field", () => {
    const a = resolveMobileSyncBridgePhase(paging);
    const b = resolveMobileSyncBridgePhase({ ...paging });
    expect(a).not.toBe(b);
    expect(isSameMobileSyncBridgePhase(a, b)).toBe(true);
    expect(
      isSameMobileSyncBridgePhase(
        a,
        resolveMobileSyncBridgePhase({
          ...paging,
          cloudGeneration: { generation: 8 },
        }),
      ),
    ).toBe(false);
    expect(
      isSameMobileSyncBridgePhase(
        resolveMobileSyncBridgePhase({ ...paging, plan: budgetExceeded }),
        resolveMobileSyncBridgePhase({
          ...paging,
          plan: { ...budgetExceeded, key: "total" },
        }),
      ),
    ).toBe(false);
    expect(
      isSameMobileSyncBridgePhase({ phase: "skipped" }, { phase: "skipped" }),
    ).toBe(true);
  });
});
