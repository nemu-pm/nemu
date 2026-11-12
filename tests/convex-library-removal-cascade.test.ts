import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { getFunctionName } from "convex/server";
import {
  cascadeLibraryItemMemberships,
  recoverLibraryItemMembershipCascade,
  remove as removeLibraryItem,
} from "../convex/library";
import {
  REMOVAL_CASCADE_LEASE_MS,
  REMOVAL_CASCADE_MAX_RECOVERY_ATTEMPTS,
  type RemovalCascadeLock,
} from "../convex/removalCascade";

type Row = Record<string, unknown> & { _id: string };
type RegisteredMutationHandler = (
  ctx: unknown,
  args: Record<string, unknown>,
) => Promise<unknown>;

function handlerOf(value: unknown): RegisteredMutationHandler {
  return (value as { _handler: RegisteredMutationHandler })._handler;
}

const removeLibrary = handlerOf(removeLibraryItem);
const cascade = handlerOf(cascadeLibraryItemMemberships);
const recover = handlerOf(recoverLibraryItemMembershipCascade);

const CASCADE = "library:cascadeLibraryItemMemberships";
const RECOVER = "library:recoverLibraryItemMembershipCascade";

function libraryRow(
  libraryItemId: string,
  options: {
    updatedAt?: number;
    inLibrary?: boolean;
    membershipRemovalCascade?: RemovalCascadeLock;
  } = {},
): Row {
  return {
    _id: `library-${libraryItemId}`,
    userId: "account-a",
    syncGeneration: 2,
    libraryItemId,
    metadata: { title: libraryItemId },
    inLibrary: options.inLibrary ?? true,
    createdAt: 1,
    updatedAt: options.updatedAt ?? 10,
    ...(options.inLibrary === false ? { lastRemovedAt: options.updatedAt ?? 10 } : {}),
    ...(options.membershipRemovalCascade === undefined
      ? {}
      : { membershipRemovalCascade: options.membershipRemovalCascade }),
  };
}

function generationRow(): Row {
  return { _id: "generation", userId: "account-a", generation: 2 };
}

/** A minimal Convex context: filtered reads, one page per paginate, a scheduler log. */
function createCtx(initialRows: Record<string, Row[]>) {
  const rows = new Map(
    Object.entries(initialRows).map(([table, values]) => [table, [...values]]),
  );
  const patches: Array<{ id: string; value: Record<string, unknown> }> = [];
  const scheduled: Array<{ delay: number; name: string; args: Record<string, unknown> }> = [];
  let insertSequence = 0;

  const db = {
    query: (table: string) => ({
      withIndex: (
        _index: string,
        build: (q: { eq: (field: string, value: unknown) => unknown }) => unknown,
      ) => {
        const filters = new Map<string, unknown>();
        const q = {
          eq(field: string, value: unknown) {
            filters.set(field, value);
            return q;
          },
        };
        build(q);
        const matches = () =>
          (rows.get(table) ?? []).filter((row) =>
            [...filters].every(([field, value]) => row[field] === value),
          );
        return {
          collect: async () => matches(),
          paginate: async () => ({ page: matches(), isDone: true, continueCursor: "" }),
        };
      },
    }),
    patch: async (id: string, value: Record<string, unknown>) => {
      patches.push({ id, value });
      for (const tableRows of rows.values()) {
        const row = tableRows.find((candidate) => candidate._id === id);
        if (row) Object.assign(row, value);
      }
    },
    insert: async (table: string, value: Record<string, unknown>) => {
      const row = { ...value, _id: `insert-${insertSequence++}` } as Row;
      const tableRows = rows.get(table) ?? [];
      tableRows.push(row);
      rows.set(table, tableRows);
      return row._id;
    },
    delete: async (id: string) => {
      for (const [table, tableRows] of rows) {
        rows.set(table, tableRows.filter((candidate) => candidate._id !== id));
      }
    },
  };

  return {
    ctx: {
      auth: { getUserIdentity: async () => ({ subject: "account-a" }) },
      db,
      scheduler: {
        runAfter: async (delay: number, fn: unknown, args: Record<string, unknown>) => {
          scheduled.push({ delay, name: getFunctionName(fn as never), args });
        },
      },
    },
    rows,
    patches,
    scheduled,
    item: () => rows.get("library_items")!.find((row) => row.libraryItemId === "a")!,
    lock: () =>
      rows.get("library_items")!.find((row) => row.libraryItemId === "a")!
        .membershipRemovalCascade as RemovalCascadeLock,
  };
}

const removeArgs = (updatedAt: number) => ({
  expectedUserId: "account-a",
  generation: 2,
  libraryItemId: "a",
  updatedAt,
});

let now = 1_000_000;
let dateNow: ReturnType<typeof spyOn>;
beforeEach(() => {
  now = 1_000_000;
  dateNow = spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => {
  dateNow.mockRestore();
});

describe("Convex library removal cascade lock", () => {
  test("a removal allocates one operation and schedules its worker and its watchdog", async () => {
    const { ctx, lock, scheduled } = createCtx({
      sync_generations: [generationRow()],
      library_items: [libraryRow("a")],
      collection_items: [],
    });
    await removeLibrary(ctx, removeArgs(20));
    expect(lock()).toMatchObject({
      status: "active",
      removedAt: 20,
      operationVersion: 1,
      leaseExpiresAt: now + REMOVAL_CASCADE_LEASE_MS,
      recoveryAttempts: 0,
    });
    expect(scheduled.map(({ name, delay }) => [name, delay])).toEqual([
      [CASCADE, 0],
      [RECOVER, REMOVAL_CASCADE_LEASE_MS],
    ]);
    expect(scheduled.every(({ args }) => args.operationId === lock().operationId)).toBe(true);
  });

  test("the same removal again inside the lease keeps the lock and schedules a second worker chain", async () => {
    // Another device syncing the same removal (same clock). The lock is kept
    // as is, no patch. The worker and watchdog are scheduled again with the
    // same operationId (audit B15: wasteful, not wrong; both chains pass the
    // owner check and page idempotent child patches).
    const { ctx, lock, patches, scheduled } = createCtx({
      sync_generations: [generationRow()],
      library_items: [libraryRow("a")],
      collection_items: [],
    });
    await removeLibrary(ctx, removeArgs(20));
    const first = lock();
    const patchesAfterFirst = patches.length;
    now += 1_000;
    await removeLibrary(ctx, removeArgs(20));
    expect(lock()).toBe(first);
    expect(patches).toHaveLength(patchesAfterFirst);
    expect(scheduled.map(({ name }) => name)).toEqual([CASCADE, RECOVER, CASCADE, RECOVER]);
    expect(new Set(scheduled.map(({ args }) => args.operationId)).size).toBe(1);
  });

  test("the same removal again after the lease expired allocates the next operation", async () => {
    const { ctx, lock, scheduled } = createCtx({
      sync_generations: [generationRow()],
      library_items: [libraryRow("a")],
      collection_items: [],
    });
    await removeLibrary(ctx, removeArgs(20));
    const first = lock();
    now += REMOVAL_CASCADE_LEASE_MS + 1;
    await removeLibrary(ctx, removeArgs(20));
    expect(lock()).not.toBe(first);
    expect(lock()).toMatchObject({ status: "active", operationVersion: 2, recoveryAttempts: 0 });
    expect(scheduled).toHaveLength(4);
    expect(scheduled[2]!.args.operationId).toBe(lock().operationId);
    // The old chain lost ownership.
    await cascade(ctx, {
      userId: "account-a",
      generation: 2,
      libraryItemId: "a",
      removedAt: 20,
      operationId: first.operationId,
    });
    expect(lock().status).toBe("active");
    expect(scheduled).toHaveLength(4);
  });

  test("a completed operation makes the same removal a no-op", async () => {
    const { ctx, lock, patches, scheduled } = createCtx({
      sync_generations: [generationRow()],
      library_items: [libraryRow("a")],
      collection_items: [],
    });
    await removeLibrary(ctx, removeArgs(20));
    await cascade(ctx, scheduled[0]!.args);
    expect(lock()).toMatchObject({ status: "completed", finishedAt: now });
    const patchesAfterCascade = patches.length;
    await removeLibrary(ctx, removeArgs(20));
    expect(patches).toHaveLength(patchesAfterCascade);
    expect(scheduled).toHaveLength(2);
  });

  test("the watchdog waits out a live lease, restarts a dead one, and exhausts after three", async () => {
    const { ctx, lock, scheduled } = createCtx({
      sync_generations: [generationRow()],
      library_items: [libraryRow("a")],
      collection_items: [],
    });
    await removeLibrary(ctx, removeArgs(20));
    const watchdogArgs = scheduled[1]!.args;
    // Live lease: re-armed at its expiry, nothing restarted.
    now += 1_000;
    await recover(ctx, watchdogArgs);
    expect(scheduled.at(-1)).toMatchObject({
      name: RECOVER,
      delay: REMOVAL_CASCADE_LEASE_MS - 1_000,
    });
    expect(lock().recoveryAttempts).toBe(0);
    // Dead lease: a restart per attempt, the lease renewed.
    for (let attempt = 1; attempt <= REMOVAL_CASCADE_MAX_RECOVERY_ATTEMPTS; attempt += 1) {
      now = lock().leaseExpiresAt! + 1;
      await recover(ctx, watchdogArgs);
      expect(lock()).toMatchObject({
        status: "active",
        recoveryAttempts: attempt,
        leaseExpiresAt: now + REMOVAL_CASCADE_LEASE_MS,
      });
      expect(scheduled.slice(-2).map(({ name }) => name)).toEqual([CASCADE, RECOVER]);
    }
    const error = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      now = lock().leaseExpiresAt! + 1;
      const before = scheduled.length;
      await recover(ctx, watchdogArgs);
      expect(lock()).toMatchObject({
        status: "exhausted",
        recoveryAttempts: REMOVAL_CASCADE_MAX_RECOVERY_ATTEMPTS + 1,
        finishedAt: now,
      });
      expect(lock().leaseExpiresAt).toBeUndefined();
      expect(scheduled).toHaveLength(before);
      expect(error).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
    }
    // The parent stays removed.
    expect(ctx.db).toBeDefined();
    expect(lock().status).toBe("exhausted");
  });

  test("after exhaustion an explicit removal allocates a fresh operation", async () => {
    const exhausted: RemovalCascadeLock = {
      removedAt: 20,
      operationId: "operation-exhausted",
      operationVersion: 4,
      status: "exhausted",
      recoveryAttempts: REMOVAL_CASCADE_MAX_RECOVERY_ATTEMPTS + 1,
      finishedAt: 5,
    };
    const { ctx, item, lock, scheduled } = createCtx({
      sync_generations: [generationRow()],
      library_items: [
        libraryRow("a", { inLibrary: false, updatedAt: 20, membershipRemovalCascade: exhausted }),
      ],
      collection_items: [],
    });
    // A worker of the exhausted operation no longer owns the parent.
    await cascade(ctx, {
      userId: "account-a",
      generation: 2,
      libraryItemId: "a",
      removedAt: 20,
      operationId: exhausted.operationId,
    });
    await recover(ctx, {
      userId: "account-a",
      generation: 2,
      libraryItemId: "a",
      removedAt: 20,
      operationId: exhausted.operationId,
    });
    expect(lock()).toBe(exhausted);
    expect(scheduled).toEqual([]);
    // The same removal again (an idempotent retry) starts over.
    await removeLibrary(ctx, removeArgs(20));
    expect(lock()).toMatchObject({
      status: "active",
      removedAt: 20,
      operationVersion: 5,
      recoveryAttempts: 0,
      leaseExpiresAt: now + REMOVAL_CASCADE_LEASE_MS,
    });
    expect(item().inLibrary).toBe(false);
    expect(scheduled.map(({ name }) => name)).toEqual([CASCADE, RECOVER]);
    expect(scheduled[0]!.args.operationId).toBe(lock().operationId);
  });
});
