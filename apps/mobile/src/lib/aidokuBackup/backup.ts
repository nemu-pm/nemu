import {
  isBinaryPlist,
  isPlistDate,
  looksLikeXmlPlist,
  parsePropertyList,
  type PlistValue,
} from "./plist";

/**
 * An Aidoku backup (`.aib`), read from the fields nemu imports. Mirrors
 * `Aidoku/Core/Backup/Models/*.swift`; every timestamp is milliseconds since
 * 1970, absent when the file's value was missing or unreadable. Tracking,
 * reading sessions, vocabulary, updates and app settings are not read.
 */
export type AidokuBackup = {
  date?: number;
  name?: string;
  version?: string;
  library: AidokuBackupLibraryManga[];
  history: AidokuBackupHistory[];
  manga: AidokuBackupManga[];
  chapters: AidokuBackupChapter[];
  /** Category titles in the backup's order. */
  categories: string[];
  /** Source ids the backup lists as installed. */
  sources: string[];
  /** Source list (registry) addresses. */
  sourceLists: string[];
};

export type AidokuBackupLibraryManga = {
  sourceId: string;
  mangaId: string;
  dateAdded?: number;
  lastRead?: number;
  categories: string[];
};

export type AidokuBackupManga = {
  sourceId: string;
  id: string;
  title?: string;
  author?: string;
  artist?: string;
  desc?: string;
  tags?: string[];
  cover?: string;
  url?: string;
  status?: number;
};

export type AidokuBackupChapter = {
  sourceId: string;
  mangaId: string;
  id: string;
  title?: string;
  scanlator?: string;
  lang?: string;
  chapter?: number;
  volume?: number;
  sourceOrder?: number;
  dateUploaded?: number;
};

export type AidokuBackupHistory = {
  sourceId: string;
  mangaId: string;
  chapterId: string;
  dateRead?: number;
  /** The page reached, from 1; absent or below 1 when unknown. */
  progress?: number;
  total?: number;
  completed: boolean;
};

export type AidokuBackupErrorCode = "not-a-backup";

export class AidokuBackupError extends Error {
  readonly code: AidokuBackupErrorCode;

  constructor(code: AidokuBackupErrorCode, detail?: string) {
    super(detail ? `Not an Aidoku backup: ${detail}` : "Not an Aidoku backup.");
    this.name = "AidokuBackupError";
    this.code = code;
  }
}

type Decoded = PlistValue | unknown;
type DateReader = (value: Decoded) => number | undefined;

function isRecord(value: Decoded): value is Record<string, Decoded> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Uint8Array) &&
    !isPlistDate(value)
  );
}

function text(value: Decoded): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function finite(value: Decoded): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function texts(value: Decoded): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
    : [];
}

function records(value: Decoded): Record<string, Decoded>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

const readPlistDate: DateReader = (value) =>
  isPlistDate(value) && Number.isFinite(value.plistDate) ? value.plistDate : undefined;

// JSONEncoder with `.secondsSince1970`, which is what Aidoku's JSON fallback
// decodes; an ISO string is accepted too.
const readJsonDate: DateReader = (value) => {
  if (typeof value === "number" && Number.isFinite(value)) return value * 1000;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
};

/** A category is a bare title (older backups) or `{ title, sort, group, data }`. */
function categoryTitle(value: Decoded): string | undefined {
  if (typeof value === "string") return text(value.trim());
  return isRecord(value) && typeof value.title === "string" ? text(value.title.trim()) : undefined;
}

/** A source is a bare id, or `{ id, apiVersion, config }` for a custom source. */
function sourceId(value: Decoded): string | undefined {
  if (typeof value === "string") return text(value);
  return isRecord(value) ? text(value.id) : undefined;
}

function normalizeBackup(root: Decoded, readDate: DateReader): AidokuBackup {
  if (!isRecord(root)) throw new AidokuBackupError("not-a-backup", "the file is not a dictionary");
  const hasContent = ["library", "history", "manga", "categories"].some((key) =>
    Array.isArray(root[key]),
  );
  if (!hasContent && readDate(root.date) === undefined) {
    throw new AidokuBackupError("not-a-backup", "no library, history or date");
  }

  const library: AidokuBackupLibraryManga[] = [];
  for (const entry of records(root.library)) {
    const source = text(entry.sourceId);
    const manga = text(entry.mangaId);
    if (!source || !manga) continue;
    library.push({
      sourceId: source,
      mangaId: manga,
      dateAdded: readDate(entry.dateAdded),
      lastRead: readDate(entry.lastRead),
      categories: texts(entry.categories).map((title) => title.trim()).filter(Boolean),
    });
  }

  const manga: AidokuBackupManga[] = [];
  for (const entry of records(root.manga)) {
    const source = text(entry.sourceId);
    const id = text(entry.id);
    if (!source || !id) continue;
    const tags = texts(entry.tags);
    manga.push({
      sourceId: source,
      id,
      title: text(entry.title),
      author: text(entry.author),
      artist: text(entry.artist),
      desc: text(entry.desc),
      tags: tags.length > 0 ? tags : undefined,
      cover: text(entry.cover),
      url: text(entry.url),
      status: finite(entry.status),
    });
  }

  const chapters: AidokuBackupChapter[] = [];
  for (const entry of records(root.chapters)) {
    const source = text(entry.sourceId);
    const mangaId = text(entry.mangaId);
    const id = text(entry.id);
    if (!source || !mangaId || !id) continue;
    chapters.push({
      sourceId: source,
      mangaId,
      id,
      title: text(entry.title),
      scanlator: text(entry.scanlator),
      lang: text(entry.lang),
      chapter: finite(entry.chapter),
      volume: finite(entry.volume),
      sourceOrder: finite(entry.sourceOrder),
      dateUploaded: readDate(entry.dateUploaded),
    });
  }

  const history: AidokuBackupHistory[] = [];
  for (const entry of records(root.history)) {
    const source = text(entry.sourceId);
    const mangaId = text(entry.mangaId);
    const chapterId = text(entry.chapterId);
    if (!source || !mangaId || !chapterId) continue;
    history.push({
      sourceId: source,
      mangaId,
      chapterId,
      dateRead: readDate(entry.dateRead),
      progress: finite(entry.progress),
      total: finite(entry.total),
      completed: entry.completed === true,
    });
  }

  const categories: string[] = [];
  if (Array.isArray(root.categories)) {
    for (const entry of root.categories) {
      const title = categoryTitle(entry);
      if (title && !categories.includes(title)) categories.push(title);
    }
  }

  const sources: string[] = [];
  if (Array.isArray(root.sources)) {
    for (const entry of root.sources) {
      const id = sourceId(entry);
      if (id && !sources.includes(id)) sources.push(id);
    }
  }

  return {
    date: readDate(root.date),
    name: text(root.name),
    version: text(root.version),
    library,
    history,
    manga,
    chapters,
    categories,
    sources,
    sourceLists: [...new Set(texts(root.sourceLists).map((url) => url.trim()).filter(Boolean))],
  };
}

/**
 * Reads an Aidoku backup the way Aidoku's `Backup.load` does: a property list
 * (binary, as Aidoku writes it, or XML), else JSON with dates in seconds since
 * 1970. Anything else throws `AidokuBackupError`.
 */
export function parseAidokuBackup(bytes: Uint8Array): AidokuBackup {
  const binary = isBinaryPlist(bytes);
  const source = binary ? "" : new TextDecoder().decode(bytes).replace(/^\uFEFF/, "");
  if (binary || looksLikeXmlPlist(source)) {
    let root: PlistValue;
    try {
      root = parsePropertyList(bytes);
    } catch (error) {
      throw new AidokuBackupError(
        "not-a-backup",
        error instanceof Error ? error.message : undefined,
      );
    }
    return normalizeBackup(root, readPlistDate);
  }

  let root: unknown;
  try {
    root = JSON.parse(source);
  } catch {
    throw new AidokuBackupError("not-a-backup", "not a property list or JSON");
  }
  return normalizeBackup(root, readJsonDate);
}
