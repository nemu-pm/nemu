import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { installArrayAt, installStringAt } from "./arrayAt";

describe("JSC `at` polyfill", () => {
  test("implements Array.prototype.at with a spec-shaped descriptor", () => {
    const prototype = {} as { at?: (index: unknown) => unknown };
    installArrayAt({ prototype });
    const at = prototype.at;
    if (!at) throw new Error("Expected `at` to be installed.");

    const values = [1, 2, 3];
    expect(Reflect.apply(at, values, [-1])).toBe(3);
    expect(Reflect.apply(at, values, [0])).toBe(1);
    expect(Reflect.apply(at, values, [3])).toBeUndefined();
    expect(Reflect.apply(at, values, [-4])).toBeUndefined();
    expect(Reflect.apply(at, [], [-1])).toBeUndefined();
    // Non-integer and non-numeric indexes truncate to an integer (NaN → 0).
    expect(Reflect.apply(at, values, [1.7])).toBe(2);
    expect(Reflect.apply(at, values, ["x"])).toBe(1);
    expect(at.length).toBe(1);
    expect(Object.getOwnPropertyDescriptor(prototype, "at")).toMatchObject({
      configurable: true,
      enumerable: false,
      writable: true,
    });
  });

  test("supports generic receivers and strings", () => {
    const prototype = {} as { at?: (index: unknown) => unknown };
    installArrayAt({ prototype });
    expect(Reflect.apply(prototype.at!, { 0: "a", 2: "c", length: 3 }, [-1])).toBe("c");
    expect(Reflect.apply(prototype.at!, { 0: "a", 2: "c", length: 3 }, [-2])).toBeUndefined();

    const stringPrototype = {} as { at?: (index: unknown) => unknown };
    installStringAt({ prototype: stringPrototype });
    expect(Reflect.apply(stringPrototype.at!, "abc", [-1])).toBe("c");
    expect(Reflect.apply(stringPrototype.at!, "abc", [5])).toBeUndefined();
  });

  test("does not replace a future engine implementation and rejects invalid calls", () => {
    const nativeAt = () => "native";
    const prototype = { at: nativeAt };
    installArrayAt({ prototype });
    expect(prototype.at).toBe(nativeAt);

    const emptyPrototype = {} as { at?: (index: unknown) => unknown };
    installArrayAt({ prototype: emptyPrototype });
    expect(() => Reflect.apply(emptyPrototype.at!, null, [0])).toThrow(TypeError);
  });

  test("loads before the app's `at` call sites evaluate", () => {
    // The toast region picks the last registered obstacle with `.at(-1)`
    // (NEMU-MOBILE-9 on the pinned Android JSC, which predates ES2022).
    const entry = readFileSync(path.join(import.meta.dir, "../../index.ts"), "utf8");
    const polyfillImport = entry.indexOf('import "./src/polyfills/arrayAt";');
    const expoImport = entry.indexOf('import "expo-router/entry";');
    expect(polyfillImport).toBeGreaterThanOrEqual(0);
    expect(expoImport).toBeGreaterThan(polyfillImport);
  });
});
