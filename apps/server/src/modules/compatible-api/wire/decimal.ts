// SPDX-License-Identifier: AGPL-3.0-only

// An exact decimal of the compatible surface (decision 5; plan 2.10): an
// integer of any size, as a bigint, and the places after its point. It is
// never a JavaScript number, so an amount or a rate keeps every digit. This
// is the writer's half: the writer gives each one as a JSON number from its
// text (wire/json.ts). The reader's half, which reads one from a number's
// own text within the bounds of plan D51, comes with slice 2e's part 2.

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
