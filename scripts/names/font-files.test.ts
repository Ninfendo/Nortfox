// SPDX-License-Identifier: AGPL-3.0-only

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pinLine, sha256, UPSTREAM } from "../testing/fonts.ts";
import {
  FONT_FILES,
  FontListError,
  isFontPath,
  isPinned,
  parseFontPins,
  pinProblems,
  readFontPins,
} from "./font-files.ts";

const BYTES = Buffer.from("not a real font, only bytes to hash");
const OTHER = Buffer.from("other bytes of the same kind, to hash");
const PATH = "packages/ui/fonts/a/A.woff2";
const SOURCE = "https://example.org/a/A.woff2";

describe("parseFontPins", () => {
  it("reads one entry per line, and skips empty lines and comments", () => {
    const { pins, problems } = parseFontPins(
      [
        "# The pinned font files",
        "",
        pinLine(PATH, BYTES),
        `  ${pinLine("packages/ui/fonts/b/B.otf", OTHER, "awaited")}  `,
        "# a comment",
      ].join("\n"),
    );
    expect(problems).toEqual([]);
    expect([...pins.values()]).toEqual([
      { line: 3, state: "present", path: PATH, bytes: BYTES.length, sha256: sha256(BYTES), upstream: UPSTREAM, source: `https://example.org/fonts/${PATH}` },
      {
        line: 4,
        state: "awaited",
        path: "packages/ui/fonts/b/B.otf",
        bytes: OTHER.length,
        sha256: sha256(OTHER),
        upstream: UPSTREAM,
        source: "https://example.org/fonts/packages/ui/fonts/b/B.otf",
      },
    ]);
  });

  it("reads a ttf, an otf and a woff2 file, in any case of its extension", () => {
    const text = ["a.ttf", "b.OTF", "c.Woff2"].map((name) => pinLine(`fonts/${name}`, BYTES)).join("\n");
    expect(parseFontPins(text).problems).toEqual([]);
  });

  const sha = sha256(BYTES);
  it.each([
    ["too few fields", `present ${PATH} 12 ${sha} ${UPSTREAM}`],
    ["too many fields", `present ${PATH} 12 ${sha} ${UPSTREAM} ${SOURCE} more`],
    ["an unknown state", `pinned ${PATH} 12 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a woff file", `present fonts/a.woff 12 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["an eot file", `present fonts/a.eot 12 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a ttc file", `present fonts/a.ttc 12 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a file that is not a font", `present fonts/a.txt 12 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["an absolute path", `present /fonts/a.ttf 12 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a path that leaves the repository", `present fonts/../../a.ttf 12 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a path with a backslash", `present fonts\\a.ttf 12 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a path with an empty part", `present fonts//a.ttf 12 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a path with a dot part", `present fonts/./a.ttf 12 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a size of zero", `present ${PATH} 0 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a size that is not a number", `present ${PATH} 12kB ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a size with a leading zero", `present ${PATH} 012 ${sha} ${UPSTREAM} ${SOURCE}`],
    ["a short SHA-256", `present ${PATH} 12 ${sha.slice(1)} ${UPSTREAM} ${SOURCE}`],
    ["a SHA-256 in capitals", `present ${PATH} 12 ${sha.toUpperCase()} ${UPSTREAM} ${SOURCE}`],
    ["a short commit", `present ${PATH} 12 ${sha} ${UPSTREAM.slice(1)} ${SOURCE}`],
    ["a source that is not https", `present ${PATH} 12 ${sha} ${UPSTREAM} http://example.org/a.ttf`],
  ])("refuses %s, and names only the line", (_case, line) => {
    const { pins, problems } = parseFontPins(`# list\n${line}\n`);
    expect(pins.size).toBe(0);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^scripts\/names\/font-files\.txt:2 /);
    expect(problems[0]).not.toContain(sha);
  });

  it("refuses a path that is on the list twice, also in another state", () => {
    const { pins, problems } = parseFontPins([pinLine(PATH, BYTES), pinLine(PATH, OTHER, "awaited")].join("\n"), "list.txt");
    expect(pins.size).toBe(1);
    expect(problems).toEqual(["list.txt:2 pins a path that is on the list already."]);
  });
});

describe("isFontPath", () => {
  it.each([
    ["a.ttf", true],
    ["dir/a.OTF", true],
    ["a.woff2", true],
    ["a.woff", false],
    ["a.eot", false],
    ["a.ttc", false],
    ["a.otc", false],
    ["ttf", false],
    ["dir.ttf/a.txt", false],
  ])("%s: %s", (path, expected) => {
    expect(isFontPath(path)).toBe(expected);
  });
});

describe("isPinned", () => {
  const pins = parseFontPins([pinLine(PATH, BYTES), pinLine("fonts/b.ttf", OTHER, "awaited")].join("\n")).pins;

  it("holds a file whose path, size and SHA-256 are on the list, in either state", () => {
    expect(isPinned(pins, PATH, BYTES)).toBe(true);
    expect(isPinned(pins, "fonts/b.ttf", OTHER)).toBe(true);
  });

  it("does not hold a file at another path, with another hash, or with another size", () => {
    expect(isPinned(pins, "packages/ui/fonts/a/B.woff2", BYTES)).toBe(false);
    expect(isPinned(pins, PATH, OTHER)).toBe(false);
    const sameHashOtherSize = parseFontPins(
      `present ${PATH} ${String(BYTES.length + 1)} ${sha256(BYTES)} ${UPSTREAM} ${SOURCE}`,
    ).pins;
    expect(isPinned(sameHashOtherSize, PATH, BYTES)).toBe(false);
  });
});

describe("pinProblems", () => {
  const pins = parseFontPins(
    [pinLine("fonts/here.ttf", BYTES), pinLine("fonts/gone.ttf", BYTES), pinLine("fonts/later.ttf", BYTES, "awaited"), pinLine("fonts/came.ttf", BYTES, "awaited")].join("\n"),
  ).pins;

  it("finds a present entry whose file is gone, and an awaited entry whose file has come", () => {
    const files = [
      { path: "fonts/here.ttf", bytes: BYTES },
      { path: "fonts/came.ttf", bytes: BYTES },
      { path: "README.md", bytes: Buffer.from("text") },
    ];
    expect(pinProblems(pins, files)).toEqual([
      { line: 2, problem: "gone" },
      { line: 4, problem: "arrived" },
    ]);
  });

  it("counts a tracked file that is gone from the working tree as gone", () => {
    expect(pinProblems(pins, [{ path: "fonts/here.ttf", bytes: undefined }, { path: "fonts/gone.ttf", bytes: BYTES }])).toEqual([
      { line: 1, problem: "gone" },
    ]);
  });
});

describe("readFontPins", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** A checkout: a folder that holds the list at its place, or no list. */
  const checkout = (list?: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "nortfox-pins-"));
    dirs.push(dir);
    if (list !== undefined) {
      const path = join(dir, ...FONT_FILES.split("/"));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, list);
    }
    return dir;
  };

  it("reads the list from the checkout, and an empty list when the checkout has none", () => {
    expect(readFontPins(checkout()).size).toBe(0);
    expect([...readFontPins(checkout(pinLine(PATH, BYTES))).keys()]).toEqual([PATH]);
  });

  it("fails on a list with problems, and names the lines", () => {
    const dir = checkout(`${pinLine(PATH, BYTES)}\nbroken\n`);
    expect(() => readFontPins(dir)).toThrow(FontListError);
    expect(() => readFontPins(dir)).toThrow(/^scripts\/names\/font-files\.txt:2 /);
  });
});

describe("the committed list", () => {
  it("has no problems", () => {
    const text = readFileSync(new URL("./font-files.txt", import.meta.url), "utf8");
    expect(parseFontPins(text).problems).toEqual([]);
  });
});
