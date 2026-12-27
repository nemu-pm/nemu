/**
 * More characters than any line of body text holds at any width the app gets
 * (narrow glyphs at 14 pt across a 951 pt Duo landscape window are about 270).
 */
const MAX_CHARACTERS_PER_LINE = 600;

/**
 * The start of `value` that a Text cut to `lines` lines shows: it still runs
 * past those lines, so the lines and the ellipsis come out the same as for
 * the whole text. On iOS every draw of a truncated Text lays out its whole
 * string again (and React Native's ellipsis pass edits the string, which lays
 * it out again), so a very long synopsis held the main thread for seconds
 * (NEMU-MOBILE-3). Give screen readers the whole text with `accessibilityLabel`.
 */
export function clipMobileCollapsedText(value: string, lines: number): string {
  const limit = Math.max(1, Math.ceil(lines)) * MAX_CHARACTERS_PER_LINE;
  if (value.length <= limit) return value;
  const code = value.charCodeAt(limit - 1);
  // Never end on the first half of a surrogate pair.
  return value.slice(0, code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit);
}
