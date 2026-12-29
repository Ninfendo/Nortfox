// SPDX-License-Identifier: AGPL-3.0-only

// Words for what the install's own commands print (rekey.ts,
// load-account-chart.ts), which are in English.

/** `count` of a thing, with its name in the singular or the plural. */
export function counted(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** The parts of a list, as a sentence joins them: a, b and c. */
export function inWords(parts: readonly (string | number)[]): string {
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${String(parts.at(-1))}`;
}
