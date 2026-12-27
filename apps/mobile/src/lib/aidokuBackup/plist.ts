import { decodeBase64 } from "@/lib/mobileBase64";

/**
 * A decoded property list value. Dates are kept apart from numbers (a plist
 * `<date>` is seconds since 2001-01-01; here it is milliseconds since 1970)
 * so a reader can tell a timestamp from an integer field.
 */
export type PlistValue =
  | string
  | number
  | boolean
  | null
  | PlistDate
  | Uint8Array
  | PlistValue[]
  | { [key: string]: PlistValue };

export type PlistDate = { readonly plistDate: number };

/** Seconds between 1970-01-01 and Apple's reference date, 2001-01-01. */
const APPLE_EPOCH_OFFSET_SECONDS = 978_307_200;
const BPLIST_MAGIC = "bplist00";
const BPLIST_TRAILER_LENGTH = 32;
/** Nesting deeper than any backup; bounds recursion on a crafted file. */
const MAX_DEPTH = 64;

export class PlistFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlistFormatError";
  }
}

export function isPlistDate(value: unknown): value is PlistDate {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as PlistDate).plistDate === "number"
  );
}

export function isBinaryPlist(bytes: Uint8Array): boolean {
  if (bytes.length < BPLIST_MAGIC.length) return false;
  for (let index = 0; index < BPLIST_MAGIC.length; index += 1) {
    if (bytes[index] !== BPLIST_MAGIC.charCodeAt(index)) return false;
  }
  return true;
}

function appleSecondsToMs(seconds: number): number {
  return (seconds + APPLE_EPOCH_OFFSET_SECONDS) * 1000;
}

/** Big-endian unsigned integer of up to 8 bytes, as a JS number. */
function readUInt(bytes: Uint8Array, offset: number, size: number): number {
  if (offset < 0 || offset + size > bytes.length) {
    throw new PlistFormatError("Property list is truncated.");
  }
  let value = 0;
  for (let index = 0; index < size; index += 1) {
    value = value * 256 + bytes[offset + index]!;
  }
  return value;
}

function decodeUtf16BE(bytes: Uint8Array, offset: number, units: number): string {
  let result = "";
  for (let index = 0; index < units; index += 1) {
    const position = offset + index * 2;
    result += String.fromCharCode((bytes[position]! << 8) | bytes[position + 1]!);
  }
  return result;
}

function decodeAscii(bytes: Uint8Array, offset: number, length: number): string {
  let result = "";
  for (let index = 0; index < length; index += 1) {
    result += String.fromCharCode(bytes[offset + index]!);
  }
  return result;
}

/**
 * Apple's binary property list (`bplist00`), the format `PropertyListEncoder`
 * writes by default. Covers every object type a Codable encoder emits; sets
 * and UIDs (NSKeyedArchiver) are rejected.
 */
function parseBinaryPlist(bytes: Uint8Array): PlistValue {
  if (bytes.length < BPLIST_MAGIC.length + BPLIST_TRAILER_LENGTH) {
    throw new PlistFormatError("Property list is truncated.");
  }
  const trailer = bytes.length - BPLIST_TRAILER_LENGTH;
  const offsetSize = bytes[trailer + 6]!;
  const refSize = bytes[trailer + 7]!;
  const objectCount = readUInt(bytes, trailer + 8, 8);
  const topObject = readUInt(bytes, trailer + 16, 8);
  const offsetTable = readUInt(bytes, trailer + 24, 8);
  if (
    offsetSize < 1 ||
    offsetSize > 8 ||
    refSize < 1 ||
    refSize > 8 ||
    topObject >= objectCount ||
    offsetTable + objectCount * offsetSize > trailer
  ) {
    throw new PlistFormatError("Property list trailer is invalid.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const active = new Set<number>();

  const objectOffset = (ref: number): number => {
    if (ref >= objectCount) throw new PlistFormatError("Object reference is out of range.");
    const offset = readUInt(bytes, offsetTable + ref * offsetSize, offsetSize);
    if (offset < BPLIST_MAGIC.length || offset >= offsetTable) {
      throw new PlistFormatError("Object offset is out of range.");
    }
    return offset;
  };

  // A length nibble of 0xF means the count follows as an int object.
  const readLength = (marker: number, offset: number): { length: number; start: number } => {
    const nibble = marker & 0x0f;
    if (nibble !== 0x0f) return { length: nibble, start: offset + 1 };
    const intMarker = bytes[offset + 1]!;
    if ((intMarker & 0xf0) !== 0x10) throw new PlistFormatError("Object length is invalid.");
    const size = 1 << (intMarker & 0x0f);
    if (size > 8) throw new PlistFormatError("Object length is invalid.");
    return { length: readUInt(bytes, offset + 2, size), start: offset + 2 + size };
  };

  const ensureRange = (start: number, length: number) => {
    if (start + length > offsetTable) throw new PlistFormatError("Property list is truncated.");
  };

  const readObject = (ref: number, depth: number): PlistValue => {
    if (depth > MAX_DEPTH) throw new PlistFormatError("Property list nests too deeply.");
    // A container that references itself would never finish.
    if (active.has(ref)) throw new PlistFormatError("Property list has a cycle.");
    const offset = objectOffset(ref);
    const marker = bytes[offset]!;
    const type = marker & 0xf0;

    switch (type) {
      case 0x00:
        if (marker === 0x08) return false;
        if (marker === 0x09) return true;
        return null;
      case 0x10: {
        const size = 1 << (marker & 0x0f);
        ensureRange(offset + 1, size);
        if (size === 8) {
          const high = view.getInt32(offset + 1);
          const low = view.getUint32(offset + 5);
          return high * 4_294_967_296 + low;
        }
        if (size === 16) {
          // 128-bit ints only carry unsigned 64-bit values; keep the low half.
          return readUInt(bytes, offset + 9, 8);
        }
        return readUInt(bytes, offset + 1, size);
      }
      case 0x20: {
        const size = 1 << (marker & 0x0f);
        ensureRange(offset + 1, size);
        if (size === 4) return view.getFloat32(offset + 1);
        if (size === 8) return view.getFloat64(offset + 1);
        throw new PlistFormatError("Real number size is invalid.");
      }
      case 0x30: {
        if (marker !== 0x33) throw new PlistFormatError("Date marker is invalid.");
        ensureRange(offset + 1, 8);
        return { plistDate: appleSecondsToMs(view.getFloat64(offset + 1)) };
      }
      case 0x40: {
        const { length, start } = readLength(marker, offset);
        ensureRange(start, length);
        return bytes.slice(start, start + length);
      }
      case 0x50: {
        const { length, start } = readLength(marker, offset);
        ensureRange(start, length);
        return decodeAscii(bytes, start, length);
      }
      case 0x60: {
        const { length, start } = readLength(marker, offset);
        ensureRange(start, length * 2);
        return decodeUtf16BE(bytes, start, length);
      }
      case 0x70: {
        // UTF-8 string (bplist 1.5+); not written by Foundation but cheap.
        const { length, start } = readLength(marker, offset);
        ensureRange(start, length);
        return new TextDecoder().decode(bytes.subarray(start, start + length));
      }
      case 0xa0: {
        const { length, start } = readLength(marker, offset);
        ensureRange(start, length * refSize);
        active.add(ref);
        const result: PlistValue[] = [];
        for (let index = 0; index < length; index += 1) {
          result.push(readObject(readUInt(bytes, start + index * refSize, refSize), depth + 1));
        }
        active.delete(ref);
        return result;
      }
      case 0xd0: {
        const { length, start } = readLength(marker, offset);
        ensureRange(start, length * refSize * 2);
        active.add(ref);
        const result: { [key: string]: PlistValue } = {};
        for (let index = 0; index < length; index += 1) {
          const key = readObject(readUInt(bytes, start + index * refSize, refSize), depth + 1);
          if (typeof key !== "string") throw new PlistFormatError("Dictionary key is not a string.");
          result[key] = readObject(
            readUInt(bytes, start + (length + index) * refSize, refSize),
            depth + 1,
          );
        }
        active.delete(ref);
        return result;
      }
      default:
        throw new PlistFormatError("Property list object type is not supported.");
    }
  };

  return readObject(topObject, 0);
}

const XML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeXmlText(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#x")) return String.fromCodePoint(parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return String.fromCodePoint(parseInt(entity.slice(1), 10));
    return XML_ENTITIES[entity] ?? match;
  });
}

type XmlToken =
  | { kind: "open"; name: string }
  | { kind: "close"; name: string }
  | { kind: "empty"; name: string }
  | { kind: "text"; value: string };

function tokenizeXml(source: string): XmlToken[] {
  const tokens: XmlToken[] = [];
  const pattern =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z][\w-]*)[^>]*?(\/?)>|([^<]+)/g;
  for (const match of source.matchAll(pattern)) {
    const [, cdata, slash, name, selfClosing, text] = match;
    if (cdata !== undefined) {
      tokens.push({ kind: "text", value: cdata });
    } else if (name) {
      tokens.push({ kind: slash ? "close" : selfClosing ? "empty" : "open", name });
    } else if (text !== undefined) {
      tokens.push({ kind: "text", value: decodeXmlText(text) });
    }
  }
  return tokens;
}

/** The XML property list format (`plutil -convert xml1`). */
function parseXmlPlist(source: string): PlistValue {
  const tokens = tokenizeXml(source).filter(
    (token) => token.kind !== "text" || token.value.trim().length > 0,
  );
  let position = 0;

  const textUntilClose = (name: string): string => {
    let value = "";
    // Whitespace-only text was dropped above, which an empty <string> keeps.
    while (tokens[position]?.kind === "text") {
      value += (tokens[position] as { value: string }).value;
      position += 1;
    }
    const close = tokens[position];
    if (close?.kind !== "close" || close.name !== name) {
      throw new PlistFormatError(`Expected </${name}>.`);
    }
    position += 1;
    return value;
  };

  const readValue = (depth: number): PlistValue => {
    if (depth > MAX_DEPTH) throw new PlistFormatError("Property list nests too deeply.");
    const token = tokens[position];
    if (!token) throw new PlistFormatError("Property list is truncated.");
    position += 1;
    if (token.kind === "empty") {
      switch (token.name) {
        case "true":
          return true;
        case "false":
          return false;
        case "string":
        case "key":
          return "";
        case "data":
          return new Uint8Array();
        case "array":
          return [];
        case "dict":
          return {};
        default:
          throw new PlistFormatError(`Unexpected <${token.name}/>.`);
      }
    }
    if (token.kind !== "open") throw new PlistFormatError("Unexpected property list content.");
    switch (token.name) {
      case "string":
        return textUntilClose("string");
      case "integer": {
        const value = Number(textUntilClose("integer").trim());
        if (!Number.isFinite(value)) throw new PlistFormatError("Integer is invalid.");
        return value;
      }
      case "real": {
        const value = Number(textUntilClose("real").trim());
        if (Number.isNaN(value)) throw new PlistFormatError("Real number is invalid.");
        return value;
      }
      case "date": {
        const value = Date.parse(textUntilClose("date").trim());
        if (Number.isNaN(value)) throw new PlistFormatError("Date is invalid.");
        return { plistDate: value };
      }
      case "data":
        return decodeBase64(textUntilClose("data").replace(/\s+/g, ""));
      case "true":
        textUntilClose("true");
        return true;
      case "false":
        textUntilClose("false");
        return false;
      case "array": {
        const result: PlistValue[] = [];
        while (!(tokens[position]?.kind === "close" && (tokens[position] as { name: string }).name === "array")) {
          result.push(readValue(depth + 1));
        }
        position += 1;
        return result;
      }
      case "dict": {
        const result: { [key: string]: PlistValue } = {};
        while (!(tokens[position]?.kind === "close" && (tokens[position] as { name: string }).name === "dict")) {
          const key = readValue(depth + 1);
          if (typeof key !== "string") throw new PlistFormatError("Dictionary key is not a string.");
          result[key] = readValue(depth + 1);
        }
        position += 1;
        return result;
      }
      case "key":
        return textUntilClose("key");
      case "plist": {
        const value = readValue(depth + 1);
        const close = tokens[position];
        if (close?.kind !== "close" || close.name !== "plist") {
          throw new PlistFormatError("Expected </plist>.");
        }
        position += 1;
        return value;
      }
      default:
        throw new PlistFormatError(`Unexpected <${token.name}>.`);
    }
  };

  return readValue(0);
}

/** Whether `text` starts like an XML property list (after a BOM/whitespace). */
export function looksLikeXmlPlist(text: string): boolean {
  const head = text.replace(/^\uFEFF/, "").trimStart().slice(0, 512);
  return head.startsWith("<?xml") || head.startsWith("<!DOCTYPE plist") || head.startsWith("<plist");
}

/** Binary or XML property list bytes to a value. Throws `PlistFormatError`. */
export function parsePropertyList(bytes: Uint8Array): PlistValue {
  if (isBinaryPlist(bytes)) return parseBinaryPlist(bytes);
  const text = new TextDecoder().decode(bytes);
  if (looksLikeXmlPlist(text)) return parseXmlPlist(text);
  throw new PlistFormatError("Not a property list.");
}
