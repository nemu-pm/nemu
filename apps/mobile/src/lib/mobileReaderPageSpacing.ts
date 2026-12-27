export const MOBILE_READER_PAGE_SPACING_OPTIONS = ["auto", "0", "8", "16"] as const;
export type MobileReaderPageSpacing = (typeof MOBILE_READER_PAGE_SPACING_OPTIONS)[number];

/** A title's stored spacing; without a (known) one, Auto. */
export function resolveMobileReaderPageSpacing(stored: unknown): MobileReaderPageSpacing {
  return MOBILE_READER_PAGE_SPACING_OPTIONS.find((option) => option === stored) ?? "auto";
}
