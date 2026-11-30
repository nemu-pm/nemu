export const MOBILE_READER_PAGE_SPACING_OPTIONS = ["auto", "0", "8", "16"] as const;
export type MobileReaderPageSpacing = (typeof MOBILE_READER_PAGE_SPACING_OPTIONS)[number];

export const MOBILE_READER_TITLE_SPACING_OPTIONS = ["global", ...MOBILE_READER_PAGE_SPACING_OPTIONS] as const;
export type MobileReaderTitleSpacing = (typeof MOBILE_READER_TITLE_SPACING_OPTIONS)[number];

export function isMobileReaderPageSpacing(value: unknown): value is MobileReaderPageSpacing {
  return MOBILE_READER_PAGE_SPACING_OPTIONS.some((option) => option === value);
}

export function resolveMobileReaderPageSpacing(
  global: unknown,
  title: unknown,
): { global: MobileReaderPageSpacing; title: MobileReaderTitleSpacing; effective: MobileReaderPageSpacing } {
  const globalSpacing = isMobileReaderPageSpacing(global) ? global : "auto";
  const titleSpacing = isMobileReaderPageSpacing(title) ? title : "global";
  return {
    global: globalSpacing,
    title: titleSpacing,
    effective: titleSpacing === "global" ? globalSpacing : titleSpacing,
  };
}
