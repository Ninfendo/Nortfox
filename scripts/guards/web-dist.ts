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
//   their size budgets, which slice 2d's part 3b measures and sets;
// - no first file holds a text of Hantera NortFox ID, whose catalogues load
//   with the pages of /me (slice 2g), nor one of the BankID view, whose
//   catalogues load with that view (slice 2f), so their many words cost the
//   first load nothing;
// - no first file holds the client's operation map, about 7 kB, which loads
//   with the frame (slice 3a).
//
// Part 3b runs it in CI after the build.

import { ownFontOf, ownFonts } from "@nortfox/engine/font-files";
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

/** The problems with one font file, and its font's id when it is known. */
function fontProblems(path: string, bytes: Uint8Array, pins: FontPins): { id?: string; problems: string[] } {
  const { name, extension } = withoutHash(path);
  const pinned = [...pins.values()].find((pin) => posix.basename(pin.path) === `${name}${extension}`);
  if (pinned !== undefined) {
    const id = posix.basename(posix.dirname(pinned.path));
    return sha256(bytes) === pinned.sha256 ? { id, problems: [] } : { id, problems: [`${path} differs from ${pinned.path}, which ships unchanged, byte for byte (D4).`] };
  }
  // The fonts of packages/ui/fonts, known by the names of their pinned files,
  // as the build's plugin knows them by the files themselves (the engine's ownFonts).
  const ownId = ownFontOf(name, ownFonts([...pins.values()].map((pin) => pin.path)));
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

/** The texts that load with their own screens: how a built file writes a key of them, as a string, and what is wrong with a first file that holds one. */
const LATER_TEXTS: readonly { readonly key: RegExp; readonly why: string }[] = [
  {
    // me., an area and a name.
    key: /["'`]me\.[a-z-]+\.[a-z]/,
    why: "holds a text of Hantera NortFox ID (a key that starts with me.): its catalogues load with the pages of /me (packages/i18n/src/me.ts), not with a file that index.html loads.",
  },
  {
    // bankid-view. and a name: the first file's own keys that start with bankid. are the server's texts for BankID's app.
    key: /["'`]bankid-view\.[a-z]/,
    why: "holds a text of the BankID view (a key that starts with bankid-view.): its catalogues load with that view (packages/i18n/src/bankid.ts), not with a file that index.html loads.",
  },
];

/**
 * The end of an entry of the client's operation map, which loads with the
 * frame, whose menu reads it: the status, then the permission, as the
 * generator writes them (generateOperationMap in
 * packages/client/scripts/generator.ts), with the source's quotes and
 * spaces or the minifier's.
 */
const OPERATION_MAP_ENTRY = /\bstatus["'`]?:\s*\d{3},\s*["'`]?permission["'`]?:\s*["'`]/;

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
    const file = dist.get(path);
    const size = file?.length ?? 0;
    if (path.endsWith(".js")) {
      const text = new TextDecoder().decode(file);
      problems.push(...LATER_TEXTS.filter(({ key }) => key.test(text)).map(({ why }) => `${path} ${why}`));
      if (OPERATION_MAP_ENTRY.test(text)) {
        problems.push(`${path} holds the client's operation map (packages/client/src/operation-map.ts): it loads with the frame, whose menu reads it, not with a file that index.html loads, which has no room for it.`);
      }
    }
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
