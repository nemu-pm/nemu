import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { installStructuredClone } from "./structuredClone";

function installed(target: { structuredClone?: unknown; DOMException?: unknown } = {}) {
  installStructuredClone({ target });
  return target.structuredClone as <T>(value: T, options?: { transfer?: unknown[] }) => T;
}

describe("JSC structuredClone polyfill", () => {
  test("deep-copies plain data, keeping shared references and cycles", () => {
    const structuredClone = installed();
    const shared = { n: 1 };
    const input: Record<string, unknown> = { a: shared, b: shared, list: [1, "x", null, shared] };
    input.self = input;

    const copy = structuredClone(input);
    expect(copy).not.toBe(input);
    expect(copy).toEqual(input);
    expect(copy.a).toBe(copy.b);
    expect((copy.list as unknown[])[3]).toBe(copy.a);
    expect(copy.self).toBe(copy);
    expect(copy.a).not.toBe(shared);
    expect(structuredClone(undefined)).toBeUndefined();
    expect(structuredClone("claims")).toBe("claims");
    // A sparse array keeps its holes.
    const holed: unknown[] = [1];
    holed[2] = 3;
    const holedCopy = structuredClone(holed);
    expect(holedCopy).toEqual(holed);
    expect(1 in holedCopy).toBe(false);
  });

  test("copies Date, RegExp, Map, Set and Error, and drops prototypes of other objects", () => {
    const structuredClone = installed();
    const date = new Date(1_700_000_000_000);
    const regExp = /a+/gi;
    const map = new Map<unknown, unknown>([["k", { v: 1 }]]);
    const set = new Set<unknown>([1, { v: 2 }]);
    const error = new RangeError("too far", { cause: "why" });
    class Keyed {
      key = "k";
      secret() {
        return 1;
      }
    }

    const copy = structuredClone({ date, regExp, map, set, error, keyed: new Keyed() });
    expect(copy.date).toEqual(date);
    expect(copy.date).not.toBe(date);
    expect(copy.regExp.source).toBe("a+");
    expect(copy.regExp.flags).toBe("gi");
    expect(copy.map.get("k")).toEqual({ v: 1 });
    expect(copy.map.get("k")).not.toBe(map.get("k"));
    expect([...copy.set][1]).toEqual({ v: 2 });
    expect(copy.error).toBeInstanceOf(RangeError);
    expect(copy.error.message).toBe("too far");
    expect(copy.error.cause).toBe("why");
    expect(copy.keyed as unknown).toEqual({ key: "k" });
    expect(Object.getPrototypeOf(copy.keyed)).toBe(Object.prototype);
  });

  test("copies ArrayBuffers once per buffer so views keep sharing", () => {
    const structuredClone = installed();
    const buffer = new Uint8Array([1, 2, 3, 4]).buffer;
    const bytes = new Uint8Array(buffer, 1, 2);
    const view = new DataView(buffer);

    const copy = structuredClone({ bytes, view, buffer });
    expect(copy.buffer).not.toBe(buffer);
    expect(copy.bytes.buffer).toBe(copy.buffer);
    expect(copy.view.buffer).toBe(copy.buffer);
    expect([...copy.bytes]).toEqual([2, 3]);
    copy.bytes[0] = 9;
    expect(bytes[0]).toBe(2);
    expect(copy.view.getUint8(1)).toBe(9);
  });

  test("throws a DataCloneError for functions and symbols", () => {
    class FakeDOMException extends Error {
      constructor(message: string, name: string) {
        super(message);
        this.name = name;
      }
    }
    const structuredClone = installed({ DOMException: FakeDOMException });
    expect(() => structuredClone({ run: () => 1 })).toThrow(FakeDOMException);
    expect(() => structuredClone(Symbol("s"))).toThrow("Symbol could not be cloned.");

    const plain = installed();
    let caught: unknown;
    try {
      plain(() => 1);
    } catch (error) {
      caught = error;
    }
    expect((caught as Error).name).toBe("DataCloneError");
  });

  test("keeps a native implementation", () => {
    const target = { structuredClone: globalThis.structuredClone };
    installStructuredClone({ target });
    expect(target.structuredClone).toBe(globalThis.structuredClone);
  });

  test("loads with the other engine polyfills in the entry", () => {
    // jose copies JWT claim sets and JWK sets with `structuredClone`, which
    // the pinned Android JSC does not provide.
    const entry = readFileSync(path.join(import.meta.dir, "../../index.ts"), "utf8");
    const polyfillImport = entry.indexOf('import "./src/polyfills/structuredClone";');
    const expoImport = entry.indexOf('import "expo-router/entry";');
    expect(polyfillImport).toBeGreaterThanOrEqual(0);
    expect(expoImport).toBeGreaterThan(polyfillImport);
  });
});
