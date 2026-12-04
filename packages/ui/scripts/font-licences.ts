// SPDX-License-Identifier: AGPL-3.0-only

// A Vite plugin for the web app's build (plan 2.14): each font ships with
// its licence. For every font file in the build it copies the licence of
// that file's font to dist/licenses/fonts/<id>.txt: a Fontsource package's
// LICENSE, or the OFL.txt beside a font of packages/ui/fonts. A font file of
// any other origin stops the build, and so does a Fontsource file of a font
// that packages/ui/fonts holds, which ships only as the files there (D4).
// scripts/guards/web-dist.ts checks the result. It runs in Node, at build
// time, so the Node run tests it, as it does packages/client/scripts.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Plugin } from "vite";

const FONT_FILE = /\.(woff2|woff|ttf|otf|eot)$/i;

/** The fonts of packages/ui/fonts, by their folders' names. */
const OWN_FONTS: ReadonlySet<string> = new Set(
  readdirSync(new URL("../fonts/", import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name),
);

/** A font file's font: its id, where it comes from, and the licence file that goes with it. */
export function licenceOf(file: string): { readonly id: string; readonly from: "fontsource" | "own"; readonly licence: string } | undefined {
  const path = file.replaceAll("\\", "/");
  const fontsource = /\/@fontsource(?:-variable)?\/([a-z0-9-]+)\/files\/[^/]+$/.exec(path)?.[1];
  if (fontsource !== undefined) {
    return { id: fontsource, from: "fontsource", licence: join(dirname(dirname(file)), "LICENSE") };
  }
  const own = /\/packages\/ui\/fonts\/([a-z0-9-]+)\/[^/]+$/.exec(path)?.[1];
  if (own !== undefined) {
    return { id: own, from: "own", licence: join(dirname(file), "OFL.txt") };
  }
  return undefined;
}

export function fontLicences(): Plugin {
  let root = process.cwd();
  return {
    name: "nortfox:font-licences",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    generateBundle(_options, bundle) {
      const copied = new Set<string>();
      for (const asset of Object.values(bundle)) {
        if (asset.type !== "asset" || !FONT_FILE.test(asset.fileName)) {
          continue;
        }
        for (const name of asset.originalFileNames) {
          const font = licenceOf(resolve(root, name));
          if (font === undefined) {
            this.error(`${name} is a font file whose licence the build does not know. A font comes from Fontsource or from packages/ui/fonts (plan 2.14).`);
          }
          if (font.from === "fontsource" && OWN_FONTS.has(font.id)) {
            this.error(`${name} is a file of ${font.id} from Fontsource. A font that packages/ui/fonts holds ships only as its files there (D4).`);
          }
          if (!copied.has(font.id)) {
            copied.add(font.id);
            this.emitFile({ type: "asset", fileName: `licenses/fonts/${font.id}.txt`, source: readFileSync(font.licence) });
          }
        }
      }
    },
  };
}
