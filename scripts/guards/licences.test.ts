// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gitText, nulList } from "../names/git.ts";
import { manifestProblems, spdxProblem, VENDORED, vendoredProblems } from "./licences.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

function read(path: string): string | undefined {
  try {
    return readFileSync(`${ROOT}/${path}`, "utf8");
  } catch {
    return undefined;
  }
}

const tracked = nulList(gitText(ROOT, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]));

describe("the repository", () => {
  it("names the right licence at the top of every source file", () => {
    const problems = tracked
      .map((path) => spdxProblem(path, read(path) ?? ""))
      .filter((problem) => problem !== undefined);
    expect(problems).toEqual([]);
  });

  it("has both licence files and the right licence in every package.json", () => {
    const manifests = tracked.filter((path) => path.endsWith("package.json"));
    expect(manifests.length).toBeGreaterThanOrEqual(5);
    expect(manifests).toContain("packages/i18n/package.json");
    expect(manifestProblems(read, manifests)).toEqual([]);
  });
});

describe("the licence guard", () => {
  it("fails a source file without an SPDX line", () => {
    expect(spdxProblem("apps/server/src/x.ts", "export const x = 1;\n")).toBe(
      'apps/server/src/x.ts has no SPDX-License-Identifier line at the top. Add "SPDX-License-Identifier: AGPL-3.0-only".',
    );
    expect(spdxProblem(".githooks/pre-push", "#!/usr/bin/env bash\n")).toContain("has no SPDX");
  });

  it("fails the wrong licence on either side of the line", () => {
    expect(spdxProblem("packages/client/src/x.ts", "// SPDX-License-Identifier: AGPL-3.0-only\n")).toBe(
      'packages/client/src/x.ts says "AGPL-3.0-only", but files there say exactly "SPDX-License-Identifier: MIT".',
    );
    expect(spdxProblem("apps/web/src/x.css", "/* SPDX-License-Identifier: MIT */\n")).toBe(
      'apps/web/src/x.css says "MIT", but files there say exactly "SPDX-License-Identifier: AGPL-3.0-only".',
    );
  });

  it.each([
    ["packages/client/src/x.ts", "// SPDX-License-Identifier: MIT AND AGPL-3.0-only", "MIT AND AGPL-3.0-only"],
    ["packages/client/src/x.ts", "// SPDX-License-Identifier: MIT OR AGPL-3.0-only", "MIT OR AGPL-3.0-only"],
    ["packages/client/src/x.ts", "// SPDX-License-Identifier: (MIT)", "(MIT)"],
    ["packages/client/src/x.ts", "/* SPDX-License-Identifier: MIT WITH LLVM-exception */", "MIT WITH LLVM-exception"],
    ["packages/client/src/x.ts", "// SPDX-License-Identifier: MIT-0", "MIT-0"],
    ["packages/client/src/x.ts", "// SPDX-License-Identifier:MIT", "MIT"],
    ["packages/client/src/x.ts", "// SPDX-License-Identifier:  MIT", "MIT"],
    ["packages/client/src/x.ts", "// SPDX-License-Identifier: MIT */ AGPL-3.0-only", "MIT */ AGPL-3.0-only"],
    ["apps/server/src/x.ts", "// SPDX-License-Identifier: AGPL-3.0-only OR MIT", "AGPL-3.0-only OR MIT"],
    ["apps/server/src/x.ts", "// SPDX-License-Identifier: AGPL-3.0-only AND MIT", "AGPL-3.0-only AND MIT"],
    ["apps/server/src/x.ts", "// SPDX-License-Identifier: AGPL-3.0-only WITH Classpath-exception-2.0", "AGPL-3.0-only WITH Classpath-exception-2.0"],
    ["apps/server/src/x.ts", "// SPDX-License-Identifier: (AGPL-3.0-only OR MIT)", "(AGPL-3.0-only OR MIT)"],
    ["apps/server/src/x.ts", "// SPDX-License-Identifier: AGPL-3.0-or-later", "AGPL-3.0-or-later"],
    ["apps/server/src/x.ts", "// SPDX-License-Identifier: AGPL-3.0-only+", "AGPL-3.0-only+"],
    ["apps/web/index.html", "<!-- SPDX-License-Identifier: AGPL-3.0-only OR MIT -->", "AGPL-3.0-only OR MIT"],
    ["apps/server/src/x.ts", "// SPDX-License-Identifier:", ""],
  ])("fails %s with %j", (path, line, said) => {
    const expected = path.startsWith("packages/client/") ? "MIT" : "AGPL-3.0-only";
    expect(spdxProblem(path, `${line}\n\nexport const x = 1;\n`)).toBe(
      `${path} says "${said}", but files there say exactly "SPDX-License-Identifier: ${expected}".`,
    );
  });

  it("fails a second SPDX line at the top, whatever it says", () => {
    expect(spdxProblem("packages/client/src/x.ts", "// SPDX-License-Identifier: MIT\n// SPDX-License-Identifier: AGPL-3.0-only\n")).toBe(
      'packages/client/src/x.ts has 2 SPDX-License-Identifier lines at the top. Keep one: "SPDX-License-Identifier: MIT".',
    );
    expect(spdxProblem("apps/server/src/x.ts", "// SPDX-License-Identifier: AGPL-3.0-only\n\n// SPDX-License-Identifier: AGPL-3.0-only\n")).toBe(
      'apps/server/src/x.ts has 2 SPDX-License-Identifier lines at the top. Keep one: "SPDX-License-Identifier: AGPL-3.0-only".',
    );
  });

  it.each(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "d.ts", "d.mts", "d.cts"])(
    "checks every .%s file",
    (extension) => {
      expect(spdxProblem(`apps/server/src/x.${extension}`, "export const x = 1;\n")).toContain("has no SPDX");
      expect(spdxProblem(`packages/client/src/x.${extension}`, "// SPDX-License-Identifier: AGPL-3.0-only\n")).toContain(
        'says "AGPL-3.0-only"',
      );
      expect(spdxProblem(`packages/client/src/x.${extension}`, "// SPDX-License-Identifier: MIT\n")).toBeUndefined();
    },
  );

  it("checks SQL files, .conf files and Dockerfiles too", () => {
    expect(spdxProblem("db/migrations/0002_x.sql", "CREATE TABLE ledger.x (id uuid);\n")).toBe(
      'db/migrations/0002_x.sql has no SPDX-License-Identifier line at the top. Add "SPDX-License-Identifier: AGPL-3.0-only".',
    );
    expect(spdxProblem("db/migrations/0002_x.sql", "-- SPDX-License-Identifier: MIT\n")).toContain('says "MIT"');
    expect(spdxProblem("deploy/postgres/pgbackrest.conf", "[global]\n")).toContain("has no SPDX");
    expect(spdxProblem("deploy/server/Dockerfile", "FROM node\n")).toContain("has no SPDX");
    expect(spdxProblem("Dockerfile", "FROM node\n")).toContain("has no SPDX");
    expect(spdxProblem("db/roles.sql", "-- SPDX-License-Identifier: AGPL-3.0-only\n\nDO $$ BEGIN END $$;\n")).toBeUndefined();
    expect(spdxProblem("deploy/postgres/pgbackrest.conf", "# SPDX-License-Identifier: AGPL-3.0-only\n[global]\n")).toBeUndefined();
    expect(spdxProblem("deploy/server/Dockerfile", "# SPDX-License-Identifier: AGPL-3.0-only\nFROM node\n")).toBeUndefined();
    expect(spdxProblem("deploy/server/NotADockerfile", "FROM node\n")).toBeUndefined();
  });

  it("passes the right line in each comment style and files that carry none", () => {
    expect(spdxProblem("packages/client/src/x.ts", "// SPDX-License-Identifier: MIT\n")).toBeUndefined();
    expect(spdxProblem("packages/client/src/x.ts", "// SPDX-License-Identifier: MIT\r\n")).toBeUndefined();
    expect(spdxProblem("apps/web/src/x.css", "/* SPDX-License-Identifier: AGPL-3.0-only */\n")).toBeUndefined();
    expect(spdxProblem("apps/web/index.html", "<!doctype html>\n<!-- SPDX-License-Identifier: AGPL-3.0-only -->\n")).toBeUndefined();
    expect(spdxProblem(".githooks/pre-push", "#!/usr/bin/env bash\n# SPDX-License-Identifier: AGPL-3.0-only\n")).toBeUndefined();
    expect(spdxProblem("README.md", "# NortFox\n")).toBeUndefined();
    expect(spdxProblem("pnpm-lock.yaml", "lockfileVersion: '9.0'\n")).toBeUndefined();
  });

  it("holds pnpm-workspace.yaml to the rule, and skips only the lockfile at the root, which pnpm writes", () => {
    expect(spdxProblem("pnpm-workspace.yaml", "packages:\n  - apps/*\n")).toBe(
      'pnpm-workspace.yaml has no SPDX-License-Identifier line at the top. Add "SPDX-License-Identifier: AGPL-3.0-only".',
    );
    expect(spdxProblem("pnpm-workspace.yaml", "# SPDX-License-Identifier: MIT\n")).toContain('says "MIT"');
    expect(spdxProblem("pnpm-workspace.yaml", "# SPDX-License-Identifier: AGPL-3.0-only\n\npackages:\n")).toBeUndefined();
    expect(spdxProblem("pnpm-lock.yaml", "lockfileVersion: '9.0'\n")).toBeUndefined();
    expect(spdxProblem("apps/web/pnpm-lock.yaml", "lockfileVersion: '9.0'\n")).toContain("has no SPDX");
  });

  it("fails a missing licence file and a wrong package licence", () => {
    const files: Record<string, string> = {
      LICENSE: "MIT License",
      "packages/client/package.json": '{"license":"AGPL-3.0-only"}',
      "apps/web/package.json": "{}",
    };
    expect(manifestProblems((path) => files[path], ["packages/client/package.json", "apps/web/package.json", "x/package.json"])).toEqual([
      "packages/client/LICENSE is missing.",
      "LICENSE is not the GNU Affero General Public License.",
      "packages/client/LICENSE is not the MIT licence.",
      'packages/client/LICENSE must name the holder in one line: "Copyright (C) 2026 The NortFox authors".',
      'packages/client/package.json must say "license": "MIT".',
      'apps/web/package.json must say "license": "AGPL-3.0-only".',
      'x/package.json must say "license": "AGPL-3.0-only".',
    ]);
  });

  it.each([
    ["another holder", "MIT License\n\nCopyright (C) 2026 Example Holder\n"],
    ["a second holder", "MIT License\n\nCopyright (C) 2026 The NortFox authors\r\nCopyright (C) 2026 Example Holder\n"],
    ["no holder", "MIT License\n"],
  ])("fails an MIT licence with %s", (_case, mit) => {
    const files: Record<string, string> = { LICENSE: "GNU AFFERO GENERAL PUBLIC LICENSE", "packages/client/LICENSE": mit };
    expect(manifestProblems((path) => files[path], [])).toEqual([
      'packages/client/LICENSE must name the holder in one line: "Copyright (C) 2026 The NortFox authors".',
    ]);
  });
});

describe("the vendored files (D25)", () => {
  const SOURCE = "packages/ui/vendor/shadcn/SOURCE.md";
  const NOVA = "packages/ui/vendor/shadcn/style-nova.css";

  it("are the files of SOURCE.md's table, each pinned by its SHA-256, under a LICENSE", () => {
    const table = [...(read(SOURCE) ?? "").matchAll(/^\| `([^`]+\.css)` \| `[^`]+` \| \d+ \| `([0-9a-f]{64})` \|$/gm)].map(
      ([, file, sha256]) => [`packages/ui/vendor/shadcn/${file ?? ""}`, sha256],
    );
    expect(table).toHaveLength(9);
    expect([...VENDORED]).toEqual(table);
    expect(vendoredProblems((path) => read(path) !== undefined)).toEqual([]);
  });

  it("lets a vendored file through without an SPDX line, as its source wrote it", () => {
    expect(spdxProblem(NOVA, read(NOVA) ?? "")).toBeUndefined();
  });

  it("fails a vendored file that changed, also by an SPDX line of ours", () => {
    const why = `${NOVA} is a vendored file, pinned by its SHA-256 in scripts/guards/licences.ts, and it has changed. A vendored file stays as its source wrote it, under its own licence.`;
    expect(spdxProblem(NOVA, `${read(NOVA) ?? ""} `)).toBe(why);
    expect(spdxProblem(NOVA, `/* SPDX-License-Identifier: AGPL-3.0-only */\n${read(NOVA) ?? ""}`)).toBe(why);
  });

  it("holds a file off the list to the AGPL line, beside the vendored ones too", () => {
    expect(spdxProblem("packages/ui/vendor/shadcn/style-kilvant.css", ".x { color: red; }\n")).toBe(
      'packages/ui/vendor/shadcn/style-kilvant.css has no SPDX-License-Identifier line at the top. Add "SPDX-License-Identifier: AGPL-3.0-only".',
    );
  });

  it("fails a listed file that is missing, and one with no LICENSE beside it", () => {
    const missing = (gone: string) => (path: string) => path !== gone;
    expect(vendoredProblems(missing(NOVA))).toEqual([`${NOVA} is on the list of vendored files, but it is missing.`]);
    expect(vendoredProblems(missing("packages/ui/vendor/shadcn/LICENSE"))).toEqual(
      [...VENDORED.keys()].map((path) => `${path} is vendored, but packages/ui/vendor/shadcn holds no LICENSE for it.`),
    );
  });
});
