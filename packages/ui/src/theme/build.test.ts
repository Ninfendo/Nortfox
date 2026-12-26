// SPDX-License-Identifier: AGPL-3.0-only

// The styles in a build (plan 2.2): a real Vite build of a page that loads
// theme.css and the eight style files, with its root outside the repository,
// as the web app's build has a root of its own. The browser tests compile the
// same CSS with the repository as Vite's root, so the page's CSS must not
// depend on the root: Tailwind scans packages/ui/src without its tests, and
// nothing else. And each variable that a style file reads with no fallback
// must be one that the page defines, or one that the theme runtime or Base
// UI sets.

import tailwindcss from "@tailwindcss/vite";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const UI = fileURLToPath(new URL("../..", import.meta.url)).replaceAll("\\", "/").replace(/\/$/, "");
const REPOSITORY = fileURLToPath(new URL("../../../..", import.meta.url));
const STYLES = ["vega", "nova", "maia", "lyra", "mira", "luma", "sera", "rhea"] as const;

/** What Base UI sets on its own elements while they show: the room a popup has. */
const BASE_UI = ["--available-height"];

let folder = "";

/** The CSS of a build: the page's own, and each style's file. */
interface Built {
  page: string;
  readonly styles: Map<string, string>;
}

/** Builds the page from `entry` with Vite's root at `root`, into `outDir`. */
async function buildPage(entry: string, root: string, outDir: string): Promise<Built> {
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [tailwindcss()],
    build: { assetsInlineLimit: 0, outDir, emptyOutDir: true, rolldownOptions: { input: entry } },
  });
  const built: Built = { page: "", styles: new Map() };
  const assets = join(outDir, "assets");
  for (const file of readdirSync(assets).filter((name) => name.endsWith(".css"))) {
    const css = readFileSync(join(assets, file), "utf8");
    const style = STYLES.find((name) => file.startsWith(`${name}-`));
    if (style === undefined) {
      built.page += css;
    } else {
      built.styles.set(style, css);
    }
  }
  return built;
}

let own: Built = { page: "", styles: new Map() };
let atRepository: Built = { page: "", styles: new Map() };

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "nortfox-styles-"));
  const imports = STYLES.map((style) => `import ${style} from ${JSON.stringify(`${UI}/src/theme/styles/${style}.css?url`)};`);
  const theme = `import ${JSON.stringify(`${UI}/src/theme/theme.css`)};`;
  writeFileSync(join(folder, "main.js"), [theme, ...imports, `globalThis.styles = [${STYLES.join(", ")}];`, ""].join("\n"));
  writeFileSync(join(folder, "theme.js"), `${theme}\n`);
  own = await buildPage(join(folder, "main.js"), folder, join(folder, "dist"));
  atRepository = await buildPage(join(folder, "theme.js"), REPOSITORY, join(folder, "dist-repository"));
}, 120_000);

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** The custom properties that some rule of a CSS text declares. */
const declared = (css: string): Set<string> => new Set([...css.matchAll(/(?:^|[;{\s])(--[\w-]+)\s*:/g)].map(([, name = ""]) => name));

/** The custom properties that a CSS text reads with var() and no fallback, outside the tests of @supports. */
const readBare = (css: string): Set<string> =>
  new Set([...css.replace(/@supports[^{]*\{/g, "{").matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].map(([, name = ""]) => name));

describe("the styles in a build", () => {
  it("builds the page's CSS and each style's file", () => {
    expect([...own.styles.keys()].sort()).toEqual([...STYLES].sort());
    expect(own.page).toContain(".inline-flex");
  });

  it("gives the page the same CSS whatever Vite's root is, so the browser tests load the build's CSS", () => {
    expect(atRepository.page).toBe(own.page);
  });

  it("leaves out a class that only a test names, which would cost every first load its bytes", () => {
    // The width of a box in that test, and of no component.
    expect(readFileSync(`${UI}/src/amount-field.browser.test.tsx`, "utf8")).toContain('className="w-[640px]"');
    expect(own.page).not.toContain(String.raw`.w-\[640px\]`);
  });

  it.each(STYLES)("%s reads no variable that nothing defines", (style) => {
    const css = own.styles.get(style) ?? "";
    // The tokens: what theme.css reads, which theme/apply.ts sets on :root.
    const tokens = readBare(readFileSync(`${UI}/src/theme/theme.css`, "utf8"));
    const known = new Set([...declared(own.page), ...declared(css), ...tokens, ...BASE_UI]);
    expect([...readBare(css)].filter((name) => !known.has(name)).sort()).toEqual([]);
  });
});
