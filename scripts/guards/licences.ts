// SPDX-License-Identifier: AGPL-3.0-only

// Keeps the licence identifiers and files in place
// (docs/decisions/0004-licences.md): every source file names its licence in
// its first lines, MIT inside packages/client and AGPL-3.0-only everywhere
// else, each licence file is where it belongs, and the MIT licence names the
// NortFox authors as its holder. A vendored file, kept as its source wrote it,
// carries its source's licence instead, beside it.

import { createHash } from "node:crypto";
import { posix } from "node:path";

/**
 * File types that carry an SPDX line: every kind of TypeScript and JavaScript
 * file, CSS, HTML, YAML, shell, SQL, .conf files and Dockerfiles. JSON and
 * Markdown cannot or need not.
 */
const SOURCE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|css|html|ya?ml|sh|sql|conf)$|^\.githooks\/|(?:^|\/)Dockerfile$/;

const TAG = "SPDX-License-Identifier:";

/** The end of an SPDX line that is not part of the licence: a comment's end and spaces. */
const LINE_END = /\s*(?:\*\/|-->)?\s*$/;

/**
 * The one file of those types that is not source: pnpm writes pnpm-lock.yaml
 * itself, and writes it whole again on each change, so a line added by hand
 * would not stay. pnpm-workspace.yaml is written by hand, so it carries the
 * line like every other file.
 */
const EXEMPT = new Set(["pnpm-lock.yaml"]);

/**
 * The vendored files (D25, docs/decisions/0004-licences.md): files of a third
 * party kept in the repository as their source wrote them, under their own
 * licence, each pinned here by its SHA-256. Such a file carries no SPDX line
 * of NortFox's, and a LICENSE sits beside it. A change to one, an SPDX line
 * among them, fails the guard, and every file off the list still needs the
 * AGPL line. The folder's SOURCE.md holds the same table, with each file's
 * source.
 */
export const VENDORED: ReadonlyMap<string, string> = new Map([
  ["packages/ui/vendor/shadcn/style-vega.css", "10fa07bd61b429ae2c14c572ba9975f6e991d68a04f8fec7e354a062597e0d4e"],
  ["packages/ui/vendor/shadcn/style-nova.css", "fd9803ec398290c306b377a46a769cad0c7ff024bf6a626993c113cacc20f16e"],
  ["packages/ui/vendor/shadcn/style-maia.css", "8d518bcb26fad2904e7048e7be4c708814168c5e4ee29f1228945f91efd694a1"],
  ["packages/ui/vendor/shadcn/style-lyra.css", "be24110aafbd07d794ced58f15512c640ab3dfa5733beb850e83f968457a9b52"],
  ["packages/ui/vendor/shadcn/style-mira.css", "cdde6d38ee43c94cb6785672455adeea7fe195cc57772dc52b41acb5a1789732"],
  ["packages/ui/vendor/shadcn/style-luma.css", "35c0578be1623049da1f11729ae43a2a7884dcc17b948fc72dcdf4f1be3c0484"],
  ["packages/ui/vendor/shadcn/style-sera.css", "c26380d5023bb63d25c03c94cae223e0a4f133f6bae0a63f77b8e4ac17483ba0"],
  ["packages/ui/vendor/shadcn/style-rhea.css", "bac4eff75a0e21d9dd90ce40634937f54730471d8f7fa50ca67b317892cf908f"],
  ["packages/ui/vendor/shadcn/tailwind.css", "4c371f7a1ff5d219ae2f7ff28bd256b4346fd546fe46fbae22092e57db2f0fae"],
]);

export const MIT_FOLDER = "packages/client/";

/** The copyright line of the MIT licence. It names no person. */
export const COPYRIGHT_LINE = "Copyright (C) 2026 The NortFox authors";

export function expectedLicence(path: string): "MIT" | "AGPL-3.0-only" {
  return path.startsWith(MIT_FOLDER) ? "MIT" : "AGPL-3.0-only";
}

export function needsSpdx(path: string): boolean {
  return SOURCE.test(path) && !EXEMPT.has(path);
}

/**
 * The problems with one file, or none. Its first lines hold one SPDX line, and
 * that line names exactly the licence of its folder: one identifier, with no
 * OR, AND, WITH or parentheses.
 */
export function spdxProblem(path: string, text: string): string | undefined {
  const pinned = VENDORED.get(path);
  if (pinned !== undefined) {
    return createHash("sha256").update(text, "utf8").digest("hex") === pinned
      ? undefined
      : `${path} is a vendored file, pinned by its SHA-256 in scripts/guards/licences.ts, and it has changed. A vendored file stays as its source wrote it, under its own licence.`;
  }
  if (!needsSpdx(path)) {
    return undefined;
  }
  const expected = expectedLicence(path);
  const lines = text
    .split("\n")
    .slice(0, 3)
    .filter((line) => line.includes(TAG));
  const [line] = lines;
  if (line === undefined) {
    return `${path} has no SPDX-License-Identifier line at the top. Add "SPDX-License-Identifier: ${expected}".`;
  }
  if (lines.length > 1) {
    return `${path} has ${String(lines.length)} SPDX-License-Identifier lines at the top. Keep one: "SPDX-License-Identifier: ${expected}".`;
  }
  // Everything after the tag, the space after the colon included, so only the exact form matches.
  const licence = line.slice(line.indexOf(TAG) + TAG.length).replace(LINE_END, "");
  if (licence !== ` ${expected}`) {
    return `${path} says "${licence.trim()}", but files there say exactly "SPDX-License-Identifier: ${expected}".`;
  }
  return undefined;
}

/** The package.json licence fields and licence files the repository must have. */
export function manifestProblems(read: (path: string) => string | undefined, packages: readonly string[]): string[] {
  const problems: string[] = [];
  for (const file of ["LICENSE", "packages/client/LICENSE"]) {
    if (read(file) === undefined) {
      problems.push(`${file} is missing.`);
    }
  }
  if (!(read("LICENSE") ?? "").includes("GNU AFFERO GENERAL PUBLIC LICENSE")) {
    problems.push("LICENSE is not the GNU Affero General Public License.");
  }
  const mit = read("packages/client/LICENSE") ?? "";
  if (!mit.includes("MIT License")) {
    problems.push("packages/client/LICENSE is not the MIT licence.");
  }
  const holders = mit.split(/\r?\n/).filter((line) => line.startsWith("Copyright "));
  if (holders.length !== 1 || holders[0] !== COPYRIGHT_LINE) {
    problems.push(`packages/client/LICENSE must name the holder in one line: "${COPYRIGHT_LINE}".`);
  }
  for (const manifest of packages) {
    const parsed: unknown = JSON.parse(read(manifest) ?? "{}");
    const licence = typeof parsed === "object" && parsed !== null && "license" in parsed ? parsed.license : undefined;
    const expected = expectedLicence(manifest);
    if (licence !== expected) {
      problems.push(`${manifest} must say "license": "${expected}".`);
    }
  }
  return problems;
}

/** The problems with the vendored files: one that is missing, and one with no LICENSE beside it. */
export function vendoredProblems(exists: (path: string) => boolean): string[] {
  const problems: string[] = [];
  for (const path of VENDORED.keys()) {
    const folder = posix.dirname(path);
    if (!exists(path)) {
      problems.push(`${path} is on the list of vendored files, but it is missing.`);
    } else if (!exists(`${folder}/LICENSE`)) {
      problems.push(`${path} is vendored, but ${folder} holds no LICENSE for it.`);
    }
  }
  return problems;
}
