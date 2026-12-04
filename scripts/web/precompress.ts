// SPDX-License-Identifier: AGPL-3.0-only

// The Caddy image's build step (deploy/caddy/Dockerfile; plan 2.16, D24): a
// br, a zstd and a gzip copy of each text file of the web app's build, at
// the highest levels, beside the file. Caddy's file_server serves them with
// precompressed, so Caddy spends no CPU on compression per request, and the
// server's answers, which hold secrets and echo input, are never compressed
// (BREACH). A WOFF2 font and an image are compressed already and get no
// copy, and a copy that is not smaller than its file is not kept.
//
//   node scripts/web/precompress.ts apps/web/dist

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync, zstdCompressSync } from "node:zlib";

/** The files that are text, and worth a copy. */
const TEXT_FILE = /\.(html|js|mjs|css|svg|json|txt|map|webmanifest|xml)$/i;

/** Each copy: its extension, which Caddy looks for, and how it is made. */
const COPIES: readonly (readonly [extension: string, compress: (bytes: Buffer) => Buffer])[] = [
  [".br", (bytes) => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } })],
  [".zst", (bytes) => zstdCompressSync(bytes, { params: { [constants.ZSTD_c_compressionLevel]: 22 } })],
  [".gz", (bytes) => gzipSync(bytes, { level: constants.Z_BEST_COMPRESSION })],
];

/** Writes the copies of each text file in the folder, and gives the paths it wrote, from the folder. */
export function precompress(folder: string): string[] {
  const written: string[] = [];
  for (const path of readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => TEXT_FILE.test(name))) {
    const bytes = readFileSync(join(folder, path));
    for (const [extension, compress] of COPIES) {
      const copy = compress(bytes);
      if (copy.length < bytes.length) {
        writeFileSync(join(folder, `${path}${extension}`), copy);
        written.push(`${path}${extension}`);
      }
    }
  }
  return written;
}

/** Writes the copies in the folder that `args` names, and gives the exit code. */
export function main(args: readonly string[], say: (line: string) => void): number {
  const [folder] = args;
  if (folder === undefined) {
    say("precompress: name the build's folder, as in node scripts/web/precompress.ts apps/web/dist.");
    return 1;
  }
  say(`precompress: wrote ${String(precompress(folder).length)} copies of the text files.`);
  return 0;
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2), (line) => {
    console.log(line);
  });
}
