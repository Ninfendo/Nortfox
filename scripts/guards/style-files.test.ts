// SPDX-License-Identifier: AGPL-3.0-only

// The web app's two style files (slice 3a; apps/web/src/styles.css and
// signed-in.css), in a real Vite build with the app's own config. index.html
// loads the first, which holds the theme, the base and the classes of the
// pages outside the frame. The frame, the company picker's page and Hantera
// NortFox ID bring the second, which holds the classes of the whole app. A
// class that both name stands in both, so four things must hold: no page
// outside those three brings the second file; a page that shows without it
// finds each of its classes in the first; the second holds every class of
// the first, in the same order, so what comes last in the first comes last
// with both; and no rule of the second stands in the layer of the styles'
// files, whose <link> may come before it or after it
// (packages/ui/src/theme/apply.ts). The CSS is minified, as it ships, so
// classes that stand beside each other may share a rule: the tests read each
// class of it by itself.

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";

const REPOSITORY = fileURLToPath(new URL("../..", import.meta.url)).replaceAll("\\", "/");
const WEB = `${REPOSITORY}apps/web`;

/** What the tests read of a build: its page, its style files by their names, and each script with what it loads and what it is made of. */
interface Build {
  readonly html: string;
  readonly styles: Readonly<Record<string, string>>;
  readonly chunks: readonly {
    readonly fileName: string;
    readonly isEntry: boolean;
    /** The module that the script was made for, such as the one that an import() names. None when another script imports that module too. */
    readonly facadeModuleId: string | null;
    readonly imports: readonly string[];
    readonly dynamicImports: readonly string[];
    readonly moduleIds: readonly string[];
    /** The style files that come with it. */
    readonly css: readonly string[];
  }[];
}

/**
 * Builds the web app and prints it as a Build. It runs in a Node.js process
 * of its own, as `pnpm build` does: Vite loads the app's config, and the
 * fonts' plugin with it, with Node.js itself. In the test's process the
 * coverage of that plugin (packages/ui/scripts/font-licences.ts) would be
 * counted from two texts of one file, and would miss what its own test runs.
 */
const BUILD = `
import { build } from "vite";
const [root] = process.argv.slice(1);
const { output } = await build({ root, configFile: root + "/vite.config.ts", logLevel: "silent", build: { write: false, minify: false, cssMinify: "lightningcss" } });
const assets = output.filter((file) => file.type === "asset");
process.stdout.write(JSON.stringify({
  html: String(assets.find((file) => file.fileName === "index.html").source),
  styles: Object.fromEntries(assets.filter((file) => file.fileName.endsWith(".css")).map((file) => [file.fileName, String(file.source)])),
  chunks: output.filter((file) => file.type === "chunk").map(({ fileName, isEntry, facadeModuleId, imports, dynamicImports, moduleIds, viteMetadata }) => ({ fileName, isEntry, facadeModuleId, imports, dynamicImports, moduleIds, css: [...viteMetadata.importedCss] })),
}));
`;

/** What brings the second file. A page in the frame shows after the frame has brought it, so none is named here. */
const SIGNED_IN = ["apps/web/src/companies/companies-page.tsx", "apps/web/src/frame/frame.tsx", "apps/web/src/me/routes.tsx"];

/** What Base UI sets on its own elements while they show, and what the sidebar sets on itself (packages/ui/src/components/sidebar.tsx). */
const SET_BY_ELEMENTS = ["--anchor-width", "--available-height", "--available-width", "--transform-origin", "--sidebar-width", "--sidebar-width-icon"];

/** One rule of a CSS text at its top level: what stands before its brace, and what stands in it, without comments. */
interface Rule {
  readonly head: string;
  readonly body: string;
}

/** The rules at the top level of a CSS text. */
function rulesOf(css: string): Rule[] {
  const text = css.replace(/\/\*[^]*?\*\//g, "");
  const rules: Rule[] = [];
  // A string, an escaped character, a brace, or the end of a statement with no body.
  const marks = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|[{};]/gs;
  let start = 0;
  let open = 0;
  let depth = 0;
  for (const { 0: mark, index } of text.matchAll(marks)) {
    if (mark === "{") {
      depth += 1;
      open = depth === 1 ? index : open;
    } else if (mark === "}") {
      depth -= 1;
      if (depth === 0) {
        rules.push({ head: text.slice(start, open).trim(), body: text.slice(open + 1, index).trim() });
        start = index + 1;
      }
    } else if (mark === ";" && depth === 0) {
      start = index + 1;
    }
  }
  return rules;
}

/** The rules in a layer of a style file, in their order. */
const inLayer = (css: string, layer: string): Rule[] =>
  rulesOf(css)
    .filter(({ head }) => head === `@layer ${layer}`)
    .flatMap(({ body }) => rulesOf(body));

/** The selectors of a list, each by itself: a comma in brackets separates none. */
function selectorsOf(list: string): string[] {
  const found: string[] = [];
  let start = 0;
  let depth = 0;
  for (const { 0: mark, index } of list.matchAll(/"(?:\\.|[^"\\])*"|\\.|[()[\],]/gs)) {
    if (mark === "(" || mark === "[") {
      depth += 1;
    } else if (mark === ")" || mark === "]") {
      depth -= 1;
    } else if (mark === "," && depth === 0) {
      found.push(list.slice(start, index).trim());
      start = index + 1;
    }
  }
  return [...found, list.slice(start).trim()];
}

/** One selector of a style file's classes: the conditions that it stands in, such as a @media, the selector and what it sets. */
interface Use {
  readonly within: string;
  readonly selector: string;
  readonly sets: string;
}

/** Each selector in the rules, in their order, also those in a condition. */
const usesOf = (rules: readonly Rule[], within = ""): Use[] =>
  rules.flatMap(({ head, body }) => (head.startsWith("@") ? usesOf(rulesOf(body), `${within}${head} `) : selectorsOf(head).map((selector) => ({ within, selector, sets: body }))));

/** The classes that a selector names, with no escapes. */
const classesOf = ({ selector }: Use): string[] =>
  [...selector.matchAll(/\.((?:\\[0-9a-f]{1,6} |\\.|[\w-])+)/gis)].map(([, name = ""]) =>
    name.replace(/\\([0-9a-f]{1,6}) |\\(.)/gis, (_, code?: string, sign?: string) => (code === undefined ? (sign ?? "") : String.fromCodePoint(Number.parseInt(code, 16)))),
  );

/** The custom properties that a CSS text declares. */
const declared = (css: string): Set<string> => new Set([...css.matchAll(/(?:^|[;{\s])(--[\w-]+)\s*:/g)].map(([, name = ""]) => name));

/** The custom properties that a CSS text reads with no fallback. */
const readBare = (css: string): Set<string> => new Set([...css.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].map(([, name = ""]) => name));

let first = "";
let second = "";
/** The source files that can show on the page while the second file is not there. */
let without: string[] = [];
/** The source files that the app loads by an import() while the second file is not there, and that bring it. */
let bringers: string[] = [];

beforeAll(async () => {
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_OPTIONS")), NODE_ENV: "production" };
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "--eval", BUILD, WEB], { cwd: REPOSITORY, env, maxBuffer: 64 * 1024 * 1024 });
  const built = JSON.parse(stdout) as Build;
  const chunks = new Map(built.chunks.map((chunk) => [chunk.fileName, chunk]));
  // Vite names the second file by the files that bring it, so it is known by what it holds: the app's classes, as the first does.
  const styles = new Map(Object.entries(built.styles).filter(([, css]) => inLayer(css, "utilities").length > 0));
  const firsts = [...styles.keys()].filter((name) => built.html.includes(`href="/${name}"`));
  const seconds = [...styles.keys()].filter((name) => !firsts.includes(name));
  expect([firsts.length, seconds.length], "the style files of the app's classes: those that index.html loads, and the others").toEqual([1, 1]);
  const [name1 = "", name2 = ""] = [...firsts, ...seconds];
  first = styles.get(name1) ?? "";
  second = styles.get(name2) ?? "";

  /** A file of the build with the files that it imports, which the browser has loaded before it runs. */
  const withImports = (name: string, seen = new Set<string>()): Set<string> => {
    if (!seen.has(name)) {
      seen.add(name);
      for (const imported of chunks.get(name)?.imports ?? []) {
        withImports(imported, seen);
      }
    }
    return seen;
  };
  const bringsSecond = (names: ReadonlySet<string>) => [...names].some((name) => chunks.get(name)?.css.includes(name2) === true);
  /** A source file by its path in the repository. */
  const pathOf = (id: string) => id.replaceAll("\\", "/").replace(REPOSITORY, "");
  const shown = new Set<string>();
  const bringing = new Set<string>();
  const visit = (name: string) => {
    if (shown.has(name)) {
      return;
    }
    const files = withImports(name);
    if (bringsSecond(files)) {
      bringing.add(pathOf(chunks.get(name)?.facadeModuleId ?? name));
      return;
    }
    for (const file of files) {
      shown.add(file);
    }
    for (const file of files) {
      for (const later of chunks.get(file)?.dynamicImports ?? []) {
        visit(later);
      }
    }
  };
  for (const [name, { isEntry }] of chunks) {
    if (isEntry) {
      visit(name);
    }
  }
  without = [...shown]
    .flatMap((name) => chunks.get(name)?.moduleIds ?? [])
    .map(pathOf)
    .filter((id) => /^(?:apps\/web|packages\/ui)\/src\/.*\.tsx?$/.test(id))
    .sort();
  bringers = [...bringing].sort();
}, 120_000);

describe("the two style files of the web app", () => {
  it("come with the pages that need them: the second with the frame, the picker's page and Hantera NortFox ID, before any of them shows, and never with a page outside", () => {
    expect(without).toContain("apps/web/src/login/login-page.tsx");
    expect(without).toContain("apps/web/src/oauth/consent-page.tsx");
    // The warning before the idle sign-out stands over any page.
    expect(without).toContain("apps/web/src/app/idle-dialog.tsx");
    expect(SIGNED_IN.filter((file) => without.includes(file))).toEqual([]);
    // A page outside that brings it looks right, but loads every class of the app for nothing.
    expect(bringers).toEqual(SIGNED_IN);
  });

  it("give each page that shows without the second file every class that it names", () => {
    const [has, all] = [first, second].map((css) => new Set(usesOf(inLayer(css, "utilities")).flatMap(classesOf))) as [Set<string>, Set<string>];
    const lacks = [...all].filter((name) => !has.has(name));
    // The sidebar is the frame's alone.
    expect(lacks).toContain("w-(--sidebar-width)");
    expect(lacks.length).toBeGreaterThan(50);
    const problems = without.flatMap((file) => {
      const words = new Set(readFileSync(`${REPOSITORY}${file}`, "utf8").split(/[\s"'`]+/));
      return lacks.filter((name) => words.has(name)).map((name) => `${file} names ${name}, which only signed-in.css has: styles.css must not leave the file out.`);
    });
    expect(problems).toEqual([]);
  });

  it("hold every class of the first in the second too, with the same rule and in the same order, so a page looks the same with both as with one file of all", () => {
    const [ones, twos] = [first, second].map((css) => usesOf(inLayer(css, "utilities")).map(({ within, selector, sets }) => `${within}${selector} {${sets}}`)) as [string[], string[]];
    expect(ones.length).toBeGreaterThan(200);
    const places = ones.map((rule) => twos.lastIndexOf(rule));
    expect(ones.filter((_, index) => places[index] === -1)).toEqual([]);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it("keep the second out of the styles' layer and out of what stands outside the layers, so the order of its <link> and a style's changes nothing", () => {
    const heads = new Set(rulesOf(second).map(({ head }) => head.replace(/^(@property|@keyframes) .*$/s, "$1")));
    expect([...heads].sort()).toEqual(["@keyframes", "@layer properties", "@layer theme", "@layer utilities", "@property"]);
  });

  it("say the same where both hold a value of the theme, a registered property or an animation", () => {
    const valuesOf = (css: string) =>
      new Map([
        ...rulesOf(css).filter(({ head }) => /^@(?:property|keyframes) /.test(head)).map(({ head, body }): [string, string] => [head, body.replace(/\s+/g, " ")]),
        ...inLayer(css, "theme").flatMap(({ body }) => [...body.matchAll(/(--[\w-]+):\s*([^;]+)/g)].map(([, name = "", value = ""]): [string, string] => [name, value])),
      ]);
    const [ones, twos] = [valuesOf(first), valuesOf(second)];
    expect(ones.get("--spacing")).toBe(".25rem");
    expect(twos.get("--spacing")).toBe(".25rem");
    expect([...twos].filter(([name, value]) => ones.has(name) && ones.get(name) !== value)).toEqual([]);
  });

  it("read no variable that neither of them, the theme nor Base UI sets", () => {
    const theme = readFileSync(`${REPOSITORY}packages/ui/src/theme/theme.css`, "utf8");
    // The first alone too, for the pages that show without the second.
    const alone = new Set([...declared(first), ...readBare(theme), ...SET_BY_ELEMENTS]);
    expect([...readBare(first)].filter((name) => !alone.has(name)).sort()).toEqual([]);
    const both = new Set([...alone, ...declared(second)]);
    expect([...readBare(second)].filter((name) => !both.has(name)).sort()).toEqual([]);
  });
});
