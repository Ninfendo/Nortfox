// SPDX-License-Identifier: AGPL-3.0-only

// Slice 2e's folder and the names check (issue #14, P15): the compatible
// API's folder is on the marker allowlist and holds its marker, and there the
// marker exempts only the name that the list marks. The rest of the
// repository stays clean: the marked name in the API's description, the
// client, packages/i18n, docs/system or a changeset fails the check. The
// fake words stand in for the list, which never appears in a test. A marker
// in any other folder is the names check's own case (cli.test.ts), so slice
// 4f's line can join the allowlist without a change here.

import { existsSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { createTestRepo, FAKE_WORDS, MARKED_LIST, type TestRepo } from "../testing/repo.ts";
import { main, type Io } from "./cli.ts";
import { ALLOWLIST_FILE, MARKER, parseAllowlist } from "./markers.ts";

/** The compatible API's folder (decision 12; issue #14, open point 1). */
const FOLDER = "apps/server/src/modules/compatible-api";

const ROOT = new URL("../../", import.meta.url);

/** The places outside the folder that must never name the marked name: the API's description, the client, the texts, the system docs and a changeset. */
const OUTSIDE = [
  "packages/client/openapi.json",
  "packages/client/src/generated.ts",
  "packages/i18n/src/sv.ts",
  "docs/system/compatible-api.md",
  ".changeset/compatible-surface.md",
] as const;

const repos: TestRepo[] = [];

afterEach(() => {
  for (const repo of repos.splice(0)) {
    repo.remove();
  }
});

async function runAll(dir: string): Promise<{ code: number; err: string[] }> {
  const err: string[] = [];
  const io: Io = {
    cwd: dir,
    env: { PROTECTED_NAMES: MARKED_LIST },
    stdin: () => "",
    out: () => undefined,
    err: (line) => err.push(line),
  };
  const code = await main(["--all", "--base", "HEAD"], io);
  return { code, err };
}

describe("the compatible API's folder", () => {
  it("is on the marker allowlist of this branch, which holds at most two folders", () => {
    const folders = parseAllowlist(readFileSync(new URL(ALLOWLIST_FILE, ROOT), "utf8"));
    expect(folders).toContain(FOLDER);
    expect(folders.length).toBeLessThanOrEqual(2);
  });

  it("holds its marker", () => {
    expect(existsSync(new URL(`${FOLDER}/${MARKER}`, ROOT))).toBe(true);
  });
});

describe("the marked word with the compatible folder's line and marker", () => {
  /** A repository with the folder's line, its marker, the marked word in a file of the folder, and `outside` files that hold it too. */
  function repoWith(outside: readonly string[], marked = true): TestRepo {
    const r = createTestRepo();
    repos.push(r);
    r.write(ALLOWLIST_FILE, `# The marker allowlist.\n${FOLDER}\n`);
    if (marked) {
      r.write(`${FOLDER}/${MARKER}`, "");
    }
    r.write(`${FOLDER}/README.md`, `A program that moves from ${FAKE_WORDS[0]} changes its addresses.\n`);
    for (const path of outside) {
      r.write(path, `The ${FAKE_WORDS[0]} surface.\n`);
    }
    r.commitAll("Add the compatible folder");
    return r;
  }

  it("passes in a file of the folder", async () => {
    const result = await runAll(repoWith([]).dir);
    expect(result).toEqual({ code: 0, err: [] });
  });

  it("fails in the folder's file once the folder holds no marker", async () => {
    const result = await runAll(repoWith([], false).dir);
    expect(result.code).toBe(1);
    expect(result.err[0]).toBe(`names: ${FOLDER}/README.md:1 holds a protected name.`);
  });

  it.each(OUTSIDE)("fails in %s, and passes the folder's own file", async (path) => {
    const result = await runAll(repoWith([path]).dir);
    expect(result.code).toBe(1);
    expect(result.err.filter((line) => line.endsWith("holds a protected name."))).toEqual([`names: ${path}:1 holds a protected name.`]);
  });
});
