// SPDX-License-Identifier: AGPL-3.0-only

// Who measures the coverage of each part of the repository, and its floors.
// Two Vitest runs measure coverage: the Node run (vitest.config.ts) and the
// browser run (vitest.browser.config.ts), which runs in Chromium's headless
// shell. A v8 report counts every file of its include list that no test
// loaded as 0%, so each part's files are in exactly one run's list, and that
// run checks the part's floor. Both configs take their lists and floors from
// here, and scripts/guards/coverage-floors.test.ts checks that every source
// file has exactly one part and that no floor goes down. Floors only go up
// (docs/decisions/0010-quality-gates.md).

export type Run = "node" | "browser";

export interface Floor {
  readonly statements: number;
  readonly branches: number;
  readonly functions: number;
  readonly lines: number;
}

export interface Part {
  /** The part's folder, from the repository root. Its floor holds for every file measured under it. */
  readonly folder: string;
  /** The run that loads the part's files and measures them. */
  readonly run: Run;
  /** The part's source files, as globs inside its folder. */
  readonly include: readonly string[];
  readonly floor: Floor;
}

const FULL: Floor = { statements: 100, branches: 100, functions: 100, lines: 100 };

export const PARTS: readonly Part[] = [
  { folder: "packages/engine/src", run: "node", include: ["packages/engine/src/**/*.{ts,tsx}"], floor: FULL },
  { folder: "packages/contract/src", run: "node", include: ["packages/contract/src/**/*.{ts,tsx}"], floor: FULL },
  { folder: "packages/i18n/src", run: "node", include: ["packages/i18n/src/**/*.{ts,tsx}"], floor: FULL },
  {
    folder: "packages/client",
    run: "node",
    include: ["packages/client/src/**/*.{ts,tsx}", "packages/client/scripts/**/*.ts"],
    floor: FULL,
  },
  // The components run in a browser, so their tests do too.
  { folder: "packages/ui/src", run: "browser", include: ["packages/ui/src/**/*.{ts,tsx}"], floor: FULL },
  // The build's Vite plugin runs in Node, as packages/client's generator does.
  { folder: "packages/ui/scripts", run: "node", include: ["packages/ui/scripts/**/*.ts"], floor: FULL },
  { folder: "apps/server/src", run: "node", include: ["apps/server/src/**/*.{ts,tsx}"], floor: FULL },
  // The web app runs in a browser, so its tests do too (plan 2.18).
  {
    folder: "apps/web/src",
    run: "browser",
    include: ["apps/web/src/**/*.{ts,tsx}"],
    floor: { statements: 95, branches: 100, functions: 85, lines: 100 },
  },
  {
    folder: "scripts",
    run: "node",
    include: ["scripts/**/*.ts"],
    floor: { statements: 96, branches: 92, functions: 92, lines: 96 },
  },
];

/** What neither run measures. */
export const COVERAGE_EXCLUDE: readonly string[] = [
  "**/*.test.{ts,tsx}",
  // Entry points: each only wires the tested parts together and starts
  // them. The tests start the same parts directly.
  "apps/server/src/main.ts",
  "apps/server/src/setup-main.ts",
  "apps/server/src/rekey-main.ts",
  "apps/server/src/load-account-chart-main.ts",
  "apps/server/src/db/migrate-main.ts",
  "apps/web/src/main.tsx",
  "packages/client/scripts/generate.ts",
  "scripts/turbo.ts",
  // Test support: fakes and fixtures, used only by the tests.
  "scripts/testing/**",
];

/** The coverage settings of one run: its parts' files, and each part's floor over the files in its folder. */
export function coverageOf(run: Run): { include: string[]; exclude: string[]; thresholds: Record<string, Floor> } {
  const parts = PARTS.filter((part) => part.run === run);
  return {
    include: parts.flatMap((part) => part.include),
    exclude: [...COVERAGE_EXCLUDE],
    thresholds: Object.fromEntries(parts.map((part) => [`${part.folder}/**`, { ...part.floor }])),
  };
}
