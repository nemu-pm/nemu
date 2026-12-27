import { describe, expect, test } from "bun:test";
import { installObjectHasOwn } from "./objectHasOwn";

function installed() {
  const target: { hasOwn?: (object: unknown, key: unknown) => boolean } = {};
  installObjectHasOwn({ target });
  return target.hasOwn!;
}

describe("JSC Object.hasOwn polyfill", () => {
  test("answers for own keys only, including on null-prototype objects", () => {
    const hasOwn = installed();
    const bare = Object.create(null) as Record<string, unknown>;
    bare.key = 1;
    expect(hasOwn(bare, "key")).toBe(true);
    expect(hasOwn(bare, "toString")).toBe(false);
    expect(hasOwn({ a: 1 }, "a")).toBe(true);
    expect(hasOwn({ a: 1 }, "hasOwnProperty")).toBe(false);
    expect(hasOwn([1], 0)).toBe(true);
    expect(hasOwn("ab", 1)).toBe(true);
    const symbol = Symbol("s");
    expect(hasOwn({ [symbol]: 1 }, symbol)).toBe(true);
    expect(hasOwn.length).toBe(2);
  });

  test("rejects null and undefined and keeps a native implementation", () => {
    const hasOwn = installed();
    expect(() => hasOwn(null, "a")).toThrow(TypeError);
    expect(() => hasOwn(undefined, "a")).toThrow(TypeError);

    const native = Object.hasOwn as (object: unknown, key: unknown) => boolean;
    const target = { hasOwn: native };
    installObjectHasOwn({ target });
    expect(target.hasOwn).toBe(native);
  });
});
