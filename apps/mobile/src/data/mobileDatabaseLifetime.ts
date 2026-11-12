// The profile database belongs to its `SQLiteProvider`, which closes it when
// the provider unmounts: a profile switch (local-only back to the account once
// secure storage works again, sign-in, sign-out). Work started from the old
// tree can outlive it (a library update sweep waiting on the network, a reload
// after it, a sync write), and its next query then fails in expo-sqlite with
// "Access to closed resource". That work belongs to a profile that is no
// longer on screen, so it ends with one recognisable error instead: calls made
// after the provider let go reject with `MOBILE_DATABASE_RETIRED` without
// reaching native, and a closed-resource failure that lands after it is
// reported the same way. Before that point every error passes through as is.

export const MOBILE_DATABASE_RETIRED = "MOBILE_DATABASE_RETIRED";

export function isMobileDatabaseRetiredError(error: unknown): boolean {
  return error instanceof Error && error.message === MOBILE_DATABASE_RETIRED;
}

function isClosedResourceError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { code } = error as { code?: unknown };
  return (
    code === "ERR_ACCESS_CLOSED_RESOURCE" ||
    error.message.includes("Access to closed resource")
  );
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

export type MobileDatabaseLifetime<Db extends object> = {
  /** The handle to give the store; same API as the provider's database. */
  readonly db: Db;
  /** Effect body: live until the returned cleanup runs. */
  hold(): () => void;
};

export function createMobileDatabaseLifetime<Db extends object>(
  database: Db,
): MobileDatabaseLifetime<Db> {
  let retired = false;
  const retiredError = () => new Error(MOBILE_DATABASE_RETIRED);
  const settle = (error: unknown) =>
    retired && isClosedResourceError(error) ? retiredError() : error;
  const wrappedMethods = new Map<PropertyKey, unknown>();

  const db = new Proxy(database, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof value !== "function") return value;
      if (wrappedMethods.has(property)) return wrappedMethods.get(property);

      const isAsync = typeof property === "string" && property.endsWith("Async");
      const wrapped = (...args: unknown[]) => {
        if (retired) {
          if (isAsync) return Promise.reject(retiredError());
          throw retiredError();
        }
        let result: unknown;
        try {
          result = Reflect.apply(value, target, args);
        } catch (error) {
          throw settle(error);
        }
        if (!isPromiseLike(result)) return result;
        return Promise.resolve(result).catch((error: unknown) => {
          throw settle(error);
        });
      };
      wrappedMethods.set(property, wrapped);
      return wrapped;
    },
  });

  return {
    db,
    hold() {
      retired = false;
      return () => {
        retired = true;
      };
    },
  };
}
