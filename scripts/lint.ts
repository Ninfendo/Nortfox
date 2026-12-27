// SPDX-License-Identifier: AGPL-3.0-only

// pnpm lint, which CI and pnpm check run: ESLint over the whole repository,
// with every rule and no warning allowed, in more than one process.
//
// ESLint keeps the types of every file that it has read until it ends. In
// one process for the whole repository that came to 3.9 GB of the 4.3 GB
// that Node gives a process, and it ran out of memory (issue #262). So the
// two folders that hold the most get a process of their own, and everything
// else goes in a last one, which leaves those two out: a new folder is
// linted without a line here. The processes run one after another, so they
// need no more memory together than the largest of them.
//
// Measured on 2026-12-26, the most of the 4.3 GB that each used: apps/server
// 2.0 GB, apps/web 1.6 GB, everything else 2.2 GB. When one comes near three
// quarters, give a folder of it a process of its own. To measure it:
//
//   node --trace-gc scripts/lint.ts
//
// Any argument goes on to each process, such as pnpm lint --fix. A file is
// linted beside the whole repository, as with one process, and the last
// process does not warn when the file is in a folder that it leaves out.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The folders that each get a process of their own. */
export const OWN_PROCESS: readonly string[] = ["apps/server", "apps/web"];

/** The arguments of each ESLint process: one for each folder of OWN_PROCESS, and one for all the rest. */
export function lintRuns(): readonly (readonly string[])[] {
  const rest = [".", ...OWN_PROCESS.flatMap((folder) => ["--ignore-pattern", `${folder}/`]), "--no-warn-ignored"];
  return [...OWN_PROCESS.map((folder) => [folder]), rest].map((args) => [...args, "--max-warnings", "0"]);
}

/** Runs each process, also after one that fails, so one run shows every finding. Gives the exit code: 1 when any failed. */
export function lint(run: (args: readonly string[]) => number, more: readonly string[]): number {
  const codes = lintRuns().map((args) => run([...args, ...more]));
  return codes.every((code) => code === 0) ? 0 : 1;
}

if (import.meta.main) {
  const eslint = join(dirname(createRequire(import.meta.url).resolve("eslint/package.json")), "bin/eslint.js");
  const run = (args: readonly string[]): number =>
    // Node's own options go on too, such as --trace-gc.
    spawnSync(process.execPath, [...process.execArgv, eslint, ...args], { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "inherit" }).status ?? 1;
  process.exitCode = lint(run, process.argv.slice(2));
}
