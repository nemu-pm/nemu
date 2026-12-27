type ObjectHasOwnTarget = {
  hasOwn?: (object: unknown, key: unknown) => boolean;
};

/** The ES2022 `Object.hasOwn`: `hasOwnProperty` that survives a null prototype. */
function hasOwn(object: unknown, key: unknown): boolean {
  if (object === null || object === undefined) {
    throw new TypeError("Object.hasOwn called on null or undefined");
  }
  return Object.prototype.hasOwnProperty.call(Object(object), key as PropertyKey);
}

export function installObjectHasOwn({
  target = Object as ObjectHasOwnTarget,
}: {
  target?: ObjectHasOwnTarget;
} = {}): void {
  if (typeof target.hasOwn === "function") return;
  Object.defineProperty(target, "hasOwn", {
    configurable: true,
    enumerable: false,
    value: hasOwn,
    writable: true,
  });
}

installObjectHasOwn();
