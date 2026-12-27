import type { GrammarToken } from '../ichiran-types'
import type { ReaderPluginContext } from '../../../types'
import { useTextDetectorStore } from '../store'
import { isJapaneseEnabled } from '../language'

/**
 * Serialize GrammarToken[] to a string for AI context.
 * Format similar to dictionary entries for clarity.
 */
export function serializeGrammarTokens(tokens: GrammarToken[]): string {
  return tokens
    .filter((tok) => !tok.isConjugation && !tok.isConjugationVia && !tok.isAlternative && !tok.isComponent)
    .map((tok) => {
      const parts: string[] = []
      // Word + reading
      if (tok.reading && tok.reading !== tok.word) {
        parts.push(`${tok.word}【${tok.reading}】`)
      } else {
        parts.push(tok.word)
      }
      // Part of speech
      if (tok.partOfSpeech) {
        parts.push(`(${tok.partOfSpeech})`)
      }
      // Meanings
      if (tok.meanings.length > 0) {
        const meanings = tok.meanings.map((m) => m.text).join('; ')
        parts.push(`= ${meanings}`)
      }
      // Conjugation info
      if (tok.conjugationTypes && tok.conjugationTypes.length > 0) {
        parts.push(`[${tok.conjugationTypes.join(' → ')}]`)
      }
      return parts.join(' ')
    })
    .join('\n')
}

/**
 * Check if plugin features should be enabled for the given context.
 * Returns true if enableForAllLanguages is true OR current chapter language is Japanese.
 */
export function isJapaneseSource(ctx: ReaderPluginContext): boolean {
  const { settings } = useTextDetectorStore.getState()
  return isJapaneseEnabled(ctx, settings.enableForAllLanguages)
}

/**
 * Fetch a page image and crop one detected box (with a 10px margin) to a JPEG
 * object URL for the floating popout preview. Null when the crop is empty or
 * no 2D context is available.
 */
export async function cropPopoutImage(
  imageUrl: string,
  box: { x1: number; y1: number; x2: number; y2: number }
): Promise<{ url: string; width: number; height: number } | null> {
  const res = await fetch(imageUrl)
  if (!res.ok) throw new Error(`Failed to fetch image for popout: ${res.status} ${res.statusText}`)
  const sourceBlob = await res.blob()
  const bitmap = await createImageBitmap(sourceBlob)

  const padding = 10
  const cropX = Math.max(0, box.x1 - padding)
  const cropY = Math.max(0, box.y1 - padding)
  const cropWidth = Math.min(bitmap.width - cropX, box.x2 - box.x1 + padding * 2)
  const cropHeight = Math.min(bitmap.height - cropY, box.y2 - box.y1 + padding * 2)
  if (cropWidth <= 1 || cropHeight <= 1) return null

  const canvas = document.createElement('canvas')
  canvas.width = cropWidth
  canvas.height = cropHeight
  const ctx2d = canvas.getContext('2d')
  if (!ctx2d) return null
  ctx2d.drawImage(bitmap, cropX, cropY, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight)

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to create blob'))),
      'image/jpeg',
      0.9
    )
  })

  const url = URL.createObjectURL(blob)
  bitmap.close()
  return { url, width: cropWidth, height: cropHeight }
}
