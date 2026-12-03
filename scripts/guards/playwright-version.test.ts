// SPDX-License-Identifier: AGPL-3.0-only

// The browser run uses Playwright through @vitest/browser-playwright, and CI
// installs Chromium's headless shell with the Playwright of the root. The
// shell fits one playwright-core only, and @vitest/browser-playwright works
// only with its own Vitest version (plan 2.19), so the lockfile holds one
// Playwright, and Vitest's packages share one version.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { playwrightProblems } from "./playwright-version.ts";

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const WORKSPACE = `packages:
  - apps/*

catalog:
  "@vitest/browser-playwright": 5.1.1
  "@vitest/coverage-v8": 5.1.1
  playwright: 1.65.1
  vitest: 5.1.1
`;

const LOCKFILE = `lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      vitest:
        specifier: 5.1.1
        version: 5.1.1

packages:

  '@vitest/browser-playwright@5.1.1':
    resolution: {integrity: sha512-x}

  '@vitest/coverage-v8@5.1.1':
    resolution: {integrity: sha512-x}

  playwright-core@1.65.1:
    resolution: {integrity: sha512-x}

  playwright@1.65.1:
    resolution: {integrity: sha512-x}

  vitest@5.1.1:
    resolution: {integrity: sha512-x}

snapshots:

  '@vitest/browser-playwright@5.1.1(playwright@1.65.1)(vitest@5.1.1)':
    dependencies:
      playwright: 1.65.1

  playwright-core@1.65.1: {}
`;

describe("the repository", () => {
  it("holds one Playwright, and one version of Vitest's packages", () => {
    expect(playwrightProblems(read("pnpm-lock.yaml"), read("pnpm-workspace.yaml"))).toEqual([]);
  });
});

describe("the Playwright guard", () => {
  it("passes one of each", () => {
    expect(playwrightProblems(LOCKFILE, WORKSPACE)).toEqual([]);
  });

  it("fails a second playwright-core, and a playwright of another version", () => {
    const two = LOCKFILE.replace("  playwright@1.65.1:\n", "  playwright-core@1.64.0:\n    resolution: {}\n\n  playwright@1.64.0:\n");
    expect(playwrightProblems(two, WORKSPACE)).toEqual([
      "pnpm-lock.yaml holds playwright-core 1.64.0 and 1.65.1. Keep one, so the installed shell fits it.",
      "pnpm-lock.yaml holds playwright 1.64.0, but playwright-core 1.64.0 and 1.65.1. Keep one version of both.",
    ]);
  });

  it("fails a lockfile with no Playwright", () => {
    const none = LOCKFILE.replaceAll("playwright-core@1.65.1", "kilvant@1.0.0").replaceAll("  playwright@1.65.1:", "  zorbex@1.0.0:");
    expect(playwrightProblems(none, WORKSPACE)).toEqual(["pnpm-lock.yaml holds no playwright-core. The browser run needs it."]);
  });

  it("fails a Vitest package of another version, in the catalog or in the lockfile", () => {
    expect(playwrightProblems(LOCKFILE, WORKSPACE.replace('"@vitest/coverage-v8": 5.1.1', '"@vitest/coverage-v8": 5.1.0'))).toEqual([
      "The catalog gives @vitest/coverage-v8 5.1.0, but vitest 5.1.1. They must be the same version.",
    ]);
    expect(playwrightProblems(LOCKFILE.replace("'@vitest/browser-playwright@5.1.1':", "'@vitest/browser-playwright@5.1.2':"), WORKSPACE)).toEqual([
      "pnpm-lock.yaml holds @vitest/browser-playwright 5.1.1 and 5.1.2, but vitest 5.1.1. Keep the one version of vitest.",
    ]);
  });

  it("fails a catalog without one of the packages", () => {
    expect(playwrightProblems(LOCKFILE, WORKSPACE.replace("  vitest: 5.1.1\n", ""))).toEqual([
      "The catalog gives no version of vitest.",
    ]);
    const noCoverage = (text: string): string => text.replace(/^ {2}'?"?@vitest\/coverage-v8.*\n/m, "");
    expect(playwrightProblems(noCoverage(LOCKFILE), noCoverage(WORKSPACE))).toEqual([
      "The catalog gives @vitest/coverage-v8 no version, but vitest 5.1.1. They must be the same version.",
      "pnpm-lock.yaml holds @vitest/coverage-v8 no version, but vitest 5.1.1. Keep the one version of vitest.",
    ]);
  });
});
