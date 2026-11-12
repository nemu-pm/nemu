type StructuredCloneTarget = {
  structuredClone?: unknown;
  DOMException?: unknown;
};

type TypedArrayConstructor = new (
  buffer: ArrayBufferLike,
  byteOffset?: number,
  length?: number,
) => ArrayBufferView;

const ERROR_NAMES = new Set([
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);

function dataCloneError(target: StructuredCloneTarget, message: string): Error {
  const DOMExceptionConstructor = target.DOMException;
  if (typeof DOMExceptionConstructor === "function") {
    return new (DOMExceptionConstructor as new (message: string, name: string) => Error)(
      message,
      "DataCloneError",
    );
  }
  const error = new Error(message);
  error.name = "DataCloneError";
  return error;
}

/**
 * The HTML `structuredClone` for the values the app and its dependencies
 * clone: primitives, plain objects and arrays, Date, RegExp, Map, Set, Error,
 * ArrayBuffer and its views, with shared references and cycles kept. Buffers
 * named in `transfer` are copied, not detached.
 */
function createStructuredClone(target: StructuredCloneTarget) {
  return function structuredClone(value: unknown): unknown {
    const seen = new Map<object, unknown>();

    function clone(input: unknown): unknown {
      if (typeof input === "symbol") {
        throw dataCloneError(target, "Symbol could not be cloned.");
      }
      if (typeof input === "function") {
        throw dataCloneError(target, "Function could not be cloned.");
      }
      if (input === null || typeof input !== "object") return input;

      const existing = seen.get(input);
      if (existing !== undefined || seen.has(input)) return existing;

      if (input instanceof Boolean || input instanceof Number || input instanceof String) {
        const copy = Object(input.valueOf());
        seen.set(input, copy);
        return copy;
      }
      if (input instanceof Date) {
        const copy = new Date(input.getTime());
        seen.set(input, copy);
        return copy;
      }
      if (input instanceof RegExp) {
        const copy = new RegExp(input.source, input.flags);
        seen.set(input, copy);
        return copy;
      }
      if (input instanceof ArrayBuffer) {
        const copy = input.slice(0);
        seen.set(input, copy);
        return copy;
      }
      if (ArrayBuffer.isView(input)) {
        const buffer = clone(input.buffer) as ArrayBufferLike;
        const Constructor = input.constructor as TypedArrayConstructor;
        const copy =
          input instanceof DataView
            ? new DataView(buffer, input.byteOffset, input.byteLength)
            : new Constructor(
                buffer,
                input.byteOffset,
                (input as unknown as { length: number }).length,
              );
        seen.set(input, copy);
        return copy;
      }
      if (input instanceof Map) {
        const copy = new Map<unknown, unknown>();
        seen.set(input, copy);
        for (const [key, entry] of input) copy.set(clone(key), clone(entry));
        return copy;
      }
      if (input instanceof Set) {
        const copy = new Set<unknown>();
        seen.set(input, copy);
        for (const entry of input) copy.add(clone(entry));
        return copy;
      }
      if (input instanceof Error) {
        const name = ERROR_NAMES.has(input.name) ? input.name : "Error";
        const Constructor =
          (globalThis as unknown as Record<string, ErrorConstructor | undefined>)[name] ?? Error;
        const copy = new Constructor(input.message);
        seen.set(input, copy);
        if (name !== copy.name) copy.name = name;
        if (typeof input.stack === "string") copy.stack = input.stack;
        if ("cause" in input) {
          Object.defineProperty(copy, "cause", {
            configurable: true,
            enumerable: false,
            value: clone((input as { cause?: unknown }).cause),
            writable: true,
          });
        }
        return copy;
      }
      if (Array.isArray(input)) {
        const copy = new Array<unknown>(input.length);
        seen.set(input, copy);
        for (const key of Object.keys(input)) {
          (copy as unknown as Record<string, unknown>)[key] = clone(
            (input as unknown as Record<string, unknown>)[key],
          );
        }
        return copy;
      }

      // Any other object clones as a plain object of its own enumerable
      // string keys; prototypes, getters and non-enumerable state are dropped.
      const copy: Record<string, unknown> = {};
      seen.set(input, copy);
      for (const key of Object.keys(input)) {
        copy[key] = clone((input as Record<string, unknown>)[key]);
      }
      return copy;
    }

    return clone(value);
  };
}

export function installStructuredClone({
  target = globalThis as StructuredCloneTarget,
}: {
  target?: StructuredCloneTarget;
} = {}): void {
  if (typeof target.structuredClone === "function") return;
  Object.defineProperty(target, "structuredClone", {
    configurable: true,
    enumerable: false,
    value: createStructuredClone(target),
    writable: true,
  });
}

installStructuredClone();
