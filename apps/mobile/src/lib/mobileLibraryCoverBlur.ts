import { isLibraryCoverBlurred } from "@nemu/core/library";
import type { InstalledSource, LibraryEntry } from "@/data/schema";
import { findInstalledSourceForLink } from "./mobileLibraryRefresh";

/**
 * Blur on a Library cover (React Native `Image.blurRadius`, drawn natively on
 * both platforms): strong enough that a ~110 pt cover reads as colour only.
 */
export const MOBILE_LIBRARY_COVER_BLUR_RADIUS = 36;

export type MobileLibraryCoverBlurSettings = {
  blurNsfwCovers: boolean;
  choices: Readonly<Record<string, boolean>>;
};

/** Whether a Library title's cover is blurred, and whether the setting alone would blur it. */
export function getMobileLibraryCoverBlur(
  entry: LibraryEntry,
  installedSources: InstalledSource[],
  settings: MobileLibraryCoverBlurSettings,
): { blurred: boolean; blurredBySetting: boolean } {
  const sourceContentRatings = entry.sources.map(
    (link) => findInstalledSourceForLink(installedSources, link)?.contentRating,
  );
  const blurredBySetting = isLibraryCoverBlurred({
    blurNsfwSources: settings.blurNsfwCovers,
    sourceContentRatings,
  });
  return {
    blurred: isLibraryCoverBlurred({
      choice: settings.choices[entry.item.libraryItemId],
      blurNsfwSources: settings.blurNsfwCovers,
      sourceContentRatings,
    }),
    blurredBySetting,
  };
}
