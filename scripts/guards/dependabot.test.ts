// SPDX-License-Identifier: AGPL-3.0-only

// Dependabot's settings (.github/dependabot.yml, issue #188). Each
// ecosystem's group takes only minor and patch updates, so Dependabot
// proposes a major in a PR of its own, with the changes it asks for, and a
// major never holds back the group's other updates. Each ecosystem keeps its
// weekly schedule and its cooldown of seven days, and npm keeps @types/node
// on the runtime's major (scripts/guards/node-types.ts).
//
// The test reads the file line by line, as the file is written: two spaces
// for each level, and a list on one line in JSON's form.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FILE = readFileSync(new URL("../../.github/dependabot.yml", import.meta.url), "utf8");

/** One entry of the file's updates: its ecosystem and its lines. */
interface Entry {
  readonly ecosystem: string;
  readonly lines: readonly string[];
}

/** The entries of updates, each with the lines under it, comments left out. */
function entries(text: string): Entry[] {
  const found: { ecosystem: string; lines: string[] }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const start = /^ {2}- package-ecosystem: (\S+)\s*$/.exec(line);
    if (start !== null) {
      found.push({ ecosystem: start[1] ?? "", lines: [] });
    } else if (!/^\s*(?:#.*)?$/.test(line)) {
      found.at(-1)?.lines.push(line);
    }
  }
  return found;
}

const indent = (line: string): number => line.length - line.trimStart().length;

/** The lines under the key that starts lines[index], up to the next line at its level or less. */
function under(lines: readonly string[], index: number): string[] {
  const level = indent(lines[index] ?? "");
  const end = lines.findIndex((line, at) => at > index && indent(line) <= level);
  return lines.slice(index + 1, end < 0 ? undefined : end);
}

/** The value of a key at the first level of `lines`, or the lines under it when it has none on its line. */
function value(lines: readonly string[], key: string): string | string[] | undefined {
  const level = Math.min(...lines.map(indent));
  const index = lines.findIndex((line) => indent(line) === level && line.trimStart().startsWith(`${key}:`));
  if (index < 0) {
    return undefined;
  }
  const rest = (lines[index] ?? "").trimStart().slice(key.length + 1).trim();
  return rest === "" ? under(lines, index) : rest;
}

/** The groups of an entry, by name, each with the lines under it. */
function groups(entry: Entry): Map<string, string[]> {
  const block = value(entry.lines, "groups");
  if (!Array.isArray(block)) {
    return new Map();
  }
  const level = Math.min(...block.map(indent));
  return new Map(
    block.flatMap((line, index) => {
      const name = /^\s*([\w-]+):\s*$/.exec(line)?.[1];
      return indent(line) === level && name !== undefined ? [[name, under(block, index)] as const] : [];
    }),
  );
}

/** A list written on one line, as ["minor", "patch"]. */
const list = (text: string | string[] | undefined): unknown => (typeof text === "string" ? JSON.parse(text) : text);

describe("Dependabot's settings", () => {
  const updates = entries(FILE);

  it("hold the npm and GitHub Actions ecosystems, each with one group", () => {
    expect(updates.map((entry) => entry.ecosystem)).toEqual(["npm", "github-actions"]);
    for (const entry of updates) {
      expect([...groups(entry).keys()], entry.ecosystem).toEqual([entry.ecosystem]);
    }
  });

  it("let each group take only minor and patch updates, so a major comes in a PR of its own", () => {
    for (const entry of updates) {
      for (const [name, lines] of groups(entry)) {
        expect(list(value(lines, "patterns")), name).toEqual(["*"]);
        expect(list(value(lines, "update-types")), `the group ${name} of ${entry.ecosystem}`).toEqual(["minor", "patch"]);
      }
    }
  });

  it("keep each ecosystem's weekly schedule and its cooldown of seven days", () => {
    for (const entry of updates) {
      expect(value(entry.lines, "directory"), entry.ecosystem).toBe("/");
      expect(value(entry.lines, "schedule"), entry.ecosystem).toEqual(["      interval: weekly"]);
      expect(value(entry.lines, "cooldown"), entry.ecosystem).toEqual(["      default-days: 7"]);
    }
  });

  it("keep @types/node on the runtime's major", () => {
    const npm = updates.find((entry) => entry.ecosystem === "npm");
    expect(value(npm?.lines ?? [], "ignore")).toEqual([
      '      - dependency-name: "@types/node"',
      '        update-types: ["version-update:semver-major"]',
    ]);
    const actions = updates.find((entry) => entry.ecosystem === "github-actions");
    expect(value(actions?.lines ?? [], "ignore")).toBeUndefined();
  });

  it("reads a key only at its own level, and a list only as JSON", () => {
    const entry: Entry = {
      ecosystem: "npm",
      lines: ["    groups:", "      npm:", '        patterns: ["*"]', "        nested:", "          update-types: [\"major\"]", "    schedule:", "      interval: daily"],
    };
    const group = groups(entry).get("npm") ?? [];
    expect(list(value(group, "patterns"))).toEqual(["*"]);
    expect(value(group, "update-types")).toBeUndefined();
    expect(value(entry.lines, "interval")).toBeUndefined();
    expect(groups({ ecosystem: "npm", lines: ["    groups: {}"] })).toEqual(new Map());
    expect(() => list("[minor, patch]")).toThrow();
  });
});
