type StringReplaceAllPrototype = {
  replaceAll?: (searchValue: unknown, replaceValue: unknown) => string;
};

/** The spec's GetSubstitution for a plain-string search: `$$`, `$&`, `` $` `` and `$'`. */
function substitute(template: string, matched: string, position: number, string: string): string {
  let result = "";
  for (let index = 0; index < template.length; index += 1) {
    const char = template[index];
    if (char !== "$" || index === template.length - 1) {
      result += char;
      continue;
    }
    const next = template[index + 1];
    if (next === "$") {
      result += "$";
    } else if (next === "&") {
      result += matched;
    } else if (next === "`") {
      result += string.slice(0, position);
    } else if (next === "'") {
      result += string.slice(position + matched.length);
    } else {
      result += char;
      continue;
    }
    index += 1;
  }
  return result;
}

/** The ES2021 `String.prototype.replaceAll`. */
function replaceAll(this: unknown, searchValue: unknown, replaceValue: unknown): string {
  if (this === null || this === undefined) {
    throw new TypeError("String.prototype.replaceAll called on null or undefined");
  }
  if (searchValue !== null && typeof searchValue === "object") {
    const search = searchValue as { flags?: unknown; [Symbol.replace]?: unknown };
    const isRegExp =
      (Symbol.match in search && Boolean((search as { [Symbol.match]?: unknown })[Symbol.match])) ||
      searchValue instanceof RegExp;
    if (isRegExp) {
      const flags = search.flags;
      if (flags === null || flags === undefined || !String(flags).includes("g")) {
        throw new TypeError("String.prototype.replaceAll called with a non-global RegExp argument");
      }
    }
    const replacer = search[Symbol.replace];
    if (typeof replacer === "function") {
      return replacer.call(searchValue, this, replaceValue) as string;
    }
  }

  const string = String(this);
  const searchString = String(searchValue);
  const functionalReplace = typeof replaceValue === "function";
  const replaceString = functionalReplace ? "" : String(replaceValue);
  const advanceBy = Math.max(1, searchString.length);

  // `indexOf` answers `length` for an empty search past the end, never -1, so
  // stop at the end explicitly (the spec's StringIndexOf does).
  const positions: number[] = [];
  let position = string.indexOf(searchString, 0);
  while (position !== -1) {
    positions.push(position);
    const from = position + advanceBy;
    position = from + searchString.length > string.length ? -1 : string.indexOf(searchString, from);
  }

  let endOfLastMatch = 0;
  let result = "";
  for (const matchPosition of positions) {
    const replacement = functionalReplace
      ? String((replaceValue as (...args: unknown[]) => unknown)(searchString, matchPosition, string))
      : substitute(replaceString, searchString, matchPosition, string);
    result += string.slice(endOfLastMatch, matchPosition) + replacement;
    endOfLastMatch = matchPosition + searchString.length;
  }
  if (endOfLastMatch < string.length) result += string.slice(endOfLastMatch);
  return result;
}

export function installStringReplaceAll({
  prototype = String.prototype as StringReplaceAllPrototype,
}: {
  prototype?: StringReplaceAllPrototype;
} = {}): void {
  if (typeof prototype.replaceAll === "function") return;
  Object.defineProperty(prototype, "replaceAll", {
    configurable: true,
    enumerable: false,
    value: replaceAll,
    writable: true,
  });
}

installStringReplaceAll();
