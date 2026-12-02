// SPDX-License-Identifier: AGPL-3.0-only

// The fixture guard's list of third-party values: the public values that a
// file from a third party holds and that the guard would otherwise refuse,
// such as the public e-mail address of a font's author in its licence or in
// its copyright record. Each entry names its file, so a value is let through
// only in that file. A file on the list may hold only its listed values, and
// a listed value that its file no longer holds fails the guard, so the list
// cannot go stale (check.ts).

import { isRepositoryPath } from "../names/font-files.ts";
import { entryProblem } from "./test-values.ts";
import type { Kind, Value } from "./values.ts";

/** Where the list sits, from the root of the repository. */
export const THIRD_PARTY_FILE = "scripts/fixtures/third-party.txt";

export interface ThirdPartyValue {
  /** The line of the list, for the report. */
  readonly line: number;
  readonly path: string;
  readonly kind: Kind;
  /** The value as the guard matches it: an address in lower case. */
  readonly key: string;
}

/** The listed values, by the path of their file. */
export type ThirdParty = ReadonlyMap<string, readonly ThirdPartyValue[]>;

export const NO_THIRD_PARTY: ThirdParty = new Map();

/**
 * Reads the list: one entry per line, "<path> email <address>". Empty lines
 * and lines that start with # are skipped. A problem names the line, never
 * the value. Only addresses are taken: a third party's licence holds no
 * personal identity number, and a new kind needs its own review.
 */
export function parseThirdParty(
  text: string,
  file = THIRD_PARTY_FILE,
): { readonly values: ThirdParty; readonly problems: readonly string[] } {
  const values = new Map<string, ThirdPartyValue[]>();
  const problems: string[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    const place = `${file}:${String(index + 1)}`;
    const [path = "", kind = "", value = "", ...rest] = line.split(/\s+/);
    if (kind !== "email" || value === "" || rest.length > 0) {
      problems.push(`${place} is not "<path> email <address>".`);
      continue;
    }
    if (!isRepositoryPath(path)) {
      problems.push(`${place}: the path is not a file inside the repository.`);
      continue;
    }
    const problem = entryProblem(kind, value, new Date().getFullYear());
    if (problem !== undefined) {
      problems.push(`${place}: the value ${problem}.`);
      continue;
    }
    const listed = values.get(path) ?? [];
    if (listed.some((entry) => entry.key === value)) {
      problems.push(`${place}: the value is on the list for this file already.`);
      continue;
    }
    values.set(path, [...listed, { line: index + 1, path, kind, key: value }]);
  }
  return { values, problems };
}

/** The entry that lets this value through in the file at this path, if any. */
export function allowedIn(list: ThirdParty, path: string, value: Value): ThirdPartyValue | undefined {
  return list.get(path)?.find((entry) => entry.kind === value.kind && entry.key === value.key);
}

/** True when the list holds this value for some file: the list itself may hold it. */
export function isOnList(list: ThirdParty, value: Value): boolean {
  return [...list.values()].some((entries) => entries.some((entry) => entry.kind === value.kind && entry.key === value.key));
}
