// SPDX-License-Identifier: AGPL-3.0-only

import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { startFakeGitHub, type FakeAnswer, type FakeGitHub, type Routes } from "../testing/fake-github.ts";
import { nameTable, pinLine, sfnt, windowsName } from "../testing/fonts.ts";
import { createTestRepo, FAKE_LIST, FAKE_WORDS, MARKED_LIST, type TestRepo } from "../testing/repo.ts";
import { DEPENDABOT, DEPENDABOT_RUN, main, WAITING, type Io } from "./cli.ts";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const base64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");
/**
 * A path with a byte that is not UTF-8. Read as Latin-1, 0xF3 is "ó", so the
 * path spells a made-up word there, and Git for Windows writes it so on disk.
 * Read as UTF-8 it does not.
 */
const LATIN1_PATH = Buffer.from("docs/zarqu\xF3n.md", "latin1");
/** The same, as the folder of a marker. */
const LATIN1_MARKER = Buffer.from("adapters/zarqu\xF3n/.protected-name-ok", "latin1");

const MISSING =
  "names: the protected names list is missing. CI reads it from the PROTECTED_NAMES secret, and the check never passes without it.";

/** Neither the path nor any part of the word that it spells is in the output. */
function expectNoPath(lines: readonly string[]): void {
  expect(lines.join("\n")).not.toMatch(/zarqu|�/i);
}

/** Every planted form of the fake words, one file each. */
const PLANTED: Readonly<Record<string, string>> = {
  "case.md": "Read the ZarQuon notes.\n",
  "confusable.md": "fine\nzаrquоn\n",
  "leet.md": "z4rqu0n\n",
  "spaced.md": "z a r q u o n\n",
  "base64.txt": `${base64("about blirvex")}\n`,
  "entities.html": "<p>&#122;arquon</p>\n",
};

const repos: TestRepo[] = [];
const servers: FakeGitHub[] = [];

afterEach(async () => {
  for (const repo of repos.splice(0)) {
    repo.remove();
  }
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

function repo(): TestRepo {
  const created = createTestRepo();
  repos.push(created);
  return created;
}

async function run(
  args: string[],
  options: { cwd: string; env?: Record<string, string | undefined>; stdin?: string },
): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    cwd: options.cwd,
    env: options.env ?? { PROTECTED_NAMES: FAKE_LIST },
    stdin: () => options.stdin ?? "",
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  };
  const code = await main(args, io);
  return { code, out, err };
}

function expectNoWord(lines: readonly string[]): void {
  const text = lines.join("\n").toLowerCase();
  for (const word of FAKE_WORDS) {
    expect(text).not.toContain(word);
  }
  for (const planted of Object.values(PLANTED)) {
    expect(text).not.toContain(planted.trim().toLowerCase());
  }
}

describe("--all", () => {
  it("finds a planted word in each form, in contents and in a path, and the last commit", async () => {
    const r = repo();
    for (const [path, text] of Object.entries(PLANTED)) {
      r.write(`docs/${path}`, text);
    }
    r.write("docs/clean.md", "Nothing here.\n");
    r.write("notes/zarquon-plan.md", "Nothing here either.\n");
    r.commitAll("Add the b1irvex notes");

    const result = await run(["--all"], { cwd: r.dir });
    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      "names: docs/base64.txt:1 holds a protected name.",
      "names: docs/case.md:1 holds a protected name.",
      "names: docs/confusable.md:2 holds a protected name.",
      "names: docs/entities.html:1 holds a protected name.",
      "names: docs/leet.md:1 holds a protected name.",
      "names: docs/spaced.md:1 holds a protected name.",
      "names: tracked file 8 (git ls-files) (its path) holds a protected name.",
      expect.stringMatching(/^names: commit [0-9a-f]{7} holds a protected name\.$/),
      "names: checked 8 files and 3 texts; 8 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
    expectNoWord([...result.out, ...result.err]);
  });

  it("checks who wrote and who committed the last commit", async () => {
    const r = repo();
    r.write("README.md", "An accounting system.\n");
    r.git("add", "--all");
    r.git("-c", "user.name=Ann Blirvex", "commit", "--quiet", "-m", "Start");
    const result = await run(["--all"], { cwd: r.dir });
    expect(result.code).toBe(1);
    expect(result.err.slice(0, 2)).toEqual([
      expect.stringMatching(/^names: commit [0-9a-f]{7} author holds a protected name\.$/),
      expect.stringMatching(/^names: commit [0-9a-f]{7} committer holds a protected name\.$/),
    ]);
    expectNoWord([...result.out, ...result.err]);
  });

  it("passes a clean repository", async () => {
    const r = repo();
    r.write("README.md", "An accounting system.\n");
    r.commitAll("Start");
    const result = await run(["--all"], { cwd: r.dir });
    expect(result).toEqual({ code: 0, out: ["names: checked 1 files and 3 texts. Nothing found."], err: [] });
  });

  it("refuses a binary file", async () => {
    const r = repo();
    r.write("logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    r.commitAll("Add a logo");
    const result = await run(["--all"], { cwd: r.dir });
    expect(result.code).toBe(1);
    expect(result.err[0]).toBe("names: logo.png is a binary file of a type the names check cannot read yet.");
  });

  it("skips the contents of a tracked file that is gone from the working tree", async () => {
    const r = repo();
    r.write("gone.md", "zarquon\n");
    r.commitAll("Add");
    rmSync(join(r.dir, "gone.md"));
    const result = await run(["--all"], { cwd: r.dir });
    expect(result.code).toBe(0);
  });

  it("reads a folder in the index, such as a submodule, by its path only", async () => {
    const r = repo();
    r.write("sub/zarquon.md", "fine\n");
    r.write("a.md", "fine\n");
    r.git("add", "a.md");
    r.git("update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},sub`);
    r.git("commit", "--quiet", "-m", "Add a submodule");
    const result = await run(["--all"], { cwd: r.dir });
    expect(result.code).toBe(0);
  });

  it("reads a path that is not UTF-8 every way, finds the file where git wrote it, and names it only by its alias", async () => {
    const r = repo();
    r.write("a.md", "fine\n");
    r.git("add", "a.md");
    r.stageBytes(LATIN1_PATH, "fine\nblirvex\n");
    r.git("commit", "--quiet", "-m", "Start");
    // git writes the file under the name it gives the path on this system.
    r.git("checkout-index", "--all", "--force");
    const result = await run(["--all"], { cwd: r.dir });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        "names: tracked file 2 (git ls-files) (its path) holds a protected name.",
        "names: tracked file 2 (git ls-files):2 holds a protected name.",
        "names: checked 2 files and 3 texts; 2 to fix. The check never shows what it found. Reword the text at each place.",
      ],
    });
    expectNoPath(result.err);
    expectNoWord(result.err);
  });

  it("fails on a tracked path that is not UTF-8 when it cannot find the file in the working tree", async () => {
    const r = repo();
    r.stageBytes(Buffer.from("docs/b\xF3k.md", "latin1"), "fine\n");
    r.git("commit", "--quiet", "-m", "Start");
    const result = await run(["--all"], { cwd: r.dir });
    expect(result.code).toBe(1);
    expect(result.err[0]).toBe("names: docs/b�k.md has contents the names check cannot get, such as a submodule.");
  });
});

describe("the marker", () => {
  function adapterRepo(): TestRepo {
    const r = repo();
    r.write("adapters/a1/.protected-name-ok", "");
    r.write("adapters/a1/notes.md", "This adapter reads from zarquon.\n");
    r.write(".github/protected-name-allowlist.txt", "# The marker allowlist\n");
    r.commitAll("Start");
    return r;
  }

  it("outside the allowlist, fails the check and silences nothing", async () => {
    const r = adapterRepo();
    const result = await run(["--all", "--base", "HEAD"], { cwd: r.dir });
    expect(result.code).toBe(1);
    expect(result.err).toContain(
      "names: adapters/a1/.protected-name-ok is a .protected-name-ok marker outside the marker allowlist.",
    );
    expect(result.err).toContain("names: adapters/a1/notes.md:1 holds a protected name.");
  });

  it("counts the allowlist of the base branch, not of the working tree", async () => {
    const r = adapterRepo();
    r.write(".github/protected-name-allowlist.txt", "adapters/a1\n");
    r.commitAll("Allowlist the adapter on this branch");
    const result = await run(["--all", "--base", "HEAD~1"], { cwd: r.dir });
    expect(result.code).toBe(1);
    expect(result.err).toContain("names: adapters/a1/notes.md:1 holds a protected name.");
  });

  it("in an allowlisted folder on the base branch, lets the folder name the marked word, and nothing when no word is marked", async () => {
    const r = adapterRepo();
    r.write(".github/protected-name-allowlist.txt", "adapters/a1\n");
    r.commitAll("Allowlist the adapter");
    const marked = await run(["--all", "--base", "HEAD"], { cwd: r.dir, env: { PROTECTED_NAMES: MARKED_LIST } });
    expect(marked).toMatchObject({ code: 0, err: [] });
    const unmarked = await run(["--all", "--base", "HEAD"], { cwd: r.dir });
    expect(unmarked.code).toBe(1);
    expect(unmarked.err).toEqual([
      "names: adapters/a1/notes.md:1 holds a protected name.",
      "names: checked 3 files and 3 texts; 1 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
  });

  it("treats a base that does not exist as an empty allowlist", async () => {
    const r = adapterRepo();
    const result = await run(["--all"], { cwd: r.dir });
    expect(result.code).toBe(1);
    expect(result.err[0]).toContain("outside the marker allowlist");
  });
});

describe("the marked word", () => {
  const FONT_LIST = "scripts/names/font-files.txt";
  const font = (text: string): Uint8Array => sfnt([{ tag: "name", data: nameTable([windowsName(1, text)]) }]);
  const done = (files: number, texts: number, found: number): string =>
    `names: checked ${String(files)} files and ${String(texts)} texts; ${String(found)} to fix. The check never shows what it found. Reword the text at each place.`;
  const unpinned = (path: string): string =>
    `names: ${path} is a font file that scripts/names/font-files.txt does not pin by its path, size and SHA-256. The list is read from main, so a new font file needs a PR to the list first.`;
  const lastCommit: unknown = expect.stringMatching(/^names: commit [0-9a-f]{7} holds a protected name\.$/);

  /** How --all names a tracked file whose path holds a name. */
  const alias = (r: TestRepo, path: string): string =>
    `tracked file ${String(r.git("ls-files").trimEnd().split("\n").indexOf(path) + 1)} (git ls-files)`;

  /**
   * Two allowlisted folders with their markers, a file of each kind inside
   * them, one outside, and the marked word in the last commit's message.
   */
  function honouredRepo(): TestRepo {
    const r = repo();
    const pinned = { "adapters/a1/a.ttf": font("Zarquon Sans"), "adapters/a1/b.ttf": font("Blirvex Sans") };
    r.write(".github/protected-name-allowlist.txt", "adapters/a1\nadapters/xbli\n");
    r.write(FONT_LIST, `${Object.entries(pinned).map(([path, bytes]) => pinLine(path, bytes)).join("\n")}\n`);
    for (const [path, bytes] of Object.entries(pinned)) {
      r.write(path, bytes);
    }
    r.write("adapters/a1/c.ttf", font("Testsans"));
    r.write("adapters/a1/.protected-name-ok", "");
    r.write("adapters/xbli/.protected-name-ok", "");
    r.write("adapters/a1/notes.md", "This adapter reads from Zarquon.\n");
    r.write("adapters/a1/zarquon-client.md", "fine\n");
    r.write("adapters/a1/zarquon/notes.md", "fine\n");
    r.write("adapters/a1/other.md", "fine\nand blirvex\n");
    r.write("adapters/a1/blirvex.md", "fine\n");
    r.write("adapters/a1/blirvex/notes.md", "fine\n");
    r.write("adapters/a1/zarquon.md", "fine\nblirvex\n");
    r.write("adapters/xbli/rvex.md", "fine\n");
    r.write("adapters/a1/logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    r.write("adapters/a1/big.md", "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 12345\n");
    r.write("docs/a.md", "Outside: zarquon\n");
    r.commitAll("Add the zarquon adapter");
    return r;
  }

  it("--all: in an honoured folder, passes only the marked word, and refuses the other in contents, file and folder names, and the marked one outside", async () => {
    const r = honouredRepo();
    const result = await run(["--all", "--base", "HEAD"], { cwd: r.dir, env: { PROTECTED_NAMES: MARKED_LIST } });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        "names: adapters/a1/b.ttf (name record 1) holds a protected name.",
        "names: adapters/a1/big.md uses Git LFS, whose files the names check cannot read.",
        `names: ${alias(r, "adapters/a1/blirvex.md")} (its path) holds a protected name.`,
        `names: ${alias(r, "adapters/a1/blirvex/notes.md")} (its path) holds a protected name.`,
        unpinned("adapters/a1/c.ttf"),
        "names: adapters/a1/logo.png is a binary file of a type the names check cannot read yet.",
        "names: adapters/a1/other.md:2 holds a protected name.",
        // Its name holds the marked word, so it is named by its alias, though only its contents fail.
        `names: ${alias(r, "adapters/a1/zarquon.md")}:2 holds a protected name.`,
        // The other word starts in the folder's last segment and ends in the file's name.
        `names: ${alias(r, "adapters/xbli/rvex.md")} (its path) holds a protected name.`,
        "names: docs/a.md:1 holds a protected name.",
        lastCommit,
        done(18, 3, 11),
      ],
    });
    expectNoWord(result.err);
    expectNoPath(result.err);
  });

  it("--all: with no word marked, exempts nothing inside the honoured folder either", async () => {
    const r = honouredRepo();
    const result = await run(["--all", "--base", "HEAD"], { cwd: r.dir, env: { PROTECTED_NAMES: FAKE_LIST } });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        "names: adapters/a1/a.ttf (name record 1) holds a protected name.",
        "names: adapters/a1/b.ttf (name record 1) holds a protected name.",
        "names: adapters/a1/big.md uses Git LFS, whose files the names check cannot read.",
        `names: ${alias(r, "adapters/a1/blirvex.md")} (its path) holds a protected name.`,
        `names: ${alias(r, "adapters/a1/blirvex/notes.md")} (its path) holds a protected name.`,
        unpinned("adapters/a1/c.ttf"),
        "names: adapters/a1/logo.png is a binary file of a type the names check cannot read yet.",
        "names: adapters/a1/notes.md:1 holds a protected name.",
        "names: adapters/a1/other.md:2 holds a protected name.",
        `names: ${alias(r, "adapters/a1/zarquon-client.md")} (its path) holds a protected name.`,
        `names: ${alias(r, "adapters/a1/zarquon.md")} (its path) holds a protected name.`,
        `names: ${alias(r, "adapters/a1/zarquon.md")}:2 holds a protected name.`,
        `names: ${alias(r, "adapters/a1/zarquon/notes.md")} (its path) holds a protected name.`,
        `names: ${alias(r, "adapters/xbli/rvex.md")} (its path) holds a protected name.`,
        "names: docs/a.md:1 holds a protected name.",
        lastCommit,
        done(18, 3, 16),
      ],
    });
    expectNoWord(result.err);
    expectNoPath(result.err);
  });

  it("--all: refuses the marked word in the honoured folder's own name", async () => {
    const r = repo();
    r.write(".github/protected-name-allowlist.txt", "adapters/zarquon\n");
    r.write("adapters/zarquon/.protected-name-ok", "");
    r.write("adapters/zarquon/notes.md", "fine\n");
    r.commitAll("Start");
    const result = await run(["--all", "--base", "HEAD"], { cwd: r.dir, env: { PROTECTED_NAMES: MARKED_LIST } });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        // The allowlist names the folder outside it.
        "names: .github/protected-name-allowlist.txt:1 holds a protected name.",
        `names: ${alias(r, "adapters/zarquon/.protected-name-ok")} (its path) holds a protected name.`,
        `names: ${alias(r, "adapters/zarquon/notes.md")} (its path) holds a protected name.`,
        done(3, 3, 3),
      ],
    });
    expectNoWord(result.err);
  });

  it("--all: names a refused marker whose path holds the marked word by its alias, also below an honoured folder", async () => {
    const r = repo();
    r.write(".github/protected-name-allowlist.txt", "adapters/a1\n");
    r.write("adapters/a1/.protected-name-ok", "");
    r.write("adapters/a1/zarquon/.protected-name-ok", "");
    r.write("notes/zarquon/.protected-name-ok", "");
    r.commitAll("Start");
    const result = await run(["--all", "--base", "HEAD"], { cwd: r.dir, env: { PROTECTED_NAMES: MARKED_LIST } });
    const outside = alias(r, "notes/zarquon/.protected-name-ok");
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        `names: ${alias(r, "adapters/a1/zarquon/.protected-name-ok")} is a .protected-name-ok marker outside the marker allowlist.`,
        `names: ${outside} is a .protected-name-ok marker outside the marker allowlist.`,
        `names: ${outside} (its path) holds a protected name.`,
        done(4, 3, 3),
      ],
    });
    expectNoWord(result.err);
    expectNoPath(result.err);
  });

  it("--staged: passes the marked word in a staged file of an honoured folder, and refuses it outside and in the branch name", async () => {
    const r = repo();
    r.write(".github/protected-name-allowlist.txt", "adapters/a1\n");
    r.write("adapters/a1/.protected-name-ok", "");
    r.commitAll("Start");
    r.git("checkout", "--quiet", "-b", "feature/zarquon");
    r.write("adapters/a1/notes.md", "Reads from zarquon.\n");
    r.write("docs/a.md", "zarquon\n");
    r.git("add", "--all");
    const result = await run(["--staged", "--base", "HEAD"], { cwd: r.dir, env: { PROTECTED_NAMES: MARKED_LIST } });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: ["names: docs/a.md:1 holds a protected name.", "names: branch name holds a protected name.", done(2, 3, 2)],
    });
  });

  it("--text: refuses the marked word", async () => {
    const result = await run(["--text", "--label", "commit message"], {
      cwd: repo().dir,
      env: { PROTECTED_NAMES: MARKED_LIST },
      stdin: "Add the adapter\n\nIt reads from Zarquon.\n",
    });
    expect(result).toEqual({ code: 1, out: [], err: ["names: commit message line 3 holds a protected name.", done(0, 1, 1)] });
  });

  it("never says which word was exempt: a line in the folder that holds both is reported the same whichever is marked", async () => {
    const r = repo();
    r.write(".github/protected-name-allowlist.txt", "adapters/a1\n");
    r.write("adapters/a1/.protected-name-ok", "");
    r.write("adapters/a1/both.md", "fine\nzarquon and blirvex\n");
    r.commitAll("Start");
    for (const list of [MARKED_LIST, `${FAKE_WORDS[0]}\n+${FAKE_WORDS[1]}`, FAKE_LIST]) {
      const result = await run(["--all", "--base", "HEAD"], { cwd: r.dir, env: { PROTECTED_NAMES: list } });
      expect(result).toEqual({
        code: 1,
        out: [],
        err: ["names: adapters/a1/both.md:2 holds a protected name.", done(3, 3, 1)],
      });
      expectNoWord(result.err);
      expect(result.err.join("\n")).not.toMatch(/exempt|marked|\+/i);
    }
  });
});

describe("the pinned font files", () => {
  const LIST = "scripts/names/font-files.txt";
  const font = sfnt([{ tag: "name", data: nameTable([windowsName(1, "Testsans")]) }]);
  const named = sfnt([{ tag: "name", data: nameTable([windowsName(0, "(c) the Zarquon project")]) }]);

  it("reads a font file that the list pins, and refuses one it does not", async () => {
    const r = repo();
    r.write(LIST, `# The pinned font files\n${pinLine("fonts/a.ttf", font)}\n${pinLine("fonts/b.ttf", named)}\n`);
    r.write("fonts/a.ttf", font);
    r.write("fonts/b.ttf", named);
    r.write("fonts/c.ttf", font);
    r.commitAll("Add the fonts");
    const result = await run(["--all"], { cwd: r.dir });
    expect(result.err).toEqual([
      "names: fonts/b.ttf (name record 1) holds a protected name.",
      "names: fonts/c.ttf is a font file that scripts/names/font-files.txt does not pin by its path, size and SHA-256. The list is read from main, so a new font file needs a PR to the list first.",
      "names: checked 4 files and 3 texts; 2 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
    expectNoWord(result.err);
  });

  it("passes an awaited entry whose file is not there yet, and a present one whose file is", async () => {
    const r = repo();
    r.write(LIST, `${pinLine("fonts/a.ttf", font)}\n${pinLine("fonts/later.ttf", font, "awaited")}\n`);
    r.write("fonts/a.ttf", font);
    r.commitAll("Add a font");
    expect(await run(["--all"], { cwd: r.dir })).toMatchObject({ code: 0, err: [] });
  });

  it("fails on a present entry whose file is gone, and on an awaited entry whose file has come, so the list never goes stale", async () => {
    const r = repo();
    r.write(LIST, `${pinLine("fonts/gone.ttf", font)}\n${pinLine("fonts/came.ttf", font, "awaited")}\n`);
    r.write("fonts/came.ttf", font);
    r.commitAll("Change the fonts");
    const result = await run(["--all"], { cwd: r.dir });
    expect(result.err).toEqual([
      "names: scripts/names/font-files.txt:1 pins a font file as present that is not in the repository.",
      "names: scripts/names/font-files.txt:2 marks a font file as awaited that is in the repository. Mark it present.",
      "names: checked 2 files and 3 texts; 2 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
  });

  it("checks only the staged files against the list, and not whether the list is stale", async () => {
    const r = repo();
    r.write(LIST, `${pinLine("fonts/gone.ttf", font)}\n`);
    r.write("README.md", "Fonts.\n");
    r.commitAll("Start");
    r.write("fonts/c.ttf", font);
    r.git("add", "fonts/c.ttf");
    const result = await run(["--staged"], { cwd: r.dir });
    expect(result.err[0]).toBe(
      "names: fonts/c.ttf is a font file that scripts/names/font-files.txt does not pin by its path, size and SHA-256. The list is read from main, so a new font file needs a PR to the list first.",
    );
    expect(result.err).toHaveLength(2);
  });

  it("fails on a list with problems, and names only the lines", async () => {
    const r = repo();
    r.write(LIST, `${pinLine("fonts/a.ttf", font)}
broken line
`);
    r.commitAll("Start");
    const result = await run(["--all"], { cwd: r.dir });
    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      'names: could not read what to check: scripts/names/font-files.txt:2 is not "<state> <path> <bytes> <sha256> <upstream commit> <source address>".',
    ]);
  });
});

describe("--staged", () => {
  it("checks the staged contents and the branch name", async () => {
    const r = repo();
    r.write("a.md", "fine\n");
    r.commitAll("Start");
    r.git("checkout", "--quiet", "-b", "feature/zarquon");
    r.write("a.md", "fine\nblirvex\n");
    r.write("b.md", "fine\n");
    r.git("add", "a.md");
    r.write("a.md", "fine\n");

    const result = await run(["--staged"], { cwd: r.dir });
    expect(result.err).toEqual([
      "names: a.md:2 holds a protected name.",
      "names: branch name holds a protected name.",
      "names: checked 1 files and 3 texts; 2 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
    expect(result.code).toBe(1);
  });

  it("checks the name and e-mail address the next commit will carry", async () => {
    const r = repo();
    r.write("a.md", "fine\n");
    r.commitAll("Start");
    r.git("config", "user.email", "ann@zarquon.example");
    r.write("a.md", "still fine\n");
    r.git("add", "a.md");
    const result = await run(["--staged"], { cwd: r.dir });
    expect(result.err).toEqual([
      "names: author (git var GIT_AUTHOR_IDENT) holds a protected name.",
      "names: committer (git var GIT_COMMITTER_IDENT) holds a protected name.",
      "names: checked 1 files and 3 texts; 2 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
  });

  it("works on a detached head, without a branch name", async () => {
    const r = repo();
    r.write("a.md", "fine\n");
    r.commitAll("Start");
    r.git("checkout", "--quiet", "--detach");
    const result = await run(["--staged"], { cwd: r.dir });
    expect(result).toEqual({ code: 0, out: ["names: checked 0 files and 2 texts. Nothing found."], err: [] });
  });

  it("reads a staged path that is not UTF-8 every way, by the object the index holds, and names it only by its alias", async () => {
    const r = repo();
    r.write("a.md", "fine\n");
    r.commitAll("Start");
    r.git("rm", "--quiet", "--cached", "a.md");
    r.stageBytes(LATIN1_PATH, "fine\nblirvex\n");
    const result = await run(["--staged"], { cwd: r.dir });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        "names: staged file 2 (git diff --cached --name-only --no-renames) (its path) holds a protected name.",
        "names: staged file 2 (git diff --cached --name-only --no-renames):2 holds a protected name.",
        "names: checked 1 files and 3 texts; 2 to fix. The check never shows what it found. Reword the text at each place.",
      ],
    });
    // The alias counts the files as that command lists them, the deleted one too.
    expect(r.git("diff", "--cached", "--name-only", "--no-renames", "-z").split("\0")[0]).toBe("a.md");
    expectNoPath(result.err);
    expectNoWord(result.err);
  });

  it("refuses a staged submodule, whose contents it cannot get", async () => {
    const r = repo();
    r.git("update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},vendor/sub`);
    const result = await run(["--staged"], { cwd: r.dir });
    expect(result.code).toBe(1);
    expect(result.err[0]).toBe("names: vendor/sub has contents the names check cannot get, such as a submodule.");
  });

  it("skips a file that is not merged yet, which git does not commit", async () => {
    const r = repo();
    r.write("a.md", "one\n");
    r.commitAll("Start");
    r.git("checkout", "--quiet", "-b", "other");
    r.write("a.md", "two\n");
    r.commitAll("Two");
    r.git("checkout", "--quiet", "main");
    r.write("a.md", "three\n");
    r.commitAll("Three");
    expect(() => r.git("merge", "--quiet", "other")).toThrow();
    const result = await run(["--staged"], { cwd: r.dir });
    expect(result).toEqual({ code: 0, out: ["names: checked 0 files and 3 texts. Nothing found."], err: [] });
  });
});

describe("--text", () => {
  it("checks standard input under its label", async () => {
    const r = repo();
    const result = await run(["--text", "--label", "commit message"], {
      cwd: r.dir,
      stdin: "Add the ledger\n\nIt reads from Z4RQU0N.\n",
    });
    expect(result.code).toBe(1);
    expect(result.err[0]).toBe("names: commit message line 3 holds a protected name.");
  });

  it("passes clean text", async () => {
    const r = repo();
    const result = await run(["--text"], { cwd: r.dir, stdin: "Add the ledger" });
    expect(result.code).toBe(0);
  });
});

describe("the word list", () => {
  it("is required in CI", async () => {
    const r = repo();
    const result = await run(["--text"], { cwd: r.dir, env: { GITHUB_ACTIONS: "true", PROTECTED_NAMES: "" } });
    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      "names: the protected names list is missing. CI reads it from the PROTECTED_NAMES secret, and the check never passes without it.",
    ]);
  });

  it("is optional on a laptop, with a one-line note", async () => {
    const r = repo();
    const result = await run(["--all"], {
      cwd: r.dir,
      env: { NORTFOX_PROTECTED_NAMES_FILE: `${r.dir}/no-such-file.txt` },
    });
    expect(result).toEqual({
      code: 0,
      out: ["names: no protected names list on this machine, so the check is skipped here. CI runs it on every pull request."],
      err: [],
    });
  });

  it("is read from the local file", async () => {
    const r = repo();
    r.write("list.txt", FAKE_LIST);
    const result = await run(["--text"], {
      cwd: r.dir,
      env: { NORTFOX_PROTECTED_NAMES_FILE: `${r.dir}/list.txt` },
      stdin: "zarquon",
    });
    expect(result.code).toBe(1);
  });

  it("fails on an entry too short to check", async () => {
    const r = repo();
    const result = await run(["--text"], { cwd: r.dir, env: { PROTECTED_NAMES: "ab" } });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: ["names: Entry 1 of the protected names list is too short to check once folded."],
    });
  });
});

describe("arguments", () => {
  it.each([
    [[], "names: Choose a mode."],
    [["--all", "--text"], "names: Choose one mode."],
    [["--all", "--nope"], 'names: Unknown argument "--nope".'],
    [["--all", "--base"], "names: --base needs a value."],
    [["--text", "--label", "--all"], "names: --label needs a value."],
  ])("refuses %j", async (args, message) => {
    const result = await run(args, { cwd: "." });
    expect(result.code).toBe(2);
    expect(result.err[0]).toBe(message);
  });

  it("reports a source that cannot be read", async () => {
    const result = await run(["--all"], { cwd: `${repo().dir}/missing-folder` });
    expect(result.code).toBe(1);
    expect(result.err[0]).toMatch(/^names: could not read what to check: git /);
  });
});

describe("--pr", () => {
  const p = "/repos/o/r";
  /** Repositories that several tests read and none changes, removed after the last test. */
  const kept: TestRepo[] = [];

  afterAll(() => {
    for (const r of kept.splice(0)) {
      r.remove();
    }
  });

  interface Pr {
    /** The repository the PR lives in. */
    readonly origin: TestRepo;
    /** The default branch's checkout, with its history, as the workflow makes it. */
    readonly checkout: TestRepo;
    /** The PR's head commit. Only origin has it. */
    readonly head: string;
  }

  /**
   * A default branch with an empty marker allowlist, a checkout of it, and a
   * PR on top of it that only origin has, under refs/pull/7/head as GitHub
   * keeps it.
   */
  function pullRequest(
    build: (origin: TestRepo) => void,
    options: { readonly base?: (origin: TestRepo) => void; readonly keep?: boolean } = {},
  ): Pr {
    const owned = options.keep === true ? kept : repos;
    const origin = createTestRepo();
    owned.push(origin);
    origin.write(".github/protected-name-allowlist.txt", "");
    origin.write("docs/old.md", "Gone in the PR: zarquon\n");
    options.base?.(origin);
    origin.commitAll("Base");
    const checkout = createTestRepo({ origin });
    owned.push(checkout);
    origin.git("checkout", "--quiet", "-b", "feature/x");
    build(origin);
    const head = origin.git("rev-parse", "HEAD").trim();
    origin.git("update-ref", "refs/pull/7/head", head);
    origin.git("checkout", "--quiet", "main");
    origin.git("branch", "--quiet", "-D", "feature/x");
    return { origin, checkout, head };
  }

  /** A PR with a planted name in each place it can hide, a removed file and a submodule. */
  function plantEverything(origin: TestRepo): void {
    origin.git("rm", "--quiet", "docs/old.md");
    origin.write("docs/a.md", "fine\nzarquon\n");
    origin.write("adapters/a1/.protected-name-ok", "");
    origin.write("adapters/a2/notes.md", "reads zarquon");
    origin.commitAll("Start");
    origin.git("update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},vendor/sub`);
    origin.git("commit", "--quiet", "--author=Blirvex <blirvex@example.invalid>", "-m", "Add\n\nAbout zarquon");
  }

  function plantNothing(origin: TestRepo): void {
    origin.write("docs/a.md", "fine\n");
    origin.commitAll("Start");
  }

  let planted: Pr | undefined;
  let clean: Pr | undefined;
  /** The PR with every planted name, made once. */
  const everything = (): Pr => (planted ??= pullRequest(plantEverything, { keep: true }));
  /** A clean PR with one file and one commit, made once. */
  const nothing = (): Pr => (clean ??= pullRequest(plantNothing, { keep: true }));

  /** The PR as the API gives it. */
  function prData(head: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      number: 7,
      title: "Add the zarquon import",
      body: "Line one\n\nb1irvex",
      state: "open",
      user: { login: "owner" },
      head: { sha: head, ref: "feature/x", repo: { full_name: "o/r", owner: { login: "o" } } },
      base: { ref: "main", repo: { default_branch: "main" } },
      ...overrides,
    };
  }

  /** The accounts, as GET /users/{login} gives them. */
  const user = (login: string, id: number, name: string | null, email: string | null): Routes => ({
    [`GET /users/${encodeURIComponent(login)}`]: { body: { login, id, name, email, type: "User" } },
  });

  /** The API. Each read of the PR gives the next of `reads`, and the last one from then on. */
  async function fakeApi(reads: readonly FakeAnswer[], extra: Routes = {}, number = 7): Promise<FakeGitHub> {
    let calls = 0;
    const server = await startFakeGitHub({
      [`GET ${p}/pulls/${String(number)}`]: () => {
        const answer = reads[Math.min(calls, reads.length - 1)] ?? { status: 500 };
        calls += 1;
        return answer;
      },
      [`GET ${p}/pulls/${String(number)}/reviews?per_page=100`]: { body: [] },
      ...user("owner", 1, "Ann Owner", null),
      ...user("someone", 2, null, "someone@example.invalid"),
      ...extra,
    });
    servers.push(server);
    return server;
  }

  function prEnv(
    server: FakeGitHub,
    head: string,
    extra: Record<string, string | undefined> = {},
  ): Record<string, string | undefined> {
    return {
      PROTECTED_NAMES: FAKE_LIST,
      GITHUB_ACTIONS: "true",
      GITHUB_TOKEN: "t",
      GITHUB_REPOSITORY: "o/r",
      GITHUB_API_URL: server.url,
      PR_NUMBER: "7",
      OWNER_LOGIN: "owner",
      HEAD_SHA: head,
      TRIGGERING_ACTOR: "owner",
      ...extra,
    };
  }

  const MOVED = "names: The PR changed while the check read it, so this run gives no result. The run for that change checks it.";
  const read = `GET ${p}/pulls/7`;

  it("checks the files at the head commit, their paths, the markers, the title, the body, the squash commit message, the PR's author, the branch and each commit", async () => {
    const pr = everything();
    const server = await fakeApi([{ body: prData(pr.head) }]);
    const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
    const commit = pr.head.slice(0, 7);
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        "names: adapters/a1/.protected-name-ok is a .protected-name-ok marker outside the marker allowlist.",
        "names: adapters/a2/notes.md:1 holds a protected name.",
        "names: docs/a.md:2 holds a protected name.",
        "names: vendor/sub has contents the names check cannot get, such as a submodule.",
        "names: PR title holds a protected name.",
        "names: PR body line 3 holds a protected name.",
        "names: PR title and body line 1 holds a protected name.",
        "names: PR title and body line 5 holds a protected name.",
        "names: squash commit message line 1 holds a protected name.",
        "names: squash commit message line 5 holds a protected name.",
        `names: commit ${commit} line 3 holds a protected name.`,
        `names: commit ${commit} author holds a protected name.`,
        "names: checked 4 files and 12 texts; 12 to fix. The check never shows what it found. Reword the text at each place.",
      ],
    });
    // The PR is read at the start and at the end, and its author once. Its
    // files and commits come from git, at no cost in requests.
    expect(server.requests).toEqual([read, "GET /users/owner", read]);
    expectNoWord([...result.out, ...result.err]);
  });

  it("finds a name in the name or e-mail address that the squash merge gives the PR's author", async () => {
    // A squash merge names the account that opened the PR as the author of the
    // commit on main, by its profile name, or its login, and an e-mail address.
    const pr = nothing();
    const data = prData(pr.head, { title: "Fine", body: null });
    for (const [account, found] of [
      [user("owner", 1, "Ann Zarquon", null), true],
      [user("owner", 1, null, "ann@b1irvex.example"), true],
      // An empty name is no name: GitHub then writes the login.
      [user("owner", 1, "", ""), false],
    ] as const) {
      const server = await fakeApi([{ body: data }], account);
      const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
      expect(result).toEqual(
        found
          ? {
              code: 1,
              out: [],
              err: [
                "names: PR author holds a protected name.",
                "names: checked 1 files and 9 texts; 1 to fix. The check never shows what it found. Reword the text at each place.",
              ],
            }
          : { code: 0, out: ["names: checked 1 files and 9 texts. Nothing found."], err: [] },
      );
      expectNoWord([...result.out, ...result.err]);
    }
  });

  it("fails when GitHub does not give the account that opened the PR", async () => {
    const pr = nothing();
    for (const [answer, message] of [
      [{ status: 404 }, "GitHub answered 404 to GET /users/owner."],
      [{ body: { login: "owner", name: "Ann" } }, 'GitHub\'s answer has no number field "id".'],
    ] as const) {
      const server = await fakeApi([{ body: prData(pr.head, { title: "Fine", body: null }) }], {
        "GET /users/owner": answer,
      });
      const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
      expect(result).toEqual({ code: 1, out: [], err: [`names: could not read what to check: ${message}`] });
    }
  });

  it("reads the head commit that the event names, never a newer commit on the PR's branch", async () => {
    const pr = pullRequest(plantNothing);
    pr.origin.git("checkout", "--quiet", "-b", "later", pr.head);
    pr.origin.write("docs/a.md", "zarquon\n");
    pr.origin.commitAll("About zarquon");
    pr.origin.git("update-ref", "refs/pull/7/head", "HEAD");
    pr.origin.git("checkout", "--quiet", "main");
    const server = await fakeApi([{ body: prData(pr.head, { title: "Fine", body: null }) }]);
    const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
    expect(result).toEqual({ code: 0, out: ["names: checked 1 files and 9 texts. Nothing found."], err: [] });
  });

  it.each([
    ["head commit", (data: Record<string, unknown>) => ({ ...data, head: { sha: "f".repeat(40), ref: "feature/x" } })],
    ["branch", (data: Record<string, unknown>) => ({ ...data, head: { ...(data["head"] as object), ref: "feature/y" } })],
    ["title", (data: Record<string, unknown>) => ({ ...data, title: "Add the import" })],
    ["body", (data: Record<string, unknown>) => ({ ...data, body: "Line one" })],
    ["base", (data: Record<string, unknown>) => ({ ...data, base: { ref: "next", repo: { default_branch: "main" } } })],
  ])("gives no result, not even a count, when the PR's %s changed while the check read it", async (_what, change) => {
    const pr = everything();
    for (const author of ["owner", "someone"]) {
      const first = prData(pr.head, { user: { login: author } });
      const server = await fakeApi([{ body: first }, { body: change(first) }], {
        [`GET ${p}/pulls/7/reviews?per_page=100`]: {
          body: [{ user: { login: "owner" }, state: "APPROVED", commit_id: pr.head }],
        },
      });
      const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
      expect(result).toEqual({ code: 1, out: [], err: [MOVED] });
    }
  });

  it("reads nothing when the PR's head is not the commit that the event names", async () => {
    const pr = everything();
    const server = await fakeApi([{ body: prData(pr.head) }]);
    const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, "e".repeat(40)) });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        "names: could not read what to check: The PR's head commit is not the one this run was started for. The run for its new head commit checks it.",
      ],
    });
    expect(server.requests).toEqual([read]);
  });

  it("fails when the PR cannot be read again at the end", async () => {
    const pr = nothing();
    const server = await fakeApi([{ body: prData(pr.head) }, { status: 502 }]);
    const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: ["names: could not read what to check: GitHub answered 502 to GET /repos/o/r/pulls/7."],
    });
  });

  it("finds a name split between the title and the body, as the squash merge joins them", async () => {
    const pr = nothing();
    const server = await fakeApi([{ body: prData(pr.head, { title: "Add zar", body: "quon support" }) }]);
    const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
    expect(result.err).toEqual([
      "names: PR title and body line 1 holds a protected name.",
      "names: checked 1 files and 9 texts; 1 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
  });

  it("finds a name that the PR number completes in the squash commit message", async () => {
    // "(#20)" folds to the letter o, which joins the end of the title to the start of the body.
    const pr = nothing();
    const server = await fakeApi(
      [{ body: prData(pr.head, { number: 20, title: "Add zarqu", body: "n support" }) }],
      {},
      20,
    );
    const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head, { PR_NUMBER: "20" }) });
    expect(result.err).toEqual([
      "names: squash commit message line 1 holds a protected name.",
      "names: checked 1 files and 9 texts; 1 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
  });

  it("finds a name wrapped across two lines of the body, and one in a title shaped like an integrity digest", async () => {
    const pr = nothing();
    for (const [data, place] of [
      [{ title: "Fine", body: "We read the files of Zar\nquon, one by one." }, "names: PR body line 1 holds a protected name."],
      [{ title: "Add the sha1-ZarquonImportAdapterForSIE", body: null }, "names: PR title holds a protected name."],
    ] as const) {
      const server = await fakeApi([{ body: prData(pr.head, data) }]);
      const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
      expect(result.err).toContain(place);
    }
  });

  it("finds a name in each commit whose encoding header git cannot use, in its message, author and committer", async () => {
    // git writes the text as it is and only adds the header. Where git cannot
    // convert the text, git log shows it as it is, so the check reads it so too.
    // The texts are not ASCII, so their UTF-8 and Latin-1 readings differ, and
    // a place that both find is still counted once.
    const encodings = ["unicodefffe", "csunicode", "utf-16le", "utf-16le"];
    const pr = pullRequest((origin) => {
      origin.write("docs/a.md", "fine\n");
      origin.git("add", "--all");
      for (const [index, encoding] of encodings.entries()) {
        origin.git(
          "-c",
          "user.name=Åsa Zarquon",
          "-c",
          "user.email=ann@example.invalid",
          "-c",
          `i18n.commitEncoding=${encoding}`,
          "commit",
          "--quiet",
          "--allow-empty",
          "-m",
          `Tidy the zarquon café notes${"s".repeat(index)}`,
        );
      }
    });
    const commits = pr.origin.git("rev-list", "--reverse", pr.head, "--not", "main").trim().split("\n");
    expect(commits).toHaveLength(encodings.length);
    // The two UTF-16 commits have an odd and an even length, so git fails to convert one and converts the other.
    expect(commits.slice(2).map((commit) => Number(pr.origin.git("cat-file", "-s", commit)) % 2).sort()).toEqual([0, 1]);
    const server = await fakeApi([{ body: prData(pr.head, { title: "Fine", body: null }) }]);
    const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        ...commits.flatMap((commit) => {
          const field = `names: commit ${commit.slice(0, 7)}`;
          return [`${field} holds a protected name.`, `${field} author holds a protected name.`, `${field} committer holds a protected name.`];
        }),
        "names: checked 1 files and 18 texts; 12 to fix. The check never shows what it found. Reword the text at each place.",
      ],
    });
    expectNoWord([...result.out, ...result.err]);
  });

  it("honours a marker in an allowlisted folder of the head commit, also one that the PR does not change", async () => {
    const pr = pullRequest(
      (origin) => {
        origin.write("adapters/a1/.protected-name-ok", "");
        origin.write("adapters/a2/notes.md", "reads zarquon");
        origin.commitAll("Start");
      },
      {
        base: (origin) => {
          origin.write(".github/protected-name-allowlist.txt", "adapters/a2\nadapters/a3\n");
          origin.write("adapters/a2/.protected-name-ok", "");
        },
      },
    );
    const server = await fakeApi([{ body: prData(pr.head, { title: "Add an import", body: null }) }]);
    const result = await run(["--pr"], {
      cwd: pr.checkout.dir,
      env: prEnv(server, pr.head, { PROTECTED_NAMES: MARKED_LIST }),
    });
    expect(result.err).toEqual([
      "names: adapters/a1/.protected-name-ok is a .protected-name-ok marker outside the marker allowlist.",
      "names: checked 2 files and 9 texts; 1 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
  });

  it("passes the marked word only in the files of an honoured folder, and refuses it outside and in every field of the PR", async () => {
    const pr = pullRequest(
      (origin) => {
        origin.write("adapters/a1/notes.md", "Reads from zarquon.\n");
        origin.write("adapters/a1/zarquon.md", "fine\n");
        origin.write("docs/a.md", "fine\nzarquon\n");
        origin.git("add", "--all");
        origin.git("-c", "user.name=Ann Zarquon", "commit", "--quiet", "-m", "Add the adapter\n\nIt reads from zarquon.");
      },
      {
        base: (origin) => {
          origin.write(".github/protected-name-allowlist.txt", "adapters/a1\n");
          origin.write("adapters/a1/.protected-name-ok", "");
        },
      },
    );
    const data = prData(pr.head, {
      title: "Add the zarquon adapter",
      body: "It reads from zarquon.",
      head: { sha: pr.head, ref: "feature/zarquon", repo: { full_name: "o/r", owner: { login: "o" } } },
    });
    const commit = pr.head.slice(0, 7);
    const fields = [
      "names: PR title holds a protected name.",
      "names: PR body holds a protected name.",
      "names: PR title and body line 1 holds a protected name.",
      "names: PR title and body line 3 holds a protected name.",
      "names: squash commit message line 1 holds a protected name.",
      "names: squash commit message line 3 holds a protected name.",
      "names: PR author holds a protected name.",
      "names: branch name holds a protected name.",
      `names: commit ${commit} line 3 holds a protected name.`,
      `names: commit ${commit} author holds a protected name.`,
      `names: commit ${commit} committer holds a protected name.`,
    ];
    const marked = await fakeApi([{ body: data }], user("owner", 1, "Ann Zarquon", null));
    const result = await run(["--pr"], {
      cwd: pr.checkout.dir,
      env: prEnv(marked, pr.head, { PROTECTED_NAMES: MARKED_LIST }),
    });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        "names: docs/a.md:2 holds a protected name.",
        ...fields,
        "names: checked 3 files and 9 texts; 12 to fix. The check never shows what it found. Reword the text at each place.",
      ],
    });
    expectNoWord(result.err);

    // With no word marked, the honoured folder's files fail too.
    const base = pr.checkout.git("rev-parse", "HEAD").trim();
    const unmarked = await fakeApi([{ body: data }], user("owner", 1, "Ann Zarquon", null));
    const all = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(unmarked, pr.head) });
    expect(all).toEqual({
      code: 1,
      out: [],
      err: [
        "names: adapters/a1/notes.md:1 holds a protected name.",
        `names: changed file 2 (git diff --name-only --no-renames ${base.slice(0, 7)} ${commit}) (its path) holds a protected name.`,
        "names: docs/a.md:2 holds a protected name.",
        ...fields,
        "names: checked 3 files and 9 texts; 14 to fix. The check never shows what it found. Reword the text at each place.",
      ],
    });
    expectNoWord(all.err);
  });

  it("reads a path that is not UTF-8 every way, and names its file and its marker only by their aliases", async () => {
    const pr = pullRequest((origin) => {
      origin.stageBytes(LATIN1_MARKER, "");
      origin.stageBytes(LATIN1_PATH, "fine\nblirvex\n");
      origin.git("commit", "--quiet", "-m", "Add the notes");
    });
    const base = pr.checkout.git("rev-parse", "HEAD").trim();
    const alias = (index: number): string =>
      `changed file ${String(index)} (git diff --name-only --no-renames ${base.slice(0, 7)} ${pr.head.slice(0, 7)})`;
    const fine = { title: "Add the notes", body: null };
    const owners = await fakeApi([{ body: prData(pr.head, fine) }]);
    const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(owners, pr.head) });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        `names: ${alias(1)} is a .protected-name-ok marker outside the marker allowlist.`,
        `names: ${alias(1)} (its path) holds a protected name.`,
        `names: ${alias(2)} (its path) holds a protected name.`,
        `names: ${alias(2)}:2 holds a protected name.`,
        "names: checked 2 files and 9 texts; 4 to fix. The check never shows what it found. Reword the text at each place.",
      ],
    });
    expectNoPath(result.err);
    expectNoWord(result.err);

    // From another account, once the owner approved the head commit: the same count, and no place.
    const outside = await fakeApi([{ body: prData(pr.head, { ...fine, user: { login: "someone" } }) }], {
      [`GET ${p}/pulls/7/reviews?per_page=100`]: {
        body: [{ user: { login: "owner" }, state: "APPROVED", commit_id: pr.head }],
      },
    });
    expect(await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(outside, pr.head) })).toEqual({
      code: 1,
      out: [],
      err: [
        "names: checked 2 files and 9 texts; 4 to fix. For a PR from outside the owner's account the check does not say where. The owner finds the places with the list.",
      ],
    });
  });

  it("reads a font file only when the list of main's checkout pins it, never the list of the PR", async () => {
    const font = sfnt([{ tag: "name", data: nameTable([windowsName(1, "Testsans")]) }]);
    const other = sfnt([{ tag: "name", data: nameTable([windowsName(1, "Othersans")]) }]);
    const pr = pullRequest(
      (origin) => {
        origin.write("fonts/a.ttf", font);
        origin.write("fonts/b.ttf", other);
        // The PR pins its own font and marks the first one present. Neither counts here.
        origin.write("scripts/names/font-files.txt", `${pinLine("fonts/a.ttf", font)}\n${pinLine("fonts/b.ttf", other)}\n`);
        origin.commitAll("Add the fonts");
      },
      {
        base: (origin) => {
          origin.write("scripts/names/font-files.txt", `${pinLine("fonts/a.ttf", font, "awaited")}\n`);
        },
      },
    );
    const server = await fakeApi([{ body: prData(pr.head, { title: "Add the fonts", body: null }) }]);
    const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
    expect(result.err).toEqual([
      "names: fonts/b.ttf is a font file that scripts/names/font-files.txt does not pin by its path, size and SHA-256. The list is read from main, so a new font file needs a PR to the list first.",
      "names: checked 3 files and 9 texts; 1 to fix. The check never shows what it found. Reword the text at each place.",
    ]);
  });

  it("fails, and passes nothing, in a checkout without the history of the default branch", async () => {
    const origin = repo();
    origin.write(".github/protected-name-allowlist.txt", "");
    origin.commitAll("Base");
    const base = origin.git("rev-parse", "HEAD").trim();
    origin.write("b.md", "fine\n");
    origin.commitAll("Later on main");
    origin.git("checkout", "--quiet", "-b", "feature/x", base);
    origin.write("a.md", "zarquon\n");
    origin.commitAll("Start");
    const head = origin.git("rev-parse", "HEAD").trim();
    origin.git("update-ref", "refs/pull/7/head", head);
    origin.git("checkout", "--quiet", "main");
    const checkout = createTestRepo({ origin, depth: 1 });
    repos.push(checkout);
    const server = await fakeApi([{ body: prData(head, { title: "Fine", body: null }) }]);
    const result = await run(["--pr"], { cwd: checkout.dir, env: prEnv(server, head) });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: ["names: could not read what to check: git could not find where the PR branched off the default branch."],
    });
  });

  describe("from outside the owner's account", () => {
    const outside = { user: { login: "someone" } };
    const approval = (commit: string): Routes => ({
      [`GET ${p}/pulls/7/reviews?per_page=100`]: {
        body: [{ user: { login: "owner" }, state: "APPROVED", commit_id: commit }],
      },
    });

    it("in a run that the author started, reads neither the PR's files nor the list, even once approved", async () => {
      const pr = pullRequest(plantEverything);
      const server = await fakeApi([{ body: prData(pr.head, outside) }], approval(pr.head));
      for (const extra of [
        { TRIGGERING_ACTOR: "someone" },
        // A list that the check would refuse, if it read it.
        { TRIGGERING_ACTOR: "someone", PROTECTED_NAMES: "ab" },
        { TRIGGERING_ACTOR: undefined },
      ]) {
        const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head, extra) });
        expect(result).toEqual({ code: 1, out: [], err: [`names: ${WAITING}`] });
      }
      expect(server.requests).toEqual([read, read, read]);
      expect(() => pr.checkout.git("cat-file", "-e", pr.head)).toThrow();
    });

    it("in a run that the owner started, waits for the owner's approval of the head commit, on an open PR", async () => {
      const pr = everything();
      for (const [data, routes] of [
        [outside, {}],
        [outside, approval("e".repeat(40))],
        [{ ...outside, state: "closed" }, approval(pr.head)],
      ] as const) {
        const server = await fakeApi([{ body: prData(pr.head, data) }], routes);
        const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
        expect(result).toEqual({ code: 1, out: [], err: [`names: ${WAITING}`] });
      }
    });

    it("once approved, in a run that the owner started, says how many places it found, but never where", async () => {
      const pr = everything();
      const server = await fakeApi([{ body: prData(pr.head, outside) }], approval(pr.head));
      const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
      expect(result).toEqual({
        code: 1,
        out: [],
        err: [
          "names: checked 4 files and 12 texts; 12 to fix. For a PR from outside the owner's account the check does not say where. The owner finds the places with the list.",
        ],
      });
    });

    it("counts a PR that the owner opened from another account's fork, or from a fork that is gone, as from outside", async () => {
      const pr = pullRequest(plantEverything);
      for (const repo of [{ full_name: "someone/r", owner: { login: "someone" } }, null]) {
        const fork = { user: { login: "owner" }, head: { sha: pr.head, ref: "feature/x", repo } };
        // The fork's owner can push to the branch, and each push starts a run.
        for (const [actor, routes] of [
          ["someone", approval(pr.head)],
          ["owner", {}],
        ] as const) {
          const server = await fakeApi([{ body: prData(pr.head, fork) }], routes);
          const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head, { TRIGGERING_ACTOR: actor }) });
          expect(result).toEqual({ code: 1, out: [], err: [`names: ${WAITING}`] });
        }
      }
      expect(() => pr.checkout.git("cat-file", "-e", pr.head)).toThrow();
      // GitHub does not let the owner approve their own PR. If it ever did, the
      // check would read such a PR as one from outside: a count, never places.
      const server = await fakeApi(
        [{ body: prData(pr.head, { head: { sha: pr.head, ref: "feature/x", repo: { full_name: "someone/r", owner: { login: "someone" } } } }) }],
        approval(pr.head),
      );
      const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
      expect(result).toEqual({
        code: 1,
        out: [],
        err: [
          "names: checked 4 files and 12 texts; 12 to fix. For a PR from outside the owner's account the check does not say where. The owner finds the places with the list.",
        ],
      });
    });

    it("once approved, in a run that the owner started, counts a name that is only in the account of the PR's author", async () => {
      // The squash merge writes that account into main as the commit's author.
      const pr = nothing();
      for (const [login, account] of [
        ["someone", user("someone", 2, "Zarquon", null)],
        ["someone", user("someone", 2, null, "zarquon@example.invalid")],
        // The login is in the noreply address.
        ["blirvex", user("blirvex", 3, null, null)],
        // The brackets of a bot's login are escaped in the request.
        ["zarquon[bot]", user("zarquon[bot]", 4, null, null)],
      ] as const) {
        const server = await fakeApi([{ body: prData(pr.head, { user: { login }, title: "Fine", body: null }) }], {
          ...approval(pr.head),
          ...account,
        });
        const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
        expect(result).toEqual({
          code: 1,
          out: [],
          err: [
            "names: checked 1 files and 9 texts; 1 to fix. For a PR from outside the owner's account the check does not say where. The owner finds the places with the list.",
          ],
        });
      }
    });

    it("says why the list is missing in a run that Dependabot started, also when the owner re-runs it", async () => {
      const pr = nothing();
      const dependabot = { user: { login: DEPENDABOT }, title: "Bump a package", body: null };
      const server = await fakeApi([{ body: prData(pr.head, dependabot) }], approval(pr.head));
      // A re-run by the owner: the owner triggered it, but it keeps Dependabot's rights and gets no secrets.
      const rerun = prEnv(server, pr.head, { PROTECTED_NAMES: "", RUN_ACTOR: DEPENDABOT });
      expect(await run(["--pr"], { cwd: pr.checkout.dir, env: rerun })).toEqual({
        code: 1,
        out: [],
        err: [`names: ${DEPENDABOT_RUN}`],
      });
      // A run that Dependabot itself triggered waits for the owner before it looks for the list.
      expect(await run(["--pr"], { cwd: pr.checkout.dir, env: { ...rerun, TRIGGERING_ACTOR: DEPENDABOT } })).toEqual({
        code: 1,
        out: [],
        err: [`names: ${WAITING}`],
      });
      // Without a list for any other reason, the check says only that it is missing.
      for (const env of [{ ...rerun, RUN_ACTOR: "owner" }, { ...rerun, RUN_ACTOR: undefined }]) {
        expect((await run(["--pr"], { cwd: pr.checkout.dir, env })).err).toEqual([MISSING]);
      }
      expect((await run(["--text"], { cwd: pr.checkout.dir, env: rerun })).err).toEqual([MISSING]);
    });

    it("once approved, in a run that the owner started, passes a clean PR", async () => {
      const pr = nothing();
      const server = await fakeApi(
        [{ body: prData(pr.head, { ...outside, title: "Fine", body: null }) }],
        approval(pr.head),
      );
      const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
      expect(result).toEqual({ code: 0, out: ["names: checked 1 files and 9 texts. Nothing found."], err: [] });
    });
  });

  it("refuses a PR that is not aimed at the default branch", async () => {
    const pr = everything();
    const server = await fakeApi([
      { body: prData(pr.head, { base: { ref: "feature/base", repo: { default_branch: "main" } } }) },
    ]);
    const result = await run(["--pr"], { cwd: pr.checkout.dir, env: prEnv(server, pr.head) });
    expect(result).toEqual({
      code: 1,
      out: [],
      err: [
        "names: could not read what to check: The PR is not aimed at the default branch. The approval checks pass only a PR into the default branch.",
      ],
    });
  });

  it("needs the pull request settings", async () => {
    const cwd = repo().dir;
    const settings = { GITHUB_TOKEN: "t", GITHUB_REPOSITORY: "o/r", PR_NUMBER: "7", OWNER_LOGIN: "owner" };
    for (const [env, message] of [
      [{ OWNER_LOGIN: "owner" }, "GITHUB_TOKEN, GITHUB_REPOSITORY and PR_NUMBER must be set."],
      [{}, "OWNER_LOGIN must be set."],
      [settings, "HEAD_SHA must be set."],
    ] as const) {
      const result = await run(["--pr"], { cwd, env: { PROTECTED_NAMES: FAKE_LIST, ...env } });
      expect(result.err).toEqual([`names: could not read what to check: ${message}`]);
    }
  });
});

describe("the command line", () => {
  it("never prints a word it found, nor the line it found it on", () => {
    const r = repo();
    for (const [path, text] of Object.entries(PLANTED)) {
      r.write(path, text);
    }
    r.commitAll("Plant the words");
    const env = { ...process.env, PROTECTED_NAMES: FAKE_LIST, GITHUB_ACTIONS: "", CI: "" };
    const result = spawnSync(process.execPath, [CLI, "--all"], { cwd: r.dir, env, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("names: case.md:1 holds a protected name.");
    expectNoWord([result.stdout, result.stderr]);
  });
});
