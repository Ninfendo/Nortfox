// SPDX-License-Identifier: AGPL-3.0-only

// The template format of a chart, nortfox-account-chart/1: one JSON file
// (reference-data/README.md, The template format). A template that is loaded
// can never be changed, so the reader refuses what it does not know and what
// says two things: a key that the format does not have, a key that stands
// twice in one object, a number that stands twice, and an SRU code of an
// account that is not there. The rules of each field are those of the tables
// that the template goes into (db/migrations/0027_accounts.sql), and an
// account's name also follows the contract's own rule for it.
//
// The file may come from a third party. So a refusal names the place of each
// fault, by its pointer and its account's number, and never a text of the
// file (chart-file.ts).

import { accountDescription, charactersNotAllowed, fieldIssues, jsonPointer, noNul, noOuterSpace, notBlank, singleLine, wellFormed } from "@nortfox/contract";
import { z } from "zod";
import { fieldWords } from "./api/problem.ts";
import { parseJsonBytes } from "./api/v1.ts";
import { ChartFileRefusal, checkFileSize } from "./chart-file.ts";
import { firstInWords } from "./words.ts";

/** The format's name and version, the value of a template's `format`. */
export const TEMPLATE_FORMAT = "nortfox-account-chart/1";

/** The forms of the income tax return that a template may have a set of SRU codes for. */
export const TAX_FORMS = ["INK2", "INK3", "INK4", "NE"] as const;

export type TaxForm = (typeof TAX_FORMS)[number];

/** The largest number of an account, and so the most accounts of a chart. */
const NUMBER_MAX = 9999;

/** The largest whole number of PostgreSQL's integer, and the largest SRU code. */
const SRU_MAX = 2_147_483_647;

/** An account of a template. */
export interface ChartAccount {
  readonly number: number;
  readonly description: string;
  /** Whether it starts active in a year that is filled from the template. */
  readonly active: boolean;
  readonly sru: number | null;
  readonly vatCode: string | null;
  /** Whether the publisher marks it as not for a company under K2. */
  readonly notForK2: boolean;
}

/** A set of SRU codes: the codes that the accounts get in a company that gives this form. */
export interface SruSet {
  readonly form: TaxForm;
  readonly codes: readonly { readonly number: number; readonly sru: number }[];
}

/** A chart as a file gives it, with where it comes from. */
export interface AccountChart {
  readonly source: ChartSource;
  readonly accounts: readonly ChartAccount[];
  readonly sruSets: readonly SruSet[];
}

/** A check with words of the command's own, which go on from the place of the fault. */
function own(words: string): { params: { words: string } } {
  return { params: { words } };
}

/** A text of the provenance: on one line, with no space first or last. */
function lineOfText(): z.ZodString {
  return z.string().min(1).check(noNul(), wellFormed(), singleLine(), noOuterSpace());
}

/** Whether `day` is a day of the calendar, written as YYYY-MM-DD. The year 0000 is none, for PostgreSQL either. */
function isDay(day: string): boolean {
  return !day.startsWith("0000") && z.iso.date().safeParse(day).success;
}

/** The check that a text of several lines holds no control character but its line breaks. */
const linesOfText = singleLine();

/** The most characters of a chart's name. */
const NAME_MAX = 100;

/** The most characters of a name before it is put in NFC, which one of NAME_MAX never has: a character is at most four before. To put a text in NFC can take time that grows with the square of its length, and a text of 5 MB would take hours. */
const NAME_WRITTEN_MAX = 1000;

/**
 * Where a chart comes from, as a template holds it and as the command's
 * arguments give it for a spreadsheet. A name is kept in NFC, so two that
 * look the same are the same.
 */
export const ChartSource = z.strictObject({
  name: z
    .string()
    .refine((name) => name.length <= NAME_WRITTEN_MAX, { ...own(`must be at most ${String(NAME_MAX)} characters long.`), abort: true })
    .normalize("NFC")
    .min(1)
    .max(NAME_MAX)
    .check(noNul(), wellFormed(), singleLine(), noOuterSpace()),
  versionLabel: lineOfText(),
  publisher: lineOfText(),
  sourceAddress: lineOfText(),
  fetchedOn: z.string().refine(isDay, own("is not a day written as YYYY-MM-DD.")),
  terms: z
    .string()
    .min(1)
    .check(noNul(), wellFormed(), noOuterSpace(), notBlank())
    .refine((terms) => z.string().check(linesOfText).safeParse(terms.replaceAll(/[\r\n]/g, "")).success, own("holds a control character other than a line break.")),
  numbering: z.enum(["bas", "other"]),
});

export type ChartSource = z.infer<typeof ChartSource>;

/** The number of an account as a key of a set of SRU codes. */
const NUMBER_KEY = /^[1-9][0-9]{0,3}$/;

/** A template file, for an install whose VAT codes are `vatCodes`. */
function templateFile(vatCodes: readonly string[]) {
  const sru = z.int().min(1).max(SRU_MAX);
  const codes = z.record(z.string().regex(NUMBER_KEY), sru).optional();
  return z.strictObject({
    format: z.literal(TEMPLATE_FORMAT),
    ...ChartSource.shape,
    accounts: z
      .array(
        z.strictObject({
          number: z.int().min(1).max(NUMBER_MAX),
          description: accountDescription(),
          active: z.boolean(),
          sru: sru.optional(),
          vatCode: z.enum(vatCodes).optional(),
          notForK2: z.boolean().optional(),
        }),
      )
      .min(1),
    sruSets: z.strictObject({ INK2: codes, INK3: codes, INK4: codes, NE: codes }).optional(),
  });
}

/** The format's own keys. */
const KEYS: ReadonlySet<string> = new Set(["format", "accounts", "sruSets", ...Object.keys(ChartSource.shape), "number", "description", "active", "sru", "vatCode", "notForK2", ...TAX_FORMS]);

/** A key of digits, with the signs of a number that is written wrong. */
const DIGITS = /^[0-9.,+-]{1,40}$/;

/** Whether a key may be shown: one of the format's own, or one of digits. Any other may be an account's name that stands where a key belongs. */
function isShown(key: PropertyKey): boolean {
  return typeof key === "number" || KEYS.has(String(key)) || DIGITS.test(String(key));
}

/** A pointer into the file, with a question mark for each key that is not shown. */
function pointerOf(path: readonly PropertyKey[]): string {
  return jsonPointer(path.map((segment) => (isShown(segment) ? segment : "?")));
}

/** Says which key of an object each key is that is not shown, so the operator finds it. None is said when a key there is a number: JSON.parse puts those first, and not where they stand. */
function placesOfKeys(object: unknown): (key: string) => string {
  const keys = Object.keys(Object(object) as object);
  const places = new Map(keys.some((key) => /^[0-9]+$/.test(key)) ? [] : keys.map((key, index) => [key, index + 1]));
  return (key) => {
    const place = isShown(key) ? undefined : places.get(key);
    return place === undefined ? "" : `, key ${String(place)} of its object,`;
  };
}

/** Where a fault is, as the sentence about it starts. */
type Place = (path: readonly PropertyKey[]) => string;

/** A character by its number in Unicode, as U+00AD: many do not show, and one that does could be a terminal's own command. */
export function codePointOf(character: string): string {
  return `U+${Number(character.codePointAt(0)).toString(16).toUpperCase().padStart(4, "0")}`;
}

/** What an issue of zod says, in sentences that start with its place: in words of the command's own where the API's do not fit a file, else in the API's. */
function sentencesOf(issue: z.core.$ZodIssue, place: Place): string[] {
  if (issue.code === "unrecognized_keys") {
    const placeOfKey = placesOfKeys(issue.input);
    return issue.keys.map((key) => `${place([...issue.path, key])}${placeOfKey(key)} is not part of the template format.`);
  }
  if (issue.code === "invalid_key") {
    return [`${place(issue.path)} is not the number of an account.`];
  }
  const { words, text }: Readonly<Record<string, unknown>> = (issue.code === "custom" ? issue.params : undefined) ?? {};
  if (typeof words === "string") {
    return [`${place(issue.path)} ${words}`];
  }
  if (text === "characters-not-allowed") {
    return [`${place(issue.path)} holds characters that are not allowed (${firstInWords(charactersNotAllowed(String(issue.input)).map(codePointOf))}). reference-data/README.md lists the ones that are.`];
  }
  return fieldIssues([issue]).map((found) => fieldWords(found, place(issue.path), "en"));
}

/** Everything that a failed parse found, each fault once, in sentences that start with its place. The parse has to keep the input of each fault (reportInput). */
export function faultsOf(error: z.ZodError, place: Place): string[] {
  return [...new Set(error.issues.flatMap((issue) => sentencesOf(issue, place)))];
}

/** How deep the format goes: an account's field, and an account's code in a set. */
const DEPTH = 3;

/** The keys that stand more than once in one object of `text`, which is JSON: JSON.parse keeps the last value of each and says nothing. What stands deeper than the format goes is refused as a whole, so no key is looked for there. */
function repeatedKeys(text: string): string[] {
  const found: string[] = [];
  // Where the reader is: a key or an index in each object and array that it is inside, and the keys that each of them has had, as deep as they are looked for.
  const path: (string | number)[] = [];
  const keys: (Set<string> | undefined)[] = [];
  let read = "";
  for (const [token] of text.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\]:,]/g)) {
    const at = path.at(-1);
    if (token === "{" || token === "[") {
      path.push(0);
      keys.push(path.length <= DEPTH ? new Set() : undefined);
    } else if (token === "}" || token === "]") {
      path.pop();
      keys.pop();
    } else if (token === ":") {
      const had = keys.at(-1);
      if (had !== undefined) {
        const key = JSON.parse(read) as string;
        path[path.length - 1] = key;
        if (had.has(key)) {
          found.push(`The field ${pointerOf(path)} stands more than once.`);
        }
        had.add(key);
      }
    } else if (token !== ",") {
      read = token;
    } else if (typeof at === "number") {
      path[path.length - 1] = at + 1;
    }
  }
  return found;
}

/** Each number that more than one account has, with the place of each. */
function repeatedNumbers(accounts: readonly { readonly number: number }[]): string[] {
  const places = Map.groupBy(accounts.keys(), (index) => accounts[index]?.number);
  return [...places]
    .filter(([, indexes]) => indexes.length > 1)
    .map(([number, indexes]) => `Account ${String(number)} stands more than once: ${firstInWords(indexes.map((index) => `/accounts/${String(index)}`))}.`);
}

/** Throws when there is a problem. */
function refuseAny(problems: readonly string[]): void {
  if (problems.length > 0) {
    throw new ChartFileRefusal(problems);
  }
}

/** What a template file holds, as far as that it is one: JSON that names the format. It throws a ChartFileRefusal for any other file. */
export function openChartTemplate(file: Uint8Array): unknown {
  checkFileSize(file);
  let value: unknown;
  try {
    value = parseJsonBytes(file);
  } catch {
    // The parser's own message quotes the text around the fault.
    throw new ChartFileRefusal(["The file is neither a spreadsheet (.xlsx) nor a chart template: it is not JSON in UTF-8."]);
  }
  if (!z.looseObject({ format: z.literal(TEMPLATE_FORMAT) }).safeParse(value).success) {
    throw new ChartFileRefusal([`The file is not a chart template: its format is not "${TEMPLATE_FORMAT}".`]);
  }
  return value;
}

/** Reads a template file, for an install whose VAT codes are `vatCodes`. It throws a ChartFileRefusal with every fault that it finds. */
export function readChartTemplate(file: Uint8Array, vatCodes: readonly string[]): AccountChart {
  const value = openChartTemplate(file);
  // Counted before the accounts are looked at one by one: a file of 5 MB has room for a million wrong ones.
  if (accountsIn(value).length > NUMBER_MAX) {
    throw new ChartFileRefusal([`The field /accounts holds more than ${String(NUMBER_MAX)} accounts, and there are no more numbers.`]);
  }
  refuseAny(repeatedKeys(new TextDecoder().decode(file)));
  const parsed = templateFile(vatCodes).safeParse(value, { reportInput: true });
  if (!parsed.success) {
    throw new ChartFileRefusal(faultsOf(parsed.error, placeIn(value)));
  }
  const { name, versionLabel, publisher, sourceAddress, fetchedOn, terms, numbering, accounts, sruSets } = parsed.data;
  const numbers = new Set(accounts.map((account) => String(account.number)));
  const sets = TAX_FORMS.flatMap((form) => {
    const codes = sruSets?.[form];
    return codes === undefined ? [] : [{ form, codes: Object.entries(codes) }];
  });
  refuseAny([
    ...repeatedNumbers(accounts),
    ...sets.flatMap(({ form, codes }) => codes.filter(([number]) => !numbers.has(number)).map(([number]) => `The field ${pointerOf(["sruSets", form, number])} names no account of the file.`)),
  ]);
  return {
    source: { name, versionLabel, publisher, sourceAddress, fetchedOn, terms, numbering },
    accounts: accounts.map(({ sru = null, vatCode = null, notForK2 = false, ...account }) => ({ ...account, sru, vatCode, notForK2 })),
    sruSets: sets.map(({ form, codes }) => ({ form, codes: codes.map(([number, sru]) => ({ number: Number(number), sru })) })),
  };
}

/** A template as far as its accounts and their numbers can be read, whatever else is wrong with it. */
const ACCOUNTS = z.looseObject({ accounts: z.array(z.unknown()) });
const NUMBERED = z.looseObject({ number: z.int() });

function accountsIn(template: unknown): readonly unknown[] {
  return ACCOUNTS.safeParse(template).data?.accounts ?? [];
}

/** The places of a template: the field's pointer, and the number of its account, but for the number's own field. */
function placeIn(template: unknown): Place {
  // Read once for each account, and not for each of its faults: one account may have hundreds of thousands of keys, each of them a fault.
  const numbers = accountsIn(template).map((account) => NUMBERED.safeParse(account).data?.number);
  return (path) => {
    const [list, index, field] = path;
    const number = list === "accounts" && typeof index === "number" && field !== undefined && field !== "number" ? numbers[index] : undefined;
    return `The field ${pointerOf(path)}${number === undefined ? "" : ` (account ${String(number)})`}`;
  };
}
