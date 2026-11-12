import { describe, expect, test } from "bun:test";
import { installStringReplaceAll } from "./stringReplaceAll";

function installed() {
  const prototype: { replaceAll?: (search: unknown, replace: unknown) => string } = {};
  installStringReplaceAll({ prototype });
  const replaceAll = prototype.replaceAll!;
  return (receiver: unknown, search: unknown, replace: unknown) =>
    Reflect.apply(replaceAll, receiver, [search, replace]);
}

describe("JSC String.prototype.replaceAll polyfill", () => {
  test("replaces every plain-string match, including empty and overlapping searches", () => {
    const replaceAll = installed();
    expect(replaceAll("a-b-c", "-", "+")).toBe("a+b+c");
    expect(replaceAll("aaa", "aa", "b")).toBe("ba");
    expect(replaceAll("abc", "", "-")).toBe("-a-b-c-");
    expect(replaceAll("abc", "x", "y")).toBe("abc");
    expect(replaceAll("", "", "x")).toBe("x");
    expect(replaceAll(123, 2, "_")).toBe("1_3");
  });

  test("expands the $ substitutions and calls a replacer function per match", () => {
    const replaceAll = installed();
    expect(replaceAll("a.b", ".", "[$&]")).toBe("a[.]b");
    expect(replaceAll("a.b", ".", "$$")).toBe("a$b");
    expect(replaceAll("a.b", ".", "<$`|$'>")).toBe("a<a|b>b");
    expect(replaceAll("a.b", ".", "$x$")).toBe("a$x$b");
    const calls: unknown[][] = [];
    expect(
      replaceAll("x-y-", "-", (...args: unknown[]) => {
        calls.push(args);
        return String(args[1]);
      }),
    ).toBe("x1y3");
    expect(calls).toEqual([
      ["-", 1, "x-y-"],
      ["-", 3, "x-y-"],
    ]);
  });

  test("delegates to a global RegExp and rejects a non-global one", () => {
    const replaceAll = installed();
    expect(replaceAll("a1b2", /\d/g, "#")).toBe("a#b#");
    expect(() => replaceAll("a1b2", /\d/, "#")).toThrow(TypeError);
    expect(() => replaceAll(null, "a", "b")).toThrow(TypeError);
  });

  test("keeps a native implementation with a spec-shaped descriptor", () => {
    const prototype: { replaceAll?: (search: unknown, replace: unknown) => string } = {};
    installStringReplaceAll({ prototype });
    expect(prototype.replaceAll!.length).toBe(2);
    expect(Object.getOwnPropertyDescriptor(prototype, "replaceAll")).toMatchObject({
      configurable: true,
      enumerable: false,
      writable: true,
    });
    const native = String.prototype.replaceAll as unknown as (search: unknown, replace: unknown) => string;
    const withNative = { replaceAll: native };
    installStringReplaceAll({ prototype: withNative });
    expect(withNative.replaceAll).toBe(native);
  });
});
