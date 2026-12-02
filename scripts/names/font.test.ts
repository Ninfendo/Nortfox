// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import {
  brokenNameTable,
  gzippedSvg,
  hidden,
  macName,
  nameTable,
  noise,
  pinLine,
  sfnt,
  utf16be,
  windowsName,
  woff2,
  type NameRecord,
  type Table,
} from "../testing/fonts.ts";
import { FAKE_WORDS } from "../testing/repo.ts";
import { report } from "./check.ts";
import { parseFontPins } from "./font-files.ts";
import { readFont, REFUSED_TABLES, textRuns } from "./font.ts";
import { fold } from "./fold.ts";
import { scanFile, type Finding } from "./scan.ts";

const words = FAKE_WORDS.map(fold);

/** Where the tests put a TrueType font, and a WOFF2 font. */
const TTF = "packages/ui/fonts/t/T.ttf";
const WOFF2 = "fonts/T.woff2";

/** A glyph table without text. */
const GLYF: Table = { tag: "glyf", data: noise(40) };
/** A name table that holds no name. */
const NAME: Table = { tag: "name", data: nameTable([windowsName(1, "Testsans"), macName(1, "Testsans")]) };
/** The tables of a clean font. */
const CLEAN: readonly Table[] = [GLYF, NAME];

/** A name table of these records. */
const names = (...records: NameRecord[]): Table => ({ tag: "name", data: nameTable(records) });
/** A table of some bytes that hold this text between bytes that are not text. */
const holding = (tag: string, text: Uint8Array): Table => ({ tag, data: hidden(text) });
/** A font that holds one more table. */
const withTable = (table: Table): Uint8Array => sfnt([...CLEAN, table]);

/** Reads a font file at a path that the pinned list holds, as the names check reads it. */
function check(bytes: Uint8Array, path = TTF): Finding[] {
  const pins = parseFontPins(pinLine(path, bytes)).pins;
  return scanFile({ path, alias: "changed file 3", bytes, honouredFolder: undefined }, words, pins);
}

/** A name found at a place in the font. */
const at = (place: string, path = TTF): Finding => ({ place: `${path} (${place})`, reason: "name" });

describe("a pinned font", () => {
  it("passes when it holds no name", () => {
    expect(check(sfnt(CLEAN))).toEqual([]);
    expect(check(sfnt(CLEAN, { version: "OTTO" }), "fonts/T.otf")).toEqual([]);
    expect(check(woff2(CLEAN), WOFF2)).toEqual([]);
  });

  it("is searched in its name table, in a Windows record in UTF-16BE", () => {
    const font = sfnt([GLYF, names(windowsName(1, "Testsans"), windowsName(0, "Copyright 2026 the Zarquon project"))]);
    expect(check(font)).toEqual([at("name record 2")]);
  });

  it("is searched in its name table, in a Macintosh record in Mac Roman", () => {
    expect(check(sfnt([GLYF, names(macName(9, "Designed by Zárquon"))]))).toEqual([at("name record 1")]);
  });

  it("is searched in a Unicode record, in a language tag, and where no record points in the name table", () => {
    const unicode = { platform: 0, encoding: 3, language: 0, nameId: 4, bytes: utf16be("Blirvex Sans") };
    expect(check(sfnt([names(unicode)]))).toEqual([at("name record 1")]);
    const tagged = { tag: "name", data: nameTable([windowsName(1, "Testsans")], ["en-zarquon"]) };
    expect(check(sfnt([tagged]))).toEqual([at("name language tag 1")]);
    const extra = { tag: "name", data: nameTable([windowsName(1, "Testsans")], undefined, hidden(utf16be("left zarquon here"))) };
    expect(check(sfnt([extra]))).toEqual([at("table 1")]);
  });

  it("reads a record of the ISO platform as UTF-16BE in its encoding 1, else as Latin-1", () => {
    const iso = (encoding: number, bytes: Uint8Array): NameRecord => ({ platform: 2, encoding, language: 0, nameId: 1, bytes });
    expect(check(sfnt([names(iso(1, utf16be("Zarquon")))]))).toEqual([at("name record 1")]);
    expect(check(sfnt([names(iso(0, Buffer.from("Zarquon", "latin1")))]))).toEqual([at("name record 1")]);
  });

  it("reads tables that share bytes", () => {
    // A third table that points into the first, which starts after the header and three records.
    const tables = [...CLEAN, { tag: "zzzz", data: noise(8) }];
    const shared = sfnt(tables, { record: (index, offset, length) => (index === 2 ? [12 + 16 * 3, 4] : [offset, length]) });
    expect(check(shared)).toEqual([]);
    expect(check(sfnt(tables, { record: (index, offset, length) => (index === 2 ? [12 + 16 * 3, 0] : [offset, length]) }))).toEqual([]);
  });

  it("reads a record of an unknown platform both as UTF-16BE and as Latin-1", () => {
    const record = (bytes: Uint8Array): NameRecord => ({ platform: 7, encoding: 0, language: 0, nameId: 1, bytes });
    expect(check(sfnt([names(record(utf16be("Zarquon")))]))).toEqual([at("name record 1")]);
    expect(check(sfnt([names(record(Buffer.from("Zarquon", "latin1")))]))).toEqual([at("name record 1")]);
  });

  it.each([
    ["a UTF-16BE run", hidden(utf16be("made with Zarquon tools"))],
    ["a UTF-16LE run", hidden(Buffer.from("made with Zarquon tools", "utf16le"))],
    ["a UTF-16BE run that starts at an even byte", Buffer.concat([Buffer.from([0x01]), hidden(utf16be("made with Zarquon"))])],
    ["a UTF-16BE run with look-alike letters", hidden(utf16be("made with zаrquоn"))],
    ["a printable run", hidden(Buffer.from("built by blirvex 2.0", "latin1"))],
  ])("is searched in %s in a private table", (_case, data) => {
    expect(check(withTable({ tag: "zzzz", data }))).toEqual([at("table 3")]);
  });

  it("is searched in a printable run in a table of the standard too", () => {
    expect(check(withTable(holding("CFF ", Buffer.from("Notice: Zarquon Fonts"))))).toEqual([at("table 3")]);
  });

  it("is searched where no table points, between the table directory and the first table", () => {
    expect(check(sfnt(CLEAN, { gap: hidden(Buffer.from("a zarquon gap")) }))).toEqual([at("outside its tables")]);
  });

  it("is searched inside a WOFF2: its name table, its other tables, its metadata and its private data", () => {
    const metadata = '<metadata version="1.0"><vendor name="Zarquon"/></metadata>';
    expect(check(woff2([GLYF, names(windowsName(0, "(c) Zarquon"))]), WOFF2)).toEqual([at("name record 1", WOFF2)]);
    expect(check(woff2([...CLEAN, holding("STAT", Buffer.from("by blirvex tools"))]), WOFF2)).toEqual([at("table 3", WOFF2)]);
    expect(check(woff2(CLEAN, { metadata }), WOFF2)).toEqual([at("WOFF2 metadata", WOFF2)]);
    const privateData = hidden(Buffer.from("private zarquon notes"));
    expect(check(woff2(CLEAN, { privateData }), WOFF2)).toEqual([at("WOFF2 private data", WOFF2)]);
  });

  it("is read in a WOFF2 whose glyf and loca tables are transformed, by the bytes it holds", () => {
    const tables = [holding("glyf", Buffer.from("zarquon outlines")), { tag: "loca", data: new Uint8Array() }, NAME];
    expect(check(woff2(tables, { transformed: ["glyf", "loca"] }), WOFF2)).toEqual([at("table 1", WOFF2)]);
    expect(check(woff2([...CLEAN, { tag: "hmtx", data: noise(8) }], { transformed: ["hmtx"] }), WOFF2)).toEqual([]);
  });

  it("gives each place once, however many readings find the name there", () => {
    const twice = Buffer.concat([hidden(Buffer.from("zarquon one")), hidden(utf16be("zarquon two"))]);
    expect(check(withTable({ tag: "zzzz", data: twice }))).toEqual([at("table 3")]);
  });

  it("gives the place only, never what it found", () => {
    const font = sfnt([names(windowsName(0, "zarquon")), holding("zzzz", Buffer.from("blirvex blirvex"))]);
    const lines = report(check(font), { files: 1, fields: 0 });
    expect(lines).toEqual([
      `names: ${TTF} (name record 1) holds a protected name.`,
      `names: ${TTF} (table 2) holds a protected name.`,
      "names: checked 1 files and 0 texts; 2 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
    expect(lines.join("\n").toLowerCase()).not.toMatch(/zarq|blirv|zzzz/);
  });
});

describe("a pinned font that the check cannot read", () => {
  const unreadable = (bytes: Uint8Array, why: string, path = TTF): void => {
    expect(check(bytes, path)).toEqual([{ place: `${path} (${why})`, reason: "font" }]);
  };
  const refused = (tag: string): string => `a table of colour or bitmap glyphs, ${tag}`;
  /** The tables that the plan refuses, written out here so that a tag dropped from the code fails its own case. */
  const REFUSED = ["SVG ", "sbix", "CBDT", "CBLC", "EBDT", "EBLC"];

  it.each(REFUSED)("refuses a font with a %j table, as a TrueType file and inside a WOFF2", (tag) => {
    unreadable(withTable({ tag, data: noise(12) }), refused(tag.trim()));
    unreadable(woff2([...CLEAN, { tag, data: noise(12) }]), refused(tag.trim()), WOFF2);
  });

  it("refuses those six tables, and no other by its tag", () => {
    expect(new Set(REFUSED_TABLES)).toEqual(new Set(REFUSED));
  });

  it("refuses an SVG table, so a word in a gzipped SVG document cannot pass", () => {
    unreadable(withTable({ tag: "SVG ", data: gzippedSvg("zarquon") }), refused("SVG"));
  });

  it("refuses a CBDT or sbix table, so a word in a PNG glyph cannot pass", () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), gzippedSvg("zarquon")]);
    unreadable(withTable({ tag: "CBDT", data: png }), refused("CBDT"));
    unreadable(withTable({ tag: "sbix", data: png }), refused("sbix"));
  });

  it("refuses a refused table inside a WOFF2 too", () => {
    unreadable(woff2([...CLEAN, { tag: "SVG ", data: gzippedSvg("zarquon") }]), refused("SVG"), WOFF2);
  });

  it("refuses a font collection, as a file and as the flavor of a WOFF2", () => {
    unreadable(sfnt(CLEAN, { version: "ttcf" }), "a font collection");
    unreadable(woff2(CLEAN, { flavor: "ttcf" }), "a font collection", WOFF2);
  });

  it("refuses a file that is no TrueType, OpenType or WOFF2 font: a WOFF 1 file, text, two bytes", () => {
    const why = "not a TrueType, OpenType or WOFF2 font";
    unreadable(Buffer.concat([Buffer.from("wOFF", "latin1"), noise(60)]), why, WOFF2);
    unreadable(Buffer.from("plain text, not a font"), why);
    unreadable(new Uint8Array([0x00, 0x01]), why);
  });

  it("refuses a table that points outside the file", () => {
    const why = "a table that points outside the file";
    unreadable(sfnt(CLEAN, { record: (index, offset, length) => [offset, index === 1 ? length + 400 : length] }), why);
    unreadable(sfnt(CLEAN, { record: (index, offset, length) => [index === 0 ? 0xfffffff0 : offset, length] }), why);
    unreadable(sfnt(CLEAN).subarray(0, 20), why);
    unreadable(Buffer.from("OTTO\x00\x01", "latin1"), why, "fonts/T.otf");
  });

  it("refuses two tables with the same tag", () => {
    unreadable(sfnt([...CLEAN, NAME]), "two tables with the same tag");
    unreadable(woff2([...CLEAN, NAME]), "two tables with the same tag", WOFF2);
  });

  it("refuses a name table that points outside itself, or of a format it does not know", () => {
    const table = (data: Uint8Array): Uint8Array => sfnt([{ tag: "name", data }]);
    const outside = "a name table that points outside itself";
    unreadable(table(brokenNameTable()), outside);
    unreadable(table(new Uint8Array([0, 0, 0])), outside);
    unreadable(table(Uint8Array.from([0, 0, 0, 40, 0, 6])), outside);
    unreadable(table(Uint8Array.from([0, 1, 0, 0, 0, 6])), outside);
    // Format 1: more language tags than the table holds, and a tag whose string lies past its end.
    unreadable(table(Uint8Array.from([0, 1, 0, 0, 0, 8, 0, 5])), outside);
    unreadable(table(Uint8Array.from([0, 1, 0, 0, 0, 12, 0, 1, 0, 40, 0, 0])), outside);
    unreadable(table(Uint8Array.from([0, 2, 0, 0, 0, 6])), "a name table of a format the check does not know");
  });

  it("refuses a WOFF2 whose brotli stream does not decode", () => {
    unreadable(woff2(CLEAN, { stream: Buffer.from("not a brotli stream at all") }), "a WOFF2 stream that does not decode", WOFF2);
  });

  it.each([
    ["a text", Buffer.from("trailing zarquon notes")],
    ["one byte", new Uint8Array(1)],
  ])("refuses a WOFF2 with %s after the brotli data of its tables or of its metadata", (_case, after) => {
    // A decoder stops at the end of the brotli data, so the bytes after it would be read by neither reading.
    unreadable(woff2(CLEAN, { afterStream: after }), "a WOFF2 stream with bytes after its brotli data", WOFF2);
    const metadata = woff2(CLEAN, { metadata: "<metadata/>", afterMetadata: after });
    unreadable(metadata, "WOFF2 metadata with bytes after its brotli data", WOFF2);
  });

  it("refuses a WOFF2 whose tables do not add up to its stream", () => {
    // Tables longer than the stream: it decodes to too little. Shorter: it decodes past them, which is refused.
    const longer = woff2(CLEAN, { tableLength: (index, length) => (index === 0 ? length + 1 : length) });
    unreadable(longer, "WOFF2 tables that do not add up to its stream", WOFF2);
    const shorter = woff2(CLEAN, { tableLength: (index, length) => (index === 0 ? length - 1 : length) });
    unreadable(shorter, "a WOFF2 stream that does not decode", WOFF2);
  });

  it("refuses a WOFF2 that says it decodes to more than 64 MB, before it decodes anything", () => {
    const huge = woff2(CLEAN, { tableLength: (index, length) => (index === 0 ? 64 * 1024 * 1024 : length) });
    unreadable(huge, "a WOFF2 stream that does not decode", WOFF2);
    const metadata = Buffer.from(woff2(CLEAN, { metadata: "<metadata/>" }));
    metadata.writeUInt32BE(64 * 1024 * 1024 + 1, 36);
    unreadable(metadata, "WOFF2 metadata that does not decode", WOFF2);
  });

  it("refuses a WOFF2 whose header gives another length, or whose blocks lie outside it", () => {
    const why = "a WOFF2 header that does not fit the file";
    const font = woff2(CLEAN);
    unreadable(woff2(CLEAN, { length: font.length + 4 }), why, WOFF2);
    unreadable(font.subarray(0, 40), why, WOFF2);
    const cut = Buffer.from(font);
    // The length of the compressed stream.
    cut.writeUInt32BE(cut.length * 2, 20);
    unreadable(cut, why, WOFF2);
  });

  it("refuses a WOFF2 whose table directory does not read", () => {
    const font = Buffer.from(woff2(CLEAN));
    // The first table's length: a UIntBase128 may not start with 0x80.
    font[49] = 0x80;
    unreadable(font, "a WOFF2 table directory that does not read", WOFF2);
    const long = Buffer.from(woff2(CLEAN));
    long.writeUInt16BE(400, 12);
    unreadable(long, "a WOFF2 table directory that does not read", WOFF2);
  });

  it.each([
    ["no entry at all", []],
    ["a tag cut short", [0x3f, 0x7a, 0x7a]],
    ["a length of more than five bytes", [0x00, 0x81, 0x81, 0x81, 0x81, 0x81]],
    ["a length of more than 32 bits", [0x00, 0x90, 0x80, 0x80, 0x80, 0x00]],
  ])("refuses a WOFF2 table directory with %s", (_case, entry) => {
    // A header that says one table, and the file's own length, then the entry.
    const header = Buffer.alloc(48);
    header.write("wOF2", 0, "latin1");
    header.writeUInt32BE(0x00010000, 4);
    header.writeUInt32BE(48 + entry.length, 8);
    header.writeUInt16BE(1, 12);
    unreadable(Buffer.concat([header, Buffer.from(entry)]), "a WOFF2 table directory that does not read", WOFF2);
  });

  it("refuses WOFF2 metadata that does not decode", () => {
    const font = Buffer.from(woff2(CLEAN, { metadata: "<metadata/>" }));
    // The length the metadata decodes to.
    font.writeUInt32BE(5, 36);
    unreadable(font, "WOFF2 metadata that does not decode", WOFF2);
  });
});

describe("readFont", () => {
  it("gives the strings of the name table as text and the runs of every table", () => {
    expect(readFont(sfnt([names(windowsName(1, "Testsans")), holding("zzzz", Buffer.from("a run of text"))]))).toEqual({
      readable: true,
      strings: [{ place: "name record 1", text: "Testsans" }],
      runs: [{ place: "table 2", text: "a run of text" }],
    });
  });
});

describe("textRuns", () => {
  it("finds runs of six or more characters, in single bytes and in UTF-16 both ways", () => {
    const parts = [Buffer.from("abcdef"), Buffer.from("abcde"), utf16be("ghijkl"), Buffer.from("mnopqr", "utf16le")];
    const runs = textRuns(Buffer.concat(parts.flatMap((part) => [noise(3), part])));
    expect(runs).toEqual(expect.arrayContaining(["abcdef", "ghijkl", "mnopqr"]));
    expect(runs).not.toContain("abcde");
  });
});
