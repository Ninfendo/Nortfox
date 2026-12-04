// SPDX-License-Identifier: AGPL-3.0-only

// Checks the web app's build, apps/web/dist, after `pnpm build` (plan 2.14):
//
// - every font file ships with its licence, dist/licenses/fonts/<id>.txt;
// - a font of packages/ui/fonts, the six that come from their own projects
//   (D4), ships only as the committed files, byte for byte: under any other
//   name, such as a Fontsource subset's, a file of such a font fails;
// - no font file of a subset but latin and latin-ext ships;
// - no CSS file loads from another site or holds a data: URL, which the CSP
//   refuses (D23);
// - the first JavaScript and CSS files that index.html loads stay within
//   their size budgets, which slice 2d's part 3b measures and sets.
//
// Part 3b runs it in CI after the build.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative } from "node:path";
import type { FontPins } from "../names/font-files.ts";

/** The built files: each path from the dist folder, with forward slashes, and its bytes. */
export type Dist = ReadonlyMap<string, Uint8Array>;

export interface Budgets {
  /** The most bytes of each JavaScript file that index.html loads. */
  readonly initialJs: number;
  /** The most bytes of each CSS file that index.html loads. */
  readonly initialCss: number;
}

const FONT_FILE = /\.(woff2|woff|ttf|otf|eot)$/i;

/** Fontsource's subsets. Only the first two ship. */
const SHIPPED_SUBSETS = ["latin", "latin-ext"];
const SUBSETS = [...SHIPPED_SUBSETS, "cyrillic", "cyrillic-ext", "greek", "greek-ext", "vietnamese", "math", "symbols", "hebrew", "arabic", "devanagari"];

/** A Fontsource file's name, without Vite's hash: <id>-<subset>-<axes or weight>-<style>. */
const FONTSOURCE_NAME = new RegExp(`^([a-z0-9-]+?)-(${SUBSETS.join("|")}|[a-z]+(?:-ext)?)-(wght|standard|full|opsz|wdth|[0-9]{3})-(normal|italic)$`);

/** Vite's name for an asset, [name]-[hash][extname]: the name and the extension, without the hash. */
function withoutHash(file: string): { name: string; extension: string } {
  const base = posix.basename(file);
  const dot = base.lastIndexOf(".");
  const name = base.slice(0, dot).replace(/-[\w-]{8}$/, "");
  return { name, extension: base.slice(dot) };
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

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
 * The fonts of packages/ui/fonts, each by its folder's name, and the starts
 * of a file name that mark a file of it: the folder's name, and what the
 * folder's name and a pinned file's own name begin with alike, if that is
 * four letters or more. So "playfair" marks Playfair, whose folder is
 * playfair-display and whose file is PlayfairRomanVF.
 */
function ownFonts(pins: FontPins): { id: string; starts: string[] }[] {
  const fonts = new Map<string, Set<string>>();
  for (const pin of pins.values()) {
    const id = posix.basename(posix.dirname(pin.path));
    const starts = fonts.get(id) ?? new Set([squashed(id)]);
    const shared = sharedStart(squashed(id), squashed(posix.basename(pin.path).replace(/\..*$/, "")));
    fonts.set(id, shared.length >= 4 ? starts.add(shared) : starts);
  }
  return [...fonts].map(([id, starts]) => ({ id, starts: [...starts] }));
}

/** The problems with one font file, and its font's id when it is known. */
function fontProblems(path: string, bytes: Uint8Array, pins: FontPins): { id?: string; problems: string[] } {
  const { name, extension } = withoutHash(path);
  const pinned = [...pins.values()].find((pin) => posix.basename(pin.path) === `${name}${extension}`);
  if (pinned !== undefined) {
    const id = posix.basename(posix.dirname(pinned.path));
    return sha256(bytes) === pinned.sha256 ? { id, problems: [] } : { id, problems: [`${path} differs from ${pinned.path}, which ships unchanged, byte for byte (D4).`] };
  }
  const ownId = ownFonts(pins).find((font) => font.starts.some((start) => squashed(name).startsWith(start)))?.id;
  if (ownId !== undefined) {
    return { id: ownId, problems: [`${path} is a file of ${ownId}, which ships only as the files in packages/ui/fonts/${ownId}/ (D4).`] };
  }
  const fontsource = FONTSOURCE_NAME.exec(name);
  if (fontsource === null) {
    return { problems: [`${path} is a font file that no font of packages/ui names.`] };
  }
  const [, id = "", subset = ""] = fontsource;
  if (!SHIPPED_SUBSETS.includes(subset)) {
    return { id, problems: [`${path} is a font file of the subset ${subset}. Only latin and latin-ext ship (plan 2.14).`] };
  }
  if (extension !== ".woff2") {
    return { id, problems: [`${path} is a ${extension} file. A font from Fontsource ships as WOFF2 only.`] };
  }
  return { id, problems: [] };
}

/** What a CSS file may not hold: a data: URL and a load from another site. */
const CSS_RULES: readonly { readonly pattern: RegExp; readonly why: string }[] = [
  { pattern: /url\(\s*["']?\s*data:/i, why: "holds a data: URL, which the CSP refuses" },
  { pattern: /url\(\s*["']?\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i, why: "loads from another site" },
  { pattern: /@import\s+(?:url\(\s*)?["']?\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i, why: "imports a stylesheet from another site" },
];

/** The files that index.html loads itself: its scripts, stylesheets and preloads. */
function initialFiles(html: string): string[] {
  const found = [...html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)="([^"]+)"/g)].map(([, path]) => (path ?? "").replace(/^\//, ""));
  return [...new Set(found)];
}

/** What is wrong with a build; empty when nothing is. */
export function webDistProblems(dist: Dist, pins: FontPins, budgets: Budgets): string[] {
  const problems: string[] = [];
  const reported = new Set<string>();
  for (const [path, bytes] of dist) {
    if (FONT_FILE.test(path)) {
      const font = fontProblems(path, bytes, pins);
      problems.push(...font.problems);
      if (font.id !== undefined && !dist.has(`licenses/fonts/${font.id}.txt`) && !reported.has(font.id)) {
        reported.add(font.id);
        problems.push(`${path} is a font file with no licence beside it in the build: licenses/fonts/${font.id}.txt is missing.`);
      }
    }
    if (path.endsWith(".css")) {
      const text = new TextDecoder().decode(bytes);
      for (const { why } of CSS_RULES.filter((rule) => rule.pattern.test(text))) {
        problems.push(`${path} ${why}.`);
      }
    }
  }
  const html = dist.get("index.html");
  for (const path of initialFiles(html === undefined ? "" : new TextDecoder().decode(html))) {
    const size = dist.get(path)?.length ?? 0;
    const budget = path.endsWith(".js") ? budgets.initialJs : path.endsWith(".css") ? budgets.initialCss : Number.POSITIVE_INFINITY;
    if (size > budget) {
      problems.push(`${path} is ${String(size)} bytes, over the budget of ${String(budget)} for a file that index.html loads.`);
    }
  }
  return problems;
}

/** A dist folder's files, by their paths from the folder, however the folder's name is spelled. */
export function readDist(folder: string): Dist {
  const files = new Map<string, Uint8Array>();
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const full = join(entry.parentPath, entry.name);
      files.set(relative(folder, full).replaceAll("\\", "/"), readFileSync(full));
    }
  }
  return files;
}
