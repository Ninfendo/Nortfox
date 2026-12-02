// SPDX-License-Identifier: AGPL-3.0-only

// db/README.md lists what a reader of the database relies on: each
// install-wide table of the schema access with its class, and each reason a
// refusal gives with its SQLSTATE. This test reads those tables and holds
// them to the code that the guard and the server use, INSTALL_TABLES and
// REFUSALS, so a new table or reason changes db/README.md in the same
// change, and a stale row fails.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REFUSALS } from "./refusals.ts";
import { INSTALL_TABLES } from "./table-guard.ts";

/** db/README.md, as lines. */
const LINES = readFileSync(new URL("../../../../db/README.md", import.meta.url), "utf8").split(/\r?\n/);

/** The lines of the section under a heading, up to the next heading of its level or higher. */
function section(heading: string): string[] {
  const start = LINES.indexOf(heading);
  if (start < 0) {
    throw new Error(`db/README.md has no heading "${heading}".`);
  }
  const level = /^#+/.exec(heading)?.[0].length ?? 0;
  const end = LINES.findIndex((line, index) => index > start && /^#+ /.test(line) && (/^#+/.exec(line)?.[0].length ?? 0) <= level);
  return LINES.slice(start + 1, end < 0 ? undefined : end);
}

/** The cells of a table row. */
function cellsOf(line: string): string[] {
  return line
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

/** The body rows, as cells, of the table in a section whose header row has these cells. */
function table(heading: string, header: readonly string[]): string[][] {
  const lines = section(heading);
  const start = lines.findIndex((line) => line.startsWith("|") && cellsOf(line).join("|") === header.join("|"));
  if (start < 0) {
    throw new Error(`db/README.md has no table "${header.join(" | ")}" under "${heading}".`);
  }
  const rows: string[][] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) {
      break;
    }
    rows.push(cellsOf(line));
  }
  return rows;
}

/** The one name that a cell writes in backticks and nothing else, or undefined. */
function onlyName(cell: string | undefined): string | undefined {
  return /^`([^`]+)`$/.exec(cell ?? "")?.[1];
}

describe("db/README.md's install-wide tables", () => {
  const rows = table("## The schema access", ["Table", "Class", "What it holds"]);

  it("lists every table of INSTALL_TABLES once, in its order", () => {
    expect(rows.map((cells) => onlyName(cells[0]))).toEqual([...INSTALL_TABLES.keys()]);
  });

  it("gives each table its class", () => {
    for (const cells of rows) {
      const name = String(onlyName(cells[0]));
      const wanted = INSTALL_TABLES.get(name)?.class;
      expect(cells[1]?.split(" ")[0], `db/README.md gives ${name} another class than ${String(wanted)}.`).toBe(wanted);
    }
  });
});

describe("db/README.md's refusals", () => {
  const refusals = section("## Refusals");

  it("lists every reason of REFUSALS once, in its order, with its code", () => {
    const rows = table("## Refusals", ["Code", "Reason", "Facts"]);
    expect(rows.map((cells) => [cells[0], onlyName(cells[1])])).toEqual(REFUSALS.map(({ code, reason }) => [code, reason]));
  });

  it("names the codes of the rules that a request can break, up to the last", () => {
    const rules = REFUSALS.filter(({ code }) => Number(code.slice(2)) < 50).map(({ code }) => code);
    const found = refusals.filter((line) => line.startsWith("The API answers a refusal"));
    expect(found, "db/README.md has no line, or more than one, that starts with The API answers a refusal.").toHaveLength(1);
    expect(found[0]).toContain(`${String(rules[0])} to ${String(rules.at(-1))},`);
  });
});
