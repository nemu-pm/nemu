type AggregateErrorTarget = {
  AggregateError?: unknown;
};

/** The ES2021 `AggregateError`: several errors behind one, in `errors`. */
class AggregateErrorShim extends Error {
  errors!: unknown[];

  constructor(errors: Iterable<unknown>, message?: string, options?: { cause?: unknown }) {
    super(message);
    if (options !== null && typeof options === "object" && "cause" in options) {
      Object.defineProperty(this, "cause", {
        configurable: true,
        enumerable: false,
        value: options.cause,
        writable: true,
      });
    }
    Object.defineProperty(this, "errors", {
      configurable: true,
      enumerable: false,
      value: Array.from(errors),
      writable: true,
    });
  }
}

Object.defineProperty(AggregateErrorShim.prototype, "name", {
  configurable: true,
  enumerable: false,
  value: "AggregateError",
  writable: true,
});
Object.defineProperty(AggregateErrorShim, "name", { configurable: true, value: "AggregateError" });

export function installAggregateError({
  target = globalThis as AggregateErrorTarget,
}: {
  target?: AggregateErrorTarget;
} = {}): void {
  if (typeof target.AggregateError === "function") return;
  Object.defineProperty(target, "AggregateError", {
    configurable: true,
    enumerable: false,
    value: AggregateErrorShim,
    writable: true,
  });
}

installAggregateError();
