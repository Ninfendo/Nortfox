// SPDX-License-Identifier: AGPL-3.0-only

// What a step of a compatible request gives (request.ts): its value, or the
// answer of its first problem, so the request stops there and gets that one
// problem only.

import { compatibleError, type CatalogueEntry } from "./errors/catalogue.ts";
import type { CompatibleAnswer } from "./wire/json.ts";

export type Step<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly answer: CompatibleAnswer };

/** A step that passed, with its value. */
export function passes<T>(value: T): Step<T> {
  return { ok: true, value };
}

/** A step that found a problem: the answer of its row, with its message's values. */
export function fails(entry: CatalogueEntry, values: Readonly<Record<string, string>> = {}): { readonly ok: false; readonly answer: CompatibleAnswer } {
  return { ok: false, answer: compatibleError(entry, values) };
}
