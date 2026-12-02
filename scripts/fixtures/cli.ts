// SPDX-License-Identifier: AGPL-3.0-only

// The fixture guard (docs/plan.md, step 1). It refuses a real-looking
// personal identity number, coordination number, organisation number or
// e-mail address that is not on its list of test values,
// scripts/fixtures/test-values.txt, or, in a file from a third party, on the
// list of third-party values, scripts/fixtures/third-party.txt. It reads a font
// file only when scripts/names/font-files.txt pins it. Modes:
//
//   --all      every tracked file, its path and contents, and both lists
//              against the whole tree ("pnpm fixtures", CI)
//   --staged   the staged files, as staged (the pre-commit hook)
//
// It reads files the way the names check does (../names/sources.ts), and
// prints only where a value is and its kind, never the value.

import { readFileSync } from "node:fs";
import { allSource, stagedSource, type Source } from "../names/sources.ts";
import { report, scanFiles } from "./check.ts";
import { parseTestValues } from "./test-values.ts";
import { parseThirdParty } from "./third-party.ts";

export interface Io {
  readonly cwd: string;
  /** The text of the list of test values. */
  readonly testValues: () => string;
  /** The text of the list of third-party values. */
  readonly thirdParty: () => string;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const USAGE = "Usage: node scripts/fixtures/cli.ts --all | --staged";

/**
 * What a mode checks: its files, and the pinned font list of the checkout.
 * Neither mode reads the marker allowlist, so its base is HEAD.
 */
function sourceOf(mode: string, cwd: string): Source {
  return mode === "--all" ? allSource(cwd, "HEAD") : stagedSource(cwd, "HEAD");
}

/** Prints a list's problems, and says to fix that list first. */
function listProblems(problems: readonly string[], list: string, io: Io): boolean {
  for (const problem of problems) {
    io.err(`fixtures: ${problem}`);
  }
  if (problems.length > 0) {
    io.err(`fixtures: fix the list of ${list} first.`);
  }
  return problems.length > 0;
}

/** Runs the guard and gives the exit code: 0 clean, 1 found or failed, 2 misused. */
export function main(args: readonly string[], io: Io): number {
  const [mode, ...rest] = args;
  if (mode === undefined || !["--all", "--staged"].includes(mode) || rest.length > 0) {
    io.err(`fixtures: ${mode === undefined ? "Choose a mode." : "Give one mode and nothing else."}`);
    io.err(USAGE);
    return 2;
  }
  let source: Source;
  let listText: string;
  let thirdPartyText: string;
  try {
    listText = io.testValues();
    thirdPartyText = io.thirdParty();
    source = sourceOf(mode, io.cwd);
  } catch (error) {
    io.err(`fixtures: could not read what to check: ${error instanceof Error ? error.message : "unknown error"}`);
    return 1;
  }
  const { values, problems } = parseTestValues(listText);
  const thirdParty = parseThirdParty(thirdPartyText);
  if (listProblems(problems, "test values", io) || listProblems(thirdParty.problems, "third-party values", io)) {
    return 1;
  }
  const findings = scanFiles(source.files, values, {
    pins: source.fontPins,
    thirdParty: thirdParty.values,
    wholeTree: source.wholeTree,
  });
  for (const line of report(findings, source.files.length)) {
    (findings.length === 0 ? io.out : io.err)(line);
  }
  return findings.length === 0 ? 0 : 1;
}

/** What the command line gives the guard: the lists of test values and third-party values next to this file, and the console. */
export function processIo(cwd: string): Io {
  return {
    cwd,
    testValues: () => readFileSync(new URL("./test-values.txt", import.meta.url), "utf8"),
    thirdParty: () => readFileSync(new URL("./third-party.txt", import.meta.url), "utf8"),
    out: (line) => {
      console.log(line);
    },
    err: (line) => {
      console.error(line);
    },
  };
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2), processIo(process.cwd()));
}
