// SPDX-License-Identifier: AGPL-3.0-only

// The reader of a spreadsheet: what it gives of a good file, and each file
// that it refuses, in words that name the place and no text of the file. The
// files are made here (../test/spreadsheet.ts).

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  ROOT_RELATIONS,
  SHARED_STRINGS,
  SHEET,
  WORKBOOK,
  WORKBOOK_RELATIONS,
  entriesOf,
  partsOf,
  relationXml,
  relationsXml,
  rootRelationsXml,
  sheetXml,
  spreadsheetOf,
  stringsXml,
  workbookXml,
  zipOf,
  type Row,
  type ZipEntry,
} from "../test/spreadsheet.ts";
import { ChartFileRefusal, MOST_FILE_BYTES } from "./chart-file.ts";
import { MOST_MARKUP, MOST_MERGED, MOST_ROWS, MOST_TEXT, MOST_UNPACKED_BYTES, isSpreadsheet, readSpreadsheet } from "./spreadsheet.ts";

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

/** What has a file refused, read by a program of its own that may keep `megabytes` of objects and texts, or how the program ended when it needed more. */
async function refusalWithin(megabytes: number, file: Buffer): Promise<string> {
  return new Promise((resolve) => {
    const program = execFile(process.execPath, [`--max-old-space-size=${String(megabytes)}`, fileURLToPath(new URL("../test/read-spreadsheet.ts", import.meta.url))], (error, out) => {
      resolve(error === null ? out : `ended with ${String(error.code ?? error.signal)}`);
    });
    program.stdin?.end(file);
  });
}

/** What the good file gives, once each part with one of these names has the other. */
function renamed(names: Readonly<Record<string, string>>, replaced: Readonly<Record<string, string>> = {}): Buffer {
  return zipOf(entriesOf(new Map([...partsOf(ROWS), ...Object.entries(replaced)])).map((entry) => ({ ...entry, name: names[entry.name] ?? entry.name })));
}

/** The good file with one of its entries changed, and packed again. */
function withEntry(name: string, change: Partial<ZipEntry>): Buffer {
  return zipOf(entriesOf(partsOf(ROWS)).map((entry) => (entry.name === name ? { ...entry, ...change } : entry)));
}

/** The refusal of a damaged file, with the way on. */
function damaged(what: string): string {
  return `The spreadsheet is damaged: ${what}. If a spreadsheet program opens the file and finds nothing to repair, save it again there as .xlsx. If not, fetch the file again.`;
}

/** How the refusal of a file ends that a spreadsheet program can put right. */
const SAVE_AGAIN = "If a spreadsheet program opens the file and finds nothing to repair, save it again there as .xlsx. If not, fetch the file again.";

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

  it("takes a cell whose value is written with nothing in it, or with white space alone, as one with no value, as a spreadsheet program does", () => {
    for (const cell of ['r="C4"><v/>', 'r="C4"><v></v>', 'r="C4"><v> \n</v>', 'r="C4" t="n"><v/>', 'r="C4" t="s"><v/>', 'r="C4" t="s"><v>\t</v>']) {
      const sheet = `<row r="4"><c r="A4"><v>1010</v></c><c ${cell}</c></row>`;
      expect(read(spreadsheetOf([], { [SHEET]: sheetXml(sheet) })), cell).toEqual([{ row: 4, cells: { A: 1010 } }]);
      // It holds nothing that a hidden column could hide.
      expect(withPart(SHEET, sheetXml(sheet, '<col min="3" max="3" width="9" hidden="1"/>')), cell).toBe("taken");
    }
  });

  it("takes away the white space around a number and around the place of a shared text, as a spreadsheet program does", () => {
    const sheet = '<row r="4"><c r="A4"><v> 1010 </v></c><c r="B4" t="s"><v>\n  1\n</v></c><c r="C4" t="n"><v>\t-0.5&#13;</v></c></row>';
    expect(read(spreadsheetOf([], { [SHARED_STRINGS]: stringsXml(["<t>Noll</t>", "<t>Ett</t>"]), [SHEET]: sheetXml(sheet) }))).toEqual([{ row: 4, cells: { A: 1010, B: "Ett", C: -0.5 } }]);
  });

  it("joins the runs of a text, and leaves out how it is pronounced", () => {
    const texts = stringsXml(['<r><t>Verk</t></r><r><rPr><b/><sz val="9"/></rPr><t xml:space="preserve">tyg </t></r><rPh sb="0" eb="1"><t>x</t></rPh><phoneticPr fontId="1"/>', "", "<t>i</t>"]);
    const sheet = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>';
    // An empty text counts in the list, in each way that XML writes it: without it, each later cell would get the text of another.
    for (const empty of ["<si></si>", "<si/>", "<si><t/></si>"]) {
      expect(read(spreadsheetOf([], { [SHARED_STRINGS]: texts.replace("<si></si>", empty), [SHEET]: sheetXml(sheet) })), empty).toEqual([{ row: 1, cells: { A: "Verktyg ", B: "", C: "i" } }]);
    }
  });

  it("leaves out the white space first and last in each part of a text that does not say to keep it, as a spreadsheet program does", () => {
    // Excel shows a text in each of these forms so.
    const texts: readonly (readonly [string, string])[] = [
      ["<t>Verktyg </t>", "Verktyg"],
      ["<t>\n    Stegar  av trä\n  </t>", "Stegar  av trä"],
      ["<t>\t&#32;Verktyg&#13;&#10;</t>", "Verktyg"],
      ["<t> <!-- a --><![CDATA[ Verktyg ]]><!-- b --> </t>", "Verktyg"],
      ["<t>\u00A0Verktyg\u2003</t>", "\u00A0Verktyg\u2003"],
      ["<t> </t>", ""],
      ['<t xml:space="default"> Verktyg </t>', "Verktyg"],
      ['<t xml:space="Preserve"> Verktyg </t>', "Verktyg"],
      ['<t xml:space="preserve"> Verktyg\n</t>', " Verktyg\n"],
      ["<r><t>Verk </t></r><r><t> tyg </t></r>", "Verktyg"],
      ['<r><t xml:space="preserve">Verktyg </t></r><r><t> av trä </t></r>', "Verktyg av trä"],
      // An element inside takes it over, unless it says another thing itself.
      ['<r xml:space="preserve"><t>Verktyg </t></r><r><t> av trä </t></r>', "Verktyg av trä"],
      ['<r xml:space="preserve"><t xml:space="default">Verk </t></r><r><t> tyg</t></r>', "Verktyg"],
    ];
    const cells = (cell: (index: number) => string): string => sheetXml(texts.map((_, index) => `<row r="${String(index + 1)}">${cell(index)}</row>`).join(""));
    const shared = cells((index) => `<c r="A${String(index + 1)}" t="s"><v>${String(index)}</v></c>`);
    const inline = cells((index) => `<c r="A${String(index + 1)}" t="inlineStr"><is>${texts[index]?.[0] ?? ""}</is></c>`);
    const list = stringsXml(texts.map(([xml]) => xml));
    const shown = texts.map(([, text], index) => ({ row: index + 1, cells: { A: text } }));
    expect(read(spreadsheetOf([], { [SHARED_STRINGS]: list, [SHEET]: shared }))).toEqual(shown);
    expect(read(spreadsheetOf([], { [SHEET]: inline }))).toEqual(shown);
    // The list says it for all of its texts.
    expect(read(spreadsheetOf([], { [SHARED_STRINGS]: list.replace("<sst ", '<sst xml:space="preserve" '), [SHEET]: shared }))[0]).toEqual({ row: 1, cells: { A: "Verktyg " } });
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
      expect(read(spreadsheetOf([], { [SHARED_STRINGS]: stringsXml([`<t xml:space="preserve">${xml}</t>`]), [SHEET]: sheetXml('<row r="1"><c r="A1" t="s"><v>0</v></c></row>') })), xml).toEqual([
        { row: 1, cells: { A: text } },
      ]);
    }
  });

  it("may give its elements a prefix, quote its attributes either way, and put white space where XML has it", () => {
    const sheet =
      "\u{FEFF}<?xml version='1.0' encoding='utf-8'?>\n<x:worksheet xmlns:x = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'>\n<x:sheetData\n>\n" +
      "<x:row  r = '7' hidden='0' ><x:c r=\"B7\"  >\n<x:v >5</x:v ></x:c ></x:row>\n</x:sheetData></x:worksheet>\n<!-- end -->\n";
    expect(read(spreadsheetOf([], { [SHEET]: sheet }))).toEqual([{ row: 7, cells: { B: 5 } }]);
    // One with no namespace at all is read by its names.
    expect(read(spreadsheetOf([], { [SHEET]: '<worksheet><sheetData><row r="7"><c r="B7"><v>5</v></c></row></sheetData></worksheet>' }))).toEqual([{ row: 7, cells: { B: 5 } }]);
  });

  it("finds its sheet by the workbook's relation, by a path from the part or from the root, with the steps that a path may have", () => {
    for (const target of [
      "/xl/worksheets/sheet1.xml",
      "worksheets/sheet1.xml",
      "./worksheets/sheet1.xml",
      "../xl/worksheets/sheet1.xml",
      "worksheets/../worksheets/./sheet1.xml",
      "worksheets//sheet1.xml",
      "../../../xl/worksheets/sheet1.xml",
      "/xl/./worksheets/sheet1.xml",
    ]) {
      const relations = relationsXml(`<Relationship Target="${target}" Type="http://purl.oclc.org/ooxml/officeDocument/relationships/worksheet" Id="rId1"/>`);
      expect(read(spreadsheetOf(ROWS, { [WORKBOOK_RELATIONS]: relations })), target).toEqual(ROWS);
    }
  });

  it("finds its workbook and its texts by their relations, whatever the parts are named", () => {
    const workbook = renamed(
      { [WORKBOOK]: "book/main-2.xml", [WORKBOOK_RELATIONS]: "book/_rels/main-2.xml.rels", [SHEET]: "book/worksheets/sheet1.xml", [SHARED_STRINGS]: "book/sharedStrings.xml" },
      { [ROOT_RELATIONS]: rootRelationsXml(relationXml("rId1", "officeDocument", "/book/main-2.xml")) },
    );
    expect(read(workbook)).toEqual(ROWS);
    for (const target of ["texts.xml", "/xl/texts.xml"]) {
      expect(read(renamed({ [SHARED_STRINGS]: "xl/texts.xml" }, { [WORKBOOK_RELATIONS]: relationsXml(undefined, relationXml("rId2", "sharedStrings", target)) })), target).toEqual(ROWS);
    }
    const dotted = { [ROOT_RELATIONS]: rootRelationsXml(relationXml("rId1", "officeDocument", "./xl/workbook.xml")), [WORKBOOK_RELATIONS]: relationsXml(undefined, relationXml("rId2", "sharedStrings", "./sharedStrings.xml")) };
    expect(read(spreadsheetOf(ROWS, dotted))).toEqual(ROWS);
  });

  it("may name a part in another letter case than its relation does, since no two parts differ in that alone", () => {
    expect(read(renamed({ [WORKBOOK]: "xl/Workbook.xml", [SHARED_STRINGS]: "xl/SharedStrings.xml", [SHEET]: "XL/worksheets/Sheet1.xml", [ROOT_RELATIONS]: "_RELS/.rels" }))).toEqual(ROWS);
    expect(read(spreadsheetOf(ROWS, { [WORKBOOK_RELATIONS]: relationsXml(relationXml("rId1", "worksheet", "Worksheets/Sheet1.xml"), relationXml("rId2", "sharedStrings", "SharedStrings.xml")) }))).toEqual(ROWS);
  });

  it("takes the elements of its own namespace, and passes by those of another where they hold no value", () => {
    const other = 'xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac"';
    const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    const rows = `<row r="1" x14ac:dyDescent="0.25" x14ac:hidden="1"><c r="A1"><v>1</v></c></row>`;
    const sheet = `<worksheet xmlns="${main}" ${other}><x14ac:sheetData><row r="9"><c r="A9"><v>9</v></c></row></x14ac:sheetData><sheetData xmlns="${main}">${rows}</sheetData></worksheet>`;
    expect(read(spreadsheetOf([], { [SHEET]: sheet }))).toEqual([{ row: 1, cells: { A: 1 } }]);
  });

  describe("with an element of its own namespace under another prefix", () => {
    const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    // Excel reads the namespace of the format's strict form as the other, also beside it.
    const namespaces = [main, "http://purl.oclc.org/ooxml/spreadsheetml/main"];
    const rows = '<row r="7"><c r="A7"><v>1010</v></c></row><row r="8"><c r="A8"><v>1020</v></c></row>';
    /** A sheet with `before` and `after` its rows, and with `xmlns:x` in its root. */
    const sheet = (namespace: string, before: string, after = ""): string =>
      `<worksheet xmlns="${main}" xmlns:x="${namespace}">${before}<sheetData>${rows}</sheetData>${after}</worksheet>`;

    it("reads it as any other", () => {
      const column = "Column A is hidden, or has no width. The command reads no column that a person does not see. Show it, or take it away, and save the file.";
      for (const namespace of namespaces) {
        expect(withPart(SHEET, sheet(namespace, '<x:cols><x:col min="1" max="2" width="9" hidden="1"/></x:cols>')), namespace).toBe(column);
        expect(withPart(SHEET, sheet(namespace, '<cols><x:col min="1" max="2" width="9" hidden="1"/></cols>')), namespace).toBe(column);
        expect(withPart(SHEET, sheet(namespace, '<x:sheetFormatPr defaultColWidth="0"/>')), namespace).toBe(column);
        expect(withPart(SHEET, sheet("http://example.com/other", `<y:cols xmlns:y="${namespace}"><y:col min="1" max="2" width="9" hidden="1"/></y:cols>`)), namespace).toBe(column);
        expect(withPart(SHEET, sheet(namespace, "", '<x:mergeCells><x:mergeCell ref="A7:A8"/></x:mergeCells>')), namespace).toMatch(/^Cell A8 holds a value and is merged with the cells beside or above it/);
        const workbook = workbookXml().replace("<workbook ", `<workbook xmlns:x="${namespace}" `).replace("</sheets>", '<x:sheet name="Blad2" sheetId="2" state="hidden" r:id="rId3"/></sheets>');
        expect(withPart(WORKBOOK, workbook), namespace).toMatch(/^The spreadsheet has 2 sheets, and 1 of them is hidden\./);
        expect(withPart(SHEET, sheet(namespace, "").replace("<row r=\"8\">", '<x:row r="8" hidden="1">').replace(/<\/row>(?=<\/sheetData>)/, "</x:row>")), namespace).toMatch(/^Row 8 is hidden/);
      }
    });

    it("passes by an element that has the names of its own and stands for another namespace, by what the nearest element around it says", () => {
      const hidden = '<cols><col min="1" max="2" width="9" hidden="1"/></cols>';
      expect(withPart(SHEET, sheet("http://example.com/other", '<x:cols><x:col min="1" max="2" width="9" hidden="1"/></x:cols>'))).toBe("taken");
      expect(withPart(SHEET, sheet(main, `<x:a xmlns="http://example.com/other">${hidden}</x:a>`))).toBe("taken");
      expect(withPart(SHEET, sheet(main, `<x:a xmlns:x="http://example.com/other"><x:b>${hidden.replace(/(?<=<\/?)(?=col)/g, "x:")}</x:b></x:a>`))).toBe("taken");
      // What an element says of a prefix ends with it.
      for (const ended of ['<a xmlns="http://example.com/other"/>', '<a xmlns="http://example.com/other"></a>']) {
        expect(withPart(SHEET, sheet(main, `${ended}${hidden}`)), ended).toMatch(/^Column A is hidden/);
      }
    });
  });

  it("is refused when an element that it looks for stands inside one of another namespace, which a spreadsheet program may look into", () => {
    const words = (name: string, element: string): string => `${name} holds a ${element} element in a form that the command does not read. ${SAVE_AGAIN}`;
    // How a spreadsheet program writes what an older one does not know. It reads one of the two.
    const either = (xml: string): string =>
      '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
      `<mc:Choice xmlns:x15="http://example.com/x15" Requires="x15">${xml}</mc:Choice><mc:Fallback/></mc:AlternateContent>`;
    const inSheet = (xml: string): string => withPart(SHEET, sheetXml('<row r="7"><c r="A7"><v>1010</v></c></row>').replace("<sheetPr/>", xml));
    for (const [element, xml] of [
      ["cols", '<cols><col min="1" max="1" hidden="1"/></cols>'],
      ["sheetFormatPr", '<sheetFormatPr defaultColWidth="0"/>'],
      ["mergeCells", '<mergeCells><mergeCell ref="A7:B7"/></mergeCells>'],
      ["sheetData", '<sheetData><row r="9"/></sheetData>'],
    ] as const) {
      expect(inSheet(either(xml)), element).toBe(words(SHEET, element));
      expect(inSheet(`<x:any xmlns:x="http://example.com/other"><x:inner>${xml}</x:inner></x:any>`), element).toBe(words(SHEET, element));
    }
    expect(inSheet(`<cols>${either('<col min="1" max="1" hidden="1"/>')}</cols>`)).toBe(words(SHEET, "col"));
    expect(inSheet(`<mergeCells>${either('<mergeCell ref="A7:B7"/>')}</mergeCells>`)).toBe(words(SHEET, "mergeCell"));
    const second = '<sheet name="Blad2" sheetId="2" r:id="rId1"/>';
    expect(withPart(WORKBOOK, workbookXml().replace("</sheets>", `${either(second)}</sheets>`))).toBe(words(WORKBOOK, "sheet"));
    expect(withPart(WORKBOOK, workbookXml().replace("<sheets>", `${either(`<sheets>${second}</sheets>`)}<sheets>`))).toBe(words(WORKBOOK, "sheets"));
    // Excel writes the first in each workbook that it saves, and the second in a sheet with a button. Neither hides a value.
    const path = either('<x15ac:absPath xmlns:x15ac="http://example.com/x15ac" url="C:\\Påhittad\\"/>');
    expect(withPart(WORKBOOK, workbookXml().replace("<bookViews>", `${path}<bookViews>`))).toBe("taken");
    expect(inSheet(either('<controls><control shapeId="1" r:id="rId4" name="Knapp"/></controls>'))).toBe("taken");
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
    // The longest that a ZIP file can have.
    expect(read(zipOf(later, { comment: "a".repeat(0xffff) }))).toEqual(ROWS);
  });

  it("may have bytes of a program's own beside the name of a part, in both of its headers, and a comment on it", () => {
    // Excel leaves 520 bytes before the relations of the file, and 264 before those of the workbook.
    const [localExtra, centralExtra] = [Buffer.alloc(520, 0xa2), Buffer.alloc(36, 0xa3)];
    const changes: readonly Partial<ZipEntry>[] = [{ localExtra }, { centralExtra }, { comment: "Påhittad" }, { localExtra, centralExtra, comment: "Påhittad" }];
    for (const change of changes) {
      expect(read(zipOf(entriesOf(partsOf(ROWS)).map((entry) => ({ ...entry, ...change })))), Object.keys(change).join()).toEqual(ROWS);
      expect(read(withEntry(ROOT_RELATIONS, change)), Object.keys(change).join()).toEqual(ROWS);
      expect(read(withEntry(WORKBOOK_RELATIONS, change)), Object.keys(change).join()).toEqual(ROWS);
    }
  });

  it("is told from other files by its first bytes, also in the older form", () => {
    expect(isSpreadsheet(spreadsheetOf(ROWS))).toBe(true);
    expect(isSpreadsheet(Buffer.from("\u00D0\u00CF\u0011\u00E0\u00A1\u00B1\u001A\u00E1", "latin1"))).toBe(true);
    for (const text of ["", "PK", '{"format":"nortfox-account-chart/1"}', "PK\u0005\u0006", "\u00D0\u00CF\u0011\u00E0", "\u00D0\u00CF\u0011\u00E0\u00A1\u00B1\u001A"]) {
      expect(isSpreadsheet(Buffer.from(text, "latin1")), text).toBe(false);
    }
  });
});

describe("the file of a spreadsheet", () => {
  it("is refused when it is cut short, wherever it is cut", () => {
    const file = spreadsheetOf(ROWS);
    for (let length = 0; length < file.length; length += 1) {
      expect(refusal(file.subarray(0, length)), String(length)).toBe(damaged("it has no end, as a file that was cut short"));
    }
    expect(refusal(Buffer.concat([file, Buffer.from("x")]))).toBe(damaged("it has no end, as a file that was cut short"));
  });

  it("is refused when a byte of a part that is read has changed", () => {
    const file = spreadsheetOf(ROWS);
    const start = file.indexOf(SHEET) + SHEET.length;
    const end = file.indexOf(Buffer.from([0x50, 0x4b]), start);
    expect(end - start).toBeGreaterThan(100);
    for (let at = start; at < end; at += 1) {
      const changed = Buffer.from(file);
      changed.writeUInt8(changed.readUInt8(at) ^ 0x10, at);
      expect(refusal(changed), String(at)).toBeOneOf(["does not unpack", "unpacks to more than the file says", "is not what the file says of it"].map((what) => damaged(`${SHEET} ${what}`)));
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
    // Five parts that fit one by one, and not together.
    const parts = partsOf(ROWS);
    const read = Buffer.byteLength([ROOT_RELATIONS, WORKBOOK, WORKBOOK_RELATIONS, SHEET].map((name) => parts.get(name) ?? "").join(""));
    const strings = parts.get(SHARED_STRINGS) ?? "";
    const spaces = (size: number): string => strings.replace("</sst>", `${" ".repeat(size - Buffer.byteLength(strings))}</sst>`);
    expect(refusal(spreadsheetOf(ROWS, { [SHARED_STRINGS]: spaces(MOST_UNPACKED_BYTES - read) }))).toBe("taken");
    expect(refusal(spreadsheetOf(ROWS, { [SHARED_STRINGS]: spaces(MOST_UNPACKED_BYTES - read + 1) }))).toBe(words);
    // It packs and unpacks 50 MB twice, which a busy computer needs more than Vitest's five seconds for.
  }, 60_000);

  it("is refused when a part unpacks to more, or to less, than the file says", () => {
    const more = damaged(`${SHEET} unpacks to more than the file says`);
    for (const size of [0, 1, 100]) {
      expect(refusal(withEntry(SHEET, { central: { size }, local: { size } })), String(size)).toBe(more);
    }
    const other = damaged(`${SHEET} is not what the file says of it`);
    expect(refusal(withEntry(SHEET, { central: { size: 100_000 }, local: { size: 100_000 } }))).toBe(other);
    expect(refusal(withEntry(SHEET, { stored: true, central: { size: 100 }, local: { size: 100 } }))).toBe(other);
  });

  it("is refused when a part has another checksum than the file says", () => {
    const crc = crc32("something else");
    for (const name of [ROOT_RELATIONS, WORKBOOK, WORKBOOK_RELATIONS, SHARED_STRINGS, SHEET]) {
      expect(refusal(withEntry(name, { central: { crc }, local: { crc } })), name).toBe(damaged(`${name} is not what the file says of it`));
    }
  });

  it("is refused when the two headers of a part differ", () => {
    const words = damaged(`its two headers of ${SHEET} differ`);
    for (const local of [{ name: "xl/worksheets/sheet2.xml" }, { name: "xl/worksheets/sheet1.xml.bak" }, { method: 0 }, { flags: 0x0800 }, { crc: 1 }, { size: 1 }, { packed: 1 }]) {
      expect(refusal(withEntry(SHEET, { local })), JSON.stringify(local)).toBe(words);
    }
    expect(refusal(withEntry(SHEET, { central: { offset: 1 } }))).toBe(words);
  });

  it("is refused when a header of a part, or its line in the directory, does not start as one", () => {
    const file = spreadsheetOf(ROWS);
    // The name stands after the 30 bytes of the one, and after the 46 of the other.
    for (const [at, what] of [
      [file.indexOf(SHEET) - 30, `its two headers of ${SHEET} differ`],
      [file.lastIndexOf(SHEET) - 46, "its directory does not fit the file"],
    ] as const) {
      expect(file.toString("latin1", at, at + 2)).toBe("PK");
      for (let byte = at; byte < at + 4; byte += 1) {
        const changed = Buffer.from(file);
        changed.writeUInt8(changed.readUInt8(byte) ^ 0x01, byte);
        expect(refusal(changed), `${what}, ${String(byte - at)}`).toBe(damaged(what));
      }
    }
  });

  it("is refused when two parts have one name, in any letter case", () => {
    for (const name of [SHEET, "xl/worksheets/SHEET1.xml"]) {
      expect(refusal(zipOf([...entriesOf(partsOf(ROWS)), { name, data: sheetXml("") }])), name).toBe(damaged("two of its parts have one name"));
    }
  });

  it("is refused when it is encrypted, in the ZIP64 form, or packed in another way", () => {
    expect(refusal(withEntry("[Content_Types].xml", { central: { flags: 1 }, local: { flags: 1 } }))).toBe("The spreadsheet is encrypted. Save it without a password.");
    const zip64 = `The spreadsheet is in the ZIP64 form, which the command does not read. ${SAVE_AGAIN}`;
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
    expect(refusal(withEntry(SHEET, { central: { method: 9 }, local: { method: 9 } }))).toBe(`The spreadsheet packs ${SHEET} in a way that the command does not read. ${SAVE_AGAIN}`);
  });

  it("is refused when it has a password or is in the old .xls form, which start with the same eight bytes", () => {
    const old = Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(504)]);
    const words = "The file is a spreadsheet with a password, or in the old .xls form. Save it as .xlsx, without a password.";
    expect(refusal(old)).toBe(words);
    expect(refusal(old.subarray(0, 8))).toBe(words);
  });

  it("is refused when its directory does not fit the file", () => {
    const words = damaged("its directory does not fit the file");
    const entries = entriesOf(partsOf(ROWS));
    const size = zipOf(entries).length;
    for (const end of [
      { disk: 1 },
      { directoryDisk: 1 },
      { entriesHere: 1 },
      { entries: 5, entriesHere: 5 },
      { entries: 7, entriesHere: 7 },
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
    for (const other of [zipOf([]), zipOf([{ name: "content.xml", data: "<a/>" }]), spreadsheetOf(ROWS, { [ROOT_RELATIONS]: undefined })]) {
      expect(refusal(other)).toBe(`The file is not a spreadsheet (.xlsx): it has no ${ROOT_RELATIONS}.`);
    }
    const document = (target: string): Record<string, string> => ({ [ROOT_RELATIONS]: rootRelationsXml(relationXml("rId1", "officeDocument", target)) });
    const none = "The file is not a spreadsheet (.xlsx): its main part is no workbook in XML.";
    expect(refusal(spreadsheetOf(ROWS, { ...document("word/document.xml"), "word/document.xml": "<w:document xmlns:w='x'/>" }))).toBe(none);
    expect(refusal(spreadsheetOf(ROWS, { ...document("xl/workbook.bin"), "xl/workbook.bin": "\u0000\u0001" }))).toBe(none);
    expect(refusal(spreadsheetOf(ROWS, document("https://example.com/workbook.xml")))).toBe(none);
    expect(withPart(ROOT_RELATIONS, rootRelationsXml(""))).toBe(none);
    expect(withPart(ROOT_RELATIONS, rootRelationsXml(relationXml("rId1", "officeDocument", WORKBOOK).repeat(2)))).toBe(none);
    expect(withPart(ROOT_RELATIONS, rootRelationsXml(relationXml("rId1", "officeDocument", WORKBOOK).replace("/>", ' TargetMode="External"/>')))).toBe(none);
    expect(withPart(WORKBOOK, undefined)).toBe(none);
    expect(withPart(WORKBOOK_RELATIONS, undefined)).toBe(damaged(`it has no ${WORKBOOK_RELATIONS}`));
    expect(withPart(SHEET, undefined)).toBe(damaged("its workbook names no sheet of the file"));
  });

  it("is refused when its workbook does not say in one way where its texts are", () => {
    const texts = (relations: string, others: Readonly<Record<string, string | undefined>> = {}): string => refusal(spreadsheetOf(ROWS, { [WORKBOOK_RELATIONS]: relationsXml(undefined, relations), ...others }));
    const one = relationXml("rId2", "sharedStrings", "sharedStrings.xml");
    const absent = damaged("its workbook names a list of texts that is not there");
    expect(withPart(SHARED_STRINGS, undefined)).toBe(absent);
    expect(texts(one.replace("/>", ' TargetMode="External"/>'), { [SHARED_STRINGS]: undefined })).toBe(absent);
    expect(texts(one + relationXml("rId3", "sharedStrings", "texts.xml"), { "xl/texts.xml": stringsXml(["<t>x</t>"]) })).toBe(damaged("its workbook names more than one list of texts"));
    // A list that nothing names, which a spreadsheet program would not show, is never read and never left out in silence.
    const unnamed = damaged(`it holds ${SHARED_STRINGS}, and its workbook does not name it`);
    expect(texts("")).toBe(unnamed);
    expect(texts(relationXml("rId2", "sharedStrings", "texts.xml"), { "xl/texts.xml": stringsXml(["<t>x</t>"]) })).toBe(unnamed);
    expect(texts("", { [SHARED_STRINGS]: undefined })).toBe(damaged("cell A1 names a text that is not there"));
  });
});

describe("the workbook of a spreadsheet", () => {
  it("has one sheet, and the refusal of more says what to do", () => {
    const copy = "Copy the sheet that is the chart to a new file, and save that file as .xlsx.";
    expect(withPart(WORKBOOK, workbookXml(["rId1", "rId2"]))).toBe(`The spreadsheet has 2 sheets. The command reads a file with one. ${copy}`);
    expect(withPart(WORKBOOK, workbookXml(["rId1", "rId2"], ["visible", "visible"]))).toBe(`The spreadsheet has 2 sheets. The command reads a file with one. ${copy}`);
    expect(withPart(WORKBOOK, workbookXml([]))).toBe("The spreadsheet has 0 sheets. The command reads a file with one.");
  });

  it("has no hidden sheet beside it, and the refusal says how many are hidden, since a spreadsheet program shows no tab for one", () => {
    const words = (hidden: string): string => `The spreadsheet has 3 sheets, and ${hidden} hidden. The command reads a file with one. Copy the sheet that is the chart to a new file, and save that file as .xlsx.`;
    const three = ["rId1", "rId2", "rId3"];
    expect(withPart(WORKBOOK, workbookXml(three, [undefined, "hidden"]))).toBe(words("1 of them is"));
    expect(withPart(WORKBOOK, workbookXml(three, ["veryHidden"]))).toBe(words("1 of them is"));
    expect(withPart(WORKBOOK, workbookXml(three, ["hidden", undefined, "veryHidden"]))).toBe(words("2 of them are"));
  });

  it("does not hide its one sheet", () => {
    const words = "The spreadsheet's one sheet is hidden. The command reads no sheet that a person does not see. Show it, and save the file.";
    for (const state of ["hidden", "veryHidden"]) {
      expect(withPart(WORKBOOK, workbookXml(["rId1"], [state])), state).toBe(words);
    }
    expect(withPart(WORKBOOK, workbookXml(["rId1"], ["visible"]))).toBe("taken");
  });

  it("names a sheet that is in the file", () => {
    const words = damaged("its workbook names no sheet of the file");
    const type = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
    const relation = (attributes: string): string => withPart(WORKBOOK_RELATIONS, relationsXml(`<Relationship ${attributes}/>`));
    expect(withPart(WORKBOOK, workbookXml(["rId2"]))).toBe(words);
    expect(withPart(WORKBOOK, workbookXml().replace("r:id", "r:other"))).toBe(words);
    expect(withPart(WORKBOOK, workbookXml().replace("r:id", 'x:id="rId1" r:id'))).toBe(words);
    expect(refusal(spreadsheetOf(ROWS, { [WORKBOOK]: workbookXml().replace("r:id", "r:other"), [WORKBOOK_RELATIONS]: relationsXml(`<Relationship Type="${type}" Target="worksheets/sheet1.xml"/>`) }))).toBe(words);
    for (const attributes of [
      `Id="rId1" Type="${type}" Target="worksheets/sheet2.xml"`,
      `Id="rId1" Type="${type}" Target="../worksheets/sheet1.xml"`,
      `Id="rId1" Type="${type}" Target="worksheets/sheet1.xml/.."`,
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
    expect(damagedSheet("worksheets/Sheet-1_b.xml")).toBe(damaged("xl/worksheets/Sheet-1_b.xml is not whole XML"));
    for (const target of ["worksheets/\u00C2\u009B2J.xml", "worksheets/a\nb.xml", "worksheets/a b.xml", `worksheets/${"a".repeat(101)}.xml`]) {
      expect(damagedSheet(target), JSON.stringify(target)).toBe(damaged("its workbook names no sheet of the file"));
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

  it("holds no hidden row, and none that has no height to show in", () => {
    const words = "Row 7 is hidden, or has no height. The command reads no row that a person does not see. Show it, or take it away, and save the file.";
    expect(withRows('<row r="7" hidden="1"><c r="A7"><v>1910</v></c></row>')).toBe(words);
    expect(withRows('<row r="7" hidden="true"/>')).toBe(words);
    // One pixel is 0.75 points, and Excel shows no row that has less.
    for (const height of ["0", "0.0", "0.2", "0.74", ""]) {
      expect(withRows(`<row r="7" ht="${height}" customHeight="1"><c r="A7"><v>1910</v></c></row>`), height).toBe(words);
    }
    expect(withRows('<row r="7" hidden="false"/><row r="8" hidden="0"/><row r="9" ht="0.75" customHeight="1"/><row r="10" ht="15"/>')).toBe("taken");
  });

  describe("with a value in a column that does not show", () => {
    const rows =
      '<row r="4"><c r="A4"><v>1</v></c><c r="D4" s="3"/><c r="E4" t="inlineStr"><is><t> </t></is></c><c r="AA4"><v>2</v></c></row><row r="5"><c r="C5"><v>3</v></c><c r="AA5"><v>4</v></c></row>';
    const words = (column: string): string => `Column ${column} is hidden, or has no width. The command reads no column that a person does not see. Show it, or take it away, and save the file.`;
    const withColumns = (columns: string): string => withPart(SHEET, sheetXml(rows, columns));

    it("is refused, by the letter of each such column, and one that holds no value is taken", () => {
      for (const hidden of ["1", "true"]) {
        expect(withColumns(`<col min="3" max="3" width="9" hidden="${hidden}"/>`)).toBe(words("C"));
      }
      expect(withColumns('<col min="1" max="1" width="9"/><col min="3" max="16384" width="9" hidden="1"/>')).toBe(`${words("C")}\n${words("AA")}`);
      expect(withColumns('<col min="27" max="27" hidden="1"/><col min="1" max="2" hidden="1"/>')).toBe(`${words("A")}\n${words("AA")}`);
      expect(withColumns('<col min="2" max="2" hidden="1"/><col min="4" max="26" hidden="1"/><col min="28" max="16384" hidden="true"/>')).toBe("taken");
      expect(withColumns('<col min="1" max="16384" width="9" hidden="0"/><col min="1" max="16384" width="9" hidden="false"/>')).toBe("taken");
    });

    it("is refused also when the column is not marked as hidden and has no width, as Excel shows none", () => {
      // One pixel is about 0.08 characters. Excel gives a column with no width in the file the width 0.
      for (const width of ['width="0"', 'width="0.0" customWidth="1"', 'width="0.07"', 'width=""', ""]) {
        expect(withColumns(`<col min="3" max="4" ${width}/>`), width).toBe(words("C"));
        expect(withColumns(`<col min="4" max="26" ${width}/>`), width).toBe("taken");
      }
      expect(withColumns('<col min="1" max="16384" width="0.08" customWidth="1"/>')).toBe("taken");
    });

    it("is refused also when the sheet gives the columns that it does not name no width", () => {
      const withDefault = (width: string, columns = '<col min="1" max="3" width="9"/>'): string =>
        withPart(SHEET, sheetXml(rows, columns).replace("<cols>", `<sheetFormatPr defaultRowHeight="15"${width}/><cols>`));
      expect(withDefault(' defaultColWidth="0"')).toBe(words("AA"));
      expect(withDefault(' defaultColWidth="0"', '<col min="1" max="1" width="9"/><col min="27" max="27" width="9"/>')).toBe(words("C"));
      expect(withDefault(' defaultColWidth="0.08"')).toBe("taken");
      expect(withDefault("")).toBe("taken");
    });

    it("is refused as damaged when it does not say which columns it means, or means more than there are", () => {
      for (const place of ["", 'min="3"', 'max="3"', 'min="0" max="3"', 'min="4" max="3"', 'min="x" max="3"', 'min="2.5" max="3"']) {
        for (const look of ['hidden="1"', 'width="9"']) {
          expect(withColumns(`<col ${place} ${look}/>`), `${place} ${look}`).toBe(damaged("it says how a column looks and not which"));
        }
      }
      expect(withColumns('<col min="2" max="2" hidden="1"/>'.repeat(16_384))).toBe("taken");
      expect(withColumns('<col min="2" max="2" hidden="1"/>'.repeat(16_385))).toBe(damaged("it says how more columns look than a sheet has"));
    });
  });

  describe("with merged cells", () => {
    const rows =
      '<row r="7"><c r="B7"><v>1</v></c><c r="C7"><v>2</v></c><c r="D7"><v>3</v></c></row>' +
      '<row r="8"><c r="B8"><v>4</v></c><c r="C8" s="1"/><c r="D8" t="inlineStr"><is><t> \u00A0\n</t></is></c></row><row r="12"><c r="C12"><v>5</v></c><c r="AA12"><v>6</v></c></row>';
    const words = (...places: readonly string[]): string =>
      places
        .map((place) => `Cell ${place} holds a value and is merged with the cells beside or above it, so the value does not show. Unmerge them, take away what should not count, and save the file.`)
        .join("\n");
    const merging = (...ranges: readonly string[]): string => withPart(SHEET, sheetXml(rows, undefined, ranges));

    it("is refused for each value that they cover, by its cell", () => {
      expect(merging("B7:D7")).toBe(words("C7", "D7"));
      expect(merging("B7:B8")).toBe(words("B8"));
      expect(merging("B7:C8")).toBe(words("C7", "B8"));
      expect(merging("A1:XFD1048576")).toBe(words("B7", "C7", "D7", "B8", "C12", "AA12"));
      expect(merging("A9:C12")).toBe(words("C12"));
      expect(merging("C8:C12")).toBe(words("C12"));
      // Two ranges, whatever their order in the file and also when one lies in the other.
      expect(merging("C12:AA12", "B7:C7")).toBe(words("C7", "AA12"));
      expect(merging("B7:B20", "B7:C7")).toBe(words("C7", "B8"));
      expect(merging("B7:C7", "C7:C12", "B7:B7")).toBe(words("C7", "C12"));
    });

    it("may be written with the signs of a fixed place, and from any of its corners", () => {
      expect(merging("$B$7:$D$7")).toBe(words("C7", "D7"));
      expect(merging("D7:B7")).toBe(words("C7", "D7"));
      expect(merging("C8:B7")).toBe(words("C7", "B8"));
    });

    it("is taken when they cover nothing but empty cells and white space", () => {
      expect(merging("A1:D6")).toBe("taken");
      expect(merging("D7:D11", "C8:D8", "B8:B11", "A12:B12", "D12:Z12", "C12:C30", "AA12:XFD12")).toBe("taken");
      expect(merging("B7", "C7:C7")).toBe("taken");
    });

    it("is refused when it does not say in a form that the reader knows which cells are merged, and when there are more than a chart has", () => {
      const form = `The sheet merges cells, and says in no form that the command reads which they are. ${SAVE_AGAIN}`;
      for (const range of ["", "B7:", ":D7", "B7:D7:E7", "7:7", "B:D", "b7:d7", "B7 D7", "B0:D0", "B7:ABCD7", "Blad1!B7:D7"]) {
        expect(merging(range), range).toBe(form);
      }
      expect(withPart(SHEET, sheetXml(rows, undefined, ["x"]).replace('ref="x"', ""))).toBe(form);
      expect(MOST_MERGED).toBe(20_000);
      const many = (count: number): string => merging(...Array.from({ length: count }, (_, index) => `A${String(index + 100)}:XFD${String(index + 100)}`));
      expect(many(MOST_MERGED)).toBe("taken");
      expect(many(MOST_MERGED + 1)).toBe("The sheet merges cells in more than 20000 places.");
    });

    it("names what a hidden column holds as well, all at once", () => {
      expect(withPart(SHEET, sheetXml(rows, '<col min="27" max="27" hidden="1"/>', ["B7:D7"]))).toBe(
        `Column AA is hidden, or has no width. The command reads no column that a person does not see. Show it, or take it away, and save the file.\n${words("C7", "D7")}`,
      );
    });
  });

  it("holds only texts and numbers", () => {
    const cells = ['t="b"><v>1</v>', 't="e"><v>#REF!</v>', 't="str"><is><t>x</t></is>', 't="d"><v>2026-01-02</v>', 't="S"><v>0</v>', 't="inlineStr"><v>x</v>', 't="s"><is><t>x</t></is>', "><is><t>x</t></is>"];
    for (const cell of [...cells, "><v>x</v>", "><v>0x10</v>", "><v>1 0</v>", "><v>\u00A01</v>", "><v>1e999</v>", "><v>Infinity</v>", "><v>1,5</v>"]) {
      expect(withRows(`<row r="2"><c r="B2" ${cell}</c></row>`), cell).toBe(
        "Cell B2 holds neither a text nor a number that the command can read. Type in a spreadsheet program what should stand there, and save the file as .xlsx.",
      );
    }
  });

  it("says in true words that it does not take a text of the form that a formula gives, or a row or a cell with no place that it reads", () => {
    expect(withRows('<row r="9"><c r="B9" t="str"><v>x</v></c></row>')).toBe(`Cell B9 holds a text in a form that the command does not read. ${SAVE_AGAIN}`);
    for (const [rows, words] of [
      ["<row/>", "The first row"],
      ['<row r="3"/><row><c r="A4"/></row>', "The row after row 3"],
      ['<row r="4"><c><v>1</v></c></row>', "The first cell of row 4"],
      ['<row r="3"><c r="B3"/></row><row r="4"><c><v>1</v></c></row>', "The first cell of row 4"],
      ['<row r="4"><c r="AB4"/><c t="n"/></row>', "The cell after AB4"],
      // One that is there, and in another form. Excel opens some of these.
      ...["", "0", "01", " 1", "x", "1.0", "12345678"].map((number) => [`<row r="${number}"/>`, "The first row"] as const),
      ['<row r="3"/><row r="04"/>', "The row after row 3"],
      ...["", "a4", "$A$4", "4A", "A", "A04", "ABCD4", "\u00C54"].map((place) => [`<row r="4"><c r="${place}"><v>1</v></c></row>`, "The first cell of row 4"] as const),
      ['<row r="4"><c r="A4"/><c r="b4"/></row>', "The cell after A4"],
    ] as const) {
      expect(withRows(rows), rows).toBe(`${words} is written without a ${words.includes("cell") ? "place" : "number"} that the command reads. ${SAVE_AGAIN}`);
    }
  });

  it("holds one value in each cell", () => {
    for (const cell of ["><v>1</v><v>2</v>", 't="inlineStr"><is><t>a</t></is><is><t>b</t></is>']) {
      expect(withRows(`<row r="2"><c r="B2" ${cell}</c></row>`), cell).toBe(damaged("cell B2 holds two values"));
    }
  });

  it("names only texts that are there", () => {
    for (const index of ["5", "99999999999", "-1", "1.0", "1 1", "x", "length"]) {
      expect(withRows(`<row r="2"><c r="B2" t="s"><v>${index}</v></c></row>`), index).toBe(damaged("cell B2 names a text that is not there"));
    }
    expect(withRows('<row r="2"><c r="B2" t="s"><v>4</v></c></row>')).toBe("taken");
  });

  it("holds no character that is written as an escape of the spreadsheet's own", () => {
    const words =
      "Cell A1 holds a character that is written as _x000D_ or the like, which the command does not read. It may show as a line break of another kind. " +
      "Open the file in a spreadsheet program, type the line break in the cell again, and save the file as .xlsx.";
    for (const text of ["Verktyg_x000D_\ni boden", "_x005F_", "a_xABcd_b"]) {
      expect(refusal(spreadsheetOf([{ row: 1, cells: { A: text } }])), text).toBe(words);
      expect(refusal(spreadsheetOf([{ row: 1, cells: { A: text } }], {}, { inline: true, runs: true })), text).toBe(words);
    }
    for (const text of ["_x00D_", "x000D_", "_x000G_", "_X000D_"]) {
      expect(refusal(spreadsheetOf([{ row: 1, cells: { A: text } }])), text).toBe("taken");
    }
  });

  it("has a text that many cells share looked through once for an escape", () => {
    const long = "a".repeat(MOST_TEXT);
    const file = spreadsheetOf(Array.from({ length: 50 }, (_, index) => ({ row: index + 1, cells: { A: long, B: long } })));
    const test = vi.spyOn(RegExp.prototype, "test");
    try {
      expect(read(file)).toHaveLength(50);
      expect(test.mock.calls.filter(([text]) => text === long)).toHaveLength(1);
    } finally {
      test.mockRestore();
    }
  });

  it("holds no text that is longer than a cell can hold", () => {
    expect(MOST_TEXT).toBe(32_767);
    const long = "a".repeat(MOST_TEXT);
    const cell = "Cell A1 holds more than 32767 characters, which is more than a cell can hold.";
    const shared = `${SHARED_STRINGS} holds a text of more than 32767 characters, which is more than a cell can hold.`;
    for (const [writing, words] of [
      [{}, shared],
      [{ inline: true }, cell],
    ] as const) {
      expect(read(spreadsheetOf([{ row: 1, cells: { A: long } }], {}, writing))).toEqual([{ row: 1, cells: { A: long } }]);
      expect(refusal(spreadsheetOf([{ row: 1, cells: { A: `${long}b` } }], {}, writing))).toBe(words);
    }
    // In runs, each of them short, and a text that no cell names.
    const runs = `<r><t>${long}</t></r><r><t>b</t></r>`;
    expect(withPart(SHARED_STRINGS, stringsXml([...ROWS.map(() => "<t>x</t>"), "<t>x</t>", "<t>x</t>", runs]))).toBe(shared);
    expect(withRows(`<row r="1"><c r="A1" t="inlineStr"><is>${runs}</is></c></row>`)).toBe(cell);
    expect(withRows(`<row r="1"><c r="A1"><v>1.${"0".repeat(MOST_TEXT)}</v></c></row>`)).toBe(cell);
  });

  it("has its rows and cells in order, each once and each in its place", () => {
    const words = damaged("its rows and cells are not in order");
    for (const rows of [
      '<row r="2"/><row r="1"/>',
      '<row r="2"/><row r="2"/>',
      '<row r="1"><c r="A2"><v>1</v></c></row>',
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
    const words = (name: string): string => `${name} holds something that the command does not read. ${SAVE_AGAIN}`;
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
    // Elements of another namespace, which a spreadsheet program does not show, and one that takes the namespace of the sheet's own away.
    const sheet = (rows: string): string => withPart(SHEET, sheetXml(rows).replace("<worksheet ", '<worksheet xmlns:x14ac="http://example.com/other" '));
    for (const rows of [
      '<x14ac:row r="1"><x14ac:c r="A1"><x14ac:v>1130</x14ac:v></x14ac:c></x14ac:row>',
      '<row r="1"><x14ac:c r="A1"><v>1130</v></x14ac:c></row>',
      '<row r="1"><c r="A1"><x14ac:v>1130</x14ac:v></c></row>',
      '<row r="1"><c r="A1" t="inlineStr"><x14ac:is><t>a</t></x14ac:is></c></row>',
      '<row r="1"><c r="A1" t="inlineStr"><is><x14ac:t>a</x14ac:t></is></c></row>',
      '<row r="1" xmlns="http://example.com/other"><c r="A1"><v>1130</v></c></row>',
    ]) {
      expect(sheet(rows), rows).toBe(words(SHEET));
    }
    const prefixed = '<x:worksheet xmlns:x="http://example.com/main"><x:sheetData><row r="1"/></x:sheetData></x:worksheet>';
    expect(withPart(SHEET, prefixed)).toBe(words(SHEET));
    expect(withPart(SHARED_STRINGS, stringsXml([]).replace("</sst>", '<x:si xmlns:x="http://example.com/other"><x:t>a</x:t></x:si></sst>'))).toBe(words(SHARED_STRINGS));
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
    for (const name of [ROOT_RELATIONS, WORKBOOK, WORKBOOK_RELATIONS, SHARED_STRINGS, SHEET]) {
      expect(withPart(name, (parts.get(name) ?? "").replace("?>", `?>${doctype}`)), name).toBe(`${name} holds a DOCTYPE, which the command does not read.`);
    }
  });

  it("is refused when it is not in UTF-8", () => {
    const words = `${SHEET} is not in UTF-8. ${SAVE_AGAIN}`;
    const sheet = sheetXml("");
    expect(refusal(withEntry(SHEET, { data: Buffer.from(sheet.replace("<sheetPr/>", "<!-- å -->"), "latin1") }))).toBe(words);
    expect(refusal(withEntry(SHEET, { data: Buffer.from(`\u{FEFF}${sheet}`, "utf16le") }))).toBe(words);
    expect(withPart(SHEET, sheet.replace("UTF-8", "ISO-8859-1"))).toBe(words);
    expect(withPart(SHEET, sheet.replace(' encoding="UTF-8"', ""))).toBe("taken");
  });

  it("is refused when it is not whole", () => {
    const words = damaged(`${SHEET} is not whole XML`);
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
      "<x:a/>",
      "<a><x:b/></a>",
      '<a><x:b xmlns:x="http://example.com/other"/><x:b/></a>',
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

  it("has at most 1,000,000 elements, attributes, references and carriage returns in each part, also where they say nothing", () => {
    expect(MOST_MARKUP).toBe(1_000_000);
    // The sheet's own: 7 elements and their 6 attributes, and the carriage return after its first line. Then what is added here, one and `count` times.
    const own = 14;
    const words = (name: string): string => `${name} holds more than 1000000 elements, attributes, references and carriage returns.`;
    for (const [before, one, after] of [
      ['<a b=""/>', "<a/>", ""],
      ['<a b="', "&amp;", '"/>'],
      ["<a><b/>", "&#x20;", "</a>"],
      ["<a><b/>", "\r\n", "</a>"],
      ["<a><b/><![CDATA[", "\r", "]]></a>"],
    ] as const) {
      const withMany = (count: number): string => withPart(SHEET, sheetXml("").replace("</worksheet>", `${before}${one.repeat(count - own - 2)}${after}</worksheet>`));
      expect(withMany(MOST_MARKUP), one).toBe("taken");
      expect(withMany(MOST_MARKUP + 1), one).toBe(words(SHEET));
    }
    expect(withPart(WORKBOOK, workbookXml().replace("</sheets>", `${"<sheet/>".repeat(MOST_MARKUP)}</sheets>`))).toBe(words(WORKBOOK));
    // A million of them are read eleven times, which a busy computer needs more than Vitest's five seconds for.
  }, 240_000);

  it("is read in little memory, also when it fills the 50 MB that a file may unpack to with what a text writes in another way", async () => {
    const full = (parts: Readonly<Record<string, string>>): Buffer => {
      const [[name, xml] = ["", ""]] = Object.entries(parts);
      const others = [...partsOf(ROWS)].reduce((sum, [part, data]) => sum + (part === name ? 0 : Buffer.byteLength(data)), 0);
      const [before = "", unit = "", after = ""] = xml.split("@");
      const count = Math.floor((MOST_UNPACKED_BYTES - others - Buffer.byteLength(before + after)) / unit.length);
      return spreadsheetOf(ROWS, { [name]: `${before}${unit.repeat(count)}${after}` });
    };
    const many = "holds more than 1000000 elements, attributes, references and carriage returns.";
    const forms: readonly (readonly [string, Readonly<Record<string, string>>, string])[] = [
      ["references that are none", { [SHEET]: sheetXml("@&#@") }, damaged(`${SHEET} is not whole XML`)],
      ["references in an attribute", { [SHEET]: sheetXml("").replace("<sheetPr/>", '<sheetPr a="@&amp;@"/>') }, `${SHEET} ${many}`],
      ["references in a shared text", { [SHARED_STRINGS]: stringsXml(["<t>@&amp;@</t>"]) }, `${SHARED_STRINGS} ${many}`],
      ["carriage returns between two elements", { [SHEET]: sheetXml("@\r@") }, `${SHEET} ${many}`],
      ["carriage returns in a CDATA", { [SHARED_STRINGS]: stringsXml(["<t><![CDATA[@\r@]]></t>"]) }, `${SHARED_STRINGS} ${many}`],
    ];
    for (const [form, parts, words] of forms) {
      const file = full(parts);
      expect(file.length, form).toBeLessThan(100_000);
      // The file's texts take about 100 MB. A reader that first looked for every place in a text would need 2,000 MB or more.
      expect(await refusalWithin(400, file), form).toBe(words);
    }
  }, 300_000);

  it("is refused when an element stands under names of more than 500 characters", () => {
    const words = `${SHEET} holds something that the command does not read. ${SAVE_AGAIN}`;
    const inside = (xml: string): string => withPart(SHEET, sheetXml("").replace("</worksheet>", `${xml}</worksheet>`));
    // /worksheet/ is 11 characters of the 500.
    expect(inside(`<${"a".repeat(489)}/>`)).toBe("taken");
    expect(inside(`<${"a".repeat(490)}/>`)).toBe(words);
    expect(inside(`<${"a".repeat(240)}><${"b".repeat(248)}/></${"a".repeat(240)}>`)).toBe("taken");
    expect(inside(`<${"a".repeat(240)}><${"b".repeat(249)}/></${"a".repeat(240)}>`)).toBe(words);
  });

  it("is refused when an attribute has a name of more than 500 characters", () => {
    const words = `${SHEET} holds something that the command does not read. ${SAVE_AGAIN}`;
    const inside = (attribute: string): string => withPart(SHEET, sheetXml("").replace("</worksheet>", `<a ${attribute}/></worksheet>`));
    expect(inside(`${"b".repeat(500)}="c"`)).toBe("taken");
    expect(inside(`${"b".repeat(501)}="c"`)).toBe(words);
    expect(inside(`xmlns:${"b".repeat(494)}="c"`)).toBe("taken");
    expect(inside(`xmlns:${"b".repeat(495)}="c"`)).toBe(words);
  });

  it("is read once and in one pass, however it is made to be slow", () => {
    // Read in one pass, each takes a second or two at most. A reader that went back over what it has read would need minutes, and gigabytes for the names.
    const large = 1_000_000;
    const cells = (type: string): string => Array.from({ length: 20_000 }, (_, row) => `<row r="${String(row + 1)}">${["A", "B", "C", "D"].map((column) => `<c r="${column}${String(row + 1)}"${type}><v>0</v></c>`).join("")}</row>`).join("");
    const long = "a".repeat(large / 2);
    const nested = Array.from({ length: 98 }, (_, index) => `<${long}${String(index)}>`);
    const namespaces = Array.from({ length: 40_000 }, (_, index) => ` xmlns:a${String(index)}="b"`).join("");
    const ids = {
      [WORKBOOK]: workbookXml().replace('r:id="rId1"', Array.from({ length: large / 10 }, (_, index) => `a${String(index)}:id="x"`).join(" ")),
      [WORKBOOK_RELATIONS]: relationsXml('<Relationship Id="y"/>'.repeat(large / 10)),
    };
    const longAttributes = Array.from({ length: 1_000 }, (_, index) => ` xmlns:${"a".repeat(16_384)}${String(index).padStart(3, "0")}="b"`).join("");
    const forms: readonly (readonly [string, Readonly<Record<string, string>>, string])[] = [
      ["spaces in an element", { [SHEET]: `<a ${" ".repeat(large)}b/>` }, "is not whole XML"],
      ["a long name", { [SHEET]: `<${"a".repeat(large)} /` }, "is not whole XML"],
      ["bare &", { [SHEET]: `<a>${"&".repeat(large)}</a>` }, "is not whole XML"],
      ["comments that never end", { [SHEET]: `<a>${"<!--".repeat(large / 4)}</a>` }, "is not whole XML"],
      ["elements that never end", { [SHEET]: `<a>${"<b>".repeat(large / 4)}` }, "is not whole XML"],
      ["an attribute that never ends", { [SHEET]: `<a b="${"&amp;".repeat(large / 5)}` }, "is not whole XML"],
      ["a text that many cells share", { [SHARED_STRINGS]: stringsXml([`<t>${"a".repeat(large)}</t>`]), [SHEET]: sheetXml(cells(' t="s"')) }, "holds a text of more than 32767 characters"],
      // Each of them is short enough for a cell. A look for the white space last in it that starts anew at each space would take seconds for each.
      ["white space inside many texts", { [SHARED_STRINGS]: stringsXml(Array.from({ length: 20 }, () => `<t>a${" ".repeat(32_000)}b</t>`)) }, "taken"],
      ["the longest text, shared by many cells", { [SHARED_STRINGS]: stringsXml([`<t>${"a".repeat(MOST_TEXT)}</t>`]), [SHEET]: sheetXml(cells(' t="s"')) }, "taken"],
      ["many elements in one with a long name", { [SHEET]: `<worksheet><${long}>${"<c/>".repeat(large / 2)}</${long}></worksheet>` }, "holds something that the command does not read"],
      ["long names in each other", { [SHEET]: `<worksheet>${nested.join("")}` }, "holds something that the command does not read"],
      ["many long names of attributes, which V8 gives one hash", { [WORKBOOK]: workbookXml().replace("<sheets>", `<sheets${longAttributes}>`) }, "holds something that the command does not read"],
      ["many ids of one sheet, and many relations", ids, "its workbook names no sheet of the file"],
      ["many elements that each say what a prefix stands for, inside one that says it of many", { [SHEET]: `<worksheet${namespaces}>${'<b xmlns:x="c"/>'.repeat(40_000)}</worksheet>` }, "taken"],
      ["many elements whose prefix stands for a long namespace, which is the sheet's own", { [SHEET]: `<worksheet xmlns="${long.repeat(2)}" xmlns:x="${long.repeat(2)}">${"<x:c/>".repeat(large / 2)}</worksheet>` }, "taken"],
    ];
    for (const [form, parts, words] of forms) {
      const file = zipOf(entriesOf(partsOf(ROWS)).map((entry) => ({ ...entry, ...(parts[entry.name] === undefined ? {} : { data: parts[entry.name] ?? "", bytes: deflateRawSync(parts[entry.name] ?? "") }) })));
      const from = performance.now();
      expect(refusal(file), form).toContain(words);
      expect(performance.now() - from, form).toBeLessThan(20_000);
    }
    // The limit is each form's own, above, and not the test's five seconds, which a busy computer needs for them all.
  }, 280_000);
});
