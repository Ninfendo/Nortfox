// SPDX-License-Identifier: AGPL-3.0-only

// The tests plant numbers from Skatteverket's published test series and read
// them with an empty list of test values, so the guard finds them while this
// file, read with the committed list, passes.

import { describe, expect, it } from "vitest";
import { parseFontPins } from "../names/font-files.ts";
import type { SourceFile } from "../names/sources.ts";
import { hidden, nameTable, pinLine, sfnt, windowsName } from "../testing/fonts.ts";
import { address } from "../testing/personal-data.ts";
import { report, scanFile, scanFiles, scanText, unlistedKinds, unlistedPathKinds, type Finding, type Reason } from "./check.ts";
import { parseTestValues } from "./test-values.ts";
import { parseThirdParty } from "./third-party.ts";

const NONE = parseTestValues("").values;
const LISTED = parseTestValues(
  "personal-identity-number 19900101-2385\norganisation-number 556000-0167\nemail " + address("noreply", "zarquon.zz"),
).values;
const placeOf = (line: number): string => `f:${String(line)}`;

const base64 = (text: string): string => Buffer.from(text, "utf8").toString("base64url");

/** The alias that `file` gives every file. */
const ALIAS = "tracked file 7 (git ls-files)";

/** No line of a report holds a part of a planted value. */
function expectNoValue(findings: readonly Finding[]): void {
  expect(report(findings, 1).join("\n")).not.toMatch(/zarquon|ann\.berg|2385|2384/);
}

/** A file as a source gives it. */
function file(path: string, contents: string | Uint8Array | undefined, extra: Partial<SourceFile> = {}): SourceFile {
  return {
    path,
    alias: "tracked file 7 (git ls-files)",
    bytes: typeof contents === "string" ? Buffer.from(contents, "utf8") : contents,
    ...extra,
  };
}

/** A text in a single-byte encoding: each character as the byte this table gives it, or else as its own code. */
function encoded(text: string, table: Readonly<Record<string, number>>): Uint8Array {
  return Uint8Array.from(text, (char) => table[char] ?? char.charCodeAt(0));
}

/** A digest of the exact sha512 shape that pnpm writes, with a test number among its letters. */
const DIGEST = `sha512-${"Ab+199001012385/".padEnd(86, "Q")}==`;

describe("unlistedKinds", () => {
  it("gives each kind once, and leaves out a listed value", () => {
    expect(unlistedKinds("19900101-2385 and 20000101-2384", NONE)).toEqual(["personal-identity-number"]);
    expect(unlistedKinds("19900101-2385 and 20000101-2384", LISTED)).toEqual(["personal-identity-number"]);
    expect(unlistedKinds("19900101-2385 and 556000-0167", LISTED)).toEqual([]);
  });

  it.each([
    ["percent-encoded", `https://zarquon.zz/send?to=${encodeURIComponent(address("ann", "zarquon.zz"))}`, "email"],
    ["in an HTML character reference", ["ann", "zarquon.zz"].join("&#64;"), "email"],
    ["in base64, as in the payload of a test token", `eyJhbGciOiJub25lIn0.${base64(`{"email":"${address("ann", "zarquon.zz")}"}`)}.`, "email"],
    ["a number in base64", base64("pnr 19900101-2385"), "personal-identity-number"],
    [
      "percent-encoded as the user name of a URL",
      `url = https://${encodeURIComponent(address("ann.berg", "zarquon.zz"))}@git.zarquon.zz/team/repo.git`,
      "email",
    ],
    [
      "percent-encoded as the user name of a URL at a reserved host, where only the decoded reading holds it",
      `url = https://${encodeURIComponent(address("ann.berg", "zarquon.zz"))}@git.example.com/team/repo.git`,
      "email",
    ],
    [
      "at a domain with a letter outside ASCII in a JSON \\u escape, as Python's json.dumps writes it",
      `{"email": "${address("ann", String.raw`zarqu\u00f6n.zz`)}"}`,
      "email",
    ],
    ["at such a domain in a JavaScript \\x escape", `const to = "${address("ann", String.raw`zarqu\xf6n.zz`)}";`, "email"],
    [
      "at such a domain in a Python bytes literal, whose \\x escapes are UTF-8",
      `to = b"${address("ann", String.raw`zarqu\xc3\xb6n.zz`)}"`,
      "email",
    ],
    ["with its @ in a \\u escape", ["ann", "zarquon.zz"].join(String.raw`\u0040`), "email"],
    [
      "in JSON from .NET, which escapes the & of an HTML character reference",
      `{"html": "${["ann", "zarquon.zz"].join(String.raw`\u0026#64;`)}"}`,
      "email",
    ],
    [
      "in base64 that holds a JSON \\u escape",
      `eyJhbGciOiJub25lIn0.${base64(`{"email":"${address("ann", String.raw`zarqu\u00f6n.zz`)}"}`)}.`,
      "email",
    ],
    ["a number in \\u escapes", String.raw`\u0031\u0039\u0039\u0030\u0030\u0031\u0030\u0031-2385`, "personal-identity-number"],
  ])("finds a value %s", (_how, line, kind) => {
    expect(unlistedKinds(line, NONE)).toEqual([kind]);
  });
});

describe("unlistedPathKinds", () => {
  it("reads a path as it decodes, and strictly", () => {
    expect(unlistedPathKinds(`fixtures/${encodeURIComponent(address("ann", "zarquon.zz"))}.json`, NONE)).toEqual(["email"]);
    expect(unlistedPathKinds("kunder/900101-2385-faktura.csv", NONE)).toEqual(["personal-identity-number"]);
    expect(unlistedPathKinds("kunder/900101-2385-faktura.csv", LISTED)).toEqual([]);
  });
});

describe("scanText", () => {
  it("names the line of each value, and each kind on a line", () => {
    const text = [
      "fine",
      "pnr 19900101-2385",
      `org 556000-0167, mail ${address("ann", "zarquon.zz")}`,
      "samordningsnummer 260161-2381",
    ].join("\r\n");
    expect(scanText(text, NONE, placeOf)).toEqual<Finding[]>([
      { place: "f:2", reason: "personal-identity-number" },
      { place: "f:3", reason: "organisation-number" },
      { place: "f:3", reason: "email" },
      { place: "f:4", reason: "coordination-number" },
    ]);
  });

  it("leaves out the integrity digest of pnpm-lock.yaml, only in that file and only at pnpm's own key", () => {
    const resolution = `    resolution: {integrity: ${DIGEST}}`;
    const alone = `      integrity: ${DIGEST}`;
    expect(scanText([resolution, alone].join("\n"), NONE, placeOf, true)).toEqual([]);
    // Anywhere else, the same run is read like any other text.
    expect(scanText(resolution, NONE, placeOf)).toEqual([{ place: "f:1", reason: "personal-identity-number" }]);
    expect(scanText(`# ${DIGEST}`, NONE, placeOf, true)).toEqual([{ place: "f:1", reason: "personal-identity-number" }]);
    expect(scanText(`    resolution: {tarball: ${DIGEST}}`, NONE, placeOf, true)).toEqual([
      { place: "f:1", reason: "personal-identity-number" },
    ]);
    // A digest one letter too long is not pnpm's.
    expect(scanText(`      integrity: ${DIGEST.replace("==", "Q==")}`, NONE, placeOf, true)).toEqual([
      { place: "f:1", reason: "personal-identity-number" },
    ]);
    // A value after the digest on the same line is still read.
    expect(scanText(`    resolution: {integrity: ${DIGEST}, note: 20000101-2384}`, NONE, placeOf, true)).toEqual([
      { place: "f:1", reason: "personal-identity-number" },
    ]);
  });
});

describe("scanFile", () => {
  it("reads a text file and names it by its path", () => {
    expect(scanFile(file("docs/a.md", "one\n19900101-2385\n"), NONE)).toEqual([
      { place: "docs/a.md:2", reason: "personal-identity-number" },
    ]);
    expect(scanFile(file("docs/a.md", "one\n19900101-2385\n"), LISTED)).toEqual([]);
  });

  // Each of these files is found by one reading only. ö is 0xF6 in Latin-1 and in Windows-1252, which
  // the guard reads in place of Latin-1, and 0x94 in CP437. ž is 0x9E in Windows-1252 alone. Read as
  // UTF-8, each of those bytes breaks the domain.
  it.each<[string, Uint8Array]>([
    ["Latin-1", encoded(`#KONTAKT "${address("ann", "zarquön.zz")}"\n`, { ö: 0xf6 })],
    ["Windows-1252, as Excel writes a CSV file", encoded(`Ann Berg;${address("ann", "zarquön.zz")};Zarqöby\n`, { ö: 0xf6 })],
    ["Windows-1252, with a letter that Latin-1 and CP437 do not have", encoded(`Ann;${address("ann", "zarquož.zz")}\n`, { ž: 0x9e })],
    ["CP437, as a SIE file is", encoded(`#KONTAKT "${address("ann", "zarquön.zz")}"\n`, { ö: 0x94 })],
    [
      "UTF-8, with a byte on another line that is not UTF-8",
      Buffer.concat([Buffer.from(`${address("ann", "zarquön.zz")}\n`, "utf8"), encoded("Zarqöby\n", { ö: 0xf6 })]),
    ],
  ])("finds an address at a domain with a letter outside ASCII in a file in %s", (_encoding, bytes) => {
    expect(scanFile(file("fixtures/kontakter.txt", bytes), NONE)).toEqual([{ place: "fixtures/kontakter.txt:1", reason: "email" }]);
  });

  it("gives each kind once on a line that more than one reading finds it on", () => {
    const bytes = encoded(`Björn;19900101-2385;${address("bjorn", "zarquon.zz")}\n`, { ö: 0xf6 });
    expect(scanFile(file("fixtures/kontakter.txt", bytes), NONE)).toEqual([
      { place: "fixtures/kontakter.txt:1", reason: "personal-identity-number" },
      { place: "fixtures/kontakter.txt:1", reason: "email" },
    ]);
  });

  it("names the lines in order, also when a later reading finds an earlier line", () => {
    // UTF-8 finds the number on line 2. Only Windows-1252 finds the address on line 1.
    const bytes = encoded(`${address("ann", "zarquön.zz")}\n19900101-2385\n`, { ö: 0xf6 });
    expect(scanFile(file("fixtures/kontakter.txt", bytes), NONE)).toEqual([
      { place: "fixtures/kontakter.txt:1", reason: "email" },
      { place: "fixtures/kontakter.txt:2", reason: "personal-identity-number" },
    ]);
  });

  it("reads a UTF-8 file as UTF-8 only, where a ” after an allowed address is no letter", () => {
    expect(scanFile(file("docs/a.md", `Write to “${address("ann", "example.com")}”.\n`), NONE)).toEqual([]);
  });

  it("reads a path as its escapes decode, both for a value and for the shape of one", () => {
    expect(scanFile(file(["fixtures/ann", "zarquon.zz.json"].join(String.raw`\u0040`), "{}\n"), NONE)).toEqual([
      { place: `${ALIAS} (its path)`, reason: "email" },
    ]);
    expect(scanFile(file(["fixtures/ann", "example.com.json"].join(String.raw`\u0040`), "20000101-2384\n"), NONE)).toEqual([
      { place: `${ALIAS}:1`, reason: "personal-identity-number" },
    ]);
  });

  it("reads pnpm-lock.yaml at the root as the lockfile, and a file of that name elsewhere as text", () => {
    const text = `    resolution: {integrity: ${DIGEST}}\n`;
    expect(scanFile(file("pnpm-lock.yaml", text), NONE)).toEqual([]);
    expect(scanFile(file("apps/web/pnpm-lock.yaml", text), NONE)).toEqual([
      { place: "apps/web/pnpm-lock.yaml:1", reason: "personal-identity-number" },
    ]);
  });

  it("names a file whose path holds a value by its alias, never by its path", () => {
    const findings = scanFile(file("fixtures/19900101-2385.json", '{"note": 20000101-2384}\n'), NONE);
    expect(findings).toEqual([
      { place: "tracked file 7 (git ls-files) (its path)", reason: "personal-identity-number" },
      { place: "tracked file 7 (git ls-files):1", reason: "personal-identity-number" },
    ]);
    expect(JSON.stringify(findings)).not.toMatch(/2385|2384/);
  });

  it("reads every reading of a path", () => {
    const named = file("fixtures/a.json", "{}\n", { pathAlsoReadAs: ["fixtures/a.json", "fixtures/199001012385.json"] });
    expect(scanFile(named, NONE)).toEqual([
      { place: "tracked file 7 (git ls-files) (its path)", reason: "personal-identity-number" },
    ]);
  });

  it.each<[string, string, Reason]>([
    ["an address before .json", `fixtures/${address("ann.berg", "zarquon.zz")}.json`, "email"],
    ["an address as a folder name", `fixtures/${address("ann.berg", "zarquon.zz")}/statement.csv`, "email"],
    ["an address before a space", `fixtures/${address("ann.berg", "zarquon.zz")} a.json`, "email"],
    ["an identity number joined by dashes", "kunder/900101-2385-faktura.csv", "personal-identity-number"],
    ["an identity number with the century, joined by dashes", "kunder/19900101-2385-2024.csv", "personal-identity-number"],
  ])("refuses %s in a path, and the report never shows it", (_case, path, reason) => {
    const findings = scanFile(file(path, "20000101-2384\n"), NONE);
    expect(findings).toEqual<Finding[]>([
      { place: `${ALIAS} (its path)`, reason },
      { place: `${ALIAS}:1`, reason: "personal-identity-number" },
    ]);
    expectNoValue(findings);
  });

  it.each<[string, string, Reason]>([
    ["a scan named by an identity number", "skannat/900101-2385-kontrakt.pdf", "personal-identity-number"],
    ["a photo named by an address", `bilder/${address("ann.berg", "zarquon.zz")}.jpg`, "email"],
    ["a photo named by an address with a dash and a word after it", `avatars/${address("ann.berg", "zarquon.zz")}-photo.png`, "email"],
    ["a photo in a folder named by an address with a dash and a year", `inbox/${address("ann.berg", "zarquon.zz")}-2024/mail.png`, "email"],
    ["a photo named by an address with a digit after it", `avatars/${address("ann.berg", "zarquon.zz")}2.png`, "email"],
  ])("refuses %s, a binary file, by its alias", (_case, path, reason) => {
    const findings = scanFile(file(path, new Uint8Array([0x25, 0x50, 0x44, 0x46])), NONE);
    expect(findings).toEqual<Finding[]>([
      { place: `${ALIAS} (its path)`, reason },
      { place: ALIAS, reason: "binary" },
    ]);
    expectNoValue(findings);
  });

  it("names a file by its alias when its path holds only the shape of a value", () => {
    // A listed number, an address at example.com, a timestamp and a domain without a local part are no finding,
    // but the path is kept out of the log all the same.
    for (const path of [
      "fixtures/19900101-2385-anna.json",
      `fixtures/${address("ann", "example.com")}.json`,
      "logs/1767225600.json",
      "people/@zarquon.zz/a.json",
    ]) {
      expect(scanFile(file(path, "20000101-2384\n"), LISTED)).toEqual([{ place: `${ALIAS}:1`, reason: "personal-identity-number" }]);
    }
    const binary = scanFile(file("people/@zarquon.zz-photo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47])), NONE);
    expect(binary).toEqual([{ place: ALIAS, reason: "binary" }]);
    expectNoValue(binary);
    expect(scanFile(file("docs/logo@2x.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47])), NONE)).toEqual([
      { place: "docs/logo@2x.png", reason: "binary" },
    ]);
  });

  it("refuses a clean text file whose path holds an address with a dash and a year after it", () => {
    const findings = scanFile(file(`people/${address("ann.berg", "zarquon.zz")}-2024.json`, "{}\n"), NONE);
    expect(findings).toEqual<Finding[]>([{ place: `${ALIAS} (its path)`, reason: "email" }]);
    expectNoValue(findings);
  });

  it("lets through a listed address used as a file name, with any extension", () => {
    for (const extension of [".json", ".eml"]) {
      expect(scanFile(file(`mail/${address("noreply", "zarquon.zz")}${extension}`, "{}\n"), LISTED)).toEqual([]);
      expect(scanFile(file(`mail/${address("ann", "zarquon.zz")}${extension}`, "{}\n"), LISTED)).toEqual([
        { place: `${ALIAS} (its path)`, reason: "email" },
      ]);
    }
  });

  it("refuses a binary file, a Git LFS pointer and a file it cannot get", () => {
    expect(scanFile(file("docs/logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), NONE)).toEqual([
      { place: "docs/logo.png", reason: "binary" },
    ]);
    expect(scanFile(file("docs/data.bin", "plain text\n"), NONE)).toEqual([{ place: "docs/data.bin", reason: "binary" }]);
    expect(scanFile(file("docs/a.txt", new Uint8Array([0x61, 0x00, 0x62])), NONE)).toEqual([
      { place: "docs/a.txt", reason: "binary" },
    ]);
    // UTF-16 text holds a zero byte beside each ASCII letter, so it is refused too, not read past.
    expect(scanFile(file("docs/people.csv", Buffer.from("19900101-2385\n", "utf16le")), NONE)).toEqual([
      { place: "docs/people.csv", reason: "binary" },
    ]);
    expect(
      scanFile(file("docs/big.csv", "version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 1\n"), NONE),
    ).toEqual([{ place: "docs/big.csv", reason: "lfs" }]);
    expect(scanFile(file("vendor/lib", undefined, { unreadable: true }), NONE)).toEqual([
      { place: "vendor/lib", reason: "unreadable" },
    ]);
  });

  it("refuses a binary file whose path holds a value by its alias", () => {
    expect(scanFile(file("19900101-2385.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47])), NONE)).toEqual([
      { place: "tracked file 7 (git ls-files) (its path)", reason: "personal-identity-number" },
      { place: "tracked file 7 (git ls-files)", reason: "binary" },
    ]);
  });

  it("has nothing to read in a file without contents, such as one deleted in the working tree", () => {
    expect(scanFile(file("docs/gone.md", undefined), NONE)).toEqual([]);
  });
});

describe("report", () => {
  it("says what it checked when it found nothing", () => {
    expect(report([], 12)).toEqual(["fixtures: checked 12 files. Nothing found."]);
  });

  it("names each place and kind, then what to do", () => {
    expect(
      report(
        [
          { place: "a.ts:1", reason: "personal-identity-number" },
          { place: "a.ts:2", reason: "coordination-number" },
          { place: "a.ts:3", reason: "organisation-number" },
          { place: "a.ts:4", reason: "email" },
          { place: "b.png", reason: "binary" },
          { place: "c.csv", reason: "lfs" },
          { place: "d", reason: "unreadable" },
        ],
        4,
      ),
    ).toEqual([
      "fixtures: a.ts:1 holds a real-looking personal identity number (personnummer).",
      "fixtures: a.ts:2 holds a real-looking coordination number (samordningsnummer).",
      "fixtures: a.ts:3 holds a real-looking organisation number.",
      "fixtures: a.ts:4 holds an e-mail address outside the reserved example domains.",
      "fixtures: b.png is a binary file of a type the fixture guard cannot read yet.",
      "fixtures: c.csv uses Git LFS, whose files the fixture guard cannot read.",
      "fixtures: d has contents the fixture guard cannot get, such as a submodule.",
      "fixtures: checked 4 files; 7 to fix. The guard never shows what it found. " +
        "Use a test value from scripts/fixtures/test-values.txt, or an address at example.com or under .test or .invalid.",
    ]);
  });
});

describe("a font file", () => {
  const PATH = "packages/ui/fonts/t/T.ttf";
  const copyright = (text: string): Uint8Array => sfnt([{ tag: "name", data: nameTable([windowsName(0, text)]) }]);
  const pinned = (bytes: Uint8Array, path = PATH) => parseFontPins(pinLine(path, bytes)).pins;
  const fontFile = (bytes: Uint8Array, path = PATH): SourceFile => file(path, bytes);

  it("is read only when the pinned list holds it, and a listed path with another hash is refused", () => {
    const font = copyright("Copyright 2026 the Testsans project");
    expect(scanFile(fontFile(font), NONE, pinned(font))).toEqual([]);
    expect(scanFile(fontFile(font), NONE)).toEqual([{ place: PATH, reason: "unpinned" }]);
    expect(scanFile(fontFile(font), NONE, pinned(copyright("Copyright 2026 another project")))).toEqual([
      { place: PATH, reason: "unpinned" },
    ]);
    expect(scanFile(fontFile(font, "fonts/T.woff"), NONE, pinned(font))).toEqual([{ place: "fonts/T.woff", reason: "binary" }]);
  });

  it("finds an unlisted e-mail address in a font's copyright record, and lets a listed one through", () => {
    const font = copyright(`Copyright 2026 Ann Berg (${address("ann.berg", "zarquon.zz")})`);
    const findings = scanFile(fontFile(font), NONE, pinned(font));
    expect(findings).toEqual([{ place: `${PATH} (name record 1)`, reason: "email" }]);
    expectNoValue(findings);
    const listed = copyright(`Copyright 2026 (${address("noreply", "zarquon.zz")})`);
    expect(scanFile(fontFile(listed), LISTED, pinned(listed))).toEqual([]);
  });

  it("finds every kind in the font's strings", () => {
    const font = sfnt([{ tag: "name", data: nameTable([windowsName(0, "Org 556000-0167"), windowsName(9, "Pnr 19900101-2385")]) }]);
    expect(scanFile(fontFile(font), NONE, pinned(font))).toEqual([
      { place: `${PATH} (name record 1)`, reason: "organisation-number" },
      { place: `${PATH} (name record 2)`, reason: "personal-identity-number" },
    ]);
  });

  it("finds an e-mail address in a printable run of a table, and outside the tables", () => {
    const font = sfnt([
      { tag: "name", data: nameTable([windowsName(1, "Testsans")]) },
      { tag: "zzzz", data: hidden(Buffer.from(`notes: ${address("bo", "zarquon.zz")}`)) },
    ]);
    expect(scanFile(fontFile(font), NONE, pinned(font))).toEqual([{ place: `${PATH} (table 2)`, reason: "email" }]);
    const gap = sfnt([{ tag: "name", data: nameTable([]) }], { gap: hidden(Buffer.from(address("bo", "zarquon.zz"))) });
    expect(scanFile(fontFile(gap), NONE, pinned(gap))).toEqual([{ place: `${PATH} (outside its tables)`, reason: "email" }]);
  });

  it("reads no number in a run of a table: glyph data holds runs of digits that pass the number rules by chance", () => {
    // Two of the nine pinned files hold such a run in their glyph variation table.
    const font = sfnt([
      { tag: "name", data: nameTable([windowsName(1, "Testsans")]) },
      { tag: "gvar", data: hidden(Buffer.from("+5560000167-19900101-2385+")) },
    ]);
    expect(scanFile(fontFile(font), NONE, pinned(font))).toEqual([]);
  });

  it("refuses a pinned font it cannot read", () => {
    const collection = sfnt([], { version: "ttcf" });
    expect(scanFile(fontFile(collection), NONE, pinned(collection))).toEqual([
      { place: `${PATH} (a font collection)`, reason: "font" },
    ]);
  });
});

describe("the third-party list", () => {
  const OFL = "packages/ui/fonts/t/OFL.txt";
  const ann = address("ann.berg", "zarquon.zz");
  const bo = address("bo", "zarquon.zz");
  const thirdParty = parseThirdParty(`# Third-party values\n${OFL} email ${ann}\n`).values;

  it("lets a file on the list hold its listed values", () => {
    const text = `Copyright 2026 Ann Berg (${ann}), with Reserved Font Name "Testsans".\n`;
    expect(scanFile(file(OFL, text), NONE, undefined, thirdParty)).toEqual([]);
  });

  it("finds a second value in a file on the list, and the listed value in a file off it", () => {
    const findings = scanFile(file(OFL, `Copyright (${ann})\nand (${bo})\n`), NONE, undefined, thirdParty);
    expect(findings).toEqual([{ place: `${OFL}:2`, reason: "email" }]);
    expect(scanFile(file("docs/a.md", `(${ann})\n`), NONE, undefined, thirdParty)).toEqual([
      { place: "docs/a.md:1", reason: "email" },
    ]);
    expectNoValue(findings);
  });

  it("lets a pinned font on the list hold its listed values", () => {
    const path = "packages/ui/fonts/t/T.ttf";
    const font = sfnt([{ tag: "name", data: nameTable([windowsName(0, `Copyright 2026 (${ann})`)]) }]);
    const list = parseThirdParty(`${path} email ${ann}\n`).values;
    expect(scanFile(file(path, font), NONE, parseFontPins(pinLine(path, font)).pins, list)).toEqual([]);
  });

  it("fails on a listed value that is gone from its file, or whose file is gone, so the list cannot go stale", () => {
    const list = parseThirdParty(`${OFL} email ${ann}\n${OFL} email ${bo}\ndocs/gone.txt email ${bo}\n`).values;
    const findings = scanFiles([file(OFL, `Copyright (${ann})\n`)], NONE, { thirdParty: list, wholeTree: true });
    expect(findings).toEqual([
      { place: "scripts/fixtures/third-party.txt:2", reason: "stale" },
      { place: "scripts/fixtures/third-party.txt:3", reason: "stale" },
    ]);
    expectNoValue(findings);
  });

  it("lets the list itself hold its listed values, which does not count as the value being in its file", () => {
    const LIST = "scripts/fixtures/third-party.txt";
    const text = `# The list, with ${bo} in a comment\n${OFL} email ${ann}\n`;
    const list = parseThirdParty(text).values;
    expect(scanFiles([file(LIST, text)], NONE, { thirdParty: list, wholeTree: true })).toEqual([
      { place: `${LIST}:1`, reason: "email" },
      { place: `${LIST}:2`, reason: "stale" },
    ]);
    expect(scanFile(file("scripts/other.txt", text), NONE, undefined, list)).toEqual([
      { place: "scripts/other.txt:1", reason: "email" },
      { place: "scripts/other.txt:2", reason: "email" },
    ]);
  });

  it("checks for stale values only over the whole tree, not over the staged files", () => {
    const list = parseThirdParty(`docs/gone.txt email ${bo}\n`).values;
    expect(scanFiles([], NONE, { thirdParty: list, wholeTree: false })).toEqual([]);
  });
});

describe("the pinned font files in the whole tree", () => {
  const font = sfnt([{ tag: "name", data: nameTable([]) }]);
  const pins = parseFontPins(
    [pinLine("fonts/gone.ttf", font), pinLine("fonts/came.ttf", font, "awaited"), pinLine("fonts/later.ttf", font, "awaited")].join("\n"),
  ).pins;

  it("fails on a present entry whose file is gone and an awaited entry whose file has come", () => {
    expect(scanFiles([file("fonts/came.ttf", font)], NONE, { pins, wholeTree: true })).toEqual([
      { place: "scripts/names/font-files.txt:1", reason: "gone" },
      { place: "scripts/names/font-files.txt:2", reason: "arrived" },
    ]);
  });

  it("does not look at the list's state over the staged files", () => {
    expect(scanFiles([file("fonts/came.ttf", font)], NONE, { pins, wholeTree: false })).toEqual([]);
  });

  it("is reported with what to do", () => {
    const findings: Finding[] = [
      { place: "fonts/a.ttf", reason: "unpinned" },
      { place: "fonts/b.ttf (a font collection)", reason: "font" },
      { place: "scripts/names/font-files.txt:1", reason: "gone" },
      { place: "scripts/names/font-files.txt:2", reason: "arrived" },
      { place: "scripts/fixtures/third-party.txt:3", reason: "stale" },
    ];
    expect(report(findings, 3).slice(0, 5)).toEqual([
      "fixtures: fonts/a.ttf is a font file that scripts/names/font-files.txt does not pin by its path, size and SHA-256.",
      "fixtures: fonts/b.ttf (a font collection) is a font file the fixture guard cannot read.",
      "fixtures: scripts/names/font-files.txt:1 pins a font file as present that is not in the repository.",
      "fixtures: scripts/names/font-files.txt:2 marks a font file as awaited that is in the repository. Mark it present.",
      "fixtures: scripts/fixtures/third-party.txt:3 lists a value that its file does not hold. Remove the line.",
    ]);
  });
});
