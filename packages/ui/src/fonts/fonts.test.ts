// SPDX-License-Identifier: AGPL-3.0-only

// The 26 fonts of the theme switcher, each served by the install with its
// licence (plan 2.14; issue #13's done-when line on the fonts' files).

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { FONTS, fontStack, type FontId } from "./fonts.ts";

const UI = new URL("../../", import.meta.url);
const ROOT = new URL("../../../../", import.meta.url);
const require = createRequire(new URL("../../package.json", import.meta.url));

/** The fonts with a reserved font name, which are their projects' own files (D4). */
const RESERVED: readonly FontId[] = ["raleway", "lora", "merriweather", "playfair-display", "ibm-plex-sans", "source-sans-3"];

const cssOf = (id: FontId): string => readFileSync(new URL(`src/fonts/css/${id}.css`, UI), "utf8");

/** The @font-face rules of a CSS file, each with its family, its source and its unicode range. */
function faces(css: string): { family: string; src: string; range: string | undefined }[] {
  return [...css.matchAll(/@font-face \{([^}]+)\}/g)].map(([, body = ""]) => ({
    family: /font-family: "([^"]+)";/.exec(body)?.[1] ?? "",
    src: /src: url\("?([^")]+)"?\)/.exec(body)?.[1] ?? "",
    range: /unicode-range: ([^;]+);/.exec(body)?.[1],
  }));
}

/** The Fontsource package that a font comes from. */
const packageOf = (id: FontId): string => (id === "instrument-serif" ? "@fontsource/instrument-serif" : `@fontsource-variable/${id}`);

/** The folder of an installed package. */
const folderOf = (name: string): string => dirname(require.resolve(`${name}/package.json`));

describe("the fonts", () => {
  it("are the 26 of theming.md, in its order", () => {
    const theming = readFileSync(new URL("docs/design/theming.md", ROOT), "utf8");
    const line = /\*\*Fonts \(26, self-hosted\), ids in shadcn's switcher order:\*\* (.+)$/m.exec(theming)?.[1] ?? "";
    // The ids come before the sentence on the heading font, which names `inherit`.
    const ids = [...(line.split(" The heading font")[0] ?? "").matchAll(/`([a-z0-9-]+)`/g)].map(([, id]) => id);
    expect(ids).toHaveLength(26);
    expect(Object.keys(FONTS)).toEqual(ids);
  });

  it.each(Object.keys(FONTS) as FontId[])("%s has its CSS and its licence", (id) => {
    expect(faces(cssOf(id)).length).toBeGreaterThan(0);
    for (const face of faces(cssOf(id))) {
      expect(face.family).toBe(FONTS[id].family);
    }
    const licence = RESERVED.includes(id) ? new URL(`fonts/${id}/OFL.txt`, UI) : `${folderOf(packageOf(id))}/LICENSE`;
    expect(existsSync(licence), String(licence)).toBe(true);
  });

  it.each((Object.keys(FONTS) as FontId[]).filter((id) => !RESERVED.includes(id)))(
    "%s names only its latin and latin-ext files, each with the unicode range that Fontsource gives it",
    (id) => {
      const name = packageOf(id);
      const theirs = new Map(
        faces(readFileSync(`${folderOf(name)}/index.css`, "utf8")).map((face) => [`${name}/${face.src.replace(/^\.\//, "")}`, face.range]),
      );
      const ours = faces(cssOf(id));
      expect(ours.map((face) => face.src.replace(/^.*\/files\//, "")).sort()).toEqual(
        [`${id}-latin-ext`, `${id}-latin`].map((start) => `${start}-${id === "instrument-serif" ? "400" : "wght"}-normal.woff2`).sort(),
      );
      for (const face of ours) {
        expect(face.range, face.src).toBeDefined();
        expect(face.range, face.src).toBe(theirs.get(face.src));
      }
    },
  );

  it.each(RESERVED)("%s is its project's own files, byte for byte, as its SOURCE.md and the pinned list give them", (id) => {
    const source = readFileSync(new URL(`fonts/${id}/SOURCE.md`, UI), "utf8");
    const table = [...source.matchAll(/^\| `([^`]+)` \| <(https:[^>]+)> \| (\d+) \| `([0-9a-f]{64})` \|$/gm)];
    const pinned = readFileSync(new URL("scripts/names/font-files.txt", ROOT), "utf8");
    const files = readdirSync(new URL(`fonts/${id}/`, UI)).sort();
    expect(files).toEqual([...table.map(([, file]) => file), "SOURCE.md"].sort());
    for (const [, file = "", address = "", bytes, sha256] of table) {
      const data = readFileSync(new URL(`fonts/${id}/${file}`, UI));
      expect(data.length, file).toBe(Number(bytes));
      expect(createHash("sha256").update(data).digest("hex"), file).toBe(sha256);
      if (file !== "OFL.txt") {
        expect(pinned).toContain(`present packages/ui/fonts/${id}/${file} ${String(bytes)} ${String(sha256)} `);
        expect(pinned).toContain(` ${address}\n`);
        expect(cssOf(id)).toContain(`url("../../../fonts/${id}/${file}")`);
      }
    }
    expect(faces(cssOf(id)).every((face) => face.range === undefined)).toBe(true);
  });

  it("gives each font's family and its generic one as a font token's value", () => {
    expect(fontStack("inter")).toBe('"Inter Variable", sans-serif');
    expect(fontStack("playfair-display")).toBe('"Playfair", serif');
    expect(fontStack("jetbrains-mono")).toBe('"JetBrains Mono Variable", monospace');
  });
});
