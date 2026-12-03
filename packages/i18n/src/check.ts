// SPDX-License-Identifier: AGPL-3.0-only

// The guard on the catalogues. It reads the loaded values, so a text that
// the source writes with a JavaScript escape is read as the character it
// makes. Its test runs it on the real catalogues, which must pass, and on a
// failing fixture for each problem. It lives in this package, not in the
// repository's scripts, which may import only the contract and the engine.
//
// It finds:
// - a key that only one catalogue has (the type check finds it too, in
//   catalogue/en.ts);
// - a text whose placeholders differ between the catalogues, or whose shape
//   differs: a plain text in one and a count text in the other;
// - a text that is neither a plain text nor a count text with exactly the
//   forms one and other;
// - an empty text, also one of spaces alone;
// - a brace that is no placeholder, which would show as it is;
// - a dash that the texts never use: the figure dash, the en dash, the em
//   dash, the horizontal bar, the two- and three-em dashes, and their
//   presentation forms (docs/design/README.md). The texts use the
//   hyphen-minus, "till" in a range, or a comma;
// - a character reference, such as &ndash; or &#8211;. A text is plain
//   text: a screen shows a reference as it is written, and a page that took
//   the text as HTML would turn it into a character that this guard never
//   saw.

/** The dashes that no text holds. */
export const DASHES: readonly string[] = ["\u2012", "\u2013", "\u2014", "\u2015", "\u2E3A", "\u2E3B", "\uFE31", "\uFE32", "\uFE58"];

/** The names of the two catalogues in the problems. */
export interface CatalogueNames {
  readonly source: string;
  readonly target: string;
}

/** A character reference: named, decimal or hexadecimal. */
const REFERENCE = /&(?:[A-Za-z][A-Za-z0-9]*|#[0-9]+|#[xX][0-9A-Fa-f]+);/g;

/** A placeholder: a name in braces. */
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

/** A text's forms: one for a plain text, two for a count text; undefined for a value of no known shape. */
function formsOf(value: unknown): readonly string[] | undefined {
  if (typeof value === "string") {
    return [value];
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const keys = Object.keys(value).sort();
  const { one, other } = value as { readonly one?: unknown; readonly other?: unknown };
  return keys.length === 2 && keys[0] === "one" && keys[1] === "other" && typeof one === "string" && typeof other === "string" ? [one, other] : undefined;
}

/** The names of the placeholders of a text's forms, sorted, each once. */
function placeholdersOf(forms: readonly string[]): string[] {
  return [...new Set(forms.flatMap((form) => [...form.matchAll(PLACEHOLDER)].map((match) => (match as unknown as readonly [string, string])[1])))].sort();
}

/** The placeholders as a problem names them. */
function listed(names: readonly string[]): string {
  return names.length === 0 ? "none" : names.map((name) => `{${name}}`).join(", ");
}

/** The problems of one text's forms in one catalogue. */
function formProblems(key: string, language: string, forms: readonly string[]): string[] {
  const problems: string[] = [];
  if (forms.some((form) => form.trim() === "")) {
    problems.push(`"${key}" in ${language} is empty.`);
  }
  if (forms.some((form) => /[{}]/.test(form.replace(PLACEHOLDER, "")))) {
    problems.push(`"${key}" in ${language} holds a brace that is no placeholder.`);
  }
  for (const dash of DASHES) {
    if (forms.some((form) => form.includes(dash))) {
      // Every dash of the list is one UTF-16 unit.
      problems.push(`"${key}" in ${language} holds the dash U+${dash.charCodeAt(0).toString(16).toUpperCase()}.`);
    }
  }
  for (const reference of new Set(forms.flatMap((form) => form.match(REFERENCE) ?? []))) {
    problems.push(`"${key}" in ${language} holds the character reference ${reference}: a text is plain text.`);
  }
  return problems;
}

/** The problems of two catalogues of the same keys: the source, and its translation. */
export function catalogueProblems(
  source: Readonly<Record<string, unknown>>,
  target: Readonly<Record<string, unknown>>,
  names: CatalogueNames = { source: "sv", target: "en" },
): string[] {
  const problems: string[] = [];
  for (const key of Object.keys(source).filter((each) => !Object.hasOwn(target, each))) {
    problems.push(`"${key}" is in ${names.source} only.`);
  }
  for (const key of Object.keys(target).filter((each) => !Object.hasOwn(source, each))) {
    problems.push(`"${key}" is in ${names.target} only.`);
  }
  for (const key of Object.keys(source).filter((each) => Object.hasOwn(target, each))) {
    const sourceForms = formsOf(source[key]);
    const targetForms = formsOf(target[key]);
    for (const [language, forms] of [
      [names.source, sourceForms],
      [names.target, targetForms],
    ] as const) {
      if (forms === undefined) {
        problems.push(`"${key}" in ${language} is neither a text nor a count text with exactly one and other.`);
      }
    }
    if (sourceForms === undefined || targetForms === undefined) {
      continue;
    }
    if (sourceForms.length !== targetForms.length) {
      const shape = (forms: readonly string[]): string => (forms.length === 1 ? "a plain text" : "a count text");
      problems.push(`"${key}" is ${shape(sourceForms)} in ${names.source} and ${shape(targetForms)} in ${names.target}.`);
    }
    const sourceNames = placeholdersOf(sourceForms);
    const targetNames = placeholdersOf(targetForms);
    if (sourceNames.join() !== targetNames.join()) {
      problems.push(`"${key}" has the placeholders ${listed(sourceNames)} in ${names.source} and ${listed(targetNames)} in ${names.target}.`);
    }
    problems.push(...formProblems(key, names.source, sourceForms), ...formProblems(key, names.target, targetForms));
  }
  return problems;
}
