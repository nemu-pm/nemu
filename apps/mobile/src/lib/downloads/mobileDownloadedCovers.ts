/**
 * The covers saved with downloaded titles, by title, for the active profile.
 * The download manager keeps it current; the cover image cache reads it when
 * it has no file for a cover (cleared, evicted, never fetched), so a title
 * with downloads keeps its cover with no network.
 */

const covers = new Map<string, { uri: string; fileUri: string }>();

/** A lookup this soon after launch waits this long at most for the first index. */
const FIRST_INDEX_WAIT_MS = 2_000;
let markIndexed: () => void = () => undefined;
let indexed = new Promise<void>((resolve) => {
  markIndexed = resolve;
});

/** The profile's covers are indexed (the manager calls this once per profile it loads). */
export function setMobileDownloadedCoversIndexed(): void {
  markIndexed();
  indexed = Promise.resolve();
}

export function setMobileDownloadedCover(mangaKey: string, cover: { uri: string; fileUri: string }): void {
  covers.set(mangaKey, cover);
}

export function deleteMobileDownloadedCover(mangaKey: string): void {
  covers.delete(mangaKey);
}

export function clearMobileDownloadedCovers(): void {
  covers.clear();
}

/** The saved file of the cover at `uri` (any title's), or null. */
export function getMobileDownloadedCoverFileUri(uri: string | null | undefined): string | null {
  if (!uri) return null;
  for (const cover of covers.values()) {
    if (cover.uri === uri) return cover.fileUri;
  }
  return null;
}

/** As `getMobileDownloadedCoverFileUri`, once the profile's covers are indexed. */
export async function findMobileDownloadedCoverFileUri(uri: string | null | undefined): Promise<string | null> {
  if (!uri) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    indexed,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, FIRST_INDEX_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  return getMobileDownloadedCoverFileUri(uri);
}
