// SPDX-License-Identifier: AGPL-3.0-only

// The build copies each font's licence next to it (plan 2.14): a real Vite
// build of a small page that loads two fonts' CSS, Inter from Fontsource and
// Lora from packages/ui/fonts.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { fontLicences, licenceOf } from "./font-licences.ts";

const UI = fileURLToPath(new URL("..", import.meta.url)).replaceAll("\\", "/").replace(/\/$/, "");

let folder: string | undefined;

afterEach(() => {
  if (folder !== undefined) {
    rmSync(folder, { recursive: true, force: true });
    folder = undefined;
  }
});

/** Builds a page whose script imports the given CSS files with ?url, and gives its dist folder. */
async function buildPage(css: readonly string[]): Promise<string> {
  folder = mkdtempSync(join(tmpdir(), "nortfox-fonts-"));
  const imports = css.map((path, index) => `import f${String(index)} from ${JSON.stringify(`${path}?url`)};`).join("\n");
  writeFileSync(join(folder, "main.js"), `${imports}\nexport const files = [${css.map((_path, index) => `f${String(index)}`).join(", ")}];\n`);
  writeFileSync(join(folder, "index.html"), '<!doctype html><html><body><script type="module" src="./main.js"></script></body></html>');
  await build({
    root: folder,
    configFile: false,
    logLevel: "silent",
    plugins: [fontLicences()],
    build: { assetsInlineLimit: 0, outDir: "dist" },
  });
  return join(folder, "dist");
}

describe("licenceOf", () => {
  it("finds a Fontsource font's licence in its package", () => {
    expect(licenceOf("/x/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2")).toEqual({
      id: "inter",
      from: "fontsource",
      licence: join("/x/node_modules/@fontsource-variable/inter", "LICENSE"),
    });
    expect(licenceOf("C:\\x\\node_modules\\@fontsource\\instrument-serif\\files\\instrument-serif-latin-400-normal.woff2")?.id).toBe("instrument-serif");
  });

  it("finds the licence of a font of packages/ui/fonts beside it", () => {
    expect(licenceOf("/repo/packages/ui/fonts/raleway/Raleway-v4020-Bold.otf")).toEqual({
      id: "raleway",
      from: "own",
      licence: join("/repo/packages/ui/fonts/raleway", "OFL.txt"),
    });
  });

  it("knows no other font", () => {
    expect(licenceOf("/repo/apps/web/src/kilvant.woff2")).toBeUndefined();
  });
});

// Each test of the build runs one Vite build of a small page, and a test
// cannot do less than that. With coverage, while other runs load the CPU, a
// build takes 0.1 to 1 second in most runs, and the first in a process about
// twice as long as a later one. The files that a test writes and reads take
// a few ms. When the load rises, builds took 5 to 8 seconds: 5.2 and 5.4 in
// full runs of `pnpm check` (#200), and 5.1, 5.8 and 7.9 in runs of this
// file beside other runs. So each test of the build has a limit of its own,
// as the test of the plugin's export has.
const BUILD_TIMEOUT = 30_000;

describe("the build", () => {
  it("copies each font's licence once, beside the fonts it ships", async () => {
    const dist = await buildPage([`${UI}/src/fonts/css/inter.css`, `${UI}/src/fonts/css/lora.css`, `${UI}/src/fonts/css/raleway.css`]);
    expect(readdirSync(join(dist, "licenses", "fonts")).sort()).toEqual(["inter.txt", "lora.txt", "raleway.txt"]);
    expect(readFileSync(join(dist, "licenses", "fonts", "inter.txt"), "utf8")).toBe(
      readFileSync(`${UI}/node_modules/@fontsource-variable/inter/LICENSE`, "utf8"),
    );
    expect(readFileSync(join(dist, "licenses", "fonts", "lora.txt"), "utf8")).toBe(readFileSync(`${UI}/fonts/lora/OFL.txt`, "utf8"));
    const fonts = readdirSync(join(dist, "assets")).filter((name) => /\.(woff2|otf)$/.test(name));
    expect(fonts.map((name) => name.replace(/-[\w-]{8}(\.\w+)$/, "$1")).sort()).toEqual([
      "Lora-wght.woff2",
      "Raleway-v4020-Bold.otf",
      "Raleway-v4020-Medium.otf",
      "Raleway-v4020-Regular.otf",
      "Raleway-v4020-SemiBold.otf",
      "inter-latin-ext-wght-normal.woff2",
      "inter-latin-wght-normal.woff2",
    ]);
  }, BUILD_TIMEOUT);

  it("copies nothing for a page with no font", async () => {
    const dist = await buildPage([]);
    expect(existsSync(join(dist, "licenses"))).toBe(false);
  }, BUILD_TIMEOUT);

  it.each([
    ["@fontsource-variable/lora", "lora"],
    ["@fontsource/raleway", "raleway"],
    // Named by what its folder's name and its file's name begin with alike, as scripts/guards/web-dist.ts knows it.
    ["@fontsource-variable/playfair", "playfair-display"],
  ])(
    "stops at a file from %s, since %s of packages/ui/fonts ships only as those files",
    async (name, folder) => {
      const own = mkdtempSync(join(tmpdir(), "nortfox-font-"));
      try {
        const id = name.slice(name.indexOf("/") + 1);
        const files = join(own, "node_modules", ...name.split("/"), "files");
        mkdirSync(files, { recursive: true });
        writeFileSync(join(files, `${id}-latin-wght-normal.woff2`), "made-up font");
        writeFileSync(join(files, "..", "LICENSE"), "made-up licence");
        writeFileSync(
          join(own, `${id}.css`),
          `@font-face { font-family: "Probe"; src: url("./node_modules/${name}/files/${id}-latin-wght-normal.woff2") format("woff2"); }`,
        );
        await expect(buildPage([`${own.replaceAll("\\", "/")}/${id}.css`])).rejects.toThrow(
          `is a file of ${id} from Fontsource, the font of packages/ui/fonts/${folder}/. A font that packages/ui/fonts holds ships only as its files there (D4).`,
        );
      } finally {
        rmSync(own, { recursive: true, force: true });
      }
    },
    BUILD_TIMEOUT,
  );

  it("stops at a font file whose licence it does not know", async () => {
    const own = mkdtempSync(join(tmpdir(), "nortfox-font-"));
    try {
      writeFileSync(join(own, "kilvant.woff2"), "made-up font");
      writeFileSync(join(own, "kilvant.css"), '@font-face { font-family: "Kilvant"; src: url("./kilvant.woff2") format("woff2"); }');
      await expect(buildPage([`${own.replaceAll("\\", "/")}/kilvant.css`])).rejects.toThrow("is a font file whose licence the build does not know");
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  }, BUILD_TIMEOUT);
});

/** The repository's root, as a file URL that ends in "/". */
const ROOT = pathToFileURL(fileURLToPath(new URL("../../..", import.meta.url))).href.replace(/\/?$/, "/");

/**
 * Loads a Vite config file in plain Node, with no condition of the
 * workspace, and prints the names of its plugins. Its resolve hook throws
 * when a module resolves to the build of a package of the workspace, so the
 * config loads from the source alone, whether that build is there or not.
 */
const LOAD_CONFIG = `
import { registerHooks } from "node:module";
const [root, config] = process.argv.slice(2);
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    const [top, , folder] = resolved.url.startsWith(root) ? resolved.url.slice(root.length).split("/") : [];
    if ((top === "apps" || top === "packages") && folder === "dist") {
      throw new Error(specifier + " resolves to a build: " + resolved.url.slice(root.length));
    }
    return resolved;
  },
});
const { loadConfigFromFile } = await import("vite");
const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, config, undefined, "silent");
console.log(JSON.stringify(loaded?.config.plugins?.flat().map((plugin) => plugin.name)));
`;

describe("the plugin's export", () => {
  it("loads from a Vite config file in plain Node, with no package of the workspace built", () => {
    folder = mkdtempSync(join(tmpdir(), "nortfox-config-"));
    // The config's own node_modules links @nortfox/ui and Vite, as the web app's does.
    mkdirSync(join(folder, "node_modules", "@nortfox"), { recursive: true });
    symlinkSync(UI, join(folder, "node_modules", "@nortfox", "ui"), "junction");
    symlinkSync(`${UI}/node_modules/vite`, join(folder, "node_modules", "vite"), "junction");
    writeFileSync(join(folder, "vite.config.ts"), 'import { fontLicences } from "@nortfox/ui/vite";\n\nexport default { plugins: [fontLicences()] };\n');
    writeFileSync(join(folder, "load.mjs"), LOAD_CONFIG);
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "NODE_OPTIONS"));
    const result = spawnSync(process.execPath, [join(folder, "load.mjs"), ROOT, join(folder, "vite.config.ts")], { cwd: folder, encoding: "utf8", env });
    expect(result.stderr).toBe("");
    expect(result.stdout.trim()).toBe('["nortfox:font-licences"]');
  }, 30_000);
});
