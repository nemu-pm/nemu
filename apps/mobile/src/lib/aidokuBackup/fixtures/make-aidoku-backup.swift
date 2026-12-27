// Regenerate: swift make-aidoku-backup.swift <this directory>
// Writes a small Aidoku-shaped backup in the three encodings Aidoku reads:
// binary plist (what the app exports), XML plist and JSON (seconds since 1970).
// The structs mirror Aidoku/Core/Backup/Models/*.swift (synthesized Codable,
// so optional nils are omitted exactly like the app's encoder).
import Foundation

struct BackupLibraryManga: Codable {
    var lastOpened: Date
    var lastUpdated: Date
    var lastRead: Date?
    var dateAdded: Date
    var categories: [String]?
    var mangaId: String
    var sourceId: String
}

struct BackupManga: Codable {
    var id: String
    var sourceId: String
    var title: String
    var author: String?
    var artist: String?
    var desc: String?
    var tags: [String]?
    var cover: String?
    var url: String?
    var status: Int
    var nsfw: Int
    var viewer: Int
}

struct BackupChapter: Codable {
    var sourceId: String
    var mangaId: String
    var id: String
    var title: String?
    var scanlator: String?
    var lang: String
    var chapter: Float?
    var volume: Float?
    var sourceOrder: Int
}

struct BackupHistory: Codable {
    var dateRead: Date
    var sourceId: String
    var chapterId: String
    var mangaId: String
    var progress: Int?
    var total: Int?
    var completed: Bool
}

struct CategoryObject: Codable {
    var title: String?
    var sort: Int?
    var group: Bool?
}

/// Aidoku decodes a category from a bare title or an object; write both.
enum BackupCategory: Encodable {
    case title(String)
    case object(CategoryObject)

    func encode(to encoder: Encoder) throws {
        switch self {
        case .title(let title):
            var container = encoder.singleValueContainer()
            try container.encode(title)
        case .object(let object):
            try object.encode(to: encoder)
        }
    }
}

struct Backup: Encodable {
    var library: [BackupLibraryManga]?
    var history: [BackupHistory]?
    var manga: [BackupManga]?
    var chapters: [BackupChapter]?
    var trackItems: [String]?
    var categories: [BackupCategory]?
    var sources: [String]?
    var sourceLists: [String]?
    var date: Date
    var name: String?
    var version: String?
}

func day(_ value: String) -> Date {
    let formatter = ISO8601DateFormatter()
    return formatter.date(from: value)!
}

let backup = Backup(
    library: [
        BackupLibraryManga(
            lastOpened: day("2025-01-02T10:00:00Z"), lastUpdated: day("2025-01-02T10:00:00Z"),
            lastRead: day("2025-01-02T10:00:00Z"), dateAdded: day("2024-06-01T00:00:00Z"),
            categories: ["Reading", "Favorites"], mangaId: "md-1", sourceId: "en.mangadex"),
        BackupLibraryManga(
            lastOpened: day("2024-07-01T00:00:00Z"), lastUpdated: day("2024-07-01T00:00:00Z"),
            lastRead: nil, dateAdded: day("2024-07-01T00:00:00Z"),
            categories: ["Favorites"], mangaId: "md-2", sourceId: "en.mangadex"),
        BackupLibraryManga(
            lastOpened: day("2024-08-01T00:00:00Z"), lastUpdated: day("2024-08-01T00:00:00Z"),
            lastRead: nil, dateAdded: day("2024-08-01T00:00:00Z"),
            categories: ["中文"], mangaId: "cm-1", sourceId: "zh.copymanga"),
        BackupLibraryManga(
            lastOpened: day("2024-09-01T00:00:00Z"), lastUpdated: day("2024-09-01T00:00:00Z"),
            lastRead: nil, dateAdded: day("2024-09-01T00:00:00Z"),
            categories: nil, mangaId: "rk-1", sourceId: "ja.rawkuma"),
        BackupLibraryManga(
            lastOpened: day("2024-10-01T00:00:00Z"), lastUpdated: day("2024-10-01T00:00:00Z"),
            lastRead: nil, dateAdded: day("2024-10-01T00:00:00Z"),
            categories: ["Reading"], mangaId: "g-1", sourceId: "en.gone"),
    ],
    history: [
        BackupHistory(dateRead: day("2025-01-01T12:00:00Z"), sourceId: "en.mangadex",
                      chapterId: "c1", mangaId: "md-1", progress: 20, total: 20, completed: true),
        BackupHistory(dateRead: day("2025-01-02T10:00:00Z"), sourceId: "en.mangadex",
                      chapterId: "c2", mangaId: "md-1", progress: 5, total: 18, completed: false),
        BackupHistory(dateRead: day("2024-12-01T08:00:00Z"), sourceId: "en.mangadex",
                      chapterId: "c9", mangaId: "md-3", progress: nil, total: nil, completed: true),
        BackupHistory(dateRead: day("2024-11-01T08:00:00Z"), sourceId: "en.gone",
                      chapterId: "g-c1", mangaId: "g-1", progress: 3, total: 10, completed: false),
    ],
    manga: [
        BackupManga(id: "md-1", sourceId: "en.mangadex", title: "Frieren", author: "Kanehito Yamada",
                    artist: "Tsukasa Abe", desc: "After the journey.", tags: ["Fantasy", "Adventure"],
                    cover: "https://example.test/md-1.jpg", url: "https://mangadex.org/title/md-1",
                    status: 1, nsfw: 0, viewer: 1),
        BackupManga(id: "md-2", sourceId: "en.mangadex", title: "Dungeon Meshi", author: "Ryoko Kui",
                    artist: "Ryoko Kui", desc: nil, tags: nil, cover: nil, url: nil,
                    status: 2, nsfw: 0, viewer: 1),
        BackupManga(id: "cm-1", sourceId: "zh.copymanga", title: "葬送的芙莉莲", author: nil,
                    artist: nil, desc: nil, tags: ["奇幻"], cover: "https://example.test/cm-1.jpg",
                    url: nil, status: 0, nsfw: 0, viewer: 0),
        BackupManga(id: "rk-1", sourceId: "ja.rawkuma", title: "ダンジョン飯", author: nil,
                    artist: nil, desc: nil, tags: nil, cover: nil, url: nil,
                    status: 2, nsfw: 0, viewer: 0),
        BackupManga(id: "g-1", sourceId: "en.gone", title: "Gone Title", author: nil,
                    artist: nil, desc: nil, tags: nil, cover: nil, url: nil,
                    status: 0, nsfw: 0, viewer: 0),
    ],
    chapters: [
        BackupChapter(sourceId: "en.mangadex", mangaId: "md-1", id: "c1", title: "Departure",
                      scanlator: "Group A", lang: "en", chapter: 1, volume: 1, sourceOrder: 2),
        BackupChapter(sourceId: "en.mangadex", mangaId: "md-1", id: "c2", title: nil,
                      scanlator: nil, lang: "en", chapter: 2, volume: nil, sourceOrder: 1),
        BackupChapter(sourceId: "en.mangadex", mangaId: "md-1", id: "c3", title: "Extra",
                      scanlator: nil, lang: "en", chapter: 2.5, volume: nil, sourceOrder: 0),
    ],
    trackItems: [],
    categories: [
        .title("Reading"),
        .object(CategoryObject(title: "Favorites", sort: 1, group: false)),
        .title("Empty Shelf"),
        .title("中文"),
    ],
    sources: ["en.mangadex", "zh.copymanga", "ja.rawkuma", "en.gone"],
    sourceLists: ["https://lists.example.test/index.min.json"],
    date: day("2025-01-03T00:00:00Z"),
    name: "Aidoku Backup",
    version: "0.7.12"
)

let output = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)

let binary = PropertyListEncoder()
binary.outputFormat = .binary
try binary.encode(backup).write(to: output.appendingPathComponent("aidoku-backup.aib"))

let xml = PropertyListEncoder()
xml.outputFormat = .xml
try xml.encode(backup).write(to: output.appendingPathComponent("aidoku-backup.xml.aib"))

let json = JSONEncoder()
json.dateEncodingStrategy = .secondsSince1970
json.outputFormatting = [.prettyPrinted, .sortedKeys]
try json.encode(backup).write(to: output.appendingPathComponent("aidoku-backup.json.aib"))
