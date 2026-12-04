// SPDX-License-Identifier: AGPL-3.0-only

// The build job's check of the web app's build (plan 2.14, step 4 of slice
// 2d's part 3b): web-dist.ts's rules with the size budgets that part 3b
// measured, and a budget of its own for each of the eight style files, which
// index.html does not load (theme/apply.ts adds its <link> at run time), so
// the budgets of index.html's files never measure them. The dist folders are
// made up; no font file is in them.

import { describe, expect, it } from "vitest";
import type { Dist } from "./web-dist.ts";
import { BUDGETS, STYLES, STYLE_FILE_BUDGET, main, styleProblems, webDistCheck } from "./web-dist-cli.ts";

/** A made-up build: index.html with one script and one stylesheet, and a file of each style of the given size. */
function dist(styleBytes: (style: string) => number = () => 1000, extra: Readonly<Record<string, number>> = {}): Dist {
  const files = new Map<string, Uint8Array>([
    ["index.html", new TextEncoder().encode('<script type="module" src="/assets/index-AbCd1234.js"></script><link rel="stylesheet" href="/assets/index-EfGh5678.css">')],
    ["assets/index-AbCd1234.js", new Uint8Array(1000)],
    ["assets/index-EfGh5678.css", new Uint8Array(1000)],
  ]);
  for (const style of STYLES) {
    files.set(`assets/${style}-Xy12_-ab.css`, new Uint8Array(styleBytes(style)));
  }
  for (const [path, bytes] of Object.entries(extra)) {
    files.set(path, new Uint8Array(bytes));
  }
  return files;
}

describe("the budgets", () => {
  it("are the ones measured in part 3b, with room for the next parts", () => {
    expect(BUDGETS).toEqual({ initialJs: 512_000, initialCss: 48_000 });
    expect(STYLE_FILE_BUDGET).toBe(320_000);
    expect(STYLES).toEqual(["vega", "nova", "maia", "lyra", "mira", "luma", "sera", "rhea"]);
  });
});

describe("styleProblems", () => {
  it("passes a build whose style files are each within the budget", () => {
    expect(styleProblems(dist(), STYLE_FILE_BUDGET)).toEqual([]);
  });

  it("fails a style file over its own budget, though index.html does not load it", () => {
    const build = dist((style) => (style === "luma" ? STYLE_FILE_BUDGET + 1 : 1000));
    expect(webDistCheck(build, new Map())).toEqual([
      `assets/luma-Xy12_-ab.css is ${String(STYLE_FILE_BUDGET + 1)} bytes, over the budget of ${String(STYLE_FILE_BUDGET)} for a style's file.`,
    ]);
  });

  it("fails a build that lacks a style's file", () => {
    const build = new Map([...dist()].filter(([path]) => !path.startsWith("assets/rhea-")));
    expect(styleProblems(build, STYLE_FILE_BUDGET)).toEqual(["The build holds no file of the style rhea: applyLook could not load it."]);
  });

  it("does not take another CSS file for a style's", () => {
    expect(styleProblems(dist(() => 1000, { "assets/novas-Xy12_-ab.css": STYLE_FILE_BUDGET + 1, "assets/nova.css": STYLE_FILE_BUDGET + 1 }), STYLE_FILE_BUDGET)).toEqual([]);
  });
});

describe("webDistCheck", () => {
  it("adds web-dist.ts's own rules with the measured budgets", () => {
    const build = dist(() => 1000, { "assets/index-AbCd1234.js": BUDGETS.initialJs + 1 });
    expect(webDistCheck(build, new Map())).toEqual([
      `assets/index-AbCd1234.js is ${String(BUDGETS.initialJs + 1)} bytes, over the budget of ${String(BUDGETS.initialJs)} for a file that index.html loads.`,
    ]);
  });
});

describe("main", () => {
  it("prints each problem and fails, or says the build passed", () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line) };
    expect(main(() => dist((style) => (style === "vega" ? STYLE_FILE_BUDGET + 1 : 1000)), () => new Map(), io)).toBe(1);
    expect(err).toEqual([`web-dist: assets/vega-Xy12_-ab.css is ${String(STYLE_FILE_BUDGET + 1)} bytes, over the budget of ${String(STYLE_FILE_BUDGET)} for a style's file.`]);
    expect(main(() => dist(), () => new Map(), io)).toBe(0);
    expect(out).toEqual(["web-dist: the build passed, with 11 files."]);
  });
});
