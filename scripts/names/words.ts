// SPDX-License-Identifier: AGPL-3.0-only

// Loads the list of protected names. In CI the list comes from the
// PROTECTED_NAMES secret and nothing else; on a laptop it comes from that
// variable or from a file outside the repository. Nothing here ever prints a
// word from the list, or says which of them is marked.

import { homedir } from "node:os";
import { join } from "node:path";
import { fold } from "./fold.ts";

/** The shortest a folded name may be: shorter would match almost anything. */
export const MIN_WORD_LENGTH = 3;

/** The mark in front of the one name that a marker in an honoured folder exempts. */
const MARK = "+";

export interface ProtectedNames {
  /** Every name on the list, folded, the marked ones too. */
  readonly words: readonly string[];
  /**
   * The marked names, folded: the established system's. Only inside a folder
   * on the marker allowlist that holds its marker is such a name let through,
   * and only in the files' contents and in the part of their paths below the
   * folder (scan.ts, scanFile). Everywhere else it is refused like any other.
   */
  readonly exempt: readonly string[];
}

export type WordList =
  | ({ readonly kind: "words" } & ProtectedNames)
  | { readonly kind: "missing"; readonly required: boolean };

export type Environment = Readonly<Record<string, string | undefined>>;

export class WordListError extends Error {
  override readonly name = "WordListError";
}

/** True when the check runs in CI, where the list must be there. */
export function inCi(env: Environment): boolean {
  return env["GITHUB_ACTIONS"] === "true" || env["CI"] === "true";
}

/** Where the list sits on a laptop. */
export function localListPath(env: Environment): string {
  return env["NORTFOX_PROTECTED_NAMES_FILE"] ?? join(homedir(), ".nortfox", "protected-names.txt");
}

/**
 * Folds the list: one name per line; empty lines and # comments are skipped.
 * A line that starts with + marks its name. The + is read before the fold and
 * is not part of the name. A name that the list also holds unmarked, in any
 * spelling that folds the same, is not exempt. An older check folds the + away
 * as a separator, so it still refuses a marked name everywhere.
 */
export function parseWords(text: string): ProtectedNames {
  const words: string[] = [];
  const marked = new Set<string>();
  const unmarked = new Set<string>();
  let entry = 0;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    entry += 1;
    const isMarked = trimmed.startsWith(MARK);
    const folded = fold(isMarked ? trimmed.slice(MARK.length) : trimmed);
    if (folded.length < MIN_WORD_LENGTH) {
      throw new WordListError(
        `Entry ${String(entry)} of the protected names list is too short to check once folded.`,
      );
    }
    words.push(folded);
    (isMarked ? marked : unmarked).add(folded);
  }
  return { words: [...new Set(words)], exempt: [...marked].filter((word) => !unmarked.has(word)) };
}

export function loadWords(env: Environment, readText: (path: string) => string | undefined): WordList {
  const required = inCi(env);
  const fromEnv = env["PROTECTED_NAMES"];
  const text = fromEnv !== undefined && fromEnv.trim() !== "" ? fromEnv : required ? undefined : readText(localListPath(env));
  if (text === undefined) {
    return { kind: "missing", required };
  }
  const names = parseWords(text);
  if (names.words.length === 0) {
    return { kind: "missing", required };
  }
  return { kind: "words", ...names };
}
