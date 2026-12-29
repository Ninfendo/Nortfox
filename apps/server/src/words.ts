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

/** The most parts of a list that a refusal names. */
export const MOST_NAMED = 10;

/** The parts of a list that a wrong file may have made long, in a sentence that stays short: the first ten, and how many more there are. */
export function firstInWords(parts: readonly (string | number)[]): string {
  const more = parts.length - MOST_NAMED;
  return more > 0 ? `${parts.slice(0, MOST_NAMED).join(", ")} and ${String(more)} more` : inWords(parts);
}
