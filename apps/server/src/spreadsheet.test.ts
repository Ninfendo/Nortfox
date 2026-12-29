// SPDX-License-Identifier: AGPL-3.0-only

// The reader of a spreadsheet: what it gives of a good file, and each file
// that it refuses, in words that name the place and no text of the file. The
// files are made here (../test/spreadsheet.ts).

import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  SHARED_STRINGS,
  SHEET,
  WORKBOOK,
  WORKBOOK_RELATIONS,
  entriesOf,
  partsOf,
  relationsXml,
  sheetXml,
  spreadsheetOf,
  stringsXml,
  workbookXml,
  zipOf,
  type Row,
  type ZipEntry,
} from "../test/spreadsheet.ts";
import { ChartFileRefusal, MOST_FILE_BYTES } from "./chart-file.ts";
import { MOST_ROWS, MOST_UNPACKED_BYTES, isZip, readSpreadsheet } from "./spreadsheet.ts";

const ROWS: readonly Row[] = [
  { row: 1, cells: { A: "Påhittad kontoplan" } },
  { row: 3, cells: { A: 10, B: "Hyllor" } },
  { row: 4, cells: { A: "1111", B: "Verktyg i boden", C: 1112, D: "Verktyg & hyllor <i> boden" } },
  { row: 5, cells: {} },
];

/** What a file gives, as the rows that the writer took. */
function read(file: Buffer): Row[] {
  return readSpreadsheet(file).map(({ number, cells }) => ({ row: number, cells: Object.fromEntries(cells) }));
}

/** What has a file refused. */
function refusal(file: Buffer): string {
  try {
    readSpreadsheet(file);
  } catch (error) {
    if (error instanceof ChartFileRefusal) {
      return error.message;
    }
    throw error;
  }
  return "taken";
}

/** What has the good file refused, once the part of it is another. */
function withPart(name: string, data: string | undefined): string {
  return refusal(spreadsheetOf(ROWS, { [name]: data }));
}

/** What has a file refused whose one sheet holds these rows. */
function withRows(rows: string): string {
  return withPart(SHEET, sheetXml(rows));
}

/** The good file with one of its entries changed, and packed again. */
function withEntry(name: string, change: Partial<ZipEntry>): Buffer {
  return zipOf(entriesOf(partsOf(ROWS)).map((entry) => (entry.name === name ? { ...entry, ...change } : entry)));
}

const DAMAGED = "The spreadsheet is damaged: ";

describe("a spreadsheet", () => {
  it("gives each row by its number, with the texts and the numbers of its cells", () => {
    expect(read(spreadsheetOf(ROWS))).toEqual(ROWS);
  });

  it("is the same with its texts in the sheet, with its texts in runs, and with nothing packed", () => {
    expect(read(spreadsheetOf(ROWS, {}, { inline: true }))).toEqual(ROWS);
    expect(read(spreadsheetOf(ROWS, {}, { runs: true }))).toEqual(ROWS);
    expect(read(spreadsheetOf(ROWS, {}, { inline: true, runs: true }))).toEqual(ROWS);
    expect(read(zipOf(entriesOf(partsOf(ROWS)).map((entry) => ({ ...entry, stored: true }))))).toEqual(ROWS);
  });

  it("gives a number as a number and a text as a text, also one of digits", () => {
    const sheet = '<row r="1"><c r="A1"><v>1910</v></c><c r="B1" t="n"><v>1.91E3</v></c><c r="C1"><v>-0.5</v></c><c r="D1" t="inlineStr"><is><t>1910</t></is></c></row>';
    expect(read(spreadsheetOf([], { [SHEET]: sheetXml(sheet) }))).toEqual([{ row: 1, cells: { A: 1910, B: 1910, C: -0.5, D: "1910" } }]);
  });

  it("leaves out a cell with no value, and keeps the empty text", () => {
    const sheet = '<row r="2"><c r="A2" s="4"/><c r="B2" t="s"></c><c r="C2" t="b"/><c r="AB2" t="inlineStr"><is><t></t></is></c></row>';
    expect(read(spreadsheetOf([], { [SHEET]: sheetXml(sheet) }))).toEqual([{ row: 2, cells: { AB: "" } }]);
  });

  it("joins the runs of a text, and leaves out how it is pronounced", () => {
    const texts = stringsXml(['<r><t>Verk</t></r><r><rPr><b/><sz val="9"/></rPr><t xml:space="preserve">tyg </t></r><rPh sb="0" eb="1"><t>x</t></rPh><phoneticPr fontId="1"/>', "", "<t>i</t>"]);
    const sheet = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>';
    expect(read(spreadsheetOf([], { [SHARED_STRINGS]: texts, [SHEET]: sheetXml(sheet) }))).toEqual([{ row: 1, cells: { A: "Verktyg ", B: "", C: "i" } }]);
  });

  it("reads the references, the line breaks, the comments and the CDATA of XML as XML has them", () => {
    const texts: readonly (readonly [string, string])[] = [
      ["&amp;&lt;&gt;&quot;&apos;", "&<>\"'"],
      ["&#229;&#xE5;&#x1F600;&#xe5;", "åå\u{1F600}å"],
      ["&amp;amp;&#38;lt;", "&amp;&lt;"],
      ["ett&#13;&#10;två&#13;", "ett\r\ntvå\r"],
      ["ett\r\ntvå\rtre\nfyra", "ett\ntvå\ntre\nfyra"],
      ["Verk<!-- a > b & -- < c -->tyg", "Verktyg"],
      ["Verk<![CDATA[<tyg> & &amp;\r\n]]>", "Verk<tyg> & &amp;\n"],
      ["Verk<?mark a > b?>tyg", "Verktyg"],
    ];
    for (const [xml, text] of texts) {
      expect(read(spreadsheetOf([], { [SHARED_STRINGS]: stringsXml([`<t>${xml}</t>`]), [SHEET]: sheetXml('<row r="1"><c r="A1" t="s"><v>0</v></c></row>') })), xml).toEqual([
        { row: 1, cells: { A: text } },
      ]);
    }
  });

  it("may give its elements a prefix, quote its attributes either way, and put white space where XML has it", () => {
    const sheet =
      "\u{FEFF}<?xml version='1.0' encoding='utf-8'?>\n<x:worksheet xmlns:x = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'>\n<x:sheetData\n>\n" +
      "<x:row  r = '7' hidden='0' ><x:c r=\"B7\"  >\n<x:v >5</x:v ></x:c ></x:row>\n</x:sheetData></x:worksheet>\n<!-- end -->\n";
    expect(read(spreadsheetOf([], { [SHEET]: sheet }))).toEqual([{ row: 7, cells: { B: 5 } }]);
  });

  it("finds its sheet by the workbook's relation, by a path from the part or from the root", () => {
    for (const target of ["/xl/worksheets/sheet1.xml", "worksheets/sheet1.xml"]) {
      const relations = relationsXml(`<Relationship Target="${target}" Type="http://purl.oclc.org/ooxml/officeDocument/relationships/worksheet" Id="rId1"/>`);
      expect(read(spreadsheetOf(ROWS, { [WORKBOOK_RELATIONS]: relations })), target).toEqual(ROWS);
    }
  });

  it("may hold other parts, with any name and in any form, which are never unpacked", () => {
    const others: ZipEntry[] = [
      { name: "../../outside.xml", data: "x" },
      { name: "xl/styles.xml", data: "x", bytes: Buffer.from("not deflated"), local: { name: "other" } },
      { name: "docProps/large.bin", data: "x", central: { size: 0xfffffffe } },
      { name: "xl/media/image.png", data: "x", central: { method: 14 } },
    ];
    expect(read(zipOf([...others, ...entriesOf(partsOf(ROWS))]))).toEqual(ROWS);
  });

  it("may have sizes that follow each part, and a comment at its end", () => {
    const flags = 0x0008;
    const later = entriesOf(partsOf(ROWS)).map((entry) => ({ ...entry, local: { flags, crc: 0, packed: 0, size: 0 }, central: { flags } }));
    expect(read(zipOf(later, { comment: "Påhittad" }))).toEqual(ROWS);
  });

  it("is told from other files by its first four bytes", () => {
    expect(isZip(spreadsheetOf(ROWS))).toBe(true);
    for (const text of ["", "PK", '{"format":"nortfox-account-chart/1"}', "PK\u0005\u0006", "\u00D0\u00CF\u0011\u00E0"]) {
      expect(isZip(Buffer.from(text, "latin1")), text).toBe(false);
    }
  });
});

describe("the file of a spreadsheet", () => {
  it("is refused when it is cut short, wherever it is cut", () => {
    const file = spreadsheetOf(ROWS);
    for (let length = 0; length < file.length; length += 1) {
      expect(refusal(file.subarray(0, length)), String(length)).toBe(`${DAMAGED}it has no end, as a file that was cut short.`);
    }
    expect(refusal(Buffer.concat([file, Buffer.from("x")]))).toBe(`${DAMAGED}it has no end, as a file that was cut short.`);
  });

  it("is refused when a byte of a part that is read has changed", () => {
    const file = spreadsheetOf(ROWS);
    const start = file.indexOf(SHEET) + SHEET.length;
    const end = file.indexOf(Buffer.from([0x50, 0x4b]), start);
    expect(end - start).toBeGreaterThan(100);
    for (let at = start; at < end; at += 1) {
      const changed = Buffer.from(file);
      changed.writeUInt8(changed.readUInt8(at) ^ 0x10, at);
      expect(refusal(changed), String(at)).toMatch(/^The spreadsheet is damaged: xl\/worksheets\/sheet1\.xml (?:does not unpack|unpacks to more than the file says|is not what the file says of it)\.$/);
    }
  });

  it("is refused when it is larger than 5 MB", () => {
    const rest = { name: "docProps/large.bin", data: "x", stored: true };
    const length = zipOf([...entriesOf(partsOf(ROWS)), rest]).length - 1;
    const filled = (extra: number): Buffer => zipOf([...entriesOf(partsOf(ROWS)), { ...rest, data: Buffer.alloc(MOST_FILE_BYTES - length + extra) }]);
    expect(filled(0)).toHaveLength(MOST_FILE_BYTES);
    expect(refusal(filled(0))).toBe("taken");
    expect(refusal(filled(1))).toBe("The file is larger than 5 MB.");
  });

  it("is refused when its parts unpack to more than 50 MB in all, before they are unpacked", () => {
    const words = "The spreadsheet unpacks to more than 50 MB.";
    expect(MOST_UNPACKED_BYTES).toBe(50_000_000);
    expect(refusal(withEntry(SHEET, { central: { size: 0xfffffffe }, local: { size: 0xfffffffe } }))).toBe(words);
    // Four parts that fit one by one, and not together.
    const parts = partsOf(ROWS);
    const read = Buffer.byteLength([WORKBOOK, WORKBOOK_RELATIONS, SHEET].map((name) => parts.get(name) ?? "").join(""));
    const strings = parts.get(SHARED_STRINGS) ?? "";
    const spaces = (size: number): string => strings.replace("</sst>", `${" ".repeat(size - Buffer.byteLength(strings))}</sst>`);
    expect(refusal(spreadsheetOf(ROWS, { [SHARED_STRINGS]: spaces(MOST_UNPACKED_BYTES - read) }))).toBe("taken");
    expect(refusal(spreadsheetOf(ROWS, { [SHARED_STRINGS]: spaces(MOST_UNPACKED_BYTES - read + 1) }))).toBe(words);
  });

  it("is refused when a part unpacks to more, or to less, than the file says", () => {
    const more = `${DAMAGED}${SHEET} unpacks to more than the file says.`;
    for (const size of [0, 1, 100]) {
      expect(refusal(withEntry(SHEET, { central: { size }, local: { size } })), String(size)).toBe(more);
    }
    const other = `${DAMAGED}${SHEET} is not what the file says of it.`;
    expect(refusal(withEntry(SHEET, { central: { size: 100_000 }, local: { size: 100_000 } }))).toBe(other);
    expect(refusal(withEntry(SHEET, { stored: true, central: { size: 100 }, local: { size: 100 } }))).toBe(other);
  });

  it("is refused when a part has another checksum than the file says", () => {
    const crc = crc32("something else");
    for (const name of [WORKBOOK, WORKBOOK_RELATIONS, SHARED_STRINGS, SHEET]) {
      expect(refusal(withEntry(name, { central: { crc }, local: { crc } })), name).toBe(`${DAMAGED}${name} is not what the file says of it.`);
    }
  });

  it("is refused when the two headers of a part differ", () => {
    const words = `${DAMAGED}its two headers of ${SHEET} differ.`;
    for (const local of [{ name: "xl/worksheets/sheet2.xml" }, { name: "xl/worksheets/sheet1.xml.bak" }, { method: 0 }, { flags: 0x0800 }, { crc: 1 }, { size: 1 }, { packed: 1 }]) {
      expect(refusal(withEntry(SHEET, { local })), JSON.stringify(local)).toBe(words);
    }
    expect(refusal(withEntry(SHEET, { central: { offset: 1 } }))).toBe(words);
  });

  it("is refused when two parts have one name, in any letter case", () => {
    for (const name of [SHEET, "xl/worksheets/SHEET1.xml"]) {
      expect(refusal(zipOf([...entriesOf(partsOf(ROWS)), { name, data: sheetXml("") }])), name).toBe(`${DAMAGED}two of its parts have one name.`);
    }
  });

  it("is refused when it is encrypted, in the ZIP64 form, or packed in another way", () => {
    expect(refusal(withEntry("[Content_Types].xml", { central: { flags: 1 }, local: { flags: 1 } }))).toBe("The spreadsheet is encrypted. Save it without a password.");
    const zip64 = "The spreadsheet is in the ZIP64 form, which the command does not read.";
    const entries = entriesOf(partsOf(ROWS));
    for (const end of [{ entries: 0xffff }, { directorySize: 0xffffffff }, { directoryOffset: 0xffffffff }]) {
      expect(refusal(zipOf(entries, end)), JSON.stringify(end)).toBe(zip64);
    }
    for (const central of [{ size: 0xffffffff }, { packed: 0xffffffff }, { offset: 0xffffffff }]) {
      expect(refusal(withEntry("[Content_Types].xml", { central })), JSON.stringify(central)).toBe(zip64);
    }
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50);
    expect(refusal(zipOf(entries, { before: locator }))).toBe(zip64);
    expect(refusal(withEntry(SHEET, { central: { method: 9 }, local: { method: 9 } }))).toBe(`The spreadsheet packs ${SHEET} in a way that the command does not read.`);
  });

  it("is refused when its directory does not fit the file", () => {
    const words = `${DAMAGED}its directory does not fit the file.`;
    const entries = entriesOf(partsOf(ROWS));
    const size = zipOf(entries).length;
    for (const end of [
      { disk: 1 },
      { directoryDisk: 1 },
      { entriesHere: 1 },
      { entries: 4, entriesHere: 4 },
      { entries: 6, entriesHere: 6 },
      { directorySize: 1 },
      { directoryOffset: 1 },
      { directoryOffset: size },
      { before: Buffer.from("something between") },
      { directorySize: 0, directoryOffset: size - 22 },
    ]) {
      expect(refusal(zipOf(entries, end)), JSON.stringify(end)).toBe(words);
    }
    // A part that starts where the directory is, and one that would end there.
    expect(refusal(withEntry(SHEET, { central: { offset: size - 30 } }))).toBe(words);
    expect(refusal(withEntry(SHEET, { central: { packed: 100_000 }, local: { packed: 100_000 } }))).toBe(words);
  });

  it("is refused when it is a ZIP file of something else, or lacks a part", () => {
    expect(refusal(zipOf([{ name: "word/document.xml", data: "<a/>" }]))).toBe(`The file is not a spreadsheet (.xlsx): it has no ${WORKBOOK}.`);
    expect(refusal(zipOf([]))).toBe(`The file is not a spreadsheet (.xlsx): it has no ${WORKBOOK}.`);
    expect(withPart(WORKBOOK_RELATIONS, undefined)).toBe(`${DAMAGED}it has no ${WORKBOOK_RELATIONS}.`);
    expect(withPart(SHEET, undefined)).toBe(`${DAMAGED}its workbook names no sheet of the file.`);
    expect(withPart(SHARED_STRINGS, undefined)).toBe(`${DAMAGED}cell A1 names a text that is not there.`);
  });
});

describe("the workbook of a spreadsheet", () => {
  it("has one sheet", () => {
    expect(withPart(WORKBOOK, workbookXml(["rId1", "rId2"]))).toBe("The spreadsheet has 2 sheets. The command reads a file with one.");
    expect(withPart(WORKBOOK, workbookXml([]))).toBe("The spreadsheet has 0 sheets. The command reads a file with one.");
  });

  it("names a sheet that is in the file", () => {
    const words = `${DAMAGED}its workbook names no sheet of the file.`;
    const type = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
    const relation = (attributes: string): string => withPart(WORKBOOK_RELATIONS, relationsXml(`<Relationship ${attributes}/>`));
    expect(withPart(WORKBOOK, workbookXml(["rId2"]))).toBe(words);
    expect(withPart(WORKBOOK, workbookXml().replace("r:id", "r:other"))).toBe(words);
    for (const attributes of [
      `Id="rId1" Type="${type}" Target="worksheets/sheet2.xml"`,
      `Id="rId1" Type="${type}" Target="../xl/worksheets/sheet1.xml"`,
      `Id="rId1" Type="${type}" Target="https://example.com/sheet1.xml" TargetMode="External"`,
      `Id="rId1" Type="${type}" Target="worksheets/sheet1.xml" TargetMode="External"`,
      `Id="rId1" Type="${type}"`,
      `Id="rId1" Target="worksheets/sheet1.xml"`,
      `Id="rId1" Type="${type.replace("worksheet", "chartsheet")}" Target="worksheets/sheet1.xml"`,
      `Id="rId1" Type="${type}" Target="worksheets/sheet1.xml"/><Relationship Id="rId1" Type="${type}" Target="worksheets/sheet1.xml"`,
    ]) {
      expect(relation(attributes), attributes).toBe(words);
    }
  });

  it("shows no name that the file itself gives its sheet, but a plain path", () => {
    const type = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
    const damagedSheet = (target: string): string => {
      const entries = entriesOf(partsOf(ROWS)).map((entry) => {
        if (entry.name === SHEET) {
          // The reader takes a name byte by byte, and the ZIP file here has it in UTF-8.
          return { name: Buffer.from(`xl/${target}`, "latin1").toString(), data: "no sheet" };
        }
        return entry.name === WORKBOOK_RELATIONS ? { ...entry, data: relationsXml(`<Relationship Id="rId1" Type="${type}" Target="${target}"/>`) } : entry;
      });
      return refusal(zipOf(entries));
    };
    expect(damagedSheet("worksheets/Sheet-1_b.xml")).toBe(`${DAMAGED}xl/worksheets/Sheet-1_b.xml is not whole XML.`);
    for (const target of ["worksheets/\u00C2\u009B2J.xml", "worksheets/a\nb.xml", "worksheets/a b.xml", `worksheets/${"a".repeat(101)}.xml`]) {
      expect(damagedSheet(target), JSON.stringify(target)).toBe(`${DAMAGED}its workbook names no sheet of the file.`);
    }
  });
});

describe("the sheet of a spreadsheet", () => {
  it("holds no formula, whether its answer is a number, a text or not there", () => {
    const words = "Cell B2 holds a formula. The command reads only texts and numbers.";
    for (const cell of ['<c r="B2"><f>1+1</f><v>2</v></c>', '<c r="B2" t="str"><f>A1</f><v>x</v></c>', '<c r="B2"><f/></c>', '<c r="B2"><v>2</v><f>1+1</f></c>']) {
      expect(withRows(`<row r="2">${cell}</row>`), cell).toBe(words);
    }
  });

  it("holds no hidden row", () => {
    const words = "Row 7 is hidden. The command reads no row that a person does not see.";
    expect(withRows('<row r="7" hidden="1"><c r="A7"><v>1910</v></c></row>')).toBe(words);
    expect(withRows('<row r="7" hidden="true"/>')).toBe(words);
    expect(withRows('<row r="7" hidden="false"/><row r="8" hidden="0"/>')).toBe("taken");
  });

  it("holds only texts and numbers", () => {
    const cells = ['t="b"><v>1</v>', 't="e"><v>#REF!</v>', 't="str"><v>x</v>', 't="d"><v>2026-01-02</v>', 't="S"><v>0</v>', 't="inlineStr"><v>x</v>', 't="s"><is><t>x</t></is>', "><is><t>x</t></is>"];
    for (const cell of [...cells, "><v></v>", "><v>x</v>", "><v>0x10</v>", "><v> 1</v>", "><v>1e999</v>", "><v>Infinity</v>", "><v>1,5</v>"]) {
      expect(withRows(`<row r="2"><c r="B2" ${cell}</c></row>`), cell).toBe("Cell B2 is neither a text nor a number.");
    }
  });

  it("holds one value in each cell", () => {
    for (const cell of ["><v>1</v><v>2</v>", 't="inlineStr"><is><t>a</t></is><is><t>b</t></is>']) {
      expect(withRows(`<row r="2"><c r="B2" ${cell}</c></row>`), cell).toBe(`${DAMAGED}cell B2 holds two values.`);
    }
  });

  it("names only texts that are there", () => {
    for (const index of ["5", "99999999999", "-1", "1.0", "", "x", "length"]) {
      expect(withRows(`<row r="2"><c r="B2" t="s"><v>${index}</v></c></row>`), index).toBe(`${DAMAGED}cell B2 names a text that is not there.`);
    }
    expect(withRows('<row r="2"><c r="B2" t="s"><v>4</v></c></row>')).toBe("taken");
  });

  it("holds no character that is written as an escape of the spreadsheet's own", () => {
    const words = "Cell A1 holds a character written as _x000D_ or the like, which the command does not read.";
    for (const text of ["Verktyg_x000D_\ni boden", "_x005F_", "a_xABcd_b"]) {
      expect(refusal(spreadsheetOf([{ row: 1, cells: { A: text } }])), text).toBe(words);
      expect(refusal(spreadsheetOf([{ row: 1, cells: { A: text } }], {}, { inline: true, runs: true })), text).toBe(words);
    }
    for (const text of ["_x00D_", "x000D_", "_x000G_", "_X000D_"]) {
      expect(refusal(spreadsheetOf([{ row: 1, cells: { A: text } }])), text).toBe("taken");
    }
  });

  it("has its rows and cells in order, each once and each in its place", () => {
    const words = `${DAMAGED}its rows and cells are not in order.`;
    for (const rows of [
      '<row r="2"/><row r="1"/>',
      '<row r="2"/><row r="2"/>',
      "<row/>",
      '<row r="0"/>',
      '<row r="01"/>',
      '<row r="x"/>',
      '<row r="12345678"/>',
      '<row r="1"><c><v>1</v></c></row>',
      '<row r="1"><c r="A2"><v>1</v></c></row>',
      '<row r="1"><c r="a1"><v>1</v></c></row>',
      '<row r="1"><c r="1A"><v>1</v></c></row>',
      '<row r="1"><c r="$A$1"><v>1</v></c></row>',
      '<row r="1"><c r="B1"><v>1</v></c><c r="A1"><v>1</v></c></row>',
      '<row r="1"><c r="A1"><v>1</v></c><c r="A1"><v>2</v></c></row>',
      '<row r="1"><c r="AA1"/><c r="Z1"/></row>',
    ]) {
      expect(withRows(rows), rows).toBe(words);
    }
    expect(withRows('<row r="1"><c r="B1"/><c r="Z1"/><c r="AA1"/><c r="AAA1"/></row><row r="9999999"/>')).toBe("taken");
  });

  it("has at most 20,000 rows", () => {
    const rows = (count: number): string => Array.from({ length: count }, (_, index) => `<row r="${String(index + 1)}"/>`).join("");
    expect(MOST_ROWS).toBe(20_000);
    expect(withRows(rows(20_000))).toBe("taken");
    expect(withRows(rows(20_001))).toBe("The sheet has more than 20000 rows.");
  });

  it("holds nothing inside its rows, its cells and its texts that the reader would leave out", () => {
    const words = (name: string): string => `${name} holds something that the command does not read.`;
    for (const rows of [
      "<choice/>",
      '<choice><row r="1"/></choice>',
      '<row r="1"><choice><c r="A1"/></choice></row>',
      '<row r="1"><c r="A1"><extLst/></c></row>',
      '<row r="1"><c r="A1"><v>1<b>9</b></v></c></row>',
      '<row r="1"><c r="A1" t="inlineStr"><is><choice/></is></c></row>',
      '<row r="1"><c r="A1" t="inlineStr"><is><t>a<b/></t></is></c></row>',
      '<row r="1"><c r="A1" t="inlineStr"><is><r><b/></r></is></c></row>',
      '<row r="1"><c r="A1" t="inlineStr"><is><r><t>a<b/></t></r></is></c></row>',
    ]) {
      expect(withRows(rows), rows).toBe(words(SHEET));
    }
    for (const text of ["<choice/>", "<t>a<b/></t>", "<r><b/></r>", "<r><t>a<b/></t></r>"]) {
      expect(withPart(SHARED_STRINGS, stringsXml([text])), text).toBe(words(SHARED_STRINGS));
    }
    expect(withPart(SHARED_STRINGS, stringsXml([]).replace("</sst>", "<choice/></sst>"))).toBe(words(SHARED_STRINGS));
    // A text that stands where no value is read from.
    for (const rows of ["1910", '<row r="1">1910</row>', '<row r="1"><c r="A1">1910</c></row>', '<row r="1"><c r="A1" t="inlineStr"><is>1910</is></c></row>', '<row r="1"><c r="A1" t="inlineStr"><is><r>1910</r></is></c></row>']) {
      expect(withRows(rows), rows).toBe(words(SHEET));
    }
    for (const text of ["Kassa", "<r>Kassa</r>"]) {
      expect(withPart(SHARED_STRINGS, stringsXml([text])), text).toBe(words(SHARED_STRINGS));
    }
    expect(withRows('\n<row r="1">\n<c r="A1" t="inlineStr">\n<is>\n<t>a</t>\n</is>\n</c>\n</row>\n')).toBe("taken");
  });
});

describe("the XML of a spreadsheet", () => {
  it("is refused when it has a DOCTYPE, in each part that is read", () => {
    const doctype = '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;">]>';
    const parts = partsOf(ROWS);
    for (const name of [WORKBOOK, WORKBOOK_RELATIONS, SHARED_STRINGS, SHEET]) {
      expect(withPart(name, (parts.get(name) ?? "").replace("?>", `?>${doctype}`)), name).toBe(`${name} holds a DOCTYPE, which the command does not read.`);
    }
  });

  it("is refused when it is not in UTF-8", () => {
    const words = `${SHEET} is not in UTF-8.`;
    const sheet = sheetXml("");
    expect(refusal(withEntry(SHEET, { data: Buffer.from(sheet.replace("<sheetPr/>", "<!-- å -->"), "latin1") }))).toBe(words);
    expect(refusal(withEntry(SHEET, { data: Buffer.from(`\u{FEFF}${sheet}`, "utf16le") }))).toBe(words);
    expect(withPart(SHEET, sheet.replace("UTF-8", "ISO-8859-1"))).toBe(words);
    expect(withPart(SHEET, sheet.replace(' encoding="UTF-8"', ""))).toBe("taken");
  });

  it("is refused when it is not whole", () => {
    const words = `${DAMAGED}${SHEET} is not whole XML.`;
    const sheet = sheetXml('<row r="1"/>');
    for (const xml of [
      "",
      "text",
      "<a>",
      "<a/><a/>",
      "<a/>text",
      "text<a/>",
      "<![CDATA[text]]><a/>",
      "<a/><![CDATA[ ]]>",
      "</a>",
      "<a></b>",
      "<a></a",
      "<a",
      "<",
      "<>",
      "< a/>",
      "<a><b></a></b>",
      "<x:a></y:a>",
      "<a b/>",
      "<a b=c/>",
      '<a b="c/>',
      '<a b="<"/>',
      '<a b="1"c="2"/>',
      '<a b="1" b="2"/>',
      '<a "b"/>',
      "<a / >",
      "<a></a b='1'>",
      "<a><!-- </a>",
      "<a><![CDATA[ </a>",
      "<?xml version='1.0'",
      "<a><b </a>",
      "<a>&</a>",
      "<a>&nbsp;</a>",
      "<a>&#0;</a>",
      "<a>&#xD800;</a>",
      "<a>&#x110000;</a>",
      "<a>&#11;</a>",
      "<a>&#xFFFE;</a>",
      "<a>&#;</a>",
      "<a>&#xG;</a>",
      "<a>&amp</a>",
      '<a b="&x;"/>',
      sheet.replace("</worksheet>", ""),
      "<a>".repeat(200) + "</a>".repeat(200),
    ]) {
      expect(withPart(SHEET, xml), xml.slice(0, 60)).toBe(words);
    }
  });

  it("is read once and in one pass, however it is made to be slow", () => {
    // Read in one pass, each takes far less than a second. A reader that went back over what it has read would need minutes.
    const large = 1_000_000;
    for (const [xml, words] of [
      [`<a ${" ".repeat(large)}b/>`, "is not whole XML"],
      [`<${"a".repeat(large)} /`, "is not whole XML"],
      [`<a>${"&".repeat(large)}</a>`, "is not whole XML"],
      [`<a>${"<!--".repeat(large / 4)}</a>`, "is not whole XML"],
      [`<a>${"<b>".repeat(large / 4)}`, "is not whole XML"],
      [`<a b="${"&amp;".repeat(large / 5)}`, "is not whole XML"],
    ] as const) {
      const from = performance.now();
      expect(refusal(zipOf(entriesOf(partsOf(ROWS)).map((entry) => (entry.name === SHEET ? { ...entry, data: xml, bytes: deflateRawSync(xml) } : entry))))).toContain(words);
      expect(performance.now() - from, xml.slice(0, 10)).toBeLessThan(20_000);
    }
    // The limit is each form's own, above, and not the test's five seconds, which a busy computer needs for the six.
  }, 130_000);
});
