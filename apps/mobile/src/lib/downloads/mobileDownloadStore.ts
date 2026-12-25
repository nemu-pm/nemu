import type { ChapterSummary, MangaMetadata } from "@/data/schema";
import type { MobileReaderPage } from "@/sources/mobileSourcePages";
import type { MobileDownloadFiles } from "./mobileDownloadFiles";
import {
  MOBILE_DOWNLOAD_CHAPTER_INDEX_FILE,
  MOBILE_DOWNLOAD_COVER_FILE,
  MOBILE_DOWNLOAD_MANIFEST_FILE,
  mobileDownloadChapterDirectory,
  mobileDownloadMangaDirectory,
  sniffMobileDownloadImageFormat,
} from "./mobileDownloadPaths";
import type {
  MobileDownloadChapterRef,
  MobileDownloadManifest,
  MobileDownloadMangaRef,
  MobileDownloadedPage,
} from "./mobileDownloadTypes";

/**
 * The read side of a downloaded chapter: its manifest, the work's saved
 * chapter index and details (for chapter-to-chapter navigation and the title
 * page offline), and the reader pages they make.
 */

function parseJson(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A page file name the runner wrote: never a path. */
const PAGE_FILE_PATTERN = /^\d{4,6}\.(?:jpg|png|gif|webp|avif|heic)$/;

function parsePage(value: unknown): MobileDownloadedPage | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.index !== "number") return null;
  const file = typeof value.file === "string" && PAGE_FILE_PATTERN.test(value.file) ? value.file : undefined;
  const text = typeof value.text === "string" ? value.text : undefined;
  if (!file && !text) return null;
  const size =
    typeof value.width === "number" && typeof value.height === "number" && value.width > 0 && value.height > 0
      ? { width: value.width, height: value.height }
      : {};
  return { id: value.id, index: value.index, ...(file ? { file } : {}), ...(text ? { text } : {}), ...size };
}

export async function readMobileDownloadManifest(
  files: MobileDownloadFiles,
  scopeDirectory: string,
  ref: MobileDownloadChapterRef,
): Promise<MobileDownloadManifest | null> {
  const directory = `${scopeDirectory}/${mobileDownloadChapterDirectory(ref)}`;
  const value = parseJson(await files.readText(`${directory}/${MOBILE_DOWNLOAD_MANIFEST_FILE}`).catch(() => null));
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.chapter) || !Array.isArray(value.pages)) return null;
  if (value.registryId !== ref.registryId || value.sourceId !== ref.sourceId || value.mangaId !== ref.mangaId) return null;
  const chapter = value.chapter as ChapterSummary;
  if (chapter.id !== ref.chapterId) return null;
  const pages: MobileDownloadedPage[] = [];
  for (const raw of value.pages) {
    const page = parsePage(raw);
    if (!page) return null;
    pages.push(page);
  }
  if (pages.length === 0) return null;
  return {
    version: 1,
    registryId: ref.registryId,
    sourceId: ref.sourceId,
    mangaId: ref.mangaId,
    chapter,
    pages,
    bytes: typeof value.bytes === "number" ? value.bytes : 0,
    completedAt: typeof value.completedAt === "number" ? value.completedAt : 0,
  };
}

/**
 * The reader's pages for a downloaded chapter: app-owned `file://` images,
 * like an imported archive's. Null when any page file has gone missing, so
 * the reader falls back to the source instead of showing holes.
 */
export function mobileDownloadedReaderPages(
  files: MobileDownloadFiles,
  scopeDirectory: string,
  ref: MobileDownloadChapterRef,
  manifest: MobileDownloadManifest,
): MobileReaderPage[] | null {
  const directory = `${scopeDirectory}/${mobileDownloadChapterDirectory(ref)}`;
  const pages: MobileReaderPage[] = [];
  for (const page of manifest.pages) {
    const sourceSize = page.width && page.height ? { sourceSize: { width: page.width, height: page.height } } : {};
    if (!page.file) {
      pages.push({ id: page.id, index: page.index, text: page.text, ...sourceSize });
      continue;
    }
    const path = `${directory}/${page.file}`;
    if (!files.fileSize(path)) return null;
    pages.push({
      id: page.id,
      index: page.index,
      imageUri: files.uri(path),
      imageUriOwnership: "app",
      ...(page.text ? { text: page.text } : {}),
      ...sourceSize,
    });
  }
  return pages;
}

/** What a download keeps of its title, so the title page opens with no network. */
export type MobileDownloadTitleRecord = {
  /** The work's chapter index when its last chapter finished, or null. */
  chapters: ChapterSummary[] | null;
  /** The title's details as the source last gave them, or null. */
  metadata: MangaMetadata | null;
};

function parseMetadata(value: unknown): MangaMetadata | null {
  if (!isRecord(value) || typeof value.title !== "string") return null;
  const strings = (list: unknown) =>
    Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : undefined;
  return {
    title: value.title,
    ...(typeof value.cover === "string" ? { cover: value.cover } : {}),
    ...(strings(value.authors) ? { authors: strings(value.authors) } : {}),
    ...(typeof value.description === "string" ? { description: value.description } : {}),
    ...(strings(value.tags) ? { tags: strings(value.tags) } : {}),
    ...(typeof value.status === "number" ? { status: value.status } : {}),
    ...(typeof value.url === "string" ? { url: value.url } : {}),
  };
}

export async function readMobileDownloadTitle(
  files: MobileDownloadFiles,
  scopeDirectory: string,
  ref: MobileDownloadMangaRef,
): Promise<MobileDownloadTitleRecord> {
  const value = parseJson(
    await files
      .readText(`${scopeDirectory}/${mobileDownloadMangaDirectory(ref)}/${MOBILE_DOWNLOAD_CHAPTER_INDEX_FILE}`)
      .catch(() => null),
  );
  if (!isRecord(value)) return { chapters: null, metadata: null };
  const chapters = Array.isArray(value.chapters)
    ? value.chapters.filter(
        (chapter): chapter is ChapterSummary => isRecord(chapter) && typeof chapter.id === "string",
      )
    : [];
  return { chapters: chapters.length > 0 ? chapters : null, metadata: parseMetadata(value.metadata) };
}

export async function readMobileDownloadChapterIndex(
  files: MobileDownloadFiles,
  scopeDirectory: string,
  ref: MobileDownloadMangaRef,
): Promise<ChapterSummary[] | null> {
  return (await readMobileDownloadTitle(files, scopeDirectory, ref)).chapters;
}

/**
 * Rewritten as each chapter finishes. A run that has no fresh index or
 * details keeps the ones a previous run saved.
 */
export async function writeMobileDownloadTitle(
  files: MobileDownloadFiles,
  scopeDirectory: string,
  ref: MobileDownloadMangaRef,
  next: { chapters: readonly ChapterSummary[] | null; metadata: MangaMetadata | null },
): Promise<void> {
  const fresh = next.chapters?.length ? next.chapters : null;
  if (!fresh && !next.metadata) return;
  const saved = fresh && next.metadata ? null : await readMobileDownloadTitle(files, scopeDirectory, ref);
  const chapters = fresh ?? saved?.chapters ?? null;
  const metadata = next.metadata ?? saved?.metadata ?? null;
  await files.writeText(
    `${scopeDirectory}/${mobileDownloadMangaDirectory(ref)}/${MOBILE_DOWNLOAD_CHAPTER_INDEX_FILE}`,
    JSON.stringify({ version: 1, chapters: chapters ?? [], ...(metadata ? { metadata } : {}) }),
  );
}

/** A title's saved cover: the URL it was fetched from and its file name. */
export type MobileDownloadCoverRecord = { uri: string; file: string };

const COVER_FILE_PATTERN = /^cover\.(?:jpg|png|gif|webp|avif|heic)$/;

/** The title's saved cover, or null when none was saved or its file is gone. */
export async function readMobileDownloadCover(
  files: MobileDownloadFiles,
  scopeDirectory: string,
  ref: MobileDownloadMangaRef,
): Promise<MobileDownloadCoverRecord | null> {
  const directory = `${scopeDirectory}/${mobileDownloadMangaDirectory(ref)}`;
  const value = parseJson(await files.readText(`${directory}/${MOBILE_DOWNLOAD_COVER_FILE}`).catch(() => null));
  if (!isRecord(value) || typeof value.uri !== "string" || typeof value.file !== "string") return null;
  if (!COVER_FILE_PATTERN.test(value.file) || !files.fileSize(`${directory}/${value.file}`)) return null;
  return { uri: value.uri, file: value.file };
}

/**
 * Saves the title's cover beside its chapters, once: `fetchCover` hands over
 * a file of it (the cover image cache's), which is copied, never moved. A
 * title whose cover is already saved keeps it. Null when nothing was saved.
 */
export async function saveMobileDownloadCover(
  files: MobileDownloadFiles,
  scopeDirectory: string,
  ref: MobileDownloadMangaRef,
  uri: string | null | undefined,
  fetchCover: (uri: string, signal: AbortSignal) => Promise<{ fileUri: string }>,
  signal: AbortSignal,
): Promise<MobileDownloadCoverRecord | null> {
  if (!uri || !/^https?:\/\//i.test(uri)) return null;
  const saved = await readMobileDownloadCover(files, scopeDirectory, ref);
  if (saved) return saved;
  const directory = `${scopeDirectory}/${mobileDownloadMangaDirectory(ref)}`;
  const { fileUri } = await fetchCover(uri, signal);
  const staged = `${directory}/cover-incoming`;
  await files.copyFile(fileUri, staged);
  const format = sniffMobileDownloadImageFormat(await files.readHead(staged, 16));
  if (!format) {
    await files.remove(staged);
    return null;
  }
  const record = { uri, file: `cover.${format}` };
  await files.move(staged, `${directory}/${record.file}`);
  await files.writeText(`${directory}/${MOBILE_DOWNLOAD_COVER_FILE}`, JSON.stringify({ version: 1, ...record }));
  return record;
}
