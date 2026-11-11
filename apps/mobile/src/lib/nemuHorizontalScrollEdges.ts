/**
 * The first iOS whose left and right scroll edge effects take their shape from
 * the element marking them: a soft blur over the marker's 22pt. iOS 26 draws
 * either edge as a frosted slab with hard sides, wider than the marker and as
 * tall as the row's scroller (a featured carousel's right fifth and its
 * neighbour on iOS 26.0, iPhone 17 Pro Max; a listing tab row on a band ending
 * where its tabs do), so a row there keeps its own fade.
 */
export const NEMU_HORIZONTAL_SCROLL_EDGES_MIN_IOS_VERSION = 27;

/** Whether a horizontal row's ends are the system's edge effect (else the row's own fade). */
export function supportsNemuHorizontalScrollEdges(
  platformOS: string,
  platformVersion: string | number | null | undefined,
): boolean {
  if (platformOS !== "ios") return false;
  const major = Number.parseInt(String(platformVersion ?? "").split(".")[0] ?? "", 10);
  return Number.isFinite(major) && major >= NEMU_HORIZONTAL_SCROLL_EDGES_MIN_IOS_VERSION;
}
