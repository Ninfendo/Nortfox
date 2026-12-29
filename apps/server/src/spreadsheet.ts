// SPDX-License-Identifier: AGPL-3.0-only

// Reads a spreadsheet, an .xlsx file, into rows: its bytes, a ZIP file of XML
// parts, and the texts and numbers of its one sheet. It takes only what the
// publisher's chart of accounts needs (account-chart-spreadsheet.ts), with
// node:zlib and no package: the command that uses it runs once per install,
// over a file that the operator chose.
//
// What it does not know, it refuses with a ChartFileRefusal, and never leaves
// it out in silence: more sheets than one, a formula, a hidden row, a value
// that is no text and no number, a character that is written as an escape of
// the spreadsheet's own (_x000D_), encryption, the ZIP64 form and a DOCTYPE.
// The rest of a spreadsheet, such as its colours, its column widths and its
// merged cells, says nothing of a value, and is passed by.
//
// The file may be damaged, or made to do harm. So each size and each offset
// is checked before it is used, both headers of a part must agree, a part is
// never unpacked past the size that the file gives it, and all of them
// together never past MOST_UNPACKED_BYTES. A name in the file is only looked
// up, and never used as a path. No entity but XML's own is read. The XML is
// read in one pass, with no recursion.

import { crc32, inflateRawSync } from "node:zlib";
import { ChartFileRefusal, checkFileSize } from "./chart-file.ts";

/** The most bytes that the parts of a spreadsheet may unpack to, all together: 50 MB. */
export const MOST_UNPACKED_BYTES = 50_000_000;

/** The most rows of the sheet. */
export const MOST_ROWS = 20_000;

/** A row of the sheet that the file has, by its number. `cells` holds each value by its column, A to XFD, and nothing for an empty cell. */
export interface SheetRow {
  readonly number: number;
  readonly cells: ReadonlyMap<string, string | number>;
}

function refuse(problem: string): never {
  throw new ChartFileRefusal([problem]);
}

function damaged(what: string): never {
  return refuse(`The spreadsheet is damaged: ${what}.`);
}

// The ZIP file ----------------------------------------------------------------------------------

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_RECORD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;

/** The lengths of the records, without their names, extra fields and comments. */
const LOCAL_LENGTH = 30;
const CENTRAL_LENGTH = 46;
const END_LENGTH = 22;
const ZIP64_LOCATOR_LENGTH = 20;

/** The longest comment after the end record. */
const COMMENT_MAX = 0xffff;

/** A count or a size that says that the true one stands in a ZIP64 record. */
const IN_ZIP64 = 0xffffffff;
const COUNT_IN_ZIP64 = 0xffff;

/** The flags of an entry that matter here: it is encrypted, and its checksum and sizes follow it. */
const ENCRYPTED = 0x0001;
const SIZES_FOLLOW = 0x0008;

const STORED = 0;
const DEFLATED = 8;

/** An entry of the ZIP file, as the directory has it. */
interface Entry {
  readonly name: string;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly packed: number;
  readonly size: number;
  readonly offset: number;
}

/** Whether a file is a ZIP file, as every .xlsx file is, by its first four bytes. */
export function isZip(file: Buffer): boolean {
  return file.length >= 4 && file.readUInt32LE(0) === LOCAL_HEADER;
}

/** Where the end record is: the last one whose comment ends with the file. */
function endOf(file: Buffer): number {
  for (let at = file.length - END_LENGTH; at >= Math.max(0, file.length - END_LENGTH - COMMENT_MAX); at -= 1) {
    if (file.readUInt32LE(at) === END_RECORD && at + END_LENGTH + file.readUInt16LE(at + 20) === file.length) {
      return at;
    }
  }
  return damaged("it has no end, as a file that was cut short");
}

/** The parts of a spreadsheet, which it unpacks as they are read. */
class Parts {
  readonly #file: Buffer;
  /** Where the directory starts, and so where the parts end. */
  readonly #directory: number;
  readonly #entries: ReadonlyMap<string, Entry>;
  /** How many bytes the parts that are left may unpack to. */
  #left = MOST_UNPACKED_BYTES;

  constructor(file: Buffer) {
    this.#file = file;
    const end = endOf(file);
    const entries = file.readUInt16LE(end + 10);
    const size = file.readUInt32LE(end + 12);
    this.#directory = file.readUInt32LE(end + 16);
    const locator = end - ZIP64_LOCATOR_LENGTH;
    if (entries === COUNT_IN_ZIP64 || size === IN_ZIP64 || this.#directory === IN_ZIP64 || (locator >= 0 && file.readUInt32LE(locator) === ZIP64_LOCATOR)) {
      refuse("The spreadsheet is in the ZIP64 form, which the command does not read.");
    }
    const disks = file.readUInt32LE(end + 4);
    if (disks !== 0 || file.readUInt16LE(end + 8) !== entries || this.#directory + size !== end) {
      misfit();
    }
    this.#entries = entriesOf(file.subarray(this.#directory, end), entries);
  }

  /** The text of a part, or undefined when the file does not have it. */
  text(name: string): string | undefined {
    const entry = this.#entries.get(name.toLowerCase());
    return entry?.name === name ? textOf(name, this.#unpack(entry)) : undefined;
  }

  #unpack(entry: Entry): Buffer {
    const { name, method, size, crc } = entry;
    if (size > this.#left) {
      refuse(`The spreadsheet unpacks to more than ${String(MOST_UNPACKED_BYTES / 1_000_000)} MB.`);
    }
    this.#left -= size;
    const packed = this.#packed(entry);
    if (method !== STORED && method !== DEFLATED) {
      refuse(`The spreadsheet packs ${name} in a way that the command does not read.`);
    }
    const data = method === STORED ? packed : inflate(name, packed, size);
    if (data.length !== size || crc32(data) !== crc) {
      damaged(`${name} is not what the file says of it`);
    }
    return data;
  }

  /** The bytes of an entry as they stand in the file, after its own header, which has to say what the directory says. */
  #packed({ name, flags, method, crc, packed, size, offset }: Entry): Buffer {
    const file = this.#file;
    if (offset + LOCAL_LENGTH > this.#directory) {
      misfit();
    }
    const nameLength = file.readUInt16LE(offset + 26);
    const nameAt = offset + LOCAL_LENGTH;
    const start = nameAt + nameLength + file.readUInt16LE(offset + 28);
    const sizes = [crc, packed, size].every((value, index) => file.readUInt32LE(offset + 14 + 4 * index) === value);
    const same =
      file.readUInt32LE(offset) === LOCAL_HEADER &&
      file.readUInt16LE(offset + 6) === flags &&
      file.readUInt16LE(offset + 8) === method &&
      file.toString("latin1", nameAt, nameAt + nameLength) === name &&
      (sizes || (flags & SIZES_FOLLOW) !== 0);
    if (!same) {
      damaged(`its two headers of ${name} differ`);
    }
    if (start + packed > this.#directory) {
      misfit();
    }
    return file.subarray(start, start + packed);
  }
}

function misfit(): never {
  return damaged("its directory does not fit the file");
}

/** The entries of a ZIP file's directory, by their names in small letters: a spreadsheet tells no two parts apart by the letter case. */
function entriesOf(directory: Buffer, count: number): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  let at = 0;
  for (let index = 0; index < count; index += 1) {
    if (at + CENTRAL_LENGTH > directory.length || directory.readUInt32LE(at) !== CENTRAL_HEADER) {
      misfit();
    }
    const nameEnd = at + CENTRAL_LENGTH + directory.readUInt16LE(at + 28);
    const entry: Entry = {
      // The names that are looked up are in ASCII, the same in every encoding of a name.
      name: directory.toString("latin1", at + CENTRAL_LENGTH, nameEnd),
      flags: directory.readUInt16LE(at + 8),
      method: directory.readUInt16LE(at + 10),
      crc: directory.readUInt32LE(at + 16),
      packed: directory.readUInt32LE(at + 20),
      size: directory.readUInt32LE(at + 24),
      offset: directory.readUInt32LE(at + 42),
    };
    if ((entry.flags & ENCRYPTED) !== 0) {
      refuse("The spreadsheet is encrypted. Save it without a password.");
    }
    if ([entry.packed, entry.size, entry.offset].includes(IN_ZIP64)) {
      refuse("The spreadsheet is in the ZIP64 form, which the command does not read.");
    }
    const key = entry.name.toLowerCase();
    if (entries.has(key)) {
      damaged("two of its parts have one name");
    }
    entries.set(key, entry);
    at = nameEnd + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
  }
  if (at !== directory.length) {
    misfit();
  }
  return entries;
}

/** Unpacks a part, and stops once it is larger than the file says. */
function inflate(name: string, packed: Buffer, size: number): Buffer {
  try {
    return inflateRawSync(packed, { maxOutputLength: Math.max(1, size) });
  } catch (error) {
    return damaged(`${name} ${(error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? "unpacks to more than the file says" : "does not unpack"}`);
  }
}

// The XML ---------------------------------------------------------------------------------------

/** The encoding that an XML declaration names. */
const ENCODING = /^<\?xml[^>]*\sencoding\s*=\s*["']([^"']*)/;

/** A part's bytes as text: every part is in UTF-8. */
function textOf(name: string, data: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return refuse(`${name} is not in UTF-8.`);
  }
  if ((ENCODING.exec(text)?.[1] ?? "utf-8").toLowerCase() !== "utf-8") {
    refuse(`${name} is not in UTF-8.`);
  }
  return text;
}

/** How deep the elements of a part may stand inside each other. A spreadsheet's go to about ten. */
const DEPTH_MAX = 100;

/** An element that starts or ends, or a text, each with the path of the element that it is or stands in: /worksheet/sheetData/row, by the names without their prefixes. */
type XmlToken =
  | { readonly kind: "start"; readonly path: string; readonly attributes: ReadonlyMap<string, string> }
  | { readonly kind: "text"; readonly path: string; readonly text: string }
  | { readonly kind: "end"; readonly path: string };

const NAME = /[^\s=/<>"']+/y;
const ATTRIBUTE = /\s+([^\s=/<>"']+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;

/** XML's own named characters. */
const NAMED: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Whether XML may hold this character. */
function isXmlCharacter(code: number): boolean {
  return code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
}

/** The tokens of a part's XML, in its order. It refuses what is not whole XML, and a DOCTYPE. */
function* tokensOf(name: string, xml: string): Generator<XmlToken, void, undefined> {
  const broken = (): never => damaged(`${name} is not whole XML`);
  const lines = (text: string): string => text.replaceAll(/\r\n?/g, "\n");
  const characters = (text: string): string =>
    lines(text).replaceAll(/&(?:#x([0-9A-Fa-f]+)|#([0-9]+)|(amp|lt|gt|quot|apos));|&/g, (_whole, hex?: string, decimal?: string, named?: string) => {
      const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
      return NAMED[named ?? ""] ?? (isXmlCharacter(code) ? String.fromCodePoint(code) : broken());
    });
  /** Where the next `mark` ends, from `from` on. */
  const after = (mark: string, from: number): number => {
    const found = xml.indexOf(mark, from);
    return found === -1 ? broken() : found + mark.length;
  };
  // The elements that are open: the name of each as it is written, and its path.
  const open: { readonly written: string; readonly path: string }[] = [];
  let roots = 0;
  let at = 0;
  while (at < xml.length) {
    const path = open.at(-1)?.path ?? "";
    if (!xml.startsWith("<", at)) {
      const end = xml.indexOf("<", at);
      const text = characters(xml.slice(at, end === -1 ? xml.length : end));
      at += end === -1 ? xml.length : end - at;
      if (path !== "") {
        yield { kind: "text", path, text };
      } else if (text.trim() !== "") {
        broken();
      }
    } else if (xml.startsWith("<!--", at)) {
      at = after("-->", at + 4);
    } else if (xml.startsWith("<?", at)) {
      at = after("?>", at + 2);
    } else if (xml.startsWith("<![CDATA[", at)) {
      const end = after("]]>", at + 9);
      if (path === "") {
        broken();
      }
      yield { kind: "text", path, text: lines(xml.slice(at + 9, end - 3)) };
      at = end;
    } else if (xml.startsWith("<!", at)) {
      refuse(`${name} holds a DOCTYPE, which the command does not read.`);
    } else if (xml.startsWith("</", at)) {
      const end = after(">", at);
      if (open.pop()?.written !== xml.slice(at + 2, end - 1).trimEnd()) {
        broken();
      }
      at = end;
      yield { kind: "end", path };
    } else {
      NAME.lastIndex = at + 1;
      const written = NAME.exec(xml)?.[0] ?? broken();
      at += 1 + written.length;
      const attributes = new Map<string, string>();
      ATTRIBUTE.lastIndex = at;
      for (let found = ATTRIBUTE.exec(xml); found !== null; found = ATTRIBUTE.exec(xml)) {
        const [whole, key = "", double, single = ""] = found;
        if (attributes.has(key)) {
          broken();
        }
        attributes.set(key, characters(double ?? single));
        at += whole.length;
      }
      const end = after(">", at);
      const rest = xml.slice(at, end - 1);
      const empty = rest.endsWith("/");
      if ((empty ? rest.slice(0, -1) : rest).trim() !== "") {
        broken();
      }
      at = end;
      const own = `${path}/${written.slice(written.indexOf(":") + 1)}`;
      roots += path === "" ? 1 : 0;
      yield { kind: "start", path: own, attributes };
      if (empty) {
        yield { kind: "end", path: own };
      } else if (open.push({ written, path: own }) > DEPTH_MAX) {
        broken();
      }
    }
  }
  if (open.length > 0 || roots !== 1) {
    broken();
  }
}

// The workbook ----------------------------------------------------------------------------------

const WORKBOOK = "xl/workbook.xml";
const RELATIONS = "xl/_rels/workbook.xml.rels";
const SHARED_STRINGS = "xl/sharedStrings.xml";

/** The part of a sheet, as the file names it. A refusal shows it, so it is a plain path (chart-file.ts). */
const SHEET_NAME = /^[A-Za-z0-9_./-]{1,100}$/;

/** The attributes of each element with this path. */
function elementsAt(name: string, xml: string, path: string): ReadonlyMap<string, string>[] {
  const found: ReadonlyMap<string, string>[] = [];
  for (const token of tokensOf(name, xml)) {
    if (token.kind === "start" && token.path === path) {
      found.push(token.attributes);
    }
  }
  return found;
}

/** The name of the part that holds the workbook's one sheet. */
function sheetName(workbook: string, relations: string): string {
  const sheets = elementsAt(WORKBOOK, workbook, "/workbook/sheets/sheet");
  const [sheet, ...more] = sheets;
  if (sheet === undefined || more.length > 0) {
    return refuse(`The spreadsheet has ${String(sheets.length)} sheets. The command reads a file with one.`);
  }
  // The relation's id has the prefix that the workbook gives the relations' namespace, most often r:id.
  const id = [...sheet].find(([key]) => key.endsWith(":id"))?.[1];
  const [relation, ...others] = elementsAt(RELATIONS, relations, "/Relationships/Relationship").filter((each) => each.get("Id") === id);
  const target = relation?.get("Target") ?? "";
  if (others.length > 0 || relation?.get("Type")?.endsWith("/worksheet") !== true || relation.get("TargetMode") === "External" || !SHEET_NAME.test(target)) {
    noSheet();
  }
  return target.startsWith("/") ? target.slice(1) : `xl/${target}`;
}

function noSheet(): never {
  return damaged("its workbook names no sheet of the file");
}

// The sheet -------------------------------------------------------------------------------------

/** What may stand inside a text, by the path from it. How a text is pronounced (rPh, phoneticPr) and how a run looks (rPr) are no part of it. */
const INSIDE_TEXT: readonly (readonly [string, readonly string[]])[] = [
  ["", ["t", "r", "rPh", "phoneticPr"]],
  ["/t", []],
  ["/r", ["t", "rPr"]],
  ["/r/t", []],
];

const SHARED_TEXT = "/sst/si";
const ROW = "/worksheet/sheetData/row";
const CELL = `${ROW}/c`;
const VALUE = `${CELL}/v`;
const FORMULA = `${CELL}/f`;
const INLINE_TEXT = `${CELL}/is`;

/** What may stand inside each element that holds the texts and the values, by its path. In any other element, the reader passes by what it does not know. */
const INSIDE: ReadonlyMap<string, readonly string[]> = new Map([
  ["/sst", ["si"]],
  ...INSIDE_TEXT.map(([path, names]) => [`${SHARED_TEXT}${path}`, names] as const),
  ["/worksheet/sheetData", ["row"]],
  [ROW, ["c"]],
  [CELL, ["v", "is"]],
  [VALUE, []],
  ...INSIDE_TEXT.map(([path, names]) => [`${INLINE_TEXT}${path}`, names] as const),
]);

/** Refuses an element, or a text, that could hold a part of a value that the reader would leave out. */
function checkKnown(name: string, token: XmlToken): void {
  const { path } = token;
  const slash = path.lastIndexOf("/");
  const known = token.kind === "text" ? !INSIDE.has(path) || token.text.trim() === "" : INSIDE.get(path.slice(0, slash))?.includes(path.slice(slash + 1)) !== false;
  if (!known) {
    refuse(`${name} holds something that the command does not read.`);
  }
}

/** The texts that the cells share, in their order. */
function sharedTexts(xml: string): string[] {
  const texts: string[] = [];
  let text = "";
  for (const token of tokensOf(SHARED_STRINGS, xml)) {
    if (token.kind === "end") {
      if (token.path === SHARED_TEXT) {
        texts.push(text);
        text = "";
      }
    } else if (token.kind === "text" && (token.path === `${SHARED_TEXT}/t` || token.path === `${SHARED_TEXT}/r/t`)) {
      text += token.text;
    } else {
      checkKnown(SHARED_STRINGS, token);
    }
  }
  return texts;
}

/** A row's number, and a cell's place, as the file writes them. */
const ROW_NUMBER = /^[1-9][0-9]{0,6}$/;
const PLACE = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/;

/** A number as a spreadsheet writes it. */
const NUMBER = /^-?[0-9]+(?:\.[0-9]+)?(?:[Ee][+-]?[0-9]+)?$/;

/** A character written as an escape of the spreadsheet's own: _x000D_ for a carriage return. */
const ESCAPE = /_x[0-9A-Fa-f]{4}_/;

/** A cell that is being read: where it is, its type, whether it has a value, and the value as it is written. */
interface OpenCell {
  readonly place: string;
  readonly column: string;
  readonly type: string;
  filled: boolean;
  value: string;
}

/** The value of a cell, from its type and its value as it is written. */
function valueOf({ place, type, value }: OpenCell, texts: readonly string[]): string | number {
  if (type === "n") {
    const number = Number(value);
    return NUMBER.test(value) && Number.isFinite(number) ? number : noValue(place);
  }
  const text = type === "s" ? (/^[0-9]+$/.test(value) ? texts[Number(value)] : undefined) : value;
  if (text === undefined) {
    return damaged(`cell ${place} names a text that is not there`);
  }
  if (ESCAPE.test(text)) {
    refuse(`Cell ${place} holds a character written as _x000D_ or the like, which the command does not read.`);
  }
  return text;
}

function noValue(place: string): never {
  return refuse(`Cell ${place} is neither a text nor a number.`);
}

/** The number of the row that starts, which comes after the row `before`. */
function rowNumber(attributes: ReadonlyMap<string, string>, before: number): number {
  const number = attributes.get("r") ?? "";
  if (!ROW_NUMBER.test(number) || Number(number) <= before) {
    outOfOrder();
  }
  if (attributes.get("hidden") === "1" || attributes.get("hidden") === "true") {
    refuse(`Row ${number} is hidden. The command reads no row that a person does not see.`);
  }
  return Number(number);
}

/** The cell that starts, which stands in `row` and after the cell in the column `before`. */
function cellAt(attributes: ReadonlyMap<string, string>, row: number, before: string): OpenCell {
  const place = attributes.get("r") ?? "";
  const [, column = "", number = ""] = PLACE.exec(place) ?? [];
  // Z comes before AA.
  if (Number(number) !== row || column.length < before.length || (column.length === before.length && column <= before)) {
    outOfOrder();
  }
  return { place, column, type: attributes.get("t") ?? "n", filled: false, value: "" };
}

function outOfOrder(): never {
  return damaged("its rows and cells are not in order");
}

/** The rows of a sheet. */
function sheetRows(name: string, xml: string, texts: readonly string[]): SheetRow[] {
  const rows: SheetRow[] = [];
  let row = 0;
  let cells = new Map<string, string | number>();
  let cell: OpenCell = { place: "", column: "", type: "", filled: false, value: "" };
  for (const token of tokensOf(name, xml)) {
    const { path } = token;
    if (token.kind === "text") {
      if (path === VALUE || path === `${INLINE_TEXT}/t` || path === `${INLINE_TEXT}/r/t`) {
        cell.value += token.text;
      } else {
        checkKnown(name, token);
      }
    } else if (token.kind === "end") {
      if (path === CELL && cell.filled) {
        cells.set(cell.column, valueOf(cell, texts));
      }
    } else if (path === ROW) {
      row = rowNumber(token.attributes, row);
      cells = new Map();
      cell = { ...cell, column: "" };
      if (rows.push({ number: row, cells }) > MOST_ROWS) {
        refuse(`The sheet has more than ${String(MOST_ROWS)} rows.`);
      }
    } else if (path === CELL) {
      cell = cellAt(token.attributes, row, cell.column);
    } else if (path === FORMULA) {
      refuse(`Cell ${cell.place} holds a formula. The command reads only texts and numbers.`);
    } else if (path === VALUE || path === INLINE_TEXT) {
      if (path === VALUE ? cell.type !== "n" && cell.type !== "s" : cell.type !== "inlineStr") {
        noValue(cell.place);
      }
      if (cell.filled) {
        damaged(`cell ${cell.place} holds two values`);
      }
      cell.filled = true;
    } else {
      checkKnown(name, token);
    }
  }
  return rows;
}

/** The rows of a spreadsheet's one sheet, in their order. A row that the file does not have is not there. It throws a ChartFileRefusal for a file that it does not take. */
export function readSpreadsheet(file: Buffer): SheetRow[] {
  checkFileSize(file);
  const parts = new Parts(file);
  const workbook = parts.text(WORKBOOK);
  if (workbook === undefined) {
    return refuse(`The file is not a spreadsheet (.xlsx): it has no ${WORKBOOK}.`);
  }
  const relations = parts.text(RELATIONS);
  if (relations === undefined) {
    return damaged(`it has no ${RELATIONS}`);
  }
  const name = sheetName(workbook, relations);
  const texts = sharedTexts(parts.text(SHARED_STRINGS) ?? "<sst/>");
  const sheet = parts.text(name);
  return sheet === undefined ? noSheet() : sheetRows(name, sheet, texts);
}
