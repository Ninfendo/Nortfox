// SPDX-License-Identifier: AGPL-3.0-only

// pnpm lint runs ESLint in more than one process, so that none comes near
// the memory that Node gives it (issue #262). Together the processes read
// each file that one `eslint .` reads, once, a file in a folder made later
// too, and each fails on a warning. The files are asked of ESLint's own
// ignore rules, with the real config, and no file is linted here.

import { ESLint } from "eslint";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { OWN_PROCESS, lint, lintRuns } from "./lint.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** What the arguments of an ESLint process say: the folders that it reads, and the options that leave a file out. */
function optionsOf(args: readonly string[]): { readonly targets: readonly string[]; readonly eslint: ESLint } {
  const targets: string[] = [];
  const ignorePatterns: string[] = [];
  let warnIgnored = true;
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at] ?? "";
    if (arg === "--ignore-pattern") {
      ignorePatterns.push(args[(at += 1)] ?? "");
    } else if (arg === "--max-warnings") {
      at += 1;
    } else if (arg === "--no-warn-ignored") {
      warnIgnored = false;
    } else {
      expect(arg, "a run takes a folder and these three options alone").not.toMatch(/^-/);
      targets.push(arg);
    }
  }
  return { targets, eslint: new ESLint({ cwd: ROOT, ignorePatterns, warnIgnored }) };
}

/** Whether an ESLint process with these arguments reads a file of the repository, by its path. */
function readerOf(args: readonly string[]): (path: string) => Promise<boolean> {
  const { targets, eslint } = optionsOf(args);
  return async (path) => targets.some((target) => target === "." || path.startsWith(`${target}/`)) && !(await eslint.isPathIgnored(`${ROOT}${path}`));
}

/** Every file of the repository that ESLint may read, as git lists it. */
function tracked(): string[] {
  const listed = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" });
  expect(listed.status, listed.stderr).toBe(0);
  return listed.stdout.split("\n").filter((path) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path));
}

/** Paths that no file has today, in folders beside the ones with a process of their own, and in ones that lint leaves out. */
const LATER = [
  "tools/probe.ts",
  "probe.config.ts",
  ".github/probe.ts",
  "apps/later/src/probe.ts",
  "apps/server-later/src/probe.ts",
  "apps/probe.ts",
  "packages/later/src/probe.ts",
  "packages/apps/server/probe.ts",
  "apps/server/later/probe.ts",
  "apps/web/later/probe.tsx",
];
const LEFT_OUT = ["apps/server/dist/main.js", "apps/web/dist/assets/index.js", "packages/client/dist/index.js", "coverage/probe.js", "node_modules/probe/index.js", "apps/web/node_modules/probe/index.js"];

describe("the processes of pnpm lint", () => {
  it("read each file that one process over the whole repository reads, once, and no other", async () => {
    const whole = readerOf(["."]);
    const readers = lintRuns().map(readerOf);
    const files = tracked();
    expect(files.length).toBeGreaterThan(900);
    for (const path of [...files, ...LATER, ...LEFT_OUT]) {
      const reads = await Promise.all(readers.map((reads) => reads(path)));
      expect(reads.filter(Boolean).length, path).toBe((await whole(path)) ? 1 : 0);
    }
    // The question means something: today's lint reads the later paths, and not the ones left out.
    expect(await Promise.all(LATER.map(whole))).toEqual(LATER.map(() => true));
    expect(await Promise.all(LEFT_OUT.map(whole))).toEqual(LEFT_OUT.map(() => false));
  });

  it("are one for each folder that holds much, and one for all the rest, each of which fails on a warning", () => {
    expect(OWN_PROCESS.filter((folder) => !existsSync(`${ROOT}${folder}`))).toEqual([]);
    expect(lintRuns()).toEqual([
      ["apps/server", "--max-warnings", "0"],
      ["apps/web", "--max-warnings", "0"],
      [".", "--ignore-pattern", "apps/server/", "--ignore-pattern", "apps/web/", "--no-warn-ignored", "--max-warnings", "0"],
    ]);
  });

  // A file given to pnpm lint goes on to each process. ESLint warns of one that the process leaves out, and a warning fails it.
  it("take a file of a folder that another process reads, and do not warn of it", async () => {
    const { eslint } = optionsOf(lintRuns().at(-1) ?? []);
    for (const file of ["apps/server/src/api/report.property.test.ts", "apps/web/vite.config.ts"]) {
      expect(existsSync(`${ROOT}${file}`), file).toBe(true);
      expect(await eslint.lintFiles([file]), file).toEqual([]);
    }
  });
});

describe("lint", () => {
  it("runs each process with the arguments it is given, one after another, also after one that fails, and then fails", () => {
    const ran: (readonly string[])[] = [];
    const run = (code: (args: readonly string[]) => number) => (args: readonly string[]) => {
      ran.push(args);
      return code(args);
    };
    expect(lint(run(() => 0), ["--fix"])).toBe(0);
    expect(ran).toEqual(lintRuns().map((args) => [...args, "--fix"]));
    for (const failing of lintRuns().map(([target]) => target)) {
      ran.length = 0;
      expect(lint(run(([target]) => (target === failing ? 1 : 0)), [])).toBe(1);
      expect(ran).toEqual(lintRuns());
    }
  });
});

describe("the script", () => {
  it("is the one that CI and pnpm check run", () => {
    const { scripts } = JSON.parse(readFileSync(`${ROOT}package.json`, "utf8")) as { readonly scripts: Readonly<Record<string, string>> };
    expect(scripts["lint"]).toBe("node scripts/lint.ts");
    expect(scripts["check"]?.split(" && ")).toContain("pnpm lint");
    expect(readFileSync(`${ROOT}.github/workflows/ci.yml`, "utf8")).toMatch(/^ +run: pnpm lint$/m);
  });
});
