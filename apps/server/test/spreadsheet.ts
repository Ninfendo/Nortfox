// SPDX-License-Identifier: AGPL-3.0-only

// Spreadsheets for the tests of the chart's load: a small writer of the ZIP
// and the XML of an .xlsx file. A test builds each of its files with it, so
// none is in the repository. Each header of the ZIP can be told to say
// something else than the truth, and each part can be replaced.

import { crc32, deflateRawSync } from "node:zlib";

/** What the two headers of a ZIP entry say of it. */
export interface ZipHeader {
  readonly name: string;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly packed: number;
  readonly size: number;
  readonly offset: number;
}

/** An entry of a ZIP file. `local` and `central` are what each header says in place of the truth. */
export interface ZipEntry {
  readonly name: string;
  readonly data: Buffer | string;
  /** Kept as it is, with no packing. */
  readonly stored?: boolean;
  /** The packed bytes, in place of what deflate makes of the data. */
  readonly bytes?: Buffer;
  readonly local?: Partial<ZipHeader>;
  readonly central?: Partial<ZipHeader>;
  /** The extra field of each header, which a spreadsheet program may fill with bytes of its own, and the comment that the directory has of it. */
  readonly localExtra?: Buffer;
  readonly centralExtra?: Buffer;
  readonly comment?: string;
}

/** What the end record says in place of the truth, the comment after it, and what stands between it and the directory. */
export interface ZipEnd {
  readonly entries?: number;
  readonly entriesHere?: number;
  readonly disk?: number;
  readonly directoryDisk?: number;
  readonly directorySize?: number;
  readonly directoryOffset?: number;
  readonly comment?: string;
  readonly before?: Buffer;
}

function u16(value: number): Buffer {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16LE(value);
  return bytes;
}

function u32(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

/** A ZIP file of these entries. */
export function zipOf(entries: readonly ZipEntry[], end: ZipEnd = {}): Buffer {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const data = Buffer.from(entry.data);
    const bytes = entry.bytes ?? (entry.stored === true ? data : deflateRawSync(data));
    const truth: ZipHeader = { name: entry.name, flags: 0, method: entry.stored === true ? 0 : 8, crc: crc32(data), packed: bytes.length, size: data.length, offset };
    const local = { ...truth, ...entry.local };
    const central = { ...truth, ...entry.central };
    const localName = Buffer.from(local.name);
    const centralName = Buffer.from(central.name);
    const { localExtra = Buffer.alloc(0), centralExtra = Buffer.alloc(0) } = entry;
    const comment = Buffer.from(entry.comment ?? "");
    const file = Buffer.concat([
      ...[u32(0x04034b50), u16(20), u16(local.flags), u16(local.method), u32(0), u32(local.crc), u32(local.packed), u32(local.size), u16(localName.length), u16(localExtra.length)],
      localName,
      localExtra,
      bytes,
    ]);
    files.push(file);
    directory.push(
      Buffer.concat([
        ...[u32(0x02014b50), u16(20), u16(20), u16(central.flags), u16(central.method), u32(0), u32(central.crc), u32(central.packed), u32(central.size)],
        ...[u16(centralName.length), u16(centralExtra.length), u16(comment.length), u16(0), u16(0), u32(0), u32(central.offset)],
        centralName,
        centralExtra,
        comment,
      ]),
    );
    offset += file.length;
  }
  const size = directory.reduce((sum, each) => sum + each.length, 0);
  const comment = Buffer.from(end.comment ?? "");
  return Buffer.concat([
    ...files,
    ...directory,
    end.before ?? Buffer.alloc(0),
    ...[u32(0x06054b50), u16(end.disk ?? 0), u16(end.directoryDisk ?? 0), u16(end.entriesHere ?? entries.length), u16(end.entries ?? entries.length)],
    ...[u32(end.directorySize ?? size), u32(end.directoryOffset ?? offset), u16(comment.length)],
    comment,
  ]);
}

/** A row of a sheet: its number, and its cells by their columns. */
export interface Row {
  readonly row: number;
  readonly cells: Readonly<Record<string, string | number>>;
}

/** How the writer writes the texts: each in the sheet itself or in the list that the cells share, and whole or in runs of one character. */
export interface Writing {
  readonly inline?: boolean;
  readonly runs?: boolean;
}

/** `text` as XML: a carriage return as a reference, since a reader of XML takes a bare one for a line feed. */
export function xmlText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\r", "&#13;");
}

/** The inside of a text: whole, or in runs. */
function textXml(text: string, { runs = false }: Writing): string {
  const one = (part: string): string => `<t xml:space="preserve">${xmlText(part)}</t>`;
  return runs ? Array.from(text, (part) => `<r><rPr><b/></rPr>${one(part)}</r>`).join("") : one(text);
}

const PROLOG = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** The names of the parts that a reader reads. */
export const ROOT_RELATIONS = "_rels/.rels";
export const WORKBOOK = "xl/workbook.xml";
export const WORKBOOK_RELATIONS = "xl/_rels/workbook.xml.rels";
export const SHARED_STRINGS = "xl/sharedStrings.xml";
export const SHEET = "xl/worksheets/sheet1.xml";

/** The workbook of these sheets, each with the id of its relation, and with its state when it has one: hidden, or veryHidden for one that no menu shows. */
export function workbookXml(relations: readonly string[] = ["rId1"], states: readonly (string | undefined)[] = []): string {
  const sheets = relations
    .map((id, index) => {
      const state = states[index];
      return `<sheet name="Blad${String(index + 1)}" sheetId="${String(index + 1)}"${state === undefined ? "" : ` state="${state}"`} r:id="${id}"/>`;
    })
    .join("");
  return `${PROLOG}<workbook ${MAIN} xmlns:r="${RELATIONS}"><bookViews><workbookView/></bookViews><sheets>${sheets}</sheets></workbook>`;
}

/** A relation of this type to this part. */
export function relationXml(id: string, type: string, target: string): string {
  return `<Relationship Id="${id}" Type="${RELATIONS}/${type}" Target="${target}"/>`;
}

/** A part of relations. */
function relationsPart(relations: string): string {
  return `${PROLOG}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relations}</Relationships>`;
}

/** The relations of the file itself, which name its workbook. */
export function rootRelationsXml(workbook = relationXml("rId1", "officeDocument", WORKBOOK)): string {
  return relationsPart(`<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>${workbook}`);
}

/** The relations of a workbook: the one to its sheet and the one to the list of shared texts, unless the test gives others. */
export function relationsXml(sheet = relationXml("rId1", "worksheet", "worksheets/sheet1.xml"), texts = relationXml("rId2", "sharedStrings", "sharedStrings.xml")): string {
  return relationsPart(`${relationXml("rId9", "styles", "styles.xml")}${sheet}${texts}`);
}

/** The list of shared texts, from the inside of each. */
export function stringsXml(texts: readonly string[]): string {
  return `${PROLOG}<sst ${MAIN} count="${String(texts.length)}" uniqueCount="${String(texts.length)}">${texts.map((text) => `<si>${text}</si>`).join("")}</sst>`;
}

/** A sheet, from the inside of its sheetData and of its cols, and with these ranges of merged cells. */
export function sheetXml(rows: string, columns = '<col min="1" max="1" width="9"/>', merged: readonly string[] = []): string {
  const ranges = merged.map((range) => `<mergeCell ref="${range}"/>`).join("");
  return (
    `${PROLOG}<worksheet ${MAIN}><sheetPr/><dimension ref="A1:D9"/><cols>${columns}</cols><sheetData>${rows}</sheetData>` +
    `${ranges === "" ? "" : `<mergeCells count="${String(merged.length)}">${ranges}</mergeCells>`}<pageMargins left="0.7"/></worksheet>`
  );
}

/** The parts of a spreadsheet with these rows, by their names, which a test may replace before it packs them. */
export function partsOf(rows: readonly Row[], writing: Writing = {}): Map<string, string> {
  const texts: string[] = [];
  const shared = new Map<string, number>();
  const cell = (reference: string, value: string | number): string => {
    if (typeof value === "number") {
      return `<c r="${reference}" s="1"><v>${String(value)}</v></c>`;
    }
    if (writing.inline === true) {
      return `<c r="${reference}" t="inlineStr"><is>${textXml(value, writing)}</is></c>`;
    }
    const index = shared.get(value) ?? texts.push(textXml(value, writing)) - 1;
    shared.set(value, index);
    return `<c r="${reference}" s="1" t="s"><v>${String(index)}</v></c>`;
  };
  const sheet = rows
    .map(({ row, cells }) => {
      const written = Object.entries(cells).map(([column, value]) => cell(`${column}${String(row)}`, value));
      return `<row r="${String(row)}" spans="1:4">${written.join("")}</row>`;
    })
    .join("");
  return new Map([
    ["[Content_Types].xml", `${PROLOG}<Types/>`],
    [ROOT_RELATIONS, rootRelationsXml()],
    [WORKBOOK, workbookXml()],
    [WORKBOOK_RELATIONS, writing.inline === true ? relationsXml(undefined, "") : relationsXml()],
    ...(writing.inline === true ? [] : [[SHARED_STRINGS, stringsXml(texts)] as const]),
    [SHEET, sheetXml(sheet)],
  ]);
}

/** Parts as the entries of a ZIP file. */
export function entriesOf(parts: ReadonlyMap<string, string>): ZipEntry[] {
  return [...parts].map(([name, data]) => ({ name, data }));
}

/** A spreadsheet with these rows, and with the parts that the test replaces: undefined takes one away. */
export function spreadsheetOf(rows: readonly Row[], replaced: Readonly<Record<string, string | undefined>> = {}, writing: Writing = {}): Buffer {
  const parts = partsOf(rows, writing);
  for (const [name, data] of Object.entries(replaced)) {
    if (data === undefined) {
      parts.delete(name);
    } else {
      parts.set(name, data);
    }
  }
  return zipOf(entriesOf(parts));
}
