import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { installAggregateError } from "./aggregateError";

type AggregateErrorConstructor = new (
  errors: Iterable<unknown>,
  message?: string,
  options?: { cause?: unknown },
) => Error & { errors: unknown[]; cause?: unknown };

function installed(): AggregateErrorConstructor {
  const target: { AggregateError?: unknown } = {};
  installAggregateError({ target });
  return target.AggregateError as AggregateErrorConstructor;
}

describe("JSC AggregateError polyfill", () => {
  test("collects the errors behind one Error with the spec's shape", () => {
    const AggregateError = installed();
    const first = new Error("write");
    const second = new Error("rollback");
    const error = new AggregateError(new Set([first, second]), "both failed", { cause: first });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("AggregateError");
    expect(error.message).toBe("both failed");
    expect(error.errors).toEqual([first, second]);
    expect(error.cause).toBe(first);
    expect(String(error)).toBe("AggregateError: both failed");
    // `errors`, `cause` and `name` are not own enumerable properties.
    expect(Object.keys(error)).toEqual([]);
    expect(Object.prototype.hasOwnProperty.call(error, "name")).toBe(false);
    expect(AggregateError.name).toBe("AggregateError");
  });

  test("accepts an empty message and no cause", () => {
    const AggregateError = installed();
    const error = new AggregateError([]);
    expect(error.message).toBe("");
    expect(error.errors).toEqual([]);
    expect("cause" in error).toBe(false);
  });

  test("keeps a native implementation", () => {
    const target = { AggregateError: globalThis.AggregateError };
    installAggregateError({ target });
    expect(target.AggregateError).toBe(globalThis.AggregateError);
  });

  test("loads with the other engine polyfills in the entry", () => {
    // nativeStore throws an AggregateError when a settings write and its
    // rollback both fail; the pinned Android JSC predates ES2021.
    const entry = readFileSync(path.join(import.meta.dir, "../../index.ts"), "utf8");
    const polyfillImport = entry.indexOf('import "./src/polyfills/aggregateError";');
    const expoImport = entry.indexOf('import "expo-router/entry";');
    expect(polyfillImport).toBeGreaterThanOrEqual(0);
    expect(expoImport).toBeGreaterThan(polyfillImport);
  });
});
