// SPDX-License-Identifier: AGPL-3.0-only

// Keeps the exceptions to the minimum release age narrow and short-lived
// (docs/decisions/0010-quality-gates.md). pnpm-workspace.yaml installs a
// version only after it has been public for a while, so a hijacked release is
// likely found before it reaches an install. minimumReleaseAgeExclude lets a
// version in sooner, such as a security release. Each entry names one exact
// version that pnpm-lock.yaml installs, as name@1.2.3. A bare name, a range or
// a pattern exempts every version it matches, also those not yet published.
// An entry for a version that the lockfile no longer installs is an exception
// that nobody removed once the version was past the age. Both fail.
//
// The guard reads minimumReleaseAgeExclude as a key at the top of the file,
// with a block list, a flow list on one line, or no list. It fails any other
// form, which it cannot read.

import { yamlValue } from "./images.ts";
import { LOCKFILE, WORKSPACE } from "./node-types.ts";

const KEY = "minimumReleaseAgeExclude";
const RULE = "An exception to the minimum release age names one exact version, as name@1.2.3, that pnpm-lock.yaml installs, and goes once that version is past the age.";
const FORM = "Write it as a block list with one name@version on each line, or leave it out when nothing is exempt.";

/** A package name, scoped or not. */
const NAME = String.raw`(?:@[a-z0-9~-][\w.~-]*\/)?[a-z0-9~-][\w.~-]*`;

/** An exact version: three numbers without leading zeros, and a prerelease if it has one. */
const VERSION = String.raw`(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9a-z-]+(?:\.[0-9a-z-]+)*)?`;

/** One package at one exact version. */
const EXACT = new RegExp(`^${NAME}@${VERSION}$`, "i");

/** The key at the top of the file, bare or quoted, up to its colon. */
const KEY_LINE = new RegExp(`^(?:${KEY}|"${KEY}"|'${KEY}')\\s*:`);

/** An entry of a block list: a dash, then a space or the end of the line. */
const ITEM = /^ *-(?: |$)/;

interface Entry {
  readonly text: string;
  readonly line: number;
}

/** The items of a flow list on one line, inside its brackets; undefined when they nest or a quote stays open. */
function flowItems(inner: string): string[] | undefined {
  const items: string[] = [];
  let current = "";
  let quote: string | undefined;
  for (const char of inner) {
    if (quote !== undefined) {
      quote = char === quote ? undefined : quote;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if ("[]{}".includes(char)) {
      return undefined;
    } else if (char === ",") {
      items.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  return quote === undefined ? [...items, current].map((item) => item.trim()).filter((item) => item !== "") : undefined;
}

/** The entries of the block list under the key on `lines[index]`; undefined when the guard cannot read it. */
function blockEntries(lines: readonly string[], index: number): Entry[] | undefined {
  const entries: Entry[] = [];
  let indent: number | undefined;
  for (const [offset, text] of lines.slice(index + 1).entries()) {
    if (/^\s*(?:#.*)?$/.test(text)) {
      continue;
    }
    const at = text.length - text.trimStart().length;
    const item = ITEM.test(text);
    if (item && (indent ?? at) === at) {
      indent = at;
      entries.push({ text: yamlValue(text.trimStart().slice(1)), line: index + offset + 2 });
    } else if (!item && at === 0) {
      return entries;
    } else {
      return undefined;
    }
  }
  return entries;
}

/** The entries that the key on `lines[index]` gives, after its colon or under it; undefined when the guard cannot read them. */
function entriesAt(lines: readonly string[], index: number, text: string): Entry[] | undefined {
  const value = text
    .slice(text.indexOf(":") + 1)
    .replace(/(?:^|\s+)#.*$/, "")
    .trim();
  if (value === "") {
    return blockEntries(lines, index);
  }
  if (/^(?:~|null|Null|NULL)$/.test(value)) {
    return [];
  }
  if (!value.startsWith("[") || !value.endsWith("]")) {
    return undefined;
  }
  return flowItems(value.slice(1, -1))?.map((item) => ({ text: yamlValue(item), line: index + 1 }));
}

/** Each name@version in a packages section of the lockfile, in either of its documents. */
function installed(lockfile: string): Set<string> {
  const found = new Set<string>();
  let inPackages = false;
  for (const line of lockfile.split(/\r?\n/)) {
    if (/^[^\s#]/.test(line)) {
      inPackages = /^packages:\s*$/.test(line);
      continue;
    }
    const key = /^ {2}(?:'[^']+'|"[^"]+"|[^\s'"#][^\s:]*):(?=\s|$)/.exec(line);
    if (inPackages && key !== null) {
      found.add(yamlValue(key[0].slice(0, -1)));
    }
  }
  return found;
}

/** What is wrong with one entry; undefined when it names an exact version that the lockfile installs. */
function entryProblem(entry: Entry, packages: ReadonlySet<string>): string | undefined {
  const where = `${WORKSPACE}:${String(entry.line)} exempts ${JSON.stringify(entry.text)}`;
  if (EXACT.test(entry.text)) {
    return packages.has(entry.text) ? undefined : `${where}, which ${LOCKFILE} does not install. The exception is stale: remove it. ${RULE}`;
  }
  if (/[*!]/.test(entry.text)) {
    return `${where}, a pattern, so every version of every package it matches skips the minimum release age. ${RULE}`;
  }
  if (entry.text.includes("||")) {
    return `${where}, more than one version in one entry. Give each version an entry of its own. ${RULE}`;
  }
  if (!entry.text.includes("@", 1)) {
    return `${where} with no version, so every version of it skips the minimum release age, also one not yet published. ${RULE}`;
  }
  return `${where}, which is no exact version, so every version it matches skips the minimum release age, also one not yet published. ${RULE}`;
}

/** What is wrong with the exceptions to the minimum release age, in the order of the file; empty when nothing is. */
export function releaseAgeProblems(read: (path: string) => string | undefined): string[] {
  const workspace = read(WORKSPACE);
  const lockfile = read(LOCKFILE);
  if (workspace === undefined || lockfile === undefined) {
    return [WORKSPACE, LOCKFILE].filter((path) => read(path) === undefined).map((path) => `${path} is missing.`);
  }
  const packages = installed(lockfile);
  const lines = workspace.split(/\r?\n/);
  return [...lines.entries()].flatMap(([index, text]) => {
    if (!KEY_LINE.test(text)) {
      return [];
    }
    const entries = entriesAt(lines, index, text);
    if (entries === undefined) {
      return [`${WORKSPACE}:${String(index + 1)} gives ${KEY} in a form that the guard cannot read. ${FORM}`];
    }
    return entries.flatMap((entry) => entryProblem(entry, packages) ?? []);
  });
}
