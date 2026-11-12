type AtPrototype = {
  at?: (index: unknown) => unknown;
};

const MAX_SAFE_LENGTH = 9_007_199_254_740_991;

function toLength(value: unknown): number {
  const number = Number(value);
  if (Number.isNaN(number) || number <= 0) return 0;
  if (number === Number.POSITIVE_INFINITY) return MAX_SAFE_LENGTH;
  return Math.min(Math.floor(number), MAX_SAFE_LENGTH);
}

function toIntegerOrInfinity(value: unknown): number {
  const number = Number(value);
  if (Number.isNaN(number) || number === 0) return 0;
  if (!Number.isFinite(number)) return number;
  return Math.trunc(number);
}

function requireObject(value: unknown): Record<number | "length", unknown> {
  if (value === null || value === undefined) {
    throw new TypeError("Array.prototype.at called on null or undefined");
  }
  return Object(value) as Record<number | "length", unknown>;
}

/** The ES2022 `at` (a negative index counts from the end). */
function at(this: unknown, indexValue: unknown): unknown {
  const array = requireObject(this);
  const length = toLength(array.length);
  const relative = toIntegerOrInfinity(indexValue);
  const index = relative >= 0 ? relative : length + relative;
  if (index < 0 || index >= length) return undefined;
  return array[index];
}

export function installArrayAt({
  prototype = Array.prototype as AtPrototype,
}: {
  prototype?: AtPrototype;
} = {}): void {
  if (typeof prototype.at !== "function") {
    Object.defineProperty(prototype, "at", {
      configurable: true,
      enumerable: false,
      value: at,
      writable: true,
    });
  }
}

export function installStringAt({
  prototype = String.prototype as AtPrototype,
}: {
  prototype?: AtPrototype;
} = {}): void {
  if (typeof prototype.at !== "function") {
    Object.defineProperty(prototype, "at", {
      configurable: true,
      enumerable: false,
      value: function at(this: unknown, indexValue: unknown): unknown {
        if (this === null || this === undefined) {
          throw new TypeError("String.prototype.at called on null or undefined");
        }
        const string = String(this);
        const relative = toIntegerOrInfinity(indexValue);
        const index = relative >= 0 ? relative : string.length + relative;
        if (index < 0 || index >= string.length) return undefined;
        return string[index];
      },
      writable: true,
    });
  }
}

installArrayAt();
installStringAt();
