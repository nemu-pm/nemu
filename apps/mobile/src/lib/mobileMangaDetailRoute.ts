import { makeSourceLinkId } from "@/data/schema";

type MangaDetailRouteSource = {
  id: string;
};

/**
 * The value to hand Expo Router for a detail route param (`[id]`, `source`)
 * so the screen reads back exactly `value`.
 *
 * Library item and source link ids carry `encodeURIComponent` escapes
 * (Chikari's `series:chained-soldier` is stored as `series%3Achained-soldier`).
 * Expo Router encodes a pushed segment once and decodes it once while parsing
 * the path, and `useLocalSearchParams` decodes it again; `setParams` skips
 * the encoding but the read still decodes. Either way an id pushed as is
 * reached the screen with its escapes undone and matched no library item.
 * Encoding it once more makes that last decode land on the stored id.
 */
export function mobileMangaDetailRouteParam(value: string): string {
  return encodeURIComponent(value);
}

/** The library detail route for `libraryItemId`. */
export function mobileMangaDetailHref(
  libraryItemId: string,
  extra?: { zoom?: string },
) {
  return {
    pathname: "/library/[id]" as const,
    params: { ...extra, id: mobileMangaDetailRouteParam(libraryItemId) },
  };
}

function addUniqueCandidate(candidates: string[], candidate: string | null | undefined) {
  const trimmed = candidate?.trim();
  if (!trimmed || candidates.includes(trimmed)) return;
  candidates.push(trimmed);
}

function decodeRouteComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function encodePathSeparators(value: string): string {
  return value.replace(/\//g, "%2F");
}

const DECODED_SOURCE_LIBRARY_ITEM_ID = /^source:([^:]+):([^:]+):([\s\S]+)$/;

/**
 * A source title's id as stored, rebuilt from a route param whose escapes
 * were undone (`source:reg:src:series:a b` -> `source:reg:src:series%3Aa%20b`).
 * Registry and source ids hold no `:`, so everything after the second one is
 * the manga key. This is what a link pushed before the ids were encoded for
 * the route reads as.
 */
function reescapeSourceLibraryItemId(value: string): string | null {
  const match = DECODED_SOURCE_LIBRARY_ITEM_ID.exec(value);
  if (!match) return null;
  const [, registryId, sourceId, mangaKey] = match;
  return `source:${makeSourceLinkId(registryId!, sourceId!, mangaKey!)}`;
}

/**
 * Library item ids to look up for a detail route param, most likely first.
 * A param pushed through `mobileMangaDetailHref` reads back as the stored id
 * and matches first; the rest cover links built before that (decoded once
 * too many) and readers that decode one time fewer.
 */
export function getMobileMangaDetailRouteIdCandidates(
  value: string | string[] | undefined,
): string[] {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return [];

  const candidates: string[] = [];
  const trimmed = raw.trim();
  addUniqueCandidate(candidates, trimmed);

  const decoded = decodeRouteComponent(trimmed);
  addUniqueCandidate(candidates, decoded);

  addUniqueCandidate(candidates, reescapeSourceLibraryItemId(trimmed));
  if (decoded) {
    addUniqueCandidate(candidates, reescapeSourceLibraryItemId(decoded));
  }

  addUniqueCandidate(candidates, encodePathSeparators(trimmed));
  if (decoded) {
    addUniqueCandidate(candidates, encodePathSeparators(decoded));
  }

  return candidates;
}

export function normalizeMobileMangaDetailSourceParam(
  value: string | string[] | undefined,
): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed || null;
}

export function resolveMobileMangaDetailSelectedSourceId(
  sources: MangaDetailRouteSource[],
  routeSourceId: string | null,
  fallbackSourceId: string | null,
): string | null {
  if (!sources.length) return null;

  if (routeSourceId) {
    return sources.some((source) => source.id === routeSourceId)
      ? routeSourceId
      : sources[0].id;
  }

  if (
    fallbackSourceId &&
    sources.some((source) => source.id === fallbackSourceId)
  ) {
    return fallbackSourceId;
  }

  return sources[0].id;
}

export function getMobileMangaDetailRouteSourceParam(
  sourceId: string | null,
  sources: MangaDetailRouteSource[],
): string | undefined {
  if (!sourceId) return undefined;
  const sourceIndex = sources.findIndex((source) => source.id === sourceId);
  if (sourceIndex === 0) return undefined;
  return mobileMangaDetailRouteParam(sourceId);
}

export function shouldRedirectMissingMobileMangaDetailEntry({
  loading,
  error,
  hasEntry,
}: {
  loading: boolean;
  error: string | null;
  hasEntry: boolean;
}): boolean {
  return !loading && !error && !hasEntry;
}

export type MobileMangaDetailExitAction = "none" | "back" | "replace-library";

/**
 * How the library detail screen leaves itself after its title disappears
 * (removed here, or on another device). It used to `router.replace("/library")`
 * — replacing the detail with a *second* library index on top of the tab's
 * own, so the user landed on a duplicate Library screen with a Back button.
 * Both the missing-entry redirect and the removal flow fired it, too.
 *
 * - Pop back to whatever pushed the detail (the library grid or a collection)
 *   when the stack can be dismissed.
 * - Only a detail with nothing under it (cold deep link without the stack's
 *   initial route) replaces itself with the library.
 * - Exit at most once per screen instance.
 */
export function resolveMobileMangaDetailExitAction({
  alreadyExiting,
  canDismiss,
}: {
  alreadyExiting: boolean;
  canDismiss: boolean;
}): MobileMangaDetailExitAction {
  if (alreadyExiting) return "none";
  return canDismiss ? "back" : "replace-library";
}

export function canSelectMobileMangaDetailSourceTab({
  selected,
  disabled,
}: {
  selected: boolean;
  disabled: boolean;
}): boolean {
  return !selected && !disabled;
}
