// SPDX-License-Identifier: AGPL-3.0-only

// A Vite plugin for the web app's build (plan 2.14): each font ships with
// its licence. For every font file in the build it copies the licence of
// that file's font to dist/licenses/fonts/<id>.txt: a Fontsource package's
// LICENSE, or the OFL.txt beside a font of packages/ui/fonts. A font file of
// any other origin stops the build, and so does a Fontsource file of a font
// that packages/ui/fonts holds, which ships only as the files there (D4).
// It knows such a font by the names of its files, with the engine's
// ownFonts, as scripts/guards/web-dist.ts does, which checks the result.
// It runs in Node, at build time, so the Node run tests it, as it does
// packages/client/scripts.
//
// A Vite config file loads it in plain Node, with no condition of the
// workspace: "@nortfox/ui/vite" gives this source, and Node strips its
// types. So it imports ownFonts from @nortfox/engine/font-files, which gives
// the engine's source too, and never from @nortfox/engine, whose build in
// dist/ is not there before `pnpm build`. The test "loads from a Vite config
// file in plain Node" checks that it loads with no package built.

import { ownFontOf, ownFonts } from "@nortfox/engine/font-files";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Plugin } from "vite";

const FONT_FILE = /\.(woff2|woff|ttf|otf|eot)$/i;

const FONTS_FOLDER = new URL("../fonts/", import.meta.url);

/** The fonts of packages/ui/fonts, from the font files in each one's folder. */
const OWN_FONTS = ownFonts(
  readdirSync(FONTS_FOLDER, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((folder) =>
      readdirSync(new URL(`${folder.name}/`, FONTS_FOLDER))
        .filter((name) => FONT_FILE.test(name))
        .map((name) => `${folder.name}/${name}`),
    ),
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
          const own = font.from === "fontsource" ? ownFontOf(basename(name).replace(/\..*$/, ""), OWN_FONTS) : undefined;
          if (own !== undefined) {
            this.error(
              `${name} is a file of ${font.id} from Fontsource, the font of packages/ui/fonts/${own}/. A font that packages/ui/fonts holds ships only as its files there (D4).`,
            );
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
