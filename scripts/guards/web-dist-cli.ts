// SPDX-License-Identifier: AGPL-3.0-only

// The build job's check of the web app's build, apps/web/dist, after `pnpm
// build` (plan 2.14): every rule of web-dist.ts, with the size budgets that
// slice 2d's part 3b measured, and a budget of its own for each of the eight
// style files. index.html does not load a style's file, since
// packages/ui's applyLook adds its <link> at run time, so the budgets of
// index.html's files never measure them. Nor do they measure the app's
// second style file, which the frame, the company picker's page and Hantera
// NortFox ID bring (apps/web/src/signed-in.css), so it has a budget too.
//
// Measured on the build of part 3b: the first JavaScript file 441.7 kB
// (133.9 kB with gzip), the first CSS file 29.2 kB, and the style files
// 258.2 kB to 276.5 kB each. Each budget leaves room for the next parts. It
// is never raised: a part that needs more moves something out of the first
// files, as slice 3a's part 4 did, whose build measures 504.0 kB, 32.8 kB
// and, for the second style file, 39.5 kB.
//
//   node scripts/guards/web-dist-cli.ts

import { fileURLToPath } from "node:url";
import { readFontPins, type FontPins } from "../names/font-files.ts";
import { initialFiles, readDist, webDistProblems, type Budgets, type Dist } from "./web-dist.ts";

/** The budgets of the files that index.html loads, in bytes. */
export const BUDGETS: Budgets = { initialJs: 512_000, initialCss: 48_000 };

/** The budget of each style's file, in bytes. */
export const STYLE_FILE_BUDGET = 320_000;

/** The budget of the app's second style file, in bytes. */
export const SECOND_CSS_BUDGET = 64_000;

/** The eight styles, whose files the build holds under their names (packages/ui/src/theme/apply.ts). */
export const STYLES = ["vega", "nova", "maia", "lyra", "mira", "luma", "sera", "rhea"] as const;

/** A style's built file: assets/<style>-<Vite's hash>.css. */
const STYLE_FILE = new RegExp(`^assets/(${STYLES.join("|")})-[\\w-]{8}\\.css$`);

/** What is wrong with the style files of a build: one over its budget, or a style with no file. */
export function styleProblems(dist: Dist, budget: number): string[] {
  const problems: string[] = [];
  const found = new Set<string>();
  for (const [path, bytes] of dist) {
    const style = STYLE_FILE.exec(path)?.[1];
    if (style === undefined) {
      continue;
    }
    found.add(style);
    if (bytes.length > budget) {
      problems.push(`${path} is ${String(bytes.length)} bytes, over the budget of ${String(budget)} for a style's file.`);
    }
  }
  for (const style of STYLES.filter((name) => !found.has(name))) {
    problems.push(`The build holds no file of the style ${style}: applyLook could not load it.`);
  }
  return problems;
}

/** What a style file of the app's classes holds, and no style's file and no font's does. */
const CLASSES = /@layer utilities\s*\{/;

/** What is wrong with the app's second style file, which index.html does not load: it is over its budget, or it is not there. Vite names it by the files that bring it, so it is known by what it holds. */
export function secondCssProblems(dist: Dist, budget: number): string[] {
  const first = new Set(initialFiles(dist));
  const second = [...dist].filter(([path, bytes]) => path.endsWith(".css") && !first.has(path) && CLASSES.test(new TextDecoder().decode(bytes)));
  if (second.length === 0) {
    return ["The build holds no style file of the app's classes but the ones that index.html loads: the signed-in pages bring a second one (apps/web/src/signed-in.css)."];
  }
  return second.filter(([, bytes]) => bytes.length > budget).map(([path, bytes]) => `${path} is ${String(bytes.length)} bytes, over the budget of ${String(budget)} for the style file that the signed-in pages bring.`);
}

/** What is wrong with a build: web-dist.ts's rules with the measured budgets, the second style file's and the styles' files'. */
export function webDistCheck(dist: Dist, pins: FontPins): string[] {
  return [...webDistProblems(dist, pins, BUDGETS), ...secondCssProblems(dist, SECOND_CSS_BUDGET), ...styleProblems(dist, STYLE_FILE_BUDGET)];
}

/** Checks the build, prints each problem, and gives the exit code. */
export function main(readBuild: () => Dist, readPins: () => FontPins, io: { readonly out: (line: string) => void; readonly err: (line: string) => void }): number {
  const dist = readBuild();
  const problems = webDistCheck(dist, readPins());
  for (const problem of problems) {
    io.err(`web-dist: ${problem}`);
  }
  if (problems.length === 0) {
    io.out(`web-dist: the build passed, with ${String(dist.size)} files.`);
  }
  return problems.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  process.exitCode = main(
    () => readDist(`${root}apps/web/dist`),
    () => readFontPins(root),
    {
      out: (line) => {
        console.log(line);
      },
      err: (line) => {
        console.error(line);
      },
    },
  );
}
