// SPDX-License-Identifier: AGPL-3.0-only

// The build job's check of the web app's build (plan 2.14, step 4 of slice
// 2d's part 3b): web-dist.ts's rules with the size budgets that part 3b
// measured, and a budget of its own for each of the eight style files, which
// index.html does not load (theme/apply.ts adds its <link> at run time), so
// the budgets of index.html's files never measure them. So has the app's
// second style file, which the signed-in pages bring (slice 3a). The dist
// folders are made up; no font file is in them.

import { describe, expect, it } from "vitest";
import type { Dist } from "./web-dist.ts";
import { BUDGETS, SECOND_CSS_BUDGET, STYLES, STYLE_FILE_BUDGET, main, secondCssProblems, styleProblems, webDistCheck } from "./web-dist-cli.ts";

/** A made-up style file of the app's classes, of the given size. */
const classes = (bytes: number): Uint8Array => new TextEncoder().encode("@layer utilities{.a{color:red}}".padEnd(bytes));

/** A made-up build: index.html with one script and one stylesheet, the app's second style file, and a file of each style of the given size. */
function dist(styleBytes: (style: string) => number = () => 1000, extra: Readonly<Record<string, number>> = {}): Dist {
  const files = new Map<string, Uint8Array>([
    ["index.html", new TextEncoder().encode('<script type="module" src="/assets/index-AbCd1234.js"></script><link rel="stylesheet" href="/assets/index-EfGh5678.css">')],
    ["assets/index-AbCd1234.js", new Uint8Array(1000)],
    ["assets/index-EfGh5678.css", classes(1000)],
    ["assets/signed-in-IjKl9012.css", classes(1000)],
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
    expect(SECOND_CSS_BUDGET).toBe(64_000);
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

describe("secondCssProblems", () => {
  const without = new Map([...dist()].filter(([path]) => path !== "assets/signed-in-IjKl9012.css"));

  it("passes a build whose second style file is within its budget", () => {
    expect(secondCssProblems(dist(), SECOND_CSS_BUDGET)).toEqual([]);
  });

  it("fails the second style file over its own budget, under any name, though index.html does not load it", () => {
    const build = new Map([...without, ["assets/frame-Xy12_-ab.css", classes(SECOND_CSS_BUDGET + 1)]]);
    expect(webDistCheck(build, new Map())).toEqual([
      `assets/frame-Xy12_-ab.css is ${String(SECOND_CSS_BUDGET + 1)} bytes, over the budget of ${String(SECOND_CSS_BUDGET)} for the style file that the signed-in pages bring.`,
    ]);
  });

  const MISSING = "The build holds no style file of the app's classes but the ones that index.html loads: the signed-in pages bring a second one (apps/web/src/signed-in.css).";

  it("fails a build that lacks it", () => {
    expect(webDistCheck(without, new Map())).toEqual([MISSING]);
  });

  it("fails a build whose index.html loads it, so the first load gets both", () => {
    const html = new TextDecoder().decode(dist().get("index.html"));
    const build = new Map([...dist(), ["index.html", new TextEncoder().encode(`${html}<link rel="stylesheet" crossorigin href="/assets/signed-in-IjKl9012.css">`)]]);
    expect(webDistCheck(build, new Map())).toEqual([MISSING]);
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
    expect(out).toEqual(["web-dist: the build passed, with 12 files."]);
  });
});
