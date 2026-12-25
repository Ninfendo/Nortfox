// SPDX-License-Identifier: AGPL-3.0-only

// shadcn's files are vendored unchanged (D25): each file in vendor/shadcn is
// on the table of its SOURCE.md, with its size and SHA-256, and nothing else
// is in the folder.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FOLDER = new URL("../vendor/shadcn/", import.meta.url);

interface Row {
  readonly file: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** The rows of SOURCE.md's table of files. */
function rows(source: string): Row[] {
  return [...source.matchAll(/^\| `([^`]+)` \| `[^`]+` \| (\d+) \| `([0-9a-f]{64})` \|$/gm)].map(([, file, bytes, sha256]) => ({
    file: file ?? "",
    bytes: Number(bytes),
    sha256: sha256 ?? "",
  }));
}

describe("the components that NortFox adapts", () => {
  it("SOURCE.md's What NortFox adapts names select.tsx and table.tsx, and each file's second line names its MIT source", () => {
    const adapted = readFileSync(new URL("SOURCE.md", FOLDER), "utf8").split("## What NortFox adapts\n")[1] ?? "";
    for (const file of ["select.tsx", "table.tsx"]) {
      expect(adapted).toContain(`\`${file}\``);
      const [licence, source] = readFileSync(new URL(`components/${file}`, import.meta.url), "utf8").split("\n");
      expect(licence).toBe("// SPDX-License-Identifier: AGPL-3.0-only");
      expect(source).toMatch(/^\/\/ Adapted from shadcn\/ui's .+ \(MIT\), /u);
      expect(source).toContain(` apps/v4/registry/bases/base/ui/${file} (packages/ui/vendor/shadcn/SOURCE.md).`);
    }
  });
});

describe("the vendored shadcn files", () => {
  const table = rows(readFileSync(new URL("SOURCE.md", FOLDER), "utf8"));

  it("are the eight styles, shadcn's utilities and the licence", () => {
    expect(table.map((row) => row.file)).toEqual([
      "style-vega.css",
      "style-nova.css",
      "style-maia.css",
      "style-lyra.css",
      "style-mira.css",
      "style-luma.css",
      "style-sera.css",
      "style-rhea.css",
      "tailwind.css",
      "LICENSE",
    ]);
    expect(readdirSync(FOLDER).sort()).toEqual([...table.map((row) => row.file), "SOURCE.md"].sort());
  });

  it.each(table)("$file has the size and the SHA-256 of SOURCE.md", ({ file, bytes, sha256 }) => {
    const data = readFileSync(new URL(file, FOLDER));
    expect(data.length).toBe(bytes);
    expect(createHash("sha256").update(data).digest("hex")).toBe(sha256);
  });

  it("are under the MIT licence", () => {
    expect(readFileSync(new URL("LICENSE", FOLDER), "utf8")).toMatch(/^MIT License\n/u);
  });
});
