// SPDX-License-Identifier: AGPL-3.0-only

// No file of the repository holds a control of the text's direction: the
// embeddings and the overrides, U+202A to U+202E, and the isolates, U+2066
// to U+2069. A reviewer cannot see one, and an editor or a diff view that
// applies the direction rules reorders the rest of its line, so the code on
// the screen is not the code that runs. A test or a check that needs one
// writes it as an escape, such as \u{202E}. A file with a NUL byte is
// binary, and is not read as text.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gitText, nulList } from "../names/git.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** A control of the text's direction. */
const DIRECTION_CONTROL = /[\u{202A}-\u{202E}\u{2066}-\u{2069}]/u;

/** The places, as path:line, where `text` holds a control of the text's direction. */
function controlsIn(path: string, text: string): string[] {
  return text.split("\n").flatMap((line, index) => (DIRECTION_CONTROL.test(line) ? [`${path}:${String(index + 1)}`] : []));
}

/** The text of a file of the repository, or "" for one that is gone or binary. */
function textOf(path: string): string {
  let bytes: Buffer;
  try {
    bytes = readFileSync(`${ROOT}/${path}`);
  } catch {
    return "";
  }
  return bytes.includes(0) ? "" : bytes.toString("utf8");
}

const tracked = nulList(gitText(ROOT, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]));

describe("the text of the repository", () => {
  it("finds each control of the text's direction, on its line, and no other character", () => {
    expect(controlsIn("a.ts", "const a = 1;\nconst b = '\u{202E}';\n")).toEqual(["a.ts:2"]);
    for (const control of ["\u{202A}", "\u{202B}", "\u{202C}", "\u{202D}", "\u{202E}", "\u{2066}", "\u{2067}", "\u{2068}", "\u{2069}"]) {
      expect(controlsIn("a.ts", `x${control}y`), control.codePointAt(0)?.toString(16)).toEqual(["a.ts:1"]);
    }
    // The characters just outside the two ranges, a mark of the direction, a letter of a right-to-left script, and the escape of a control.
    expect(controlsIn("a.ts", "\u{2029}\u{202F}\u{2065}\u{206A}\u{200F}\u{05D0}\\u{202E}")).toEqual([]);
  });

  it("holds no control of the text's direction in any file: a test writes one as an escape, such as \\u{202E}", () => {
    expect(tracked.length).toBeGreaterThan(100);
    expect(tracked.flatMap((path) => controlsIn(path, textOf(path)))).toEqual([]);
  });
});
