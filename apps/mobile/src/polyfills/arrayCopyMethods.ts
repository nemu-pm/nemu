type ArrayCopyPrototype = {
  toReversed?: () => unknown[];
  toSorted?: (compare?: unknown) => unknown[];
  toSpliced?: (start?: unknown, skipCount?: unknown, ...items: unknown[]) => unknown[];
  with?: (index: unknown, value: unknown) => unknown[];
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

function requireObject(value: unknown, method: string): Record<number | "length", unknown> {
  if (value === null || value === undefined) {
    throw new TypeError(`Array.prototype.${method} called on null or undefined`);
  }
  return Object(value) as Record<number | "length", unknown>;
}

/** A relative index clamped into `[0, length]`, as the spec's `toSpliced` start. */
function clampRelativeIndex(value: unknown, length: number): number {
  const relative = toIntegerOrInfinity(value);
  if (relative === Number.NEGATIVE_INFINITY) return 0;
  if (relative < 0) return Math.max(length + relative, 0);
  return Math.min(relative, length);
}

/** The ES2023 change-array-by-copy methods (holes read as `undefined`). */
function toReversed(this: unknown): unknown[] {
  const array = requireObject(this, "toReversed");
  const length = toLength(array.length);
  const copy = new Array<unknown>(length);
  for (let index = 0; index < length; index += 1) {
    copy[index] = array[length - 1 - index];
  }
  return copy;
}

function toSorted(this: unknown, compare?: unknown): unknown[] {
  if (compare !== undefined && typeof compare !== "function") {
    throw new TypeError("Array.prototype.toSorted comparator must be a function or undefined");
  }
  const array = requireObject(this, "toSorted");
  const length = toLength(array.length);
  const copy = new Array<unknown>(length);
  for (let index = 0; index < length; index += 1) {
    copy[index] = array[index];
  }
  return copy.sort(compare as ((a: unknown, b: unknown) => number) | undefined);
}

function toSpliced(this: unknown, start?: unknown, skipCount?: unknown, ...items: unknown[]): unknown[] {
  const array = requireObject(this, "toSpliced");
  const length = toLength(array.length);
  const actualStart = clampRelativeIndex(start, length);
  let actualSkipCount = 0;
  if (arguments.length >= 2) {
    actualSkipCount = Math.min(Math.max(toIntegerOrInfinity(skipCount), 0), length - actualStart);
  } else if (arguments.length === 1) {
    actualSkipCount = length - actualStart;
  }
  const newLength = length + items.length - actualSkipCount;
  if (newLength > MAX_SAFE_LENGTH) {
    throw new TypeError("Array.prototype.toSpliced result is too long");
  }
  const copy = new Array<unknown>(newLength);
  let target = 0;
  for (let index = 0; index < actualStart; index += 1, target += 1) {
    copy[target] = array[index];
  }
  for (const item of items) {
    copy[target] = item;
    target += 1;
  }
  for (let index = actualStart + actualSkipCount; index < length; index += 1, target += 1) {
    copy[target] = array[index];
  }
  return copy;
}

function withValue(this: unknown, indexValue: unknown, value: unknown): unknown[] {
  const array = requireObject(this, "with");
  const length = toLength(array.length);
  const relative = toIntegerOrInfinity(indexValue);
  const index = relative >= 0 ? relative : length + relative;
  if (index < 0 || index >= length) {
    throw new RangeError("Array.prototype.with index out of range");
  }
  const copy = new Array<unknown>(length);
  for (let position = 0; position < length; position += 1) {
    copy[position] = position === index ? value : array[position];
  }
  return copy;
}
// `with` is a reserved word, so the function carries the spec name explicitly.
Object.defineProperty(withValue, "name", { configurable: true, value: "with" });

export function installArrayCopyMethods({
  prototype = Array.prototype as ArrayCopyPrototype,
}: {
  prototype?: ArrayCopyPrototype;
} = {}): void {
  const methods: Array<[keyof ArrayCopyPrototype, (...args: never[]) => unknown[]]> = [
    ["toReversed", toReversed],
    ["toSorted", toSorted],
    ["toSpliced", toSpliced],
    ["with", withValue],
  ];
  for (const [name, value] of methods) {
    if (typeof prototype[name] === "function") continue;
    Object.defineProperty(prototype, name, {
      configurable: true,
      enumerable: false,
      value,
      writable: true,
    });
  }
}

installArrayCopyMethods();
