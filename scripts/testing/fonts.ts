// SPDX-License-Identifier: AGPL-3.0-only

// Builders for the tests of the font reader. A test builds the font it reads,
// byte by byte, so no font file is committed for the tests: the names check
// would refuse one that is not on its pinned list.

import { createHash } from "node:crypto";
import { brotliCompressSync, gzipSync } from "node:zlib";

/** One table of a font: its four-letter tag and its bytes. */
export interface Table {
  readonly tag: string;
  readonly data: Uint8Array;
}

/** One record of a name table, with its string already encoded. */
export interface NameRecord {
  readonly platform: number;
  readonly encoding: number;
  readonly language: number;
  readonly nameId: number;
  readonly bytes: Uint8Array;
}

const u16 = (value: number): Buffer => {
  const out = Buffer.alloc(2);
  out.writeUInt16BE(value);
  return out;
};

const u32 = (value: number): Buffer => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value);
  return out;
};

/** A string as UTF-16BE, as the Unicode and Windows platforms store it. */
export function utf16be(text: string): Uint8Array {
  return Buffer.from(text, "utf16le").swap16();
}

/** A string in Mac Roman: ASCII as it is, and the letters this table names at their bytes. */
export function macRoman(text: string): Uint8Array {
  const table: Readonly<Record<string, number>> = { á: 0x87, ö: 0x9a, é: 0x8e, "©": 0xa9 };
  return Uint8Array.from(text, (char) => table[char] ?? char.charCodeAt(0));
}

/** A Windows record (platform 3, encoding 1, US English) of a name id. */
export function windowsName(nameId: number, text: string): NameRecord {
  return { platform: 3, encoding: 1, language: 0x409, nameId, bytes: utf16be(text) };
}

/** A Macintosh record (platform 1, Roman, English) of a name id. */
export function macName(nameId: number, text: string): NameRecord {
  return { platform: 1, encoding: 0, language: 0, nameId, bytes: macRoman(text) };
}

/**
 * A name table. Format 0, or format 1 with language tags when `tags` is given.
 * `extra` is put after the strings, where no record points.
 */
export function nameTable(records: readonly NameRecord[], tags?: readonly string[], extra: Uint8Array = new Uint8Array()): Uint8Array {
  const tagBytes = (tags ?? []).map(utf16be);
  const header = 6 + 12 * records.length + (tags === undefined ? 0 : 2 + 4 * tagBytes.length);
  const parts: Buffer[] = [u16(tags === undefined ? 0 : 1), u16(records.length), u16(header)];
  let offset = 0;
  for (const record of records) {
    parts.push(
      u16(record.platform),
      u16(record.encoding),
      u16(record.language),
      u16(record.nameId),
      u16(record.bytes.length),
      u16(offset),
    );
    offset += record.bytes.length;
  }
  if (tags !== undefined) {
    parts.push(u16(tagBytes.length));
    for (const tag of tagBytes) {
      parts.push(u16(tag.length), u16(offset));
      offset += tag.length;
    }
  }
  return Buffer.concat([...parts, ...records.map((record) => record.bytes), ...tagBytes, extra]);
}

/** A name table whose one record points past the end of its strings. */
export function brokenNameTable(): Uint8Array {
  return Buffer.concat([u16(0), u16(1), u16(18), u16(3), u16(1), u16(0x409), u16(1), u16(40), u16(0), Buffer.from("ab")]);
}

/** Bytes that hold no printable run: what a glyph table might hold. */
export function noise(length: number): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => [0x00, 0x01, 0x8f, 0xff, 0x13][index % 5] ?? 0);
}

/** A run of text between bytes that are not text, as a tool might leave it in a private table. */
export function hidden(text: Uint8Array): Uint8Array {
  return Buffer.concat([noise(7), text, noise(5)]);
}

const pad4 = (length: number): number => (4 - (length % 4)) % 4;

export interface SfntOptions {
  /** The first four bytes: 0x00010000 for TrueType, "OTTO" for CFF outlines, "ttcf" for a collection. */
  readonly version?: number | string;
  /** Bytes put between the table directory and the first table, where no table points. */
  readonly gap?: Uint8Array;
  /** Changes a table record before it is written: its offset and its length. */
  readonly record?: (index: number, offset: number, length: number) => readonly [number, number];
}

/** A TrueType or OpenType font file of these tables, each padded to four bytes. */
export function sfnt(tables: readonly Table[], options: SfntOptions = {}): Uint8Array {
  const version = options.version ?? 0x00010000;
  const gap = options.gap ?? new Uint8Array();
  const head = typeof version === "string" ? Buffer.from(version, "latin1") : u32(version);
  const directory: Buffer[] = [head, u16(tables.length), u16(0), u16(0), u16(0)];
  const body: Buffer[] = [Buffer.from(gap)];
  let offset = 12 + 16 * tables.length + gap.length;
  for (const [index, table] of tables.entries()) {
    const [recordOffset, recordLength] = options.record?.(index, offset, table.data.length) ?? [offset, table.data.length];
    directory.push(Buffer.from(table.tag, "latin1"), u32(0), u32(recordOffset), u32(recordLength));
    body.push(Buffer.from(table.data), Buffer.alloc(pad4(table.data.length)));
    offset += table.data.length + pad4(table.data.length);
  }
  return Buffer.concat([...directory, ...body]);
}

/** The 63 tags that WOFF2 writes by their index (WOFF2, section 5.1). */
const KNOWN_TAGS = [
  "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ",
  "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS",
  "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc",
  "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop",
  "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill",
];

/** A number in WOFF2's UIntBase128: seven bits a byte, the high bit set on all but the last. */
export function base128(value: number): Buffer {
  const bytes = [value & 0x7f];
  for (let rest = Math.floor(value / 128); rest > 0; rest = Math.floor(rest / 128)) {
    bytes.unshift((rest & 0x7f) | 0x80);
  }
  return Buffer.from(bytes);
}

export interface Woff2Options {
  /** The flavor: 0x00010000, "OTTO", or "ttcf" for a collection. */
  readonly flavor?: number | string;
  /** The compressed stream, in place of the brotli stream of the tables. */
  readonly stream?: Uint8Array;
  /** Bytes put after the compressed stream, inside its block, which the header counts. */
  readonly afterStream?: Uint8Array;
  /** The extended metadata, as XML text: brotli-compressed into its block. */
  readonly metadata?: string;
  /** Bytes put after the compressed metadata, inside its block, which the header counts. */
  readonly afterMetadata?: Uint8Array;
  /** The private data block. */
  readonly privateData?: Uint8Array;
  /** The length the header gives, in place of the file's own. */
  readonly length?: number;
  /** A table's length in the directory, in place of its own. */
  readonly tableLength?: (index: number, length: number) => number;
  /**
   * Marks a table as transformed: version 0 for glyf and loca, version 1 for
   * any other. Its data then stands for the transformed data.
   */
  readonly transformed?: readonly string[];
}

/** A WOFF2 font file of these tables, in the order given, with no transform unless asked. */
export function woff2(tables: readonly Table[], options: Woff2Options = {}): Uint8Array {
  const flavor = options.flavor ?? 0x00010000;
  const directory: Buffer[] = [];
  for (const [index, table] of tables.entries()) {
    const known = KNOWN_TAGS.indexOf(table.tag);
    const isGlyf = table.tag === "glyf" || table.tag === "loca";
    const transformed = options.transformed?.includes(table.tag) === true;
    const version = isGlyf ? (transformed ? 0 : 3) : transformed ? 1 : 0;
    const length = options.tableLength?.(index, table.data.length) ?? table.data.length;
    directory.push(Buffer.from([(known === -1 ? 63 : known) | (version << 6)]));
    if (known === -1) {
      directory.push(Buffer.from(table.tag, "latin1"));
    }
    directory.push(base128(transformed ? length * 2 : length));
    if (transformed) {
      directory.push(base128(length));
    }
  }
  const stream = Buffer.concat([
    options.stream ?? brotliCompressSync(Buffer.concat(tables.map((table) => table.data))),
    options.afterStream ?? new Uint8Array(),
  ]);
  const directoryBytes = Buffer.concat(directory);
  const streamEnd = 48 + directoryBytes.length + stream.length;
  const parts: Buffer[] = [directoryBytes, Buffer.from(stream), Buffer.alloc(pad4(streamEnd))];
  let at = streamEnd + pad4(streamEnd);
  let meta = [0, 0, 0];
  if (options.metadata !== undefined) {
    const text = Buffer.from(options.metadata, "utf8");
    const packed = Buffer.concat([brotliCompressSync(text), options.afterMetadata ?? new Uint8Array()]);
    meta = [at, packed.length, text.length];
    parts.push(packed, Buffer.alloc(pad4(packed.length)));
    at += packed.length + pad4(packed.length);
  }
  let priv = [0, 0];
  if (options.privateData !== undefined) {
    priv = [at, options.privateData.length];
    parts.push(Buffer.from(options.privateData));
    at += options.privateData.length;
  }
  const flavorBytes = typeof flavor === "string" ? Buffer.from(flavor, "latin1") : u32(flavor);
  const header = Buffer.concat([
    Buffer.from("wOF2", "latin1"),
    flavorBytes,
    u32(options.length ?? at),
    u16(tables.length),
    u16(0),
    u32(0),
    u32(stream.length),
    u16(1),
    u16(0),
    ...meta.map(u32),
    ...priv.map(u32),
  ]);
  return Buffer.concat([header, ...parts]);
}

/** A gzipped SVG document, as an SVG table may hold one. */
export function gzippedSvg(text: string): Uint8Array {
  return gzipSync(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><text>${text}</text></svg>`, "utf8"));
}

/** The SHA-256 of some bytes, in hex. */
export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** A made-up upstream commit for an entry of the pinned list. */
export const UPSTREAM = "0123456789abcdef0123456789abcdef01234567";

/** A line of the pinned list for a file with these bytes. */
export function pinLine(path: string, bytes: Uint8Array, state: "present" | "awaited" = "present"): string {
  return `${state} ${path} ${String(bytes.length)} ${sha256(bytes)} ${UPSTREAM} https://example.org/fonts/${path}`;
}
