// SPDX-License-Identifier: AGPL-3.0-only

// The amount form on screen (issue #13; plan 2.3, D5, D47 and D48): an
// amount as a bigint of its currency's minor unit, in one of Talformat's two
// forms, written by NortFox's own string work, never by Intl's output. The
// parser reads one form, and refuses a text that the two forms would read
// as two different amounts.

import { describe, expect, it } from "vitest";
import { AmountFormatError, DECIMAL_SIGNS, GROUP_SIGNS, MINUS, amountOnScreen, editableAmount, formatAmount, minorUnits, parseAmount, readAmount, type AmountFormatErrorCode } from "./amount.ts";

/** The code points of a text, as U+XXXX. */
function codePoints(text: string): string[] {
  return Array.from(text, (character) => `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`);
}

function codeOf(run: () => unknown): AmountFormatErrorCode {
  try {
    run();
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return error.code;
    }
    throw error;
  }
  throw new Error("expected an AmountFormatError");
}

describe("the code points of each form (the paste check, D47)", () => {
  it("space-comma writes the hyphen-minus, the plain space U+0020 between thousands and the decimal comma", () => {
    expect(codePoints(formatAmount(-123450n, "SEK", "space-comma", { allSek: true }))).toEqual([
      "U+002D",
      "U+0031",
      "U+0020",
      "U+0032",
      "U+0033",
      "U+0034",
      "U+002C",
      "U+0035",
      "U+0030",
    ]);
  });

  it("comma-point writes the hyphen-minus, the comma between thousands and the decimal point", () => {
    expect(codePoints(formatAmount(-123450n, "SEK", "comma-point", { allSek: true }))).toEqual([
      "U+002D",
      "U+0031",
      "U+002C",
      "U+0032",
      "U+0033",
      "U+0034",
      "U+002E",
      "U+0035",
      "U+0030",
    ]);
  });

  it("holds each sign in one constant", () => {
    expect(codePoints(MINUS)).toEqual(["U+002D"]);
    expect(codePoints(GROUP_SIGNS["space-comma"])).toEqual(["U+0020"]);
    expect(codePoints(GROUP_SIGNS["comma-point"])).toEqual(["U+002C"]);
    expect(codePoints(DECIMAL_SIGNS["space-comma"])).toEqual(["U+002C"]);
    expect(codePoints(DECIMAL_SIGNS["comma-point"])).toEqual(["U+002E"]);
  });

  it("never writes the typographic minus U+2212, nor a no-break space", () => {
    for (const form of ["space-comma", "comma-point"] as const) {
      const text = formatAmount(-123456789012n, "EUR", form);
      expect(text).not.toMatch(/[\u2212\u00A0\u202F]/u);
    }
  });
});

describe("formatAmount", () => {
  it.each([
    [-123450n, "-1 234,50", "-1,234.50"],
    [123450n, "1 234,50", "1,234.50"],
    [0n, "0,00", "0.00"],
    [5n, "0,05", "0.05"],
    [-5n, "-0,05", "-0.05"],
    [999n, "9,99", "9.99"],
    [100000n, "1 000,00", "1,000.00"],
    [99999999n, "999 999,99", "999,999.99"],
    [-123456789n, "-1 234 567,89", "-1,234,567.89"],
    [-9223372036854775808n, "-92 233 720 368 547 758,08", "-92,233,720,368,547,758.08"],
    [9223372036854775807n, "92 233 720 368 547 758,07", "92,233,720,368,547,758.07"],
  ])("writes %s öre in both forms, SEK left out on request", (minor, swedish, english) => {
    expect(formatAmount(minor, "SEK", "space-comma", { allSek: true })).toBe(swedish);
    expect(formatAmount(minor, "SEK", "comma-point", { allSek: true })).toBe(english);
  });

  it("writes the currency's code after the amount, SEK too unless the caller says everything is SEK", () => {
    expect(formatAmount(42000n, "EUR", "space-comma")).toBe("420,00 EUR");
    expect(formatAmount(42000n, "EUR", "comma-point")).toBe("420.00 EUR");
    expect(formatAmount(-123450n, "SEK", "space-comma")).toBe("-1 234,50 SEK");
    expect(formatAmount(-123450n, "SEK", "comma-point")).toBe("-1,234.50 SEK");
    expect(formatAmount(-123450n, "SEK", "space-comma", { allSek: false })).toBe("-1 234,50 SEK");
  });

  it("never leaves out a foreign currency's code, also when the caller says everything is SEK", () => {
    expect(formatAmount(42000n, "EUR", "space-comma", { allSek: true })).toBe("420,00 EUR");
  });

  it("writes a currency with no decimals and one with three", () => {
    expect(formatAmount(1234567n, "JPY", "space-comma")).toBe("1 234 567 JPY");
    expect(formatAmount(-1234567n, "JPY", "comma-point")).toBe("-1,234,567 JPY");
    expect(formatAmount(1234567n, "KWD", "space-comma")).toBe("1 234,567 KWD");
    expect(formatAmount(-5n, "KWD", "comma-point")).toBe("-0.005 KWD");
  });

  it("takes the minor unit from ISO 4217, as decision 5 says", () => {
    expect(minorUnits("SEK")).toBe(2);
    expect(minorUnits("EUR")).toBe(2);
    expect(minorUnits("JPY")).toBe(0);
    expect(minorUnits("KWD")).toBe(3);
    expect(minorUnits("ISK")).toBe(0);
    expect(minorUnits("CLF")).toBe(4);
    // Here a runtime's Intl data gives 0 decimals, and ISO 4217 gives 2 or 3.
    expect(minorUnits("HUF")).toBe(2);
    expect(minorUnits("IDR")).toBe(2);
    expect(minorUnits("COP")).toBe(2);
    expect(minorUnits("IQD")).toBe(3);
  });

  it("writes a bigint of the minor unit that ISO 4217 gives, also where Intl's data differs", () => {
    expect(formatAmount(123450n, "HUF", "space-comma")).toBe("1 234,50 HUF");
    expect(formatAmount(1234567n, "IQD", "comma-point")).toBe("1,234.567 IQD");
    expect(parseAmount("1 234,50", "HUF", "space-comma")).toBe(123450n);
  });

  it.each(["QQQ", "ABC", "XXX", "XTS", "XAU", "HRK"])("refuses %j, which is no currency of ISO 4217 with a minor unit", (code) => {
    expect(codeOf(() => formatAmount(100n, code, "space-comma"))).toBe("unknown-currency");
    expect(codeOf(() => parseAmount("1", code, "space-comma"))).toBe("unknown-currency");
    expect(() => minorUnits(code)).toThrow(`"${code}" is not a currency of ISO 4217 with a minor unit.`);
  });

  it("refuses a JavaScript number, also a whole one", () => {
    const unchecked = formatAmount as (minor: unknown, currency: string, form: string) => string;
    expect(codeOf(() => unchecked(1234.5, "SEK", "space-comma"))).toBe("not-a-bigint");
    expect(codeOf(() => unchecked(100, "SEK", "space-comma"))).toBe("not-a-bigint");
  });

  it.each(["sek", "SE", "SEKK", "", "S1K", "ÅÄÖ"])("refuses the currency code %j", (code) => {
    expect(codeOf(() => formatAmount(100n, code, "space-comma"))).toBe("unknown-currency");
    expect(codeOf(() => parseAmount("1", code, "space-comma"))).toBe("unknown-currency");
    expect(codeOf(() => minorUnits(code))).toBe("unknown-currency");
  });

  it("refuses a form that is not one of the two", () => {
    const unchecked = formatAmount as (minor: bigint, currency: string, form: string) => string;
    expect(() => unchecked(1n, "SEK", "browser")).toThrow('"browser" is not a number form: space-comma or comma-point.');
    const parse = parseAmount as (text: string, currency: string, form: string) => bigint;
    expect(() => parse("1", "SEK", "browser")).toThrow('"browser" is not a number form: space-comma or comma-point.');
  });

  it("says what went wrong", () => {
    const unchecked = formatAmount as (minor: unknown, currency: string, form: string) => string;
    const run = () => unchecked(1, "SEK", "space-comma");
    expect(run).toThrow(AmountFormatError);
    expect(run).toThrow("An amount is a bigint of its currency's minor unit, not a number.");
    expect(run).toThrow(expect.objectContaining({ name: "AmountFormatError" }));
  });
});

describe("amountOnScreen, the pieces of an amount between which a screen draws a gap (D47)", () => {
  it.each([
    [-123450n, "SEK", ["-1", "234,50"], ["-1,234.50"]],
    [-123456789n, "SEK", ["-1", "234", "567,89"], ["-1,234,567.89"]],
    [99999n, "SEK", ["999,99"], ["999.99"]],
    [0n, "SEK", ["0,00"], ["0.00"]],
    [1234567n, "JPY", ["1", "234", "567 JPY"], ["1,234,567 JPY"]],
    [-1234567n, "KWD", ["-1", "234,567 KWD"], ["-1,234.567 KWD"]],
  ] as const)("cuts %s %s before each group of three after the first in space-comma, and nowhere in comma-point", (minor, currency, swedish, english) => {
    expect(amountOnScreen(minor, currency, "space-comma", { allSek: true })).toEqual(swedish);
    expect(amountOnScreen(minor, currency, "comma-point", { allSek: true })).toEqual(english);
  });

  it("keeps the currency's code with the last piece, SEK too unless the caller says everything is SEK", () => {
    expect(amountOnScreen(-123450n, "SEK", "space-comma")).toEqual(["-1", "234,50 SEK"]);
    expect(amountOnScreen(-123450n, "SEK", "comma-point")).toEqual(["-1,234.50 SEK"]);
  });
});

describe("editableAmount, the text that an amount field holds while it has focus (D48)", () => {
  it.each([
    [-123450n, "SEK", "-1234,50", "-1234.50"],
    [-123456789n, "EUR", "-1234567,89", "-1234567.89"],
    [0n, "SEK", "0,00", "0.00"],
    [1234567n, "JPY", "1234567", "1234567"],
    [1234567n, "KWD", "1234,567", "1234.567"],
  ])("writes %s %s with the digits and the decimal sign alone: no group sign and no code", (minor, currency, swedish, english) => {
    expect(editableAmount(minor, currency, "space-comma")).toBe(swedish);
    expect(editableAmount(minor, currency, "comma-point")).toBe(english);
  });

  it("refuses what formatAmount refuses", () => {
    const unchecked = editableAmount as (minor: unknown, currency: string, form: string) => string;
    expect(codeOf(() => unchecked(1234.5, "SEK", "space-comma"))).toBe("not-a-bigint");
    expect(codeOf(() => unchecked(1n, "QQQ", "space-comma"))).toBe("unknown-currency");
    expect(() => unchecked(1n, "SEK", "browser")).toThrow('"browser" is not a number form');
  });
});

describe("parseAmount in the Swedish form, space-comma", () => {
  it.each([
    ["1234,5", 123450n],
    ["1234.5", 123450n],
    ["1 234,50", 123450n],
    ["1\u00A0234,50", 123450n],
    ["1\u202F234,50", 123450n],
    ["-1 234,50", -123450n],
    ["\u22121 234,50", -123450n],
    ["12 345 678,9", 1234567890n],
    ["1 234", 123400n],
    ["1234", 123400n],
    ["1.5", 150n],
    ["0,05", 5n],
    ["7", 700n],
    ["-0,00", 0n],
    ["92 233 720 368 547 758,07", 9223372036854775807n],
  ])("reads %j", (text, expected) => {
    expect(parseAmount(text, "SEK", "space-comma")).toBe(expected);
  });

  it("reads 1234,5, 1234.5 and 1 234,50 alike, and both minus signs alike", () => {
    const read = ["1234,5", "1234.5", "1 234,50", "1\u00A0234,50", "1\u202F234,50"].map((text) => parseAmount(text, "SEK", "space-comma"));
    expect(new Set(read)).toEqual(new Set([123450n]));
    expect(parseAmount("-1 234,50", "SEK", "space-comma")).toBe(parseAmount("\u22121 234,50", "SEK", "space-comma"));
  });

  it.each(["1,234.50", "1.234,50", "1 234.567,5"])("refuses %j, which holds both a point and a comma", (text) => {
    expect(codeOf(() => parseAmount(text, "SEK", "space-comma"))).toBe("bad-format");
  });
});

describe("parseAmount in the English form, comma-point", () => {
  it.each([
    ["1234.5", 123450n],
    ["1,234.50", 123450n],
    ["-1,234.50", -123450n],
    ["\u22121,234.50", -123450n],
    ["1,234,567.89", 123456789n],
    ["1,234", 123400n],
    ["0.05", 5n],
    ["7", 700n],
  ])("reads %j", (text, expected) => {
    expect(parseAmount(text, "SEK", "comma-point")).toBe(expected);
  });

  it("reads 1234.5 and 1,234.50 alike", () => {
    expect(parseAmount("1234.5", "SEK", "comma-point")).toBe(parseAmount("1,234.50", "SEK", "comma-point"));
  });

  it.each(["1,5", "1234,50", "1 234,50", "1.234,50", "1 234.50", "1\u00A0234.50"])("refuses %j, never reading it as another amount", (text) => {
    expect(codeOf(() => parseAmount(text, "SEK", "comma-point"))).toBe("bad-format");
  });
});

describe("readAmount, what a field takes from a typed text", () => {
  it.each([
    ["1234,5", "SEK", "space-comma", { ok: true, minor: 123450n }],
    ["-1,234.50", "SEK", "comma-point", { ok: true, minor: -123450n }],
    ["1234,5", "SEK", "comma-point", { ok: false, code: "bad-format", message: expect.stringContaining("comma-point") as string }],
    ["1234,505", "SEK", "space-comma", { ok: false, code: "too-many-decimals", message: expect.stringContaining("SEK") as string }],
    ["1,234", "KWD", "space-comma", { ok: false, code: "ambiguous", message: expect.stringContaining("two different amounts") as string }],
  ] as const)("gives for %s in %s and %s the amount, or why it is none, and does not throw", (text, currency, form, reading) => {
    expect(readAmount(text, currency, form)).toEqual(reading);
  });

  it("throws for a currency that ISO 4217 does not hold, as parseAmount does: the mistake is the caller's, not the text's", () => {
    expect(() => readAmount("1", "XYZ", "space-comma")).toThrow(expect.objectContaining({ code: "unknown-currency" }));
  });
});

describe("parseAmount in both forms", () => {
  const forms = ["space-comma", "comma-point"] as const;

  it.each(forms.flatMap((form) => ["1,2,3", "1.2.3", "1,5,0", "1.234.567"].map((text) => [form, text] as const)))("%s refuses %j, a decimal sign twice", (form, text) => {
    expect(codeOf(() => parseAmount(text, "SEK", form))).toBe("bad-format");
  });

  it.each([
    ["space-comma", "12 34,50"],
    ["space-comma", "1 2345"],
    ["space-comma", "1 23"],
    ["space-comma", "1234 567"],
    ["comma-point", "1,23.00"],
    ["comma-point", "1,2345"],
    ["comma-point", "1234,567"],
    ["comma-point", "12,34"],
  ] as const)("%s refuses %j, a group of other than three digits", (form, text) => {
    expect(codeOf(() => parseAmount(text, "SEK", form))).toBe("bad-format");
  });

  it.each([
    ["space-comma", "1,505", "SEK"],
    ["space-comma", "1.505", "SEK"],
    ["comma-point", "1.505", "SEK"],
    ["space-comma", "1,5", "JPY"],
    ["comma-point", "1.5", "JPY"],
    ["space-comma", "1,2345", "KWD"],
    // Extra decimals that are zeros are extra decimals too: 1,500 in SEK is never 1,50.
    ["space-comma", "1,500", "SEK"],
    ["space-comma", "1.500", "SEK"],
    ["comma-point", "1.500", "SEK"],
    ["space-comma", "1,2340", "KWD"],
    ["space-comma", "1.2340", "KWD"],
    ["comma-point", "1.2340", "KWD"],
    ["space-comma", "1,0", "JPY"],
    ["space-comma", "1.0", "JPY"],
    ["comma-point", "1.0", "JPY"],
  ] as const)("%s refuses %j in %s, more decimals than the currency has", (form, text, currency) => {
    expect(codeOf(() => parseAmount(text, currency, form))).toBe("too-many-decimals");
  });

  it.each(
    forms.flatMap((form) =>
      ["1 234,50 kr", "12a", "abc", "1e3", "SEK 1", "", " 1", "1 ", "+1", "--1", "-\u22121", "1,", ",5", ".5", "1.", "01", "01 234", "0x10", "\u0661\u0662", "\u00A0", "1-"].map(
        (text) => [form, text] as const,
      ),
    ),
  )("%s refuses %j", (form, text) => {
    expect(codeOf(() => parseAmount(text, "SEK", form))).toBe("bad-format");
  });

  it.each(forms)("%s refuses anything but a string", (form) => {
    const unchecked = parseAmount as (text: unknown, currency: string, form: string) => bigint;
    expect(codeOf(() => unchecked(12, "SEK", form))).toBe("not-a-string");
  });

  it.each(forms.flatMap((form) => ["1,234", "-12,345", "123,456", "\u22121,234"].map((text) => [form, text] as const)))(
    "%s refuses %j in a currency with three decimals as ambiguous: one form reads it as a fraction, the other as thousands",
    (form, text) => {
      expect(codeOf(() => parseAmount(text, "KWD", form))).toBe("ambiguous");
    },
  );

  it("reads a text that both forms read alike, also in a currency with three decimals", () => {
    expect(parseAmount("1.234", "KWD", "space-comma")).toBe(1234n);
    expect(parseAmount("1.234", "KWD", "comma-point")).toBe(1234n);
    expect(parseAmount("1234", "KWD", "space-comma")).toBe(1234000n);
  });

  it("reads 1,234 in a currency with two decimals as thousands in the English form only", () => {
    expect(parseAmount("1,234", "SEK", "comma-point")).toBe(123400n);
    expect(codeOf(() => parseAmount("1,234", "SEK", "space-comma"))).toBe("too-many-decimals");
  });

  it("says why it refused", () => {
    expect(() => parseAmount("1,234", "KWD", "space-comma")).toThrow(
      'The text "1,234" reads as two different amounts in the two number forms, so it is refused in both.',
    );
    expect(() => parseAmount("1,505", "SEK", "space-comma")).toThrow("An amount in SEK has at most 2 decimals.");
    expect(() => parseAmount("abc", "SEK", "comma-point")).toThrow('"abc" is not an amount in the form comma-point.');
  });
});
