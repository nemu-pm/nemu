/**
 * What the app and its libraries need from a browser that does not have it.
 * Imported first by `main.tsx`.
 */

type HasOwn = typeof Object.hasOwn

/** `Object.hasOwn` (Safari 15.4, Chrome 93): Base UI calls it in every dialog. */
export function installObjectHasOwn(target: { hasOwn?: HasOwn } = Object): void {
  if (typeof target.hasOwn === "function") return
  Object.defineProperty(target, "hasOwn", {
    configurable: true,
    writable: true,
    value: (object: object, key: PropertyKey) =>
      Object.prototype.hasOwnProperty.call(object, key),
  })
}

/**
 * Browser translation moves React's text nodes into `<font>` elements, and
 * React then throws while it removes or inserts beside one
 * (facebook/react#11538), which takes the whole page down. The app renders no
 * `<font>` itself, so where one exists, a node that is not where React left it
 * is skipped (removal) or appended (insertion). Anywhere else it still throws.
 */
export function installTranslationGuard(prototype: Node = Node.prototype): void {
  const { removeChild, insertBefore } = prototype
  const translated = (node: Node) =>
    (node.ownerDocument ?? document).getElementsByTagName("font").length > 0

  prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this && translated(this)) return child
    return removeChild.call(this, child) as T
  }
  prototype.insertBefore = function <T extends Node>(
    this: Node,
    node: T,
    reference: Node | null,
  ): T {
    const moved = reference !== null && reference.parentNode !== this && translated(this)
    return insertBefore.call(this, node, moved ? null : reference) as T
  }
}

installObjectHasOwn()
if (typeof Node !== "undefined") installTranslationGuard()
