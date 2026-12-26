// SPDX-License-Identifier: AGPL-3.0-only

// The amount form on screen (issue #13; plan 2.3, D5, D47 and D48). An
// amount is a bigint of its currency's minor unit, never a JavaScript number
// (docs/decisions/0005-money.md). It is written in one of Talformat's two
// forms, space-comma (-1 234,50) or comma-point (-1,234.50), by NortFox's own
// string work on the bigint: never Intl's output, which writes U+2212 for
// sv-SE. The minor unit comes from ISO 4217 (iso-4217.ts), as decision 5
// says, not from Intl's currency data, which differs from ISO 4217 for some
// currencies. The minus is the hyphen-minus U+002D in both forms, since a
// typographic minus pastes into a spreadsheet as text. A currency's code
// follows the amount, as in 420,00 EUR; SEK is left out when the caller says
// that everything is SEK. Files and exports never call these forms: they
// keep their own fixed formats.
//
// The sign between thousands of space-comma is the owner's choice of
// 2026-12-03 (plan D47; issue #13, open point 10). Plan D47 asked for the
// space that every checked spreadsheet reads as a number, and the paste
// check below found none: Excel set to Swedish read only the plain space
// U+0020, and Google Sheets set to Sweden read no grouped amount with any of
// the three spaces. So on a screen the gap between thousands comes from the
// layout, never from a character: each group of three after the first is its
// own span with a left margin of about 0.25em (slice 2d, part 5). A copied
// amount then holds the digits with no group sign, as -1234567,89, which
// Excel and Google Sheets set to Swedish read as a number: the gap check
// passed 56 of 56 pastes (docs/design/rules.md, section 1). The text form
// that formatAmount writes is for texts outside the screens, such as the
// server's problem details, MCP answers and mails, and keeps the plain space
// U+0020. comma-point does not change: its group sign is the comma, which
// both spreadsheets set to English read.
//
// The paste check ran on 2026-12-03, with made-up amounts only. A browser
// copied each amount cell as a person does, and its two clipboard flavours,
// text/html and text/plain, were pasted into each spreadsheet. A cell passes
// when the spreadsheet reads it as a number with the right value; "text"
// means that it kept the cell as text. Seven amounts per candidate's row:
// 1 234,50, -1 234,50, 1 234, -1 234, 1 234 567,89, -1 234 567,89 and -5,00,
// each in its form. The U+2212 row held one amount per candidate, with U+2212
// as its minus: −1 234,50 with each of the three spaces, and −1,234.50.
//
// Excel 16.0.20625.20142, on Windows 11 set to English (US), by a paste of
// what Chromium 159 (the build of Playwright 1.65.1) copied: in the Swedish
// pass with Excel's own number signs set to a decimal comma, in the English
// pass with the system's.
//
// | Form        | Group  | Minus  | Excel sv, HTML | Excel sv, text | Excel en, HTML | Excel en, text |
// | ----------- | ------ | ------ | -------------- | -------------- | -------------- | -------------- |
// | space-comma | U+0020 | U+002D | pass           | pass           | text           | text           |
// | space-comma | U+00A0 | U+002D | text (1)       | pass (2)       | text           | text           |
// | space-comma | U+202F | U+002D | text (1)       | text (1)       | text           | text           |
// | comma-point | U+002C | U+002D | text (3)       | text (3)       | pass           | pass           |
// | both forms  | any    | U+2212 | text           | text           | text           | text           |
//
// Google Sheets on the web, by a paste with Control+V of what Chrome 157 on
// the same laptop copied, in a scratch sheet whose locale was set to Sweden
// and then to the United States, deleted after. Google Sheets shows no
// version number.
//
// | Form        | Group  | Minus  | Sheets sv, HTML | Sheets sv, text | Sheets en, HTML | Sheets en, text |
// | ----------- | ------ | ------ | --------------- | --------------- | --------------- | --------------- |
// | space-comma | U+0020 | U+002D | text (1)        | text (1)        | text            | text            |
// | space-comma | U+00A0 | U+002D | text (1)        | text (1)        | text            | text            |
// | space-comma | U+202F | U+002D | text (1)        | text (1)        | text            | text            |
// | comma-point | U+002C | U+002D | text (4)        | text (4)        | pass            | pass            |
// | both forms  | any    | U+2212 | text            | text            | text            | text            |
//
// (1) But -5,00, which has no group sign, passes. (2) Chromium writes U+00A0
// as U+0020 in text/plain, and keeps U+00A0 in text/html. (3) And 1,234 and
// -1,234 became the numbers 1.234 and -1.234: a wrong value with no sign of
// it. (4) And 1,234 and -1,234 became the numbers 1.234 and -1.234, and -5.00
// became the time -05:00, the number -0.2083: wrong values with no sign of
// them. The hyphen-minus pasted as a minus wherever the rest of the amount
// was read; U+2212 stayed text everywhere. LibreOffice was not checked: none
// was at hand.
//
// The parser reads one form (D48). space-comma takes a decimal comma, or a
// decimal point when the text has no comma, and a plain, a no-break or a
// narrow no-break space between groups of three. comma-point takes a decimal
// point and a comma between groups of three. Both take the hyphen-minus and
// U+2212 before the digits. A text that both forms take but read as two
// different amounts is refused in both, as ambiguous: in a currency with
// three decimals, 1,234 is 1.234 in one form and 1234 in the other. So no
// text means two amounts.

import { MINOR_UNITS } from "./iso-4217.ts";
import { NUMBER_FORMS, type NumberForm } from "./number-form.ts";

/** The minus of a negative amount, in both forms: the hyphen-minus. */
export const MINUS = "\u002D";

/**
 * The sign between groups of three digits, per form, in the text form. space-comma's is the plain
 * space U+0020, for texts outside the screens: problem details, MCP answers and mails. A screen
 * shows space-comma's gap by layout, with no character, so a copied amount pastes as a number
 * (the owner's choice of 2026-12-03, above; slice 2d, part 5). comma-point's is the comma, on screens too.
 */
export const GROUP_SIGNS: Readonly<Record<NumberForm, string>> = { "space-comma": "\u0020", "comma-point": "," };

/** The decimal sign, per form. */
export const DECIMAL_SIGNS: Readonly<Record<NumberForm, string>> = { "space-comma": ",", "comma-point": "." };

export type AmountFormatErrorCode = "not-a-bigint" | "not-a-string" | "unknown-currency" | "bad-format" | "too-many-decimals" | "ambiguous";

/** Thrown when a value is not an amount, or a text reads as none. `code` says why. */
export class AmountFormatError extends Error {
  override readonly name = "AmountFormatError";
  readonly code: AmountFormatErrorCode;

  constructor(code: AmountFormatErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** A currency's code, as ISO 4217 writes it. */
const CURRENCY_CODE = /^[A-Z]{3}$/u;

/** How many decimals `currency` has, from ISO 4217 (iso-4217.ts): 2 for SEK, 0 for JPY, 3 for KWD. */
export function minorUnits(currency: string): number {
  if (!CURRENCY_CODE.test(currency)) {
    throw new AmountFormatError("unknown-currency", `"${currency}" is not a currency code: three capital letters, as ISO 4217 writes it.`);
  }
  const decimals = MINOR_UNITS.get(currency);
  if (decimals === undefined) {
    throw new AmountFormatError("unknown-currency", `"${currency}" is not a currency of ISO 4217 with a minor unit.`);
  }
  return decimals;
}

function assertForm(form: string): asserts form is NumberForm {
  if (!(NUMBER_FORMS as readonly string[]).includes(form)) {
    throw new Error(`"${form}" is not a number form: space-comma or comma-point.`);
  }
}

function assertMinor(value: unknown): asserts value is bigint {
  if (typeof value !== "bigint") {
    throw new AmountFormatError("not-a-bigint", "An amount is a bigint of its currency's minor unit, not a number.");
  }
}

function assertText(value: unknown): asserts value is string {
  if (typeof value !== "string") {
    throw new AmountFormatError("not-a-string", "An amount to read is a string.");
  }
}

/** What a caller says of the amounts it shows. */
export interface AmountOptions {
  /** Everything on the screen is SEK, so an amount in SEK leaves its code out. A foreign currency keeps its code. */
  readonly allSek?: boolean;
}

/** `minor` in `form`, cut before each group of three digits after the first: the minus stands in the first piece, the decimals in the last. */
function groupsOf(minor: bigint, currency: string, form: NumberForm): string[] {
  assertMinor(minor);
  assertForm(form);
  const decimals = minorUnits(currency);
  const negative = minor < 0n;
  const digits = (negative ? -minor : minor).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = decimals === 0 ? "" : `${DECIMAL_SIGNS[form]}${digits.slice(digits.length - decimals)}`;
  return `${negative ? MINUS : ""}${whole}`.split(/\B(?=(?:[0-9]{3})+$)/u).map((group, at, groups) => (at === groups.length - 1 ? `${group}${fraction}` : group));
}

/** What follows an amount: its currency's code, unless `options.allSek` leaves SEK out. */
function codeAfter(currency: string, options: AmountOptions): string {
  return options.allSek === true && currency === "SEK" ? "" : ` ${currency}`;
}

/** Writes `minor`, in `currency`'s minor unit, in `form`, with the currency's code after it unless `options.allSek` leaves SEK out. */
export function formatAmount(minor: bigint, currency: string, form: NumberForm, options: AmountOptions = {}): string {
  return `${groupsOf(minor, currency, form).join(GROUP_SIGNS[form])}${codeAfter(currency, options)}`;
}

/**
 * The pieces of an amount on a screen, which draws a gap between them by
 * layout, with no character there: in space-comma one for each group of
 * three, the first with the minus, the last with the decimals and the
 * currency's code. comma-point has no gap, so its amount is one piece.
 */
export function amountOnScreen(minor: bigint, currency: string, form: NumberForm, options: AmountOptions = {}): readonly string[] {
  const groups = groupsOf(minor, currency, form);
  const pieces = form === "space-comma" ? groups : [groups.join(GROUP_SIGNS[form])];
  return pieces.map((piece, at) => (at === pieces.length - 1 ? `${piece}${codeAfter(currency, options)}` : piece));
}

/** What an amount field holds while it has focus: the digits with the decimal sign, no group sign and no code (D48). */
export function editableAmount(minor: bigint, currency: string, form: NumberForm): string {
  return groupsOf(minor, currency, form).join("");
}

/** Each form's text: a sign, the whole part ungrouped or in groups of three, then a decimal sign and digits. */
const PATTERNS: Readonly<Record<NumberForm, RegExp>> = {
  "space-comma": /^([-\u2212]?)(0|[1-9][0-9]{0,2}(?:[ \u00A0\u202F][0-9]{3})+|[1-9][0-9]*)(?:[,.]([0-9]+))?$/u,
  "comma-point": /^([-\u2212]?)(0|[1-9][0-9]{0,2}(?:,[0-9]{3})+|[1-9][0-9]*)(?:\.([0-9]+))?$/u,
};

/** The other form. */
const OTHER: Readonly<Record<NumberForm, NumberForm>> = { "space-comma": "comma-point", "comma-point": "space-comma" };

/** Why a text is no amount: it does not read as one, it has more decimals than the currency, or the two forms read it as two. */
export type AmountTextError = "bad-format" | "too-many-decimals" | "ambiguous";

/** What a text reads as: the amount, or why it is none. */
export type AmountReading = { readonly ok: true; readonly minor: bigint } | { readonly ok: false; readonly code: AmountTextError; readonly message: string };

function read(text: string, currency: string, decimals: number, form: NumberForm): AmountReading {
  const match = PATTERNS[form].exec(text);
  if (match === null) {
    return { ok: false, code: "bad-format", message: `"${text}" is not an amount in the form ${form}.` };
  }
  const [, sign, whole, fraction = ""] = match as unknown as [string, string, string, string | undefined];
  if (fraction.length > decimals) {
    return { ok: false, code: "too-many-decimals", message: `An amount in ${currency} has at most ${String(decimals)} decimals.` };
  }
  const magnitude = BigInt(whole.replace(/[^0-9]/gu, "")) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0"));
  return { ok: true, minor: sign === "" ? magnitude : -magnitude };
}

/**
 * What `text` reads as in `currency`'s minor unit, in `form` alone, for a
 * field that shows why a text is no amount. A text that the other form
 * reads as another amount is refused as ambiguous.
 */
export function readAmount(text: string, currency: string, form: NumberForm): AmountReading {
  assertText(text);
  assertForm(form);
  const decimals = minorUnits(currency);
  const reading = read(text, currency, decimals, form);
  const other = read(text, currency, decimals, OTHER[form]);
  if (reading.ok && other.ok && other.minor !== reading.minor) {
    return { ok: false, code: "ambiguous", message: `The text "${text}" reads as two different amounts in the two number forms, so it is refused in both.` };
  }
  return reading;
}

/** The amount that `readAmount` reads in `text`; throws the reason when it reads none. */
export function parseAmount(text: string, currency: string, form: NumberForm): bigint {
  const reading = readAmount(text, currency, form);
  if (!reading.ok) {
    throw new AmountFormatError(reading.code, reading.message);
  }
  return reading.minor;
}
