import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { installArrayCopyMethods } from "./arrayCopyMethods";

type CopyPrototype = {
  toReversed?: (this: unknown) => unknown[];
  toSorted?: (this: unknown, compare?: unknown) => unknown[];
  toSpliced?: (this: unknown, ...args: unknown[]) => unknown[];
  with?: (this: unknown, index: unknown, value: unknown) => unknown[];
};

function installed(): Required<CopyPrototype> {
  const prototype: CopyPrototype = {};
  installArrayCopyMethods({ prototype });
  return prototype as Required<CopyPrototype>;
}

describe("JSC change-array-by-copy polyfill", () => {
  test("toReversed and toSorted copy without touching the receiver", () => {
    const { toReversed, toSorted } = installed();
    const values = [3, 1, 2];
    expect(Reflect.apply(toReversed, values, [])).toEqual([2, 1, 3]);
    expect(Reflect.apply(toSorted, values, [])).toEqual([1, 2, 3]);
    expect(Reflect.apply(toSorted, values, [(a: number, b: number) => b - a])).toEqual([3, 2, 1]);
    expect(values).toEqual([3, 1, 2]);
    // Holes read as undefined, as the spec's copies do.
    const holed: unknown[] = [1];
    holed[2] = 3;
    const reversed = Reflect.apply(toReversed, holed, []);
    expect(reversed).toEqual([3, undefined, 1]);
    expect(1 in reversed).toBe(true);
    expect(() => Reflect.apply(toSorted, values, ["nope"])).toThrow(TypeError);
  });

  test("toSpliced removes and inserts as expo-router's stack router expects", () => {
    const { toSpliced } = installed();
    const routes = ["a", "b", "c", "d"];
    // Move the route at 3 to just after index 1, as the stack router does.
    const moved = Reflect.apply(toSpliced, routes, [3, 1]);
    expect(Reflect.apply(toSpliced, moved, [2, 0, "d"])).toEqual(["a", "b", "d", "c"]);
    expect(routes).toEqual(["a", "b", "c", "d"]);
    expect(Reflect.apply(toSpliced, routes, [])).toEqual(routes);
    expect(Reflect.apply(toSpliced, routes, [1])).toEqual(["a"]);
    expect(Reflect.apply(toSpliced, routes, [-1, 5, "x", "y"])).toEqual(["a", "b", "c", "x", "y"]);
    expect(Reflect.apply(toSpliced, routes, [1, -2])).toEqual(routes);
    expect(toSpliced.length).toBe(2);
  });

  test("with replaces one index by copy and rejects out-of-range indexes", () => {
    const { with: withValue } = installed();
    const values = [1, 2, 3];
    expect(Reflect.apply(withValue, values, [-1, 9])).toEqual([1, 2, 9]);
    expect(Reflect.apply(withValue, values, [0, 0])).toEqual([0, 2, 3]);
    expect(values).toEqual([1, 2, 3]);
    expect(() => Reflect.apply(withValue, values, [3, 0])).toThrow(RangeError);
    expect(() => Reflect.apply(withValue, values, [-4, 0])).toThrow(RangeError);
    expect(withValue.name).toBe("with");
  });

  test("installs spec-shaped descriptors and keeps a native implementation", () => {
    const prototype: CopyPrototype = {};
    installArrayCopyMethods({ prototype });
    for (const name of ["toReversed", "toSorted", "toSpliced", "with"] as const) {
      expect(Object.getOwnPropertyDescriptor(prototype, name)).toMatchObject({
        configurable: true,
        enumerable: false,
        writable: true,
      });
    }
    expect(() => Reflect.apply(prototype.toReversed!, null, [])).toThrow(TypeError);

    const nativeToSpliced = () => ["native"];
    const withNative: CopyPrototype = { toSpliced: nativeToSpliced };
    installArrayCopyMethods({ prototype: withNative });
    expect(withNative.toSpliced).toBe(nativeToSpliced);
    expect(typeof withNative.with).toBe("function");
  });

  test("loads before the router evaluates", () => {
    // expo-router's stack router reorders routes with `toSpliced` (ES2023),
    // which the pinned Android JSC lacks.
    const entry = readFileSync(path.join(import.meta.dir, "../../index.ts"), "utf8");
    const polyfillImport = entry.indexOf('import "./src/polyfills/arrayCopyMethods";');
    const expoImport = entry.indexOf('import "expo-router/entry";');
    expect(polyfillImport).toBeGreaterThanOrEqual(0);
    expect(expoImport).toBeGreaterThan(polyfillImport);
  });
});
