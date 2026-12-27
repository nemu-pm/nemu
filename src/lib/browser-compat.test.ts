import { describe, expect, test } from "bun:test"
import { Window } from "happy-dom"
import { installObjectHasOwn, installTranslationGuard } from "./browser-compat"

function translatedParagraph() {
  const { document, Node } = new Window()
  installTranslationGuard(Node.prototype as unknown as Node)
  const paragraph = document.createElement("p")
  const text = document.createTextNode("Clear all data?")
  paragraph.appendChild(text)
  document.body.appendChild(paragraph)
  return {
    document,
    paragraph,
    text,
    /** What a browser's page translation does to a text node. */
    translate: () => {
      const font = document.createElement("font")
      paragraph.replaceChild(font, text)
      font.appendChild(document.createTextNode("清除所有数据？"))
    },
  }
}

describe("browser compatibility", () => {
  test("Object.hasOwn is added where a browser lacks it, and left alone elsewhere", () => {
    const old: { hasOwn?: typeof Object.hasOwn } = {}
    installObjectHasOwn(old)
    expect(old.hasOwn!({ a: 1 }, "a")).toBe(true)
    expect(old.hasOwn!({ a: 1 }, "toString")).toBe(false)
    const own = (() => true) as typeof Object.hasOwn
    const current = { hasOwn: own }
    installObjectHasOwn(current)
    expect(current.hasOwn).toBe(own)
  })

  test("React's updates go through on a page the browser translated", () => {
    const { document, paragraph, text, translate } = translatedParagraph()
    translate()
    const next = document.createElement("span")
    // The two calls React makes when it swaps the text for an element.
    expect(() => paragraph.insertBefore(next, text)).not.toThrow()
    expect(() => paragraph.removeChild(text)).not.toThrow()
    expect(next.parentNode).toBe(paragraph)
  })

  test("nodes in place are removed and inserted as before", () => {
    const { document, paragraph, text } = translatedParagraph()
    const first = document.createElement("span")
    paragraph.insertBefore(first, text)
    expect(paragraph.firstChild).toBe(first)
    paragraph.removeChild(text)
    expect(paragraph.childNodes.length).toBe(1)
  })

  test("a misplaced node still throws on a page nobody translated", () => {
    const { document, paragraph } = translatedParagraph()
    expect(() => paragraph.removeChild(document.createElement("i"))).toThrow()
  })
})
