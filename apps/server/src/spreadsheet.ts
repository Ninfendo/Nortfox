// SPDX-License-Identifier: AGPL-3.0-only

// Reads a spreadsheet, an .xlsx file, into rows: its bytes, a ZIP file of XML
// parts, and the texts and numbers of its one sheet. It takes only what the
// publisher's chart of accounts needs (account-chart-spreadsheet.ts), with
// node:zlib and no package: the command that uses it runs once per install,
// over a file that the operator chose.
//
// What it does not know, it refuses with a ChartFileRefusal, and never leaves
// it out in silence: more sheets than one, a formula, a hidden row, a value
// in a hidden column, a value that is no text and no number, a character that
// is written as an escape of the spreadsheet's own (_x000D_), encryption, the
// ZIP64 form and a DOCTYPE. The rest of a spreadsheet, such as its colours,
// its column widths and its merged cells, says nothing of a value, and is
// passed by.
//
// It reads what a spreadsheet program shows: the workbook, the sheet and the
// list of shared texts that the file's relations name, whatever other parts
// it holds, and in each of them the elements of the part's own namespace.
//
// The file may be damaged, or made to do harm. So each size and each offset
// is checked before it is used, both headers of a part must agree, a part is
// never unpacked past the size that the file gives it, and all of them
// together never past MOST_UNPACKED_BYTES. A name in the file is only looked
// up, and never used as a path. No entity but XML's own is read. The XML is
// read in one pass, with no recursion, and the work of each element has a
// bound: the elements of a part, their names and a text each have a most, and
// a text that many cells share is looked through once.

import { crc32, inflateRawSync } from "node:zlib";
import { ChartFileRefusal, checkFileSize } from "./chart-file.ts";

/** The most bytes that the parts of a spreadsheet may unpack to, all together: 50 MB. */
export const MOST_UNPACKED_BYTES = 50_000_000;

/** The most rows of the sheet. */
export const MOST_ROWS = 20_000;

/** The most elements and attributes of one part. A sheet of MOST_ROWS rows with four cells each has about half as many. */
export const MOST_ELEMENTS = 1_000_000;

/** The most characters of a text, and of a number as it is written: what a cell of a spreadsheet can hold. */
export const MOST_TEXT = 32_767;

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

/** Refuses a file that is sound and in a form that the reader does not take, and says how the operator gets it in one that it takes. */
function otherForm(what: string): never {
  return refuse(`${what} Open the file in a spreadsheet program and save it again as .xlsx.`);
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

/** How a file in Microsoft's older form starts: a spreadsheet of the .xls form, and an .xlsx file that has a password. */
const OLDER_FORM = Buffer.from("d0cf11e0a1b11ae1", "hex");

function isOlderForm(file: Buffer): boolean {
  return file.subarray(0, OLDER_FORM.length).equals(OLDER_FORM);
}

/** Whether a file is a spreadsheet, by its first bytes: a ZIP file, as every .xlsx file is, or one in the older form, which readSpreadsheet refuses in words that help. */
export function isSpreadsheet(file: Buffer): boolean {
  return (file.length >= 4 && file.readUInt32LE(0) === LOCAL_HEADER) || isOlderForm(file);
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
      zip64();
    }
    const disks = file.readUInt32LE(end + 4);
    if (disks !== 0 || file.readUInt16LE(end + 8) !== entries || this.#directory + size !== end) {
      misfit();
    }
    this.#entries = entriesOf(file.subarray(this.#directory, end), entries);
  }

  /** Whether the file has a part of this name. */
  has(name: string): boolean {
    return this.#entries.has(name.toLowerCase());
  }

  /** The text of a part, or undefined when the file does not have it. */
  text(name: string): string | undefined {
    const entry = this.#entries.get(name.toLowerCase());
    return entry === undefined ? undefined : textOf(name, this.#unpack(entry));
  }

  #unpack(entry: Entry): Buffer {
    const { name, method, size, crc } = entry;
    if (size > this.#left) {
      refuse(`The spreadsheet unpacks to more than ${String(MOST_UNPACKED_BYTES / 1_000_000)} MB.`);
    }
    this.#left -= size;
    const packed = this.#packed(entry);
    if (method !== STORED && method !== DEFLATED) {
      otherForm(`The spreadsheet packs ${name} in a way that the command does not read.`);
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

function zip64(): never {
  return otherForm("The spreadsheet is in the ZIP64 form, which the command does not read.");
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
      zip64();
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
    return otherForm(`${name} is not in UTF-8.`);
  }
  if ((ENCODING.exec(text)?.[1] ?? "utf-8").toLowerCase() !== "utf-8") {
    otherForm(`${name} is not in UTF-8.`);
  }
  return text;
}

/** How deep the elements of a part may stand inside each other. A spreadsheet's go to about ten. */
const DEPTH_MAX = 100;

/** The most characters of an element's path. A spreadsheet's own have about a hundred. */
const PATH_MAX = 500;

type Attributes = ReadonlyMap<string, string>;

/**
 * An element that starts or ends, or a text, each with the path of the
 * element that it is or stands in: /worksheet/sheetData/row, by the names
 * without their prefixes. An element of another namespace than the part's
 * root has its whole name there, after a colon: /worksheet/:x14ac:row. So it
 * has no path that the reader knows.
 */
type XmlToken =
  | { readonly kind: "start"; readonly path: string; readonly parent: string; readonly name: string; readonly attributes: Attributes }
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
  let count = 0;
  /** Counts an element or an attribute. */
  const tally = (): void => {
    count += 1;
    if (count > MOST_ELEMENTS) {
      refuse(`${name} holds more than ${String(MOST_ELEMENTS)} elements and attributes.`);
    }
  };
  // The elements that are open: the name of each as it is written, and its path.
  const open: { readonly written: string; readonly path: string }[] = [];
  // The root's prefix, and the namespace that it stands for.
  let root: { readonly prefix: string; readonly namespace: string | undefined } | undefined;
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
      tally();
      at += 1 + written.length;
      const attributes = new Map<string, string>();
      ATTRIBUTE.lastIndex = at;
      for (let found = ATTRIBUTE.exec(xml); found !== null; found = ATTRIBUTE.exec(xml)) {
        const [whole, key = "", double, single = ""] = found;
        if (attributes.has(key)) {
          broken();
        }
        tally();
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
      if (path.length + 1 + written.length > PATH_MAX) {
        unread(name);
      }
      const colon = written.indexOf(":");
      const prefix = written.slice(0, Math.max(0, colon));
      const namespace = attributes.get(prefix === "" ? "xmlns" : `xmlns:${prefix}`);
      root ??= { prefix, namespace };
      const local = prefix === root.prefix && (namespace ?? root.namespace) === root.namespace ? written.slice(colon + 1) : `:${written}`;
      const own = `${path}/${local}`;
      roots += path === "" ? 1 : 0;
      yield { kind: "start", path: own, parent: path, name: local, attributes };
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

function unread(name: string): never {
  return refuse(`${name} holds something that the command does not read.`);
}

// The workbook ----------------------------------------------------------------------------------

/** The relations of the file itself, which name its main part. */
const ROOT_RELATIONS = "_rels/.rels";

/** Where a spreadsheet program puts the list of shared texts. The workbook's relations say where it is. */
const SHARED_STRINGS = "xl/sharedStrings.xml";

/** A part as a relation names it. A refusal shows it, so it is a plain path (chart-file.ts). */
const PART_NAME = /^[A-Za-z0-9_./-]{1,100}$/;

/** A relation of a part to another: the last word of its type, such as worksheet, and the name of the other part. The name is undefined for one that is outside the file or is no plain path. */
interface Relation {
  readonly id: string | undefined;
  readonly type: string;
  readonly part: string | undefined;
}

/** The attributes of each element with this path. */
function elementsAt(name: string, xml: string, path: string): Attributes[] {
  const found: Attributes[] = [];
  for (const token of tokensOf(name, xml)) {
    if (token.kind === "start" && token.path === path) {
      found.push(token.attributes);
    }
  }
  return found;
}

/** The relations in the part `name`, of a part that stands in `folder`. */
function relationsIn(name: string, xml: string, folder: string): Relation[] {
  return elementsAt(name, xml, "/Relationships/Relationship").map((relation) => {
    const target = relation.get("Target") ?? "";
    const inFile = relation.get("TargetMode") !== "External" && PART_NAME.test(target);
    return {
      id: relation.get("Id"),
      // A type is an address, which starts in another way in the strict form of the format.
      type: relation.get("Type")?.split("/").at(-1) ?? "",
      part: !inFile ? undefined : target.startsWith("/") ? target.slice(1) : `${folder}${target}`,
    };
  });
}

/** The workbook, which is the main part of the file: its name and its XML. */
function workbookOf(parts: Parts): { readonly name: string; readonly xml: string } {
  const root = parts.text(ROOT_RELATIONS);
  if (root === undefined) {
    return refuse(`The file is not a spreadsheet (.xlsx): it has no ${ROOT_RELATIONS}.`);
  }
  const [main, ...others] = relationsIn(ROOT_RELATIONS, root, "").filter(({ type }) => type === "officeDocument");
  // The main part of a spreadsheet in the .xlsb form is xl/workbook.bin, and that of a text document has another root.
  const name = main?.part?.toLowerCase().endsWith(".xml") === true && others.length === 0 ? main.part : undefined;
  const xml = name === undefined ? undefined : parts.text(name);
  if (name === undefined || xml === undefined || elementsAt(name, xml, "/workbook").length === 0) {
    return refuse("The file is not a spreadsheet (.xlsx): its main part is no workbook in XML.");
  }
  return { name, xml };
}

/** The name of the part that holds the workbook's one sheet. */
function sheetName(workbook: { readonly name: string; readonly xml: string }, relations: readonly Relation[]): string {
  const sheets = elementsAt(workbook.name, workbook.xml, "/workbook/sheets/sheet");
  const [sheet, ...more] = sheets;
  if (sheet === undefined || more.length > 0) {
    return refuse(`The spreadsheet has ${String(sheets.length)} sheets. The command reads a file with one.`);
  }
  // The relation's id has the prefix that the workbook gives the relations' namespace, most often r:id.
  const ids: readonly (string | undefined)[] = [...sheet].filter(([key]) => key.endsWith(":id")).map(([, id]) => id);
  const [relation, ...others] = relations.filter(({ id }) => ids.includes(id));
  if (ids.length !== 1 || others.length > 0 || relation?.type !== "worksheet" || relation.part === undefined) {
    return noSheet();
  }
  return relation.part;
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

/** Refuses an element that starts, or a text, that could hold a part of a value that the reader would leave out. */
function checkKnown(name: string, token: Exclude<XmlToken, { readonly kind: "end" }>): void {
  const known = token.kind === "text" ? !INSIDE.has(token.path) || token.text.trim() === "" : INSIDE.get(token.parent)?.includes(token.name) !== false;
  if (!known) {
    unread(name);
  }
}

/** A character written as an escape of the spreadsheet's own: _x000D_ for a carriage return. */
const ESCAPE = /_x[0-9A-Fa-f]{4}_/;

/** A text of a cell, and whether it holds an escape. A list's text is looked through once, however many cells name it. */
interface CellText {
  readonly text: string;
  readonly escaped: boolean;
}

function cellText(text: string): CellText {
  return { text, escaped: ESCAPE.test(text) };
}

/** Refuses a value that is longer than a cell can hold. `place` starts the sentence about it. */
function checkLength(value: string, place: string): void {
  if (value.length > MOST_TEXT) {
    refuse(`${place} more than ${String(MOST_TEXT)} characters, which is more than a cell can hold.`);
  }
}

/** The texts that the cells share, in their order, from the part `name`. */
function sharedTexts(name: string, xml: string): CellText[] {
  const texts: CellText[] = [];
  let text = "";
  for (const token of tokensOf(name, xml)) {
    if (token.kind === "end") {
      if (token.path === SHARED_TEXT) {
        texts.push(cellText(text));
        text = "";
      }
    } else if (token.kind === "text" && (token.path === `${SHARED_TEXT}/t` || token.path === `${SHARED_TEXT}/r/t`)) {
      text += token.text;
      checkLength(text, `${name} holds a text of`);
    } else {
      checkKnown(name, token);
    }
  }
  return texts;
}

/** The shared texts of the file, from the one part that the workbook names for them. A workbook with no such list names none. */
function textsOf(parts: Parts, relations: readonly Relation[]): CellText[] {
  const [relation, ...others] = relations.filter(({ type }) => type === "sharedStrings");
  if (others.length > 0) {
    damaged("its workbook names more than one list of texts");
  }
  if (parts.has(SHARED_STRINGS) && relation?.part?.toLowerCase() !== SHARED_STRINGS.toLowerCase()) {
    damaged(`it holds ${SHARED_STRINGS}, and its workbook does not name it`);
  }
  if (relation === undefined) {
    return [];
  }
  const { part } = relation;
  const xml = part === undefined ? undefined : parts.text(part);
  return part === undefined || xml === undefined ? damaged("its workbook names a list of texts that is not there") : sharedTexts(part, xml);
}

/** A row's number, and a cell's place, as the file writes them. */
const ROW_NUMBER = /^[1-9][0-9]{0,6}$/;
const PLACE = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/;

/** A number as a spreadsheet writes it. */
const NUMBER = /^-?[0-9]+(?:\.[0-9]+)?(?:[Ee][+-]?[0-9]+)?$/;

/** A cell that is being read: where it is, its type, whether it has a value, and the value as it is written. */
interface OpenCell {
  readonly place: string;
  readonly column: string;
  readonly type: string;
  filled: boolean;
  value: string;
}

/** The value of a cell, from its type and its value as it is written. */
function valueOf({ place, type, value }: OpenCell, texts: readonly CellText[]): string | number {
  if (type === "n") {
    const number = Number(value);
    return NUMBER.test(value) && Number.isFinite(number) ? number : noValue(place);
  }
  const found = type === "s" ? (/^[0-9]+$/.test(value) ? texts[Number(value)] : undefined) : cellText(value);
  if (found === undefined) {
    return damaged(`cell ${place} names a text that is not there`);
  }
  if (found.escaped) {
    // To save the file again is not enough: the character stays in the cell.
    refuse(
      `Cell ${place} holds a character that is written as _x000D_ or the like, which the command does not read. It may show as a line break of another kind. ` +
        "Open the file in a spreadsheet program, type the line break in the cell again, and save the file as .xlsx.",
    );
  }
  return found.text;
}

function noValue(place: string): never {
  return refuse(`Cell ${place} is neither a text nor a number.`);
}

/** Whether a row or the columns of a col are hidden. */
function isHidden(attributes: Attributes): boolean {
  return ["1", "true"].includes(attributes.get("hidden") ?? "");
}

/** What the command says of a hidden row or column. */
function hiddenWords(what: "row" | "column", place: string): string {
  return `${what === "row" ? "Row" : "Column"} ${place} is hidden. The command reads no ${what} that a person does not see. Show it, or take it away, and save the file.`;
}

/** The most columns of a sheet, A to XFD. */
const MOST_COLUMNS = 16_384;

/** Hidden columns, from the number of the first to that of the last. */
interface Columns {
  readonly min: number;
  readonly max: number;
}

function columnsOf(attributes: Attributes): Columns {
  const [min = NaN, max = NaN] = ["min", "max"].map((name) => Number(attributes.get(name)));
  return min >= 1 && min <= max ? { min, max } : damaged("it hides a column and does not say which");
}

/** A column's number: 1 for A, 26 for Z and 27 for AA. */
function columnNumber(column: string): number {
  return Array.from(column).reduce((number, letter) => 26 * number + letter.charCodeAt(0) - 64, 0);
}

/** Refuses each hidden column that holds a value. */
function checkColumns(hidden: readonly Columns[], used: ReadonlySet<string>): void {
  const found = [...used]
    .map((column) => ({ column, number: columnNumber(column) }))
    .filter(({ number }) => hidden.some(({ min, max }) => min <= number && number <= max))
    .sort((one, other) => one.number - other.number);
  if (found.length > 0) {
    throw new ChartFileRefusal(found.map(({ column }) => hiddenWords("column", column)));
  }
}

/** The number of the row that starts, which comes after the row `before`. */
function rowNumber(attributes: Attributes, before: number): number {
  const number = attributes.get("r") ?? otherForm(`${before === 0 ? "The first row" : `The row after row ${String(before)}`} is written without its number.`);
  if (!ROW_NUMBER.test(number) || Number(number) <= before) {
    outOfOrder();
  }
  if (isHidden(attributes)) {
    refuse(hiddenWords("row", number));
  }
  return Number(number);
}

/** The cell that starts, which stands in `row` and after the cell in the column `before`. */
function cellAt(attributes: Attributes, row: number, before: string): OpenCell {
  const place = attributes.get("r") ?? otherForm(`${before === "" ? `The first cell of row ${String(row)}` : `The cell after ${before}${String(row)}`} is written without its place.`);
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

const COLUMNS = "/worksheet/cols/col";

/** The rows of a sheet. */
function sheetRows(name: string, xml: string, texts: readonly CellText[]): SheetRow[] {
  const rows: SheetRow[] = [];
  const hidden: Columns[] = [];
  const used = new Set<string>();
  let row = 0;
  let cells = new Map<string, string | number>();
  let cell: OpenCell = { place: "", column: "", type: "", filled: false, value: "" };
  for (const token of tokensOf(name, xml)) {
    const { path } = token;
    if (token.kind === "text") {
      if (path === VALUE || path === `${INLINE_TEXT}/t` || path === `${INLINE_TEXT}/r/t`) {
        cell.value += token.text;
        checkLength(cell.value, `Cell ${cell.place} holds`);
      } else {
        checkKnown(name, token);
      }
    } else if (token.kind === "end") {
      if (path === CELL && cell.filled) {
        cells.set(cell.column, valueOf(cell, texts));
        used.add(cell.column);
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
    } else if (path === COLUMNS) {
      if (isHidden(token.attributes) && hidden.push(columnsOf(token.attributes)) > MOST_COLUMNS) {
        damaged("it hides more columns than a sheet has");
      }
    } else if (path === VALUE || path === INLINE_TEXT) {
      if (path === VALUE && cell.type === "str") {
        // The type of a formula's text. A formula itself stands before its value, and is refused by its name.
        otherForm(`Cell ${cell.place} holds a text in a form that the command does not read.`);
      }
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
  checkColumns(hidden, used);
  return rows;
}

/** The rows of a spreadsheet's one sheet, in their order. A row that the file does not have is not there. It throws a ChartFileRefusal for a file that it does not take. */
export function readSpreadsheet(file: Buffer): SheetRow[] {
  checkFileSize(file);
  if (isOlderForm(file)) {
    refuse("The file is a spreadsheet with a password, or in the old .xls form. Save it as .xlsx, without a password.");
  }
  const parts = new Parts(file);
  const workbook = workbookOf(parts);
  const folder = workbook.name.slice(0, workbook.name.lastIndexOf("/") + 1);
  const relationsName = `${folder}_rels/${workbook.name.slice(folder.length)}.rels`;
  const relationsXml = parts.text(relationsName);
  if (relationsXml === undefined) {
    return damaged(`it has no ${relationsName}`);
  }
  const relations = relationsIn(relationsName, relationsXml, folder);
  const name = sheetName(workbook, relations);
  const texts = textsOf(parts, relations);
  const sheet = parts.text(name);
  return sheet === undefined ? noSheet() : sheetRows(name, sheet, texts);
}
