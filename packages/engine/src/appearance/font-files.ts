// SPDX-License-Identifier: AGPL-3.0-only

// The fonts that packages/ui/fonts holds: the six that ship as their
// projects' own files, never as Fontsource's (D4), and the file names that
// mark a file of one. The build's Vite plugin (packages/ui/scripts/
// font-licences.ts) stops at a Fontsource file of such a font, and the check
// of the build (scripts/guards/web-dist.ts) fails one. Both know these fonts
// by this one function, so they know them by the same names.
//
// Both run in plain Node, the plugin when Vite loads a config file. So the
// engine exports this file by itself, as @nortfox/engine/font-files, and
// that entry points at this source with and without the @nortfox/source
// condition: Node strips its types, and no build of the engine is needed.
// The engine's main entry gives its build in dist/, which plain Node would
// not find before `pnpm build`. This file imports nothing, so it loads
// alone (packages/ui/scripts/font-licences.test.ts checks that).

/** A font of packages/ui/fonts: its id, its folder's name, and the starts of a file's name that mark a file of it. */
export interface OwnFont {
  readonly id: string;
  readonly starts: readonly string[];
}

/** A name in lower case with only its letters and digits, so "IBMPlexSans" and "ibm-plex-sans" compare alike. */
const squashed = (name: string): string => name.toLowerCase().replaceAll(/[^a-z0-9]/g, "");

/** What two names begin with alike. */
function sharedStart(first: string, second: string): string {
  let length = 0;
  while (length < first.length && first[length] === second[length]) {
    length += 1;
  }
  return first.slice(0, length);
}

/**
 * The fonts of packages/ui/fonts, from the paths of their font files, each
 * <...>/<id>/<file>, with "/" or "\" between the parts. Each font is known
 * by its folder's name, and by what the folder's name and a file's own name,
 * without its extensions, begin with alike, if that is four letters or more.
 * So "playfair" marks Playfair, whose folder is playfair-display and whose
 * file is PlayfairRomanVF.woff2. A path without a folder whose name holds a
 * letter or a digit names no font, so no empty start marks every file.
 */
export function ownFonts(paths: Iterable<string>): OwnFont[] {
  const fonts = new Map<string, Set<string>>();
  for (const path of paths) {
    const [file = "", id = ""] = path.split(/[\\/]/).reverse();
    if (squashed(id) === "") {
      continue;
    }
    const starts = fonts.get(id) ?? new Set([squashed(id)]);
    const shared = sharedStart(squashed(id), squashed(file.replace(/\..*$/, "")));
    fonts.set(id, shared.length >= 4 ? starts.add(shared) : starts);
  }
  return [...fonts].map(([id, starts]) => ({ id, starts: [...starts] }));
}

/** The id of the font of packages/ui/fonts that a file's name, without its extension, marks; undefined when it marks none. */
export function ownFontOf(name: string, fonts: readonly OwnFont[]): string | undefined {
  return fonts.find((font) => font.starts.some((start) => squashed(name).startsWith(start)))?.id;
}
