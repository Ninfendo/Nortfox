// SPDX-License-Identifier: AGPL-3.0-only

// The amount form's properties, moved from the engine with the form itself
// (issue #13), for both forms of Talformat: every amount reads back as it
// was, but a text that the two forms read as two amounts, which is refused
// (below); a written amount holds no dash and no typographic
// minus; no text means two amounts (D48); and a fraction of the currency's
// minor unit is always refused, also when its extra digits are zeros. What
// a screen draws and what a field holds are the same amount as the text.

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DASHES } from "./check.ts";
import { AmountFormatError, GROUP_SIGNS, amountOnScreen, editableAmount, formatAmount, minorUnits, parseAmount } from "./amount.ts";
import { NUMBER_FORMS, type NumberForm } from "./number-form.ts";

/**
 * The wire range: a bigint of the minor unit (docs/decisions/0005-money.md),
 * with amounts under ten million drawn as often, since a bigint drawn over
 * the whole range is almost never under a million.
 */
const wire = fc.oneof(fc.bigInt({ min: -(10n ** 7n), max: 10n ** 7n }), fc.bigInt({ min: -(2n ** 63n), max: 2n ** 63n - 1n }));

/** Currencies with no, two and three decimals, and SEK. */
const currency = fc.constantFrom("SEK", "EUR", "JPY", "KWD");

const form = fc.constantFrom<NumberForm>(...NUMBER_FORMS);

/** A written amount without its currency's code, which the parser does not read. */
function digitsOf(text: string, code: string): string {
  expect(text.endsWith(` ${code}`)).toBe(true);
  return text.slice(0, -(code.length + 1));
}

/** What a parse gives: the amount, or the code of its refusal. */
function outcome(text: string, code: string, of: NumberForm): bigint | string {
  try {
    return parseAmount(text, code, of);
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return error.code;
    }
    throw error;
  }
}

/** Texts made of what an amount is made of: digits, every group sign, both decimal signs and both minus signs. */
const amountLike = fc.string({
  unit: fc.constantFrom("0", "1", "2", "3", "4", "5", "9", " ", "\u00A0", "\u202F", ",", ".", "-", "\u2212"),
  minLength: 1,
  maxLength: 16,
});

/** Texts of grouped digits, with a fraction, as a person types them in either form. */
const groupedLike = fc
  .tuple(
    fc.boolean(),
    fc.integer({ min: 1, max: 999 }),
    fc.array(fc.integer({ min: 0, max: 999 }), { maxLength: 3 }),
    fc.constantFrom(" ", ",", ".", "\u00A0", ""),
    fc.constantFrom(",", ".", ""),
    fc.string({ unit: fc.constantFrom("0", "1", "5", "9"), maxLength: 4 }),
  )
  .map(([negative, head, groups, group, decimal, fraction]) => {
    const whole = [String(head), ...groups.map((value) => String(value).padStart(3, "0"))].join(group);
    return `${negative ? "-" : ""}${whole}${decimal}${decimal === "" ? "" : fraction}`;
  });

/** Each form with each decimal sign that it reads. */
const formAndDecimalSign = fc.constantFrom<[NumberForm, string]>(["space-comma", ","], ["space-comma", "."], ["comma-point", "."]);

const digit = fc.integer({ min: 0, max: 9 }).map(String);

/** One to nine digits past a currency's decimals, all of them zeros as often as not. */
const extraDigits = fc.oneof(fc.string({ unit: fc.constant("0"), minLength: 1, maxLength: 9 }), fc.string({ unit: digit, minLength: 1, maxLength: 9 }));

/** The amounts on either side of a thousand and of a million, in a three-decimal currency, in each form. */
const BOUNDS: [bigint, "KWD", NumberForm][] = [999n, 1000n, 1234n, 999999n, 1000000n].flatMap((magnitude) =>
  [magnitude, -magnitude].flatMap((minor) => NUMBER_FORMS.map((of): [bigint, "KWD", NumberForm] => [minor, "KWD", of])),
);

/**
 * Whether space-comma writes `minor` as a text that comma-point reads as
 * another amount: in a currency with three decimals, 1,000 to 999,999 in
 * magnitude, as `1,234 KWD`, which comma-point reads as 1234 whole.
 */
function writesTwoAmounts(minor: bigint, code: string, of: NumberForm): boolean {
  const magnitude = minor < 0n ? -minor : minor;
  return of === "space-comma" && minorUnits(code) === 3 && magnitude >= 1000n && magnitude < 1000000n;
}

describe("amount form properties", () => {
  // Plan 2.3 (I13) asks that every amount reads back. Issue #13 and D48
  // refuse a text that the two forms read as two amounts, and space-comma
  // writes some three-decimal amounts so. Both cannot hold, and issue #13
  // and D48 win (issue #125): the refusal stays, in both forms, and I13 has
  // this range as its one exception. This pins it, by the bounds too.
  it("every amount of the wire range reads back as it was, in each form and currency, but a text that the two forms read as two amounts, which is refused", async () => {
    await fc.assert(
      fc.property(wire, currency, form, (minor, code, of) => {
        const read = outcome(digitsOf(formatAmount(minor, code, of), code), code, of);
        expect(read).toBe(writesTwoAmounts(minor, code, of) ? "ambiguous" : minor);
      }),
      { examples: BOUNDS },
    );
  });

  it("an amount in SEK, with SEK left out, reads back as it was", async () => {
    await fc.assert(
      fc.property(wire, form, (minor, of) => {
        expect(parseAmount(formatAmount(minor, "SEK", of, { allSek: true }), "SEK", of)).toBe(minor);
      }),
    );
  });

  it("a written amount holds no dash of the texts' list and no typographic minus", async () => {
    await fc.assert(
      fc.property(wire, currency, form, (minor, code, of) => {
        const text = formatAmount(minor, code, of);
        for (const dash of [...DASHES, "\u2212"]) {
          expect(text).not.toContain(dash);
        }
      }),
    );
  });

  it("a written amount has exactly its currency's decimals and groups of three", async () => {
    await fc.assert(
      fc.property(wire, form, (minor, of) => {
        const pattern = of === "space-comma" ? /^-?(0|[1-9][0-9]{0,2}( [0-9]{3})*),[0-9]{2}$/u : /^-?(0|[1-9][0-9]{0,2}(,[0-9]{3})*)\.[0-9]{2}$/u;
        expect(formatAmount(minor, "SEK", of, { allSek: true })).toMatch(pattern);
      }),
    );
  });

  it("a screen's pieces, with the gap between them written as a space, are the written amount, and hold no space themselves", async () => {
    await fc.assert(
      fc.property(wire, currency, form, (minor, code, of) => {
        const pieces = amountOnScreen(minor, code, of);
        expect(pieces.join(" ")).toBe(formatAmount(minor, code, of));
        expect(digitsOf(pieces.join(""), code)).not.toMatch(/\s/u);
      }),
    );
  });

  it("a field's text is the written amount with no group sign, and reads back as it was unless the two forms read it as two amounts", async () => {
    await fc.assert(
      fc.property(wire, currency, form, (minor, code, of) => {
        const text = editableAmount(minor, code, of);
        expect(text).toBe(digitsOf(formatAmount(minor, code, of), code).replaceAll(GROUP_SIGNS[of], ""));
        expect([minor, "ambiguous"]).toContain(outcome(text, code, of));
      }),
      { examples: BOUNDS },
    );
  });

  it("any space a person types between groups in the Swedish form reads the same", async () => {
    await fc.assert(
      fc.property(wire, fc.constantFrom(" ", "\u00A0", "\u202F"), (minor, typed) => {
        const text = formatAmount(minor, "SEK", "space-comma", { allSek: true }).replaceAll(" ", typed);
        expect(parseAmount(text, "SEK", "space-comma")).toBe(minor);
      }),
    );
  });

  it("a fraction of the currency's minor unit is always refused, also when its extra digits are zeros", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom("", "-", "\u2212"),
        fc.bigInt({ min: 0n }),
        currency,
        formAndDecimalSign,
        fc.string({ unit: digit, minLength: 3, maxLength: 3 }),
        extraDigits,
        (sign, whole, code, [of, decimalSign], own, extra) => {
          const text = `${sign}${whole.toString()}${decimalSign}${own.slice(0, minorUnits(code))}${extra}`;
          expect(outcome(text, code, of)).toBe("too-many-decimals");
        },
      ),
    );
  });

  it("the other form refuses it or reads the same amount: no text means two amounts", async () => {
    await fc.assert(
      fc.property(fc.oneof(amountLike, groupedLike), fc.constantFrom("SEK", "JPY", "KWD"), (text, code) => {
        const swedish = outcome(text, code, "space-comma");
        const english = outcome(text, code, "comma-point");
        if (typeof swedish === "bigint" && typeof english === "bigint") {
          expect(swedish).toBe(english);
        }
      }),
      { numRuns: 2000 },
    );
  });

  it("a text that one form reads as another amount than the other is refused in both, as ambiguous", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 999 }), fc.integer({ min: 0, max: 999 }), fc.boolean(), (head, tail, negative) => {
        const text = `${negative ? "-" : ""}${String(head)},${String(tail).padStart(3, "0")}`;
        expect(outcome(text, "KWD", "space-comma")).toBe("ambiguous");
        expect(outcome(text, "KWD", "comma-point")).toBe("ambiguous");
      }),
    );
  });

  it("any text either reads as an amount or is refused with an AmountFormatError", async () => {
    await fc.assert(
      fc.property(fc.string(), currency, form, (text, code, of) => {
        expect(["bigint", "string"]).toContain(typeof outcome(text, code, of));
      }),
    );
  });
});
