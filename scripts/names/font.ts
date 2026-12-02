// SPDX-License-Identifier: AGPL-3.0-only

// Reads a font file for the names check and the fixture guard, which read
// only the font files that scripts/names/font-files.txt pins. It reads a
// TrueType or OpenType file (sfnt) and a WOFF2 file, whose tables it gets
// back from their brotli stream through node:zlib. It gives back:
//
// - strings: each string of the name table, decoded by its platform, and the
//   extended metadata of a WOFF2, an XML text. The checks read these as text.
// - runs: the runs of text in the bytes of every table, and in the bytes no
//   table holds: runs of printable ASCII, and runs of UTF-16 in either byte
//   order. The checks read each run on its own and decode it no further, as
//   they read the printable runs of bytes elsewhere (scan.ts).
//
// It refuses a file it cannot read whole: a font collection, a table that
// points outside the file, a broken WOFF2, a WOFF2 with bytes after the
// brotli data of its tables or of its metadata, where the decoder stops, so
// no reading would reach them, and a font with one of the six tables of
// colour or bitmap glyphs, SVG, sbix, CBDT, CBLC, EBDT and EBLC
// (REFUSED_TABLES), whose SVG documents may be gzipped and whose PNG, JPEG or
// TIFF glyphs are compressed, so a name could hide there from both readings.
//
// It refuses no other table by its tag. Every other table, a private one too,
// and a WOFF2's private data, is read only for its runs of text, so data
// compressed inside one, such as a Graphite Glat table may hold, would pass
// unread. So would a name drawn as a glyph, since glyph outlines are read as
// bytes, as any table is. The pin by SHA-256 of a reviewed upstream file is
// what stands behind both.

import { brotliDecompressSync } from "node:zlib";

/** A text found in a font, and where: "name record 3", "table 5", "outside its tables". */
export interface FontText {
  readonly place: string;
  readonly text: string;
}

export type FontReading =
  | { readonly readable: true; readonly strings: readonly FontText[]; readonly runs: readonly FontText[] }
  | { readonly readable: false; readonly why: string };

/**
 * The tables of colour or bitmap glyphs, which the reader refuses: SVG
 * documents, PNG, JPEG, TIFF and bitmap glyphs, and the tables that place them.
 */
export const REFUSED_TABLES: ReadonlySet<string> = new Set(["SVG ", "sbix", "CBDT", "CBLC", "EBDT", "EBLC"]);

const COLLECTION = "a font collection";
const UNKNOWN = "not a TrueType, OpenType or WOFF2 font";
const OUTSIDE = "a table that points outside the file";
const DUPLICATE = "two tables with the same tag";
const NAME_OUTSIDE = "a name table that points outside itself";
const NAME_FORMAT = "a name table of a format the check does not know";
const HEADER = "a WOFF2 header that does not fit the file";
const DIRECTORY = "a WOFF2 table directory that does not read";
const BROTLI = "a WOFF2 stream that does not decode";
const STREAM_TAIL = "a WOFF2 stream with bytes after its brotli data";
const SIZES = "WOFF2 tables that do not add up to its stream";
const METADATA = "WOFF2 metadata that does not decode";
const METADATA_TAIL = "WOFF2 metadata with bytes after its brotli data";
const refused = (tag: string): string => `a table of colour or bitmap glyphs, ${tag.trim()}`;

/** The most that a WOFF2's tables, or its metadata, may decode to. Each pinned file decodes to under 2 MB. */
const MAX_DECODED = 64 * 1024 * 1024;

/**
 * A run is six characters or more, as the names check reads the printable
 * runs of bytes elsewhere: shorter runs fill glyph data by chance.
 */
const BYTE_RUN = /[\t -~]{6,}/g;
/**
 * In UTF-16: tab, printable ASCII, and the letters of the scripts that the
 * fold reads look-alikes from: Latin-1 and Latin Extended, IPA, Greek,
 * Cyrillic, phonetic and Latin Extended Additional letters, and full-width
 * forms. Random bytes seldom make six such units in a row.
 */
const UTF16_RUN = /[\t\x20-\x7e\u00a0-\u052f\u1d00-\u1eff\uff01-\uff5e]{6,}/g;

const MAC_ROMAN = new TextDecoder("macintosh");

type Range = readonly [number, number];

interface Table {
  readonly tag: string;
  readonly bytes: Uint8Array;
}

/** A font's tables, and what else it holds. */
interface Parsed {
  readonly tables: readonly Table[];
  /** The ranges of the file that the tables, or the WOFF2 blocks, hold. */
  readonly covered: readonly Range[];
  readonly strings: readonly FontText[];
  readonly runs: readonly FontText[];
}

const view = (bytes: Uint8Array): Buffer => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The runs of text in some bytes: printable ASCII, and UTF-16 in either byte order, from either byte. */
export function textRuns(bytes: Uint8Array): string[] {
  const buffer = view(bytes);
  const runs = [...(buffer.toString("latin1").match(BYTE_RUN) ?? [])];
  for (const start of [0, 1]) {
    const even = buffer.subarray(start, buffer.length - ((buffer.length - start) % 2));
    runs.push(
      ...(even.toString("utf16le").match(UTF16_RUN) ?? []),
      ...(Buffer.from(even).swap16().toString("utf16le").match(UTF16_RUN) ?? []),
    );
  }
  return runs;
}

/** The parts of [0, length) that no range covers. */
function gaps(length: number, covered: readonly Range[]): Range[] {
  const out: Range[] = [];
  let at = 0;
  for (const [start, end] of [...covered].sort((a, b) => a[0] - b[0])) {
    if (start > at) {
      out.push([at, start]);
    }
    at = Math.max(at, end);
  }
  if (at < length) {
    out.push([at, length]);
  }
  return out;
}

/** The runs of the bytes that no range covers, at one place. */
function runsOutside(bytes: Uint8Array, covered: readonly Range[], place: string): FontText[] {
  return gaps(bytes.length, covered).flatMap(([start, end]) => textRuns(bytes.subarray(start, end)).map((text) => ({ place, text })));
}

/** UTF-16BE, as the Unicode and Windows platforms store a name. An odd last byte is dropped. */
function utf16be(bytes: Uint8Array): string {
  return Buffer.from(bytes.subarray(0, bytes.length - (bytes.length % 2))).swap16().toString("utf16le");
}

/** The readings of a name string, by its platform; an unknown platform both ways. */
function nameReadings(platform: number, encoding: number, bytes: Uint8Array): string[] {
  switch (platform) {
    case 0:
    case 3:
      return [utf16be(bytes)];
    case 1:
      return [MAC_ROMAN.decode(bytes)];
    case 2:
      return [encoding === 1 ? utf16be(bytes) : view(bytes).toString("latin1")];
    default:
      return [utf16be(bytes), view(bytes).toString("latin1")];
  }
}

/** The strings of a name table, and the ranges of the table that they fill. */
function readNames(table: Uint8Array): { readonly strings: FontText[]; readonly covered: Range[] } | string {
  const data = view(table);
  if (data.length < 6) {
    return NAME_OUTSIDE;
  }
  const format = data.readUInt16BE(0);
  const count = data.readUInt16BE(2);
  const storage = data.readUInt16BE(4);
  if (format > 1) {
    return NAME_FORMAT;
  }
  const recordsEnd = 6 + 12 * count;
  if (recordsEnd + (format === 1 ? 2 : 0) > data.length) {
    return NAME_OUTSIDE;
  }
  const strings: FontText[] = [];
  const covered: Range[] = [];
  /** One string, or undefined when it lies outside the table. */
  const string = (length: number, offset: number): Uint8Array | undefined => {
    const start = storage + offset;
    if (start + length > data.length) {
      return undefined;
    }
    covered.push([start, start + length]);
    return data.subarray(start, start + length);
  };
  for (let index = 0; index < count; index += 1) {
    const at = 6 + 12 * index;
    const bytes = string(data.readUInt16BE(at + 8), data.readUInt16BE(at + 10));
    if (bytes === undefined) {
      return NAME_OUTSIDE;
    }
    for (const text of nameReadings(data.readUInt16BE(at), data.readUInt16BE(at + 2), bytes)) {
      strings.push({ place: `name record ${String(index + 1)}`, text });
    }
  }
  if (format === 1) {
    const tags = data.readUInt16BE(recordsEnd);
    if (recordsEnd + 2 + 4 * tags > data.length) {
      return NAME_OUTSIDE;
    }
    for (let index = 0; index < tags; index += 1) {
      const at = recordsEnd + 2 + 4 * index;
      const bytes = string(data.readUInt16BE(at), data.readUInt16BE(at + 2));
      if (bytes === undefined) {
        return NAME_OUTSIDE;
      }
      strings.push({ place: `name language tag ${String(index + 1)}`, text: utf16be(bytes) });
    }
  }
  return { strings, covered };
}

/** A TrueType or OpenType file: its table directory, each table by its offset and length. */
function readSfnt(bytes: Uint8Array): Parsed | string {
  const data = view(bytes);
  const count = data.length < 12 ? 0 : data.readUInt16BE(4);
  if (data.length < 12 || 12 + 16 * count > data.length) {
    return OUTSIDE;
  }
  const tables: Table[] = [];
  const covered: Range[] = [];
  for (let index = 0; index < count; index += 1) {
    const at = 12 + 16 * index;
    const offset = data.readUInt32BE(at + 8);
    const length = data.readUInt32BE(at + 12);
    if (offset + length > data.length) {
      return OUTSIDE;
    }
    tables.push({ tag: data.toString("latin1", at, at + 4), bytes: data.subarray(offset, offset + length) });
    covered.push([offset, offset + length]);
  }
  return { tables, covered, strings: [], runs: [] };
}

/** The 63 tags that a WOFF2 table directory gives by their index (WOFF2, section 5.1). */
const WOFF2_TAGS = [
  "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ",
  "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS",
  "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc",
  "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop",
  "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill",
];

/** Reads a WOFF2 table directory, a field at a time; each read throws once it runs past the end. */
class Cursor {
  at = 48;
  private readonly data: Buffer;

  constructor(data: Buffer) {
    this.data = data;
  }

  byte(): number {
    const value = this.data[this.at];
    if (value === undefined) {
      throw new RangeError(DIRECTORY);
    }
    this.at += 1;
    return value;
  }

  tag(): string {
    if (this.at + 4 > this.data.length) {
      throw new RangeError(DIRECTORY);
    }
    this.at += 4;
    return this.data.toString("latin1", this.at - 4, this.at);
  }

  /** A UIntBase128: at most five bytes, no leading zero byte, no more than 32 bits. */
  base128(): number {
    let value = 0;
    for (let index = 0; index < 5; index += 1) {
      const byte = this.byte();
      if ((index === 0 && byte === 0x80) || value >= 2 ** 25) {
        throw new RangeError(DIRECTORY);
      }
      value = value * 128 + (byte & 0x7f);
      if ((byte & 0x80) === 0) {
        return value;
      }
    }
    throw new RangeError(DIRECTORY);
  }
}

/** A block of a WOFF2 file at an offset and a length, or undefined when it lies outside the file. */
function block(data: Buffer, offset: number, length: number): Range | undefined {
  return length === 0 ? [offset, offset] : offset + length <= data.length ? [offset, offset + length] : undefined;
}

/** What brotliDecompressSync gives with `info: true`, which its type does not say. */
interface Decoded {
  readonly buffer: Buffer;
  /** The decoder, which counts the bytes it read up to the end of the brotli data. */
  readonly engine: { readonly bytesWritten: number };
}

/**
 * Decodes a brotli stream to exactly `length` bytes: undefined when it does
 * not decode, or says it decodes to more than MAX_DECODED, or decodes to more
 * than `length`; "tail" when bytes follow the end of its brotli data, which
 * the decoder stops at and leaves unread; "short" when it decodes to less.
 */
function brotli(bytes: Uint8Array, length: number): Buffer | "tail" | "short" | undefined {
  if (length > MAX_DECODED) {
    return undefined;
  }
  let decoded: Decoded;
  try {
    decoded = brotliDecompressSync(bytes, { info: true, maxOutputLength: Math.max(length, 1) }) as unknown as Decoded;
  } catch {
    return undefined;
  }
  if (decoded.engine.bytesWritten !== bytes.length) {
    return "tail";
  }
  return decoded.buffer.length === length ? decoded.buffer : "short";
}

/**
 * A WOFF2 file (WOFF2, section 5). Its tables are one brotli stream, in the
 * order of the table directory. A transformed glyf, loca or hmtx table is read
 * as the bytes the stream holds for it: its outlines are not put back, since
 * no text needs them.
 */
function readWoff2(bytes: Uint8Array): Parsed | string {
  const data = view(bytes);
  if (data.length < 48 || data.readUInt32BE(8) !== data.length) {
    return HEADER;
  }
  if (data.toString("latin1", 4, 8) === "ttcf") {
    return COLLECTION;
  }
  const directory: { tag: string; length: number }[] = [];
  const cursor = new Cursor(data);
  try {
    for (let count = data.readUInt16BE(12); count > 0; count -= 1) {
      const flags = cursor.byte();
      const index = flags & 0x3f;
      const tag = index === 63 ? cursor.tag() : (WOFF2_TAGS[index] ?? "");
      const version = flags >> 6;
      const original = cursor.base128();
      const transformed = tag === "glyf" || tag === "loca" ? version !== 3 : version !== 0;
      directory.push({ tag, length: transformed ? cursor.base128() : original });
    }
  } catch {
    return DIRECTORY;
  }
  const stream = block(data, cursor.at, data.readUInt32BE(20));
  const meta = block(data, data.readUInt32BE(28), data.readUInt32BE(32));
  const priv = block(data, data.readUInt32BE(40), data.readUInt32BE(44));
  if (stream === undefined || meta === undefined || priv === undefined) {
    return HEADER;
  }
  const total = directory.reduce((sum, table) => sum + table.length, 0);
  const decoded = brotli(data.subarray(...stream), total);
  if (decoded === undefined) {
    return BROTLI;
  }
  if (decoded === "tail") {
    return STREAM_TAIL;
  }
  if (decoded === "short") {
    return SIZES;
  }
  const tables: Table[] = [];
  let at = 0;
  for (const { tag, length } of directory) {
    tables.push({ tag, bytes: decoded.subarray(at, at + length) });
    at += length;
  }
  const strings: FontText[] = [];
  if (meta[1] > meta[0]) {
    const text = brotli(data.subarray(...meta), data.readUInt32BE(36));
    if (text === "tail") {
      return METADATA_TAIL;
    }
    if (typeof text !== "object") {
      return METADATA;
    }
    strings.push({ place: "WOFF2 metadata", text: text.toString("utf8") });
  }
  const runs = textRuns(data.subarray(...priv)).map((text) => ({ place: "WOFF2 private data", text }));
  return { tables, covered: [stream, meta, priv], strings, runs };
}

/**
 * Reads a font file: its strings and its runs of text, each with its place,
 * or why it cannot be read. The place names a table by its number in the
 * table directory, never by its tag, which is four bytes of the file.
 */
export function readFont(bytes: Uint8Array): FontReading {
  const data = view(bytes);
  const magic = data.toString("latin1", 0, 4);
  let parsed: Parsed | string;
  if (magic === "wOF2") {
    parsed = readWoff2(bytes);
  } else if (magic === "ttcf") {
    parsed = COLLECTION;
  } else if (magic === "OTTO" || (data.length >= 4 && data.readUInt32BE(0) === 0x00010000)) {
    parsed = readSfnt(bytes);
  } else {
    parsed = UNKNOWN;
  }
  if (typeof parsed === "string") {
    return { readable: false, why: parsed };
  }
  const tags = new Set<string>();
  for (const { tag } of parsed.tables) {
    if (REFUSED_TABLES.has(tag)) {
      return { readable: false, why: refused(tag) };
    }
    if (tags.has(tag)) {
      return { readable: false, why: DUPLICATE };
    }
    tags.add(tag);
  }
  const strings = [...parsed.strings];
  const runs = [...parsed.runs];
  for (const [index, table] of parsed.tables.entries()) {
    const place = `table ${String(index + 1)}`;
    if (table.tag === "name") {
      const names = readNames(table.bytes);
      if (typeof names === "string") {
        return { readable: false, why: names };
      }
      strings.push(...names.strings);
      runs.push(...runsOutside(table.bytes, names.covered, place));
    } else {
      runs.push(...textRuns(table.bytes).map((text) => ({ place, text })));
    }
  }
  runs.push(...runsOutside(bytes, parsed.covered, "outside its tables"));
  return { readable: true, strings, runs };
}
