// SPDX-License-Identifier: AGPL-3.0-only

// Two Vitest runs measure coverage: the Node run (vitest.config.ts) and the
// browser run (vitest.browser.config.ts). A v8 report counts every file of
// its include list that no test loaded as 0%, so each part of the repository
// belongs to exactly one run, which checks its floor, and both configs take
// their lists and floors from vitest.floors.ts (plan 2.18, D43). Floors only
// go up (docs/decisions/0010-quality-gates.md).

import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import browserConfig from "../../vitest.browser.config.ts";
import nodeConfig from "../../vitest.config.ts";
import { COVERAGE_EXCLUDE, PARTS, coverageOf, type Part } from "../../vitest.floors.ts";
import { floorProblems, ownerProblems } from "./coverage-floors.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** The coverage include list before the browser run came (slice 2d, part 3a), and the new package. */
const BEFORE = ["packages/*/src/**/*.{ts,tsx}", "packages/*/scripts/**/*.ts", "apps/*/src/**/*.{ts,tsx}", "scripts/**/*.ts"];
const NEW = ["packages/ui/src/**/*.{ts,tsx}", "packages/i18n/src/**/*.{ts,tsx}"];

/** The floors before the browser run came. No part's floor may go below its folder's. */
const FLOORS_BEFORE = {
  "packages/engine": { statements: 100, branches: 100, functions: 100, lines: 100 },
  "packages/contract": { statements: 100, branches: 100, functions: 100, lines: 100 },
  "packages/i18n": { statements: 100, branches: 100, functions: 100, lines: 100 },
  "packages/client": { statements: 100, branches: 100, functions: 100, lines: 100 },
  "packages/ui": { statements: 100, branches: 100, functions: 100, lines: 100 },
  "apps/server": { statements: 100, branches: 100, functions: 100, lines: 100 },
  "apps/web": { statements: 95, branches: 100, functions: 85, lines: 100 },
  scripts: { statements: 96, branches: 92, functions: 92, lines: 96 },
};

/** The files that the coverage of the repository must hold: those of BEFORE and NEW, outside node_modules. */
function sourceFiles(): string[] {
  const found = new Set<string>();
  for (const pattern of [...BEFORE, ...NEW]) {
    for (const file of globSync(pattern, { cwd: ROOT, exclude: (name) => name === "node_modules" })) {
      found.add(file.replaceAll("\\", "/"));
    }
  }
  return [...found].sort();
}

interface Coverage {
  readonly include?: unknown;
  readonly exclude?: unknown;
  readonly thresholds?: unknown;
}

const coverageIn = (config: { test?: { coverage?: Coverage } }): Coverage => config.test?.coverage ?? {};

describe("the coverage of each part", () => {
  it("has exactly one run for every file that the coverage held before, and for packages/ui", () => {
    const files = sourceFiles();
    expect(files).toContain("packages/ui/src/index.ts");
    expect(files).toContain("packages/i18n/src/index.ts");
    expect(files).toContain("scripts/guards/coverage-floors.ts");
    expect(ownerProblems(PARTS, files)).toEqual([]);
  });

  it("gives packages/ui's components and the web app to the browser run, and the rest to the Node run", () => {
    const runOf = (folder: string): string | undefined => PARTS.find((part) => part.folder === folder)?.run;
    for (const folder of ["packages/ui/src", "apps/web/src"]) {
      expect(runOf(folder), folder).toBe("browser");
    }
    for (const folder of ["packages/engine/src", "packages/contract/src", "packages/i18n/src", "packages/client", "packages/ui/scripts", "apps/server/src", "scripts"]) {
      expect(runOf(folder), folder).toBe("node");
    }
  });

  it("runs every test of the web app in the browser, and none in Node (plan 2.18)", () => {
    const names = (config: { test?: { projects?: unknown } }): unknown[] =>
      ((config.test?.projects ?? []) as { test?: { name?: unknown } }[]).map((project) => project.test?.name);
    expect(names(nodeConfig)).not.toContain("web");
    expect(names(browserConfig)).toContain("web");
    const tests = globSync("apps/web/src/**/*.test.{ts,tsx}", { cwd: ROOT }).map((file) => file.replaceAll("\\", "/"));
    expect(tests.length).toBeGreaterThan(0);
    expect(tests.filter((file) => !/.browser.test.tsx?$/.test(file))).toEqual([]);
  });

  it("runs every test of the browser suite's helpers in Node (#160)", () => {
    const projects = (nodeConfig.test?.projects ?? []) as { test?: { include?: string[] } }[];
    const run = new Set(projects.flatMap((project) => globSync(project.test?.include ?? [], { cwd: ROOT })).map((file) => file.replaceAll("\\", "/")));
    const tests = globSync("apps/web/e2e/**/*.test.ts", { cwd: ROOT }).map((file) => file.replaceAll("\\", "/"));
    expect(tests).toContain("apps/web/e2e/support/person.test.ts");
    expect(tests.filter((file) => !run.has(file))).toEqual([]);
  });

  it("keeps every floor at least where it was, and packages/ui at 100%", () => {
    expect(floorProblems(PARTS, FLOORS_BEFORE)).toEqual([]);
  });

  it("is what both configs measure", () => {
    for (const [config, run] of [
      [nodeConfig, "node"],
      [browserConfig, "browser"],
    ] as const) {
      const expected = coverageOf(run);
      const found = coverageIn(config);
      expect(found.include, run).toEqual(expected.include);
      expect(found.exclude, run).toEqual(COVERAGE_EXCLUDE);
      expect(found.thresholds, run).toEqual(expected.thresholds);
      expect(expected.include.length, run).toBeGreaterThan(0);
    }
  });

  it("gives each part's floor to its own files", () => {
    expect(coverageOf("browser").thresholds).toEqual({
      "packages/ui/src/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
      "apps/web/src/**": { statements: 95, branches: 100, functions: 85, lines: 100 },
    });
    expect(coverageOf("node").thresholds["apps/web/src/**"]).toBeUndefined();
  });
});

describe("the coverage guard", () => {
  const part = (folder: string, run: Part["run"], include: string[], statements = 100): Part => ({
    folder,
    run,
    include,
    floor: { statements, branches: 100, functions: 100, lines: 100 },
  });

  it("fails a file that no run measures", () => {
    const parts = [part("packages/kilvant/src", "node", ["packages/kilvant/src/**/*.ts"])];
    expect(ownerProblems(parts, ["packages/kilvant/src/a.ts", "packages/zorbex/src/b.tsx"])).toEqual([
      "packages/zorbex/src/b.tsx is in no run's coverage. Give its folder to one run in vitest.floors.ts.",
    ]);
  });

  it("fails a file that both runs, or two parts, measure", () => {
    const parts = [
      part("packages/kilvant/src", "node", ["packages/kilvant/src/**/*.ts"]),
      part("packages/kilvant/src/b", "browser", ["packages/kilvant/src/b/**/*.ts"]),
    ];
    expect(ownerProblems(parts, ["packages/kilvant/src/a.ts", "packages/kilvant/src/b/c.ts"])).toEqual([
      "packages/kilvant/src/b/c.ts is in the coverage of packages/kilvant/src and packages/kilvant/src/b. Give it to one of them.",
    ]);
  });

  it("fails a part whose files lie outside its folder", () => {
    const parts = [part("packages/kilvant/src", "node", ["packages/zorbex/src/**/*.ts"])];
    expect(ownerProblems(parts, ["packages/zorbex/src/a.ts"])).toEqual([
      "packages/kilvant/src measures packages/zorbex/src/**/*.ts, outside its folder.",
    ]);
  });

  it("fails a floor that went down, in any measure, and a part with no floor before it", () => {
    const lowered = { ...part("apps/web/src", "browser", ["apps/web/src/**/*.tsx"]), floor: { statements: 95, branches: 99, functions: 84, lines: 100 } };
    expect(floorProblems([lowered, part("packages/zorbex/src", "node", [])], FLOORS_BEFORE)).toEqual([
      "apps/web/src: the branches floor is 99, below 100.",
      "apps/web/src: the functions floor is 84, below 85.",
      "packages/zorbex/src has no floor before it in the guard. Add its package with its floor.",
    ]);
  });

  it("holds a part in a subfolder to its package's floor", () => {
    expect(floorProblems([part("packages/ui/scripts", "node", [], 99)], FLOORS_BEFORE)).toEqual([
      "packages/ui/scripts: the statements floor is 99, below 100.",
    ]);
    expect(floorProblems([part("scripts", "node", [], 96)], FLOORS_BEFORE)).toEqual([]);
  });
});
