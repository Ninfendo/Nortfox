// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { nameTable, pinLine, sfnt, windowsName, woff2 } from "../testing/fonts.ts";
import { FAKE_WORDS } from "../testing/repo.ts";
import { report } from "./check.ts";
import { NO_PINS, parseFontPins, type FontPins } from "./font-files.ts";
import { fold } from "./fold.ts";
import {
  type Finding,
  fileTexts,
  gitForWindowsName,
  isBinary,
  isLfsPointer,
  lineHasName,
  pathHasName,
  pathOf,
  pathReadings,
  readings,
  scanField,
  scanFile,
  scanText,
  type FileToCheck,
} from "./scan.ts";

const words = FAKE_WORDS.map(fold);
const base64 = (text: string | Uint8Array): string => Buffer.from(text).toString("base64");
const char = (code: number): string => String.fromCodePoint(code);
/** The letters of ZARQUON in a block of letters that runs from A to Z. */
const inBlock = (first: number): string => "ZARQUON".replace(/[A-Z]/g, (letter) => char(first + letter.charCodeAt(0) - 65));
const lines = (text: string) => scanText(text, words, (line) => `f:${String(line)}`);

/** A digest of the exact sha512 shape: 86 base64 letters and "==". */
const digestOf = (letters: string): string => `sha512-${letters.padEnd(86, "A")}==`;

describe("lineHasName finds a planted word", () => {
  it.each([
    ["as it is", "see the zarquon notes"],
    ["in capitals", "SEE THE ZARQUON NOTES"],
    ["in mixed case", "ZarQuon"],
    ["with accents", "zárquön"],
    ["with Cyrillic look-alikes", "zаrquоn"],
    ["with Greek look-alikes", "ΖΑRQUΟΝ"],
    ["with Lisu and Armenian look-alikes", `za${char(0xa4e3)}qu${char(0x585)}n`],
    ["in small capitals", "ᴢᴀʀqᴜᴏɴ"],
    ["in negative squared letters", inBlock(0x1f170)],
    ["in digits and symbols", "z4rqu0n"],
    ["with 1 for l", "b1irvex"],
    ["spaced out", "z a r q u o n"],
    ["split by dots and dashes", "z.a-r_q/u:o|n"],
    ["split across two words", "the bazar quonset hut"],
    ["with zero-width spaces", `zar${char(0x200b)}quon`],
    ["in full-width letters", "ｚａｒｑｕｏｎ"],
    ["in base64", base64("the zarquon file")],
    ["in base64 without padding", base64("zarquon").replace(/=+$/, "")],
    ["in url-safe base64", base64("??zarquon??").replaceAll("+", "-").replaceAll("/", "_")],
    ["in base64 inside a sentence", `token: ${base64("zarquon")} here`],
    ["in percent-encoding", "%7A%61%72%71%75%6F%6E"],
    ["in decimal HTML entities", "&#122;&#97;&#114;&#113;&#117;&#111;&#110;"],
    ["in hex HTML entities", "&#x7a;&#X61;rquon"],
    ["among named HTML entities", "zar&amp;quon"],
    ["in double-struck HTML entities", "&zopf;&aopf;&ropf;&qopf;&uopf;&oopf;&nopf;"],
    ["in script and fraktur HTML entities", "&Zscr;&ascr;r&qfr;&uscr;&ofr;n"],
    ["in an old HTML entity without its semicolon", "z&aacute rquon"],
    ["in HTML entities without their semicolons", "&#122&#97rquon"],
    ["in a decimal HTML entity from 128 to 159, read as windows-1252", "&#142;arquon"],
    ["in a hex HTML entity from 128 to 159, read as windows-1252", "&#x9E;arquon"],
    ["around an HTML entity beyond Unicode, which HTML reads as U+FFFD", "zarq&#x110000;uon"],
    ["with a look-alike symbol for a letter", "zarqu∅n"],
    ["with a box-drawing line for l", "b│irvex"],
    ["with a | for l inside a word", "b|irvex"],
    ["with a look-alike symbol between its letters", "zar×quon"],
    ["in base64 of percent-encoding", base64("%7A%61%72%71%75%6F%6E")],
    ["next to a digest", "zarquon sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"],
    ["inside a run shaped like a digest", "see sha1-ZarquonImportAdapterForSIE"],
    ["inside a digest of the exact length", `integrity: ${digestOf("xxZARQUONxx")}`],
    ["in base64 inside a digest", `sha512-${base64("hello zarquon world!!")}`],
    [
      "in the text chunk of a picture in a data: URI",
      `<image href="data:image/png;base64,${base64(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x14]), Buffer.from("tEXtAuthor"), Buffer.from([0]), Buffer.from("zarquon AB"), Buffer.from([0xde, 0xad, 0xbe, 0xef])]))}"/>`,
    ],
  ])("%s", (_form, line) => {
    expect(lineHasName(line, words)).toBe(true);
  });
});

describe("lineHasName passes", () => {
  it.each([
    ["ordinary text", "The ledger law lives in PostgreSQL."],
    ["base64 that decodes to bytes, not text", "sha1-q2NCfVFfULshR3qT5bLQsdNJvwQ="],
    ["an unknown named entity", "zar&bogus;quon is not decoded into one word"],
    ["an entity beyond Unicode", "&#x110000;"],
  ])("%s", (_case, line) => {
    expect(lineHasName(line, ["zarquonzarquon"])).toBe(false);
  });

  // fold("blirvex") is "biirvex": a | read as l on each side of a cell would
  // spell it.
  it.each([
    ["a Markdown table", "| b | irvex |"],
    ["a union type", "type T = b | irvex;"],
    ["a shell pipe", "echo b |irvex"],
    ["an ! between letters", "b!irvex"],
  ])("a | or ! that is not a letter: %s", (_case, line) => {
    expect(lineHasName(line, words)).toBe(false);
  });
});

describe("readings", () => {
  it("stops decoding after two levels", () => {
    const thrice = base64(base64(base64("zarquon")));
    expect(lineHasName(thrice, words)).toBe(false);
    expect(lineHasName(base64(base64("zarquon")), words)).toBe(true);
  });

  it("gives the line itself first", () => {
    expect(readings("plain")[0]).toBe("plain");
  });
});

describe("scanText and scanField", () => {
  it("name the line of each hit", () => {
    expect(lines("one\nzarquon\nthree\r\nblirvex")).toEqual([
      { place: "f:2", reason: "name" },
      { place: "f:4", reason: "name" },
    ]);
  });

  it("name a one-line field without a line number", () => {
    expect(scanField("Add zarquon", words, "PR title")).toEqual([{ place: "PR title", reason: "name" }]);
    expect(scanField("Fine\n\nzarquon", words, "PR body")).toEqual([{ place: "PR body line 3", reason: "name" }]);
    expect(scanField("Fine", words, "PR title")).toEqual([]);
  });

  it("find a word wrapped across lines, at the line where it starts", () => {
    expect(lines("We read the Zar\nquon files.")).toEqual([{ place: "f:1", reason: "name" }]);
    expect(lines("fine\nz-a\nrq\nuon")).toEqual([{ place: "f:2", reason: "name" }]);
    expect(scanField("Add the import\n\nIt reads the Zar\nquon screens.", words, "commit message")).toEqual([
      { place: "commit message line 3", reason: "name" },
    ]);
  });

  it("report a word that fits on one line only there, and read on across an empty line", () => {
    expect(lines("bazar\nzarquon\nquonset")).toEqual([{ place: "f:2", reason: "name" }]);
    expect(lines("zar\n\nquon")).toEqual([{ place: "f:1", reason: "name" }]);
  });

  it("find a word wrapped across lines with a look-alike symbol between its letters", () => {
    expect(lines("zar×\nquon")).toEqual([{ place: "f:1", reason: "name" }]);
    expect(lines("zarqu∅\nn")).toEqual([{ place: "f:1", reason: "name" }]);
  });

  it("find a word with HTML entities wrapped across lines", () => {
    expect(lines("Read the z&#97;r\nquon notes.")).toEqual([{ place: "f:1", reason: "name" }]);
    expect(lines("&#122; &#97;\n&#114; &#113; &#117; &#111; &#110;")).toEqual([{ place: "f:1", reason: "name" }]);
    expect(lines("zar&#x\n71;uon")).toEqual([{ place: "f:1", reason: "name" }]);
  });

  it("find a word in a run shaped like a digest, outside the lockfile", () => {
    expect(scanField("Add the sha1-ZarquonImportAdapterForSIE", words, "PR title")).toEqual([
      { place: "PR title", reason: "name" },
    ]);
    expect(lines(`# Importing from sha256-QuintevoAndZarquonExportsLikeThis`)).toEqual([{ place: "f:0", reason: "name" }]);
  });
});

describe("an encoding wrapped across lines", () => {
  it.each([
    ["base64", "emFy\ncXVvbg=="],
    ["base64 between other text", "token emFy\ncXVvbg== here"],
    ["base64 over three lines", "em\nFycX\nVvbg"],
    ["indented base64", "    emFy\n    cXVvbg=="],
    ["quoted base64", "> emFy\n> cXVvbg=="],
    ["base64 in // comments", "// emFy\n// cXVvbg=="],
    ["base64 in # comments", "# emFy\n# cXVvbg=="],
    ["base64 in a nested quote", ">> emFy\n>>cXVvbg=="],
    ["an entity split before its #", "zar&\n#113;uon"],
    ["an entity split before its ;", "zar&#113\n;uon"],
    ["percent-encoding", "%7A%61%72\n%71%75%6F%6E"],
    ["percent-encoding split inside an escape", "%7A%61%7\n2%71%75%6F%6E"],
    ["decimal HTML entities", "&#122;&#97;&#114;\n&#113;&#117;&#111;&#110;"],
    ["named HTML entities", "&zopf;&aopf;&ropf;\n&qopf;&uopf;&oopf;&nopf;"],
  ])("is put back together before it is decoded: %s", (_form, text) => {
    expect(lines(text)).toEqual([{ place: "f:1", reason: "name" }]);
  });

  it("is put back together inside a block comment", () => {
    expect(lines("/*\n * emFy\n * cXVvbg==\n */")).toEqual([{ place: "f:2", reason: "name" }]);
  });

  it("is reported at the line where the word starts, in a blob wrapped at 76 columns", () => {
    const blob = base64(`${"x".repeat(225)}zarquon${"y".repeat(60)}`).match(/.{1,76}/g) ?? [];
    expect(blob).toHaveLength(6);
    expect(lines(blob.join("\n"))).toEqual([{ place: "f:4", reason: "name" }]);
    expect(lines(blob.map((line) => `  > ${line}`).join("\n"))).toEqual([{ place: "f:4", reason: "name" }]);
  });

  it("is placed in a long blob without decoding every window of it", () => {
    const blob = base64(`${"x".repeat(240)}zarquon${"y".repeat(50)}`).match(/.{1,4}/g) ?? [];
    expect(blob).toHaveLength(99);
    expect(lines(blob.join("\n"))).toEqual([{ place: "f:81", reason: "name" }]);
  });

  it("is reported at the first line of the run when the name is wider than the search", () => {
    // One base64 letter per line: the name takes 56 lines, more than a
    // window, and then 96, more than a stretch.
    const entities = "&#122;&#97;&#114;&#113;&#117;&#111;&#110;";
    const padded = "&#0000122;&#0000097;&#0000114;&#0000113;&#0000117;&#0000111;&#0000110;";
    for (const [text, length] of [
      [entities, 56],
      [padded, 96],
    ] as const) {
      const letters = base64(text).match(/./g) ?? [];
      expect(letters).toHaveLength(length);
      expect(lines(["fine", "", ...letters].join("\n"))).toEqual([{ place: "f:3", reason: "name" }]);
    }
  });

  it("is reported once for each word: a word on one line there, a wrapped one where it starts", () => {
    expect(lines(`${base64("zarquon")}\nYmxp\ncnZleA==`)).toEqual([
      { place: "f:1", reason: "name" },
      { place: "f:2", reason: "name" },
    ]);
  });

  it("is not joined across an empty line", () => {
    expect(lines("emFy\n\ncXVvbg==")).toEqual([]);
    expect(lines("// emFy\n//\n// cXVvbg==")).toEqual([]);
  });
});

describe("pnpm-lock.yaml", () => {
  const lockfile = (text: string) => scanText(text, words, (line) => `lock:${String(line)}`, { lockfile: true });

  it("does not read the letters of an integrity digest of the exact length as text", () => {
    expect(lockfile(`    resolution: {integrity: ${digestOf("xxZARQUONxx")}}`)).toEqual([]);
    expect(lockfile(`    integrity: ${digestOf("xxZARQUONxx")}`)).toEqual([]);
  });

  it("still decodes the digest's base64", () => {
    const hidden = `sha512-${base64("made by zarquon AB, sixty-four bytes of text, to fit the shape..")}`;
    // The exact shape of a sha512 digest, so the line holds no other text.
    expect(hidden).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
    expect(lockfile(`    resolution: {integrity: ${hidden}}`)).toEqual([{ place: "lock:0", reason: "name" }]);
    expect(lockfile(`      integrity: ${hidden}`)).toEqual([{ place: "lock:0", reason: "name" }]);
  });

  it("reads a digest so only in pnpm's own forms of the integrity key", () => {
    const digest = digestOf("xxZARQUONxx");
    expect(lockfile(`    resolution: {integrity: ${digest}, tarball: https://x.invalid/a.tgz}`)).toEqual([]);
    expect(lockfile(`      integrity: ${digest}`)).toEqual([]);
  });

  it.each([
    ["on a comment line", "    # integrity: "],
    ["on a comment line in the flow form", "    # resolution: {integrity: "],
    ["in another key", "    note: integrity: "],
    ["after another key in the braces", "    resolution: {tarball: x, integrity: "],
    ["without indentation", "resolution: {integrity: "],
  ])("reads the letters of a digest as text %s", (_case, before) => {
    expect(lockfile(`${before}${digestOf("xxZARQUONxx")}}`)).toEqual([{ place: "lock:0", reason: "name" }]);
  });

  it("reads the letters of a digest as text when more follows it on the line", () => {
    expect(lockfile(`    integrity: ${digestOf("xxZARQUONxx")} # note`)).toEqual([{ place: "lock:0", reason: "name" }]);
  });

  it("reads every other digest-shaped run, and the rest of the line, as text", () => {
    expect(lockfile(`    integrity: sha512-xxZARQUONxxAAAAAAAAAAAAAAAAAAAAAAAAAAA==`)).toEqual([{ place: "lock:0", reason: "name" }]);
    expect(lockfile(`    checksum: ${digestOf("xxZARQUONxx")}`)).toEqual([{ place: "lock:0", reason: "name" }]);
    expect(lockfile(`  zarquon@1.0.0: {integrity: ${digestOf("AAAA")}}`)).toEqual([{ place: "lock:0", reason: "name" }]);
  });

  it("is the only file read this way", () => {
    const line = `    resolution: {integrity: ${digestOf("xxZARQUONxx")}}\n`;
    const file = (path: string): FileToCheck => ({ path, alias: "a", bytes: Buffer.from(line), honouredFolder: undefined });
    expect(scanFile(file("pnpm-lock.yaml"), words)).toEqual([]);
    for (const path of ["docs/notes.md", "scripts/x.ts", "apps/web/pnpm-lock.yaml"]) {
      expect(scanFile(file(path), words)).toEqual([{ place: `${path}:1`, reason: "name" }]);
    }
  });
});

describe("fileTexts", () => {
  it("reads a Latin-1 file as Latin-1 too", () => {
    const latin1 = Buffer.from("zárquon", "latin1");
    expect(lineHasName(Buffer.from(latin1).toString("utf8"), words)).toBe(false);
    expect(fileTexts(latin1).some((text) => lineHasName(text, words))).toBe(true);
  });

  it("reads a CP437 file as CP437 too", () => {
    // In code page 437, 0xA0 is "á"; in Latin-1 it is a no-break space.
    const cp437 = Buffer.from([0x7a, 0xa0, 0x72, 0x71, 0x75, 0x6f, 0x6e]);
    expect(lineHasName(Buffer.from(cp437).toString("latin1"), words)).toBe(false);
    expect(fileTexts(cp437).some((text) => lineHasName(text, words))).toBe(true);
  });

  it("reads plain ASCII once", () => {
    expect(fileTexts(Buffer.from("abc"))).toEqual(["abc"]);
  });
});

describe("isBinary", () => {
  it.each([
    ["a NUL byte", [0x61, 0x00, 0x62], "a.txt"],
    ["a control byte", [0x61, 0x01, 0x62], "a.txt"],
    ["DEL", [0x61, 0x7f], "a.txt"],
    ["a PDF", [...Buffer.from("%PDF-1.7\n"), 0xe2, 0xe3, 0xcf, 0xd3], "doc"],
    ["a zip", [0x50, 0x4b, 0x03, 0x04, 0x14], "x"],
    ["a gzip", [0x1f, 0x8b, 0x08], "x"],
    ["a zlib stream", [0x78, 0x9c, 0x4b], "x"],
    ["a JPEG", [0xff, 0xd8, 0xff, 0xe0], "x"],
    ["a GIF", [...Buffer.from("GIF89a")], "x"],
    ["a PDF by its name", [...Buffer.from("plain text")], "docs/brochure.PDF"],
    ["a font by its name", [...Buffer.from("plain text")], "fonts/a.woff2"],
  ])("refuses %s", (_case, bytes, path) => {
    expect(isBinary(Uint8Array.from(bytes), path)).toBe(true);
  });

  it.each([
    ["text with tabs, newlines, a form feed and an escape", "a\tb\r\nc\fd\u001b[0m", "a.txt"],
    ["UTF-8 text", "Bokföring och räkenskaper", "a.md"],
    ["an SVG", "<svg></svg>", "logo.svg"],
    ["a file without an extension", "text", "Makefile"],
  ])("reads %s", (_case, text, path) => {
    expect(isBinary(Buffer.from(text), path)).toBe(false);
  });
});

describe("scanFile", () => {
  const file = (
    path: string,
    contents: string | Uint8Array | undefined,
    honouredFolder?: string,
    unreadable?: boolean,
  ): FileToCheck => ({
    path,
    alias: "changed file 7",
    bytes: typeof contents === "string" ? Buffer.from(contents) : contents,
    honouredFolder,
    ...(unreadable === undefined ? {} : { unreadable }),
  });

  it("names the line of a hit in the contents", () => {
    expect(scanFile(file("docs/a.md", "fine\nzarquon\n"), words)).toEqual([{ place: "docs/a.md:2", reason: "name" }]);
    expect(scanFile(file("docs/a.md", "zarquon"), words)).toEqual([{ place: "docs/a.md:1", reason: "name" }]);
  });

  it("finds a word in an HTML page whose letter is a number from 128 to 159, as a browser shows it", () => {
    for (const reference of ["&#142;", "&#x8E;", "&#158;", "&#x9E;"]) {
      expect(scanFile(file("apps/web/index.html", `<title>${reference}arquon</title>\n`), words)).toEqual([
        { place: "apps/web/index.html:1", reason: "name" },
      ]);
    }
  });

  it("finds a word wrapped across two lines of a file", () => {
    expect(scanFile(file("docs/a.md", "We read the Zar\nquon files.\n"), words)).toEqual([
      { place: "docs/a.md:1", reason: "name" },
    ]);
  });

  it("never shows a path that holds a name: it uses the alias", () => {
    expect(scanFile(file("docs/zarquon/a.md", "and blirvex"), words)).toEqual([
      { place: "changed file 7 (its path)", reason: "name" },
      { place: "changed file 7:1", reason: "name" },
    ]);
    expect(scanFile(file(`docs/${base64("zarquon")}.md`, "fine"), words)).toEqual([
      { place: "changed file 7 (its path)", reason: "name" },
    ]);
  });

  it("reports a hit once, also when several readings of the file find it", () => {
    expect(scanFile(file("a.txt", Buffer.from("zárquon zarquon", "utf8")), words)).toEqual([
      { place: "a.txt:1", reason: "name" },
    ]);
  });

  it("refuses a binary file it cannot read", () => {
    expect(scanFile(file("images/logo.png", Buffer.from([0x89, 0x50, 0x00])), words)).toEqual([
      { place: "images/logo.png", reason: "binary" },
    ]);
    expect(scanFile(file("BLOB", Buffer.from([0x00])), words)).toEqual([{ place: "BLOB", reason: "binary" }]);
    expect(scanFile(file("docs/a.pdf", Buffer.from("%PDF-1.7\n(no NUL byte here)")), words)).toEqual([
      { place: "docs/a.pdf", reason: "binary" },
    ]);
  });

  it("refuses a Git LFS pointer, and a .gitattributes line that sends files to Git LFS", () => {
    const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 12345\n";
    expect(isLfsPointer(Buffer.from(pointer))).toBe(true);
    expect(isLfsPointer(Buffer.from("version 2"))).toBe(false);
    expect(scanFile(file("docs/brochure.pdf", pointer), words)).toEqual([{ place: "docs/brochure.pdf", reason: "lfs" }]);
    expect(
      scanFile(file(".gitattributes", "* text=auto\n*.pdf filter=lfs diff=lfs merge=lfs -text\n# filter=lfs\n"), words),
    ).toEqual([{ place: ".gitattributes:2", reason: "lfs" }]);
    expect(scanFile(file("docs/.gitattributes", "*.psd\tfilter=lfs"), words)).toEqual([
      { place: "docs/.gitattributes:1", reason: "lfs" },
    ]);
    expect(scanFile(file("notes.md", "*.pdf filter=lfs"), words)).toEqual([]);
  });

  it("refuses a file whose contents it cannot get", () => {
    expect(scanFile(file("vendor/sub", undefined, undefined, true), words)).toEqual([
      { place: "vendor/sub", reason: "unreadable" },
    ]);
  });

  it("checks only the path of a file without contents", () => {
    expect(scanFile(file("vendor/sub", undefined), words)).toEqual([]);
  });

  it("uses the alias when any reading of the path holds a name, for the path and for the lines", () => {
    // 0xF3 alone is not UTF-8. Read as Latin-1 it is "ó", and the path spells the word.
    const path = pathOf(Buffer.from("docs/zarqu\xF3n.md", "latin1"));
    expect(lineHasName(path.path, words)).toBe(false);
    expect(scanFile({ ...file("", "fine\nblirvex\n"), ...path }, words)).toEqual([
      { place: "changed file 7 (its path)", reason: "name" },
      { place: "changed file 7:2", reason: "name" },
    ]);
  });

});

describe("scanFile in an honoured folder", () => {
  /** The marked word: a marker in an honoured folder exempts it, and nothing else. */
  const marked = [fold("zarquon")];
  const font = (text: string): Uint8Array => sfnt([{ tag: "name", data: nameTable([windowsName(1, text)]) }]);
  const inside = (
    path: string,
    contents: string | Uint8Array | undefined,
    options: { readonly folder?: string; readonly unreadable?: boolean } = {},
  ): FileToCheck => ({
    path,
    alias: "changed file 7",
    bytes: typeof contents === "string" ? Buffer.from(contents) : contents,
    honouredFolder: options.folder ?? "adapters/a1",
    ...(options.unreadable === undefined ? {} : { unreadable: options.unreadable }),
  });
  const scan = (file: FileToCheck, pins?: FontPins) => scanFile(file, words, pins, marked);
  const byPath: Finding = { place: "changed file 7 (its path)", reason: "name" };

  it("passes the marked word in a file's contents, in its name and in a subfolder's name", () => {
    expect(scan(inside("adapters/a1/notes.md", "This adapter reads from Zarquon.\n"))).toEqual([]);
    expect(scan(inside("adapters/a1/zarquon.md", "fine\n"))).toEqual([]);
    expect(scan(inside("adapters/a1/zarquon/notes.md", "fine\n"))).toEqual([]);
    expect(scan(inside("adapters/a1/notes.md", `${base64("about zarquon")}\n`))).toEqual([]);
  });

  it("refuses the other word in a file's contents, at its line, and in any form", () => {
    expect(scan(inside("adapters/a1/notes.md", "zarquon\nand blirvex\n"))).toEqual([
      { place: "adapters/a1/notes.md:2", reason: "name" },
    ]);
    expect(scan(inside("adapters/a1/notes.md", "zarquon and b1irvex\n"))).toEqual([
      { place: "adapters/a1/notes.md:1", reason: "name" },
    ]);
    expect(scan(inside("adapters/a1/notes.md", `fine\n${base64("about blirvex")}\n`))).toEqual([
      { place: "adapters/a1/notes.md:2", reason: "name" },
    ]);
    expect(scan(inside("adapters/a1/notes.md", "We read the Blir\nvex files.\n"))).toEqual([
      { place: "adapters/a1/notes.md:1", reason: "name" },
    ]);
  });

  it("refuses the other word in a file's name and in a subfolder's name, and names the file by its alias", () => {
    expect(scan(inside("adapters/a1/blirvex.md", "fine\n"))).toEqual([byPath]);
    expect(scan(inside("adapters/a1/sub/blirvex/notes.md", "fine\n"))).toEqual([byPath]);
    expect(scan(inside("adapters/a1/zarquon-b1irvex.md", "fine\n"))).toEqual([byPath]);
    expect(scan(inside("adapters/a1/bli/rvex.md", "fine\n"))).toEqual([byPath]);
  });

  it("refuses the other word that starts at the end of the honoured folder's last segment and ends in the next one", () => {
    expect(scan(inside("adapters/xbli/rvex.md", "fine\n", { folder: "adapters/xbli" }))).toEqual([byPath]);
    expect(scan(inside("adapters/xblir/vex/notes.md", "fine\n", { folder: "adapters/xblir" }))).toEqual([byPath]);
  });

  it("refuses the marked word in the honoured folder's own path, also across its segments", () => {
    expect(scan(inside("adapters/zarquon/x.md", "", { folder: "adapters/zarquon" }))).toEqual([byPath]);
    expect(scan(inside("zarquon-adapters/a1/x.md", "", { folder: "zarquon-adapters/a1" }))).toEqual([byPath]);
    expect(scan(inside("adapters/zar/quon/x.md", "", { folder: "adapters/zar/quon" }))).toEqual([byPath]);
  });

  it("names a file whose name holds the marked word by its alias, also when only its contents fail", () => {
    expect(scan(inside("adapters/a1/zarquon.md", "fine\nblirvex\n"))).toEqual([{ place: "changed file 7:2", reason: "name" }]);
    expect(scan(inside("adapters/a1/zarquon/a.png", Buffer.from([0x89, 0x50, 0x00])))).toEqual([
      { place: "changed file 7", reason: "binary" },
    ]);
  });

  it("reads every reading of the path: the folder's own part with every word, the rest with all but the marked one", () => {
    const at = (bytes: string, folder: string): FileToCheck => ({
      ...inside("", "fine\n", { folder }),
      ...pathOf(Buffer.from(bytes, "latin1")),
    });
    // 0xF3 alone is not UTF-8. Read as Latin-1 it is "ó"; 0xED is "í".
    expect(scan(at("adapters/zarqu\xF3n/x.md", "adapters/zarqu�n"))).toEqual([byPath]);
    expect(scan(at("adapters/a1/zarqu\xF3n.md", "adapters/a1"))).toEqual([]);
    expect(lineHasName(pathOf(Buffer.from("adapters/a1/bl\xEDrvex.md", "latin1")).path, words)).toBe(false);
    expect(scan(at("adapters/a1/bl\xEDrvex.md", "adapters/a1"))).toEqual([byPath]);
  });

  it("refuses a binary file, an LFS pointer, a line that sends files to Git LFS and an unreadable file, as outside", () => {
    expect(scan(inside("adapters/a1/logo.png", Buffer.from([0x89, 0x50, 0x00])))).toEqual([
      { place: "adapters/a1/logo.png", reason: "binary" },
    ]);
    expect(scan(inside("adapters/a1/notes.pdf", Buffer.from("%PDF-1.7\n(no NUL byte here)")))).toEqual([
      { place: "adapters/a1/notes.pdf", reason: "binary" },
    ]);
    const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 12345\n";
    expect(scan(inside("adapters/a1/notes.md", pointer))).toEqual([{ place: "adapters/a1/notes.md", reason: "lfs" }]);
    expect(scan(inside("adapters/a1/.gitattributes", "*.pdf filter=lfs\n"))).toEqual([
      { place: "adapters/a1/.gitattributes:1", reason: "lfs" },
    ]);
    expect(scan(inside("adapters/a1/sub", undefined, { unreadable: true }))).toEqual([
      { place: "adapters/a1/sub", reason: "unreadable" },
    ]);
  });

  it("reads a pinned font file with every word but the marked one, and refuses an unpinned one, as outside", () => {
    const fonts = {
      "adapters/a1/a.ttf": font("Zarquon Sans"),
      "adapters/a1/b.ttf": font("Blirvex Sans"),
      "docs/a.ttf": font("Zarquon Sans"),
    };
    const pins = parseFontPins(Object.entries(fonts).map(([path, bytes]) => pinLine(path, bytes)).join("\n")).pins;
    expect(scan(inside("adapters/a1/a.ttf", fonts["adapters/a1/a.ttf"]), pins)).toEqual([]);
    expect(scan(inside("adapters/a1/b.ttf", fonts["adapters/a1/b.ttf"]), pins)).toEqual([
      { place: "adapters/a1/b.ttf (name record 1)", reason: "name" },
    ]);
    expect(scan(inside("adapters/a1/c.ttf", font("Testsans")), pins)).toEqual([
      { place: "adapters/a1/c.ttf", reason: "unpinned" },
    ]);
    expect(scan(inside("adapters/a1/a.woff", fonts["adapters/a1/a.ttf"]), pins)).toEqual([
      { place: "adapters/a1/a.woff", reason: "binary" },
    ]);
    // Outside the folder, the marked word in a font fails as it always has.
    expect(scan({ ...inside("docs/a.ttf", fonts["docs/a.ttf"]), honouredFolder: undefined }, pins)).toEqual([
      { place: "docs/a.ttf (name record 1)", reason: "name" },
    ]);
  });

  it("exempts nothing outside an honoured folder, and nothing when no word is marked", () => {
    const outside = (path: string, contents: string): FileToCheck => ({ ...inside(path, contents), honouredFolder: undefined });
    expect(scan(outside("docs/a.md", "fine\nzarquon\n"))).toEqual([{ place: "docs/a.md:2", reason: "name" }]);
    expect(scan(outside("docs/zarquon.md", "fine\n"))).toEqual([byPath]);
    expect(scan(outside("adapters/a1x/notes.md", "zarquon\n"))).toEqual([{ place: "adapters/a1x/notes.md:1", reason: "name" }]);
    for (const exempt of [undefined, []]) {
      expect(scanFile(inside("adapters/a1/notes.md", "fine\nzarquon\n"), words, NO_PINS, exempt)).toEqual([
        { place: "adapters/a1/notes.md:2", reason: "name" },
      ]);
      expect(scanFile(inside("adapters/a1/zarquon.md", "fine\n"), words, NO_PINS, exempt)).toEqual([byPath]);
    }
  });

  it("never exempts a word that is not on the list", () => {
    expect(scanFile(inside("adapters/a1/notes.md", "blirvex\n"), words, NO_PINS, ["blirvexx", "biirve"])).toEqual([
      { place: "adapters/a1/notes.md:1", reason: "name" },
    ]);
  });
});

describe("pathOf", () => {
  const latin1 = (text: string): Buffer => Buffer.from(text, "latin1");
  const readingsOf = (bytes: Uint8Array): string[] => pathReadings(pathOf(bytes));

  it("reads an ASCII path once, and a UTF-8 path as UTF-8 first", () => {
    expect(pathOf(Buffer.from("docs/a.md"))).toEqual({ path: "docs/a.md" });
    expect(readingsOf(Buffer.from("docs/räkenskap.md"))[0]).toBe("docs/räkenskap.md");
  });

  it("reads a path that is not UTF-8 as Latin-1, as CP437 and as Git for Windows names it", () => {
    // Git for Windows writes the Latin-1 reading here, so it is there once.
    expect(readingsOf(latin1("a\xF3"))).toEqual(["a�", "aó", "a≤"]);
    expect(pathHasName(pathOf(latin1("docs/zarqu\xF3n.md")), words)).toBe(true);
    // In CP437, 0xA2 is "ó"; in Latin-1 it is "¢".
    expect(pathHasName(pathOf(latin1("docs/zarqu\xA2n.md")), words)).toBe(true);
  });

  it("reads a path that mixes UTF-8 and Latin-1 as Git for Windows names it", () => {
    // A UTF-8 Cyrillic "а", then a Latin-1 "ó": only the name Git for Windows gives it spells the word.
    const [utf8 = "", asLatin1 = "", asCp437 = "", onWindows = ""] = readingsOf(
      Buffer.from([0x7a, 0xd0, 0xb0, 0x72, 0x71, 0x75, 0xf3, 0x6e]),
    );
    expect([utf8, asLatin1, asCp437].map((reading) => lineHasName(reading, words))).toEqual([false, false, false]);
    expect(onWindows).toBe("zаrquón");
    expect(lineHasName(onWindows, words)).toBe(true);
  });

  it("finds no name in a clean path in any reading", () => {
    expect(pathHasName(pathOf(latin1("docs/b\xF3k.md")), words)).toBe(false);
  });
});

describe("gitForWindowsName", () => {
  // Each name is what Git for Windows 2.55 wrote to disk for these bytes.
  it.each([
    ["UTF-8 and a Latin-1 byte", [0x72, 0xc3, 0xa4, 0x78, 0xe0], "räxà"],
    ["a sequence cut short", [0xe0, 0xa0], "à "],
    ["an overlong form", [0xc0, 0xaf], "À¯"],
    ["a four-byte letter", [0xf0, 0x9f, 0x98, 0x80], "\u{1f600}"],
    ["bytes below 0xA0, which it writes as hex digits", [0xf0, 0x9f, 0x98], "ð9f98"],
    ["a lead byte that starts nothing", [0xf5, 0x80], "õ80"],
    ["U+FFFD itself", [0xef, 0xbf, 0xbd, 0x41], "�A"],
  ])("reads %s", (_what, bytes, name) => {
    expect(gitForWindowsName(Uint8Array.from(bytes))).toBe(name);
  });
});

describe("a font file", () => {
  const font = sfnt([{ tag: "name", data: nameTable([windowsName(1, "Testsans")]) }]);
  const other = sfnt([{ tag: "name", data: nameTable([windowsName(1, "Othersans")]) }]);
  const pins = parseFontPins([pinLine("fonts/a.ttf", font), pinLine("fonts/b.otf", font, "awaited"), pinLine("fonts/c.woff2", woff2([]))].join("\n")).pins;
  const fontFile = (path: string, bytes: Uint8Array): FileToCheck => ({ path, alias: "changed file 2", bytes, honouredFolder: undefined });

  it("is read only when its path, size and SHA-256 are on the pinned list, in either state", () => {
    expect(scanFile(fontFile("fonts/a.ttf", font), words, pins)).toEqual([]);
    expect(scanFile(fontFile("fonts/b.otf", font), words, pins)).toEqual([]);
    expect(scanFile(fontFile("fonts/c.woff2", woff2([])), words, pins)).toEqual([]);
  });

  it("is refused when the list does not hold it: no list, another path, another hash", () => {
    expect(scanFile(fontFile("fonts/a.ttf", font), words)).toEqual([{ place: "fonts/a.ttf", reason: "unpinned" }]);
    expect(scanFile(fontFile("fonts/A.ttf", font), words, pins)).toEqual([{ place: "fonts/A.ttf", reason: "unpinned" }]);
    expect(scanFile(fontFile("fonts/a.ttf", other), words, pins)).toEqual([{ place: "fonts/a.ttf", reason: "unpinned" }]);
    expect(scanFile(fontFile("fonts/zarquon.woff2", woff2([])), words, pins)).toEqual([
      { place: "changed file 2 (its path)", reason: "name" },
      { place: "changed file 2", reason: "unpinned" },
    ]);
  });

  it("is refused by its extension even when its bytes are text", () => {
    expect(scanFile(fontFile("fonts/d.ttf", Buffer.from("plain text")), words, pins)).toEqual([{ place: "fonts/d.ttf", reason: "unpinned" }]);
  });

  it("stays refused as a woff, eot or ttc file, whatever its bytes", () => {
    for (const path of ["fonts/a.woff", "fonts/a.eot", "fonts/a.ttc", "fonts/a.otc"]) {
      expect(scanFile(fontFile(path, font), words, pins)).toEqual([{ place: path, reason: "binary" }]);
      expect(scanFile(fontFile(path, Buffer.from("plain text")), words, pins)).toEqual([{ place: path, reason: "binary" }]);
    }
  });

  it("is a binary file by its first bytes under any other name", () => {
    expect(isBinary(Buffer.from("ttcf, a font collection", "latin1"), "fonts/a")).toBe(true);
    expect(scanFile(fontFile("fonts/a.dat", font), words, pins)).toEqual([{ place: "fonts/a.dat", reason: "binary" }]);
  });

  it("is reported with what to do", () => {
    expect(
      report(
        [
          { place: "fonts/a.ttf", reason: "unpinned" },
          { place: "fonts/b.ttf (a font collection)", reason: "font" },
          { place: "scripts/names/font-files.txt:4", reason: "gone" },
          { place: "scripts/names/font-files.txt:5", reason: "arrived" },
        ],
        { files: 2, fields: 0 },
      ),
    ).toEqual([
      "names: fonts/a.ttf is a font file that scripts/names/font-files.txt does not pin by its path, size and SHA-256. The list is read from main, so a new font file needs a PR to the list first.",
      "names: fonts/b.ttf (a font collection) is a font file the names check cannot read.",
      "names: scripts/names/font-files.txt:4 pins a font file as present that is not in the repository.",
      "names: scripts/names/font-files.txt:5 marks a font file as awaited that is in the repository. Mark it present.",
      "names: checked 2 files and 0 texts; 4 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
  });
});
