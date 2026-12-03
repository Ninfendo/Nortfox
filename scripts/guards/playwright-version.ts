// SPDX-License-Identifier: AGPL-3.0-only

// The browser run's tools fit together only at one version each (plan 2.19):
// CI installs Chromium's headless shell with the root's Playwright, and the
// shell fits exactly one playwright-core, so the lockfile holds one, and one
// playwright of the same version. @vitest/browser-playwright needs exactly
// its own Vitest version, and @vitest/coverage-v8 is kept with them, so the
// catalog gives all three one version and the lockfile installs only that.

/** The versions of each package that the lockfile installs, from the keys of its packages and snapshots. */
function lockedVersions(lockfile: string): Map<string, string[]> {
  const found = new Map<string, Set<string>>();
  for (const [, name, version] of lockfile.matchAll(/^ {2}'?((?:@[^/@'\s]+\/)?[^/@'\s]+)@([^'(:\s]+)/gm)) {
    if (name !== undefined && version !== undefined) {
      found.set(name, (found.get(name) ?? new Set()).add(version));
    }
  }
  return new Map([...found].map(([name, versions]) => [name, [...versions].sort()]));
}

/** The versions that the default catalog of pnpm-workspace.yaml gives. */
function catalogVersions(workspace: string): Map<string, string> {
  const block = /^catalog:\n((?: {2}.*\n?)*)/m.exec(workspace)?.[1] ?? "";
  return new Map(
    [...block.matchAll(/^ {2}"?([^":\s]+)"?: (\S+)$/gm)].map(([, name, version]) => [name ?? "", version ?? ""]),
  );
}

const listed = (versions: readonly string[]): string => versions.join(" and ");

export function playwrightProblems(lockfile: string, workspace: string): string[] {
  const problems: string[] = [];
  const locked = lockedVersions(lockfile);

  const core = locked.get("playwright-core") ?? [];
  const playwright = locked.get("playwright") ?? [];
  if (core.length === 0) {
    problems.push("pnpm-lock.yaml holds no playwright-core. The browser run needs it.");
  } else {
    if (core.length > 1) {
      problems.push(`pnpm-lock.yaml holds playwright-core ${listed(core)}. Keep one, so the installed shell fits it.`);
    }
    if (listed(playwright) !== listed(core)) {
      problems.push(`pnpm-lock.yaml holds playwright ${listed(playwright)}, but playwright-core ${listed(core)}. Keep one version of both.`);
    }
  }

  const catalog = catalogVersions(workspace);
  const vitest = catalog.get("vitest");
  if (vitest === undefined) {
    problems.push("The catalog gives no version of vitest.");
    return problems;
  }
  for (const name of ["@vitest/browser-playwright", "@vitest/coverage-v8", "vitest"]) {
    const given = catalog.get(name);
    if (given !== vitest) {
      problems.push(`The catalog gives ${name} ${given ?? "no version"}, but vitest ${vitest}. They must be the same version.`);
    }
    const versions = locked.get(name) ?? [];
    if (listed(versions) !== vitest) {
      problems.push(`pnpm-lock.yaml holds ${name} ${listed(versions) || "no version"}, but vitest ${vitest}. Keep the one version of vitest.`);
    }
  }
  return problems;
}
