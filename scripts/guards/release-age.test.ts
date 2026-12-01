// SPDX-License-Identifier: AGPL-3.0-only

// The release-age guard: an exception to the minimum release age names one
// exact version that pnpm-lock.yaml installs. A bare name, a range, a pattern
// or a version that the lockfile no longer installs fails.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LOCKFILE, WORKSPACE, catalogVersion } from "./node-types.ts";
import { releaseAgeProblems } from "./release-age.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const RULE = "An exception to the minimum release age names one exact version, as name@1.2.3, that pnpm-lock.yaml installs, and goes once that version is past the age.";
const FORM = "Write it as a block list with one name@version on each line, or leave it out when nothing is exempt.";
const TOP =
  "is a line that the guard cannot read, so it cannot tell whether the line gives minimumReleaseAgeExclude. Start each key of the file at the first column, as a plain name or in quotes without escapes.";

function read(path: string): string | undefined {
  try {
    return readFileSync(`${ROOT}/${path}`, "utf8");
  } catch {
    return undefined;
  }
}

const WORKSPACE_TEXT = [
  "# SPDX-License-Identifier: AGPL-3.0-only",
  "",
  "packages:",
  "  - apps/*",
  "minimumReleaseAge: 4320",
  "trustPolicy: no-downgrade",
  "",
  "catalog:",
  "  hono: 4.13.20",
  "",
].join("\n");

const LOCKFILE_TEXT = [
  "---",
  "lockfileVersion: '9.0'",
  "",
  "importers:",
  "",
  "  .:",
  "    packageManagerDependencies:",
  "      pnpm:",
  "        specifier: 12.16.1",
  "        version: 12.16.1",
  "",
  "packages:",
  "",
  "  pnpm@12.16.1:",
  "    engines: {node: '>=18'}",
  "    hasBin: true",
  "",
  "snapshots:",
  "",
  "  pnpm@12.16.1: {}",
  "",
  "---",
  "lockfileVersion: '9.0'",
  "",
  "settings:",
  "  autoInstallPeers: true",
  "",
  "catalogs:",
  "  default:",
  "    hono:",
  "      specifier: 4.13.20",
  "      version: 4.13.20",
  "",
  "importers:",
  "",
  "  apps/server:",
  "    dependencies:",
  "      '@hono/node-server':",
  "        specifier: 'catalog:'",
  "        version: 2.1.11(hono@4.13.20)",
  "      hono:",
  "        specifier: 'catalog:'",
  "        version: 4.13.20",
  "",
  "packages:",
  "",
  "  '@hono/node-server@2.1.11':",
  "    engines: {node: '>=20'}",
  "    peerDependencies:",
  "      hono: ^4",
  "",
  "  hono@4.13.20:",
  "    engines: {node: '>=16.9.0'}",
  "",
  "snapshots:",
  "",
  "  '@hono/node-server@2.1.11(hono@4.13.20)':",
  "    dependencies:",
  "      hono: 4.13.20",
  "",
  "  '@hono/zod-openapi@1.6.3(hono@4.13.20)(zod@4.6.7)': {}",
  "",
  "  hono@4.13.20: {}",
  "",
].join("\n");

/** The text with one part replaced; the part must be there. */
function changed(text: string, from: string, to: string): string {
  const result = text.replace(from, to);
  expect(result).not.toBe(text);
  return result;
}

/** The workspace with these lines after minimumReleaseAge, on line 6 and on. */
function exempting(...lines: string[]): string {
  return changed(WORKSPACE_TEXT, "minimumReleaseAge: 4320\n", ["minimumReleaseAge: 4320", ...lines, ""].join("\n"));
}

/** The guard's problems with the workspace exempting these lines, and the lockfile as LOCKFILE_TEXT has it. */
function problemsWith(...lines: string[]): string[] {
  const files: Record<string, string> = { [WORKSPACE]: exempting(...lines), [LOCKFILE]: LOCKFILE_TEXT };
  return releaseAgeProblems((path) => files[path]);
}

describe("the repository", () => {
  it("exempts from the minimum release age only exact versions that the lockfile installs", () => {
    expect(releaseAgeProblems(read)).toEqual([]);
  });

  it("fails main's files with the exception for hono 4.13.16, which went stale when main moved on", () => {
    const workspace = changed(read(WORKSPACE) ?? "", "minimumReleaseAge: 4320\n", "minimumReleaseAge: 4320\nminimumReleaseAgeExclude:\n  - hono@4.13.16\n");
    const problems = releaseAgeProblems((path) => (path === WORKSPACE ? workspace : read(path)));
    expect(problems).toEqual([expect.stringMatching(/^pnpm-workspace\.yaml:\d+ exempts "hono@4\.13\.16", which pnpm-lock\.yaml does not install\./)]);
  });

  it("passes main's files with an exception for the hono that the lockfile installs", () => {
    const hono = catalogVersion(read(WORKSPACE) ?? "", "hono");
    expect(hono).toMatch(/^\d+\.\d+\.\d+$/);
    const workspace = changed(read(WORKSPACE) ?? "", "minimumReleaseAge: 4320\n", `minimumReleaseAge: 4320\nminimumReleaseAgeExclude:\n  - hono@${hono ?? ""}\n`);
    expect(releaseAgeProblems((path) => (path === WORKSPACE ? workspace : read(path)))).toEqual([]);
  });
});

describe("the release-age guard", () => {
  it("passes a workspace without minimumReleaseAgeExclude", () => {
    expect(releaseAgeProblems((path) => ({ [WORKSPACE]: WORKSPACE_TEXT, [LOCKFILE]: LOCKFILE_TEXT })[path])).toEqual([]);
  });

  it.each([
    ["an empty flow list", ["minimumReleaseAgeExclude: []"]],
    ["an empty flow list with a comment", ["minimumReleaseAgeExclude: [ ] # nothing is exempt"]],
    ["no value", ["minimumReleaseAgeExclude:"]],
    ["no value, with only comments under it", ["minimumReleaseAgeExclude: # nothing is exempt", "  # - hono@4.13.16", ""]],
    ["null", ["minimumReleaseAgeExclude: null"]],
    ["a tilde", ["minimumReleaseAgeExclude: ~"]],
  ])("passes an empty minimumReleaseAgeExclude: %s", (_, lines) => {
    expect(problemsWith(...lines)).toEqual([]);
  });

  it.each([
    ["an unscoped entry", ["minimumReleaseAgeExclude:", "  - hono@4.13.20"]],
    ["a scoped entry in double quotes", ["minimumReleaseAgeExclude:", '  - "@hono/node-server@2.1.11"']],
    ["a scoped entry in single quotes", ["minimumReleaseAgeExclude:", "  - '@hono/node-server@2.1.11'"]],
    ["both, with comments", ["minimumReleaseAgeExclude:", "  # a security release", "  - hono@4.13.20 # remove it later", "", '  - "@hono/node-server@2.1.11"']],
    ["a list at the key's own indent", ["minimumReleaseAgeExclude:", "- hono@4.13.20", '- "@hono/node-server@2.1.11"']],
    ["a flow list", ['minimumReleaseAgeExclude: [hono@4.13.20, "@hono/node-server@2.1.11", ]']],
    ["a quoted key", ['"minimumReleaseAgeExclude":', "  - hono@4.13.20"]],
    ["a version that the lockfile's first document installs", ["minimumReleaseAgeExclude:", "  - pnpm@12.16.1"]],
  ])("passes exact versions that the lockfile installs: %s", (_, lines) => {
    expect(problemsWith(...lines)).toEqual([]);
  });

  it.each(["hono", '"@hono/node-server"', "'@hono/node-server'", '""'])("fails an entry with no version: %s", (entry) => {
    const text = entry.replace(/^(["'])(.*)\1$/, "$2");
    expect(problemsWith("minimumReleaseAgeExclude:", `  - ${entry}`)).toEqual([
      `pnpm-workspace.yaml:7 exempts ${JSON.stringify(text)} with no version, so every version of it skips the minimum release age, also one not yet published. ${RULE}`,
    ]);
  });

  it.each(["hono@^4.13.20", "hono@~4.13.20", "hono@4", "hono@4.x", "hono@>=4.13.20", "hono@latest", '"@hono/node-server@^2.1.11"', "'@hono/node-server@2'"])(
    "fails an entry with a range or a tag, not an exact version: %s",
    (entry) => {
      const text = entry.replace(/^(["'])(.*)\1$/, "$2");
      expect(problemsWith("minimumReleaseAgeExclude:", `  - ${entry}`)).toEqual([
        `pnpm-workspace.yaml:7 exempts ${JSON.stringify(text)}, which is no exact version, so every version it matches skips the minimum release age, also one not yet published. ${RULE}`,
      ]);
    },
  );

  it.each([
    ["hono@v4.13.20", "hono@4.13.20"],
    ["hono@=4.13.20", "hono@4.13.20"],
    ["hono@4.13.020", "hono@4.13.20"],
    ["hono@04.013.0020", "hono@4.13.20"],
    ["hono@4.13.20+build.1", "hono@4.13.20"],
    ["hono@v4.13.20-rc.1+sha.5", "hono@4.13.20-rc.1"],
    ['"@hono/node-server@v2.1.11"', "@hono/node-server@2.1.11"],
    ["'@hono/node-server@2.01.11'", "@hono/node-server@2.1.11"],
  ])("fails an exact version that is not written as the lockfile writes it: %s", (entry, exact) => {
    const text = entry.replace(/^(["'])(.*)\1$/, "$2");
    expect(problemsWith("minimumReleaseAgeExclude:", `  - ${entry}`)).toEqual([
      `pnpm-workspace.yaml:7 exempts ${JSON.stringify(text)}, which is not written as pnpm-lock.yaml writes it. Write ${exact}. ${RULE}`,
    ]);
  });

  it.each(['"*"', '"@hono/*"', "'@hono/*'", "hono*", '"!hono"', "hono@4.13.*", '"@hono/*@2.1.11"'])("fails a pattern: %s", (entry) => {
    const text = entry.replace(/^(["'])(.*)\1$/, "$2");
    expect(problemsWith("minimumReleaseAgeExclude:", `  - ${entry}`)).toEqual([
      `pnpm-workspace.yaml:7 exempts ${JSON.stringify(text)}, a pattern, so every version of every package it matches skips the minimum release age. ${RULE}`,
    ]);
  });

  it("fails an entry with more than one version, though each is exact", () => {
    expect(problemsWith("minimumReleaseAgeExclude:", "  - hono@4.13.16 || 4.13.20")).toEqual([
      `pnpm-workspace.yaml:7 exempts "hono@4.13.16 || 4.13.20", more than one version in one entry. Give each version an entry of its own. ${RULE}`,
    ]);
  });

  it.each(["hono@4.13.21", "hono@4.13.20-rc.1", '"@hono/node-server@2.1.12"', "'@hono/node-server@2.1.12'", "zod@4.6.7", "honox@4.13.20"])(
    "fails an exact version that the lockfile does not install: %s",
    (entry) => {
      const text = entry.replace(/^(["'])(.*)\1$/, "$2");
      expect(problemsWith("minimumReleaseAgeExclude:", `  - ${entry}`)).toEqual([
        `pnpm-workspace.yaml:7 exempts ${JSON.stringify(text)}, which pnpm-lock.yaml does not install. The exception is stale: remove it. ${RULE}`,
      ]);
    },
  );

  it("fails a stale entry beside a valid one, and names only the stale one", () => {
    expect(problemsWith("minimumReleaseAgeExclude:", '  - "@hono/node-server@2.1.11"', "  # a security release", "  - hono@4.13.16", "  - hono@4.13.20")).toEqual([
      `pnpm-workspace.yaml:9 exempts "hono@4.13.16", which pnpm-lock.yaml does not install. The exception is stale: remove it. ${RULE}`,
    ]);
  });

  it("fails each bad entry of a flow list, on the key's line", () => {
    expect(problemsWith('minimumReleaseAgeExclude: [hono@4.13.20, hono, "@hono/node-server@2.1.12"]')).toEqual([
      `pnpm-workspace.yaml:6 exempts "hono" with no version, so every version of it skips the minimum release age, also one not yet published. ${RULE}`,
      `pnpm-workspace.yaml:6 exempts "@hono/node-server@2.1.12", which pnpm-lock.yaml does not install. The exception is stale: remove it. ${RULE}`,
    ]);
  });

  it("reads a list at the end of the file", () => {
    const workspace = `${WORKSPACE_TEXT}minimumReleaseAgeExclude:\n  - hono@4.13.20\n  - hono@4.13.16`;
    expect(releaseAgeProblems((path) => ({ [WORKSPACE]: workspace, [LOCKFILE]: LOCKFILE_TEXT })[path])).toEqual([
      `pnpm-workspace.yaml:12 exempts "hono@4.13.16", which pnpm-lock.yaml does not install. The exception is stale: remove it. ${RULE}`,
    ]);
  });

  it("reads every minimumReleaseAgeExclude key at the top, and none further in", () => {
    const workspace = exempting("minimumReleaseAgeExclude:", "  - hono@4.13.20", "minimumReleaseAgeExclude:", "  - hono@4.13.16");
    const nested = changed(workspace, "catalog:\n", "catalog:\n  minimumReleaseAgeExclude: hono\n");
    expect(releaseAgeProblems((path) => ({ [WORKSPACE]: nested, [LOCKFILE]: LOCKFILE_TEXT })[path])).toEqual([
      `pnpm-workspace.yaml:9 exempts "hono@4.13.16", which pnpm-lock.yaml does not install. The exception is stale: remove it. ${RULE}`,
    ]);
  });

  it.each([
    ["a single name", ["minimumReleaseAgeExclude: hono@4.13.20"], 6],
    ["a flow list over more than one line", ["minimumReleaseAgeExclude: [", "    hono@4.13.20 ]"], 6],
    ["a flow list in a flow list", ["minimumReleaseAgeExclude: [[hono@4.13.20]]"], 6],
    ["a flow list with an open quote", ['minimumReleaseAgeExclude: ["hono@4.13.20]'], 6],
    ["a flow map", ["minimumReleaseAgeExclude: {hono: 4.13.20}"], 6],
    ["an alias", ["minimumReleaseAgeExclude: *exempt"], 6],
    ["an entry that goes on in the next line", ["minimumReleaseAgeExclude:", "  - hono@4.13.20", "    hono@4.13.16"], 6],
    ["an entry on the line after its dash", ["minimumReleaseAgeExclude:", "  -", "    hono@4.13.16"], 6],
    ["a map instead of a list", ["minimumReleaseAgeExclude:", "  hono: 4.13.20"], 6],
    ["entries at two indents", ["minimumReleaseAgeExclude:", "  - hono@4.13.20", "    - hono@4.13.16"], 6],
  ])("fails a minimumReleaseAgeExclude that the guard cannot read: %s", (_, lines, line) => {
    expect(problemsWith(...lines)).toEqual([`pnpm-workspace.yaml:${String(line)} gives minimumReleaseAgeExclude in a form that the guard cannot read. ${FORM}`]);
  });

  it.each([
    ["an explicit key", ["? minimumReleaseAgeExclude", ": [hono]"], [6, 7]],
    ["an explicit key on its own line", ["?", "  minimumReleaseAgeExclude", ": [hono]"], [6, 8]],
    ["a merge key", ["<<: {minimumReleaseAgeExclude: [hono]}"], [6]],
    ["a merge key with an alias", ["<<: *exempt"], [6]],
    ["a key with an escape", [String.raw`"minimumReleaseAge\x45xclude": [hono]`], [6]],
    ["a key with a Unicode escape", [String.raw`"minimumReleaseAge\u0045xclude": [hono]`], [6]],
    ["a key with an anchor", ["&exempt minimumReleaseAgeExclude: [hono]"], [6]],
    ["a key with a tag", ["!!str minimumReleaseAgeExclude: [hono]"], [6]],
    ["a key that is an alias", ["*exempt : [hono]"], [6]],
    ["a flow map", ["{minimumReleaseAgeExclude: [hono]}"], [6]],
    ["a document marker", ["---", "minimumReleaseAgeExclude:", "  - hono@4.13.20"], [6]],
  ])("fails a line at the first column that the guard cannot read: %s", (_, lines, at) => {
    expect(problemsWith(...lines)).toEqual(at.map((line) => `pnpm-workspace.yaml:${String(line)} ${TOP}`));
  });

  it.each(['"minimumReleaseAgeExclude": [hono]', '"minimumReleaseAgeExclude":[hono]', "'minimumReleaseAgeExclude': [hono]", "minimumReleaseAgeExclude : [hono]"])(
    "reads the key plain or in quotes without escapes: %s",
    (line) => {
      expect(problemsWith(line)).toEqual([
        `pnpm-workspace.yaml:6 exempts "hono" with no version, so every version of it skips the minimum release age, also one not yet published. ${RULE}`,
      ]);
    },
  );

  it("passes other keys at the first column, plain or in quotes", () => {
    expect(problemsWith("plain_key: 1", '"double": 2', "'it''s': 3", "'minimumReleaseAgeExclude''': [hono]")).toEqual([]);
  });

  it("fails a file whose keys do not start at the first column", () => {
    const workspace = exempting("minimumReleaseAgeExclude: [hono]")
      .split("\n")
      .map((line) => (line === "" ? line : `  ${line}`))
      .join("\n");
    expect(releaseAgeProblems((path) => ({ [WORKSPACE]: workspace, [LOCKFILE]: LOCKFILE_TEXT })[path])).toEqual([`pnpm-workspace.yaml:3 ${TOP}`]);
  });

  it("reads a key after a carriage return alone, which YAML takes as a line break", () => {
    const workspace = changed(WORKSPACE_TEXT, "minimumReleaseAge: 4320\n", "minimumReleaseAge: 4320\rminimumReleaseAgeExclude: [hono]\n");
    expect(releaseAgeProblems((path) => ({ [WORKSPACE]: workspace, [LOCKFILE]: LOCKFILE_TEXT })[path])).toEqual([
      `pnpm-workspace.yaml:6 exempts "hono" with no version, so every version of it skips the minimum release age, also one not yet published. ${RULE}`,
    ]);
  });

  it("reads a key on the first line, after a byte order mark", () => {
    const workspace = `\uFEFFminimumReleaseAgeExclude: [hono]\n${WORKSPACE_TEXT}`;
    expect(releaseAgeProblems((path) => ({ [WORKSPACE]: workspace, [LOCKFILE]: LOCKFILE_TEXT })[path])).toEqual([
      `pnpm-workspace.yaml:1 exempts "hono" with no version, so every version of it skips the minimum release age, also one not yet published. ${RULE}`,
    ]);
  });

  it.each([WORKSPACE, LOCKFILE])("fails when %s is missing", (missing) => {
    const files: Record<string, string> = { [WORKSPACE]: WORKSPACE_TEXT, [LOCKFILE]: LOCKFILE_TEXT };
    expect(releaseAgeProblems((path) => (path === missing ? undefined : files[path]))).toEqual([`${missing} is missing.`]);
  });
});
