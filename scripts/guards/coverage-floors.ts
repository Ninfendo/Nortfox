// SPDX-License-Identifier: AGPL-3.0-only

// Keeps the coverage of the two Vitest runs whole (plan 2.18, D43): each
// source file is measured by exactly one part of vitest.floors.ts, so by one
// run, inside that part's folder, and no part's floor goes below the floor
// its package had (docs/decisions/0010-quality-gates.md).

import { matchesGlob } from "node:path";
import type { Floor, Part } from "../../vitest.floors.ts";

const MEASURES = ["statements", "branches", "functions", "lines"] as const;

/** Whether `pattern` names only files inside `folder`. */
const isInside = (pattern: string, folder: string): boolean => pattern.startsWith(`${folder}/`);

/**
 * The problems with who measures which file: a file that no part measures, a
 * file that two parts measure, and a part whose list names files outside its
 * folder. `files` are paths from the repository root, with forward slashes.
 */
export function ownerProblems(parts: readonly Part[], files: readonly string[]): string[] {
  const problems: string[] = [];
  for (const part of parts) {
    for (const pattern of part.include.filter((found) => !isInside(found, part.folder))) {
      problems.push(`${part.folder} measures ${pattern}, outside its folder.`);
    }
  }
  for (const file of files) {
    const owners = parts.filter((part) => part.include.some((pattern) => matchesGlob(file, pattern)));
    if (owners.length === 0) {
      problems.push(`${file} is in no run's coverage. Give its folder to one run in vitest.floors.ts.`);
    } else if (owners.length > 1) {
      problems.push(`${file} is in the coverage of ${owners.map((owner) => owner.folder).join(" and ")}. Give it to one of them.`);
    }
  }
  return problems;
}

/**
 * The problems with the floors: a part's floor below the one its package had
 * before, in any measure, and a part whose package had none. `before` is keyed
 * by package folder; a part takes the floor of the longest key that holds it.
 */
export function floorProblems(parts: readonly Part[], before: Readonly<Record<string, Floor>>): string[] {
  const problems: string[] = [];
  for (const part of parts) {
    const key = Object.keys(before)
      .filter((folder) => part.folder === folder || isInside(part.folder, folder))
      .sort((a, b) => b.length - a.length)[0];
    const old = key === undefined ? undefined : before[key];
    if (old === undefined) {
      problems.push(`${part.folder} has no floor before it in the guard. Add its package with its floor.`);
      continue;
    }
    for (const measure of MEASURES) {
      if (part.floor[measure] < old[measure]) {
        problems.push(`${part.folder}: the ${measure} floor is ${String(part.floor[measure])}, below ${String(old[measure])}.`);
      }
    }
  }
  return problems;
}
