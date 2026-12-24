/** Aidoku's source content rating: 0 safe, 1 suggestive, 2 NSFW. */
export const NSFW_SOURCE_CONTENT_RATING = 2;

/**
 * Whether the Library shows a title's cover blurred. Never with "Blur NSFW
 * Covers" off. With it on, the reader's own choice for the title wins, and
 * otherwise a title from a source rated NSFW is blurred. Suggestive sources
 * (MangaDex and other mixed catalogs) are not: their rating says little about
 * one title.
 */
export function isLibraryCoverBlurred({
  choice,
  blurNsfwSources,
  sourceContentRatings,
}: {
  /** The reader's per-title choice (true: blur), when they made one. */
  choice?: boolean;
  blurNsfwSources: boolean;
  /** The content ratings of the title's installed sources. */
  sourceContentRatings: readonly (number | undefined)[];
}): boolean {
  if (!blurNsfwSources) return false;
  return (
    choice ??
    sourceContentRatings.some((rating) => (rating ?? 0) >= NSFW_SOURCE_CONTENT_RATING)
  );
}

/**
 * The per-title choice to store after "Blur Cover" / "Show Cover": the
 * opposite of what the Library shows now, or none when that is what the
 * setting alone would show (so the setting keeps governing the title).
 */
export function libraryCoverBlurChoiceAfterToggle({
  blurred,
  blurredBySetting,
}: {
  blurred: boolean;
  blurredBySetting: boolean;
}): boolean | undefined {
  const next = !blurred;
  return next === blurredBySetting ? undefined : next;
}
