// SPDX-License-Identifier: AGPL-3.0-only

// Dependabot's settings (.github/dependabot.yml, issue #188). Each group
// takes only minor and patch updates, so Dependabot raises a major in a PR of
// its own, and a major never holds back a group's other updates. A major that
// needs changes in our code is taken in a PR of ours, with those changes:
// nobody pushes to Dependabot's branch (AGENTS.md). The MCP packages have a
// group of their own, before the npm group, so a failing MCP update holds
// back nothing else. Each ecosystem keeps its weekly schedule and its cooldown
// of seven days, and npm keeps @types/node on the runtime's major
// (scripts/guards/node-types.ts).
//
// The test reads the file line by line, as the file is written: two spaces
// for each level, and a list on one line in JSON's form.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FILE = readFileSync(new URL("../../.github/dependabot.yml", import.meta.url), "utf8");
const WORKSPACE = readFileSync(new URL("../../pnpm-workspace.yaml", import.meta.url), "utf8");

/** Each ecosystem's groups, in the order Dependabot tries them, each with its patterns. */
const GROUPS: Readonly<Record<string, readonly (readonly [string, readonly string[]])[]>> = {
  npm: [
    ["mcp", ["@modelcontextprotocol/*"]],
    ["npm", ["*"]],
  ],
  "github-actions": [["github-actions", ["*"]]],
};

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

/** The keys at the first level of `lines`, in order. */
function keys(lines: readonly string[]): string[] {
  const level = Math.min(...lines.map(indent));
  return lines.flatMap((line) => {
    const key = /^\s*([\w-]+):/.exec(line)?.[1];
    return indent(line) === level && key !== undefined ? [key] : [];
  });
}

/** The groups of an entry, by name and in order, each with the lines under it. */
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

/** Whether a group's pattern takes a dependency's name: `*` stands for any run of characters. */
function matches(pattern: string, name: string): boolean {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`).test(name);
}

/** The names in pnpm-workspace.yaml's catalog. */
function catalog(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf("catalog:");
  const end = lines.findIndex((line, at) => at > start && /^\S/.test(line));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .flatMap((line) => {
      const name = /^ {2}"?([^":\s]+)"?:/.exec(line)?.[1];
      return name === undefined ? [] : [name];
    });
}

describe("Dependabot's settings", () => {
  const updates = entries(FILE);

  it("hold the npm and GitHub Actions ecosystems, each with its groups in order", () => {
    expect(updates.map((entry) => entry.ecosystem)).toEqual(["npm", "github-actions"]);
    for (const entry of updates) {
      expect([...groups(entry).keys()], entry.ecosystem).toEqual((GROUPS[entry.ecosystem] ?? []).map(([name]) => name));
    }
  });

  it("give each group its patterns and only minor and patch updates, so a major comes in a PR of its own", () => {
    for (const entry of updates) {
      const found = groups(entry);
      for (const [name, patterns] of GROUPS[entry.ecosystem] ?? []) {
        const lines = found.get(name) ?? [];
        const where = `the group ${name} of ${entry.ecosystem}`;
        expect(keys(lines), where).toEqual(["patterns", "update-types"]);
        expect(list(value(lines, "patterns")), where).toEqual(patterns);
        expect(list(value(lines, "update-types")), where).toEqual(["minor", "patch"]);
      }
    }
  });

  it("put the catalog's MCP packages in the mcp group, and every other package in the npm group", () => {
    const names = catalog(WORKSPACE);
    expect(names.filter((name) => name.startsWith("@modelcontextprotocol/"))).toEqual([
      "@modelcontextprotocol/client",
      "@modelcontextprotocol/server",
    ]);
    const npm = updates.find((entry) => entry.ecosystem === "npm");
    const order = [...groups(npm ?? { ecosystem: "npm", lines: [] })];
    for (const name of names) {
      // Dependabot puts a dependency in the first group whose patterns take it.
      const first = order.find(([, lines]) => {
        const patterns = list(value(lines, "patterns"));
        return Array.isArray(patterns) && patterns.some((pattern) => typeof pattern === "string" && matches(pattern, name));
      });
      expect(first?.[0], name).toBe(name.startsWith("@modelcontextprotocol/") ? "mcp" : "npm");
    }
  });

  it("keep each ecosystem's weekly schedule and its cooldown of seven days", () => {
    for (const entry of updates) {
      expect(value(entry.lines, "directory"), entry.ecosystem).toBe("/");
      expect(value(entry.lines, "schedule"), entry.ecosystem).toEqual(["      interval: weekly"]);
      expect(value(entry.lines, "cooldown"), entry.ecosystem).toEqual(["      default-days: 7"]);
    }
  });

  it("keep @types/node on the runtime's major, with no other ignore entry", () => {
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
    expect(keys(group)).toEqual(["patterns", "nested"]);
    expect(value(entry.lines, "interval")).toBeUndefined();
    expect(groups({ ecosystem: "npm", lines: ["    groups: {}"] })).toEqual(new Map());
    expect(() => list("[minor, patch]")).toThrow();
  });

  it("matches a pattern as Dependabot does, with * for any run of characters", () => {
    expect(matches("*", "@modelcontextprotocol/server")).toBe(true);
    expect(matches("@modelcontextprotocol/*", "@modelcontextprotocol/client")).toBe(true);
    expect(matches("@modelcontextprotocol/*", "@modelcontextprotocol")).toBe(false);
    expect(matches("@modelcontextprotocol/*", "x@modelcontextprotocol/client")).toBe(false);
    expect(matches("hono", "@hono/zod-openapi")).toBe(false);
    expect(matches("a.b", "axb")).toBe(false);
    expect(catalog('catalog:\n  "@a/b": 1.0.0\n  c: npm:d@2.0.0\n\ncatalogs:\n  e:\n    f: 1.0.0\n')).toEqual(["@a/b", "c"]);
  });
});
