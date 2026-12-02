// SPDX-License-Identifier: AGPL-3.0-only

// The pinned font files (docs/plan.md, section 6): the only ttf, otf and
// woff2 files that the names check and the fixture guard read, each by its
// path, size and SHA-256. The list sits next to the names check, and the check
// reads it from the checkout it runs in. On a pull request that is the default
// branch's checkout, so a PR cannot pin its own font files.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Where the list sits, from the root of the repository. */
export const FONT_FILES = "scripts/names/font-files.txt";

/** The font files that the checks can read, once the list pins them. woff, eot and ttc stay refused. */
export const FONT_EXTENSIONS: ReadonlySet<string> = new Set(["ttf", "otf", "woff2"]);

/** present: the file is in the repository. awaited: a later PR adds it. */
export type PinState = "present" | "awaited";

export interface FontPin {
  /** The line of the list, for the report. */
  readonly line: number;
  readonly state: PinState;
  readonly path: string;
  /** The file's size in bytes. */
  readonly bytes: number;
  /** Its SHA-256, in lower-case hex. */
  readonly sha256: string;
  /** The upstream commit the file comes from. */
  readonly upstream: string;
  /** The address the file comes from, byte for byte. */
  readonly source: string;
}

/** The pinned files, by path. */
export type FontPins = ReadonlyMap<string, FontPin>;

export const NO_PINS: FontPins = new Map();

export class FontListError extends Error {
  override readonly name = "FontListError";
}

const FORM = "<state> <path> <bytes> <sha256> <upstream commit> <source address>";
const STATES: readonly string[] = ["present", "awaited"];
const SIZE = /^[1-9]\d*$/;
const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;

/** The file extension of a path, in lower case, or "" when its name has none. */
function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** True for a ttf, otf or woff2 file: one the checks read only when the list pins it. */
export function isFontPath(path: string): boolean {
  return FONT_EXTENSIONS.has(extensionOf(path));
}

/**
 * True for a path that stays inside the repository, as git gives one: parts
 * joined by "/", none of them empty, "." or "..", and no backslash.
 */
export function isRepositoryPath(path: string): boolean {
  return !path.includes("\\") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/** Why the fields of an entry do not make one, or undefined when they do. */
function entryProblem(fields: readonly string[]): string | undefined {
  const [state = "", path = "", bytes = "", sha256 = "", upstream = "", source = ""] = fields;
  if (fields.length !== 6) {
    return `is not "${FORM}".`;
  }
  if (!STATES.includes(state)) {
    return "has a state other than present or awaited.";
  }
  if (!isRepositoryPath(path) || !isFontPath(path)) {
    return "has a path that is not a ttf, otf or woff2 file inside the repository.";
  }
  if (!SIZE.test(bytes)) {
    return "has a size that is not a whole number of bytes above zero.";
  }
  if (!SHA256.test(sha256)) {
    return "has a SHA-256 that is not 64 hex digits in lower case.";
  }
  if (!COMMIT.test(upstream)) {
    return "has an upstream commit that is not 40 hex digits in lower case.";
  }
  return source.startsWith("https://") ? undefined : "has a source address that does not start with https://.";
}

/**
 * Reads the list: one entry per line, "<state> <path> <bytes> <sha256>
 * <upstream commit> <source address>". Empty lines and lines that start with #
 * are skipped. A problem names the line, never what it holds.
 */
export function parseFontPins(text: string, file = FONT_FILES): { readonly pins: FontPins; readonly problems: readonly string[] } {
  const pins = new Map<string, FontPin>();
  const problems: string[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    const place = `${file}:${String(index + 1)}`;
    const fields = line.split(/\s+/);
    const problem = entryProblem(fields);
    if (problem !== undefined) {
      problems.push(`${place} ${problem}`);
      continue;
    }
    const [state, path = "", bytes, sha256 = "", upstream = "", source = ""] = fields;
    if (pins.has(path)) {
      problems.push(`${place} pins a path that is on the list already.`);
      continue;
    }
    pins.set(path, { line: index + 1, state: state as PinState, path, bytes: Number(bytes), sha256, upstream, source });
  }
  return { pins, problems };
}

/**
 * The list of the checkout at `cwd`, or an empty one when it has none, so
 * that every font file is refused. A list with problems fails the check.
 */
export function readFontPins(cwd: string): FontPins {
  let text: string;
  try {
    text = readFileSync(join(cwd, ...FONT_FILES.split("/")), "utf8");
  } catch {
    return NO_PINS;
  }
  const { pins, problems } = parseFontPins(text);
  if (problems.length > 0) {
    throw new FontListError(problems.join("\n"));
  }
  return pins;
}

/** True when the list pins a file at this path with exactly these bytes, in either state. */
export function isPinned(pins: FontPins, path: string, bytes: Uint8Array): boolean {
  const pin = pins.get(path);
  return pin?.bytes === bytes.length && createHash("sha256").update(bytes).digest("hex") === pin.sha256;
}

export interface PinProblem {
  readonly line: number;
  /** gone: a present entry whose file is not there. arrived: an awaited entry whose file is. */
  readonly problem: "gone" | "arrived";
}

/**
 * Where the list and the whole tree disagree: a present entry whose file is
 * not in it, and an awaited entry whose file is. Only a check that has every
 * tracked file asks this. A tracked file that is gone from the working tree
 * counts as not there.
 */
export function pinProblems(
  pins: FontPins,
  files: readonly { readonly path: string; readonly bytes: Uint8Array | undefined }[],
): PinProblem[] {
  const there = new Set(files.filter((file) => file.bytes !== undefined).map((file) => file.path));
  const problems: PinProblem[] = [];
  for (const pin of pins.values()) {
    if (pin.state === "present" && !there.has(pin.path)) {
      problems.push({ line: pin.line, problem: "gone" });
    } else if (pin.state === "awaited" && there.has(pin.path)) {
      problems.push({ line: pin.line, problem: "arrived" });
    }
  }
  return problems.sort((a, b) => a.line - b.line);
}
