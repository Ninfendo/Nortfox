// SPDX-License-Identifier: AGPL-3.0-only

// The Caddy image's build step (plan 2.16, D24): a br, a zstd and a gzip copy
// of each text file of the web app's build, at the highest levels, which
// Caddy's file_server serves with precompressed. A file that no copy makes
// smaller keeps none, and a WOFF2 font, compressed already, gets none.

import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync, zstdDecompressSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { main, precompress } from "./precompress.ts";

let folder = "";

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** A made-up build with these files. */
function build(files: Readonly<Record<string, string | Uint8Array>>): string {
  folder = mkdtempSync(join(tmpdir(), "nortfox-precompress-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(folder, path, ".."), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  return folder;
}

const TEXT = "made-up text of the build, again and again. ".repeat(200);

describe("precompress", () => {
  it("writes a br, a zstd and a gzip copy of each text file, each of which gives the file back", () => {
    const dir = build({ "index.html": TEXT, "assets/index-AbCd1234.js": TEXT, "assets/index-EfGh5678.css": TEXT, "favicon.svg": TEXT, "licenses/fonts/inter.txt": TEXT });
    expect(precompress(dir).toSorted()).toHaveLength(15);
    for (const path of ["index.html", "assets/index-AbCd1234.js", "assets/index-EfGh5678.css", "favicon.svg", "licenses/fonts/inter.txt"]) {
      const original = readFileSync(join(dir, path));
      expect(brotliDecompressSync(readFileSync(join(dir, `${path}.br`))).equals(original), path).toBe(true);
      expect(zstdDecompressSync(readFileSync(join(dir, `${path}.zst`))).equals(original), path).toBe(true);
      expect(gunzipSync(readFileSync(join(dir, `${path}.gz`))).equals(original), path).toBe(true);
      expect(readFileSync(join(dir, `${path}.br`)).length).toBeLessThan(original.length / 10);
    }
  });

  it("writes no copy of a font, an image or a file that no copy makes smaller, and none of a copy", () => {
    const dir = build({ "assets/inter-latin-wght-normal-Ab12Cd34.woff2": TEXT, "assets/logo.png": TEXT, "tiny.txt": "x", "assets/index.js.br": TEXT });
    expect(precompress(dir)).toEqual([]);
    expect(readdirSync(dir, { recursive: true }).map(String).toSorted()).toEqual(["assets", join("assets", "index.js.br"), join("assets", "inter-latin-wght-normal-Ab12Cd34.woff2"), join("assets", "logo.png"), "tiny.txt"]);
  });

  it("runs on the folder that the command line names, and says what it wrote", () => {
    const dir = build({ "index.html": TEXT });
    const lines: string[] = [];
    expect(main([dir], (line) => lines.push(line))).toBe(0);
    expect(lines).toEqual(["precompress: wrote 3 copies of the text files."]);
    expect(main([], (line) => lines.push(line))).toBe(1);
    expect(lines.at(-1)).toBe("precompress: name the build's folder, as in node scripts/web/precompress.ts apps/web/dist.");
  });
});
