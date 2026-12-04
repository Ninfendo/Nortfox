// SPDX-License-Identifier: AGPL-3.0-only

// An exact decimal of the compatible surface (decision 5; plan 2.10): an
// integer of any size, as a bigint, and the places after its point. It is
// never a JavaScript number, so an amount or a rate keeps every digit. The
// writer gives each one as a JSON number from its text (wire/json.ts).
//
// The reader takes a number's own text by the JSON number grammar of
// RFC 8259, exponents included, so 1e2 is 100, and reads it exactly, within
// the bounds of plan D51: at most 34 significant digits, the precision of
// decimal128, and no significant digit more than 34 places before or after
// the point; the exponent's text holds at most 6 digits. It checks the text
// before it builds any bigint, keeping the exponent as a count of places,
// so a body of a few bytes such as 1e999999999, or a number of 100,000
// digits, costs one pass over its text and never stalls the one Node
// process. A text past the bounds is refused, as one that is no number is.

/** A number by the JSON grammar: its sign, its whole part, its fraction, and its exponent's sign and digits. */
const NUMBER = /^(-?)(0|[1-9][0-9]*)(?:[.]([0-9]+))?(?:[eE]([+-]?)([0-9]+))?$/;

/** The bounds of plan D51. */
const MOST_DIGITS = 34;
const MOST_PLACES = 34;
const MOST_EXPONENT_DIGITS = 6;

/** The index of the last digit of `digits` that is not 0, from `from` on. */
function lastNonZero(digits: string, from: number): number {
  let index = digits.length - 1;
  while (index > from && digits[index] === "0") {
    index -= 1;
  }
  return index;
}

/** An exact decimal: `unscaled` × 10^-`scale`. */
export class ExactDecimal {
  /** The digits, with the sign, as one integer. */
  readonly unscaled: bigint;
  /** How many of the digits come after the point. */
  readonly scale: number;

  private constructor(unscaled: bigint, scale: number) {
    this.unscaled = unscaled;
    this.scale = scale;
  }

  /** The decimal `unscaled` × 10^-`scale`, such as 12500n and 2 for 125.00. */
  static of(unscaled: bigint, scale: number): ExactDecimal {
    if (!Number.isSafeInteger(scale) || scale < 0) {
      throw new RangeError(`An exact decimal's scale is a whole number of places, 0 or more, not ${String(scale)}.`);
    }
    return new ExactDecimal(unscaled, scale);
  }

  /** An amount in öre as an exact decimal in kronor, with its two places. */
  static fromOre(ore: bigint): ExactDecimal {
    return new ExactDecimal(ore, 2);
  }

  /**
   * The decimal that `text` writes by the JSON number grammar, or undefined
   * for a text that is no such number, or one past the bounds of plan D51.
   */
  static parse(text: string): ExactDecimal | undefined {
    const parts = NUMBER.exec(text);
    if (parts === null) {
      return undefined;
    }
    const [, sign = "", whole = "", fraction = "", exponentSign = "", exponentDigits = ""] = parts;
    if (exponentDigits.length > MOST_EXPONENT_DIGITS) {
      return undefined;
    }
    const exponent = Number(`${exponentSign}${exponentDigits || "0"}`);
    const digits = `${whole}${fraction}`;
    const first = digits.search(/[1-9]/);
    if (first < 0) {
      return new ExactDecimal(0n, 0);
    }
    const last = lastNonZero(digits, first);
    // The place of a digit: 0 for the ones, 1 for the tens, -1 for the tenths.
    const highest = whole.length - 1 - first + exponent;
    const lowest = whole.length - 1 - last + exponent;
    if (last - first + 1 > MOST_DIGITS || highest >= MOST_PLACES || lowest < -MOST_PLACES) {
      return undefined;
    }
    const significant = BigInt(`${sign}${digits.slice(first, last + 1)}`);
    return lowest >= 0 ? new ExactDecimal(significant * 10n ** BigInt(lowest), 0) : new ExactDecimal(significant, -lowest);
  }

  /**
   * The value as a JSON number's text: the shortest form, with no trailing
   * zero after the point, no exponent and no sign for zero, such as 125,
   * 200.5 and 100.13.
   */
  toJSONText(): string {
    let { unscaled, scale } = this;
    while (scale > 0 && unscaled % 10n === 0n) {
      unscaled /= 10n;
      scale -= 1;
    }
    const sign = unscaled < 0n ? "-" : "";
    const digits = (unscaled < 0n ? -unscaled : unscaled).toString();
    if (scale === 0) {
      return `${sign}${digits}`;
    }
    const padded = digits.padStart(scale + 1, "0");
    return `${sign}${padded.slice(0, -scale)}.${padded.slice(-scale)}`;
  }
}
