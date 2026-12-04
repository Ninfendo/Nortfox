// SPDX-License-Identifier: AGPL-3.0-only

// The fixture guard over a throwaway repository. The planted numbers come
// from Skatteverket's published test series: the committed list lets them
// through, and the tests that must find them give the guard an empty list.
// In 10 digits with "+", the same digits name a person a century earlier, who
// is not on the list, so those forms are built while the tests run, as the
// planted addresses are.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nameTable, pinLine, sfnt, windowsName } from "../testing/fonts.ts";
import { address, numberWith } from "../testing/personal-data.ts";
import { createTestRepo, type TestRepo } from "../testing/repo.ts";
import { main, processIo } from "./cli.ts";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const COMMITTED = readFileSync(new URL("./test-values.txt", import.meta.url), "utf8");
const THIRD_PARTY = readFileSync(new URL("./third-party.txt", import.meta.url), "utf8");

const SUMMARY_END =
  "The guard never shows what it found. Use a test value from scripts/fixtures/test-values.txt, or an address at example.com or under .test or .invalid.";

/** Each kind in each form, one per line, as the guard should find them without a list. */
const PLANTED: readonly (readonly [string, string])[] = [
  ["19900101-2385", "personal identity number (personnummer)"],
  ["199001012385", "personal identity number (personnummer)"],
  ["19900101+2385", "personal identity number (personnummer)"],
  ["900101-2385", "personal identity number (personnummer)"],
  [numberWith("900101", "+", "238"), "personal identity number (personnummer)"],
  ["9001012385", "personal identity number (personnummer)"],
  ["20260161-2381", "coordination number (samordningsnummer)"],
  ["202601612381", "coordination number (samordningsnummer)"],
  ["260161-2381", "coordination number (samordningsnummer)"],
  [numberWith("260161", "+", "238"), "coordination number (samordningsnummer)"],
  ["2601612381", "coordination number (samordningsnummer)"],
  ["556000-0167", "organisation number"],
  ["5560000167", "organisation number"],
  ["16556000-0167", "organisation number"],
  ["165560000167", "organisation number"],
  ["SE556000016701", "organisation number"],
  ["SE900101238501", "personal identity number (personnummer)"],
  [address("ann.berg", "zarquon.zz"), "e-mail address"],
  [`mailto:${address("Ann", "Zarquon.ZZ")}`, "e-mail address"],
  [`"${address("bo", "mail.zarquon.zz")}"`, "e-mail address"],
];

/**
 * Values that look like the kinds above but are not, so the guard lets them through without a list. A
 * number with a date that is not on the calendar is built with a right check digit, so only its date
 * lets it through.
 */
const NEAR_MISSES = [
  "19900101-2386",
  "900101-2380",
  numberWith("19901301", "-", "238"),
  numberWith("19900132", "-", "238"),
  numberWith("19900230", "-", "238"),
  numberWith("19000229", "-", "238"),
  numberWith("19900431", "-", "238"),
  numberWith("900631", "", "238"),
  numberWith("19900192", "-", "238"),
  "21900101-2385",
  "556000-0168",
  "SE556000016801",
  "456000-0167",
  "1620000123",
  "1767225600",
  "3d3c42e5aac5ba805825da76410c181273ba90b1",
  "@types/node",
  "typescript@7.0.2",
  "git@github.com:owner/repo.git",
  "https://user:token@registry.zarquon.zz/",
  "logo@2x.png",
];

/** The forms the committed list lets through. */
const ALLOWED = [
  "19900101-2385",
  "199001012385",
  "900101-2385",
  "9001012385",
  "SE900101238501",
  "20000101-2384",
  "20100101-2382",
  "20260161-2381",
  "260161-2381",
  "556000-0167",
  "5560000167",
  "16556000-0167",
  "165560000167",
  "SE556000016701",
  "599999-0129",
  "noreply@anthropic.com",
  address("ann", "example.com"),
  address("ann", "example.org"),
  address("ann", "example.net"),
  address("ann", "zarquon.example"),
  address("ann", "zarquon.test"),
  address("ann", "zarquon.invalid"),
  address("ann", "app.localhost"),
  address("1043590+zarquon", "users.noreply.github.com"),
];

const repos: TestRepo[] = [];

afterEach(() => {
  for (const repo of repos.splice(0)) {
    repo.remove();
  }
});

function repo(): TestRepo {
  const created = createTestRepo();
  repos.push(created);
  return created;
}

interface Run {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
}

function run(args: string[], cwd: string, testValues = "", thirdParty = ""): Run {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, {
    cwd,
    testValues: () => testValues,
    thirdParty: () => thirdParty,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, out, err };
}

/** No line of the output holds a planted value, in any of its forms, or a part of a planted address. */
function expectNoValue(lines: readonly string[]): void {
  const text = lines.join("\n").toLowerCase();
  for (const [value] of PLANTED) {
    expect(text).not.toContain(value.toLowerCase());
    const digits = value.replace(/\D/g, "");
    if (digits !== "") {
      expect(text).not.toContain(digits.slice(-10));
    }
  }
  expect(text).not.toMatch(/zarquon|ann\.berg|\d{4}/);
}

describe("--all", () => {
  it("finds each kind in each form, in contents and in a path, and never shows it", () => {
    const r = repo();
    r.write("docs/people.md", `${PLANTED.map(([value]) => `Value: ${value}`).join("\n")}\n`);
    r.write("docs/clean.md", "Nothing here.\n");
    r.write("fixtures/19900101-2385.json", "{}\n");
    r.commitAll("Start");

    const result = run(["--all"], r.dir);
    expect(result.code).toBe(1);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([
      ...PLANTED.map(([, kind], index) =>
        kind === "e-mail address"
          ? `fixtures: docs/people.md:${String(index + 1)} holds an e-mail address outside the reserved example domains.`
          : `fixtures: docs/people.md:${String(index + 1)} holds a real-looking ${kind}.`,
      ),
      "fixtures: tracked file 3 (git ls-files) (its path) holds a real-looking personal identity number (personnummer).",
      `fixtures: checked 3 files; ${String(PLANTED.length + 1)} to fix. ${SUMMARY_END}`,
    ]);
    expectNoValue(result.err);
  });

  it("finds a value used as a file or folder name, and never shows the path", () => {
    const r = repo();
    r.write("docs/clean.md", "Nothing here.\n");
    r.write(`fixtures/${address("ann.berg", "zarquon.zz")}.json`, "{}\n");
    r.write(`inbox/${address("ann.berg", "zarquon.zz")}/statement.csv`, "{}\n");
    r.write("kunder/900101-2385-faktura.csv", "20000101-2384\n");
    r.commitAll("Start");

    const result = run(["--all"], r.dir);
    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      "fixtures: tracked file 2 (git ls-files) (its path) holds an e-mail address outside the reserved example domains.",
      "fixtures: tracked file 3 (git ls-files) (its path) holds an e-mail address outside the reserved example domains.",
      "fixtures: tracked file 4 (git ls-files) (its path) holds a real-looking personal identity number (personnummer).",
      "fixtures: tracked file 4 (git ls-files):1 holds a real-looking personal identity number (personnummer).",
      `fixtures: checked 4 files; 4 to fix. ${SUMMARY_END}`,
    ]);
    expectNoValue(result.err);
  });

  it("lets through the near misses without a list, and the allowed forms with the committed list", () => {
    const r = repo();
    r.write("docs/near.md", `${NEAR_MISSES.join("\n")}\n`);
    r.write("docs/allowed.md", `${ALLOWED.join("\n")}\n`);
    r.commitAll("Start");
    r.git("rm", "--quiet", "--cached", "docs/allowed.md");
    expect(run(["--all"], r.dir)).toEqual({ code: 0, out: ["fixtures: checked 1 files. Nothing found."], err: [] });
    r.git("add", "docs/allowed.md");
    expect(run(["--all"], r.dir, COMMITTED)).toEqual({ code: 0, out: ["fixtures: checked 2 files. Nothing found."], err: [] });
  });

  it("reads tracked files as they are in the working tree, and no untracked file", () => {
    const r = repo();
    r.write("docs/a.md", "clean\n");
    r.commitAll("Start");
    r.write("docs/a.md", "19900101-2385\n");
    r.write("docs/untracked.md", "20000101-2384\n");
    expect(run(["--all"], r.dir).err).toEqual([
      "fixtures: docs/a.md:1 holds a real-looking personal identity number (personnummer).",
      `fixtures: checked 1 files; 1 to fix. ${SUMMARY_END}`,
    ]);
  });
});

describe("font files and third-party values", () => {
  const LIST = "scripts/names/font-files.txt";
  const OFL = "fonts/t/OFL.txt";
  const ann = address("ann.berg", "zarquon.zz");
  const font = sfnt([{ tag: "name", data: nameTable([windowsName(0, `Copyright 2026 (${ann})`)]) }]);

  it("reads a pinned font, lets through the third-party values listed for each file, and fails on a stale entry", () => {
    const r = repo();
    r.write(LIST, `${pinLine("fonts/t/T.ttf", font)}\n${pinLine("fonts/t/U.ttf", font, "awaited")}\n`);
    r.write("fonts/t/T.ttf", font);
    r.write("fonts/t/V.ttf", font);
    r.write(OFL, `Copyright 2026 Ann Berg (${ann})\n`);
    r.commitAll("Add a font");
    const listed = `fonts/t/T.ttf email ${ann}\n${OFL} email ${ann}\n`;
    expect(run(["--all"], r.dir, "", listed)).toEqual({
      code: 1,
      out: [],
      err: ["fixtures: fonts/t/V.ttf is a font file that scripts/names/font-files.txt does not pin by its path, size and SHA-256.", `fixtures: checked 4 files; 1 to fix. ${SUMMARY_END}`],
    });
    const result = run(["--all"], r.dir, "", `${listed}docs/gone.md email ${ann}\n`);
    expect(result.err).toContain("fixtures: scripts/fixtures/third-party.txt:3 lists a value that its file does not hold. Remove the line.");
    expect(run(["--all"], r.dir).err).toEqual([
      "fixtures: fonts/t/OFL.txt:1 holds an e-mail address outside the reserved example domains.",
      "fixtures: fonts/t/T.ttf (name record 1) holds an e-mail address outside the reserved example domains.",
      "fixtures: fonts/t/V.ttf is a font file that scripts/names/font-files.txt does not pin by its path, size and SHA-256.",
      `fixtures: checked 4 files; 3 to fix. ${SUMMARY_END}`,
    ]);
    expectNoValue(result.err);
  });

  it("fails on a present entry whose file is gone, and an awaited one whose file has come", () => {
    const r = repo();
    r.write(LIST, `${pinLine("fonts/gone.ttf", font)}\n${pinLine("fonts/came.ttf", font, "awaited")}\n`);
    r.write("fonts/came.ttf", font);
    r.commitAll("Start");
    expect(run(["--all"], r.dir, "", `fonts/came.ttf email ${ann}\n`).err).toEqual([
      "fixtures: scripts/names/font-files.txt:1 pins a font file as present that is not in the repository.",
      "fixtures: scripts/names/font-files.txt:2 marks a font file as awaited that is in the repository. Mark it present.",
      `fixtures: checked 2 files; 2 to fix. ${SUMMARY_END}`,
    ]);
  });

  it("fails on a third-party list that breaks its rules, and names only the lines", () => {
    const r = repo();
    r.commitAll("Start");
    expect(run(["--all"], r.dir, "", `${OFL} phone 0701234567\n`)).toEqual({
      code: 1,
      out: [],
      err: ['fixtures: scripts/fixtures/third-party.txt:1 is not "<path> email <address>".', "fixtures: fix the list of third-party values first."],
    });
  });

  it("fails on a pinned list that breaks its rules", () => {
    const r = repo();
    r.write(LIST, "broken\n");
    r.commitAll("Start");
    expect(run(["--all"], r.dir).err).toEqual([
      'fixtures: could not read what to check: scripts/names/font-files.txt:1 is not "<state> <path> <bytes> <sha256> <upstream commit> <source address>".',
    ]);
  });
});

describe("--staged", () => {
  it("reads the staged files as staged, and skips a staged deletion", () => {
    const r = repo();
    r.write("docs/a.md", "clean\n");
    r.write("docs/b.md", "clean\n");
    r.write("docs/c.md", "clean\n");
    r.commitAll("Start");

    // Staged with a value, then cleaned in the working tree only: the commit would hold the value.
    r.write("docs/a.md", "556000-0167\n");
    r.git("add", "docs/a.md");
    r.write("docs/a.md", "clean again\n");
    // Changed in the working tree only: not part of the commit.
    r.write("docs/b.md", "19900101-2385\n");
    r.git("rm", "--quiet", "docs/c.md");

    const result = run(["--staged"], r.dir);
    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      "fixtures: docs/a.md:1 holds a real-looking organisation number.",
      `fixtures: checked 1 files; 1 to fix. ${SUMMARY_END}`,
    ]);
  });

  it("names a staged file whose path holds a value by its place in the list", () => {
    const r = repo();
    r.commitAll("Start");
    r.write("docs/clean.md", "clean\n");
    r.write(`docs/${address("ann", "zarquon.zz")} notes.md`, "clean\n");
    r.git("add", "--all");
    const result = run(["--staged"], r.dir);
    expect(result.err).toEqual([
      "fixtures: staged file 1 (git diff --cached --name-only --no-renames) (its path) holds an e-mail address outside the reserved example domains.",
      `fixtures: checked 2 files; 1 to fix. ${SUMMARY_END}`,
    ]);
    expectNoValue(result.err);
  });

  it("passes when nothing is staged", () => {
    const r = repo();
    r.commitAll("Start");
    expect(run(["--staged"], r.dir)).toEqual({ code: 0, out: ["fixtures: checked 0 files. Nothing found."], err: [] });
  });
});

describe("the command line", () => {
  it.each([
    [[], "fixtures: Choose a mode."],
    [["--text"], "fixtures: Give one mode and nothing else."],
    [["--all", "--staged"], "fixtures: Give one mode and nothing else."],
  ])("refuses %j", (args, line) => {
    expect(run(args, ROOT)).toEqual({ code: 2, out: [], err: [line, "Usage: node scripts/fixtures/cli.ts --all | --staged"] });
  });

  it("fails on a list of test values that breaks its rules, and names only the lines", () => {
    const r = repo();
    r.commitAll("Start");
    const result = run(["--all"], r.dir, "phone 19900101-2385\npersonal-identity-number 19900101-2386\n");
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        'fixtures: scripts/fixtures/test-values.txt:1 is not "<kind> <value>", where the kind is one of personal-identity-number, coordination-number, organisation-number, email.',
        "fixtures: scripts/fixtures/test-values.txt:2: the value is not a personal identity number with a valid date and check digit, so the guard lets it through without an entry.",
        "fixtures: fix the list of test values first.",
      ],
    });
  });

  it("fails when it cannot read what to check", () => {
    const dir = mkdtempSync(join(tmpdir(), "nortfox-fixtures-"));
    try {
      const result = run(["--all"], dir);
      expect(result.code).toBe(1);
      expect(result.err).toEqual([expect.stringMatching(/^fixtures: could not read what to check: git /)]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const unreadable = main(["--all"], {
      cwd: ROOT,
      testValues: () => {
        throw new Error("no list");
      },
      thirdParty: () => "",
      out: () => undefined,
      err: (line) => {
        expect(line).toBe("fixtures: could not read what to check: no list");
      },
    });
    expect(unreadable).toBe(1);
  });

  it("gives the command line the committed list and the console", () => {
    const io = processIo(ROOT);
    expect(io.cwd).toBe(ROOT);
    expect(io.testValues()).toBe(COMMITTED);
    expect(io.thirdParty()).toBe(THIRD_PARTY);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      io.out("fixtures: out");
      io.err("fixtures: err");
      expect(log).toHaveBeenCalledWith("fixtures: out");
      expect(error).toHaveBeenCalledWith("fixtures: err");
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });

  it("runs from the command line with the committed list, and its output holds no value", () => {
    const r = repo();
    r.write("docs/a.md", `19900101-2385\n${address("ann", "zarquon.zz")}\n`);
    r.commitAll("Start");
    const found = spawnSync(process.execPath, [CLI, "--all"], { cwd: r.dir, encoding: "utf8" });
    expect(found.status).toBe(1);
    expect(found.stdout).toBe("");
    // Each value on the committed list of third-party values is in a file of
    // this repository, which the made-up repository does not hold, so each
    // of its lines is stale there.
    const listed = THIRD_PARTY.split("\n").flatMap((line, index) => (/^[^#\s]/.test(line) ? [index + 1] : []));
    expect(found.stderr.trimEnd().split(/\r?\n/)).toEqual([
      "fixtures: docs/a.md:2 holds an e-mail address outside the reserved example domains.",
      ...listed.map((line) => `fixtures: scripts/fixtures/third-party.txt:${String(line)} lists a value that its file does not hold. Remove the line.`),
      `fixtures: checked 1 files; ${String(1 + listed.length)} to fix. ${SUMMARY_END}`,
    ]);
    expectNoValue([found.stderr]);
  });
});

describe("the repository", () => {
  it("holds no real-looking value that is not a test value", () => {
    const result = run(["--all"], ROOT, COMMITTED, THIRD_PARTY);
    expect(result.err).toEqual([]);
    expect(result.code).toBe(0);
  });

  it("runs the guard in pnpm check, in CI's build job and in the pre-commit hook", () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(manifest.scripts["fixtures"]).toBe("node scripts/fixtures/cli.ts --all");
    expect(manifest.scripts["check"]?.split(" && ")).toContain("pnpm fixtures");

    const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8").replaceAll("\r\n", "\n");
    const build = /^ {2}build:\n((?: {4}.*\n|\n)*)/m.exec(ci)?.[1] ?? "";
    expect(build).toContain("      - name: No real-looking personal data\n        run: pnpm fixtures\n");

    const hook = readFileSync(join(ROOT, ".githooks/pre-commit"), "utf8");
    expect(hook).toMatch(/^node scripts\/fixtures\/cli\.ts --staged \|\| status=1$/m);
    expect(hook).toMatch(/^exit "\$status"$/m);
  });
});
