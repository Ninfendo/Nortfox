// SPDX-License-Identifier: AGPL-3.0-only

// The test against BankID's test environment (slice 2f, issue section 11;
// plan F32 and 2.18; PL6; decision 10). It reaches an outside service, so it
// runs only in a workflow of its own (.github/workflows/bankid-test.yml),
// never in `pnpm test` or a required check: its file lies outside every
// project of vitest.config.ts, and vitest.bankid-live.config.ts takes that
// pattern alone. Neither may skip it, mark it to do, run it alone or pass
// with no test. Without its settings it fails at its first line, before any
// connection, and it never skips. This guard runs it once with the BankID
// settings cleared: it reaches no BankID service, since no provider exists.

import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import liveConfig from "../../vitest.bankid-live.config.ts";
import rootConfig from "../../vitest.config.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const LIVE_TEST = "apps/server/live/bankid.live.test.ts";
const LIVE_CONFIG = "vitest.bankid-live.config.ts";
/** The steps that the live test runs, which every run also runs against the stand-in. */
const LIVE_STEPS = "apps/server/test/bankid-live-steps.ts";

/** The files of the repository that a list of globs takes, from its root. */
function filesOf(patterns: readonly string[], exclude: readonly string[] = []): string[] {
  const excluded = new Set(globSync([...exclude], { cwd: ROOT }).map((file) => file.replaceAll("\\", "/")));
  return globSync([...patterns], { cwd: ROOT, exclude: (name) => name === "node_modules" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => !excluded.has(file));
}

/** Every BankID setting and the test-install mark: a run of the guard clears each. */
const SETTINGS = ["NORTFOX_BANKID_ENVIRONMENT", "NORTFOX_BANKID_CERTIFICATE_FILE", "NORTFOX_BANKID_PASSPHRASE_FILE", "NORTFOX_TEST_INSTALL", "NORTFOX_BANKID_PROVIDER"];

/** Runs the live config as the workflow does, with `env` in place of the BankID settings, and gives its exit status and its output. */
function runLive(env: Readonly<Record<string, string>>): { readonly status: number | null; readonly output: string } {
  // The package's own bin, beside its package.json, which its exports give.
  const vitest = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
  const cleared = Object.fromEntries(Object.entries(process.env).filter(([name]) => !SETTINGS.includes(name)));
  const run = spawnSync(process.execPath, [vitest, "run", "--config", LIVE_CONFIG], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...cleared, ...env, CI: "1", NO_COLOR: "1" },
    timeout: 50_000,
  });
  return { status: run.status, output: `${run.stdout}\n${run.stderr}` };
}

describe("the test against BankID's test environment (PL6)", () => {
  it("lies outside every project of vitest.config.ts, so pnpm test leaves it out by its configuration", () => {
    expect(filesOf([LIVE_TEST])).toEqual([LIVE_TEST]);
    const projects = (rootConfig.test?.projects ?? []) as { test?: { name?: string; include?: string[]; exclude?: string[] } }[];
    expect(projects.length).toBeGreaterThan(5);
    for (const project of projects) {
      const taken = filesOf(project.test?.include ?? [], project.test?.exclude ?? []);
      expect(taken.filter((file) => file.endsWith(".live.test.ts")), String(project.test?.name)).toEqual([]);
    }
    expect(rootConfig.test?.include).toBeUndefined();
  });

  it("runs under a config of its own that takes its pattern alone, with no coverage, and with the root config's conditions", () => {
    expect(liveConfig.test?.include).toEqual(["apps/server/live/**/*.live.test.ts"]);
    expect(liveConfig.test?.projects).toBeUndefined();
    expect(liveConfig.test?.coverage).toBeUndefined();
    expect(filesOf(liveConfig.test?.include ?? [])).toEqual([LIVE_TEST]);
    // The workflow builds no dist: the workspace packages load from their source, as in the root config.
    expect(liveConfig.resolve?.conditions).toEqual(rootConfig.resolve?.conditions);
    expect(liveConfig.ssr?.resolve?.conditions).toEqual(rootConfig.ssr?.resolve?.conditions);
    expect(liveConfig.resolve?.conditions).toContain("@nortfox/source");
  });

  it("neither the test nor its config skips, marks to do, runs alone or passes with no test", () => {
    for (const file of [LIVE_TEST, LIVE_CONFIG, LIVE_STEPS]) {
      const text = readFileSync(`${ROOT}/${file}`, "utf8");
      expect(text, file).not.toMatch(/\.(?:skip|todo|only|skipIf|runIf|fails)\b|\bpassWithNoTests\b|\bxit\b|\bxdescribe\b/);
    }
    expect(liveConfig.test?.passWithNoTests).toBeUndefined();
    // It runs only against the test environment: it refuses any other before it starts an order.
    const live = readFileSync(`${ROOT}/${LIVE_TEST}`, "utf8");
    const refusesOthers = live.indexOf('setup.environment !== "test"');
    expect(refusesOthers).toBeGreaterThan(-1);
    expect(refusesOthers).toBeLessThan(live.indexOf("startCollectCancel("));
    const script = (JSON.parse(readFileSync(`${ROOT}/package.json`, "utf8")) as { scripts: Readonly<Record<string, string>> }).scripts;
    expect(script["test:bankid-live"]).toBe(`vitest run --config ${LIVE_CONFIG}`);
    for (const [name, command] of Object.entries(script)) {
      expect(`${name} ${command}`, name).not.toMatch(/passWithNoTests/);
      if (name !== "test:bankid-live") {
        expect(command, name).not.toContain(LIVE_CONFIG);
      }
    }
  });

  it("fails without its settings, at its first line and before any connection, with a message that names them", { timeout: 60_000 }, () => {
    const run = runLive({});
    expect(run.status).toBe(1);
    expect(run.output).toContain("The test against BankID's test environment needs its settings");
    expect(run.output).toMatch(/Tests\s+1 failed/);
    expect(run.output).not.toMatch(/\bskipped\b|\btodo\b/);
  });

  it("fails with a setting that the server refuses, before any provider exists", { timeout: 60_000 }, () => {
    // Only the environment: the settings refuse to start, so no provider exists.
    const run = runLive({ NORTFOX_BANKID_ENVIRONMENT: "production" });
    expect(run.status).toBe(1);
    expect(run.output).toContain("BankID needs all three of NORTFOX_BANKID_ENVIRONMENT, NORTFOX_BANKID_CERTIFICATE_FILE and NORTFOX_BANKID_PASSPHRASE_FILE, or none of them.");
    expect(run.output).toMatch(/Tests\s+1 failed/);
  });
});
