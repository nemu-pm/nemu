import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AidokuBackupError, parseAidokuBackup } from "./backup";
import { parsePropertyList, PlistFormatError } from "./plist";

// Written by fixtures/make-aidoku-backup.swift with Foundation's encoders,
// from structs mirroring Aidoku's Backup models.
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, "fixtures", name)));
const utf8 = (text: string) => new TextEncoder().encode(text);

describe("parseAidokuBackup", () => {
  test("reads a binary plist backup as Aidoku writes it", () => {
    const backup = parseAidokuBackup(fixture("aidoku-backup.aib"));

    expect(backup.name).toBe("Aidoku Backup");
    expect(backup.version).toBe("0.7.12");
    expect(backup.date).toBe(Date.parse("2025-01-03T00:00:00Z"));
    expect(backup.sources).toEqual(["en.mangadex", "zh.copymanga", "ja.rawkuma", "en.gone"]);
    expect(backup.sourceLists).toEqual(["https://lists.example.test/index.min.json"]);
    // Bare titles and `{ title, sort, group }` objects, in order.
    expect(backup.categories).toEqual(["Reading", "Favorites", "Empty Shelf", "中文"]);
    expect(backup.library).toHaveLength(5);
    expect(backup.library[0]).toEqual({
      sourceId: "en.mangadex",
      mangaId: "md-1",
      dateAdded: Date.parse("2024-06-01T00:00:00Z"),
      lastRead: Date.parse("2025-01-02T10:00:00Z"),
      categories: ["Reading", "Favorites"],
    });
    expect(backup.library[3]).toMatchObject({ mangaId: "rk-1", lastRead: undefined, categories: [] });
    expect(backup.manga[0]).toEqual({
      sourceId: "en.mangadex",
      id: "md-1",
      title: "Frieren",
      author: "Kanehito Yamada",
      artist: "Tsukasa Abe",
      desc: "After the journey.",
      tags: ["Fantasy", "Adventure"],
      cover: "https://example.test/md-1.jpg",
      url: "https://mangadex.org/title/md-1",
      status: 1,
    });
    // UTF-16 strings in the binary format.
    expect(backup.manga[2]?.title).toBe("葬送的芙莉莲");
    expect(backup.manga[3]?.title).toBe("ダンジョン飯");
    // Swift Float is a 4-byte real.
    expect(backup.chapters.map((chapter) => chapter.chapter)).toEqual([1, 2, 2.5]);
    expect(backup.chapters[0]).toMatchObject({ volume: 1, sourceOrder: 2, scanlator: "Group A", lang: "en" });
    expect(backup.history[0]).toEqual({
      sourceId: "en.mangadex",
      mangaId: "md-1",
      chapterId: "c1",
      dateRead: Date.parse("2025-01-01T12:00:00Z"),
      progress: 20,
      total: 20,
      completed: true,
    });
    expect(backup.history[2]).toMatchObject({ progress: undefined, total: undefined, completed: true });
  });

  test("reads the XML plist and JSON encodings of the same backup identically", () => {
    const binary = parseAidokuBackup(fixture("aidoku-backup.aib"));
    expect(parseAidokuBackup(fixture("aidoku-backup.xml.aib"))).toEqual(binary);
    expect(parseAidokuBackup(fixture("aidoku-backup.json.aib"))).toEqual(binary);
  });

  test("keeps going past entries without their ids and tolerates missing sections", () => {
    const backup = parseAidokuBackup(
      utf8(
        JSON.stringify({
          date: 1_700_000_000,
          library: [{ sourceId: "en.a" }, { sourceId: "en.a", mangaId: "m", dateAdded: "2024-01-01T00:00:00Z" }],
          history: [{ sourceId: "en.a", mangaId: "m", chapterId: "c", dateRead: 1_700_000_000, completed: 1 }],
          sources: [{ id: "en.custom", apiVersion: "0.7", config: "e30=" }, "en.a", "en.a"],
        }),
      ),
    );
    expect(backup.date).toBe(1_700_000_000_000);
    expect(backup.library).toEqual([
      { sourceId: "en.a", mangaId: "m", dateAdded: Date.parse("2024-01-01T00:00:00Z"), lastRead: undefined, categories: [] },
    ]);
    // `completed` must be a real boolean, as Swift decodes it.
    expect(backup.history[0]?.completed).toBe(false);
    expect(backup.sources).toEqual(["en.custom", "en.a"]);
    expect(backup.manga).toEqual([]);
    expect(backup.categories).toEqual([]);
    expect(backup.sourceLists).toEqual([]);
  });

  test("rejects files that are not backups", () => {
    const rejects = (bytes: Uint8Array) => {
      expect(() => parseAidokuBackup(bytes)).toThrow(AidokuBackupError);
    };
    rejects(utf8("PK\u0003\u0004 not a backup"));
    rejects(utf8("[]"));
    rejects(utf8(JSON.stringify({ hello: "world" })));
    rejects(utf8('<?xml version="1.0"?><plist version="1.0"><string>x</string></plist>'));
    // A binary plist cut short.
    rejects(fixture("aidoku-backup.aib").slice(0, 200));
    rejects(new Uint8Array());
  });
});

describe("parsePropertyList", () => {
  test("decodes XML entities, CDATA, empty values and data", () => {
    const value = parsePropertyList(
      utf8(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <!-- a comment -->
  <key>title</key><string>Tom &amp; Jerry &#x1F600; &lt;3</string>
  <key>raw</key><string><![CDATA[<b>bold</b>]]></string>
  <key>empty</key><string></string>
  <key>flags</key><array><true/><false/></array>
  <key>bytes</key><data>AQID</data>
  <key>when</key><date>2001-01-01T00:00:00Z</date>
  <key>count</key><integer>-3</integer>
  <key>none</key><dict/>
</dict>
</plist>`),
    );
    expect(value).toEqual({
      title: "Tom & Jerry 😀 <3",
      raw: "<b>bold</b>",
      empty: "",
      flags: [true, false],
      bytes: new Uint8Array([1, 2, 3]),
      when: { plistDate: 978_307_200_000 },
      count: -3,
      none: {},
    });
  });

  test("rejects a binary plist whose trailer points outside the file", () => {
    const bytes = fixture("aidoku-backup.aib");
    // The top object index (trailer bytes 16-23) past the object count.
    bytes[bytes.length - 9] = 0xff;
    expect(() => parsePropertyList(bytes)).toThrow(PlistFormatError);
  });
});
